# Phase 1 Audit Report: the Three Existing Plans

**Document ID:** UNTE-AR-001 · **Version:** 1.0 · **Date:** 2026-12-15 · **Phase:** 1 (Existing Project Audit), complete except WP-1.4 to WP-1.6
Tags: **EV** existing verified · **ED** existing documented · **ES** existing stub · **P** proposed · **B** blocked ([conventions](../11_Technical_Documentation/CONVENTIONS_AND_NAMING.md))

## 1. Method

1. Searched every place this cloud session can reach: the user's registered computer folders, GitHub
   repositories, all branches and pull requests, Claude artifacts, and the human-typed messages of 11
   candidate Claude Code sessions (details in [`01_Original_ISRO_Plan/README.md`](../01_Original_ISRO_Plan/README.md)).
2. Read every design document of the plans found, and the domain code, schema and data.
3. Extracted the original briefs verbatim from the producing sessions.
4. Built and tested both codebases from scratch copies (no original modified).
5. Traced every scope item the integration directive lists for each division to evidence in the
   originals (§3).
6. Recorded overlaps (§5), gaps (§6) and dependencies (§7).

The user's Windows computer could not be reached from this cloud session, so the Desktop and any
files that exist only there were **not** examined.

## 2. Plans located

| Directive name | Found as | Location | Snapshot | Size | Verified behaviour |
|----------------|----------|----------|----------|------|--------------------|
| ISRO National Space Agency Plan | **Not found** | — | — | — | — (B) |
| ORBITAL Integrated Space Infrastructure Plan | "PROJECT ORBITAL: Complete Rust-based national space agency, aerospace engineering, scientific research and executive management platform" | Branch `claude/vigilant-euler-ddeaui`, PR #6 | `25d1fd3` (07:19 UTC) | Brief 27,978 characters; 111 files, 17,643 lines | `cargo test`: 175 passed, 0 failed |
| Semiconductor Manufacturing Complex Plan | "Semiconductor Fabrication Mega-Factory Simulator: VF-1 Digital Twin" | Branch `claude/festive-ritchie-mir8kd`, PR #5 | `c62dc11` (02:41 UTC) | Brief 8,758 characters; 104 files, 15,623 lines, 8 design documents | `pytest`: 56 passed, 1 skipped (needs PostgreSQL); `fabsim validate` passed |

Both source sessions were **running again** at audit time (resumed 11:21 and 11:23 UTC after their
usage limits reset) and hold unpushed work. The snapshots are the latest *pushed* states.

Also found, not one of the three plans: `claude/gracious-newton-g8flff`, a Rust/Bevy 0.15
procedural 3D Solar System (pushed 11:25 UTC), a reuse candidate for the 3D environment.

## 3. Coverage of the directive's scope by the originals

### 3.1 Division A (ISRO): every item is found in the ORBITAL plan

| # | Directive item | Evidence (ORBITAL brief § / code) | Status |
|---|----------------|-----------------------------------|--------|
| A1 | Executive leadership and governance | Brief §3–4; `orbital-governance`, `orbital-executive`, `orbital-approvals` | EV |
| A2 | Space research and development | Brief §5 F, §9; departments `ORB-F` (7 divisions), `ORB-E` | EV (catalogue) / ED (programmes) |
| A3 | Rocket and launch vehicle development | Brief §5 B, §7; `ORB-B` (6 divisions); `orbital-propulsion` staging; fictional OLV-1, OMV-2 | EV (models, catalogue) / ED (programme) |
| A4 | Satellite manufacturing | Brief §5 C, §5 H2, §8; `ORB-FAC-04` Satellite Manufacturing Complex | EV (catalogue) / ED (life cycle) |
| A5 | Propulsion engineering | `ORB-A5`, `ORB-F1`, `ORB-FAC-06`; `orbital-propulsion` | EV |
| A6 | Mission planning and control | Brief §10; `ORB-G1`, `ORB-G5`, `ORB-FAC-11`; `orbital-mechanics` | EV (mechanics) / ED (mission control) |
| A7 | Space exploration | Brief §9 (lunar, Mars, solar, deep space, human spaceflight); programme categories in `orbital-programmes` | EV (categories) / ED |
| A8 | Ground stations | `ORB-G3`, `ORB-G7`, `ORB-FAC-13` | EV (catalogue) / ED |
| A9 | Launch facilities | `ORB-FAC-20` Launch Infrastructure (Coastal Launch Complex), `ORB-L2` | EV (catalogue) / ED |
| A10 | Scientific research institutes | `ORB-E` (7 divisions), `ORB-FAC-14` Scientific Research Campus | EV (catalogue) |
| A11 | Engineering departments | `ORB-A` (7 divisions) | EV (catalogue) |
| A12 | Financial and administrative systems | `orbital-finance`; `ORB-J` | EV |
| A13 | Workforce and organisational structures | 11 hierarchy levels, reporting invariant | EV |
| A14 | National and international partnerships | CICO office, `ORB-J6`, KPI `intl.partnered_projects` | EV (catalogue) / ED |

