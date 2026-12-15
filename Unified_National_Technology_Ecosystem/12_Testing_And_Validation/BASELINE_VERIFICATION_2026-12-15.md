# Baseline Verification of the Original Plans (2026-12-15)

**Purpose.** Before integrating, establish what the original plans actually do, by running their own
test suites, so that every document in this folder tree can distinguish *verified existing
capability* from *documented intent* and from *new proposals*. No original file was modified: the
runs used scratch copies extracted from the same commits as folders 02 and 03.

**Environment.** Claude Code cloud container, Linux x86-64, 4 vCPU. Rust 1.97.0 (stable).
Python 3.13.18. Node 22 (not used). No PostgreSQL server, no Docker daemon.

## 1. Division B: ORBITAL (`25d1fd3`)

| Check | Command | Result |
|-------|---------|--------|
| Build and unit tests | `cargo test --workspace --locked` | **175 passed, 0 failed, 0 ignored** |
| Build time | (same run) | 2 min 43 s compile (9 min 14 s CPU), dependencies fetched from crates.io |
| Lockfile | `--locked` | Dependency graph resolved exactly from the committed `Cargo.lock` |

Tests per crate:

| Crate | Tests | Crate | Tests |
|-------|------:|-------|------:|
| orbital-approvals | 23 | orbital-organisation | 13 |
| orbital-core | 22 + 1 doc-test | orbital-programmes | 11 |
| orbital-executive | 9 | orbital-propulsion | 9 |
| orbital-finance | 6 | orbital-security | 19 |
| orbital-governance | 14 | orbital-simulation | 18 |
| orbital-mechanics | 30 | orbital-store, server, admin, e2e, benchmarks | 0 (stubs or scaffolding) |

Not verified here: the eight SQL migrations (no PostgreSQL server; the original snapshot has no
test that applies them), `cargo clippy` and `cargo fmt` (the PR states both passed at the time).

## 2. Division C: Semiconductor VF-1 (`c62dc11`)

| Check | Command | Result |
|-------|---------|--------|
| Install | `pip install -e ".[dev]"` | Succeeded (FastAPI 0.168.1, Pydantic 2.14.4, Uvicorn 0.57.0 resolved) |
| Tests | `python -m pytest` | **56 passed, 1 skipped** (`tests/test_persistence.py`: `FABSIM_TEST_DATABASE_URL` not set) |
| Master data | `python -m fabsim validate` | **Passed**: 752 parameters (REAL 15, ESTIMATED 670, SIMPLIFIED 42, FICTIONAL 25) |
| Capacity plan | `python -m fabsim plan` | 269 tools, 163 route steps, 15 masks (matches docs 03 and 04) |

Not verified here: web client build (`npm run build`), Docker Compose, the Windows script
`scripts/run_local.ps1`, the PostgreSQL recorder test.

### Derived figure used by the finance documents

From `data/equipment.json` (`cost_musd`, all tagged ESTIMATED) multiplied by the tool counts of the
capacity plan above: **tool capital ≈ 4,588 MUSD** for 269 tools. The three litho groups account
for 3,315 MUSD (EUV 13 × 180, ArFi 9 × 75, KrF 15 × 20). The scenario also carries
`facility_capex_musd = 6000` (FICTIONAL), tool depreciation 5 years and facility depreciation
15 years (ESTIMATED), and maintenance at 6 % of tool capital per year (ESTIMATED). These are model
inputs, not data from a real fab.

## 3. Division A: ISRO

**No original plan was available to verify.** See
[`../01_Original_ISRO_Plan/README.md`](../01_Original_ISRO_Plan/README.md) for the search record.

## 4. Related asset (not one of the three plans)

`claude/gracious-newton-g8flff` (commit `d49c5da`, pushed 2026-12-15 11:25 UTC): a Rust/Bevy 0.15
procedural 3D Solar System (Kepler solver, procedural planet materials, asteroid belt, egui HUD),
about 5,700 lines. Not built here. Recorded as a reuse candidate for the orbital segment of the 3D
environment ([`../08_3D_Simulation_Environment/3D_ENVIRONMENT_SPECIFICATION.md`](../08_3D_Simulation_Environment/3D_ENVIRONMENT_SPECIFICATION.md)).

## 5. How to reproduce

```bash
# ORBITAL
cd 02_Original_ORBITAL_Plan/orbital && cargo test --workspace --locked
# Semiconductor (Windows: .venv\Scripts\Activate.ps1)
cd 03_Original_Semiconductor_Plan/fab-simulator
python -m venv .venv && . .venv/bin/activate && pip install -e ".[dev]"
python -m pytest && python -m fabsim validate
```

Running these inside the preserved folders creates build outputs (`target/`, `.venv/`) that the
originals' own `.gitignore` files exclude; the source files themselves are not changed. To keep the
copies pristine, copy the folder elsewhere first.
