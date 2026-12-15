# MASTER_PROJECT_PLAN

## Unified National Technology Ecosystem (UNTE)

**ISRO + ORBITAL + Semiconductor Manufacturing Complex: one interconnected, fictional national-scale space, infrastructure and semiconductor ecosystem**

**Document ID:** UNTE-MP-001 · **Version:** 1.0 · **Date:** 2026-12-15 · **Owner:** Chief Systems Architect for the Group Executive Committee
Tags: **EV** existing verified · **ED** existing documented · **ES** existing stub · **P** proposed · **B** blocked · Provenance **R/E/S/F** ([conventions](../11_Technical_Documentation/CONVENTIONS_AND_NAMING.md))

> **Non-affiliation notice.** UNTE is a fictional organisation for simulation, training and research.
> "ISRO" is the working name of a simulated division, as requested in the integration directive; it
> implies no affiliation with, endorsement by, or representation of the Indian Space Research
> Organisation or the Government of India. No fact about the real organisation is asserted in this
> document set (Q-05).

---

## 1. Executive summary

**What was asked.** Combine three completed plans (ISRO, ORBITAL, Semiconductor) into one
interconnected ecosystem with one executive structure, one Rust software architecture, one 3D
environment, one financial system and one roadmap, preserving every original detail, with
documentation first.

**What was found** ([audit](PHASE1_AUDIT_REPORT.md)):

| Plan | Found | Verified on 2026-12-15 |
|------|-------|------------------------|
| ISRO | **Not found anywhere reachable** (GAP-01). Every item the directive lists for ISRO is specified inside the ORBITAL plan, whose brief draws on "the organisational depth of ISRO, NASA, ESA and JAXA" | — |
| ORBITAL | Rust workspace (12 crates, 8-migration PostgreSQL schema) and a 27,978-character brief: a fictional national space agency and aerospace organisation | **175 Rust tests pass** |
| Semiconductor | VF-1 fab digital twin: 8 design documents, provenance-tagged master data, Python discrete-event simulation, FastAPI, Three.js client | **56 Python tests pass, 1 needs PostgreSQL**; master data validates |

**What this document set delivers.** A complete integration design (P) for the two available plans and
a capability-based frame for the third: 37 cross-division interfaces, 24 dependencies, 18
architecture decisions, a unified organisation that preserves ORBITAL's structure intact, a Rust
platform architecture grown from ORBITAL's tested kernel, a 3D world covering the 15 required
environments, a consolidated finance design with divisional ledgers kept separate, and an 8-phase
roadmap with 56 work packages. The original plans are preserved byte for byte (folders 02 and 03).

**What it does not claim.** No cross-division integration has been implemented. All of it is P. The
only new code is a small reference crate (`unte-contracts`) that compiles and checks the interface
register against the code; it connects nothing.

**What is needed from the owner first:** Q-01 (is there a separate ISRO plan?), Q-03 (operating
model), Q-04 (currency), and installing this folder on the Desktop (the cloud session could not reach
the Windows computer).

## 2. Vision and objectives

**Vision.** A realistic, expandable digital representation and operational simulation of a
national-scale advanced technology ecosystem in which a space agency, a space-infrastructure
operator and a semiconductor complex work as one organisation: chips flow from the fab into
spacecraft and data centres; infrastructure and computing flow to missions and to the fab; missions,
launches and data flow back; one leadership, one platform and one set of books (with divisional
visibility) govern it all.

| # | Objective | Measured by |
|---|-----------|-------------|
| O1 | Preserve all three plans and their identities | Originals byte-identical (SHA-256 manifests); every original scope item traced (audit §3) |
| O2 | Make the interconnections real in software | Interfaces move from P to EV only when contract tests pass on both sides |
| O3 | One executive and organisation structure | One reporting tree; one approval engine with scoped authority |
| O4 | One Rust platform | All divisions on one workspace; the fab ported with statistical parity |
| O5 | One 3D world | The 15 environments navigable, bound to live or labelled-simulated data |
| O6 | One finance and resource system | Consolidated statements with untouched divisional ledgers |
| O7 | Honesty | Every number has a provenance class; every capability a status tag |

## 3. Scope

### 3.1 The three divisions

| Division | Identity (kept) | Role in the ecosystem | Original plan |
|----------|-----------------|-----------------------|---------------|
| **A · ISRO** (space agency) | As in the directive: governance, R&D, launch vehicles, satellites, propulsion, mission planning and control, exploration, ground stations, launch facilities, research institutes, engineering, finance and administration, workforce, partnerships | Designs, launches and operates space missions | **Not found** (B); until Q-01 is answered, its capabilities are realised by ORBITAL units through capability interfaces |
| **B · ORBITAL** (space infrastructure ecosystem and central platform) | The complete ORBITAL plan: 18 executives, board, 12 departments, 80 divisions, 20 facilities, Rust kernel, simulation, mechanics, propulsion | Owns and operates infrastructure (spaceport, ground network, data centres and HPC, test facilities, logistics, orbital and lunar infrastructure) and runs the central platform | Folder 02 |
| **C · Semiconductor Manufacturing Complex** | The complete VF-1 plan: 150 ha campus, Fab 1, 18 stages, 163-step route, 32 equipment types, AMHS, utilities, physics, five modes, telemetry contract | Makes the electronics the other divisions depend on; adds space-grade products | Folder 03 |

