# UNIFIED_SYSTEM_ARCHITECTURE

**Document ID:** UNTE-AR-002 · **Version:** 1.0 · **Date:** 2026-12-15 · **Owner:** Chief Systems Architect
Tags: **EV** existing verified · **ED** existing documented · **ES** stub · **P** proposed · **B** blocked ([conventions](../11_Technical_Documentation/CONVENTIONS_AND_NAMING.md))

> **Reading guide.** This is the system-of-systems view: what the ecosystem is made of, who owns
> what, and how the parts connect. Software detail is in
> [RUST_SOFTWARE_ARCHITECTURE.md](../07_Software_Architecture_Rust/RUST_SOFTWARE_ARCHITECTURE.md);
> the people view in [EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md](../05_Executive_And_Organization/EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md);
> the plan and phases in [MASTER_PROJECT_PLAN.md](MASTER_PROJECT_PLAN.md).
> **Nothing that connects two divisions exists yet; all of it is P.**

---

## 1. The ecosystem in one paragraph

The Unified National Technology Ecosystem (UNTE) is one fictional group with three business
divisions and a shared-services layer. **Division A, ISRO**, designs, launches and operates space
missions. **Division B, ORBITAL**, owns and runs the space and ground infrastructure (launch complex,
ground network, data centres and HPC, test facilities, logistics) and the central software platform
every division uses. **Division C, the Semiconductor Manufacturing Complex** (the VF-1 campus), makes
the electronics the other two depend on. Material flows from C to A and B; services flow from B to A
and C; missions, launches and mission data flow from A to B; requirements, demand and in-orbit
feedback flow back to C. One identity, one ledger structure, one event backbone, one approval
engine, one safety authority and one 3D world tie them together.

## 2. Architecture principles

| # | Principle | Origin | Consequence |
|---|-----------|--------|-------------|
| U1 | **One organisation, one platform.** Every division runs on the same Rust platform | Directive §4; ORBITAL brief §1 ("every major component must connect to the central organisational system") | No division-specific identity, approval or finance systems |
| U2 | **Divisions keep their identity and their operational independence** | Directive §9 rules 1, 9 | Each division owns its domain data, its models and its local operations; degraded modes in §9 |
| U3 | **One owner per piece of state** | Semi ADR-001 | Other parties hold identifiers and read models; no shared mutable tables |
| U4 | **Interfaces bind to capabilities, not departments** | UADR-014 | Organisational change does not break interfaces; Q-01 can go either way |
| U5 | **Honesty by construction** | Semi provenance policy; ORBITAL fiction lock and model cards | Every number has a provenance class; every model has a card; status tags in every document |
| U6 | **Humans decide; machines recommend or execute within limits** | ORBITAL approvals; ORBITAL brief §16 | UADR-011 |
| U7 | **Safety is independent and propagates** | ORBITAL CQSO rule | Holds cross division boundaries through genealogy (UADR-013) |
| U8 | **Deterministic, reproducible simulation** | Semi P4; ORBITAL seed RNG | Federation with seeded streams and replay (UADR-010) |
| U9 | **Extend, never rewrite, what works** | Directive §9 rules 3–4 | ORBITAL extended; fab ported behind its contract with Python as oracle |
| U10 | **Shared infrastructure where it is technically sound, separate where safety or physics require** | Directive §9 rule 8 | E.g. one HPC estate and one ground network; but fab cleanrooms and spacecraft integration halls stay separate facilities |

## 3. Context

```mermaid
flowchart TB
  subgraph EXT["External parties (FICTIONAL)"]
    GOV[Government sponsor and regulators]
    CUST[Launch, satellite-service and chip customers]
    SUP[Suppliers: tools, wafers, chemicals, gases, components]
    PART[International partners and research institutions]
    RANGE[Airspace, maritime and spectrum authorities]
  end
  subgraph UNTE["UNTE Group"]
    G[Group shared services]
    A[Division A: ISRO<br/>missions, launch, spacecraft, science]
    B[Division B: ORBITAL<br/>infrastructure + central platform]
    C[Division C: Semiconductor<br/>VF-1 campus]
  end
  GOV --> G
  CUST <--> A & B & C
  SUP --> G
  PART <--> A & B
  RANGE <--> A
  G --- A & B & C
  C -- electronics --> A & B
  B -- infrastructure, compute, ground network --> A
  B -- compute, logistics, data platform --> C
  A -- launch, operations, data --> B
  A -- requirements, demand, anomalies --> C
```

## 4. Division boundaries

### 4.1 What each division owns

