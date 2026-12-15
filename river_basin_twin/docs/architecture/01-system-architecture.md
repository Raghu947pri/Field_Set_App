# 01 · System architecture

**River Basin Digital Twin (RBDT)** - a real-time, basin-scale, interactive
simulator of a complete river system: glaciated headwaters to the delta,
including reservoirs, irrigation, floods, sediment and ecosystems.

| | |
|---|---|
| Status | Phase 0 (architecture) complete · Phase 1 (geography) implemented in `geo/` |
| Audience | Engineers and scientists building the platform; reviewers of its scientific basis |
| Companion documents | [02 · Geographical modelling strategy](02-geographical-modelling-strategy.md) · [03 · Roadmap](03-roadmap.md) · [ADRs](adr/) · [Phase 1 results](../phase1-results.md) |

---

## 1. Goals, qualities and non-goals

### 1.1 What the system must do

1. Represent an **entire river basin** (10^4-10^6 km²) as one coupled system:
   atmosphere forcing → snow and glaciers → land surface → groundwater →
   river network → reservoirs and infrastructure → floodplains → delta and sea.
2. Let users **operate** it (gates, releases, diversions, pumping) and
   **perturb** it (climate, land use, demand, new dams) and see the
   geographic, engineering and environmental consequences.
3. **Compare** any scenario with its baseline, quantitatively.
4. **Visualise** it at both geographic scale (fly over the basin) and
   engineering scale (inside a dam, a single gate, a cross-section).

### 1.2 Quality attributes, in priority order

| # | Quality | Concrete target |
|---|---|---|
| Q1 | **Scientific defensibility** | Every process has a documented method and reference; solvers are verified against analytic solutions and HEC-RAS; mass balance closes to < 0.1 % per run |
| Q2 | **Geographic scale** | Basins up to ~10^6 km²; terrain from 1 km (context) to 1 m (hero sites) in one georeferenced frame |
| Q3 | **Interactivity** | Operator command → visible hydraulic response in < 1 s wall-clock; 30-60 fps rendering independent of solver load |
| Q4 | **Reproducibility** | Same inputs + same engine version → bit-identical results on the same platform; every run records its data package, scenario hash and versions |
| Q5 | **Modularity** | Process modules, data sources and the renderer are replaceable without touching the others |
| Q6 | **Transparency** | Simulated results are always labelled as simulations, with provenance on screen ([ADR-0007](adr/0007-simulated-not-operational.md)) |

### 1.3 Non-goals

- Not an **operational forecasting or warning** system (no live alerts, no
  regulatory use).
- Not a **CFD** tool for whole basins: 3D free-surface simulation (OpenFOAM) is
  used offline for selected structures only.
- Not a replacement for **HEC-RAS / MIKE / LISFLOOD-FP**: these are reference
  and validation tools; the twin trades some of their fidelity for coupling
  breadth and interactivity.

---

## 2. Architectural principles

| Principle | Meaning | Where it shows up |
|---|---|---|
| **P1 Physics ≠ pixels** | The simulation core never depends on the renderer | [ADR-0001](adr/0001-separate-simulation-core-from-renderer.md); state gateway (§7) |
| **P2 One georeferenced contract** | All static geography flows through the Basin Data Package (BDP) | [ADR-0002](adr/0002-basin-data-package-contract.md); `schemas/` |
| **P3 Multi-scale, multi-fidelity** | Each process runs at the coarsest resolution that answers its question; fidelity rises only where it matters | grid hierarchy (strategy §4); [ADR-0006](adr/0006-multi-fidelity-hydraulics.md) |
| **P4 Conservation first** | Couplers exchange fluxes, not states; every module reports a mass ledger | §5.3, §5.6 |
| **P5 Determinism & provenance** | Seeded randomness, fixed reduction order, content-addressed inputs | §6.5 |
| **P6 Scenarios are data** | A scenario is a declarative diff against a baseline, never code | §10 |
| **P7 Open standards** | OGC formats (COG, GeoJSON, 3D Tiles), CF-NetCDF/Zarr, CSDMS BMI, PostGIS | throughout |
| **P8 Simulated ≠ operational** | Labelled outputs, restricted dam-break maps for real dams | [ADR-0007](adr/0007-simulated-not-operational.md) |

---

## 3. System context

