# MASTER_IMPLEMENTATION_ROADMAP

**Document ID:** UNTE-RM-001 · **Version:** 1.0 · **Date:** 2026-12-15 · **Owner:** Chief Systems Architect, approved by the Group Executive Committee
Status of work packages: **DONE** · **OPEN** · **BLOCKED** · **PLANNED**

> **Where we are.** Phase 1 is complete except three owner-dependent items (WP-1.4 to WP-1.6).
> **No implementation work has started**, as the directive requires: documentation consolidation
> comes first. Sizes follow the Semiconductor plan's scale (S ≈ 1–2 person-weeks, M ≈ 1–2
> person-months, L ≈ 3–6 person-months, XL > 6 person-months) and are orientation, not commitments.

---

## 1. Principles

1. Documentation and decisions before code (directive §10).
2. Every phase has entry and exit criteria; exits are evidenced by tests, not by assertion.
3. Interfaces are built and contract-tested as soon as both sides exist; Phase 7 is the system gate,
   not the first test.
4. The original plans keep their own roadmaps inside their divisions (§3); this roadmap schedules
   the integration and the Rust port.
5. Division A work waits for DEP-001; nothing else does.

## 2. Phase overview

| Phase | Theme | Entry | Exit | Status |
|-------|-------|-------|------|--------|
| 1 | Existing project audit | — | All plans located and examined; baseline verified; decisions taken | **Mostly done** (ISRO plan missing) |
| 2 | Unified architecture | Phase 1 exit or owner waiver for Division A | Unified workspace builds; store, events, identity, multi-division organisation pass their tests in CI on Windows and Linux | PLANNED |
| 3 | Executive and enterprise integration | Phase 2 exit | Group and division structures seeded; scoped approvals; ledger with consolidation; dashboards from stored data | PLANNED |
| 4 | Industrial integration | Phase 2 exit (+ Phase 3 ledger for commercial flows) | Fab bridged; genealogy live; IF-CA-*/IF-CB-* contract-tested; cross-division holds proven | PLANNED |
| 5 | ORBITAL integration | Phase 2 exit; Division A parts need DEP-001 | Compute, ground network, infrastructure registry live; IF-AB-*/IF-BA-* contract-tested | PLANNED / BLOCKED (part) |
| 6 | 3D simulation | Phase 2 exit; live states need federation | All 15 environments navigable; live states; fab parity with the Three.js client | PLANNED |
| 7 | Testing and validation | Interfaces in EV | System-level validation report signed off | PLANNED |
| 8 | Continuous expansion | Phase 7 exit | Ongoing | PLANNED |

## 3. How the original roadmaps map in

| Original phase | Directive phase |
|----------------|-----------------|
| ORBITAL 1 Core architecture (workspace, database, authentication, users, hierarchy, UI) | 2 |
| ORBITAL 2 Governance and executive management | 3 |
| ORBITAL 3 Corporate operations (finance, HR, procurement, quality, safety, projects) | 3 |
| ORBITAL 4 Industrial infrastructure (HQ, research centres, factories, warehouses, equipment, 3D campus) | 4 and 6 |
| ORBITAL 5 Engineering ecosystem | 4 and 5 |
| ORBITAL 6 Mission operations | 5 |
| ORBITAL 7 Scientific research and exploration | 5 and 8 |
| ORBITAL 8 AI and advanced analytics | 3–6 (AI services), 8 |
| ORBITAL 9 Full integration | 7 |
| Semi 1 Campus, 2 Cleanroom, 3 Equipment modelling | 4 and 6 |
| Semi 4 Workflow, 5 Automation, 6 Utilities, 7 Physics | 4 (port stages S1–S3) |
| Semi 8 Dashboard and digital twin | 3 (dashboards) and 6 |
| Semi 9 Performance and high-fidelity visualisation | 6 (Bevy; UE5 optional, Q-11) |
| Semi 10 Testing, validation, deployment | 7 |

## 4. Work packages

### Phase 1: Existing project audit

