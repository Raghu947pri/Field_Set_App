# Semiconductor Fabrication Mega-Factory Simulator: VF-1 Digital Twin

An engineering-grade, interactive **digital twin of a 300 mm semiconductor fabrication campus**. It
combines a discrete-event factory simulation with simplified, scientifically grounded process and
facility physics, a live REST/WebSocket telemetry service, PostgreSQL history and a 3D web control
centre. An Unreal Engine 5 client for high-fidelity walk-throughs is planned on the same contract.

![Fab 1 cutaway with live production](docs/img/screenshot_fab.jpg)

> **Honesty first.** Every number carries a provenance tag: **REAL** (published and cited),
> **ESTIMATED**, **SIMPLIFIED** (model assumption) or **FICTIONAL** (demo). The campus, products and
> costs are fictional. The process route is a representative, simplified CMOS flow, not any
> company's proprietary process. See [docs/06](docs/06_data_provenance.md).

## What is in this foundation release (0.1)

| Area | Delivered |
|------|-----------|
| Campus master plan | 150 ha site, 25 buildings and yards: fab, expansion pad, probe & test, assembly & packaging, R&D, QA/FA labs, CUB, cooling towers, UPW, WWT, bulk and specialty gas, bulk chemicals, hazardous waste, substation, generators, warehouse, offices, fire station; plus roads, pipe racks and bridges |
| Fab 1 | Six-level section (sub-fab → waffle slab → ballroom cleanroom → plenum → interstitial), 8 cleanroom zones (ISO 5 litho with yellow light, ISO 6 elsewhere), airlocks, 234 tools placed procedurally |
| Equipment | 32 equipment types (EUV, ArF-immersion and KrF litho cells, etch, CVD, ALD, PVD, ECP, furnaces, RTP, implanters, CMP, wet clean, metrology and inspection, WAT, probe, back-end) with SEMI E10 states, failures, PM and qualification |
| Process | All 18 stages; 163-step, 15-mask route with a re-entrant M1–M3 dual-damascene loop; step times from Deal-Grove, Rayleigh, implant charge counting, Preston, pump-down and more |
| Automation | MES dispatching (CR, FIFO, EDD, SPT, hot lots, setup avoidance, full-batch-first batching), 5 km OHT rail network with 160 vehicles, stockers, AMHS bridge, AGVs |
| Quality | SPC with Western Electric rules, litho rework, engineering holds, defect excursions with inspection detection, negative-binomial die yield |
| Utilities | Electrical load and transformer N-1, chillers and cooling towers, MAU and exhaust fans, 26k FFUs, cleanroom pressure, particles (ISO class) and temperature control, UPW, water balance, N₂, chemical tanks and truck deliveries, cost model |
| Control centre | Web client with the five modes **Exploration, Manufacturing, Engineering, Factory Operations, Digital Twin**; cutaway, walk mode, follow-a-lot, normal / technical (airflow) / engineering views, day/night cycle, KPI wall, live charts, alarms |
| Platform | FastAPI REST + WebSocket, PostgreSQL schema and recorder, 57 automated tests |

Reference operating point (simulated): **3,000 wafer starts per day** (about 90k per month),
269 tools, about 800 lots of WIP, 6.5-day cycle time (X-factor ≈ 2.8), ≈ 90 % die yield,
≈ 75 MW site load, ≈ 12,000 m³/day water intake. These are outputs of a model built on estimated
inputs, not data from a real fab.

### Screenshots

| Campus overview (Exploration) | Engineering inspector (E10 colours, physics timing, provenance badges) | Digital Twin control centre |
|---|---|---|
| ![campus](docs/img/screenshot_campus.jpg) | ![engineering](docs/img/screenshot_engineering.jpg) | ![digital twin](docs/img/screenshot_digital_twin.jpg) |

## Documentation