```mermaid
flowchart LR
    U1([Students & educators])
    U2([Water-resources engineers])
    U3([Planners & decision makers])
    U4([Researchers])
    subgraph RBDT[River Basin Digital Twin]
      direction TB
      S[(Simulation + data platform)]
    end
    D1[[DEMs: Copernicus GLO-30/90, FABDEM, MERIT Hydro, LiDAR]]
    D2[[Climate: ERA5-Land, CHIRPS, CMIP6]]
    D3[[Land & water: ESA WorldCover, HydroLAKES, GRanD/GDW, RGI 7, SoilGrids]]
    D4[[Gauges & reservoir records]]
    T1[[QGIS]]
    T2[[HEC-RAS 6]]
    T3[[OpenFOAM]]
    U1 & U2 & U3 & U4 --> RBDT
    D1 & D2 & D3 & D4 --> RBDT
    RBDT <--> T1
    RBDT -- benchmark cases / results --> T2
    T3 -- calibrated discharge coefficients --> RBDT
```

---

## 4. Container view

```mermaid
flowchart TB
    subgraph Offline["Offline / batch"]
        GEO["Geo pipeline<br/>(Python · Numba · GDAL)<br/>Phase 1 - implemented"]
        WB["Hydrology workbench<br/>(Python · xarray · pybind11)<br/>calibration · analysis"]
        VAL["Validation harness<br/>(HEC-RAS / analytic / OpenFOAM cases)"]
    end
    subgraph Data["Data plane"]
        OBJ[("Object store<br/>BDP: COG · GeoJSON · CSV<br/>results: Zarr · Parquet")]
        PG[("PostgreSQL + PostGIS<br/>topology · infrastructure<br/>scenarios · run catalogue")]
    end
    subgraph Runtime["Runtime"]
        CORE["Simulation core<br/>(C++20 · OpenMP · Kokkos/CUDA)<br/>BMI process modules + coupler"]
        SCN["Scenario service<br/>(spec validation · ensembles · comparison)"]
        GW["State gateway<br/>(gRPC control · WebSocket/QUIC streams<br/>· shared memory when co-located)"]
    end
    subgraph Clients["Clients"]
        UE["Unreal Engine 5 client<br/>Cesium for Unreal · World Partition<br/>RiverTwin plugins"]
        WEB["Control centre<br/>(TypeScript · MapLibre/deck.gl · charts)"]
    end
    GEO -- "Basin Data Package" --> OBJ
    GEO -- "load SQL" --> PG
    WB <--> CORE
    VAL --> CORE
    OBJ --> CORE
    PG <--> SCN
    SCN --> CORE
    CORE <--> GW
    GW <--> UE
    GW <--> WEB
    OBJ -- "terrain tiles · overlays" --> UE
    OBJ --> WEB
    CORE -- "results" --> OBJ
```

| Container | Technology | Responsibility | Key interfaces |
|---|---|---|---|
| **Geo pipeline** | Python 3.11+, Numba, NumPy/SciPy, rasterio/GDAL, pyproj, shapely | Terrain synthesis or DEM ingestion, hydrological conditioning, river network, watersheds, static environmental layers, export | Writes BDP (`schemas/basin-data-package.schema.json`), SQL for PostGIS, UE5 landscape, Cesium terrain source |
| **Simulation core** | C++20, CMake, OpenMP/TBB, Kokkos (CUDA/HIP), Eigen/SuiteSparse (implicit 1D), HDF5/Zarr I/O | All time-dependent physics; coupling; checkpoints | BMI (C++ and Python), gRPC service, state streams |
| **Hydrology workbench** | Python, pybind11 bindings to the core, xarray, SciPy optimisers, SPOTPY-style calibration | Calibration, sensitivity, prototyping new process formulations, analysis notebooks | Python BMI; Zarr/Parquet results |
| **Scenario service** | Python (FastAPI) or C++ gRPC | Validates scenario specs, schedules runs and ensembles, computes baseline-vs-scenario comparisons | PostGIS `scenario`/`simulation_run` tables, core control API |
| **State gateway** | C++ (gRPC, QUIC/WebSocket), FlatBuffers | Fans out simulation state to clients at their requested rate and LOD; relays operator commands | §7 |
| **UE5 client** | Unreal Engine 5.4+, Cesium for Unreal, C++ plugins, Niagara, PCG | Visualisation, engineering-scale inspection, operator UI in 3D | Subscribes to state streams; sends commands |
| **Control centre** | TypeScript (React), MapLibre GL / deck.gl, Vega-Lite/Observable Plot | Dashboards, charts, map overlays, scenario authoring and comparison | Same gateway; PostGIS/tiles for maps |
| **Data stores** | S3-compatible object storage; PostgreSQL 15+ with PostGIS 3.3+ | Immutable packages and results; queryable topology, infrastructure, scenario and run catalogue | `schemas/postgis/001_basin_core.sql` |