| | Division A, ISRO | Division B, ORBITAL | Division C, Semiconductor |
|-|------------------|---------------------|---------------------------|
| **Mission** | Space missions end to end: launch vehicles, spacecraft, science, exploration, mission operations | Space and ground infrastructure and the central platform | Semiconductor design, fabrication, test, packaging and space-grade qualification |
| **Owns (system of record)** | Missions, launch campaigns, spacecraft configurations, science data | Infrastructure assets, ground passes, compute allocations, logistics, the platform kernel | Fab state (tools, lots, route, SPC), part lots and qualification evidence, chip designs |
| **Main facilities** | B (from the ISRO plan); interim use of ORBITAL facilities through IF-BA-* | `ORB-FAC-01` … `-20` (EV catalogue) + new infrastructure (P) | VF-1: 25 buildings and yards (EV data) + new space-grade and research facilities (P) |
| **Original plan** | Not found (B) | ORBITAL, folder 02 | VF-1, folder 03 |
| **Status** | B | EV kernel, ED/P rest | EV in Python, P in Rust |

Interim rule (until Q-01): capabilities in Division A's scope that the ORBITAL plan already specifies
stay realised by ORBITAL units, and Division A consumes them through the capability interfaces.
Detail in [ORBITAL_AND_ISRO_INTEGRATION.md](../06_Engineering_And_Manufacturing/ORBITAL_AND_ISRO_INTEGRATION.md) §3.

### 4.2 Shared or independent: the rule

| Shared at group level (one instance) | Kept per division |
|--------------------------------------|-------------------|
| Identity and access, organisation tree, governance and approvals, ledger structure and consolidation, supplier master, KPI catalogue, event backbone, data lake, simulation federation, security operations, HPC estate, ground network, logistics network, 3D world | Domain models and their data, operational control systems (fab MES and AMHS, launch countdown, satellite control), cleanrooms and integration halls, division ledgers and budgets, division boards or executive committees, safety-critical local control |

## 5. Shared services

| ID | Shared service | Implements | Provided by | Software | Status |
|----|----------------|-----------|-------------|----------|--------|
| SS-01 | Identity and access | IF-G-01 | Group CISO, operated by B | `orbital-security` (EV), `unte-identity` | EV + P |
| SS-02 | Organisation and workforce | IF-G-03 | Group CHRO | `orbital-organisation` (EV), `unte-org`, `unte-workforce` | EV + P |
| SS-03 | Governance and approvals | IF-G-05 | Group CEO office, board secretariat | `orbital-governance`, `orbital-approvals`, `orbital-executive` (EV) | EV + P (scoping) |
| SS-04 | Finance and consolidation | IF-G-02 | Group CFO | `orbital-finance` (EV), `unte-ledger` | EV + P |
| SS-05 | Procurement, inventory and genealogy | IF-G-04, IF-G-06 (trace) | Group CPSCO | `unte-procurement`, `unte-inventory`, `unte-genealogy` | P |
| SS-06 | Engineering and configuration management | IF-CA-05, IF-AC-01 | Group Chief Engineering Officer | `orbital-programmes` (EV), `unte-engineering` | EV + P |
| SS-07 | Quality and safety | IF-G-06 | Group CQSO (independent) | `orbital-approvals::safety` (EV), `unte-genealogy` | EV + P |
| SS-08 | Event backbone | IF-G-08 | Group CIO, operated by B | `unte-events`, NATS JetStream | P |
| SS-09 | Data platform and analytics | IF-G-08, IF-BC-03 | Group CDAIO, operated by B | `unte-analytics`, PostgreSQL, TimescaleDB, lake | P |
| SS-10 | AI-assisted operations | — (consumes all) | Group CDAIO | `unte-ai` | P |
| SS-11 | Simulation federation | IF-G-09 | Group CTO | `orbital-simulation` (EV), `unte-federation` | EV + P |
| SS-12 | Monitoring and security operations | IF-G-10 | Group CISO | `unte-monitoring` | P |
| SS-13 | 3D environment services | IF-G-12 | Group CTO | `unte-twin` | P |
| SS-14 | Facilities, utilities and energy | IF-G-11 | Group CIFO | `orbital-infrastructure` | P |
| SS-15 | HPC and data centres | IF-BA-02, IF-BC-01 | Division B | `orbital-compute` | P |

## 6. Information architecture

### 6.1 Data domains and owners

| Domain | Owner (system of record) | Main consumers | Store |
|--------|--------------------------|----------------|-------|
| Identity, roles, grants | SS-01 | All | `grp` |
| Organisation, positions, employees | SS-02 | All | `grp` |
| Governance, approvals, decisions | SS-03 | All | `grp` |
| Ledgers, budgets, intercompany | SS-04 (each division owns its ledger) | Group CFO, boards | `grp` (per-entity ledgers) |
| Suppliers, items, lots, serials, genealogy | SS-05 | A, B, C, CQSO | `grp` |
| Requirements, ICDs, configuration, NCRs | SS-06 | A, B, C | `grp` |
| Fab operations (tools, lots, route, SPC, facility) | Division C | Group dashboards, genealogy | `fab` + TimescaleDB |
| Missions, launches, spacecraft, science | Division A | B, C, dashboards | `isro` (B) |
| Infrastructure assets, passes, compute, logistics | Division B | A, C | `orbital` |
| Events | SS-08 | All | NATS JetStream + lake |
| Simulation scenarios and runs | SS-11 | All | `grp` + object store |

