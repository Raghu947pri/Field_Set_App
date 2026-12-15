# PROJECT_DEPENDENCY_REGISTER

**Document ID:** UNTE-RM-002 · **Version:** 1.0 · **Date:** 2026-12-15 · **Owner:** Chief Systems Architect
Tags: **EV** existing verified · **ED** existing documented · **ES** stub · **P** proposed · **B** blocked

This register is the single list of (1) every cross-division interface and (2) every dependency
that gates the integration. The table in §2.1 is also compiled into the reference crate
[`07_Software_Architecture_Rust/reference/unte-contracts`](../07_Software_Architecture_Rust/reference/unte-contracts/);
its test fails if this table and the code disagree, so **change both together**.

> **No interface in this register is implemented.** All are P. Interfaces whose Division A side
> depends on the missing ISRO plan are defined at capability level (UADR-014) and list DEP-001/DEP-002.

---

## 1. How to read

* **From / To:** `A` ISRO, `B` ORBITAL, `C` Semiconductor, `G` group shared service, `ALL` every division.
* **Provider capability → consumer capability:** interfaces connect capabilities, not departments,
  so they survive organisational change (UADR-014). The current allocation of each capability to an
  organisation unit is in [EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md](../05_Executive_And_Organization/EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md) §7.
* **Events** use the naming rule `<domain>.<aggregate>.<event>.v<major>`.

## 2. Interface register

### 2.1 Index (machine-checked)

| ID | From | To | Name | Status |
|----|------|----|------|--------|
| IF-CA-01 | C | A | Space-grade integrated circuits | P |
| IF-CA-02 | C | A | Onboard computing components | P |
| IF-CA-03 | C | A | Communication and navigation electronics | P |
| IF-CA-04 | C | A | Sensor and control electronics | P |
| IF-CA-05 | C | A | Qualification and radiation evidence | P |
| IF-AC-01 | A | C | Flight requirements, demand and in-orbit feedback | P |
| IF-CB-01 | C | B | Data-centre computing hardware | P |
| IF-CB-02 | C | B | Robotics electronics | P |
| IF-CB-03 | C | B | Communication and control hardware for infrastructure | P |
| IF-CB-04 | C | B | Space-qualified computing for orbital and lunar infrastructure | P |
| IF-BC-01 | B | C | HPC and AI compute for semiconductor engineering | P |
| IF-BC-02 | B | C | Supply chain and logistics services | P |
| IF-BC-03 | B | C | Industrial data platform | P |
| IF-BC-04 | B | C | Infrastructure electronics demand forecast | P |
| IF-AB-01 | A | B | Launch services | P |
| IF-AB-02 | A | B | Mission operations for ORBITAL space assets | P |
| IF-AB-03 | A | B | Mission data products | P |
| IF-AB-04 | A | B | Space transportation | P |
| IF-AB-05 | A | B | Exploration mission support | P |
| IF-BA-01 | B | A | Mission planning infrastructure | P |
| IF-BA-02 | B | A | Computational resources | P |
| IF-BA-03 | B | A | Ground communications | P |
| IF-BA-04 | B | A | Orbital logistics and simulation | P |
| IF-BA-05 | B | A | Research and engineering operations support | P |
| IF-BA-06 | B | A | Spaceport and launch infrastructure | P |
| IF-G-01 | G | ALL | Identity and access | P |
| IF-G-02 | G | ALL | Finance: budgets, intercompany and consolidation | P |
| IF-G-03 | G | ALL | Workforce | P |
| IF-G-04 | G | ALL | Procurement and supplier master | P |
| IF-G-05 | G | ALL | Governance and approvals | P |
| IF-G-06 | G | ALL | Quality and safety holds | P |
| IF-G-07 | G | ALL | Executive dashboards and KPIs | P |
| IF-G-08 | G | ALL | Event backbone and data platform | P |
| IF-G-09 | G | ALL | Simulation federation | P |
| IF-G-10 | G | ALL | Security operations | P |
| IF-G-11 | G | ALL | Facilities, utilities and energy | P |
| IF-G-12 | G | ALL | Unified 3D environment feed | P |

Totals: 37 interfaces: C→A 5, A→C 1, C→B 4, B→C 4, A→B 5, B→A 6, group 12.

### 2.2 Interface details

**Semiconductor ↔ ISRO** (design: [INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION.md](../06_Engineering_And_Manufacturing/INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION.md) §3)