---

## 5. Simulation core

### 5.1 Domain model

```mermaid
classDiagram
    class Basin { package_id; crs; grid; boundary }
    class SubBasin { pfafstetter; area; hrus }
    class HRU { landcover; soil_group; elev_band; params }
    class RiverNetwork { reaches; junctions; bifurcations }
    class Reach { centreline; cross_sections; manning_n }
    class CrossSection { station; profile; banks }
    class Structure { type; params; control_state }
    class Reservoir { storage_curve; rule_curve; outlets }
    class FloodDomain2D { mesh; boundary_links }
    class Aquifer { layers; K; Sy }
    class DemandNode { type; demand_series; priority; return_flow }
    class Canal { reaches; capacity; command_area }
    Basin "1" --> "*" SubBasin
    SubBasin "1" --> "*" HRU
    Basin "1" --> "1" RiverNetwork
    RiverNetwork "1" --> "*" Reach
    Reach "1" --> "*" CrossSection
    Reach "1" --> "*" Structure
    Structure <|-- Reservoir
    RiverNetwork "1" --> "*" FloodDomain2D : lateral links
    Basin "1" --> "1" Aquifer
    Basin "1" --> "*" DemandNode
    DemandNode "*" --> "*" Canal
```

Spatial representations: HRUs and sub-basins are polygons (lumped/semi-distributed);
the river network is a directed graph with explicit bifurcation and structure nodes;
2D flood domains are unstructured or quadtree meshes; the aquifer is a coarse
layered grid. All carry IDs that trace back to the Basin Data Package.

### 5.2 Process modules and numerical methods

| Module (BMI) | Phase | Formulation | Discretisation / solver | Native step | Key references |
|---|---|---|---|---|---|
| **Forcing** | 3 | Reanalysis replay (ERA5-Land), stochastic weather generator, scenario deltas; lapse-rate downscaling; linear orographic precipitation | Bilinear + elevation correction to HRUs | 1 h | Smith & Barstad (2004) |
| **Snow** | 3 | Temperature-index (degree-day with radiation term) default; energy-balance option | Per elevation band, explicit | 1 h | Hock (2003) |
| **Glaciers** | 3/8 | Mass balance + area/volume evolution (Δh parameterisation); shallow-ice option | Per glacier, annual geometry update | 1 h / 1 yr | Huss et al. (2010) |
| **Land surface** | 3 | Interception, Penman-Monteith / Hargreaves ET, Green-Ampt infiltration, multi-layer soil bucket, saturation- and infiltration-excess runoff | Per HRU, explicit with sub-stepping | 1 h | Allen et al. (1998, FAO-56); Green & Ampt (1911) |
| **Groundwater** | 3 | Unconfined 2D Boussinesq (Dupuit) aquifer; river-aquifer conductance exchange; pumping | Finite volume, implicit (PCG) | 1 day | Harbaugh (2005, MODFLOW concepts) |
| **Hillslope & minor routing** | 3 | Kinematic wave / Muskingum-Cunge on links below the hydraulic threshold | Explicit, variable-parameter | 5-15 min | Cunge (1969) |
| **1D hydraulics** | 4 | Full Saint-Venant equations on a looped/branched network | Preissmann 4-point implicit (θ ≈ 0.6), Newton on network with junction/structure compatibility; sparse LU | 10 s - 5 min (CFL-free) | Cunge, Holly & Verwey (1980) |
| **2D floodplain** | 4/7 | Shallow-water equations | Finite volume: local-inertial (fast inundation) or HLLC + hydrostatic reconstruction (dam-break fronts); wet/dry; GPU | CFL ≈ 0.7, 0.1-5 s | Bates et al. (2010); Audusse et al. (2004); Toro (2009) |
| **1D-2D coupling** | 4 | Lateral weir flow over banks/levees; breach links | Flux exchange each 1D step | 1D step | Néelz & Pender (2013) |
| **Structures** | 5 | Weirs/spillways (Q = C L H^1.5), gates (free/submerged orifice), turbines (efficiency hills), pumps (head-flow curves), culverts | Internal boundary conditions of the 1D system | 1D step | USBR (1987); USACE EM 1110-2-1603 |
| **Reservoirs & operations** | 5 | Level-pool or dynamic routing; rule curves, flood-control pool, hedging, hydropower dispatch (P = ρ g Q H η) | Event-driven controller + 1D boundary | 1 min - 1 h | Loucks & van Beek (2017) |
| **Dam / levee breach** | 7 | Parametric breach growth (Froehlich 2008/2016) | Time-varying structure geometry | 1D step | Froehlich (2008) |
| **Water allocation** | 6 | Demand nodes (irrigation from FAO-56 crop water requirement, municipal, industrial), priorities, return flows; canal hydraulics | Network flow per allocation step + canal routing | 1 h - 1 day | Allen et al. (1998) |
| **Sediment** | 8 | Suspended load (advection-dispersion, settling), bedload (Meyer-Peter-Müller / Wilcock-Crowe), Exner bed update, reservoir trapping, bank erosion (excess shear) | Coupled to 1D (and 2D) hydrodynamics, splitting | 1D step / bed update ≥ 1 min | Exner (1925); Wilcock & Crowe (2003); Brune (1953) |
| **Water quality** | 8 | Heat budget temperature, DO (BOD-DO, reaeration), N/P nutrients, turbidity from SSC | Advection-dispersion-reaction (operator split) | 5 min | Chapra (2008); QUAL2K |
| **Ecology** | 8 | Habitat suitability from depth/velocity/temperature, e-flow compliance, IHA indicators, wetland connectivity (inundation frequency) | Post-processing of state history | 1 day | Richter et al. (1996); Poff et al. (2010) |

