# RUST_SOFTWARE_ARCHITECTURE

**Document ID:** UNTE-SW-001 · **Version:** 1.0 · **Date:** 2026-12-15 · **Owner:** Chief Information Officer (group) with Division B Platform Engineering
**Status tags** (see [conventions](../11_Technical_Documentation/CONVENTIONS_AND_NAMING.md) §1): **EV** existing verified · **ED** existing documented · **ES** existing stub · **P** proposed · **B** blocked

> **What exists today.** The ORBITAL Rust workspace: 11 domain crates with 175 passing tests (EV), a
> PostgreSQL schema of 8 migrations (ED), and stubs for the store, server and admin CLI (ES). The
> Semiconductor plan's Python simulation service with 56 passing tests (EV in Python; every Rust
> part of Division C is P). **No cross-division software exists.** Everything in this document that
> connects divisions is P.

---

## 1. Requirements this architecture answers

From the integration directive (§4): Rust is the primary language; one integrated ecosystem with
separate internal modules and one central architecture; shared data models, identity management,
permissions, event systems and integration interfaces across all divisions; no three disconnected
applications. Cross-division relationships must exist **in the software**, not only in documents.

Inherited, non-negotiable rules from the original plans:

| Rule | Source | How this architecture keeps it |
|------|--------|-------------------------------|
| Domain logic is pure; persistence lives in a separate crate | ORBITAL workspace layout (`orbital-store` separate from domain crates) | Hexagonal layering, §3 |
| `unsafe_code = "forbid"`, `missing_docs = "warn"`, clippy `-D warnings` | ORBITAL `Cargo.toml` lints, PR #6 test plan | Workspace-wide lints, §14 |
| Exact integer money; no arithmetic across currencies | ORBITAL `orbital-core::money` | Ledger and consolidation use explicit FX translation, §9 |
| Typed UUIDs: v7 at runtime, v5 for reproducible seeds | ORBITAL `orbital-core::ids` | All divisions, including bridged Semiconductor codes, §6.3 |
| Every state change writes a hash-chained audit entry in the same transaction | ORBITAL `audit_log` (migration 0001) | Outbox events written in the same transaction too, §7 |
| Only humans decide approvals; AI and services may only recommend | ORBITAL `orbital-approvals` rule 2 | Extended to every division, §8.4 |
| CQSO safety holds cannot be overridden by budget or schedule approvals | ORBITAL `orbital-approvals::safety` | Propagated across divisions through material genealogy, §10 |
| One authoritative simulation state; clients only render | Semiconductor ADR-001 | Federation keeps one owner per state, §11 |
| Deterministic, reproducible simulation (seeds, named streams, ordered events) | Semiconductor P4, ADR-003; ORBITAL SplitMix64 | §11.3 |
| Provenance on every number; model cards on every model | Semiconductor ADR-007; ORBITAL `ModelCard` | `Param` type with provenance, §6.4 |
| Engine-agnostic, versioned telemetry contract | Semiconductor ADR-006, doc 08 | Kept unchanged; the Rust port must pass the same contract tests, §12 |

## 2. Architecture style: a modular monolith on the ORBITAL workspace (UADR-002)

One Cargo workspace grows out of the ORBITAL workspace. Bounded contexts are crates. The default
deployment is one server binary plus a small number of workers; contexts can be split into separate
services later **without changing the crates**, because they talk to each other only through
application-service traits and events, never through each other's tables.

Why not microservices now: the platform has no users yet, a single team, and two existing codebases
to integrate. A modular monolith gives one build, one transaction boundary per request, and simple
local deployment on Windows 11 (both original plans require it). The event backbone (§7) is
introduced from the start so the split stays possible.

Why not rewrite ORBITAL: its 175 tests encode the governance, approval, security and organisation
rules the directive asks to preserve. It is extended, not replaced (UADR-001).

## 3. Layers