| ID | Provider capability → consumer capability | Flow | Key data objects | Events | Basis in originals | Depends on |
|----|-------------------------------------------|------|------------------|--------|--------------------|-----------|
| IF-CA-01 | Space-grade product line → launch vehicle, satellite and spacecraft avionics | Screened, qualified, packaged ICs with certificate of conformance | Item, ItemRevision, Lot, Serial, CertificateOfConformance, QualificationStatus | `semi.part_lot.released.v1`, `semi.part_lot.qualification_updated.v1` | VF-1 route, `AP`, `TEST`, `QAFA` (EV/ED); space-grade flow absent (GAP-10) | DEP-014, DEP-016, DEP-001 |
| IF-CA-02 | Processor, memory and FPGA families → flight computers, payload processors | Radiation-tolerant processors, memories, programmable logic | as IF-CA-01 + DeviceFamily, ErrataSheet | as IF-CA-01 | AX9, MC4 products (FICTIONAL) | DEP-016 |
| IF-CA-03 | Mixed-signal and baseband ICs → communication and navigation payloads, launcher navigation | Modem and baseband ASICs, navigation receiver ICs, frequency synthesis | as IF-CA-01 | as IF-CA-01 | None (new design work, GAP-08) | DEP-016 |
| IF-CA-04 | Sensor and control ICs → payloads, attitude control, propulsion control | Image sensors, star-tracker detectors, motor and valve control, power management | as IF-CA-01 | as IF-CA-01 | MC4 microcontroller (FICTIONAL) | DEP-016 |
| IF-CA-05 | Reliability and radiation laboratory → parts approval and configuration control | Total-dose and single-event test reports, screening data, destructive physical analysis | TestReport, RadiationResult, ScreeningRecord | `semi.part_lot.qualification_updated.v1` | `QAFA` labs (ED) | DEP-017 |
| IF-AC-01 | Mission and programme offices → production planning, reliability engineering | Requirements and derating rules, multi-year demand from the mission manifest, in-orbit anomaly reports | Requirement, DemandForecast, AnomalyReport | `grp.demand_forecast.published.v1`, `isro.anomaly.reported.v1` | ORBITAL anomaly management (brief §10, ED) | DEP-001, DEP-014 |

**Semiconductor ↔ ORBITAL** (same document §5–§7)

| ID | Provider capability → consumer capability | Flow | Key data objects | Events | Basis | Depends on |
|----|-------------------------------------------|------|------------------|--------|-------|-----------|
| IF-CB-01 | Leading-edge logic + advanced packaging → data centres and HPC | Server processors and AI accelerators | Item, Lot, Serial, BurnInRecord | `semi.part_lot.released.v1` | VF-1 EUV route (EV); advanced packaging absent (GAP-09) | DEP-014, Q-10 |
| IF-CB-02 | Microcontroller and sensor-fusion ICs → robotics | Motor control, sensor fusion, vision ICs | as IF-CB-01 | as IF-CB-01 | MC4 (FICTIONAL) | DEP-014 |
| IF-CB-03 | Network and modem ICs → ground network, satellite networks, stations | Switch ASICs, link modems, control electronics | as IF-CB-01 | as IF-CB-01 | None (new design) | DEP-014 |
| IF-CB-04 | Space-grade product line → stations, habitats, lunar infrastructure | Radiation-tolerant computing modules | as IF-CA-01 | as IF-CA-01 | — | DEP-016 |
| IF-BC-01 | Data centres and HPC → fab engineering | Compute for computational lithography, TCAD, yield analytics, automatic defect classification, digital-twin hosting | ComputeAllocation, JobRecord | `orbital.compute.allocation_granted.v1` | `ORB-FAC-15` (EV catalogue) | DEP-018 |
| IF-BC-02 | Supply chain and logistics → fab materials | Sourcing, contracts, inbound wafers, chemicals, gases, spares; outbound shipping | Supplier, PurchaseOrder, Shipment | `grp.purchase_order.issued.v1`, `orbital.shipment.delivered.v1` | CPSCO, `ORB-FAC-18`; fab chemical logistics (EV) | DEP-013 |
| IF-BC-03 | Data platform → fab engineering | Long-term telemetry retention, lake tables, analytics | LakeTable, RetentionPolicy | — (telemetry streams) | Fab PostgreSQL recorder (EV) | DEP-015 |
| IF-BC-04 | Infrastructure programmes → fab production planning | Demand for infrastructure electronics | DemandForecast | `grp.demand_forecast.published.v1` | — | DEP-014 |