### 5.3 Coupling and scheduling

The coupler advances a **macro step** Δt_c (default 15 min of simulated time)
using operator splitting; each module sub-cycles at its own stable step and
returns time-integrated **fluxes** (volumes, not rates) across its interfaces,
so mass handed from one module to the next is exact.

```mermaid
sequenceDiagram
    autonumber
    participant C as Coupler
    participant F as Forcing
    participant LS as Snow + land surface
    participant GW as Groundwater
    participant R1 as 1D network (+ structures)
    participant R2 as 2D flood domains
    participant Q as Sediment + quality
    C->>F: update_until(t + Δt_c)
    F-->>LS: precipitation, temperature, radiation (per HRU)
    C->>LS: update_until(t + Δt_c)
    LS-->>R1: lateral inflow volumes per link
    LS-->>GW: recharge volumes
    C->>GW: update_until(t + Δt_c) [daily steps accumulate]
    GW-->>R1: baseflow / leakage volumes
    loop 1D sub-steps (implicit, 10 s - 5 min)
        C->>R1: update()
        R1-->>R2: bank overflow / breach volumes
        R2-->>R1: return flow volumes
    end
    C->>Q: update_until(t + Δt_c) using stored hydraulic history
    C->>C: mass ledger check, checkpoint (every N steps), publish state
```

- **Interface (BMI 2.0)**: `initialize(config)`, `update()`,
  `update_until(t)`, `finalize()`, `get_value/set_value(name)`,
  `get_var_grid`, `get_grid_*`, time queries. CSDMS standard names are used
  for exchanged variables where they exist.
- **Stability control**: explicit modules compute their own CFL limit each
  sub-step; the coupler shortens Δt_c adaptively during floods (minimum 30 s).
- **Time acceleration**: the coupler targets a user-selected *real-time factor*
  (e.g. 1 s wall = 1 h simulated). If the solver cannot keep up, the factor is
  reduced and shown on screen; the physics is never degraded silently.

### 5.4 State, checkpoints and branching

- The full state (all module arrays + controller states + RNG states) is
  checkpointed every N macro steps to Zarr (compressed; incremental).
- **Rewind**: restore any checkpoint and replay.
- **Branching**: a scenario can start from a checkpoint of its parent run
  ("what if the gates had opened at 06:00 instead?"); the run catalogue
  stores the parent run and branch time.

### 5.5 Performance and parallelism

| Workload (reference basin, ~80,000 km²) | Size | Target real-time factor | Strategy |
|---|---|---|---|
| Land surface + snow | ~10^4 HRUs × hourly | > 10^5 × | Vectorised SoA loops, OpenMP |
| Groundwater | ~10^5 cells × daily | > 10^5 × | Implicit PCG, warm starts |
| 1D network | ~2·10^4 cross-sections | > 10^3 × (normal), > 60 × (flood) | Sparse banded/LU, Jacobian reuse |
| 2D flood domains | 10^6-10^7 cells | > 10 × on one GPU | Kokkos kernels, active-cell lists (wet front only) |
| Sediment & quality | on 1D sections | > 10^3 × | Operator splitting, sub-cycling |