```
┌───────────────────────────────────────────────────────────────────────────────────────────┐
│ PRESENTATION   unte-twin (Bevy 3D, native + WASM)  │ server-rendered UI (maud, ORBITAL plan)│
│                Three.js fab control centre (existing, kept) │ UE5 client (optional, Semi ADR-004)│
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ API            unte-server (Axum): REST /api/v1/*, WebSocket telemetry, OIDC, rate limits │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ APPLICATION    use-case services per context: transactions, authorisation, audit, outbox │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ DOMAIN (pure)  orbital-* kernel │ unte-* group domains │ isro-* │ orbital-* (new) │ semi-*   │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ INTEGRATION    unte-events (outbox → NATS JetStream) │ unte-contracts │ semi-fabsim-bridge   │
│                adaptors: SECS/GEM·GEM300·OPC UA (fab) │ CCSDS TM/TC (missions) │ ERP/PLM     │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ DATA           PostgreSQL 16 (schemas grp, isro, orbital, fab) + TimescaleDB │ S3-compatible │
│                object store │ Parquet/Arrow lake │ NATS JetStream streams                │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ INFRASTRUCTURE Windows 11 workstation │ on-prem Kubernetes │ HPC (Slurm) │ OpenTelemetry   │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```

Dependency rule: arrows point downwards only. Domain crates depend on `orbital-core` and on other
domain crates, never on `tokio`, `sqlx`, `axum` or `async-nats`. This is the rule the ORBITAL
domain crates already follow (EV: none of them depends on `sqlx`).

Diagram: [`../04_Unified_Master_Architecture/diagrams/02_system_architecture.svg`](../04_Unified_Master_Architecture/diagrams/02_system_architecture.svg).

## 4. Crate map

### 4.1 Platform kernel (ORBITAL, Division B Platform Engineering)

| Crate | Responsibility in the unified platform | Status | Change needed |
|-------|----------------------------------------|--------|---------------|
| `orbital-core` | Typed ids, `Money`, `DomainError`, `text_enum!`, seed RNG, audit entry | EV (22 + 1 tests) | Add division-namespaced UUIDv5 seeds (P) |
| `orbital-security` | Passwords, TOTP, tokens, secret sealing, RBAC | EV (19) | Add scoped grants and ABAC attributes (P, §8) |
| `orbital-organisation` | Hierarchy levels and the reporting invariant; offices; departments; divisions; facilities | EV (13) | Generalise to multiple business divisions (P, §6.2). ORBITAL's catalogue stays as Division B's seed |
| `orbital-governance` | Board, committees, meetings, resolutions, declarations, decision register | EV (14) | Group board plus division boards (P) |
| `orbital-executive` | Delegation of authority, decision domains, KPIs, reporting | EV (9) | Office scope (group/division) and division KPIs (P) |
| `orbital-approvals` | Routing, escalation, segregation of duties, human-only decisions, safety holds | EV (23) | Scope-aware routing; hold subjects extended to material lots and missions (P, §10) |
| `orbital-finance` | Fiscal years, budget categories, revenue sources, forecasts | EV (6) | Becomes the budgeting layer under `unte-ledger` (P, §9) |
| `orbital-programmes` | Programmes, projects, review gates, EVM, risk, TRL, proposals | EV (11) | Programme categories for semiconductor and infrastructure work (P) |
| `orbital-simulation` | Model cards, RK4 and Dormand–Prince 5(4), units | EV (18) | Federation hooks (P, §11) |
| `orbital-mechanics` | Elements, Kepler, two-body and J2 propagation, Hohmann, frames | EV (30) | Pass prediction for ground stations (P) |
| `orbital-propulsion` | Rocket equation, propulsion kinds, staging | EV (9) | None for integration |
| `orbital-store` | PostgreSQL persistence | ES | Implement (P, WP-2.3) |
| `orbital-server` → `unte-server` | Axum REST, WebSocket, UI | ES | Implement as the unified server (P, WP-2.4) |
| `orbital-admin` → `unte-admin` | Admin CLI | ES | Implement (P) |

### 4.2 Group integration crates (all P)

