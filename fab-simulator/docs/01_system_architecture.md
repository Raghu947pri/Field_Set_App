# 01 · System Architecture

**Project:** Semiconductor Fabrication Mega-Factory Simulator (VF-1 virtual campus)
**Document status:** Foundation release 0.1, the architecture implemented in this repository plus its planned extensions.

---

## 1. Purpose and scope

The system is an **engineering-grade digital twin and process simulator** of a 300 mm semiconductor
manufacturing campus. It has to do four things at once:

1. **Simulate** the factory as a discrete-event system: lots, tools, transport, MES decisions, quality,
   maintenance, plus simplified physics for processes and facility systems.
2. **Explain** the factory. Every number carries its provenance (real, estimated, simplified or
   fictional), and every process time can be traced back to the equation that produced it.
3. **Visualise** the factory at several scales: the campus, the buildings in cutaway, a cleanroom
   walk-through, single machines, and FOUPs moving on the overhead rail.
4. **Operate and monitor** the factory through a control centre with KPIs, alarms, scheduling and
   maintenance commands, and live telemetry.

The architecture keeps these four concerns apart. Then the high-fidelity visual layer (Unreal Engine 5,
Phase 9) can grow independently of the simulation, and the simulation could later be fed by real
factory data.

## 2. Architectural principles

| # | Principle | Consequence in the design |
|---|-----------|---------------------------|
| P1 | **One authoritative state.** The simulation service owns the factory state. Clients only render it. | Clients are stateless views. Any number of clients (web, UE5, BI) can attach to the same running twin. |
| P2 | **Master data is code.** Layout, process flow, equipment and utilities are version-controlled JSON. | Changes can be reviewed and diffed. The 3D campus, the SVG plans and the simulation are all generated from the same files. |
| P3 | **Engine-agnostic contract.** All interaction goes through REST plus a versioned WebSocket telemetry schema. | The web client is the reference implementation of the contract, and the UE5 client implements the same one ([08](08_api_and_telemetry_contract.md)). |
| P4 | **Deterministic and reproducible.** Fixed seeds, named random streams and an ordered event list. | Experiments (dispatch rules, start rates, failures) are repeatable, and regression tests compare exact results. |
| P5 | **Provenance everywhere.** Every parameter is tagged REAL, ESTIMATED, SIMPLIFIED or FICTIONAL. | Tags appear in the API (`/parameters`), the database (`fab.parameter`) and the UI badges (see [06](06_data_provenance.md)). |
| P6 | **Simple models first, behind stable interfaces.** Physics models are small pure functions. | Each can be replaced by a TCAD, CFD or vendor model without touching the rest. |
| P7 | **Modules follow the factory's own domains.** | Layout, process, equipment, MES, AMHS, quality, facility and KPIs map one-to-one onto Python packages. |

## 3. Logical architecture

```mermaid
flowchart LR
  subgraph MD["Master data (git, JSON)"]
    L[campus_layout.json]:::d
    F[fab_layout.json]:::d
    P[process_flow.json]:::d
    E[equipment.json]:::d
    U[utilities.json]:::d
    R[references.json]:::d
    S[scenario.json]:::d
  end
  subgraph CORE["Simulation core - fabsim (Python)"]
    K[DES kernel<br/>engine, rng, clock]
    LAY[layout<br/>campus, placement, rail graph]
    PRO[process<br/>equipment, route, timing, capacity]
    PHY[physics<br/>oxidation, litho, implant, CMP,<br/>vacuum, thermal, cleanroom, water, yield]
    FAB[fab model<br/>tools E10, lots, MES dispatch,<br/>AMHS, quality/SPC, facility, KPIs, alarms]
  end
  RUN[runtime.runner<br/>wall-clock pacing,<br/>frame fan-out]
  API[api.app - FastAPI<br/>REST + WebSocket]
  DB[(PostgreSQL<br/>master + telemetry)]
  WEB[Web control centre<br/>Three.js / TypeScript]
  UE[Unreal Engine 5 client<br/>Phase 9]
  EXT[Integrations<br/>BI, notebooks, MES adaptors]
  REAL[Real-equipment adaptor<br/>SECS/GEM, GEM300, OPC UA<br/>future]
  MD --> CORE
  K --- FAB
  LAY --> FAB
  PRO --> FAB
  PHY --> PRO
  PHY --> FAB
  FAB --> RUN --> API
  RUN --> DB
  API --> WEB
  API --> UE
  API --> EXT
  REAL -.-> FAB
  classDef d fill:#eef,stroke:#88a;
```