**ISRO ↔ ORBITAL** (design: [ORBITAL_AND_ISRO_INTEGRATION.md](../06_Engineering_And_Manufacturing/ORBITAL_AND_ISRO_INTEGRATION.md))

| ID | Provider capability → consumer capability | Flow | Key data objects | Events | Basis | Depends on |
|----|-------------------------------------------|------|------------------|--------|-------|-----------|
| IF-AB-01 | Launch services → infrastructure deployment | Launch slots, payload integration, launch campaigns | LaunchManifestEntry, PayloadInterfaceAgreement, LaunchCampaign | `isro.launch_manifest.updated.v1`, `isro.launch.campaign_completed.v1` | `ORB-B`, `ORB-FAC-20`, propulsion models (EV) | DEP-001, DEP-020 |
| IF-AB-02 | Mission operations → ORBITAL space assets | Commanding and health monitoring of ORBITAL-owned spacecraft under service agreements | ServiceAgreement, OperationsShift, SpacecraftStatus | `isro.spacecraft.status_changed.v1` | `ORB-G` (EV catalogue) | DEP-001, DEP-019 |
| IF-AB-03 | Mission operations → data platform | Telemetry archives, payload data, orbit-determination products, space-weather data | DataProduct, Ephemeris | `isro.mission_data.product_available.v1` | `ORB-G6`, `ORB-E5` (EV catalogue) | DEP-001, DEP-009 |
| IF-AB-04 | Crew and cargo transport → stations and lunar infrastructure | Transport flights | TransportManifest | `isro.transport.flight_scheduled.v1` | `ORB-D1`, `ORB-D2` (EV catalogue) | DEP-001 |
| IF-AB-05 | Exploration missions → lunar and planetary infrastructure | Site survey, science, robotic precursors | SiteSurvey | `isro.exploration.survey_published.v1` | Brief §9 (ED) | DEP-001 |
| IF-BA-01 | Flight dynamics services → mission planning | Propagation, transfers, conjunction screening, planning tools | OrbitState, ManoeuvrePlan, ConjunctionAlert | `orbital.conjunction.alert_raised.v1` | `orbital-mechanics` (EV) | DEP-009 |
| IF-BA-02 | Data centres and HPC → mission engineering and science | Compute for CFD, structures, trajectory optimisation, Monte Carlo, science processing | ComputeAllocation | `orbital.compute.allocation_granted.v1` | `ORB-FAC-15` | DEP-018 |
| IF-BA-03 | Ground network → mission operations | Ground-station and deep-space passes, data relay, mission networks | PassSchedule, LinkBudget | `orbital.ground_pass.scheduled.v1` | `ORB-G3`, `ORB-G7`, `ORB-FAC-13` | DEP-019 |
| IF-BA-04 | Orbital logistics and simulation → mission design | Transport scheduling, rendezvous and servicing planning, federation scenarios | TransportSlot, Scenario | `orbital.transport_slot.allocated.v1` | `orbital-simulation` (EV) | DEP-021 |
| IF-BA-05 | Research and test facilities → engineering | Laboratory and test bookings (thermal vacuum, vibration, acoustic, static fire), digital-engineering tools | FacilityBooking, TestRecord | `orbital.facility_booking.confirmed.v1` | `ORB-FAC-06`–`-10`, `-16` | DEP-020 |
| IF-BA-06 | Spaceport and launch infrastructure → launch campaigns | Pads, assembly buildings, propellant farms, range services | InfrastructureSlot, AssetState | `orbital.asset.state_changed.v1` | `ORB-FAC-20`, `ORB-L2` | DEP-020, Q-03 |

**Group shared services** (design: [UNIFIED_SYSTEM_ARCHITECTURE.md](../04_Unified_Master_Architecture/UNIFIED_SYSTEM_ARCHITECTURE.md) §5)

