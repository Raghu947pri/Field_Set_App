-- PMUY Intelligence: PostgreSQL 16 + PostGIS 3 schema.
--
-- Every load of the pipeline's processed output is a *run*. Every table carries
-- run_id, so earlier loads stay queryable (history and audit) and nothing is
-- updated in place; the current_* views read the most recent run.
--
-- Idempotent: the loader (pipeline/pmuy_pipeline/db.py) runs this file before
-- each load.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- run_id equality inside the regime exclusion constraint
CREATE SCHEMA IF NOT EXISTS pmuy;

-- ---------------------------------------------------------------- runs
CREATE TABLE IF NOT EXISTS pmuy.pipeline_run (
    run_id           uuid PRIMARY KEY,
    generated_at     timestamptz NOT NULL,
    loaded_at        timestamptz NOT NULL DEFAULT now(),
    pipeline_version text        NOT NULL,
    data_mode        text        NOT NULL,          -- 'historical': official releases, not a live feed
    latest_as_on     date,
    observations     integer     NOT NULL,
    checks_pass      integer     NOT NULL,
    checks_warn      integer     NOT NULL,
    checks_fail      integer     NOT NULL,
    meta             jsonb       NOT NULL,
    CONSTRAINT failed_build_never_loaded CHECK (checks_fail = 0)
);

-- The processed documents exactly as the pipeline exported them. The type is
-- json, not jsonb, because json keeps the text byte for byte (jsonb reorders
-- keys): the API serves the same bytes from the database as from the files.
-- Query them with body::jsonb, or use the normalised tables below.
CREATE TABLE IF NOT EXISTS pmuy.document (
    run_id  uuid NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    name    text NOT NULL CHECK (name IN ('meta', 'national', 'states', 'districts', 'prices', 'timeline',
                                          'budget', 'refills', 'indicators', 'sources', 'validation')),
    body    json NOT NULL,
    sha256  text  NOT NULL,                          -- of the exported file
    PRIMARY KEY (run_id, name)
);

-- ---------------------------------------------------------------- provenance
CREATE TABLE IF NOT EXISTS pmuy.source (
    run_id              uuid NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    source_id           text NOT NULL,
    title               text NOT NULL,
    publisher           text,
    url                 text,
    landing_page        text,
    local_path          text,                        -- archived copy, relative to data/
    file_format         text,
    fetchable           boolean NOT NULL DEFAULT true,  -- false: transcribed from a page that cannot be re-downloaded
    reporting_period    text,
    as_on               date,                        -- the date the figures describe
    published_on        date,                        -- release date (NULL: page not dated)
    retrieved_on        date,
    geographic_coverage text,
    granularity         text,
    status              text,
    methodology         text,
    limitations         text[] NOT NULL DEFAULT '{}',
    underlying_source   text,
    sha256              text,
    bytes               bigint,
    PRIMARY KEY (run_id, source_id)
);

CREATE TABLE IF NOT EXISTS pmuy.validation_check (
    run_id      uuid NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    check_id    text NOT NULL,
    dataset     text,
    description text NOT NULL,
    status      text NOT NULL CHECK (status IN ('pass', 'warn', 'fail')),
    details     text,
    PRIMARY KEY (run_id, check_id)
);