### 6.2 Master data

| Master data | Source today | Unified home |
|-------------|--------------|--------------|
| Executive offices, departments, divisions, facilities of ORBITAL | Rust catalogues in `orbital-organisation` (EV) | Seed of the Division B subtree |
| VF-1 buildings, zones, equipment types, route, utilities, references | Provenance-tagged JSON in `fab-simulator/data` (EV) | Seed of the Division C subtree and the `fab` schema; JSON stays the source of truth for the fab (Semi ADR-005) |
| Group units, group offices | New (P) | Seed of the group subtree |
| Division A units | ISRO plan (B) | Seed of the Division A subtree |
| Items (part master) | New (P) | `unte-inventory` |

### 6.3 Data flow

```mermaid
flowchart LR
  subgraph C["Division C"]
    FAB[Fab MES and twin<br/>fabsim / semi-*]
    QL[Reliability and radiation lab]
  end
  subgraph G["Group platform"]
    EV[(Event backbone)]
    GEN[(Genealogy and inventory)]
    LED[(Ledgers)]
    LAKE[(Data lake)]
    APR[Approvals and safety holds]
    KPI[KPI engine and dashboards]
  end
  subgraph B["Division B"]
    INF[Infrastructure assets]
    NET[Ground network]
    HPC[Data centres and HPC]
  end
  subgraph A["Division A"]
    MIS[Missions and launch campaigns]
    OPS[Mission operations]
  end
  FAB -- lot fab-out, part-lot release --> EV
  QL -- qualification evidence --> EV
  EV --> GEN & LED & KPI & LAKE
  MIS -- manifest, demand forecast --> EV
  OPS -- anomalies, data products --> EV
  NET -- pass schedules --> EV
  HPC -- allocations --> EV
  INF -- asset states --> EV
  GEN -- hold impact --> APR
  APR -- holds, decisions --> EV
  EV --> MIS & OPS & FAB
  FAB -. telemetry .-> LAKE
  OPS -. telemetry .-> LAKE
```

Rendered: [`diagrams/04_data_flow.svg`](diagrams/04_data_flow.svg).

## 7. Integration architecture

| Pattern | Used for | Technology | Examples |
|---------|----------|-----------|----------|
| Business events | State changes other divisions must know | Outbox + NATS JetStream (UADR-004) | Part-lot release, safety hold, launch manifest change |
| Request/response | Queries and commands across contexts | REST (Axum, OpenAPI); gRPC where measured necessary | Genealogy where-used query; compute allocation request |
| Telemetry streams | High-rate state | WebSocket (fab contract v1, kept), NATS `tlm.*`, TimescaleDB | Fab frames at 4 Hz; spacecraft housekeeping |
| Batch | Analytics, archives, consolidation | Parquet lake, DataFusion | Month-end consolidation; yield analytics |
| Co-simulation | Cross-division scenarios | `unte-federation` | Launch campaign with fab-supplied avionics and ground passes |
| Industrial protocols | Equipment and plant | SECS/GEM, GEM300, OPC UA (P, Semi ADR-010); CCSDS for space links (P) | Real-equipment adaptors in the future |

Contracts are versioned (`.v1`); additive changes keep the version; breaking changes add a new
version and run both until consumers move.

## 8. Physical architecture

### 8.1 Sites (FICTIONAL geography, UA-06)

| Site | Contents | Source |
|------|----------|--------|
| Group headquarters | Group board, group executives, shared-service centres | P |
| ORBITAL Central Campus | `ORB-FAC-01` Main Headquarters, `-02` Executive Administration, `-17` Employee Campus | EV catalogue |
| ORBITAL Research Park | `ORB-FAC-06`, `-07`, `-08`, `-09`, `-10`, `-14` | EV catalogue |
| ORBITAL Industrial Zone | `ORB-FAC-03` Rocket Manufacturing, `-04` Satellite Manufacturing, `-05` Spacecraft Integration, `-18` Logistics | EV catalogue |
| ORBITAL Operations Zone | `ORB-FAC-11` Mission Control, `-12` Satellite Control, `-15` Data Centre, `-19` Training and Simulation | EV catalogue |
| Remote Antenna Site | `ORB-FAC-13` Deep-Space Communication Centre | EV catalogue |
| Test Range | `ORB-FAC-16` Testing Facilities | EV catalogue |
| Coastal Launch Complex | `ORB-FAC-20` Launch Infrastructure | EV catalogue |
| VF-1 Semiconductor Campus | 150 ha, 25 buildings and yards | EV data |
| New group facilities | HPC campus expansion, space-grade product and radiation-test facility, lithography research laboratory, advanced-packaging line | P |
| Division A sites | From the ISRO plan | B |

