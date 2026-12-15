# Assumptions, Architecture Decisions and Open Questions

**Document ID:** UNTE-TD-002 · **Version:** 1.0 · **Date:** 2026-12-15

Every decision below is **PROPOSED** until the project owner accepts it. Decisions in the original
plans (ORBITAL's code conventions; the Semiconductor plan's ADR-001 to ADR-010) stay in force inside
their divisions unless a decision here explicitly supersedes one, and then the superseded record is
named.

---

## 1. Assumptions (UA)

| ID | Assumption | Why it is needed | Effect if wrong |
|----|------------|------------------|-----------------|
| UA-01 | The pushed snapshots (`25d1fd3`, `c62dc11`) represent each plan's scope; later pushes add detail, not new scope | Both source sessions were still running | Re-run the audit after WP-1.4 |
| UA-02 | Until the ISRO plan arrives, Division A's scope is the directive's 14-item list | GAP-01 | Division A sections rewritten from the original |
| UA-03 | The ecosystem is fictional and set in a national context modelled on India (Division A's working name; the ORBITAL seed's April fiscal year; INR among ORBITAL's currencies). Sites, people, budgets and products are FICTIONAL | A national-scale model needs a context; the ORBITAL brief forbids representing a real agency | Change the context parameters (currency, calendar, names); no structural change |
| UA-04 | One group fiscal year, April to March (ORBITAL's seed convention), for every division | Consolidation needs aligned periods | Period mapping table in `unte-ledger` |
| UA-05 | Each business division is a separate reporting entity under one group; intercompany trade is priced at arm's length | Divisional visibility (directive §6) | Ledger still works with segments inside one entity |
| UA-06 | All sites lie in one fictional "national technology corridor" linked by road, rail, air and sea; distances FICTIONAL | One 3D world and logistics model | Different geography is data |
| UA-07 | VF-1 stays a leading-edge logic fab (`VF1-CMOS15` with EUV). Space-grade parts need a **separate mature-node, radiation-hardened flow** (new); the EUV route is not used for them | Radiation-hardened space parts are normally made on mature, qualified processes; GAP-10 | Space-grade line sizing changes |
| UA-08 | Heavy-ion single-event testing uses an external accelerator under agreement; total-ionising-dose testing with an on-site gamma source is proposed | No accelerator exists in any plan | Test lead times change |
| UA-09 | Division B's data centres serve the HPC needs of all divisions; no division builds its own HPC | Directive: no unnecessary duplication | Capacity plan changes |
| UA-10 | Operational automation (MES dispatching, AMHS assignment, alarms) keeps acting without per-action human approval; only approval-class decisions need a human | Matches both originals | — |
| UA-11 | The Python fab simulation stays available as the reference until the Rust port passes its parity gates | UADR-005 | — |
| UA-12 | One PostgreSQL cluster with a schema per division suffices up to Phase 6 | Simplicity | Partition or split later; crates unchanged |
| UA-13 | A Windows 11 workstation stays a supported deployment for development and demonstration | Both originals require it | — |
| UA-14 | Cost figures from the Semiconductor plan are FICTIONAL or ESTIMATED and are used only to exercise the finance model | Their own provenance tags | — |
| UA-15 | Export-control classification is modelled generically; no specific national regime is asserted | Avoid unsupported legal claims | Map to a real regime later (legal review) |

## 2. Unified architecture decisions (UADR)

| ID | Decision | Rationale | Supersedes / relates to |
|----|----------|-----------|------------------------|
| UADR-001 | **Rust is the primary language; the ORBITAL workspace is the platform foundation**, extended and never rewritten | Directive §4; ORBITAL's 175 passing tests encode required rules | — |
| UADR-002 | **Modular monolith** in one Cargo workspace; contexts become services only when measured load requires | One team, two codebases to integrate, Windows-local deployment | — |
| UADR-003 | **PostgreSQL 16** as system of record; schemas `grp`, `isro`, `orbital`, `fab`; TimescaleDB for telemetry; S3-compatible object store; Parquet lake | Both originals already chose PostgreSQL; the fab already uses schema `fab` | Semi ADR-005 kept |
| UADR-004 | **Event backbone: transactional outbox + NATS JetStream**, envelope and naming as in the Rust architecture §7 | Reliable cross-division events without distributed transactions | Semi doc 01 §6 (NATS named as scale path) |
| UADR-005 | **Division C moves to Rust by a strangler pattern** behind its existing contract; Python is the oracle; statistical parity gates | Keep every verified behaviour; Rust mandate | Supersedes Semi ADR-002 at group level only after stage S5 |
| UADR-006 | **One unified 3D client in Rust (Bevy)**, native and WebAssembly/WebGPU. The Three.js client is kept. The UE5 client of Semi ADR-004 remains an optional high-fidelity client on the same contract | ORBITAL brief requires Bevy; directive requires Rust; the fab contract is engine-agnostic | Narrows Semi ADR-004 (UE5 optional, not required); Q-11 |
| UADR-007 | **Provenance classes, the fiction lock and model cards apply ecosystem-wide** | Both originals' honesty rules are complementary | Semi ADR-007 extended |
| UADR-008 | **Identity:** ORBITAL local authentication stays; OIDC federation for the group; scoped RBAC plus ABAC | One identity per person; division and facility scoping | Semi doc 01 §10 security baseline adopted |
| UADR-009 | **Money:** integer minor units; explicit FX translation with recorded rates; consolidation never alters divisional ledgers | ORBITAL `Money` rule; directive §6 | — |
| UADR-010 | **Simulation federation** with conservative (HLA-style) time management; one owner per state | Mixed time scales: fab seconds, orbits seconds, enterprise days | Semi ADR-001 extended to the group |
| UADR-011 | **Human-in-the-loop:** services and AI recommend or execute within approved limits; only humans approve, release, waive or decide go/no-go | ORBITAL approvals rule 2; ORBITAL brief §16 | — |
| UADR-012 | **Qualified codes** (`GRP-`, `ISRO-`, `ORB-`, `SEMI-`) with original codes verbatim after the prefix; deterministic UUIDv5 for bridged string codes | Department letters A–L collide with business divisions A–C | Semi ADR-010 vocabulary kept |
| UADR-013 | **Safety holds propagate across divisions through material genealogy** | A defective chip lot must stop affected flights automatically | ORBITAL safety-hold rule extended |
| UADR-014 | **Cross-division interfaces bind to capabilities**, and the allocation of capabilities to organisation units is data | Keeps interfaces valid whatever Q-01 decides | — |
| UADR-015 | **Infrastructure-as-a-service between B and A:** Division B owns and operates infrastructure (spaceport and launch complex, ground network, data centres, test facilities); Division A runs missions and launch campaigns on it under service agreements | Directive §2 role statements; avoids two launch complexes or two ground networks | Q-03 |
| UADR-016 | **Group board on ORBITAL's board model** (same code, group scope). ORBITAL's own board stays as Division B's board; the group nominates ORBITAL's Institutional Representative seat | Reuses tested governance; preserves ORBITAL's identity | GAP-19 |
| UADR-017 | **Add one hierarchy level ("Division Executive")** between the group executive level and department directors, so a division's full executive team nests under its President while ORBITAL's reporting invariant holds | ORBITAL's invariant requires strictly more senior managers | Q-06 |
| UADR-018 | **Control functions** (finance, quality and safety, legal, security, internal audit) report solid-line to the group head; operating functions report solid-line to the Division President, dotted to the group head | Independence of control; ORBITAL's CQSO independence rule | — |

## 3. Open questions for the owner (Q)

| ID | Question | Default used until answered | Blocks |
|----|----------|------------------------------|--------|
| **Q-01** | Is there a **separate ISRO plan** (R1), or is the ISRO-inspired space-agency organisation inside ORBITAL what you meant by the ISRO plan (R2)? | R1 assumed: ORBITAL stays whole in Division B; Division A blocked | All Division A design (DEP-001, DEP-002) |
| Q-02 | The directive gives ORBITAL scope the ORBITAL brief does not contain (spaceports as a business, orbital transport services, satellite networks, stations, lunar and planetary infrastructure, HPC, space economy). Is there another ORBITAL document with this scope, or should it be designed new? | Designed new as P | Division B infrastructure detail |
| Q-03 | Accept the infrastructure-as-a-service split (UADR-015)? | Accepted provisionally | Interface ownership IF-BA-*, IF-AB-* |
| Q-04 | Group reporting currency: INR (proposed, UA-03) or USD? In which currency are ORBITAL's authority limits (250,000,000 for the CEO, and so on)? | INR reporting; ORBITAL limits treated as unit-less until confirmed | Ledger and approval matrices (DEP-005) |
| Q-05 | Keep the working name "ISRO" for Division A when anything is shown outside the project, or use a neutral name? | Working name kept internally with the non-affiliation notice | Public presentation only |
| Q-06 | Approve the extra hierarchy level (UADR-017)? | Assumed approved in the design | Multi-division organisation migration |
| Q-07 | Group delegation-of-authority limits | ORBITAL limits kept for Division B; group limits left blank | Group-scope approvals |
| Q-08 | Identity provider (Keycloak proposed) | Keycloak | WP-2.6 |
| Q-09 | Approve a new mature-node, radiation-hardened space-grade flow, and where it runs (R&D pilot line or the Fab 2 pad) | Pilot line for qualification lots, Fab 2 pad for volume | IF-CA-01 to -05 |
| Q-10 | Approve advanced packaging and a data-centre accelerator product as new Division C scope | Proposed | IF-CB-01 |
| Q-11 | Keep the UE5 client (Semiconductor Phase 9) in scope given the Rust mandate? | Optional | 3D roadmap |
| Q-12 | Keep the Python fab model permanently as the CI oracle after migration? | Yes | Test strategy |
| Q-13 | Install this folder on your Desktop with the supplied PowerShell script, or enable Remote Control access so a future session can write there directly? | Script supplied | Desktop delivery |