### 3.1 Layers

| Layer | Implemented in | Responsibility |
|-------|----------------|----------------|
| Master data | `data/*.json` | Single source of truth for the campus, zones, equipment, route, utilities, references and scenario. |
| Simulation kernel | `fabsim/core` | Event list, simulation clock, independent random streams, calendar mapping and sun position. |
| Domain models | `fabsim/layout`, `fabsim/process`, `fabsim/physics`, `fabsim/fab` | Factory behaviour (see section 4). |
| Runtime | `fabsim/runtime/runner.py` | Advances simulated time against the wall clock at speeds from 60× to 7200×, drains change-sets into telemetry frames and protects the simulation from slow consumers. |
| Service | `fabsim/api/app.py` | REST (OpenAPI at `/docs`) and the `/ws/telemetry` stream, and serves the built web client. |
| Persistence | `fabsim/persistence/recorder.py`, `db/schema.sql` | Master data upsert, and time-series and event tables written from a background thread. |
| Presentation | `web/` now; UE5 in Phase 9 | 3D campus and fab, the five operating modes, dashboards. |

## 4. Module decomposition

| Package / module | Key types | Responsibility | Roadmap phase |
|------------------|-----------|----------------|---------------|
| `core.engine` | `Engine`, `Event` | Binary-heap future-event list with deterministic tie-breaking and lazy cancellation | 1 |
| `core.rng` | `RandomStreams` | CRC32-seeded named streams (failures, quality, sampling, release, facility, …) | 1 |
| `core.simtime` | `SimClock` | Simulated seconds ↔ UTC calendar; sun elevation and azimuth for day/night | 1 / 9 |
| `layout.campus` | `Campus`, `Building` | Site plan model and geometric validation (overlaps, roads crossing buildings) | 1 |
| `layout.placement` | `place_zone`, `ToolPlacement` | Deterministic procedural tool layout in aisle modules, plus stockers | 2 / 3 |
| `layout.cleanroom_architecture` | `CleanroomArchitecture` | FFU ceiling strips, return chases and dry coils, plenum, columns, sub-fab support units under each tool, sized mains, sensors (Phase 2) | 2 |
| `layout.amhs_network` | `RailNetwork` | Directed OHT track graph: interbay loop, intrabay loops, crossovers, airlock spur, bridge; Dijkstra with caches | 5 |
| `process.equipment` | `EquipmentType`, `EquipmentCatalog` | 32 equipment types with provenance-tagged parameters | 3 |
| `process.route` | `Route`, `RouteStep` | Template expansion of modules into the 163-step route, rework links | 4 |
| `process.timing` | `step_time` | Physics-based processing time per time model | 4 / 7 |
| `process.capacity` | `plan_capacity` | Static capacity plan, used to size tool counts | 4 / 8 |
| `physics.*` | pure functions | Deal-Grove, Rayleigh and DOF, implant charge counting, Preston, pump-down, furnace and RTP cycles, ISO 14644-1 (class limits, Annex A sampling plan), orifice pressurisation, fan curves and operating points, power-law airflow networks, psychrometrics, recovery time, cooling-tower balance, yield models, diffusion budget, solar position | 2 / 7 |
| `fab.tool` | `Tool`, `E10` | SEMI E10 state machine and time-in-state accounting | 3 / 5 |
| `fab.lot` | `Lot`, `LotStatus` | FOUP lot (25 wafers), history, defect density, yield bookkeeping | 4 |
| `fab.dispatch` | `Dispatcher` | FIFO / EDD / SPT / CR dispatch rules, hot lots, setup avoidance, full-batch-first batching | 5 / 8 |
| `fab.amhs` | `AMHS`, `TransportJob` | OHT fleet with nearest-vehicle assignment and AGV fleet; move timetables | 5 |
| `fab.quality` | `QualitySystem`, `SPCChart` | SPC (Western Electric rules 1–2), excursions, inspection UCL, rework and holds | 4 / 8 |
| `fab.cleanroom` | `CleanroomSystem`, `ZoneAir` | Air path, pressurisation network and alarms, personnel, humidity, particles, ISO 14644-1 certification, operator scenarios, design validation (Phase 2) | 2 / 6 / 7 |
| `fab.utilities` | `Facility` | Electrical, sub-fab power, cooling plant, HVAC loads, UPW, water, gases, chemicals and logistics, costs | 6 / 7 |
| `fab.kpi` | `KPITracker` | Rolling-window KPIs, bottleneck ranking, Little's-law check, history | 8 |
| `fab.alarms` | `AlarmManager` | Active alarms, event log, severities | 8 |
| `fab.model` | `FabModel` | Builds the factory and implements the MES lot life-cycle and equipment events; snapshot and frame API | 1–8 |
| `runtime.runner` | `SimulationRunner` | Real-time pacing, subscriber queues, resynchronisation | 8 |
| `api.app` | `create_app` | REST and WebSocket service, static web hosting | 8 |
| `persistence.recorder` | `PostgresRecorder` | Database writer | 8 |
| `render` | `site_plan_svg`, `fab_plan_svg`, `section_svg` | Documentation drawings generated from master data (site plan, Fab 1 plan, Fab 1 section) | 1 / 2 |