### 8.2 Networks

* **IT network** (enterprise, platform services) and **OT networks** (fab equipment, launch-complex
  control, facility control) are separate zones joined only through defined conduits (IEC 62443
  zone and conduit model); publish-only links use data diodes.
* Inter-site wide-area network with two diverse paths per site; the group data centres in the
  Operations Zone host the platform; VF-1 keeps a local edge cluster so fab operations survive a WAN
  loss (§9).
* Space links (CCSDS) terminate at the ground network (Division B) and reach mission operations
  (Division A) through the platform.

## 9. Operational independence and degraded modes

| Failure | Division A | Division B | Division C |
|---------|-----------|-----------|-----------|
| Group platform unavailable | Launch countdown and spacecraft control run on local control systems; approvals already granted stay valid; no new approvals | Infrastructure control systems run locally | Fab MES, AMHS and the local twin keep running on the VF-1 edge cluster; events buffer in the local outbox and replay when the platform returns |
| Event backbone unavailable | As above; outboxes buffer | As above | As above |
| WAN loss between sites | Site-local operation | Site-local operation | Site-local operation |
| Identity provider unavailable | Local break-glass accounts (ORBITAL local authentication) with audit | same | same |

Safety rule: a safety hold placed before an outage stays in force during it; releasing a hold always
needs the platform (and the CQSO).

## 10. Non-functional requirements

| Area | Requirement | Source | Status |
|------|-------------|--------|--------|
| Correctness | Every displayed number comes from stored data or a model with a card; no hard-coded dashboard values | ORBITAL brief §14, §22 | P |
| Honesty | 100 % of numeric master data carries a provenance class | Semi NFR (752/752 today) | EV for C, P elsewhere |
| Determinism | Same scenario and seed give the same results | Semi P4 | EV for C (Python), P for federation |
| Telemetry latency | Under 500 ms to clients | Semi NFR | EV for C (250 ms frames) |
| Event latency | p95 under 2 s end to end across divisions | New | P |
| Genealogy | Where-used query p95 under 500 ms for 10⁶ edges | New | P |
| Availability | Platform 99.5 % (single site) rising to 99.9 % (two sites); local operations independent (§9) | New | P |
| Security | MFA for every human; audit chain verifiable end to end; OT/IT segregation | ORBITAL (EV primitives), IEC 62443 | EV + P |
| Portability | Windows 11 and Linux | Both originals | EV for both originals |
| Scale (simulation) | Federation at ≥ 600× real time on one workstation at reference scale | New | P |

## 11. Expandability

* **New division:** new code prefix, schema, seed and crates; register new capabilities and
  interfaces; nothing in the kernel changes (Rust architecture §18).
* **New facility, equipment type or product:** master data with provenance.
* **New interface:** register entry, event types, contract tests.
* **Fab 2 (VF-1 expansion pad):** a second `fab` model instance federated with Fab 1, as the
  Semiconductor plan already foresees (doc 01 §6, sharding).

## 12. Traceability to the directive

| Directive section | Where answered |
|-------------------|----------------|
| §1 Integration philosophy | §1, §4 here; audit §3 |
| §2 Interconnection | §3, §6.3, §7 here; [dependency register](../10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md) §2; documents in folder 06 |
| §3 Executive and management structure | [EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md](../05_Executive_And_Organization/EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md) |
| §4 Unified software architecture | [RUST_SOFTWARE_ARCHITECTURE.md](../07_Software_Architecture_Rust/RUST_SOFTWARE_ARCHITECTURE.md) |
| §5 Unified digital environment | [3D_ENVIRONMENT_SPECIFICATION.md](../08_3D_Simulation_Environment/3D_ENVIRONMENT_SPECIFICATION.md) |
| §6 Shared financial and resource system | [UNIFIED_FINANCE_AND_RESOURCE_SYSTEM.md](../09_Finance_And_Resources/UNIFIED_FINANCE_AND_RESOURCE_SYSTEM.md) |
| §7 Roadmap | [MASTER_IMPLEMENTATION_ROADMAP.md](../10_Integration_Roadmap/MASTER_IMPLEMENTATION_ROADMAP.md) |
| §8 Files and Desktop | [MASTER_PROJECT_INDEX.md](../MASTER_PROJECT_INDEX.md) |
| §9 Integration rules | [conventions](../11_Technical_Documentation/CONVENTIONS_AND_NAMING.md); decisions log |