**Finding F-1.** No separate ISRO plan was found, and the ORBITAL plan specifies every Division A item.
The ORBITAL brief describes itself as drawing on "the organisational depth of ISRO, NASA, ESA and
JAXA" while remaining fictional. Whether a separate ISRO plan exists is open question **Q-01**.

### 3.2 Division B (ORBITAL): the directive's list against the ORBITAL plan

| # | Directive item | Evidence in the ORBITAL plan | Coverage | Status |
|---|----------------|------------------------------|----------|--------|
| B1 | Spaceports and launch infrastructure | `ORB-FAC-20`, `ORB-L2`, CIFO "launch infrastructure" | Own launch infrastructure only; no multi-user spaceport business | ED (partial) |
| B2 | Orbital transportation systems | `ORB-D1` crew vehicles, `ORB-D2` cargo spacecraft; brief §8 | Vehicles only; no transport service network | ED (partial) |
| B3 | Satellite networks | `ORB-C` (communication, navigation constellation design `ORB-C4`) | Satellites, not operated networks | ED (partial) |
| B4 | Space stations | `ORB-D3` orbital modules; brief §8 "orbital research modules" | Modules, not stations | ED (partial) |
| B5 | Lunar infrastructure | Brief §9 lunar programme (orbiters, landers, rovers, science, resource research) | Missions, not surface infrastructure | ED (partial) |
| B6 | Planetary exploration infrastructure | Brief §9 Mars and deep-space programmes | Missions, not infrastructure | ED (partial) |
| B7 | Space habitats | `ORB-D4`; brief §9 "space habitat development" | Yes | ED |
| B8 | Communications infrastructure | `ORB-G7`, `ORB-FAC-13`, `ORB-K2` | Yes | ED |
| B9 | Robotics | `ORB-F3`, `ORB-FAC-10` | Yes | ED |
| B10 | AI-assisted operations | Brief §16; `ORB-F4`, `ORB-K5`, CDAIO; human-only decisions in approvals | Yes | EV (rule) / ED |
| B11 | High-performance computing | `ORB-FAC-15` "enterprise, engineering and science computing"; `ORB-K2` | Data centre only; no HPC capacity model | ED (partial) |
| B12 | Data centres | `ORB-FAC-15` (8,800 m²) | Yes | EV (catalogue) |
| B13 | Supply chain management | CPSCO, `ORB-J3`, brief §13 (suppliers, inventory) | Yes | EV (catalogue) / ED |
| B14 | Space economy | Brief §1 "commercial space capabilities"; `RevenueSource` (commercial launch, satellite services, data products, licensing, international contributions); CSBDO | Revenue model only; no market or pricing | EV (enum) / ED (partial) |
| B15 | Research and testing facilities | `ORB-FAC-06` to `-10`, `-14`, `-16` | Yes | EV (catalogue) |

**Finding F-2.** Seven of the fifteen Division B items exist only partially in the ORBITAL plan (B1–B6,
B11, B14 partly). The directive describes ORBITAL as a *space infrastructure ecosystem*; the ORBITAL
brief describes a *space agency and aerospace industrial organisation*. The missing parts are
recorded as gaps GAP-12 and proposed as new Division B scope (P), pending Q-02.