| ID | Service | Basis | Depends on |
|----|---------|-------|-----------|
| IF-G-01 | One identity, scoped grants, ABAC | `orbital-security` (EV) | DEP-011 |
| IF-G-02 | Budgets, intercompany, consolidation | `orbital-finance` (EV), fab cost model (EV) | DEP-005, DEP-013 |
| IF-G-03 | Workforce master, certifications, assignments | `orbital-organisation` (EV) | DEP-012 |
| IF-G-04 | Supplier master, contracts, purchase orders | CPSCO catalogue (EV) | DEP-013 |
| IF-G-05 | Scoped approvals and delegation of authority | `orbital-approvals`, `orbital-executive` (EV) | DEP-007, DEP-012 |
| IF-G-06 | Safety holds propagated by genealogy | ORBITAL safety holds (EV) | DEP-014 |
| IF-G-07 | KPI catalogue and dashboards | 45 ORBITAL KPIs (EV), fab KPIs (EV) | DEP-010, DEP-015 |
| IF-G-08 | Events, telemetry, lake | — | DEP-009 |
| IF-G-09 | Co-simulation time management | `orbital-simulation` (EV), fab DES (EV) | DEP-021 |
| IF-G-10 | Security monitoring and incident response | CISO catalogue (EV) | DEP-011 |
| IF-G-11 | Facility, utility and energy management | `ORB-L`, VF-1 utilities (EV) | DEP-012 |
| IF-G-12 | Live data to the unified 3D environment | Fab telemetry contract v1 (EV) | DEP-021, DEP-022 |

## 3. Dependency register

| ID | Dependency | Type | Owner | Needed by | Status | Blocking |
|----|-----------|------|-------|-----------|--------|----------|
| DEP-001 | Original ISRO plan | Owner input | Project owner | All Division A design; `isro-*` crates; WP-1.5; detail of IF-AB-*, IF-BA-*, IF-CA-*, IF-AC-01 | **Missing** | **Yes** |
| DEP-002 | Decision Q-01: Division A/B boundary | Owner decision | Project owner | Division A organisation seed; capability allocation | Open | **Yes** |
| DEP-003 | ORBITAL store implementation and migration 0009 (unpushed in the source session) | Source work | ORBITAL session / owner | WP-2.3, WP-2.4 | Open (re-snapshot or re-implement) | Yes, for running services |
| DEP-004 | Semiconductor Phase 2 cleanroom work (unpushed) | Source work | Semiconductor session / owner | WP-1.4, WP-6.2 | Open | No |
| DEP-005 | Decision Q-04: reporting currency; currency of ORBITAL's authority limits | Owner decision | Project owner, group CFO | `unte-ledger`, scoped approval matrices | Open | Yes, for finance |
| DEP-006 | Decision Q-06: extra hierarchy level | Owner decision | Project owner | WP-2.7 | Open | No (assumed) |
| DEP-007 | Decision Q-07: group authority limits | Owner decision | Group board | WP-3.2 | Open | Yes, for group approvals |
| DEP-008 | `unte-contracts` | Technical | Chief Systems Architect | Every interface implementation | Reference version compiles (P) | No |
| DEP-009 | `unte-events` (outbox, NATS JetStream) | Technical | Group CIO | Every interface | Not started | Yes |
| DEP-010 | `orbital-store` with tested migrations | Technical | Division B Platform Engineering | Server, dashboards, ledger | ES | Yes |
| DEP-011 | `unte-identity` (OIDC, scoped grants) | Technical | Group CISO | Any API exposure, including the fab bridge (GAP-17) | Not started | Yes |
| DEP-012 | Multi-division organisation model | Technical | Group CIO + CHRO | Workforce, scoped approvals, cost centres | Not started | Yes |
| DEP-013 | `unte-ledger` and `unte-procurement` | Technical | Group CFO + CPSCO | Intercompany flows, IF-BC-02, IF-G-02, IF-G-04 | Not started | Yes, for commercial flows |
| DEP-014 | `unte-inventory` and `unte-genealogy` | Technical | Group CPSCO + CQSO | IF-CA-*, IF-CB-*, IF-AC-01, IF-G-06 | Not started | Yes |
| DEP-015 | `semi-fabsim-bridge` (migration stage S0) | Technical | Division C | Fab events and KPIs at group level | Not started | No |
| DEP-016 | Space-grade flow, hardened design libraries and qualification capability (Q-09) | Capability | Division C | IF-CA-01 to -04, IF-CB-04 | Not started (GAP-10) | Yes, for those interfaces |
| DEP-017 | Radiation test capability (on-site gamma source; heavy-ion partner agreement) | Facility | Division C + group CQSO | IF-CA-05 | Not started (UA-08) | Yes, for IF-CA-05 |
| DEP-018 | `orbital-compute` (HPC capacity and job brokerage) | Technical | Division B | IF-BA-02, IF-BC-01 | Not started (GAP-16) | Yes, for those |
| DEP-019 | `orbital-network` (ground-station scheduling, pass prediction) | Technical | Division B | IF-BA-03, IF-AB-02 | Not started; pass prediction can reuse `orbital-mechanics` (EV) | Yes, for those |
| DEP-020 | `orbital-infrastructure` (asset registry) | Technical | Division B | IF-BA-05, IF-BA-06, IF-AB-01, facility states in 3D | Not started | Yes, for those |
| DEP-021 | `unte-federation` (time management) | Technical | Group CTO | IF-G-09, IF-G-12, IF-BA-04 | Not started | Yes, for live 3D |
| DEP-022 | 3D asset pipeline (Blender → glTF 2.0) | Technical | Group CTO | All 3D environments beyond procedural geometry | Not started (Semi Phase 3 plan, ED) | No (procedural fallback exists) |
| DEP-023 | Semiconductor Rust port stages S1–S4 | Technical | Division C + Platform Engineering | Rust-only fab (UADR-005) | Not started | No (Python remains authoritative) |
| DEP-024 | Desktop delivery: Remote Control access to the owner's computer, or manual install | Owner action | Project owner | Desktop copy of this folder (GAP-22, Q-13) | Script supplied | No |

