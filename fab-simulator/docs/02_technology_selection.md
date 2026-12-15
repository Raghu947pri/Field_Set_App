# 02 · Technology Evaluation and Selection

The brief listed preferred technologies: Unreal Engine 5 (or Unity), C++/C# for simulation logic,
Python for scientific computation, Blender, PostgreSQL, WebSocket and REST. This document evaluates
them against the project's actual requirements before committing, and records the decisions as
ADRs.

> Licensing and product details change. The statements below reflect publicly documented
> capabilities at the time of writing. **Verify licence terms before procurement.**

## 1. Decision summary

| Concern | Decision | Status |
|---------|----------|--------|
| Authoritative simulation | **Python 3.11+ discrete-event core (`fabsim`)** with a custom kernel; hot paths portable to C++ | Implemented |
| Scientific and engineering models | **Python** pure functions (math only, no heavy dependencies); NumPy/SciPy and external solvers where fidelity requires them | Implemented |
| Service interface | **FastAPI**: REST with OpenAPI, plus WebSocket telemetry (JSON, schema v1) | Implemented |
| Structured factory data | **Version-controlled JSON master data**, loaded into **PostgreSQL 14+** with run and telemetry history; TimescaleDB optional | Implemented |
| Control centre and technical 3D | **Three.js + TypeScript + Vite** web client | Implemented |
| High-fidelity walk-through | **Unreal Engine 5** client consuming the same API | Planned, Phase 9 |
| 3D asset authoring | **Blender**, exported as glTF 2.0 (web) and USD/FBX via Datasmith (UE5) | Planned, Phases 3 and 9 |
| Real-equipment connectivity | Adaptor service: SECS/GEM (E5/E30/E37), GEM300 (E40/E87/E90/E94) and OPC UA, mapped onto the same telemetry | Planned, beyond Phase 10 |

## 2. Requirements that drive the choice

| ID | Requirement (from the brief) | Weight |
|----|------------------------------|--------|
| R1 | Engineering credibility: models must be inspectable and testable, with explicit assumptions | 5 |
| R2 | Campus-scale, high-fidelity 3D: walk inside buildings, cutaways, day/night | 4 |
| R3 | Live telemetry and dashboards (control centre, digital twin) | 5 |
| R4 | Local execution on Windows 11 | 4 |
| R5 | Future cloud deployment | 3 |
| R6 | Development velocity and a modular, phase-by-phase build | 4 |
| R7 | Integration (REST, WebSocket, PostgreSQL, future factory systems) | 4 |
| R8 | Licence and cost risk | 3 |

## 3. Visualisation engine evaluation

Scores run from 1 (poor) to 5 (excellent) against the requirements above.

| Criterion (weight) | Unreal Engine 5 | Unity 6 (HDRP/URP) | Web: Three.js / Babylon.js | NVIDIA Omniverse (OpenUSD) |
|--------------------|-----------------|--------------------|----------------------------|-----------------------------|
| R2 fidelity at campus scale (4) | **5**: Nanite virtualised geometry, Lumen dynamic GI for day/night, World Partition streaming, large-world coordinates | 4: HDRP quality is high; massive geometry needs more manual LOD and occlusion work | 2: WebGL2/WebGPU, instancing; fidelity limited by browser GPU budgets | 5: RTX path tracing, physically based; needs RTX-class GPUs |
| R3 dashboards and control centre (5) | 2: UMG is workable but slow to build data-dense UIs | 3: UI Toolkit is better, still a game UI | **5**: native web UI, charts, zero install | 3: Kit extensions, Python UI |
| R4 Windows 11 local (4) | 4: heavy install (tens of GB), strong GPU | 4 | **5**: browser only | 3: RTX GPU requirement |
| R5 cloud (3) | 4: Pixel Streaming (GPU servers) | 3: Render Streaming | **5**: static hosting plus API | 4: Omniverse cloud and streaming options |
| R6 velocity (4) | 3: C++ build cycles; Blueprints help | 4: C# iteration speed | **5**: hot reload, small codebase | 3: smaller ecosystem |
| R7 integration (4) | 4: HTTP and WebSockets modules, Datasmith for CAD/BIM | 4: .NET ecosystem, Pixyz for CAD | **5**: same origin as the API | **5**: OpenUSD, connectors |
| R8 licence and cost risk (3) | 3: royalty for games; seat-based subscription for non-game commercial use above a revenue threshold (verify) | 3: subscription tiers (verify) | **5**: MIT/Apache licences | 3: enterprise licensing for production use (verify) |
| **Weighted total, control-centre role (/135)** | 95 | 97 | **123** | 100 |
| **Weighted total, high-fidelity walk-through role (/120)**: R2 weight 5, R3 weight 1, R2 ≥ 4 required | **92** | 89 | not eligible (R2 = 2) | 93 |