## 5. Behaviour: the lot life cycle

```mermaid
sequenceDiagram
  participant MES as MES (FabModel)
  participant AMHS as AMHS (OHT/AGV)
  participant STK as Stocker queue
  participant T as Tool (E10)
  participant Q as Quality/SPC
  MES->>AMHS: release lot at material airlock
  AMHS->>STK: deliver FOUP to stocker of first tool group
  STK->>MES: lot queued (queue_enter = now)
  MES->>MES: dispatch rule picks lot (CR/FIFO/EDD/SPT, hot lots first, batching/setups)
  MES->>AMHS: move stocker -> tool load port
  AMHS->>T: FOUP arrives (lot ARRIVED)
  T->>T: SDT setup (if reticle/beam change) then PRD processing (physics-based time)
  T->>Q: step complete: defect adders, scrap, measurement / inspection
  Q-->>MES: OK, rework (back to litho), hold (disposition), excursion (tool down)
  MES->>AMHS: next step: direct to an idle tool, or to the next group's stocker
  Note over MES,AMHS: ... 163 steps: WAT (fab out), bridge to Probe & Test, sort,<br/>back-end packaging or wafer shipment, warehouse
```

Equipment runs its own event chains alongside the lots. Failures (exponential with mean MTBF)
interrupt runs and resume them after repair. Time-based preventive maintenance (SDT) is followed by
qualification (ENG). Hidden particle excursions are cleared by PM, or found by inspection and
investigated. Operator commands (start PM, take down, restore) enter through the API.

## 6. Runtime and concurrency model

* **Single-threaded simulation.** The model, the runner and every API handler run on one asyncio
  event loop. Handlers are `async` and always see a consistent state, so no locks are needed.
* **Pacing.** Every 1/`frame_hz` s (default 4 Hz) the runner advances simulated time by
  `speed / frame_hz`. It then drains the change-set (tools and lots that changed, new moves, alarms,
  KPI and facility samples) into one frame.
* **Back-pressure.** Each WebSocket client has a bounded queue. When it overflows, the client is
  marked for resynchronisation and gets a fresh snapshot. The simulation never waits for a client.
