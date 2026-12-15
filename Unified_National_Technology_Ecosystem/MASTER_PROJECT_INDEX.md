# MASTER_PROJECT_INDEX

## Unified National Technology Ecosystem (UNTE)

**ISRO + ORBITAL + Semiconductor Manufacturing Complex** · Version 1.0 · 2026-12-15

This folder is the single entry point to the integrated project. It holds the preserved original
plans, the integration design, the roadmap and the supporting evidence.

> **Status in one paragraph.** Two of the three original plans were found, copied unchanged and
> verified (ORBITAL: 175 Rust tests pass; Semiconductor: 56 Python tests pass, 1 needs PostgreSQL).
> **The ISRO plan was not found** anywhere this session could reach; every item the directive lists
> for ISRO turned out to be specified inside the ORBITAL plan, so you are asked whether a separate
> ISRO plan exists (question Q-01). The integration is fully designed on paper: 37 cross-division
> interfaces, 24 dependencies, 18 architecture decisions, 56 work packages. **No cross-division
> integration is implemented yet** (as the directive requires, documentation comes first). The only
> new code is a small reference crate that checks the interface register against the code.

> **Non-affiliation notice.** UNTE is fictional. "ISRO" is the working name of a simulated division and
> implies no affiliation with or representation of the Indian Space Research Organisation or the
> Government of India.

---

## Start here

| Step | Read | Why |
|------|------|-----|
| 1 | [04 · MASTER_PROJECT_PLAN.md](04_Unified_Master_Architecture/MASTER_PROJECT_PLAN.md) | The whole project on a few pages, including the decisions needed from you |
| 2 | [04 · PHASE1_AUDIT_REPORT.md](04_Unified_Master_Architecture/PHASE1_AUDIT_REPORT.md) | What exists, what was verified, what is missing |
| 3 | [01 · Original ISRO Plan: NOT LOCATED](01_Original_ISRO_Plan/README.md) | The exact search and the two readings of question Q-01 |
| 4 | [04 · UNIFIED_SYSTEM_ARCHITECTURE.md](04_Unified_Master_Architecture/UNIFIED_SYSTEM_ARCHITECTURE.md) | How the divisions fit together |
| 5 | [10 · MASTER_IMPLEMENTATION_ROADMAP.md](10_Integration_Roadmap/MASTER_IMPLEMENTATION_ROADMAP.md) | What happens next, in which order |

## Status tags used everywhere

| Tag | Meaning |
|-----|---------|
| **EV** | Existing and verified: in an original plan's code and its tests passed on 2026-12-15 |
| **ED** | Existing, documented only |
| **ES** | Existing stub with no behaviour |
| **P** | Proposed by this integration (paper only) |
| **B** | Blocked, mainly by the missing ISRO plan |

Numbers carry a provenance class: **R** real (cited), **E** estimated, **S** simplified, **F** fictional.
Full rules: [11 · CONVENTIONS_AND_NAMING.md](11_Technical_Documentation/CONVENTIONS_AND_NAMING.md).

## Folder by folder

### Root

| File | Contents |
|------|----------|
| `MASTER_PROJECT_INDEX.md` | This index (deliverable 10) |
| `README.md` | Short pointer to this index (shown first on GitHub) |
| `Install-To-Desktop.ps1` | Copies this folder to your Windows Desktop and verifies the originals (see "Install on your Desktop" below) |

### 01_Original_ISRO_Plan

**Purpose:** reserved for the original ISRO National Space Agency Plan, unchanged.
**Contents:** `README.md` only: the plan was **not located**. It records every place searched, what was
found instead, the two possible readings (R1: a separate plan exists; R2: ORBITAL's space-agency
organisation is what was meant), and how to add the original here. No replacement content was created.

### 02_Original_ORBITAL_Plan

**Purpose:** the original ORBITAL plan, preserved byte for byte.