### 3.2 Additions proposed by the integration (P)

Space-grade product line and radiation laboratory; chip design centre; advanced packaging;
lithography research laboratory; Division C organisation; ORBITAL infrastructure departments
`ORB-M` … `ORB-T`; group governance and executive layer; shared services SS-01 … SS-15; unified 3D
world; multi-entity ledger. Each is marked P wherever it appears.

## 4. How the ecosystem fits together

| View | Summary | Detail |
|------|---------|--------|
| Operating model | B provides infrastructure as a service; A runs missions on it; C supplies electronics to both and buys compute, logistics and data services from B | [ORBITAL_AND_ISRO_INTEGRATION](../06_Engineering_And_Manufacturing/ORBITAL_AND_ISRO_INTEGRATION.md) §1 |
| Interconnections | 37 interfaces: C→A 5, A→C 1, C→B 4, B→C 4, A→B 5, B→A 6, group 12 | [PROJECT_DEPENDENCY_REGISTER](../10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md) |
| Shared services | 15 shared services from identity to HPC | [UNIFIED_SYSTEM_ARCHITECTURE](UNIFIED_SYSTEM_ARCHITECTURE.md) §5 |
| Organisation | Group board and executive committee on ORBITAL's governance model; ORBITAL preserved as Division B; proposed Division C organisation; Division A blocked | [EXECUTIVE_AND_ORGANIZATION_STRUCTURE](../05_Executive_And_Organization/EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md) |
| Software | Modular monolith on ORBITAL's Rust workspace; outbox + NATS JetStream; PostgreSQL schemas per division; fab ported behind its own contract | [RUST_SOFTWARE_ARCHITECTURE](../07_Software_Architecture_Rust/RUST_SOFTWARE_ARCHITECTURE.md) |
| Industry | Two-tier space-grade parts, genealogy from wafer to orbit, holds that propagate across divisions | [INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION](../06_Engineering_And_Manufacturing/INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION.md) |
| 3D | One Bevy world, 15 environments plus the orbital segment, "follow the flow" from wafer to orbit | [3D_ENVIRONMENT_SPECIFICATION](../08_3D_Simulation_Environment/3D_ENVIRONMENT_SPECIFICATION.md) |
| Finance | Separate ledgers per division, consolidation in a separate entity, intercompany pricing, segment reports | [UNIFIED_FINANCE_AND_RESOURCE_SYSTEM](../09_Finance_And_Resources/UNIFIED_FINANCE_AND_RESOURCE_SYSTEM.md) |

Diagrams: [organisation](diagrams/01_organization_structure.svg) ·
[system architecture](diagrams/02_system_architecture.svg) ·
[industrial connections](diagrams/03_industrial_connections.svg) ·
[data flow](diagrams/04_data_flow.svg) ·
[implementation dependencies](diagrams/05_implementation_dependencies.svg) (PNG copies beside each).

## 5. Compliance with the directive's integration rules (§9)

| # | Rule | How it is met | Evidence |
|---|------|---------------|----------|
| 1 | Maintain all three identities | Division names, codes (`ISRO-`, `ORB-`, `SEMI-`) and original local codes kept | Conventions §4 |
| 2 | Preserve technical scope and requirements | Originals copied byte for byte with briefs; every directive item traced | Folders 02, 03; audit §3 |
| 3 | Do not simplify completed plans | Nothing in the originals is changed; integration only adds | SHA-256 manifests |
| 4 | Do not remove features | Three.js client, Python model, ORBITAL catalogue all kept; UE5 kept as optional | UADR-005, -006 |
| 5 | No unnecessary duplicate systems | One spaceport, one ground network, one HPC estate, one identity, one approval engine | UADR-015, UA-09 |
| 6 | Keep every division synchronised | Event backbone; register ↔ code sync test | UADR-004; `unte-contracts` |
| 7 | One central software architecture | One workspace on ORBITAL's kernel | UADR-001, -002 |
| 8 | Shared infrastructure where appropriate | 15 shared services; physical sharing only where sound | Architecture §4.2, §5 |
| 9 | Operational independence where required | Local control systems and degraded modes per division | Architecture §9 |
| 10 | Clear dependencies | 24 dependencies, work-package graph, critical path | Register §3–§5 |
| 11 | Document all assumptions | UA-01 … UA-15 | Decisions log §1 |
| 12 | Distinguish existing from proposed | Five status tags on every capability | Conventions §1 |
| 13 | Never claim unimplemented integration | All interfaces P; a test forbids promoting one without evidence | `catalogue_is_consistent` test |
| 14 | Consistent naming and version control | Conventions; git commits; schema versions | Conventions §5–§7 |
| 15 | Expandable without redesign | Data-driven organisation, capability-bound interfaces, register-driven integration | Architecture §11; Rust architecture §18 |