### 3.3 Division C (Semiconductor): the directive's list against the VF-1 plan

| # | Directive item | Evidence in the Semiconductor plan | Status |
|---|----------------|------------------------------------|--------|
| C1 | Fabrication facilities | `FAB1` 440 m × 220 m, six levels; `FAB2_PAD` (doc 03) | EV (model and data) |
| C2 | Cleanroom architecture | 11 classified zones ISO 5–8, FFU, airlocks, pressure cascade (doc 03 §4); Phase 2 detail in progress, unpushed | EV / ED |
| C3 | Wafer manufacturing and processing | 18 stages, 163-step `VF1-CMOS15` route (doc 04) | EV |
| C4 | Lithography research and operations | Operations: `Z_LITHO`, 13 EUV, 9 ArFi, 15 KrF cells (EV). Research: only the generic `RND` "R&D centre & pilot line" | EV (operations) / **gap** (research) |
| C5 | Deposition and etching | CVD, ALD, PVD, ECP, furnaces; conductor and dielectric etch, ash | EV |
| C6 | Photolithography | Rayleigh CD and DOF models; reticle setups; rework loop | EV |
| C7 | Process control | SPC (37 charts, Western Electric rules 1–2), holds, rework, excursions | EV |
| C8 | Chip design and development | **Not in the plan** (two fictional products, no design flow) | **gap** → P |
| C9 | Advanced packaging | `AP`: backgrind, dicing, flip-chip bond, mould, final test, visual inspection; no 2.5D/3D or chiplet integration | EV (conventional) / **gap** (advanced) |
| C10 | Semiconductor testing | WAT, wafer probe, final test | EV |
| C11 | Quality control | Inspection, metrology, SPC, `QAFA` labs | EV / ED (labs not simulated) |
| C12 | Equipment maintenance | SEMI E10 states, PM, qualification, failures | EV |
| C13 | Automated material handling | 5 km OHT network, 160 vehicles, stockers, AGVs | EV |
| C14 | Industrial utilities | Power, cooling, HVAC, UPW, water, gases | EV (specialty gas consumption not modelled) |
| C15 | Chemical management | Eight chemicals, tank levels, reorder points, truck deliveries | EV |
| C16 | Manufacturing research laboratories | `RND`, `QAFA` buildings | ED (not simulated) |
| C17 | Production planning | Capacity plan, start rate, dispatch rules | EV |
| C18 | Inventory and supply chain | Chemical logistics (EV); wafers and consumables in `WH` (ED) | EV / ED |
| C19 | Workforce and executive management | **Not in the plan**: labour is one FICTIONAL cost line; assumption A4 "operators always available" | **gap** → P |

**Finding F-3.** Four Division C items are absent or partial in the original (C4 research, C8, C9
advanced, C19). They are proposed as new capability (P) in
[INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION.md](../06_Engineering_And_Manufacturing/INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION.md).

## 4. Existing architectures compared

| Aspect | ORBITAL | Semiconductor VF-1 |
|--------|---------|--------------------|
| Primary language | Rust (edition 2024, MSRV 1.94) | Python 3.11+ (core), TypeScript (client) |
| Structure | Cargo workspace: 12 crates, 2 apps, tests, benchmarks | Python package `fabsim` (core, layout, process, physics, fab, runtime, api, persistence) + `web/` |
| Domain style | Pure domain crates; persistence isolated in `orbital-store` (stub) | Discrete-event model owning all state; clients render only |
| Service | Axum planned (stub) | FastAPI REST + WebSocket (working) |
| Database | PostgreSQL, 8 migrations, tables in the default schema, hash-chained audit log | PostgreSQL schema `fab`, append-only run tables, BRIN indexes |
| Identifiers | Typed UUIDs (v7 runtime, v5 seed) | String codes (`LITHO-EUV-07`, `L001234`) |
| Money | Exact integer minor units, currency-checked | Floating-point USD, FICTIONAL prices |
| Time | Calendar dates, fiscal years (April start in seed) | Simulated seconds from a scenario epoch |
| Randomness | SplitMix64 (seed data) | CRC32-seeded named Python streams |
| Honesty mechanisms | Fiction lock in the database; model cards; certification notice | Four-class provenance on every parameter; references with `checked` flags |
| Security | Argon2id, TOTP, hashed tokens, RBAC, audit chain | None in the foundation release (local use); OIDC planned for its Phase 10 |
| 3D | Bevy required by the brief; not started | Three.js client working; Unreal Engine 5 planned for its Phase 9 |
| Tests | 175 Rust tests | 57 Python tests (56 run here) |
| Local target | Windows 11 implied (Docker in brief) | Windows 11 explicit (`run_local.ps1`) |