## 4. Work-package dependencies

Work packages are defined in the [roadmap](MASTER_IMPLEMENTATION_ROADMAP.md). "→" reads "must
finish before".

```
WP-1.4 re-snapshot ─────────────┐
WP-1.5 ISRO plan (DEP-001) ─────┼─→ WP-1.6 owner decisions ─→ WP-2.1 architecture approval
                                │
WP-2.1 → WP-2.2 workspace + unte-contracts → WP-2.3 store (DEP-003) → WP-2.4 unte-server
                                           → WP-2.5 unte-events ─────────────┐
                                           → WP-2.6 unte-identity ───────────┤
                                           → WP-2.7 multi-division org ──────┤
WP-2.8 CI (parallel from WP-2.2)                                             │
                                                                             ▼
Phase 3: WP-3.1 org seed → WP-3.2 scoped approvals (DEP-007)
         WP-3.3 ledger (DEP-005) → WP-3.6 dashboards
         WP-3.4 workforce, WP-3.5 procurement (after WP-2.7)
                                                                             ▼
Phase 4: WP-4.1 fab bridge (after WP-2.5, WP-2.6) → WP-4.2 inventory + genealogy → WP-4.9 cross-division holds
         WP-4.3 space-grade flow (Q-09) → WP-4.4 IF-CA-* → WP-4.7 radiation testing
         WP-4.5 IF-CB-*, WP-4.6 research labs, WP-4.8 Rust port S1–S3 (parallel)
                                                                             ▼
Phase 5: WP-5.5 compute → WP-5.6 ground network → WP-5.1/5.2/5.3 (blocked by DEP-001) → WP-5.4 orbital logistics
                                                                             ▼
Phase 6: WP-6.1 twin skeleton → WP-6.2 VF-1 campus → WP-6.3 ORBITAL campus → WP-6.4 orbital segment
         WP-6.6 assets (parallel) → WP-6.5 workflows and personnel → WP-6.7 live states (after federation)
         WP-6.8 Rust port S4–S5
                                                                             ▼
Phase 7: WP-7.1 … WP-7.7 (each interface is tested as soon as it exists; Phase 7 is the system-level gate)
Phase 8: continuous
```

Rendered: [`../04_Unified_Master_Architecture/diagrams/05_implementation_dependencies.svg`](../04_Unified_Master_Architecture/diagrams/05_implementation_dependencies.svg).

## 5. Critical path

**Owner decisions (Q-01, Q-04, Q-07) → WP-2.2 → WP-2.3 → WP-2.5 → WP-4.2 → WP-4.9.** The store
(DEP-003/DEP-010) and the event backbone (DEP-009) sit on every path. Division A interfaces cannot
pass design review until DEP-001 is resolved; everything else can proceed.

## 6. Change control

1. Adding or changing an interface: update §2.1 and §2.2 and the `unte-contracts` catalogue in the
   same change; the crate test enforces agreement for §2.1.
2. Closing a dependency: set Status, link the evidence (commit, decision record or document).
3. An interface moves from P to EV only when its contract tests pass in CI against both sides.