## 6. Roadmap summary

| Phase | Theme | Status |
|-------|-------|--------|
| 1 | Existing project audit | Mostly done; ISRO plan, re-snapshot, decisions open |
| 2 | Unified architecture | Planned |
| 3 | Executive and enterprise integration | Planned |
| 4 | Industrial integration | Planned |
| 5 | ORBITAL integration | Planned; Division A parts blocked |
| 6 | 3D simulation | Planned |
| 7 | Testing and validation | Planned (system gate) |
| 8 | Continuous expansion | Planned |

Full plan with 56 work packages, entry and exit criteria, relative timeline and risks:
[MASTER_IMPLEMENTATION_ROADMAP](../10_Integration_Roadmap/MASTER_IMPLEMENTATION_ROADMAP.md).

## 7. Project governance

| Role | Responsibility |
|------|----------------|
| Project owner | Answers open questions; approves decisions; supplies missing inputs |
| Group Executive Committee | Approves phase gates and the roadmap |
| Chief Systems Architect | Owns this plan, the interface register and integration decisions |
| Chief Engineering Officer and Group CQSO | Own verification, validation and the definition of done |
| Division Presidents | Own their division's work packages and preserve their division's identity |

Change control: decisions in the [decisions log](../11_Technical_Documentation/ASSUMPTIONS_AND_DECISIONS.md);
interface changes through the register and the `unte-contracts` crate together; originals changed
only at their source with the owner's approval, then re-snapshotted.

## 8. Success measures for the integration programme

| Measure | Target |
|---------|--------|
| Interfaces in EV | 37 of 37 by the Phase 7 gate (Division A interfaces after DEP-001) |
| Original scope items traced and preserved | 100 % (48 directive items traced in the audit; all original files unchanged) |
| Dashboards with hard-coded values | 0 |
| Numeric master data with provenance | 100 % in every division |
| Fab port parity | All gates of the Rust architecture §12 passed |
| Consolidation integrity | Divisional ledgers identical before and after every consolidation run |

## 9. Decisions required

| ID | Decision | Why now |
|----|----------|---------|
| Q-01 | Separate ISRO plan, or ORBITAL's agency organisation? | Blocks all Division A design |
| Q-02 | Source of ORBITAL's infrastructure-ecosystem scope | Defines Division B additions |
| Q-03 | Infrastructure-as-a-service operating model | Fixes ownership of 11 A↔B interfaces |
| Q-04 | Reporting currency and the currency of ORBITAL's authority limits | Blocks ledger and approvals |
| Q-05 | Public name of Division A | Presentation outside the project |
| Q-06 … Q-13 | Hierarchy level, group limits, identity provider, space-grade line, advanced packaging, UE5, Python oracle, Desktop delivery | Phase 2 and later |

## 10. Deliverables

| # | Deliverable | Location |
|---|-------------|----------|
| 1 | MASTER_PROJECT_PLAN.md (this document) | `04_Unified_Master_Architecture/` |
| 2 | UNIFIED_SYSTEM_ARCHITECTURE.md | `04_Unified_Master_Architecture/` |
| 3 | EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md | `05_Executive_And_Organization/` |
| 4 | INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION.md | `06_Engineering_And_Manufacturing/` |
| 5 | ORBITAL_AND_ISRO_INTEGRATION.md | `06_Engineering_And_Manufacturing/` |
| 6 | RUST_SOFTWARE_ARCHITECTURE.md | `07_Software_Architecture_Rust/` |
| 7 | 3D_ENVIRONMENT_SPECIFICATION.md | `08_3D_Simulation_Environment/` |
| 8 | MASTER_IMPLEMENTATION_ROADMAP.md | `10_Integration_Roadmap/` |
| 9 | PROJECT_DEPENDENCY_REGISTER.md | `10_Integration_Roadmap/` |
| 10 | MASTER_PROJECT_INDEX.md | Root of the folder |
| — | Phase 1 audit report; finance and resource system; conventions; assumptions and decisions; glossary; test strategy; baseline verification; five diagrams (Mermaid source, SVG, PNG); reference crate `unte-contracts`; Desktop install script | See the [index](../MASTER_PROJECT_INDEX.md) |