R1 (engineering credibility) is not scored here because it belongs to the simulation layer, not the
renderer (section 4).

**Reading the result.** No single engine wins every role.

* **Control centre, dashboards, integration, everyday engineering** (R3, R6, R7): the **web stack**
  wins clearly.
* **Photoreal, walkable, campus-scale experience** (R2): the web stack cannot reach the required
  fidelity. UE5, Omniverse and Unity score within a few points of each other. **UE5 is selected** for
  four reasons: it is the brief's stated preference; World Partition and Nanite suit a 150 ha campus
  with dense equipment geometry; Pixel Streaming covers cloud delivery; and it runs on mainstream
  Windows 11 GPUs, whereas Omniverse targets RTX-class GPUs. Unity remains the fallback, and
  Omniverse the option if CAD/BIM federation becomes a requirement.

This leads to a **two-client architecture over one simulation contract** (ADR-001, ADR-004):

* The **web client** is built first. It doubles as the reference implementation of the telemetry
  contract and is useful from day one.
* The **UE5 client** is built in Phase 9, once the geometry, equipment assets and contract are stable.
  It consumes exactly the same API, so no simulation logic is duplicated in the engine.
* **Unity 6** is a viable alternative for the high-fidelity client if the team's skills are in C#.
  The contract makes this a reversible choice. **Omniverse** is the natural option if the twin later
  has to federate with CAD/BIM and vendor USD assets. OpenUSD export is in the backlog.

## 4. Simulation language and kernel

| Option | Pros | Cons | Verdict |
|--------|------|------|---------|
| **Python** (custom kernel) | Fastest iteration; scientific stack; readable models for engineers; trivial integration with FastAPI and PostgreSQL | Slower per event than compiled code | **Chosen for Phases 1–8.** Measured about 50,000 events and about 1 s CPU per simulated day at 90k wafer starts per month, which is ample for real-time at up to 7200×. |
| C++ | Peak performance; can live inside UE5 | Slow iteration; harder for process engineers to read and extend | **Escape hatch:** port the kernel and hot loops via nanobind or pybind11 if profiling demands |
| C# | Good performance; Unity-native | Couples the simulation to one engine; smaller scientific ecosystem | Not chosen; contradicts the engine-agnostic principle |
| Commercial DES (AnyLogic, Siemens Plant Simulation, AutoSched AP) | Mature, validated fab libraries | Licences; closed models; weaker fit for a custom 3D twin and provenance tagging | Useful for **cross-validating** results (Phase 10) |

**Kernel: custom versus SimPy.** SimPy's generator processes are elegant, but its state lives inside
suspended coroutines, which are hard to snapshot, inspect or port. The custom kernel (about 100 lines)
uses explicit state machines and callbacks with a binary heap. It is deterministic, easy to serialise
later, and maps one-to-one onto a C++ priority queue. See ADR-003.

## 5. Data and messaging

| Concern | Options considered | Decision |
|---------|--------------------|----------|
| Master data | Database-first; spreadsheets; JSON or YAML in git | **JSON in git** (reviewable diffs, CI validation, one source for every client), compact provenance tuples `[value, unit, R/E/S/F, ref, note]` |
| Runtime and history store | PostgreSQL; PostgreSQL + TimescaleDB; InfluxDB; Parquet files | **PostgreSQL 14+** (relational master data and JSONB payloads in one store, as the brief prefers); event tables designed for an optional TimescaleDB upgrade |
| Live telemetry | WebSocket; Server-Sent Events; MQTT; gRPC streaming | **WebSocket**: bidirectional, native in browsers and UE5. JSON v1 now; MessagePack or FlatBuffers when frames grow (Phase 9) |
| Integration API | REST; GraphQL; gRPC | **REST + OpenAPI** (auto-generated by FastAPI) |
| Real-factory data (future) | SECS/GEM + GEM300; OPC UA; MQTT Sparkplug B | Adaptor service per protocol that maps equipment events onto `ToolBrief`/E10 and lot events, so the same UI shows real and simulated fabs |