## 5. Overlapping systems

| ID | Overlap | ORBITAL | Semiconductor | Resolution (detail in the named document) |
|----|---------|---------|---------------|-------------------------------------------|
| OV-01 | Space-agency scope vs Division A | Departments `ORB-A`…`ORB-H`, 20 facilities | — | Keep in Division B until Q-01; capability-level interfaces (ORBITAL_AND_ISRO_INTEGRATION) |
| OV-02 | Campus master data | 20 facilities as Rust static catalogue | 25 buildings and yards as provenance-tagged JSON | One facility model; both seeds kept (UNIFIED_SYSTEM_ARCHITECTURE §6) |
| OV-03 | 3D visualisation | Bevy campus required | Three.js client; UE5 planned | One Bevy client; Three.js kept; UE5 optional (UADR-006) |
| OV-04 | Simulation kernels | ODE integrators (RK4, DP54) | Discrete-event kernel | Complementary; federated (UADR-010) |
| OV-05 | KPI definitions and dashboards | 45 executive KPIs | Fab KPI engine (WIP, CT, yield, utilities, cost) | One KPI catalogue with division scopes |
| OV-06 | Alarms, events, audit | Audit log, internal messages | Alarms and event log | Event backbone (UADR-004) |
| OV-07 | Security | Full RBAC and MFA | Unauthenticated API | ORBITAL security plus OIDC (§8 of the Rust architecture) |
| OV-08 | Manufacturing management | `ORB-H` rocket, satellite, spacecraft production; CMIO | Fab MES | Shared work-order abstractions; fab MES stays specialised |
| OV-09 | Maintenance | `ORB-L4`, facility operating status | E10 PM, repair, qualification | One maintenance-order model; E10 kept for fab tools |
| OV-10 | Logistics and warehousing | `ORB-FAC-18` (72,000 m²), CPSCO | `WH` AS/RS, chemical logistics | Group logistics service (IF-BC-02) |
| OV-11 | Utilities and energy | `ORB-L3` | CUB, UPW, gases, substation | Shared utility management (IF-G-11) |
| OV-12 | Research laboratories | Research park (`ORB-FAC-06`…`-10`, `-14`) | `RND`, `QAFA` | One laboratory booking and research portfolio (`unte-research`) |
| OV-13 | Quality | `ORB-I`, CQSO, safety holds | SPC, holds, rework, failure analysis | CQSO authority over all divisions; holds propagate by genealogy (UADR-013) |
| OV-14 | Honesty mechanisms | Fiction lock, model cards | Provenance classes | Adopt both everywhere (UADR-007) |
| OV-15 | Money and costs | Integer `Money` | Float USD | `unte-ledger` converts at the boundary |
| OV-16 | Roadmaps | 9 phases (brief §21) | 10 phases (doc 07) | Mapped into the 8 directive phases (roadmap §3) |
| OV-17 | Language choice | Rust-first (brief §2) | Python/TypeScript (ADR-002, ADR-004) | Rust primary; staged port with Python as oracle (UADR-005) |

## 6. Gaps (missing integration points and missing scope)

