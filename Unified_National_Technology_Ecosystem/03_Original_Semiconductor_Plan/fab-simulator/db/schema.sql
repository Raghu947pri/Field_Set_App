-- VF-1 fab digital twin - PostgreSQL schema (PostgreSQL 14+).
-- Master data is loaded from the version-controlled JSON files at start-up;
-- simulation runs append time-series and event data. TimescaleDB is optional:
-- the event tables are plain tables with BRIN indexes on sim_time and can be
-- converted with create_hypertable() later without changing the writer.

CREATE SCHEMA IF NOT EXISTS fab;

-- ---------------------------------------------------------------- master data
CREATE TABLE IF NOT EXISTS fab.building (
    id           text PRIMARY KEY,
    name         text NOT NULL,
    category     text NOT NULL,
    x0           double precision NOT NULL,
    y0           double precision NOT NULL,
    x1           double precision NOT NULL,
    y1           double precision NOT NULL,
    height_m     double precision NOT NULL,
    description  text
);

CREATE TABLE IF NOT EXISTS fab.zone (
    id           text PRIMARY KEY,
    building_id  text NOT NULL REFERENCES fab.building(id),
    name         text NOT NULL,
    iso_class    real,
    x0           double precision NOT NULL,
    y0           double precision NOT NULL,
    x1           double precision NOT NULL,
    y1           double precision NOT NULL,
    tool_groups  text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS fab.equipment_type (
    id           text PRIMARY KEY,
    name         text NOT NULL,
    category     text NOT NULL,
    time_model   text NOT NULL,
    spec         jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS fab.tool (
    id           text PRIMARY KEY,
    type_id      text NOT NULL REFERENCES fab.equipment_type(id),
    zone_id      text NOT NULL REFERENCES fab.zone(id),
    x            double precision NOT NULL,
    y            double precision NOT NULL,
    z            double precision NOT NULL,
    size_x       double precision NOT NULL,
    size_y       double precision NOT NULL,
    height       double precision NOT NULL
);

CREATE TABLE IF NOT EXISTS fab.product (
    id           text PRIMARY KEY,
    name         text NOT NULL,
    die_area_cm2 double precision NOT NULL,
    spec         jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS fab.route_step (
    route_id     text NOT NULL,
    idx          integer NOT NULL,
    stage        smallint NOT NULL CHECK (stage BETWEEN 1 AND 18),
    op           text NOT NULL,
    tool_group   text NOT NULL REFERENCES fab.equipment_type(id),
    recipe       text NOT NULL,
    name         text NOT NULL,
    spec         jsonb NOT NULL,
    PRIMARY KEY (route_id, idx)
);

-- Every engineering parameter with its provenance class (REAL / ESTIMATED / SIMPLIFIED / FICTIONAL).
CREATE TABLE IF NOT EXISTS fab.parameter (
    path         text PRIMARY KEY,
    value        jsonb,
    unit         text,
    provenance   text NOT NULL CHECK (provenance IN ('REAL', 'ESTIMATED', 'SIMPLIFIED', 'FICTIONAL')),
    source       text,
    note         text
);

-- ------------------------------------------------------------- simulation runs
CREATE TABLE IF NOT EXISTS fab.sim_run (
    id           bigserial PRIMARY KEY,
    started_at   timestamptz NOT NULL DEFAULT now(),
    version      text NOT NULL,
    epoch_utc    timestamptz NOT NULL,
    scenario     jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS fab.kpi_sample (
    run_id            bigint NOT NULL REFERENCES fab.sim_run(id) ON DELETE CASCADE,
    sim_time          double precision NOT NULL,
    sim_ts            timestamptz NOT NULL,
    wip_lots          integer,
    fab_outs_per_day  real,
    moves_per_day     real,
    cycle_time_days   real,
    utilization       real,
    die_yield         real,
    power_mw          real,
    payload           jsonb NOT NULL,
    PRIMARY KEY (run_id, sim_time)
);

CREATE TABLE IF NOT EXISTS fab.facility_sample (
    run_id     bigint NOT NULL REFERENCES fab.sim_run(id) ON DELETE CASCADE,
    sim_time   double precision NOT NULL,
    sim_ts     timestamptz NOT NULL,
    payload    jsonb NOT NULL,
    PRIMARY KEY (run_id, sim_time)
);

CREATE TABLE IF NOT EXISTS fab.tool_state_event (
    run_id     bigint NOT NULL REFERENCES fab.sim_run(id) ON DELETE CASCADE,
    sim_time   double precision NOT NULL,
    tool_id    text NOT NULL,
    state      text NOT NULL CHECK (state IN ('PRD', 'SBY', 'ENG', 'SDT', 'UDT', 'NST')),
    substate   text
);
CREATE INDEX IF NOT EXISTS tool_state_event_brin ON fab.tool_state_event USING brin (sim_time);
CREATE INDEX IF NOT EXISTS tool_state_event_tool ON fab.tool_state_event (run_id, tool_id, sim_time);

CREATE TABLE IF NOT EXISTS fab.lot_event (
    run_id     bigint NOT NULL REFERENCES fab.sim_run(id) ON DELETE CASCADE,
    sim_time   double precision NOT NULL,
    lot_id     text NOT NULL,
    product_id text NOT NULL,
    step       integer NOT NULL,
    status     text NOT NULL,
    location   text,
    wafers     smallint
);
CREATE INDEX IF NOT EXISTS lot_event_brin ON fab.lot_event USING brin (sim_time);
CREATE INDEX IF NOT EXISTS lot_event_lot ON fab.lot_event (run_id, lot_id, sim_time);

CREATE TABLE IF NOT EXISTS fab.transport_move (
    run_id     bigint NOT NULL REFERENCES fab.sim_run(id) ON DELETE CASCADE,
    move_id    text NOT NULL,
    kind       text NOT NULL,
    vehicle    text,
    lot_id     text NOT NULL,
    src        text NOT NULL,
    dst        text NOT NULL,
    t_assign   double precision NOT NULL,
    t_done     double precision NOT NULL,
    PRIMARY KEY (run_id, move_id)
);

CREATE TABLE IF NOT EXISTS fab.alarm (
    run_id     bigint NOT NULL REFERENCES fab.sim_run(id) ON DELETE CASCADE,
    alarm_id   text NOT NULL,
    sim_time   double precision NOT NULL,
    severity   text NOT NULL,
    category   text NOT NULL,
    source     text NOT NULL,
    message    text NOT NULL,
    PRIMARY KEY (run_id, alarm_id)
);

-- Convenience view: E10 time-in-state per tool for a run (state durations from consecutive events).
CREATE OR REPLACE VIEW fab.tool_state_interval AS
SELECT run_id, tool_id, state, sim_time AS t_start,
       lead(sim_time) OVER (PARTITION BY run_id, tool_id ORDER BY sim_time) AS t_end
FROM fab.tool_state_event;