* **Measured cost.** At the reference scale of 3,000 wafer starts per day (about 50,000 events per
  simulated day), one simulated day costs about 1 s of CPU. At 7200× that is about 8 % of one core.
  Warm-up (8 simulated days) takes about 9 s at start-up.
* **Scaling path.** (a) Run the simulation in its own process and publish frames on a broker (NATS or
  Redis Streams) so API replicas can scale out. (b) Port the kernel and the hot paths (dispatch,
  AMHS assignment) to C++ via nanobind or pybind11. Profiling decides, see ADR-002. (c) Shard several
  fab modules (Fab 1, Fab 2) into separate model processes that exchange inter-building moves.

## 7. Data architecture

```mermaid
erDiagram
  BUILDING ||--o{ ZONE : contains
  ZONE ||--o{ TOOL : hosts
  EQUIPMENT_TYPE ||--o{ TOOL : "instance of"
  EQUIPMENT_TYPE ||--o{ ROUTE_STEP : "tool group of"
  PRODUCT }o--|| ROUTE_STEP : "follows route"
  SIM_RUN ||--o{ KPI_SAMPLE : records
  SIM_RUN ||--o{ FACILITY_SAMPLE : records
  SIM_RUN ||--o{ TOOL_STATE_EVENT : records
  SIM_RUN ||--o{ LOT_EVENT : records
  SIM_RUN ||--o{ TRANSPORT_MOVE : records
  SIM_RUN ||--o{ ALARM : records
  PARAMETER }o..o{ EQUIPMENT_TYPE : "describes (path)"
```

* **Master data** (`fab.building`, `fab.zone`, `fab.equipment_type`, `fab.tool`, `fab.product`,
  `fab.route_step`, `fab.parameter`) is upserted from the JSON files when a recorder starts.
* **Run data** is append-only and keyed by `run_id` and `sim_time`. The event tables have BRIN indexes
  on `sim_time`, and can be turned into TimescaleDB hypertables without code changes.
* The view `fab.tool_state_interval` gives E10 intervals for SQL-side utilisation analyses.

## 8. The five operating modes

| Mode | Purpose | Data used | 3D behaviour |
|------|---------|-----------|--------------|
| 1 Exploration | Explore the campus and buildings | `/layout`, building descriptions | Campus overview, top view, building fly-to, cutaway, cleanroom walk (WASD) |
| 2 Manufacturing | Follow wafers through the 18 stages | `/process`, `/lots/{id}`, live lot rows | Camera follows the FOUP; litho sub-stages; stage WIP bars |
| 3 Engineering | Inspect equipment, parameters, utilities | `/equipment/{id}`, `/facility`, `/references` | E10 colouring, tool highlight, parameters with provenance badges, technical airflow view |
| 4 Factory Operations | Dispatching, start rate, maintenance, bottlenecks | `/kpi` groups, `/mes/*`, `/equipment/{id}/command` | Bottleneck table, PM, take-down and restore, chemical logistics |
| 5 Digital Twin | Monitor the whole facility | `/kpi`, `/kpi/history`, `/facility`, `/alarms`, WebSocket | KPI wall with 12 indicators, 12 live charts, event log |

Visualisation modes cut across the operating modes. **Normal** uses realistic colours and
yellow-light litho. **Technical** colours zones by ISO class and shows schematic airflow.
**Engineering** colours tools by E10 state and zones by a utilisation heat map.

## 9. Visualisation architecture

* **Now: web control centre** (`web/`). Three.js with TypeScript, instanced meshes (one draw call per
  part type, for example tool bodies, chambers, status lights, vehicles, FOUPs), CSS2D labels, canvas
  charts, and no UI framework. The client interpolates vehicles and FOUPs from move timetables
  (t0–t4), so motion stays smooth at any simulation speed while frames arrive at only 4 Hz.
  `scene/cleanroom.ts` (Phase 2) draws the architecture from `/cleanroom/architecture`:
  * instanced FFU strips, dry coils, columns, sub-fab units, people and certification pins;
  * fab levels and a section cut through local clipping planes;
  * wall openings for the walk-through route.