| # | Document |
|---|----------|
| 01 | [System architecture](docs/01_system_architecture.md) |
| 02 | [Technology evaluation and selection (ADRs)](docs/02_technology_selection.md) |
| 03 | [Factory master plan](docs/03_factory_master_plan.md) |
| 04 | [Process flow and equipment](docs/04_process_flow_and_equipment.md) |
| 05 | [Simulation and engineering models (equations, assumptions)](docs/05_simulation_and_engineering_models.md) |
| 06 | [Data provenance policy](docs/06_data_provenance.md) |
| 07 | [Development roadmap (10 phases)](docs/07_development_roadmap.md) |
| 08 | [API and telemetry contract](docs/08_api_and_telemetry_contract.md) |

## Quick start

Requirements: **Python 3.11+**, and **Node.js 20+** to build the web client. PostgreSQL 14+ is optional.

### Windows 11 (PowerShell)

```powershell
cd fab-simulator
.\scripts\run_local.ps1            # creates .venv, installs, builds the web UI, starts the server
# then open http://127.0.0.1:8000
```

### Linux / macOS

```bash
cd fab-simulator
./scripts/run_local.sh
```

### Manually

```bash
cd fab-simulator
python -m venv .venv && . .venv/bin/activate        # Windows: .venv\Scripts\Activate.ps1
pip install -e ".[postgres,dev]"
(cd web && npm install && npm run build)
python -m fabsim serve --port 8000                  # about 10 s warm-up, then open http://127.0.0.1:8000
                                                    # KPIs settle about two cycle times (~2 weeks simulated) after start
```

### Docker (simulation + web + PostgreSQL)

```bash
cd fab-simulator
docker compose up --build
```

### Useful commands

```bash
python -m fabsim run --days 10           # headless run, daily KPIs
python -m fabsim run --days 5 --starts 4500
python -m fabsim plan                    # capacity plan per tool group
python -m fabsim validate                # master-data consistency checks
python -m fabsim render-plan             # regenerate docs/img/*.svg from the master data
python -m fabsim serve --db postgresql://user:pass@localhost:5432/fabsim   # record telemetry
python -m pytest                         # tests (set FABSIM_TEST_DATABASE_URL to include the DB test)
```

Web development with hot reload: run `python -m fabsim serve`, then `cd web && npm run dev` and
open http://localhost:5173 (Vite proxies `/api` and `/ws`).

## Using the control centre

* **Exploration:** campus overview, top view, click a building, *Fab 1 cutaway*, *Walk the cleanroom*
  (W/A/S/D, drag to look, Shift = run, Esc = leave).
* **Manufacturing:** the 18 stages with live WIP; *Follow* a random or hot lot. The camera tracks its
  FOUP, and the panel shows its route position, history and litho coat/expose/develop times.
* **Engineering:** click any tool for its E10 state, running recipe, physics timing breakdown and
  provenance-tagged parameters; utilities and cleanroom zone table.
* **Factory Operations:** dispatch rule, wafer start rate, bottleneck ranking, start PM, take a tool
  down or restore it, chemical tank logistics, alarms.
* **Digital Twin:** KPI wall (WIP, throughput, utilisation, yield, defects, cleanroom, water,
  electricity, chemicals, downtime, cost, efficiency), live charts and the event log.
* Top bar: simulation speed (pause, 60× to 7200×). Toolbar: Normal / Technical / Engineering views,
  cutaway, labels, airflow.

## Repository layout

```
fab-simulator/
  data/        master data (JSON, provenance-tagged): campus, zones, process flow, equipment, utilities, references, scenario
  fabsim/      simulation core (core, layout, process, physics, fab, runtime, api, persistence, render)
  web/         Three.js + TypeScript control centre
  db/          PostgreSQL schema
  docs/        architecture, master plan, models, roadmap, API contract, generated plans
  tests/       pytest suite
  scripts/     local run scripts (Windows / Unix)
  tools/       maintenance utilities
```