| Crate | Responsibility | Key types |
|-------|---------------|-----------|
| `unte-contracts` | The shared cross-division vocabulary: division codes, qualified codes, the interface catalogue, event payloads | `BusinessDivision`, `QualifiedCode`, `InterfaceId`, `EventEnvelope<T>` |
| `unte-events` | Transactional outbox, relay to NATS JetStream, idempotent inbox, schema registry | `Outbox`, `Relay`, `Inbox`, `SchemaRegistry` |
| `unte-identity` | OIDC federation, user ↔ employee link, scoped grants, ABAC attributes, actor kinds | `Actor { Human, Service, Ai, Simulated }`, `Scope`, `Grant` |
| `unte-org` | Multi-division organisation tree over `orbital-organisation` | `OrgUnit`, `Position`, `OfficeInstance { kind, scope }` |
| `unte-workforce` | Employees across divisions, positions, competencies and certifications (cleanroom, hazardous materials, range safety), shifts, cross-division assignments | `Competency`, `Certification`, `ShiftPattern`, `Assignment` |
| `unte-ledger` | Multi-entity double-entry ledger, cost centres, intercompany, FX translation, consolidation and eliminations | `Entity`, `JournalEntry`, `IntercompanyLink`, `ConsolidationRun` |
| `unte-procurement` | Suppliers, sourcing, contracts, purchase orders, receipts, three-way match, commitments | `Supplier`, `PurchaseOrder`, `Receipt`, `Commitment` |
| `unte-inventory` | Part master, stock, lots and serials, locations (bonded stores, stockers, warehouses), reservations, kits | `Item`, `Lot`, `Serial`, `Location`, `StockMove` |
| `unte-genealogy` | Material genealogy graph from wafer lot to spacecraft, vehicle or server; where-used and where-from queries; hold propagation | `GenealogyEdge`, `TraceQuery`, `HoldImpact` |
| `unte-engineering` | Requirements and verification, interface control documents, configuration items, change requests, non-conformances and the material review board | `Requirement`, `Icd`, `ConfigurationItem`, `ChangeRequest`, `Ncr` |
| `unte-research` | Research portfolio, proposals, TRL progression, laboratory bookings, IP records | `ResearchProject`, `LabBooking`, `IpRecord` |
| `unte-manufacturing` | Work orders, routings, operations and travellers shared by rocket and satellite lines (`ORB-H`) and the fab | `WorkOrder`, `Routing`, `Operation`, `Traveller` |
| `unte-dashboard` | KPI engine over `orbital-executive` definitions plus division KPIs; executive dashboards | `KpiValue`, `Dashboard` |
| `unte-analytics` | Arrow/Parquet lake, DataFusion queries, exports | `LakeTable`, `Query` |
| `unte-ai` | AI-assisted operations: anomaly detection, predictive maintenance, demand forecasting, scheduling advice. Every model has a model card; output is a recommendation only | `Recommendation`, `Explanation` |
| `unte-federation` | Co-simulation time management, scenario manager, replay | `Federate`, `TimeGrant`, `Scenario` |
| `unte-monitoring` | Health, service-level objectives, OpenTelemetry helpers | `Slo`, `Probe` |

### 4.3 Division crates

| Division | Crates | Status |
|----------|--------|--------|
| A, ISRO | `isro-missions` (mission life cycle), `isro-launch` (launch campaigns, countdown, range operations), `isro-spacecraft` (spacecraft configuration and AIT), `isro-ground` (ground-segment operations), `isro-science` (science data) | **B**: names provisional until the original ISRO plan is supplied (DEP-001) |
| B, ORBITAL (new) | `orbital-infrastructure` (asset registry and life cycle for spaceports, pads, ground stations, stations, habitats, lunar assets), `orbital-network` (ground-station scheduling, pass prediction, link budgets), `orbital-compute` (data-centre and HPC capacity, job brokerage to Slurm, power and cooling), `orbital-logistics` (terrestrial and orbital transport manifests), `orbital-economy` (service catalogue, pricing, contracts, market simulation), `orbital-robotics` (fleet registry and tasking) | P |
| C, Semiconductor | `semi-fabsim-bridge` (Rust client for the existing Python service), then the staged port: `semi-masterdata`, `semi-physics`, `semi-des`, `semi-layout`, `semi-process`, `semi-mes`, `semi-amhs`, `semi-quality`, `semi-facility`, `semi-kpi`, `semi-service`; plus new `semi-space-grade` (screening and qualification flows) and `semi-design` (chip design programmes, tape-outs, mask sets, PDK versions) | P |

### 4.4 Applications

| App | Role | Status |
|-----|------|--------|
| `unte-server` | REST, WebSocket, server-rendered UI, background workers (outbox relay, KPI refresh, consolidation jobs) | P (grows from ES `orbital-server`) |
| `unte-admin` | Migrations, seeding, user administration, audit-chain verification | P (grows from ES `orbital-admin`) |
| `unte-sim` | Headless federation runner for scenarios and batch experiments | P |
| `unte-twin` | Unified 3D environment, see [3D specification](../08_3D_Simulation_Environment/3D_ENVIRONMENT_SPECIFICATION.md) | P |
| `fabsim` (Python) | The existing fab digital twin, kept running during migration | EV (Python), transitional |