## 6. Web client stack

* **Three.js** (MIT): mature, small, and instancing-friendly. Babylon.js was equally capable; Three.js
  was chosen for its ecosystem and lower abstraction cost.
* **TypeScript** with strict mode: the telemetry contract is typed in `web/src/types.ts`.
* **Vite**: dev server with a proxy to the simulation (`/api`, `/ws`) and production bundling.
* **No UI framework.** The panels are plain DOM through a 20-line `h()` helper, and charts use a
  dependency-free canvas line chart. This keeps the bundle and the dependency risk small. React or
  Svelte can be introduced in Phase 8 if the UI grows.

## 7. 3D asset pipeline (Phases 3 and 9)

| Item | Convention |
|------|------------|
| Units | Metres in data, Blender and glTF; centimetres in UE5 (×100 on import) |
| Axes | Plan data: x east, y north, z up (right-handed). Blender: Z up. glTF and Three.js: Y up (X = x − cx, Y = z, Z = −(y − cy)). UE5: left-handed Z up (X = x, Y = −y, Z = z, in cm) |
| Naming | Mesh asset per `equipment.json` id (for example `LITHO-EUV.glb`), with LOD0–LOD2 |
| Pivot | Footprint centre at floor level; the "front" (load-port side) faces +X before rotation |
| Materials | PBR metal-roughness; colour-coding stays a runtime material parameter so engineering views can recolour |

## 8. Architecture Decision Records

**ADR-001 Engine-agnostic simulation service as the single source of truth.**
*Context:* several clients (web, UE5, BI), plus future real data.
*Decision:* the simulation runs as a service with a published contract, and clients render only.
*Consequences:* duplicated logic is avoided and clients can be swapped; latency budget is about
250 ms, so clients interpolate.

**ADR-002 Python for the simulation core, with a compiled escape hatch.**
*Decision:* Python 3.11+ for Phases 1–8. Hot paths are isolated (`core.engine`, `fab.dispatch`,
`fab.amhs`) so they can be ported to C++ via nanobind if profiling shows the need.
*Evidence:* about 1 s CPU per simulated day at 3,000 wafer starts per day.

**ADR-003 Custom deterministic event kernel instead of SimPy.**
*Decision:* binary heap ordered by (time, sequence), with callbacks and explicit state machines.
*Consequences:* deterministic ordering, inspectable state, portable; slightly more code in the models.

**ADR-004 Web client first, UE5 high-fidelity client in Phase 9.**
*Decision:* build the control centre and technical 3D in Three.js now; UE5 consumes the same API later.
*Consequences:* early usable product; the UE5 effort concentrates on fidelity, not plumbing.

**ADR-005 JSON master data in git, PostgreSQL for runtime and history.**
*Decision:* master data is code-reviewed JSON, upserted into PostgreSQL by the recorder; runs are
append-only.
*Consequences:* reproducible scenarios; the database can always be rebuilt from git plus run logs.

**ADR-006 WebSocket telemetry with snapshot + delta frames, schema version 1.**
*Decision:* one snapshot on connect, then 4 Hz frames carrying changed tools and lots, new moves with
timetables and paths, alarms, and KPI and facility samples. Slow clients are resynchronised.
*Consequences:* small frames, smooth client interpolation; JSON is easy to debug and can move to
binary later.

**ADR-007 Mandatory provenance classification.**
*Decision:* every numeric master-data value is a provenance tuple; REAL values must cite
`references.json`.
*Consequences:* engineering honesty is enforced by tests (`test_every_real_parameter_cites_a_reference`).

**ADR-008 Plan coordinate system and units.**
*Decision:* SI units; plan coordinates in metres (x east, y north, z up) with the origin at the
south-west corner of the site; conversions are defined once per client (section 7).

**ADR-009 Procedural layout from zone rules.**
*Decision:* tool positions are generated deterministically from zones, footprints and the capacity
plan, not hand-placed. *Consequences:* scenario changes (start rate) re-layout the fab automatically;
hand-tuned layouts can be supplied later as overrides.

**ADR-010 SEMI-standard vocabulary.**
*Decision:* use SEMI E10 states, E79-style OEE, FOUP and E87-style carrier terms, and GEM300 names
for the future integration layer, so the twin speaks the industry's language and can map real data.