| WP | Deliverable | Owner | Depends on | Size | Status |
|----|-------------|-------|-----------|------|--------|
| WP-1.1 | Locate the three plans | Chief Systems Architect | — | S | **DONE** (2 of 3; [audit](../04_Unified_Master_Architecture/PHASE1_AUDIT_REPORT.md) §2) |
| WP-1.2 | Examine contents; architectures; overlaps; gaps | Chief Systems Architect | WP-1.1 | S | **DONE** (audit §3–§6) |
| WP-1.3 | Baseline verification of both codebases | Group CTO | WP-1.1 | S | **DONE** ([record](../12_Testing_And_Validation/BASELINE_VERIFICATION_2026-12-15.md)) |
| WP-1.4 | Re-snapshot originals after the running source sessions push their work | Chief Systems Architect | DEP-003, DEP-004 | S | OPEN |
| WP-1.5 | Obtain the ISRO plan or confirm reading R2 | Owner | DEP-001 | — | **BLOCKED** |
| WP-1.6 | Owner decisions Q-01 to Q-13 | Owner, Group EC | WP-1.5 | S | OPEN |
| WP-1.7 | Install this folder on the owner's Windows Desktop | Owner | DEP-024 | S | OPEN (script supplied) |

**Exit:** all plans located or waived; decisions recorded in the decisions log.

### Phase 2: Unified architecture

| WP | Deliverable | Owner | Depends on | Size | Status |
|----|-------------|-------|-----------|------|--------|
| WP-2.1 | Approve architecture decisions UADR-001 to -018 | Group EC | WP-1.6 | S | PLANNED |
| WP-2.2 | Unified workspace grown from the ORBITAL workspace; `unte-contracts` adopted from the reference crate | Platform Engineering | WP-2.1 | M | PLANNED (reference crate exists) |
| WP-2.3 | `orbital-store` and tested migrations (ORBITAL 0001–0008 and the unpushed 0009 once available); schemas `grp`, `orbital`, `fab` | Platform Engineering | DEP-003 | L | PLANNED |
| WP-2.4 | `unte-server` from the `orbital-server` stub: REST, WebSocket, server-rendered UI | Platform Engineering | WP-2.3 | L | PLANNED |
| WP-2.5 | `unte-events`: outbox, relay, inbox, NATS JetStream, schema registry | Group CIO | WP-2.2 | M | PLANNED |
| WP-2.6 | `unte-identity`: OIDC, scoped grants, ABAC, actor kinds | Group CISO | WP-2.2, Q-08 | M | PLANNED |
| WP-2.7 | Multi-division organisation (org-unit tree, office instances, the extra hierarchy level) | Group CHRO + CIO | Q-06 | M | PLANNED |
| WP-2.8 | CI on Windows and Linux: fmt, clippy, tests, cargo-deny, migrations on PostgreSQL 16, Python oracle tests | Platform Engineering | WP-2.2 | M | PLANNED |

**Exit:** workspace green in CI; store, events, identity and organisation pass integration tests.

### Phase 3: Executive and enterprise integration

| WP | Deliverable | Depends on | Size |
|----|-------------|-----------|------|
| WP-3.1 | Seed group, Division B (ORBITAL catalogue) and Division C organisation; Division A placeholders | WP-2.7 | M |
| WP-3.2 | Scoped approvals and authority matrices (group, B, C) | WP-3.1, Q-07 | M |
| WP-3.3 | `unte-ledger`: entities, intercompany, translation, consolidation | WP-2.3, Q-04 | L |
| WP-3.4 | `unte-workforce`: employees, positions, certifications, shifts | WP-3.1 | M |
| WP-3.5 | `unte-procurement`: suppliers, purchase orders, commitments | WP-3.3 | M |
| WP-3.6 | Executive dashboards: ORBITAL's 45 KPIs plus group and division KPIs from stored data | WP-2.4, WP-3.3 | M |