## 5. Mapping the directive's required modules

| Directive module | Crates | Status |
|------------------|--------|--------|
| Core application engine | `orbital-core`, `unte-server`, `unte-events` | EV (core) + P |
| Organization management | `orbital-organisation`, `orbital-governance`, `unte-org` | EV + P |
| Executive dashboard | `orbital-executive` (45 KPI definitions), `unte-dashboard` | EV (definitions) + P |
| Financial management | `orbital-finance`, `unte-ledger` | EV + P |
| Workforce management | `orbital-organisation::employee`, `unte-workforce` | EV (validation) + P |
| Engineering management | `orbital-programmes` (review gates, EVM, risk), `unte-engineering` | EV + P |
| Research management | `orbital-programmes::trl`, `unte-research` | EV + P |
| Manufacturing management | `unte-manufacturing`, `semi-mes` (port of `fabsim.fab.dispatch`) | P (fab behaviour EV in Python) |
| Space mission management | `isro-missions`, `isro-launch`, `orbital-mechanics` | B + EV (mechanics) |
| Satellite management | `isro-spacecraft`, `orbital-network` | B + P |
| Supply chain management | `unte-procurement`, `orbital-logistics` | P |
| Inventory management | `unte-inventory`, `unte-genealogy` | P |
| AI-assisted operations | `unte-ai` | P |
| Data management | `unte-analytics`, PostgreSQL schemas, object store | P |
| Simulation engine | `orbital-simulation`, `orbital-mechanics`, `orbital-propulsion`, `unte-federation`, `semi-des` | EV + P |
| Monitoring and analytics | `unte-monitoring`, `unte-analytics`, `unte-dashboard` | P |
| Security and access control | `orbital-security`, `unte-identity` | EV + P |

## 6. Shared data model

### 6.1 Ownership

Every entity has exactly one owning context (its system of record). Other contexts keep only its
identifier and a read model fed by events. No context writes another context's tables.

| Entity group | Owner | Examples |
|--------------|-------|----------|
| Identity and access | `unte-identity` over `orbital-security` | User, Actor, Role, Grant, Session |
| Organisation | `unte-org` over `orbital-organisation` | Group, BusinessDivision, Department, Division (ORBITAL sense), Facility, Position, Employee, OfficeInstance |
| Governance and approvals | `orbital-governance`, `orbital-approvals` | Board, Resolution, Decision, ApprovalRequest, SafetyHold |
| Finance | `unte-ledger` over `orbital-finance` | Entity, Account, CostCentre, JournalEntry, BudgetLine, IntercompanyLink |
| Programmes | `orbital-programmes` | Programme, Project, Milestone, Risk |
| Material | `unte-inventory`, `unte-genealogy` | Item, Lot, Serial, Location, GenealogyEdge |
| Engineering | `unte-engineering` | Requirement, Icd, ConfigurationItem, ChangeRequest, Ncr |
| Fab operations | `fab` (Python now, `semi-*` later) | Tool, Lot (FOUP), RouteStep, SPC chart, Alarm |
| Missions | `isro-*` | Mission, LaunchCampaign, Spacecraft, Pass (B) |
| Infrastructure | `orbital-infrastructure` | Asset, AssetState, MaintenanceOrder |
| Simulation | `unte-federation`, `orbital-simulation` | Scenario, Run, Federate, ModelCard |

### 6.2 Multi-division organisation (generalising ORBITAL without breaking it)

ORBITAL's catalogues (18 offices, 12 departments, 80 divisions, 20 facilities) are *seed data*; its
own documentation says "at runtime the database is the source of truth". The unified model therefore
generalises by data, not by rewriting the catalogue:

* `org_units` tree: Group → Business division (A, B, C) and Group shared services → Department →
  Division (ORBITAL sense) → Section/Team. ORBITAL's departments become the Division B subtree.
* `office_instances (kind, scope)`: an office kind (the 18 ORBITAL kinds plus new kinds such as
  Chief Systems Architect, Chief Engineering Officer, Division President, Mission Director) held at
  a scope (group or a business division). The existing `ExecutiveOffice` enum stays as the kind;
  existing ORBITAL routing behaviour is the group-scope default, so its 23 approval tests stay green.