-- Audit trail of every build (data/audit/pipeline_runs.jsonl), including builds
-- that were never loaded, and of every download attempt (data/audit/fetch_log.jsonl).
-- Append-only: rows already present are skipped on reload.
CREATE TABLE IF NOT EXISTS pmuy.build_event (
    run_id      uuid PRIMARY KEY,
    started_at  timestamptz,
    finished_at timestamptz,
    record      jsonb NOT NULL,                      -- includes the sha256 of every input file
    recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pmuy.fetch_event (
    event_at    timestamptz NOT NULL,
    event       text NOT NULL,                       -- updated | unchanged | fetch_failed
    source_id   text NOT NULL,
    record      jsonb NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (event_at, source_id, event)
);

-- ---------------------------------------------------------------- geography
CREATE TABLE IF NOT EXISTS pmuy.state (
    run_id uuid    NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    code   char(2) NOT NULL,
    name   text    NOT NULL,
    kind   text    NOT NULL CHECK (kind IN ('State', 'UT')),
    region text,                                     -- PPAC/OMC region
    geom   geometry(MultiPolygon, 4326) CHECK (ST_IsValid(geom)),  -- OSM-derived; not an official map of India
    PRIMARY KEY (run_id, code)
);
CREATE INDEX IF NOT EXISTS state_geom_gix ON pmuy.state USING gist (geom);

CREATE TABLE IF NOT EXISTS pmuy.district (
    run_id      uuid    NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    district_id text    NOT NULL,
    name        text    NOT NULL,
    state_code  char(2) NOT NULL,
    geom        geometry(MultiPolygon, 4326) CHECK (ST_IsValid(geom)),
    PRIMARY KEY (run_id, district_id),
    FOREIGN KEY (run_id, state_code) REFERENCES pmuy.state (run_id, code)
);
CREATE INDEX IF NOT EXISTS district_geom_gix ON pmuy.district USING gist (geom);
CREATE INDEX IF NOT EXISTS district_state_ix ON pmuy.district (run_id, state_code);

-- How each district label in a source was matched to a boundary.
CREATE TABLE IF NOT EXISTS pmuy.district_crosswalk (
    run_id         uuid    NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    state_code     char(2) NOT NULL,
    district_label text    NOT NULL,
    district_id    text,                             -- NULL when the match was blocked
    match_method   text    NOT NULL CHECK (match_method IN ('exact', 'alias', 'fuzzy', 'blocked')),
    match_score    double precision,
    match_note     text,
    PRIMARY KEY (run_id, state_code, district_label),
    FOREIGN KEY (run_id, district_id) REFERENCES pmuy.district (run_id, district_id),
    CONSTRAINT blocked_has_no_district CHECK ((match_method = 'blocked') = (district_id IS NULL))
);

-- ---------------------------------------------------------------- indicators and values
CREATE TABLE IF NOT EXISTS pmuy.indicator (
    run_id       uuid NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    indicator_id text NOT NULL,
    label        text NOT NULL,
    unit         text,
    kind         text NOT NULL CHECK (kind IN ('observed', 'official-estimate', 'calculated', 'composite')),
    level        text NOT NULL,
    direction    text CHECK (direction IN ('up', 'down', 'neutral')),
    description  text,
    formula      text,                               -- required for calculated indicators (see below)
    source_ids   text[] NOT NULL DEFAULT '{}',
    caveats      text[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (run_id, indicator_id),
    CONSTRAINT calculated_has_formula CHECK (kind <> 'calculated' OR formula IS NOT NULL)
);

-- Long format: one published (or calculated) value per indicator, place and date.
CREATE TABLE IF NOT EXISTS pmuy.observation (
    run_id       uuid   NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    obs_no       integer NOT NULL,                   -- row order in observations.csv
    source_id    text   NOT NULL,
    indicator_id text   NOT NULL,
    geo_level    text   NOT NULL CHECK (geo_level IN ('national', 'state', 'district', 'city')),
    geo_code     text,
    as_on        date,
    period       text,
    value        double precision,
    unit         text,
    note         text,
    PRIMARY KEY (run_id, obs_no)
);
CREATE INDEX IF NOT EXISTS observation_lookup_ix ON pmuy.observation (run_id, indicator_id, geo_level, geo_code);

-- Fiscal-year statements on refills (national and State), kept with their
-- quotes; part-year and revised statements are rows of their own.
CREATE TABLE IF NOT EXISTS pmuy.refill_statement (
    run_id       uuid NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    statement_no integer NOT NULL,
    geo_level    text NOT NULL CHECK (geo_level IN ('national', 'state')),
    geo_code     text,                               -- State code for State rows
    state_label  text,                               -- the State's name as printed in the source table
    metric       text NOT NULL,
    fiscal_year  text CHECK (fiscal_year ~ '^\d{4}-\d{2}$'),
    period       text,
    as_on        text,                               -- as printed, e.g. 'end-2023 (document of Jan 2024)'
    as_on_date   date,                               -- set when as_on is a calendar date
    value        double precision,
    unit         text,
    partial      boolean NOT NULL DEFAULT false,     -- part-year figure
    published_on date,
    source_id    text NOT NULL,
    table_ref    text,
    quote        text,
    notes        text,
    PRIMARY KEY (run_id, statement_no)
);
CREATE INDEX IF NOT EXISTS refill_statement_ix ON pmuy.refill_statement (run_id, metric, geo_level, geo_code, fiscal_year);

-- LPG safety-check campaign, the only official district-level data found.
CREATE TABLE IF NOT EXISTS pmuy.district_activity (
    run_id                    uuid    NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    district_id               text    NOT NULL,
    district_name             text    NOT NULL,
    state_code                char(2) NOT NULL,
    period                    text,
    bsc_done                  double precision,
    hoses_replaced            double precision,
    hose_replacement_rate_pct double precision,
    source_labels             text[]  NOT NULL DEFAULT '{}',
    source_id                 text    NOT NULL,
    PRIMARY KEY (run_id, district_id),
    FOREIGN KEY (run_id, district_id) REFERENCES pmuy.district (run_id, district_id)
);

-- ---------------------------------------------------------------- prices, subsidy, budget, events
CREATE TABLE IF NOT EXISTS pmuy.price_revision (
    run_id          uuid NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    city            text NOT NULL,
    effective_date  date NOT NULL,
    price_rs        numeric(8, 2) NOT NULL,          -- Rs per 14.2-kg cylinder, incl. GST
    carried_forward boolean NOT NULL DEFAULT false,
    source_id       text NOT NULL,
    PRIMARY KEY (run_id, city, effective_date)
);

CREATE TABLE IF NOT EXISTS pmuy.subsidy_regime (
    run_id                  uuid NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    effective_from          date NOT NULL,
    effective_to            date,                    -- NULL: in force
    subsidy_rs_per_cylinder numeric(8, 2),
    refill_cap_per_year     numeric(4, 1),
    applies_to              text,
    source_id               text NOT NULL,
    quote                   text,
    notes                   text,
    PRIMARY KEY (run_id, effective_from),
    -- Two regimes never apply on the same day.
    CONSTRAINT regimes_do_not_overlap EXCLUDE USING gist (
        run_id WITH =, daterange(effective_from, effective_to, '[]') WITH &&)
);

CREATE TABLE IF NOT EXISTS pmuy.budget_line (
    run_id          uuid NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    series          text NOT NULL,
    fiscal_year     text NOT NULL CHECK (fiscal_year ~ '^\d{4}-\d{2}$'),
    estimate_type   text NOT NULL CHECK (estimate_type IN ('BE', 'RE', 'Actual')),
    line_item       text NOT NULL,
    amount_rs_crore numeric(12, 2),                  -- NULL: printed as nil ("...")
    document        text,
    source_id       text NOT NULL,
    page            text,
    notes           text,
    PRIMARY KEY (run_id, series, fiscal_year, estimate_type)
);

CREATE TABLE IF NOT EXISTS pmuy.timeline_event (
    run_id      uuid NOT NULL REFERENCES pmuy.pipeline_run ON DELETE CASCADE,
    event_no    integer NOT NULL,
    event_date  date NOT NULL,
    event_type  text,
    category    text NOT NULL,
    title       text NOT NULL,
    description text,
    value       double precision,
    unit        text,
    source_id   text NOT NULL,
    quote       text,
    PRIMARY KEY (run_id, event_no)
);

-- ---------------------------------------------------------------- current views
-- Views hold no data; they are recreated on every load so a changed definition applies.
DROP VIEW IF EXISTS pmuy.current_pcc_statements, pmuy.current_state_map, pmuy.current_source,
                    pmuy.current_observation, pmuy.latest_run CASCADE;

CREATE VIEW pmuy.latest_run AS
    SELECT * FROM pmuy.pipeline_run ORDER BY generated_at DESC, loaded_at DESC LIMIT 1;

CREATE VIEW pmuy.current_observation AS
    SELECT o.* FROM pmuy.observation o JOIN pmuy.latest_run r USING (run_id);

CREATE VIEW pmuy.current_source AS
    SELECT s.* FROM pmuy.source s JOIN pmuy.latest_run r USING (run_id);

-- One row per State/UT with its boundary and the latest published PMUY connections
-- and active LPG customers (the most recent "as on" date across sources), for GIS
-- tools: QGIS can open this view directly.
CREATE VIEW pmuy.current_state_map AS
    WITH latest AS (
        SELECT DISTINCT ON (o.indicator_id, o.geo_code)
               o.indicator_id, o.geo_code, o.value, o.as_on, o.source_id
        FROM pmuy.observation o JOIN pmuy.latest_run r USING (run_id)
        WHERE o.geo_level = 'state' AND o.indicator_id IN ('pmuy_connections', 'active_domestic_customers')
        ORDER BY o.indicator_id, o.geo_code, o.as_on DESC NULLS LAST, o.obs_no)
    SELECT s.code, s.name, s.kind, s.region, s.geom,
           c.value AS pmuy_connections, c.as_on AS pmuy_connections_as_on, c.source_id AS pmuy_connections_source,
           a.value AS active_domestic_customers, a.as_on AS active_customers_as_on, a.source_id AS active_customers_source
    FROM pmuy.state s
    JOIN pmuy.latest_run r USING (run_id)
    LEFT JOIN latest c ON c.geo_code = s.code AND c.indicator_id = 'pmuy_connections'
    LEFT JOIN latest a ON a.geo_code = s.code AND a.indicator_id = 'active_domestic_customers';

-- Revisions: every published figure for refills per PMUY connection, oldest first.
CREATE VIEW pmuy.current_pcc_statements AS
    SELECT rs.fiscal_year, rs.period, rs.as_on, rs.value, rs.partial, rs.published_on, rs.source_id, rs.quote
    FROM pmuy.refill_statement rs JOIN pmuy.latest_run r USING (run_id)
    WHERE rs.geo_level = 'national' AND rs.metric = 'pmuy_pcc'
    ORDER BY rs.fiscal_year, rs.published_on;