Rules: structure-of-arrays layouts; no virtual calls in inner loops; all
floating-point reductions in fixed order (determinism); GPU kernels
deterministic by construction (no atomics on floating-point sums).

### 5.6 Numerical safety

- Positivity-preserving schemes (water depth, concentrations).
- Wet/dry thresholds documented per module; no negative depths clipped silently
  - clipping is counted in the mass ledger.
- **Mass ledger** per module and per macro step:
  `Δstorage - (inflow - outflow - sinks)`; runs fail validation if cumulative
  relative error > 0.1 %.
- NaN/Inf guards raise structured errors with module, cell/reach and time.

---

## 6. Data architecture

### 6.1 Static geography: the Basin Data Package

Produced by the geo pipeline (Phase 1, implemented). Contents, layout and
validation: [strategy §16](02-geographical-modelling-strategy.md#16-data-products-the-basin-data-package)
and `schemas/basin-data-package.schema.json`. Content-addressed and immutable.

### 6.2 Spatial database (PostgreSQL + PostGIS)

`schemas/postgis/001_basin_core.sql` defines the queryable model:
`basin_package`, `basin`, `raster_layer` (out-of-db COG references),
`river_node`, `river_link`, `hydraulic_reach`, `cross_section`,
`subbasin`, `hru`, `lake`, `glacier`, `settlement`, `infrastructure`
(typed assets with JSON parameters and validity intervals - this is how
"dam construction" scenarios add structures), `scenario`,
`simulation_run`, `run_indicator`.

The geo pipeline emits a transactional load script
(`basin-geo to-postgis <package> --out load.sql`). Both Phase 1 packages
(synthetic and Lake Geneva) have been loaded into PostgreSQL 16 / PostGIS 3.4
with all foreign keys satisfied; `schemas/postgis/examples.sql` shows
upstream traversals with recursive CTEs and spatial joins.

### 6.3 Time-varying data

| Data | Format | Conventions |
|---|---|---|
| Forcing fields | Zarr / NetCDF4 | CF-1.10, chunked by time and space |
| Gridded results (2D depth/velocity, groundwater heads, SWE) | Zarr | CF, Blosc-zstd, chunk ≈ 1-4 MB |
| Network results (Q, h, v, SSC, T, DO per section) | Parquet (columnar) | One file per run and variable group, partitioned by day |
| Scalar indicators | PostgreSQL `run_indicator` | For dashboards and scenario comparison |
| Checkpoints | Zarr | Versioned with engine version + package id |

### 6.4 Reference systems and units

Projected metric CRS per basin for computation, WGS84 for interchange, ECEF /
Large World Coordinates for rendering; orthometric heights with explicit
datum handling; SI units internally (m, s, kg, m³/s, K→°C only at the UI);
time in UTC with ISO 8601. Details: [ADR-0004](adr/0004-crs-precision-and-georeferencing.md).

### 6.5 Provenance

Every run records: `package_id` (SHA-256 of the BDP), scenario spec hash,
engine version + build hash, module configuration, RNG seeds, platform. A
result is reproducible from these alone.

---

## 7. Runtime interfaces

### 7.1 Control API (gRPC)

| RPC | Purpose |
|---|---|
| `LoadBasin(package_id)` / `LoadScenario(scenario_id)` | Prepare a run |
| `Run / Pause / Step / SetRealTimeFactor` | Clock control |
| `SetControl(asset_id, parameter, value, ramp)` | Operator actions: gate opening %, turbine dispatch, pump on/off, release target |
| `InjectEvent(spec)` | Scenario events: storm cell, embankment breach, sudden snowmelt |
| `Checkpoint / Restore / Branch` | State management (§5.4) |
| `Query(selector)` | Point/region/time-series queries for UI panels |

Commands are journalled with simulated and wall-clock time so a session can be replayed exactly.

### 7.2 State streams

Clients subscribe to **topics** with a rate and a level of detail:

| Topic | Payload | Typical rate |
|---|---|---|
| `network.hydraulics` | Per-section water-surface elevation, discharge, velocity (quantised) | 2-10 Hz |
| `flood2d.<domain>.tiles` | Depth, velocity (u, v) as 16-bit float textures per active tile | 1-5 Hz, view-dependent |
| `reservoirs` | Level, storage, inflow/outflow, gate states, power | 1 Hz |
| `basin.fields` | SWE, soil moisture, groundwater head, ET (coarse grids) | 0.1-1 Hz |
| `quality` | SSC, temperature, DO along the network | 0.5 Hz |
| `indicators` | KPIs for dashboards (§9) | 1 Hz |
| `events` | Threshold crossings, breaches, warnings *inside the simulation* | on change |

Encoding: FlatBuffers (zero-copy), delta-compressed against the last keyframe;
shared memory transport when the core and UE5 run on the same machine.
Messages carry simulated time; clients interpolate between snapshots so
frame rate never waits for the solver.

### 7.3 Water rendering data path

```mermaid
flowchart LR
    XS["1D sections: WSE, Q, v"] --> RIB["River ribbon mesh<br/>(centreline + bank stations,<br/>GPU skinning per frame)"]
    T2D["2D tiles: h, u, v"] --> HF["Heightfield water<br/>(virtual texture, flow-map UVs from (u, v))"]
    RES["Reservoir level"] --> PL["Planar water body clipped by shoreline"]
    SSC["Suspended sediment"] --> COL["Water colour / turbidity LUT"]
    FR["Froude no., shear"] --> FX["Foam & spray (Niagara) - visual only"]
```

---

## 8. Visualisation architecture (Unreal Engine 5)

### 8.1 Plugin layout

| Plugin | Responsibility |
|---|---|
| `RiverTwinRuntime` | Gateway client (gRPC + stream decoding), simulated clock, interpolation, entity registry keyed by BDP ids |
| `RiverTwinTerrain` | Cesium for Unreal integration (basin-scale 3D Tiles), World Partition landscapes for hero areas, cut-away & cross-section rendering of subsurface layers |
| `RiverTwinWater` | Ribbon, heightfield and reservoir water (§7.3), wet/dry masks, flood-arrival isochrones |
| `RiverTwinInfra` | Procedural (PCG) dams, spillways, gates, canals, embankments generated from the same engineering parameters the simulation uses; Datasmith import for detailed CAD |
| `RiverTwinUI` | Mode switching, HUD, inspection panels, operator controls, "SIMULATED" watermark |

### 8.2 Terrain and scale strategy

- **Basin context**: Cesium for Unreal streams quantized-mesh / 3D Tiles terrain
  with imagery (real basins: Cesium World Terrain + satellite imagery; synthetic
  basins: self-hosted tiles built from the BDP `cesium/terrain_wgs84.tif` and a
  land-cover-driven synthetic orthophoto).
- **Hero areas** (dam sites, cities, delta): UE5 World Partition landscapes at
  0.5-2 m from LiDAR (real) or procedural refinement (synthetic; strategy §15),
  blended into the Cesium terrain with clipping polygons.
- **Switches**: terrain ↔ satellite ↔ land cover ↔ elevation/contour styles are
  material parameter swaps over the same geometry.
- **Underground**: subsurface layers from the BDP (`bedrock_top_m`,
  `alluvium_thickness_m`, `hydrogeologic_unit`) rendered as volumetric
  cut-aways and section planes.

### 8.3 Simulation modes → UI

| Mode | Primary views | Interactions |
|---|---|---|
| 1 Geographical exploration | Free flight, follow-the-river camera (main stem source → mouth), tributary tours | Bookmarks, layer toggles, cross-section probe |
| 2 Hydrology | HRU maps of SWE, soil moisture, recharge; hydrographs | Change rainfall/temperature/snowmelt parameters |
| 3 Hydraulic engineering | Long profiles, cross-sections, velocity/depth fields | Place sections, inspect Manning n, rating curves |
| 4 Dam operations | Dam interior, gates, powerhouse; reservoir storage-elevation | Gate %, release targets, rule-curve editing |
| 5 Flood management | Inundation depth, arrival-time isochrones, exposure (settlements) | Storm/breach injection, levee raising |
| 6 Environmental analysis | SSC, temperature, DO, habitat suitability, e-flow compliance | Environmental release schedules |
| 7 Basin management | Allocation network, demands, deficits, energy | Priorities, canal operations, demand scenarios |

---

## 9. Control centre (web)

Panels (all fed by the `indicators` and query APIs): basin area and storage
summary; discharge at key nodes (hydrographs with baseline overlay); reservoir
storage and levels vs rule curves; rainfall, soil moisture and groundwater
anomalies; irrigation demand vs supply; hydropower generation; water
consumption by sector; flood risk (inundated area, exposed population,
critical section freeboard); sediment loads and reservoir sedimentation;
environmental-flow compliance. Maps use MapLibre/deck.gl over the same
GeoJSON/tiles as the UE5 client. Charts follow the project's chart rules (single
y-axis, labelled series, baseline vs scenario as paired small multiples).