* The reporting-line invariant ("every employee except the Chief Executive has exactly one manager,
  strictly more senior") is applied to the whole group tree. The group CEO is the root. Division
  Presidents sit at the Executive level.
* Seeds: Division B from ORBITAL's catalogue (EV data); Division C from `campus_layout.json`,
  `fab_layout.json` and the equipment catalogue (ED data); Division A from the ISRO plan (B); group
  units new (P).

### 6.3 Identifiers

* Runtime records: UUIDv7 (ORBITAL rule).
* Seed records: UUIDv5 with a per-division namespace derived from ORBITAL's
  `ORBITAL_NAMESPACE` (`uuid_v5(ORBITAL_NAMESPACE, "division:C")`, and so on), so each division's seed is
  reproducible and collision-free.
* The Semiconductor plan identifies tools, lots and zones by string codes (`LITHO-EUV-07`,
  `L001234`, `Z_LITHO`). These stay as natural keys. The bridge derives a deterministic UUID from the
  qualified code (`uuid_v5(ns_C, "SEMI-LITHO-EUV-07")`), so the same tool has the same identifier in
  every system without a lookup table.

### 6.4 Provenance-carrying parameters

The Semiconductor plan's provenance tuple `[value, unit, class, ref, note]` becomes a Rust type used
by every division's master data:

```rust
pub enum Provenance { Real { reference: ReferenceId }, Estimated, Simplified, Fictional }
pub struct Param { pub value: f64, pub unit: Unit, pub provenance: Provenance, pub note: Option<String> }
```

The Semiconductor test `test_every_real_parameter_cites_a_reference` becomes a workspace-wide test.

## 7. Event architecture (UADR-004)

### 7.1 Envelope

```rust
pub struct EventEnvelope<T> {
    pub id: Uuid,                     // UUIDv7
    pub event_type: &'static str,     // "semi.part_lot.released.v1"
    pub source: BusinessDivision,     // A, B, C or Group
    pub occurred_at: DateTime<Utc>,
    pub sim_time_s: Option<f64>,      // set in simulation runs
    pub correlation_id: Uuid,         // end-to-end flow (e.g. one launch campaign)
    pub causation_id: Option<Uuid>,   // the event or command that caused this one
    pub actor: ActorRef,              // Human | Service | Ai | Simulated
    pub classification: Classification, // Internal | Restricted | ExportControlled
    pub provenance: ProvenanceClass,  // REAL | ESTIMATED | SIMPLIFIED | FICTIONAL content
    pub payload: T,
}
```

### 7.2 Delivery

1. The application service writes the state change, the hash-chained audit entry (ORBITAL rule) and
   the outbox row **in one PostgreSQL transaction**.
2. A relay publishes outbox rows to NATS JetStream on subject `unte.<type>` and marks them sent.
3. Consumers record processed event ids in an inbox table (idempotency); delivery is at least once,
   ordered per aggregate key.
4. Streams are retained for replay; a nightly job archives them to Parquet in the lake.

Why NATS JetStream: a small single binary that runs on Windows and Linux, a mature Rust client
(`async-nats`), subject hierarchies that match the event naming, persistence and replay. The
Semiconductor plan already names NATS as its scale-out path (doc 01 §6). Kafka or Redpanda remain
the alternative if throughput ever requires them.

### 7.3 Telemetry is not business events

High-rate streams (fab frames at 4 Hz, spacecraft telemetry, facility sensors) use telemetry
channels: WebSocket for clients (the Semiconductor contract v1, unchanged), NATS subjects `tlm.*`
for ingestion, TimescaleDB for storage. Business events are derived from them (for example
`semi.lot.fab_out.v1` when a lot completes WAT).

### 7.4 Cross-division event catalogue (first release)

| Event type | Producer | Consumers | Interface |
|------------|----------|-----------|-----------|
| `semi.part_lot.released.v1` | C Quality (space-grade release) | A programmes, B infrastructure, `unte-inventory` | IF-CA-01, IF-CB-04 |
| `semi.part_lot.qualification_updated.v1` | C Reliability lab | A, B, `unte-engineering` | IF-CA-01 |
| `semi.lot.fab_out.v1` | C MES | `unte-genealogy`, `unte-ledger` (WIP valuation) | IF-G-02 |
| `grp.safety_hold.placed.v1`, `grp.safety_hold.released.v1` | Group CQSO | every division | IF-G-06 |
| `grp.demand_forecast.published.v1` | A and B programme offices | C production planning | IF-AC-01, IF-BC-04 |
| `isro.launch_manifest.updated.v1` | A launch services | B infrastructure, C (parts demand) | IF-AB-01 |
| `isro.mission_data.product_available.v1` | A mission operations | B data platform | IF-AB-03 |
| `isro.anomaly.reported.v1` | A mission operations | C reliability (via genealogy), group CQSO | IF-AC-01 |
| `orbital.compute.allocation_granted.v1` | B compute | A, C engineering users | IF-BA-02, IF-BC-01 |
| `orbital.ground_pass.scheduled.v1` | B network | A mission operations | IF-BA-03 |
| `orbital.asset.state_changed.v1` | B infrastructure | A launch, group dashboards | IF-BA-06 |
| `grp.intercompany.invoice_issued.v1` | Any division finance | counterpart division, consolidation | IF-G-02 |
| `grp.approval.decided.v1` | Approval engine | requesting context | IF-G-05 |

The full list, with payload fields, lives with each interface in the
[dependency register](../10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md) §2.

## 8. Identity, permissions and actors

### 8.1 Authentication

ORBITAL's local authentication (Argon2id passwords, RFC 6238 TOTP, hashed session and CSRF tokens,
XChaCha20-Poly1305 sealing of MFA secrets; EV) stays for standalone and offline deployments. For the
group, `unte-identity` adds OpenID Connect federation to a self-hosted identity provider (Keycloak is
the default candidate; the choice is open question Q-08). One person has one identity across all
divisions.

