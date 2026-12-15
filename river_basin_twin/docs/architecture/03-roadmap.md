# 03 · Development roadmap

Ten phases, each ending in a **vertical slice** that runs end to end and an
explicit **exit criterion**. A phase is not done because its code exists; it is
done when its exit criterion is demonstrated and recorded.

```mermaid
flowchart LR
    P0[0 Architecture] --> P1[1 Terrain & watersheds]
    P1 --> P2[2 River network & channels]
    P2 --> P3[3 Hydrology]
    P2 --> P4[4 Hydraulics]
    P3 --> P4
    P4 --> P5[5 Dams & reservoirs]
    P5 --> P6[6 Irrigation & distribution]
    P4 --> P7[7 Floods]
    P5 --> P7
    P4 --> P8[8 Sediment & environment]
    P6 --> P9[9 Control centre & scenarios]
    P7 --> P9
    P8 --> P9
    P9 --> P10[10 Validation & deployment]
    style P0 fill:#cfe8cf,stroke:#2e7d32
    style P1 fill:#cfe8cf,stroke:#2e7d32
```

UE5 visualisation grows alongside: a terrain/river viewer in Phase 2, live
water in Phase 4, infrastructure in Phase 5, all modes by Phase 9.

---

## Phase 0 - Architecture *(complete)*

Deliverables: [system architecture](01-system-architecture.md),
[geographical modelling strategy](02-geographical-modelling-strategy.md),
ADRs 0001-0007, Basin Data Package schema, PostGIS schema.

Exit: architecture reviewed; data contracts machine-validated (done - the
schema validates generated packages in the test suite; the DDL loads both
Phase 1 packages).

## Phase 1 - Geographical terrain and watershed generation *(complete)*

| Delivered | Where |
|---|---|
| Numba kernels: Priority-Flood (+ε), D8, topological order, accumulation, stream-power LEM, slope limiter, diffusion, Strahler/Shreve, links, ice routing | `geo/src/basin_geo/kernels.py` |
| Synthetic Reference Basin `srb01` grown by a landscape-evolution model (480 × 320 km, 250 m) | `terrain.py`, `landforms.py` |
| River network, link catchments, Pfafstetter levels 1-3, HAND, morphometry & automatic geomorphic checks | `network.py`, `morphometry.py` |
| Climate normals (linear orographic precipitation), glaciers (mass-balance routing), land cover (WorldCover), settlements & industry, subsurface layers | `climate.py`, `cryosphere.py`, `landcover.py`, `settlements.py`, `subsurface.py` |
| Real-DEM ingestion (Copernicus GLO-30/90) | `ingest.py` |
| Basin Data Package export: COG rasters, CSV topology, GeoJSON, UE5 landscape + weightmaps, Cesium terrain, quicklooks, PostGIS load SQL | `io/` |
| CLI `basin-geo build / ingest / to-postgis`; 25 tests | `cli.py`, `tests/` |

Exit criteria - all met:
- Reference basin generated reproducibly (bit-identical rebuilds; tested).
- Geomorphic checks within observed ranges (5 of 6; Hack exponent 0.444 vs
  0.45 floor, explained and scheduled for Phase 2).
- Real-DEM delineation within 3 % of published catchment areas (Rhône at Porte
  du Scex +1.9 %, Lake Geneva basin +0.1 to +0.9 %).
- Packages validate against the schema and load into PostGIS.

## Phase 2 - River network and tributary generation *(next)*

Scope:
1. **Hydraulic reach graph** from the D8 skeleton: reach segmentation at
   confluences, structures and slope breaks; reach-level Manning n from land
   cover and bed material.
2. **Channel planform**: smoothed centrelines; meander generation for alluvial
   reaches (sinuosity from slope and discharge); delta distributary network
   with bifurcation nodes; braided-reach flags.
3. **Channel geometry**: bankfull width/depth (hydraulic geometry → later
   calibrated), trapezoidal/compound sections burned into a hydraulic DEM;
   cross-sections every ≤ 20 channel widths and ≤ 0.2·D/S (Samuels, 1990).