| ID | Gap | Impact | Handled by |
|----|-----|--------|-----------|
| GAP-01 | Original ISRO plan not found | Division A content blocked | Q-01, WP-1.5 |
| GAP-02 | ORBITAL store, server and admin are stubs; the store implementation exists only unpushed in the source session | No running ORBITAL service; dashboards cannot read data | WP-1.4, WP-2.3, WP-2.4 |
| GAP-03 | ORBITAL documentation and development log required by its brief §23 were never written | Architecture decisions only in code | This document set; WP-2.1 |
| GAP-04 | ORBITAL migrations never exercised by a test in the snapshot | Schema errors possible | WP-2.3, WP-7.2 |
| GAP-05 | No common identifier scheme (UUIDs vs string codes) | Cross-references impossible | UADR-012, Rust architecture §6.3 |
| GAP-06 | No shared event model | No cross-division notifications | UADR-004, `unte-events` |
| GAP-07 | Semiconductor plan has no organisation, workforce or executive model | Directive item C19 missing | EXECUTIVE_AND_ORGANIZATION_STRUCTURE §6 |
| GAP-08 | No chip design capability | Directive item C8 missing; space electronics need custom design | INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION §4 |
| GAP-09 | No advanced packaging (2.5D/3D, chiplets) | Data-centre accelerators (IF-CB-01) cannot be built | same, §5 |
| GAP-10 | No space-grade flow: radiation-hardness assurance, screening, qualification | Interfaces IF-CA-01 to -05 cannot be met by the current line | same, §3 |
| GAP-11 | No lithography research facility | Directive item C4 (research) missing | same, §6 |
| GAP-12 | Directive's infrastructure items absent or partial in ORBITAL (B1–B6, B11, B14) | Division B infrastructure scope incomplete | Q-02; ORBITAL_AND_ISRO_INTEGRATION §6 |
| GAP-13 | No group currency; ORBITAL authority limits are unit-less amounts of an unspecified reporting currency (seed not pushed); fab costs in USD | Consolidation and approvals ambiguous | Q-04, finance §3 |
| GAP-14 | No common fiscal calendar (ORBITAL April; fab none) | Period alignment | UA-04 |
| GAP-15 | No material genealogy across plans | Cannot trace a chip into a satellite | `unte-genealogy`, IF-G-06 |
| GAP-16 | No computing-capacity model | HPC services cannot be planned | `orbital-compute`, IF-BA-02, IF-BC-01 |
| GAP-17 | Fab API unauthenticated by design | Cannot be exposed to the group network | Gateway + `unte-identity` before WP-4.1 goes live |
| GAP-18 | Chemical use: doc 03 states ≈ 26,000 L/day; a 10-day baseline run averaged ≈ 33,400 L/day (range 19,000–52,500) | Minor inconsistency inside the original | Reported to the owner; not changed |
| GAP-19 | No group-level governance; ORBITAL's board governs ORBITAL only | No authority above divisions | EXECUTIVE_AND_ORGANIZATION_STRUCTURE §2 |
| GAP-20 | No shared geography (ORBITAL zones are names; VF-1 has local coordinates only) | Cannot place sites in one 3D world | 3D specification §3 |
| GAP-21 | Specialty-gas consumption not modelled in the fab (its Phase 6) | Shared gas supply cannot be sized | INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION §8 |
| GAP-22 | Windows Desktop not reachable from the cloud session | Deliverable could not be written there directly | `Install-To-Desktop.ps1` at the folder root |

## 7. Dependencies discovered

The audit found 24 dependencies, registered as DEP-001 to DEP-024 in the
[dependency register](../10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md) §3. The blocking ones:

* **DEP-001** the ISRO plan (owner) blocks all Division A design.
* **DEP-002** decision Q-01 blocks the Division A/B boundary.
* **DEP-003** the ORBITAL store blocks every running service.
* **DEP-005** the group reporting currency blocks the ledger and the authority matrices.

## 8. Readiness for Phase 2

| Criterion | Met? |
|-----------|------|
| All three plans located | **No**: two of three. ISRO is blocked (GAP-01) |
| Contents examined | Yes, for both available plans (all design documents, domain code, schema, data, briefs) |
| Existing architectures identified | Yes (§4) |
| Dependencies identified | Yes (§7, register) |
| Overlaps identified | Yes, 17 (§5) |
| Missing integration points identified | Yes, 22 (§6) |

Phase 2 can start for Divisions B and C and for group shared services. Division A design waits for
Q-01.
