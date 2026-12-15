# 07 · Development Roadmap

The project is built **module by module**. The foundation release (0.1, this repository) is a thin
**vertical slice through all ten phases**: every layer exists and works end-to-end at a basic level,
so each later phase deepens one domain without re-architecting the others.

Effort is given as relative size (S ≈ 1–2 person-weeks, M ≈ 1–2 person-months, L ≈ 3–6 person-months,
XL ≈ more than 6 person-months), as orientation for planning rather than as a commitment.

## Status overview

| Phase | Theme | Foundation 0.1 delivered | Next increment | Size |
|-------|-------|--------------------------|----------------|------|
| 1 | Factory campus and master layout | ✅ 25 buildings and yards, roads, racks, bridges, tanks; validation; SVG plans; 3D campus | Terrain, landscaping, site-specific data, gate and traffic simulation | M |
| 2 | Main fab building and cleanroom architecture | ✅ Levels, 11 classified zones (ISO 5–8), airlocks, procedural aisle layout, cleanroom design parameters | Detailed sub-fab, return chases, ceiling grid, JSON Schema validation | L |
| 3 | Industrial equipment modelling | ✅ 32 equipment types with provenance; procedural 3D tool composition; E10 status lights | Blender asset library (glTF and USD) per type with LODs; interactive sub-components | XL |
| 4 | Semiconductor manufacturing workflow | ✅ 18 stages, 163-step 15-mask route, physics-based step times, SPC, rework, holds, yield | Product-specific routes, longer FEOL and MOL, mask-set and reticle logistics | L |
| 5 | Factory automation and wafer transport | ✅ OHT rail graph (5 km), 160 vehicles, stockers, AGVs, bridge; animated moves | Congestion and blocking, OHB storage, stocker capacity, AMHS KPIs, AGV fleet routing | L |
| 6 | Industrial utilities and infrastructure | ✅ Electrical, cooling, HVAC, UPW, water, gases, chemicals and logistics balances | Equipment-level utility plant models, specialty gas, outage and redundancy scenarios, psychrometrics | L |
| 7 | Physics and engineering simulation | ✅ Deal-Grove, Rayleigh/DOF, implant, Preston, pump-down, thermal, ISO class, orifice pressurisation, fan law, cooling-tower balance | Zonal or coarse CFD for cleanroom airflow; thin-oxide, CMP pattern and diffusion models; vibration | XL |
| 8 | Operations dashboard and digital twin | ✅ Five modes, KPI wall, 12 live charts, alarms, MES commands, PostgreSQL history | Scheduling optimiser, maintenance planner, scenario manager and comparison, reports, authentication | L |
| 9 | Performance optimisation and high-fidelity visualisation | ⏳ Instanced web rendering; contract ready for UE5 | **Unreal Engine 5 client** (FabTwinLink plugin, Nanite, Lumen, World Partition, Pixel Streaming); binary telemetry | XL |
| 10 | Testing, validation and deployment | ✅ 57 automated tests (physics, model invariants, API, DB); Docker and local scripts | CI pipeline, load tests, validation against reference models and real data, cloud deployment, security hardening | L |

## Phase details

### Phase 1: Factory campus and master layout
* **Objective:** a coherent, buildable campus master plan as data.
* **Done in 0.1:** `campus_layout.json`; geometric validation (no overlaps, roads clear of buildings);
  generated site plan; 3D campus with night lighting.
* **Next:** grading and terrain, landscaping, parking and traffic flows, security zones, a
  site-specific variant (climate, wind rose, utility tie-ins).
* **Exit criteria:** campus passes validation; every brief-listed facility is present with
  documented adjacencies (met for 0.1).

### Phase 2: Main fab building and cleanroom architecture
* **Done:** six-level section, zones with ISO class, FFU coverage and face velocity, airlocks,
  procedural aisle and stocker layout, yellow-light litho.
* **Next:** explicit return-air chases and plenum geometry, sub-fab equipment placement (pumps and
  abatement under each tool), fire and egress, cleanroom certification test simulation
  (ISO 14644-1 sampling locations and statistics).
* **Exit:** zone schedule matches the facility design basis; layout regenerates for any start rate.

### Phase 3: Industrial equipment modelling
* **Done:** equipment catalogue with provenance, procedural 3D composites (EFEM, load ports,
  chambers, scanner modules, platens, beamlines), E10 status towers.
* **Next:** Blender asset library: one glTF (web) and USD/FBX (UE5) per equipment type, LOD0–2,
  named sub-components (load ports, EFEM robot, chambers) for interactive inspection and animation
  (door open, robot hand-off, platen rotation).
* **Exit:** every equipment type has an asset; assets bind to placement data by type id.

### Phase 4: Semiconductor manufacturing workflow
* **Done:** route template engine, 163 steps, physics-based timing, sampling, SPC, rework, holds,
  probe and back-end.