* **Phase 9: Unreal Engine 5 client.** A C++ plugin (`FabTwinLink`) holds the WebSocket client
  (UE `WebSockets` module), a REST client (`HTTP` module) and a replicated state store. It spawns
  instanced static meshes from `/layout`. Equipment meshes come from Blender (one asset per equipment
  `shape` and `type`, with LODs). Nanite carries the geometry, Lumen the dynamic day and night
  lighting, World Partition streams the 150 ha campus, and Pixel Streaming serves it to the cloud.
  Coordinate conversion: UE (cm, left-handed, Z up) = (x·100, −y·100, z·100) from plan metres.
  Acceptance test: the north arrow and the yellow-light litho zone appear where the SVG plan shows them.
* **Asset pipeline.** Blender is the source. It exports glTF 2.0 for the web (the procedural
  primitives used today are swapped for glTF), and USD or FBX (Datasmith) for UE5. Equipment assets
  are named after `equipment.json` type ids, so placement data binds automatically.

## 10. Deployment

| Target | How | Notes |
|--------|-----|-------|
| Windows 11 workstation | Python ≥ 3.11 venv + `pip install -e .[postgres]`, Node ≥ 20 to build `web/`, then `python -m fabsim serve` (`scripts/run_local.ps1`) | No container needed. PostgreSQL optional (native installer or Docker Desktop). |
| Linux or macOS | `scripts/run_local.sh` | Same as Windows. |
| Docker | `docker compose up` (simulation, web and PostgreSQL) | One image builds the web client and serves it from FastAPI. |
| Cloud (Phase 10) | Containers on Kubernetes: `fabsim` deployment (one simulation process per twin), managed PostgreSQL or TimescaleDB, web bundle on a CDN, UE5 Pixel Streaming on GPU node pools, OIDC reverse proxy | Configuration through environment variables (`FABSIM_DATABASE_URL`, `FABSIM_SCENARIO`, `FABSIM_CORS_ORIGINS`). |

**Security baseline (Phase 10).** OIDC authentication at the ingress, role-based authorisation for
commands (`/mes/*`, `/equipment/*/command`, `/sim/control`) versus read-only roles, CORS restricted to
known origins, TLS everywhere, and a least-privilege database role for the recorder. In the
foundation release the API is unauthenticated and meant for local use.

## 11. Non-functional requirements and current status

| Requirement | Target | Status (0.2) |
|-------------|--------|--------------|
| Faster-than-real-time simulation | ≥ 7200× at reference scale | About 55,000× of CPU headroom (≈ 1.6 s per simulated day including the Phase 2 cleanroom systems; 1 s in 0.1) |
| Telemetry latency | < 500 ms to clients | 250 ms frames |
| Determinism | Bit-identical results for a seed | Tested (`test_determinism`) |
| Test coverage of physics | Every REAL equation against a published value | 26 physics and 29 cleanroom-system test cases, 87 tests in total |
| Provenance completeness | 100 % of numeric master data tagged | 880 parameters tagged (18 REAL, 788 ESTIMATED, 46 SIMPLIFIED, 28 FICTIONAL) |
| Web client frame rate | 60 fps on an integrated GPU at campus scale | Instanced rendering; to be profiled in Phase 9 |
| Portability | Windows 11 and Linux | Pure-Python core; web client is browser-only |

## 12. Architecture risks

| Risk | Mitigation |
|------|------------|
| Python core too slow once higher-fidelity physics is added | Physics behind function interfaces; heavy solvers run as separate services or compiled extensions; profile before porting |
| UE5 and web clients diverge | Single telemetry contract with a schema version, plus contract tests in CI for both clients |
| Over-reaching realism claims | Provenance policy, reference register with a `checked` flag, docs listing the assumptions |
| JSON master data grows unwieldy | Split per building or domain, and add JSON Schema validation (Phase 2) |
| Proprietary-process expectations | Route is explicitly representative and simplified; no vendor recipes |