**Exit:** the ORBITAL section-20 programme workflow runs end to end at group scope with real records
(the ORBITAL brief's own acceptance rule); a month-end consolidation of test data reproduces the
divisional ledgers untouched.

### Phase 4: Industrial integration

| WP | Deliverable | Depends on | Size |
|----|-------------|-----------|------|
| WP-4.1 | `semi-fabsim-bridge` (port stage S0) | WP-2.5, WP-2.6 | M |
| WP-4.2 | `unte-inventory`, `unte-genealogy` | WP-2.3 | L |
| WP-4.3 | Space-grade product line definition (route, PDK, libraries, screening) | Q-09 | XL |
| WP-4.4 | IF-CA-01 to -05 in software | WP-4.2, WP-4.3 | M |
| WP-4.5 | IF-CB-01 to -04; advanced-packaging equipment types | WP-4.2, Q-10 | L |
| WP-4.6 | Research laboratories integration (`unte-research`, bookings) | WP-3.1 | M |
| WP-4.7 | Radiation testing capability and data model | WP-4.3 | L |
| WP-4.8 | Rust port stages S1–S3 | WP-4.1 | XL |
| WP-4.9 | Cross-division safety holds via genealogy | WP-4.2, WP-3.2 | M |

**Exit:** a held part lot automatically blocks an affected flight-readiness approval in an end-to-end
test; IF-CA-*/IF-CB-* contract tests green.

### Phase 5: ORBITAL integration

| WP | Deliverable | Depends on | Size | Status |
|----|-------------|-----------|------|--------|
| WP-5.1 | Satellite systems integration | DEP-001 | L | BLOCKED |
| WP-5.2 | Mission control integration | DEP-001 | L | BLOCKED |
| WP-5.3 | Launch infrastructure integration | DEP-001, DEP-020 | L | BLOCKED |
| WP-5.4 | Orbital logistics | DEP-021 | M | PLANNED |
| WP-5.5 | Data centres and HPC (`orbital-compute`) | WP-3.3 | L | PLANNED |
| WP-5.6 | Ground network (`orbital-network`, pass prediction) | WP-2.5 | L | PLANNED |

**Exit:** IF-AB-*/IF-BA-* contract tests green; a federated scenario runs launch, orbit, passes and
compute together.

### Phase 6: 3D simulation

| WP | Deliverable | Depends on | Size |
|----|-------------|-----------|------|
| WP-6.1 | `unte-twin` skeleton (Bevy, cells, floating origin, anchors, navigation) | WP-2.2 | L |
| WP-6.2 | VF-1 campus from master data; parity with the Three.js client | WP-6.1, WP-4.1 | L |
| WP-6.3 | ORBITAL campus (20 facilities) | WP-6.1, WP-3.1 | L |
| WP-6.4 | Orbital segment reusing the solar-system renderer | WP-6.1 | M |
| WP-6.5 | Workflows and personnel | WP-3.4, WP-6.2 | L |
| WP-6.6 | Asset pipeline and first assets | WP-6.1 | XL |
| WP-6.7 | Live states through the federation | DEP-021 | L |
| WP-6.8 | Rust fab service (port stages S4–S5) | WP-4.8 | L |

**Exit:** the acceptance tests of the [3D specification](../08_3D_Simulation_Environment/3D_ENVIRONMENT_SPECIFICATION.md) §9 pass.

### Phase 7: Testing and validation

| WP | Deliverable |
|----|-------------|
| WP-7.1 | Divisional communication: contract tests for all 37 interfaces |
| WP-7.2 | Shared databases: migrations, constraints, audit chain, backup and restore |
| WP-7.3 | Financial integration: intercompany matching, eliminations, segment integrity |
| WP-7.4 | Manufacturing workflows: fab parity, genealogy, screening flows |
| WP-7.5 | Mission workflows (blocked parts wait for DEP-001) |
| WP-7.6 | Performance: federation speed, event latency, genealogy queries, 3D frame rate |
| WP-7.7 | Security validation: threat models per boundary, penetration test, OT/IT segregation review |

Detail: [TEST_AND_VALIDATION_STRATEGY.md](../12_Testing_And_Validation/TEST_AND_VALIDATION_STRATEGY.md).

### Phase 8: Continuous expansion

| WP | Deliverable |
|----|-------------|
| WP-8.1 | Fab 2 on the expansion pad (second federated fab instance) |
| WP-8.2 | New research facilities |
| WP-8.3 | Expanded space infrastructure (stations, lunar surface) |
| WP-8.4 | New simulation systems (zonal or CFD cleanroom airflow, attitude dynamics, thermal) |
| WP-8.5 | Compatibility governance: versioning, deprecation windows, interface register reviews |

## 5. Indicative sequence (relative quarters, P)

| Phase | Q1 | Q2 | Q3 | Q4 | Q5 | Q6 | Q7 | Q8 |
|-------|----|----|----|----|----|----|----|----|
| 1 Audit (remaining owner items) | ■ | | | | | | | |
| 2 Unified architecture | ■ | ■ | | | | | | |
| 3 Executive and enterprise | | ■ | ■ | ■ | | | | |
| 4 Industrial | | | ■ | ■ | ■ | ■ | | |
| 5 ORBITAL (B-blocked parts shift right) | | | | ■ | ■ | ■ | ■ | |
| 6 3D simulation | | | ■ | ■ | ■ | ■ | ■ | ■ |
| 7 System validation gate | | | | | | | ■ | ■ |
| 8 Continuous expansion | | | | | | | | ■ → |

## 6. Risk register

| ID | Risk | Likelihood | Impact | Response |
|----|------|-----------|--------|----------|
| UR-01 | The ISRO plan is never supplied | Medium | High | Reading R2 path is fully specified (ORBITAL_AND_ISRO_INTEGRATION §10) |
| UR-02 | Originals change after the snapshot | High | Medium | WP-1.4; SHA-256 manifests; audit re-run |
| UR-03 | Scope outgrows capacity (national scale) | High | High | Vertical slices per phase; strict exit criteria; owner prioritisation |
| UR-04 | Rust port loses fab fidelity | Medium | High | Parity gates; Python oracle in CI |
| UR-05 | Engine churn or limits at world scale (Bevy) | Medium | Medium | Pin versions; floating origin; Three.js client kept for the fab |
| UR-06 | Over-claiming realism (space-grade, finance, physics) | Medium | High | Status and provenance tags; model cards; reviews |
| UR-07 | The name "ISRO" read as an affiliation | Medium | Medium | Non-affiliation notice; Q-05 |
| UR-08 | Fab API exposed without authentication | Low | High | Gateway and identity before WP-4.1 goes live (GAP-17) |
| UR-09 | Event consistency defects | Medium | Medium | Outbox and inbox patterns; contract tests; replay |
| UR-10 | Federation performance | Medium | Medium | Early measurement; per-federate budgets |
| UR-11 | Export-control and licensing obligations for space and semiconductor technology | Medium | High | Classification attributes; legal review per interface |
| UR-12 | Windows portability of the stack (PostgreSQL, NATS, Bevy) | Low | Medium | CI matrix on Windows |
| UR-13 | Telemetry volume growth | Medium | Low | TimescaleDB compression, retention, lake archive |
| UR-14 | Key decisions (Q-01, Q-04) delayed | High | Medium | Documented defaults; decision log |

## 7. Next ten actions

1. **Owner:** answer Q-01 (supply the ISRO plan into folder 01, or confirm reading R2).
2. **Owner:** answer Q-03 (operating model) and Q-04 (currency).
3. Let the running ORBITAL and Semiconductor sessions push their work, then re-snapshot (WP-1.4).
4. **Owner:** install this folder on the Desktop with `Install-To-Desktop.ps1` (WP-1.7).
5. Approve UADR-001 to -018 (WP-2.1).
6. Create the unified workspace from the ORBITAL workspace and adopt `unte-contracts` (WP-2.2).
7. Land `orbital-store` with migration tests in CI (WP-2.3).
8. Spike the outbox and NATS backbone (WP-2.5).
9. Spike the fab bridge behind an authenticated gateway (WP-4.1 with WP-2.6).
10. Spike the Bevy client importing the VF-1 layout (WP-6.1/WP-6.2).
