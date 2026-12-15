-- River Basin Digital Twin - core spatial schema (PostgreSQL 15+ / PostGIS 3.3+)
--
-- The geographic pipeline publishes immutable Basin Data Packages (BDP); this
-- schema is the *queryable* view of a package plus everything that changes at
-- runtime (infrastructure edits, scenarios, run catalogue).  Large rasters stay
-- outside the database as Cloud-Optimised GeoTIFFs and are referenced by path
-- (raster_layer), never loaded in-db.
--
-- Geometry columns are stored in the basin's projected CRS (metres).  Every
-- basin may use its own CRS, so geometry columns are declared with a generic
-- type and the SRID is recorded per basin (basin.srid).  Spatial indexes are
-- GiST on the stored geometry.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE SCHEMA IF NOT EXISTS rbdt;
SET search_path = rbdt, public;

-- ---------------------------------------------------------------------------
-- Packages and basins
-- ---------------------------------------------------------------------------
CREATE TABLE basin_package (
    package_id      char(64) PRIMARY KEY,               -- SHA-256 content address (manifest.package_id)
    basin_id        text        NOT NULL,
    schema_version  text        NOT NULL,                -- e.g. rbdt-basin-data-package/0.1
    synthetic       boolean     NOT NULL,
    storage_uri     text        NOT NULL,                -- object-store prefix of the package
    manifest        jsonb       NOT NULL,
    created_utc     timestamptz NOT NULL,
    loaded_utc      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE basin (
    basin_id        text PRIMARY KEY,
    name            text        NOT NULL,
    package_id      char(64)    NOT NULL REFERENCES basin_package,
    srid            integer     NOT NULL,                -- projected CRS of all geometries below
    crs_definition  text        NOT NULL,
    vertical_datum  text        NOT NULL,
    synthetic       boolean     NOT NULL,
    area_km2        double precision NOT NULL,
    boundary        geometry(MultiPolygon) NOT NULL,
    outlet          geometry(Point) NOT NULL
);

CREATE TABLE raster_layer (
    package_id      char(64)    NOT NULL REFERENCES basin_package,
    name            text        NOT NULL,                -- e.g. elevation, flow_direction_d8
    uri             text        NOT NULL,                -- COG location (out-of-db)
    dtype           text        NOT NULL,
    units           text        NOT NULL,
    nodata          double precision,
    category        text        NOT NULL,
    description     text        NOT NULL,
    PRIMARY KEY (package_id, name)
);

-- ---------------------------------------------------------------------------
-- River network topology (from tables/river_links.csv, river_nodes.csv)
-- ---------------------------------------------------------------------------
CREATE TABLE river_node (
    basin_id        text        NOT NULL REFERENCES basin,
    node_id         integer     NOT NULL,
    node_type       text        NOT NULL CHECK (node_type IN ('source', 'confluence', 'outlet', 'bifurcation', 'structure')),
    z_m             double precision,
    area_km2        double precision,
    geom            geometry(Point) NOT NULL,
    PRIMARY KEY (basin_id, node_id)
);

CREATE TABLE river_link (
    basin_id          text      NOT NULL REFERENCES basin,
    link_id           integer   NOT NULL,
    down_link_id      integer,                           -- NULL at outlets
    from_node_id      integer   NOT NULL,
    to_node_id        integer   NOT NULL,
    strahler          smallint  NOT NULL,
    shreve            integer   NOT NULL,
    length_m          double precision NOT NULL,
    slope             double precision NOT NULL,
    area_out_km2      double precision NOT NULL,
    bankfull_q_m3s    double precision,
    bankfull_width_m  double precision,
    bankfull_depth_m  double precision,
    pfafstetter_l1    integer,
    pfafstetter_l2    integer,
    pfafstetter_l3    integer,
    lake_id           integer,
    in_main_basin     boolean   NOT NULL,
    geom              geometry(LineString) NOT NULL,
    PRIMARY KEY (basin_id, link_id),
    FOREIGN KEY (basin_id, from_node_id) REFERENCES river_node (basin_id, node_id),
    FOREIGN KEY (basin_id, to_node_id) REFERENCES river_node (basin_id, node_id)
);
CREATE INDEX river_link_geom_gix ON river_link USING gist (geom);
CREATE INDEX river_link_down_ix ON river_link (basin_id, down_link_id);

-- Hydraulic reach graph built in Phase 2 on top of the links (cross-sections,
-- bifurcations, structures); kept separate so the D8 skeleton stays immutable.
CREATE TABLE hydraulic_reach (
    basin_id        text        NOT NULL REFERENCES basin,
    reach_id        integer     NOT NULL,
    up_node_id      integer     NOT NULL,
    down_node_id    integer     NOT NULL,
    source_link_ids integer[]   NOT NULL,
    centerline      geometry(LineString) NOT NULL,   -- smoothed / meandering planform
    manning_n       double precision,
    PRIMARY KEY (basin_id, reach_id)
);

CREATE TABLE cross_section (
    basin_id        text        NOT NULL,
    reach_id        integer     NOT NULL,
    station_m       double precision NOT NULL,       -- distance along the reach centreline
    profile         jsonb       NOT NULL,            -- [[offset_m, z_m, manning_n], ...]
    bank_left_m     double precision,
    bank_right_m    double precision,
    geom            geometry(LineString) NOT NULL,   -- cut line across the valley
    PRIMARY KEY (basin_id, reach_id, station_m),
    FOREIGN KEY (basin_id, reach_id) REFERENCES hydraulic_reach (basin_id, reach_id)
);

-- ---------------------------------------------------------------------------
-- Watersheds
-- ---------------------------------------------------------------------------
CREATE TABLE subbasin (
    basin_id        text        NOT NULL REFERENCES basin,
    level           smallint    NOT NULL CHECK (level BETWEEN 1 AND 9),
    pfafstetter     integer     NOT NULL,
    kind            text        NOT NULL CHECK (kind IN ('tributary', 'inter-basin')),
    area_km2        double precision NOT NULL,
    z_mean_m        double precision,
    geom            geometry(MultiPolygon) NOT NULL,
    PRIMARY KEY (basin_id, level, pfafstetter)
);
CREATE INDEX subbasin_geom_gix ON subbasin USING gist (geom);

-- Hydrologic response units (Phase 3): sub-basin x land cover x soil x elevation band
CREATE TABLE hru (
    basin_id        text        NOT NULL REFERENCES basin,
    hru_id          integer     NOT NULL,
    link_id         integer     NOT NULL,            -- receiving river link
    landcover_code  smallint    NOT NULL,            -- ESA WorldCover class
    soil_group      char(1)     NOT NULL CHECK (soil_group IN ('A', 'B', 'C', 'D')),
    elev_band_m     integer     NOT NULL,
    area_km2        double precision NOT NULL,
    params          jsonb       NOT NULL DEFAULT '{}',
    geom            geometry(MultiPolygon),
    PRIMARY KEY (basin_id, hru_id)
);

-- ---------------------------------------------------------------------------
-- Water bodies, cryosphere, settlements
-- ---------------------------------------------------------------------------
CREATE TABLE lake (
    basin_id            text    NOT NULL REFERENCES basin,
    lake_id             integer NOT NULL,
    surface_elevation_m double precision NOT NULL,
    area_km2            double precision NOT NULL,
    volume_mcm          double precision NOT NULL,
    max_depth_m         double precision NOT NULL,
    outlet              geometry(Point),
    storage_curve       jsonb,                       -- [[level_m, area_km2, volume_mcm], ...]
    geom                geometry(MultiPolygon) NOT NULL,
    PRIMARY KEY (basin_id, lake_id)
);

CREATE TABLE glacier (
    basin_id        text        NOT NULL REFERENCES basin,
    glacier_id      integer     NOT NULL,
    area_km2        double precision NOT NULL,
    volume_km3      double precision NOT NULL,
    z_min_m         double precision,
    z_max_m         double precision,
    geom            geometry(MultiPolygon) NOT NULL,
    PRIMARY KEY (basin_id, glacier_id)
);

CREATE TABLE settlement (
    basin_id            text    NOT NULL REFERENCES basin,
    settlement_id       integer NOT NULL,
    name                text    NOT NULL,
    population          integer NOT NULL,
    urban_area_km2      double precision,
    industrial_area_km2 double precision,
    geom                geometry(Point) NOT NULL,
    footprint           geometry(MultiPolygon),
    PRIMARY KEY (basin_id, settlement_id)
);

-- ---------------------------------------------------------------------------
-- Infrastructure (Phases 5-6): one registry, typed parameters in jsonb,
-- validated against per-type JSON Schemas by the scenario service.
-- ---------------------------------------------------------------------------
CREATE TABLE infrastructure (
    basin_id        text        NOT NULL REFERENCES basin,
    asset_id        text        NOT NULL,
    asset_type      text        NOT NULL CHECK (asset_type IN (
                        'dam_gravity', 'dam_arch', 'dam_earthfill', 'dam_rockfill', 'spillway', 'emergency_spillway',
                        'sluice_gate', 'intake', 'penstock', 'turbine', 'powerhouse', 'reservoir_outlet', 'barrage',
                        'weir', 'diversion', 'canal', 'pumping_station', 'treatment_plant', 'pipeline',
                        'embankment', 'navigation_lock', 'drainage_outfall')),
    name            text,
    link_id         integer,                         -- river link it sits on, if any
    parent_asset_id text,                            -- e.g. spillway -> dam
    params          jsonb       NOT NULL,            -- engineering parameters (crest elevation, rating curves, ...)
    geom            geometry    NOT NULL,
    valid_from      timestamptz,                     -- supports "dam construction" scenarios
    valid_to        timestamptz,
    PRIMARY KEY (basin_id, asset_id)
);
CREATE INDEX infrastructure_geom_gix ON infrastructure USING gist (geom);

-- ---------------------------------------------------------------------------
-- Scenarios and runs
-- ---------------------------------------------------------------------------
CREATE TABLE scenario (
    scenario_id     uuid        PRIMARY KEY,
    basin_id        text        NOT NULL REFERENCES basin,
    name            text        NOT NULL,
    parent_id       uuid        REFERENCES scenario,  -- baseline this scenario modifies
    spec            jsonb       NOT NULL,             -- declarative perturbations (see architecture doc, section 10)
    spec_sha256     char(64)    NOT NULL,
    created_utc     timestamptz NOT NULL DEFAULT now(),
    label           text        NOT NULL DEFAULT 'SIMULATED SCENARIO - NOT AN OPERATIONAL FORECAST'
);

CREATE TABLE simulation_run (
    run_id          uuid        PRIMARY KEY,
    scenario_id     uuid        NOT NULL REFERENCES scenario,
    package_id      char(64)    NOT NULL REFERENCES basin_package,
    engine_version  text        NOT NULL,
    start_time      timestamptz NOT NULL,             -- simulated time span
    end_time        timestamptz NOT NULL,
    status          text        NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled')),
    results_uri     text,                             -- Zarr / Parquet store
    mass_balance    jsonb,                            -- closure errors per module
    started_utc     timestamptz,
    finished_utc    timestamptz
);

CREATE TABLE run_indicator (                          -- scalar KPIs for comparison dashboards
    run_id          uuid        NOT NULL REFERENCES simulation_run,
    indicator       text        NOT NULL,             -- e.g. peak_discharge_m3s, flooded_area_km2, firm_energy_gwh
    location_ref    text        NOT NULL DEFAULT '',  -- link / asset / sub-basin reference
    value           double precision NOT NULL,
    units           text        NOT NULL,
    PRIMARY KEY (run_id, indicator, location_ref)
);