---

## 10. Scenario engine

A scenario is a **declarative diff** against a parent (usually the baseline),
validated by JSON Schema and hashed:

```yaml
scenario: upper-basin-extreme-rainfall-2x
parent: baseline-2020
label: SIMULATED SCENARIO - NOT AN OPERATIONAL FORECAST
period: {start: 2020-07-01T00:00Z, end: 2020-07-21T00:00Z}
perturbations:
  - type: forcing.precipitation.scale
    region: {pfafstetter: {level: 1, codes: [6, 8, 9]}}
    factor: 2.0
    window: {start: 2020-07-05T00:00Z, end: 2020-07-08T00:00Z}
  - type: forcing.temperature.offset
    delta_c: 2.5
  - type: operations.rule
    asset_id: dam-north-01
    rule: {flood_pool_drawdown_m: 6.0, start: 2020-07-03T00:00Z}
  - type: infrastructure.add
    asset: {asset_type: embankment, crest_offset_m: 1.5, along: {link_ids: [1201, 1202]}}
outputs: [network.hydraulics, flood2d, reservoirs, indicators]
ensemble: {members: 20, perturb: [forcing.precipitation.noise], seed: 7}
```

Perturbation catalogue (maps to the brief's examples): forcing scale/offset/
replacement (extreme rainfall, drought, sudden snowmelt, climate-change deltas
from CMIP6); operating rules and releases; demand changes (irrigation
expansion, urban growth); land-use edits (urban expansion changes HRU land
cover → CN, roughness, imperviousness); infrastructure add/remove/modify
(dam construction, river diversion, levees); environmental-flow rules.

**Comparison** is computed by the scenario service: difference fields
(depth, duration, arrival time), hydrograph metrics (peak, timing, volume),
Indicators of Hydrologic Alteration (Richter et al., 1996), reliability /
resilience / vulnerability of supply (Hashimoto et al., 1982), energy, sediment
and habitat indicators; ensembles report percentiles, never a single "answer".

---

## 11. Verification and validation

| Level | What | Examples | Acceptance |
|---|---|---|---|
| V1 Unit | Kernels, operators | Phase 1: 25 pytest tests (flow routing, Priority-Flood, analytic stream-power steady state, Strahler, ice routing, FAO-56 Ra example, LT model symmetry) | 100 % pass in CI |
| V2 Verification | Solver vs analytic / manufactured solutions | Ritter & Stoker dam-break, Thacker paraboloid, MacDonald steady 1D, MMS for diffusion | Convergence order as designed; L2 errors within tolerance |
| V3 Benchmark | Inter-model | UK EA 2D benchmarks (Néelz & Pender 2013) tests 1-8; HEC-RAS 6.x 1D/2D cases | Peak depth/velocity within EA tolerances; WSE within 0.05 m of HEC-RAS on steady cases |
| V4 Geographic | Delineation & morphometry | Phase 1: Lake Geneva basin 7,985 vs 7,975 km² (0.1-0.9 %), Porte du Scex 5,344 vs 5,244 km² (1.9 %); Hack/Horton/Flint checks | Within 3 % of published areas; checks pass |
| V5 Validation | Hindcast vs observations (real basins) | Discharge at gauges, reservoir levels, snow cover (MODIS), flood extents (Sentinel-1) | KGE ≥ 0.7 daily discharge at main gauges after calibration; split-sample |
| V6 Conservation | Every run | Mass ledger | < 0.1 % cumulative closure error |

---

## 12. Safety, ethics, licensing

- Simulated outputs labelled everywhere; no operational alerting ([ADR-0007](adr/0007-simulated-not-operational.md)).
- Dam-break and failure scenarios of **real** dams restricted to authorised users;
  synthetic basins are the default for teaching and public demos.
- Data licences tracked per package (Copernicus DEM: free with attribution;
  ESA WorldCover CC-BY 4.0; ERA5 Copernicus licence; HydroSHEDS/HydroLAKES
  CC-BY 4.0).

---

## 13. Deployment topologies

| Topology | Use | Layout |
|---|---|---|
| **Workstation** | Development, demos, classrooms | Core + gateway + UE5 on one machine (shared-memory streams), PostGIS in a container |
| **Server + Pixel Streaming** | Remote users, browsers | Core on a GPU server; UE5 instances with Pixel Streaming; web control centre |
| **Batch / HPC** | Scenario ensembles, calibration | Headless core containers (Kubernetes / Slurm), results to object storage |

---

## 14. Repository layout

```
river_basin_twin/
  README.md                       project overview
  docs/architecture/              this document, strategy, roadmap, ADRs
  docs/phase1-results.md          Phase 1 outputs and validation
  schemas/                        BDP JSON Schema, PostGIS DDL + example queries
  geo/                            Phase 1 Python package `basin_geo` (implemented)
  examples/                       example configurations
  sim/            (Phase 3+)      C++ simulation core (CMake), BMI modules, gateway
  hydro/          (Phase 3+)      Python workbench (calibration, analysis)
  unreal/         (Phase 2+)      UE5 project and RiverTwin* plugins
  web/            (Phase 9)       control centre
  validation/     (Phase 4+)      HEC-RAS / EA benchmark cases and harness
```

CI (`.github/workflows/river-twin-ci.yml`) runs the `geo` test suite on every
change under `river_basin_twin/`.

---

## 15. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Real-time 2D flooding over large areas exceeds GPU budget | Interactivity loss | Active-cell lists, local-inertial default, dynamic domain activation, time-factor reduction shown to user |
| Coupling instabilities between 1D/2D/structures | Wrong or crashing runs | Flux-based coupling, implicit 1D with structure equations in the Newton system, extensive V3 benchmarks |
| DSM artefacts in real DEMs (bridges, forests) | Wrong flow paths, false lakes | FABDEM / MERIT, stream burning from vector hydrography, bridge removal; observed in Phase 1 (Lake Geneva spill level) |
| Synthetic realism challenged | Credibility | Physically grown terrain + automatic geomorphic checks + real-basin twin of the pipeline |
| Scope creep across 10 phases | Delays | Phase exit criteria (roadmap), thin vertical slices per phase |
| Engine / plugin version churn (UE5, Cesium) | Rework | Renderer isolated behind the gateway; plugin APIs kept small |

---

## 16. References

- Allen, R. G. et al. (1998). *Crop evapotranspiration*, FAO Irrigation and Drainage Paper 56.
- Audusse, E. et al. (2004). A fast and stable well-balanced scheme with hydrostatic reconstruction. *SIAM J. Sci. Comput.* 25(6).
- Bates, P. D., Horritt, M. S., Fewtrell, T. J. (2010). A simple inertial formulation of the shallow water equations. *J. Hydrol.* 387.
- Braun, J., Willett, S. D. (2013). A very efficient O(n), implicit and parallel method to solve the stream power equation. *Geomorphology* 180-181.
- Brune, G. M. (1953). Trap efficiency of reservoirs. *Trans. AGU* 34(3).
- Chapra, S. C. (2008). *Surface Water-Quality Modeling*. Waveland.
- Cunge, J. A. (1969). On the subject of a flood propagation computation method (Muskingum method). *J. Hydraul. Res.* 7(2).
- Cunge, J. A., Holly, F. M., Verwey, A. (1980). *Practical Aspects of Computational River Hydraulics*. Pitman.
- Froehlich, D. C. (2008). Embankment dam breach parameters and their uncertainties. *J. Hydraul. Eng.* 134(12).
- Hashimoto, T., Stedinger, J. R., Loucks, D. P. (1982). Reliability, resiliency, and vulnerability criteria. *Water Resour. Res.* 18(1).
- Hock, R. (2003). Temperature index melt modelling in mountain areas. *J. Hydrol.* 282.
- Huss, M. et al. (2010). Future high-mountain hydrology: a new parameterization of glacier retreat. *HESS* 14.
- Loucks, D. P., van Beek, E. (2017). *Water Resource Systems Planning and Management*. Springer.
- Néelz, S., Pender, G. (2013). *Benchmarking the latest generation of 2D hydraulic modelling packages*. Environment Agency SC120002.
- Peckham, S. D., Hutton, E. W. H., Norris, B. (2013). A component-based approach to integrated modeling in the geosciences: the design of CSDMS. *Comput. Geosci.* 53.
- Poff, N. L. et al. (2010). The ecological limits of hydrologic alteration (ELOHA). *Freshwater Biol.* 55.
- Richter, B. D. et al. (1996). A method for assessing hydrologic alteration within ecosystems. *Conserv. Biol.* 10(4).
- Smith, R. B., Barstad, I. (2004). A linear theory of orographic precipitation. *J. Atmos. Sci.* 61.
- Toro, E. F. (2009). *Riemann Solvers and Numerical Methods for Fluid Dynamics*. Springer.
- Wilcock, P. R., Crowe, J. C. (2003). Surface-based transport model for mixed-size sediment. *J. Hydraul. Eng.* 129(2).