* **Next:** product-specific routes (logic versus MCU), mask-set and reticle management (reticle
  stocker, inspection, pellicles), wafer-level tracking (E90 style), test-wafer and monitor-wafer flows.
* **Exit:** each of the 18 stages produces traceable outputs per lot and wafer.

### Phase 5: Factory automation and wafer transport
* **Done:** rail graph, nearest-vehicle assignment, stockers, AGVs, bridge, timetable animation.
* **Next:** zone-blocking congestion model, overhead buffers, stocker capacity and crane cycles,
  vehicle charging and maintenance, AMHS KPIs (delivery time distribution, blocking); E84 and E87
  style handshakes in the event log.
* **Exit:** AMHS delivery-time distribution within agreed tolerance of a reference model.

### Phase 6: Industrial utilities and infrastructure
* **Next:** component-level plants (individual chillers with part-load COP curves, pumps, cooling
  tower cells, UPW skids, ASU), specialty gas consumption, outage scenarios (grid dip → UPS → generator
  start; chiller trip; UPW excursion) and their production impact.
* **Exit:** utility balances close within 1 %; outage scenarios propagate to tools and lots.

### Phase 7: Physics and engineering simulation
* **Next:** cleanroom airflow beyond the well-mixed model (zonal network or offline CFD with
  OpenFOAM, imported as velocity fields for the technical view); thin-oxide (Massoud) and CMP
  pattern-density models; dopant diffusion with charge-state models; vibration propagation for litho
  bays. Heavy solvers run as separate services.
* **Exit:** each upgraded model is verified against published benchmarks and keeps its function interface.

### Phase 8: Operations dashboard and digital twin
* **Next:** scenario manager (save, fork, compare runs from PostgreSQL), dispatching and scheduling
  optimiser experiments, maintenance planner, shift reports, KPI drill-downs (lot genealogy, tool
  E10 Pareto), user roles.
* **Exit:** an engineer can run a what-if (for example a dispatch rule or PM policy) and get a
  comparison report.

### Phase 9: Performance optimisation and high-fidelity visualisation
* **UE5 client plan:**
  1. `FabTwinLink` C++ plugin: WebSocket client (`WebSockets` module), REST (`HTTP` module), typed
     structs matching the [telemetry contract](08_api_and_telemetry_contract.md), state store, timetable
     interpolation.
  2. Level generation from `/layout`: World Partition cells per building; hierarchical instanced
     static meshes for tools, rails and stockers; Nanite for equipment and structure.
  3. Lumen lighting driven by the sun vector from telemetry (day/night); interior lighting schedules.
  4. Interaction: equipment inspection widgets (UMG), follow-lot camera, cutaway via material
     parameter collections, walk mode with collision, VR option.
  5. Pixel Streaming for browser access from the cloud.
* **Performance work:** binary telemetry (MessagePack or FlatBuffers), interest management
  (subscribe per building), simulation in its own process with a broker, profiling the Python hot
  paths (C++ via nanobind if needed).
* **Exit:** UE5 client at ≥ 60 fps on the reference GPU with the full campus, parity with web features.

### Phase 10: Testing, validation and deployment
* **Next:** CI (lint, type-check, tests, web build), contract tests shared by the web and UE5
  clients, load tests (100+ clients), validation report (queueing approximations, cross-model
  comparison, physics benchmarks), Helm chart, OIDC, backup and restore of PostgreSQL, release process.
* **Exit:** reproducible deployment to a cloud environment, plus a signed-off validation report.

## Prioritised backlog (next 10 items)

1. JSON Schema for all master-data files, validated in CI.
2. AMHS congestion (zone blocking) and stocker capacity.
3. Scenario manager: persist and compare runs (uses the existing `sim_run` tables).
4. Blender asset pipeline proof: one litho cell and one cluster tool as glTF, swapped into the web client.
5. UE5 `FabTwinLink` spike: connect, snapshot, render tools as instances, animate OHT vehicles.
6. Product-specific routes and reticle logistics.
7. Utility outage scenarios (grid dip, chiller trip) with production impact.
8. Binary telemetry and per-building subscriptions.
9. Operator and shift model.
10. CI pipeline with contract tests.

## Risk register

| Risk | Likelihood | Impact | Response |
|------|------------|--------|----------|
| Scope creep toward a proprietary-grade fab model | High | High | Representative processes only; provenance policy; phase exit criteria |
| UE5 effort under-estimated | Medium | High | Web client already usable; UE5 consumes the existing contract; time-boxed spike first |
| Python performance at higher fidelity | Medium | Medium | Measured headroom; compiled hot paths; separate solver services |
| Lack of real calibration data | High | Medium | Keep ESTIMATED labels; design the calibration workflow; seek public datasets |
| Asset production cost (Blender) | Medium | Medium | Procedural fallback geometry already in place; prioritise the most visible tools |
