# 03 · Original Semiconductor Manufacturing Complex Plan (preserved copy)

> **Do not edit anything under `fab-simulator/`.** It is a byte-for-byte copy of the original plan,
> kept for reference. All integration work happens in folders 04–12.

## Source

| Item | Value |
|------|-------|
| Plan | **Semiconductor Fabrication Mega-Factory Simulator: VF-1 Digital Twin** (a fictional 300 mm fab campus) |
| Repository | `Raghu947pri/Field_Set_App` (GitHub) |
| Branch | `claude/festive-ritchie-mir8kd` |
| Pull request | #5, "Add fab mega-factory simulator: architecture, master plan, roadmap and working foundation", draft, open |
| Snapshot commit | `c62dc11e09c994adaed36aebdbd37e58a61269f5` (2026-12-15 02:41 UTC, "Add architecture, master plan, technology selection and roadmap docs") |
| Produced by | Claude Code cloud session "Semiconductor fabrication simulator" |
| Files copied | 104 files, 15,623 lines (8 design documents, 7 master-data JSON files, Python simulation core, TypeScript 3D client, SQL schema, tests, images) |
| Copy method | `git archive c62dc11 fab-simulator` → this folder. Every file was compared with its git blob: **0 mismatches** |
| Integrity manifest | [`SOURCE_MANIFEST.sha256`](SOURCE_MANIFEST.sha256) |
| Original brief | [`ORIGINAL_BRIEF_FROM_SESSION.md`](ORIGINAL_BRIEF_FROM_SESSION.md): the messages you typed to the producing session, verbatim. The brief defines the plan's full scope; the code implements only part of it |

> **The source is still changing.** When this snapshot was taken (2026-12-15, about 11:30 UTC), the
> session that produced the plan was **still running** and had unpushed work (its current task was
> reworking the gowning building and the fab sub-fab in 3D). Later pushes to the branch are **not**
> in this copy. Re-snapshot before Phase 2 starts (work package WP-1.4 in the
> [roadmap](../10_Integration_Roadmap/MASTER_IMPLEMENTATION_ROADMAP.md)).

## What the original plan contains

| Document | Content |
|----------|---------|
| `fab-simulator/README.md` | Overview, quick start (Windows 11, Linux, Docker), control-centre guide |
| `docs/01_system_architecture.md` | Layers, module decomposition, lot life cycle, runtime model, data model, five operating modes, deployment, NFRs, risks |
| `docs/02_technology_selection.md` | Weighted evaluation of UE5, Unity 6, Three.js, Omniverse; ADR-001 to ADR-010 |
| `docs/03_factory_master_plan.md` | 150 ha campus, 25 buildings and yards, Fab 1 six-level section, 11 classified zones (ISO 5–8), AMHS, utilities, flows, phasing |
| `docs/04_process_flow_and_equipment.md` | 18 manufacturing stages, 163-step 15-mask route `VF1-CMOS15`, 32 equipment types, quality loops, two fictional products (AX9, MC4) |
| `docs/05_simulation_and_engineering_models.md` | DES framework, SEMI E10 states, AMHS, capacity planning, process physics, yield, facility models, KPIs, assumptions register A1–A12 |
| `docs/06_data_provenance.md` | REAL / ESTIMATED / SIMPLIFIED / FICTIONAL policy (adopted ecosystem-wide by this integration) |
| `docs/07_development_roadmap.md` | Ten phases with status, exit criteria, backlog, risk register |
| `docs/08_api_and_telemetry_contract.md` | REST `/api/v1`, WebSocket telemetry schema v1 (snapshot + 4 Hz frames, move timetables, alarms) |
| `data/*.json` | Provenance-tagged master data: campus, fab zones, process flow, equipment, utilities, references, scenario |

## Verification run for this integration (2026-12-15)

Run on a scratch copy with Python 3.13.18:

* `pip install -e ".[dev]"`: succeeded.
* `python -m pytest`: **56 passed, 1 skipped**. The skipped test is the PostgreSQL integration test
  (`FABSIM_TEST_DATABASE_URL` not set). The plan's own note says it passed against PostgreSQL 16 when
  the plan was produced; that was not re-run here.
* `python -m fabsim validate`: **passed** (752 parameters: 15 REAL, 670 ESTIMATED, 42 SIMPLIFIED,
  25 FICTIONAL).
* `python -m fabsim plan`: 269 tools, 163 route steps, 15 masks (matches the plan documents).
* Not run here: `npm run build` of the web client, Docker, Windows `run_local.ps1`.

Full record: [`../12_Testing_And_Validation/BASELINE_VERIFICATION_2026-12-15.md`](../12_Testing_And_Validation/BASELINE_VERIFICATION_2026-12-15.md).

## Technology note for the unified ecosystem

The original plan chose **Python** for the simulation core (ADR-002), **FastAPI** for the service,
**Three.js / TypeScript** for the web client (ADR-004), and planned an **Unreal Engine 5** client in
its Phase 9. The integration directive makes **Rust** the primary language of the unified platform.
The integration therefore **does not delete or rewrite** the original. It wraps it behind its own
published contract (doc 08) and ports it to Rust in stages, each stage checked against the Python
reference outputs. See [`../07_Software_Architecture_Rust/RUST_SOFTWARE_ARCHITECTURE.md`](../07_Software_Architecture_Rust/RUST_SOFTWARE_ARCHITECTURE.md),
section "Division C migration".

## Role in the unified ecosystem

The VF-1 campus is **Division C** (Semiconductor Manufacturing Complex). It supplies
radiation-tolerant and flight electronics to Division A (ISRO) and computing, robotics and
communications hardware to Division B (ORBITAL). See
[`../06_Engineering_And_Manufacturing/INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION.md`](../06_Engineering_And_Manufacturing/INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION.md).