| File | Contents |
|------|----------|
| `README.md` | Source (branch `claude/vigilant-euler-ddeaui`, PR #6, commit `25d1fd3`), what each crate does, verification results, known gaps, role in the ecosystem |
| `ORIGINAL_BRIEF_FROM_SESSION.md` | Your original ORBITAL brief, verbatim (27,978 characters; 23 sections) |
| `SOURCE_MANIFEST.sha256` | SHA-256 of all 111 copied files |
| `orbital/` | The Rust workspace: 12 crates, 2 apps, 8 SQL migrations, tests, benchmarks. **Do not edit** |

### 03_Original_Semiconductor_Plan

**Purpose:** the original Semiconductor Manufacturing Complex plan (VF-1 digital twin), preserved byte for byte.

| File | Contents |
|------|----------|
| `README.md` | Source (branch `claude/festive-ritchie-mir8kd`, PR #5, commit `c62dc11`), document list, verification results, technology note |
| `ORIGINAL_BRIEF_FROM_SESSION.md` | Your original semiconductor brief and follow-up messages, verbatim |
| `SOURCE_MANIFEST.sha256` | SHA-256 of all 104 copied files |
| `fab-simulator/` | 8 design documents, master data, Python simulation, FastAPI service, Three.js client, SQL schema, tests, images. **Do not edit** |

### 04_Unified_Master_Architecture

**Purpose:** the top-level plan, the audit and the system-of-systems architecture.

| File | Contents |
|------|----------|
| `MASTER_PROJECT_PLAN.md` | **Deliverable 1.** Vision, scope, how everything fits, compliance with the 15 integration rules, roadmap summary, success measures, decisions required |
| `UNIFIED_SYSTEM_ARCHITECTURE.md` | **Deliverable 2.** Principles, context, division boundaries, 15 shared services, information and integration architecture, sites and networks, degraded modes, non-functional requirements |
| `PHASE1_AUDIT_REPORT.md` | Phase 1 result: plans found, 48 directive items traced to evidence, architectures compared, 17 overlaps, 22 gaps, readiness |
| `diagrams/01_organization_structure.(mmd/svg/png)` | Organisation structure |
| `diagrams/02_system_architecture.(mmd/svg/png)` | Software and system layers |
| `diagrams/03_industrial_connections.(mmd/svg/png)` | Material and service flows between divisions, with interface IDs |
| `diagrams/04_data_flow.(mmd/svg/png)` | Events and telemetry through the group platform |
| `diagrams/05_implementation_dependencies.(mmd/svg/png)` | Work-package dependency graph |

Each diagram is provided as Mermaid source (`.mmd`), SVG (opens in any browser) and PNG (opens in Photos).

### 05_Executive_And_Organization

**Purpose:** the unified management structure.

| File | Contents |
|------|----------|
| `EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md` | **Deliverable 3.** Group board and committees, 12-level hierarchy, 19 group executives and three Division Presidents (responsibilities, reporting, authority, units, KPIs), ORBITAL's 18 offices, 12 departments and 80 divisions preserved, ORBITAL Infrastructure Directors, a proposed Division C organisation, Space Mission Directors, RACI for cross-division decisions, delegation of authority |

### 06_Engineering_And_Manufacturing

**Purpose:** the operational relationships between divisions.

| File | Contents |
|------|----------|
| `INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION.md` | **Deliverable 4.** What the fab can supply today; space-grade (radiation-hardened and radiation-tolerant) products, screening, radiation testing, genealogy; chip design; advanced packaging; lithography research; supplies to ORBITAL; shared industrial infrastructure; logistics; worked capacity example |
| `ORBITAL_AND_ISRO_INTEGRATION.md` | **Deliverable 5.** Infrastructure-as-a-service model; all 11 ISRO↔ORBITAL interfaces; mission control integration; ORBITAL's new infrastructure scope; two end-to-end workflows; what changes under each answer to Q-01 |

### 07_Software_Architecture_Rust

**Purpose:** the unified Rust platform.

| File | Contents |
|------|----------|
| `RUST_SOFTWARE_ARCHITECTURE.md` | **Deliverable 6.** Modular monolith on ORBITAL's workspace; crate map with status; mapping of the 17 required modules; shared data model; events; identity and the human-in-the-loop rule; cross-division safety holds; simulation federation; staged Python-to-Rust migration of the fab; APIs; security; CI; deployment; expandability |
| `reference/unte-contracts/` | A small compiling Rust crate (no dependencies): division codes, qualified codes, actor rules, 23 event types, the 37-interface catalogue. Its test fails if the dependency register and the code disagree. 12 tests pass; it connects to nothing |

### 08_3D_Simulation_Environment

**Purpose:** the single 3D world.

| File | Contents |
|------|----------|
| `3D_ENVIRONMENT_SPECIFICATION.md` | **Deliverable 7.** Bevy world from corridor to orbit; coordinates and streaming; navigation and seven modes; the 15 required environments mapped to real facility data with layout, equipment, workflows, people and live information; asset rules; data binding; acceptance tests |

### 09_Finance_And_Resources

**Purpose:** one financial and resource system with divisional visibility.

| File | Contents |
|------|----------|
| `UNIFIED_FINANCE_AND_RESOURCE_SYSTEM.md` | Entities and currencies; chart of accounts and dimensions; revenue streams; intercompany pricing; consolidation that never alters divisional ledgers; tracking of every item the directive lists; Division C capital (≈ 10,588 MUSD) and annual cost (≈ 2,423 MUSD) derived from the original model; what is still needed for Divisions A and B; non-financial resources; controls |

### 10_Integration_Roadmap

**Purpose:** the plan of work and its dependencies.

| File | Contents |
|------|----------|
| `MASTER_IMPLEMENTATION_ROADMAP.md` | **Deliverable 8.** Eight phases, 56 work packages with owners, sizes and status, mapping of the original roadmaps, relative timeline, 14 risks, next ten actions |
| `PROJECT_DEPENDENCY_REGISTER.md` | **Deliverable 9.** The 37 interfaces (index and details), 24 dependencies, work-package graph, critical path, change control |

### 11_Technical_Documentation

**Purpose:** rules and reference material used by every document.

| File | Contents |
|------|----------|
| `CONVENTIONS_AND_NAMING.md` | Status tags, provenance classes, real-world name policy, organisation codes, register identifiers, software naming, versioning |
| `ASSUMPTIONS_AND_DECISIONS.md` | 15 assumptions, 18 architecture decisions, 13 open questions for you |
| `GLOSSARY.md` | Terms and abbreviations |

### 12_Testing_And_Validation

**Purpose:** how everything will be proven, and what was proven already.

| File | Contents |
|------|----------|
| `BASELINE_VERIFICATION_2026-12-15.md` | Exact results of building and testing both original plans, and the derived capital figure |
| `TEST_AND_VALIDATION_STRATEGY.md` | Definition of done, test levels, tests for each Phase 7 item, model validation, environments, traceability |

## Decisions needed from you

| ID | Question |
|----|----------|
| **Q-01** | Is there a separate ISRO plan? If yes, put its files in `01_Original_ISRO_Plan` (or say where it is). If no, confirm that ORBITAL's ISRO-inspired agency organisation is what you meant |
| **Q-03** | Accept the operating model: ORBITAL owns and runs the infrastructure; ISRO runs missions on it |
| **Q-04** | Group reporting currency (INR proposed), and the currency of ORBITAL's authority limits |
| Others | Q-02, Q-05 … Q-13 in [ASSUMPTIONS_AND_DECISIONS.md](11_Technical_Documentation/ASSUMPTIONS_AND_DECISIONS.md) §3 |

## Install on your Desktop

This folder was produced in a cloud session that could not reach your Windows computer (none of the
folders on "priyank" can be used from a cloud session). To put it on your Desktop, open PowerShell
and run:

```powershell
$s = "$env:TEMP\unte-install.ps1"
Invoke-WebRequest "https://raw.githubusercontent.com/Raghu947pri/Field_Set_App/claude/fervent-lovelace-tl0sf7/Unified_National_Technology_Ecosystem/Install-To-Desktop.ps1" -OutFile $s -UseBasicParsing
powershell -ExecutionPolicy Bypass -File $s
```

The script downloads the branch from GitHub, copies `Unified_National_Technology_Ecosystem` to your
Desktop (OneDrive-redirected Desktops included), checks every preserved original file against its
SHA-256 manifest, and deletes only its own temporary download. If the folder already exists it stops
without changing anything (`-Backup` keeps the old copy under a new name). After the pull request is
merged, add `-Branch main`.

## Where this lives

Repository `Raghu947pri/Field_Set_App`, branch `claude/fervent-lovelace-tl0sf7`. The original plans
remain on their own branches (`claude/vigilant-euler-ddeaui`, `claude/festive-ritchie-mir8kd`) and
were not modified.