### 8.2 Authorisation

Effective permissions follow ORBITAL's union rule (role ∪ executive office ∪ board seat, EV),
then are **narrowed by scope**:

```
effective(user, action, resource) =
    (role_perms ∪ office_perms ∪ seat_perms) contains action
    AND grant.scope covers resource.scope        // Group ⊇ Division ⊇ Facility / Programme
    AND abac(user.attributes, resource.labels)   // clearance, export control, cleanroom certification
```

New permissions (P): `semi.mes.command`, `semi.equipment.command`, `semi.sim.control` (the command
endpoints the Semiconductor plan's Phase 10 security baseline separates from read-only use),
`missions.command`, `launch.go_no_go`, `parts.release`, `genealogy.read`, `intercompany.post`,
`consolidation.run`, `compute.allocate`.

Separation of duties carries over from ORBITAL: administrators manage accounts but cannot approve
requests or see financial data; nobody approves their own request.

### 8.3 Data classification

Every record and event carries a classification (`Internal`, `Restricted`, `ExportControlled`).
Space-grade part data, launch vehicle design data and advanced-process data are `ExportControlled`
by default; access needs an explicit attribute.

### 8.4 Human-in-the-loop rule (UADR-011)

| Actor kind | May recommend | May execute operational automation within approved limits | May approve, release, waive or decide go/no-go |
|------------|---------------|-----------------------------------------------------------|----------------------------------------------|
| Human | Yes | Yes | Yes, within delegated authority |
| Service (e.g. MES dispatcher, AMHS assigner) | Yes | **Yes** (dispatching, transport, alarms) | **No** |
| AI (`unte-ai`) | Yes, with explanation and model card | No | **No** |
| Simulated persona (in simulation runs only) | Yes | Yes | Only inside a simulation run, recorded as simulated |

The approval engine already rejects non-human deciders (EV in `orbital-approvals`). The type system
enforces the rest: `Recommendation` values can be attached to an approval step, but no function
accepts an `Ai` actor as a decider.

## 9. Finance and resources in software

`unte-ledger` implements the design in
[`../09_Finance_And_Resources/UNIFIED_FINANCE_AND_RESOURCE_SYSTEM.md`](../09_Finance_And_Resources/UNIFIED_FINANCE_AND_RESOURCE_SYSTEM.md):
one ledger per entity (Group, A, B, C), intercompany links that must balance pairwise, consolidation
runs that write eliminations into a separate consolidation entity so **divisional ledgers are never
altered**, and FX translation with recorded rates (no implicit currency arithmetic, the ORBITAL
`Money` rule). ORBITAL's budget categories and revenue sources remain the budgeting dimensions.

## 10. Cross-division safety holds and genealogy (UADR-013)

This is the clearest case of a cross-division relationship that must live in code:

1. The group CQSO (or a division quality head acting under the CQSO's authority) places a hold on a
   **semiconductor part lot**, for example after a reliability failure.
2. `unte-genealogy` resolves every serial, board, subsystem, spacecraft, launch vehicle and server
   built with parts from that lot (where-used query over `GenealogyEdge`).
3. The approval engine treats every affected project as held: flight readiness reviews, launch
   approvals and deliveries cannot be approved, exactly as ORBITAL's hold rule already works for a
   held project (EV for projects; the material-lot subject is P).
4. `grp.safety_hold.placed.v1` notifies all divisions; dashboards show the impact list.
5. Only the CQSO can release, with a written rationale (ORBITAL rule, EV).

## 11. Simulation engine (UADR-010)

### 11.1 Federates

| Federate | Model | Time advance | Status |
|----------|-------|--------------|--------|
| F-FAB | VF-1 fab DES (Python `fabsim` now, `semi-des` later) | Event-driven, seconds | EV (Python) |
| F-MIS | Missions and orbits (`orbital-mechanics` propagation) | Fixed step, seconds | EV (mechanics) / B (missions) |
| F-GND | Ground-station passes and link schedules | Event-driven | P |
| F-LOG | Supply chain and transport (terrestrial and orbital) | Event-driven, hours | P |
| F-DC | Data-centre capacity, power and cooling | Fixed step, minutes | P |
| F-ENT | Enterprise: finance, workforce, programmes | Daily | P |
| F-3D | Visual client (consumer only, never owns state) | Follows the federation clock | P |

### 11.2 Time management

Conservative synchronisation in the style of IEEE 1516 (HLA): each federate declares a lookahead; the
time manager grants an advance to `min` over the other federates of (their time + lookahead).
Cross-federate interactions are timestamped events on the backbone running in simulation mode. A
federate never receives an event in its past.

### 11.3 Determinism and replay

Named random streams per federate, seeded from `(scenario seed, stream name)`; the Semiconductor
plan's CRC32-seeded streams and ORBITAL's SplitMix64 generator are both kept inside their own
federates. A run is reproducible from its scenario, seeds and the ordered event log.

### 11.4 Performance targets (to be measured; P)

* Fab federate: the Python model costs about 1 s of CPU per simulated day at 3,000 wafer starts per
  day (doc 01). In the baseline, `fabsim run --days 10` with the default 8-day warm-up finished in
  21 s of wall time including start-up (828,887 events). Target for the Rust port: at most 0.2 s of
  CPU per simulated day.
* Federation of all federates at reference scale: at least 600× real time on one workstation.

## 12. Division C migration: Python to Rust without losing anything (UADR-005)

The original's code, tests and documents stay unchanged in folder 03. The port follows a strangler
pattern behind the existing contract (doc 08, telemetry schema v1).

| Stage | Work | Exit gate |
|-------|------|-----------|
| S0 | `semi-fabsim-bridge`: a Rust client of the existing REST and WebSocket API; republishes fab events on the backbone; fab KPIs appear on group dashboards | Bridge contract tests pass against the running Python service |
| S1 | `semi-physics` and `semi-masterdata`: port the pure physics functions (Deal-Grove, Rayleigh and DOF, implant charge counting, Preston, pump-down, furnace and RTP cycles, ISO 14644-1, orifice pressurisation, fan law, cooling-tower balance, yield, dies per wafer, solar position) and the provenance-tuple loader | The Python physics tests ported one to one; a differential harness agrees with Python to a relative error of 1e-12 on a parameter grid; all 752 parameters load with identical provenance counts |
| S2 | `semi-des`: event kernel with (time, sequence) ordering and lazy cancellation (ADR-003 semantics) | Determinism test: identical event traces for a seed |
| S3 | `semi-process`, `semi-mes`, `semi-amhs`, `semi-quality`, `semi-facility`, `semi-kpi` | Statistical parity with Python at the reference scenario over 30 seeds: WIP, cycle time, X-factor, die yield, power and water within the Python run's 95 % band; Little's law within 5 % |
| S4 | `semi-service`: the contract v1 REST and WebSocket server in Rust | The **unchanged** Three.js client works against it; the doc 08 contract tests pass |
| S5 | Switch authority to Rust; Python remains as the reference oracle in CI | One quarter of parallel running without a parity failure |

Bit-identical results between Python and Rust are not a goal (the random generators differ);
statistical parity is.

## 13. APIs and external standards

* REST: Axum with OpenAPI generated from types (`utoipa`), versioned paths `/api/v1/<division>/…`.
  The Semiconductor endpoints keep their exact paths behind the gateway prefix `/api/v1/semi/`.
* WebSocket: the Semiconductor telemetry contract v1 unchanged; a unified channel
  `/ws/v1/telemetry?topics=semi.fab1,isro.mission.<id>,orbital.dc1` adds per-topic subscription
  (the "interest management" the Semiconductor plan schedules for its Phase 9).
* Internal high-rate calls: gRPC (`tonic`) only where measurement shows REST is the bottleneck.
* Adaptors (all P): SECS/GEM and GEM300, OPC UA (fab equipment, from Semiconductor ADR-010);
  CCSDS space packets for mission telemetry and telecommand; OPC UA for launch-complex and facility
  control systems; ERP and PLM import/export; SysML v2 API for model-based systems engineering.

## 14. Security engineering

* Keep ORBITAL's primitives (EV) and its hash-chained, append-only audit log (ED: migration 0001
  defines `audit_log_chain` and `audit_log_first_broken_link`; not yet exercised by a test).
* Workspace lints: `unsafe_code = "forbid"` everywhere; `cargo deny` (licences, advisories, bans) and
  `cargo audit` in CI; SBOM per release.
* Service-to-service mTLS; secrets outside the repository (SOPS or a vault).
* Network zoning: operational-technology networks (fab equipment, launch-complex control, facility
  control) separated from IT networks by conduits, following the zone and conduit model of
  IEC 62443; one-way data diodes where a zone only needs to publish telemetry.
* Threat model per trust boundary (STRIDE) before each interface goes live (WP-7.6).

## 15. Observability

`tracing` (already used by ORBITAL) exported through OpenTelemetry; metrics in Prometheus format;
one service-level objective per cross-division interface (for example: genealogy where-used query
p95 under 500 ms for 10⁶ edges; event end-to-end latency p95 under 2 s); alarms feed the same alarm
model as the fab (severities info, warning, major, critical).

## 16. Build, test and release

| Gate | Tooling |
|------|---------|
| Format, lint | `cargo fmt --check`, `cargo clippy --all-targets -D warnings` |
| Unit and property tests | `cargo test`, `proptest` (already a workspace dependency) |
| Contract tests | Event schemas (generated with `schemars`) checked for backward compatibility; the Semiconductor telemetry contract tests |
| Differential tests | Rust ports against the Python reference (Division C, §12) |
| Database | Migrations applied to an empty PostgreSQL 16 in CI; ORBITAL's audit-chain functions tested |
| Python (transitional) | `python -m pytest`, `python -m fabsim validate` |
| Web (transitional) | `npm run build` of the existing Three.js client |
| Platforms | Windows 11 and Linux CI runners (both originals target Windows 11 locally) |
| Supply chain | `cargo deny`, `cargo audit`, SBOM |

## 17. Deployment topologies

| Topology | Contents | Use |
|----------|----------|-----|
| T1 Workstation | `unte-server`, PostgreSQL, NATS, Python `fabsim`, `unte-twin` native; one Windows 11 machine | Development, demonstration |
| T2 On-premises cluster | Kubernetes; PostgreSQL with TimescaleDB; NATS cluster; object store; HPC partition (Slurm); optional GPU nodes for streamed 3D | Operations |
| T3 Hybrid | T2 plus burst HPC and streamed 3D in a cloud region | Peak simulation campaigns |

## 18. Expandability rules

1. A new business division is a new code prefix, schema, seed and set of crates; the kernel does not
   change because the organisation model is data-driven (§6.2).
2. A new facility, equipment type or product is master data with provenance, not code.
3. A new cross-division interface is a register entry, event types and tests; nothing else changes.
4. Every crate depends only downwards (§3), so any context can later run as its own service.

## 19. Reference contract crate (P)

[`reference/unte-contracts/`](reference/unte-contracts/) contains a first, compiling version of the
`unte-contracts` crate: division codes, qualified codes, the interface catalogue of the dependency
register as Rust data, and the event envelope. A test parses the register table in
`10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md` and fails if the document and the code
disagree. It contains **no** runtime integration: nothing in it connects to a division.