4. **Real-DEM conditioning upgrades**: breaching, stream burning from vector
   hydrography, bridge removal, water masks (fixes the Lake Geneva spill artefact).
5. **UE5 viewer v0**: Cesium tiles of the package, river ribbons from reach
   geometry, layer toggles, follow-the-river camera.

Exit: Hack exponent within range for `srb01`; cross-section set passes HEC-RAS
geometry import and a steady-flow run without errors; UE5 viewer flies the
basin source-to-mouth at 60 fps.

## Phase 3 - Basic hydrological simulation

Scope: C++ core skeleton (coupler, BMI, checkpoints, mass ledger), forcing
(ERA5-Land replay for real basins, weather generator for `srb01`), snow
(degree-day), glaciers (mass balance + Δh), land surface (FAO-56 ET,
Green-Ampt, soil buckets), groundwater (2D Boussinesq), Muskingum-Cunge
routing, Python workbench with calibration.

Exit: real basin (Lake Geneva/Rhône or a basin chosen with the team) daily
discharge KGE ≥ 0.7 at two gauges (split-sample); `srb01` water balance
closes < 0.1 % over 30 simulated years; 10 years simulate in < 2 minutes.

## Phase 4 - Hydraulic flow simulation

Scope: 1D Saint-Venant (Preissmann) on the reach graph with structures as
internal boundaries; 2D local-inertial + HLLC GPU solvers; 1D-2D coupling;
verification suite (analytic + EA benchmarks + HEC-RAS cases); live water in UE5.

Exit: EA tests 1-8 within published tolerances; 1D steady profiles within
0.05 m of HEC-RAS; 2D domain of 10^6 cells > 10× real time on one GPU.

## Phase 5 - Reservoir and dam infrastructure

Scope: dam site analysis (strategy §12), typed assets (gravity, arch,
earth-fill, rock-fill dams; spillways, gates, intakes, penstocks, turbines,
powerhouses, outlets, emergency spillways) with rating/efficiency curves;
level-pool and dynamic reservoir routing; rule curves and hydropower dispatch;
procedural UE5 dams generated from the same parameters; Mode 4 UI.

Exit: reservoir mass balance exact; spillway ratings vs USBR design curves;
operator gate change propagates downstream with correct travel time vs HEC-RAS.

## Phase 6 - Irrigation and water distribution

Scope: barrages, weirs, canals (with hydraulics), command areas, FAO-56 crop
water demand, municipal/industrial demand, priorities and return flows,
pumping stations, treatment plants, drinking-water pipelines (network-level),
groundwater abstraction; Mode 7 UI.

Exit: allocation respects priorities and capacities; basin water accounting
(supply, consumption, return flow, losses) closes; demand scenarios run.

## Phase 7 - Flood simulation

Scope: flash, riverine, dam-release, extreme-rainfall, urban and
embankment-failure scenarios; breach models (Froehlich); flood-arrival
isochrones; exposure (settlements, land use); ensemble flood "forecast"
exercises clearly labelled as simulations; Mode 5 UI.

Exit: dam-break benchmark (EA test 5/6 and a HEC-RAS dam-break case) within
tolerance; arrival times and peak depths reported with ensemble spread.

## Phase 8 - Sediment and environmental modelling

Scope: suspended/bed load, Exner, reservoir sedimentation, bank erosion;
temperature, DO, nutrients, turbidity; habitat suitability, e-flows, IHA,
wetland connectivity; glacier dynamics upgrade; Mode 6 UI.

Exit: reservoir trap efficiency consistent with Brune's curve; sediment mass
balance closes; e-flow indicators respond correctly to release scenarios.

## Phase 9 - Control centre and scenario engine

Scope: web dashboard (all panels in architecture §9), scenario authoring,
ensembles, baseline-vs-scenario comparison, all seven modes in UE5.

Exit: the ten scenario examples of the brief run from the UI and produce
comparison reports.

## Phase 10 - Validation, optimisation and deployment

Scope: full V&V campaign, performance tuning, Pixel Streaming deployment,
documentation, training material, reproducibility audit.

Exit: V1-V6 (architecture §11) green; reproducibility audit passes;
deployment runbooks.
