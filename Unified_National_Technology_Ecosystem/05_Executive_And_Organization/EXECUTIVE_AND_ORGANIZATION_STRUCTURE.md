# EXECUTIVE_AND_ORGANIZATION_STRUCTURE

**Document ID:** UNTE-ORG-001 · **Version:** 1.0 · **Date:** 2026-12-15 · **Owner:** Group CHRO with the Group CEO office
Tags: **EV** existing verified · **ED** existing documented · **ES** stub · **P** proposed · **B** blocked

| Part of the structure | Source | Status |
|-----------------------|--------|--------|
| ORBITAL board (8 seats, 3 committees), 18 executive offices, 12 departments, 80 divisions, 20 facilities, 11 hierarchy levels, delegation of authority, 45 KPIs | ORBITAL plan, folder 02 | **EV** (code, tested) |
| Group board, group executives, Division Presidents, the extra hierarchy level, Division C organisation, ORBITAL infrastructure directorates | This document | **P** |
| Division A internal departments, centres and people | ISRO plan (not found) | **B** |

All people are FICTIONAL; no names are assigned. Diagram:
[`../04_Unified_Master_Architecture/diagrams/01_organization_structure.svg`](../04_Unified_Master_Architecture/diagrams/01_organization_structure.svg).

---

## 1. Design rules

1. **ORBITAL's structure is preserved as it is.** Its offices, departments, divisions and facilities
   keep their codes (prefixed `ORB-`), mandates and reporting lines inside Division B.
2. **A thin group layer is added on top**, built from the same office *kinds* ORBITAL uses, plus the
   roles the directive requires that ORBITAL lacks (Chief Systems Architect, Chief Engineering
   Officer) and the three Division Presidents.
3. **Control functions are independent** (UADR-018): finance, quality and safety, legal, security
   and internal audit report solid-line to the group head of the function.
4. **The CQSO's independence is kept and widened**: the group CQSO can escalate to the group board's
   Audit and Risk Committee without passing through the CEO (ORBITAL rule, EV), and holds apply
   across divisions (UADR-013).
5. **Only humans decide** approvals (UADR-011).
6. **One reporting tree** under the group CEO with ORBITAL's invariant: every employee except the
   group CEO has exactly one manager who is strictly more senior.

## 2. Governance

| Body | Composition | Powers | Source | Status |
|------|-------------|--------|--------|--------|
| **Group Board of Directors** | 8 seats of ORBITAL's 7 seat types: Chair, 2 Independent Directors, Scientific Advisory, Industry Advisory, Institutional (the government sponsor, FICTIONAL), Audit and Risk Committee Chair, Technology and Innovation Committee Chair | ORBITAL's common powers (vote on resolutions; access performance, financial, programme, safety, risk and executive information; require any executive to report) applied group-wide | ORBITAL `orbital-governance` reused at group scope (UADR-016) | P (code EV) |
| Group committees | **ARC** Audit and Risk (receives CQSO escalations, reads the audit log), **TIC** Technology and Innovation, **NRC** Nominations and Remuneration | ORBITAL charters | ORBITAL | P (code EV) |
| **ORBITAL Board** (Division B) | ORBITAL's 8 seats as specified; the **Institutional Representative** seat is nominated by the group | Unchanged from the ORBITAL plan for Division B matters | ORBITAL | EV (code) |
| Division A board | As defined by the ISRO plan | — | — | B |
| Division C Executive Committee | President (chair) and division executives (§6.2); no separate board | Division operating decisions within delegated authority | This document | P |

Resolutions follow ORBITAL's rules (EV): majority quorum, conflict-of-interest recusal, no casting
vote; every decision has a record, a responsible person, a date, a status and supporting documents.

## 3. Hierarchy levels (UADR-017)

ORBITAL's 11 levels with one level inserted so that each division's executive team sits under its
President:

| Rank | Level | Who | ORBITAL level |
|-----:|-------|-----|---------------|
| 0 | Board of Directors | Group board; division boards (not employees) | Board |
| 1 | Group Chief Executive | Group Chairman and CEO | ChiefExecutive |
| 2 | Group Executive | Group executive committee members and the three Division Presidents | Executive |
| 3 | **Division Executive** (new) | Division executives, e.g. ORBITAL's 17 offices other than its CEO | — |
| 4 | Department Director | Heads of departments (ORBITAL `ORB-A` … `ORB-L`, Division C departments) | DepartmentDirector |
| 5 | Deputy Director | | DeputyDirector |
| 6 | Division Head (ORBITAL sense) | Heads of `ORB-A1` … `ORB-L6` and equivalent units | DivisionHead |
| 7 | General Manager | | GeneralManager |
| 8 | Senior Manager | Engineering managers, operations managers | SeniorManager |
| 9 | Manager | | Manager |
| 10 | Team Leader | Shift leaders, lab leads | TeamLeader |
| 11 | Staff | Engineers, scientists, researchers, technicians, manufacturing operators, administrative staff | Staff |

In the unified tree, ORBITAL's "Chairman and CEO" (`ORB-EXE-01`) is Division B's President (rank 2)
and reports to the group CEO for line management and to the ORBITAL board for ORBITAL governance.
Standalone ORBITAL keeps its original 11-level model unchanged.

## 4. Group executive leadership

All group executives report to the Group Chairman and CEO unless stated. Financial limits are set by
group board resolution (open question Q-07); ORBITAL's figures in §8 apply to Division B.

| Code | Office | Kind | Mandate | Key responsibilities | Decision authority | Leads / units | Performance indicators | Status |
|------|--------|------|---------|---------------------|--------------------|---------------|------------------------|--------|
| GRP-EXE-01 | **Group Chairman and Chief Executive Officer** | ORBITAL CEO kind | Leads the group; accountable to the group board | Group strategy, portfolio of the three divisions, capital allocation between divisions, group performance, board communication | Strategic, operational and financial decisions within board-delegated limits; recommends to the board above them | Group executive committee; three Division Presidents | `org.workforce_total`, `org.programmes_active`, `org.critical_risks`, `org.pending_decisions`, consolidated operating result (new `grp.operating_result`) | P |
| GRP-EXE-02 | **Group Chief Operating Officer** | ORBITAL COO kind | Runs group operations day to day | Cross-division operating plan, shared-service performance, intercompany service levels, resource allocation across divisions | Operational decisions across divisions | Shared-service centres | `ops.projects_delayed`, `ops.mean_slip_days`, interface service-level attainment (new `grp.if_sla_attainment`) | P |
| GRP-EXE-03 | **Group Chief Technology Officer** | ORBITAL CTO kind | Owns technology strategy and technical standards | Technology roadmaps (launch, spacecraft, semiconductor process, computing), technical standards, technology investment, federation and 3D platform | Technical direction across divisions; chairs the group technical review board | Group technology office; SS-11, SS-13 | `eng.reviews_due_90d`, `eng.reviews_overdue`, `eng.technical_risks`, `rnd.mean_trl` | P |
| GRP-EXE-04 | **Group Chief Financial Officer** | ORBITAL CFO kind | Owns group finance | Group budget, consolidation, intercompany pricing policy, treasury, capital planning, financial reporting by division and consolidated | Financial approvals within delegated limits; transfer-pricing policy | Group finance (SS-04); division CFOs solid-line | `fin.appropriation`, `fin.spent_fy`, `fin.revenue_fy`, `fin.forecast_year_end`, intercompany balance (new `grp.ic_unreconciled`) | P |
| GRP-EXE-05 | **Group Chief Information Officer** | ORBITAL CIO kind | Owns the platform and IT | Unified platform (operated by Division B Platform Engineering), event backbone, data platform, networks, enterprise applications | IT investment and architecture of enterprise systems | SS-08, SS-09 operations | `it.database_size_mb`, `it.active_sessions`, platform availability (new `it.platform_availability`) | P |
| GRP-EXE-06 | **Chief Systems Architect** | **New kind** | Owns the system-of-systems architecture | Interface register, interface control documents, integration authority across divisions, digital thread from requirement to part to mission | Approves interface changes and architecture decisions (UADR); veto on changes that break a registered interface | Architecture office; [dependency register](../10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md) | Interfaces in EV status (new `arch.interfaces_verified`), open interface defects | P |
| GRP-EXE-07 | **Group Chief Manufacturing Officer** | ORBITAL CMIO kind | Owns manufacturing across the group | Production capacity planning across rocket, satellite, spacecraft and semiconductor lines; manufacturing standards; shared work-order model | Manufacturing capacity commitments to programmes | Division manufacturing heads dotted-line | Factory capacity utilisation, on-time delivery, fab cycle time (`semi.cycle_time_days`) | P |
| GRP-EXE-08 | **Group Chief Research Officer** | ORBITAL CRDO kind | Owns the research portfolio | Group research programmes, laboratories across divisions, technology transfer between divisions, research partnerships | Research investment within limits; TRL gate decisions | Research councils; `unte-research` | `rnd.mean_trl`, laboratory utilisation, technology transfers between divisions | P |
| GRP-EXE-09 | **Chief Engineering Officer** | **New kind** | Owns engineering execution and technical authority | Systems-engineering process, requirements and verification, configuration management, engineering competence, technical authority for flight and production hardware | Technical authority sign-off at review gates (SRR, PDR, CDR, QR, TRR, FRR) | Engineering process office; SS-06 | Review-gate pass rate, open non-conformances, requirements verification coverage | P |
| GRP-EXE-10 | **Group Chief Quality and Safety Officer** | ORBITAL CQSO kind | Independent quality and safety oversight | Quality system, safety management, mission assurance, range safety, environmental health and safety, non-conformance and CAPA, independent verification | **Safety holds across all divisions**; independent escalation to the group ARC | Division quality heads solid-line | `qs.safety_holds_active`, `qs.safety_risks`, `qs.unmitigated_high_risks` | P |
| GRP-EXE-11 | Group Chief Information Security Officer | ORBITAL CISO kind | Cybersecurity | Security architecture, IT/OT segmentation, SOC, incident response | Security policy; can isolate systems during incidents | SS-12 | `sec.users_without_mfa`, `sec.failed_logins_24h`, `sec.locked_accounts`, `sec.audit_chain_intact` | P |
| GRP-EXE-12 | Group Chief Human Resources Officer | ORBITAL CHRO kind | Workforce | Workforce planning across divisions, mobility, certifications, culture | Workforce policy | SS-02 | `hr.reviews_completed`, `portfolio.vacancies` | P |
| GRP-EXE-13 | Group Chief Procurement and Supply Chain Officer | ORBITAL CPSCO kind | Supply chain | Supplier master, group sourcing, inventory and genealogy, logistics network | Procurement within limits | SS-05 | `fin.procurement_spend_fy`, `proc.expenditure_pending`, supplier on-time delivery | P |
| GRP-EXE-14 | Group Chief Legal and Regulatory Affairs Officer | ORBITAL CLRAO kind | Legal | Licensing (launch, spectrum, hazardous materials), export control classification, contracts, intercompany agreements | Legal sign-off | Group legal | `legal.declarations_open`, `legal.minutes_approved` | P |
| GRP-EXE-15 | Group Chief Strategy and Business Development Officer | ORBITAL CSBDO kind | Growth | Group strategy, space-economy business, foundry and chip customers, new programmes | Recommends new programmes | Strategy office | `strat.proposals_in_review` | P |
| GRP-EXE-16 | Group Chief International Cooperation Officer | ORBITAL CICO kind | Partnerships | International partnerships across all divisions | Partnership agreements within limits | International office | `intl.partnered_projects` | P |
| GRP-EXE-17 | Group Chief Infrastructure and Facilities Officer | ORBITAL CIFO kind | Physical estate | All sites, utilities and energy, capital works | Infrastructure decisions within limits | SS-14 | `fac.operational`, `fac.degraded` | P |
| GRP-EXE-18 | Group Chief Data and AI Officer | ORBITAL CDAIO kind | Data and AI | Data governance, AI-assisted operations with model cards | AI model approval for use (never for decisions) | SS-09, SS-10 | `data.quality_score`, AI recommendations accepted vs overridden | P |
| GRP-EXE-19 | Group Chief Scientific Officer | ORBITAL CSO kind | Science | Scientific direction for space science and materials and device physics | Scientific direction | Science council | `sci.milestones_fy` | P |
| ISRO-EXE-01 | **President, Division A (ISRO)** | New kind (Division President) | Leads Division A | Mission portfolio, launch and spacecraft programmes, mission operations, science | Division A decisions within delegated limits | Division A (internal structure B) | Mission success, launch schedule adherence (B: definitions from the ISRO plan) | P (role) / B (organisation) |
| ORB-EXE-01 | **Chairman and CEO of ORBITAL = President, Division B** | ORBITAL CEO (original) | As in the ORBITAL plan, plus Division B's infrastructure-provider role | As ORBITAL plan (organisational strategy, corporate direction, executive coordination, major programme approvals, board communication, institutional performance) | ORBITAL authority matrix (§8) | ORBITAL's 17 other offices, 12 departments, new infrastructure departments (§5.3) | ORBITAL KPI set | EV (office) |
| SEMI-EXE-01 | **President, Division C (Semiconductor)** | New kind (Division President) | Leads the VF-1 campus | Production, technology, quality, space-grade products, design, facilities | Division C decisions within delegated limits | Division C (§6) | Wafer outs, cycle time, die yield, cost per wafer, on-time part delivery to A and B | P |

**Group Executive Committee** (P): GRP-EXE-01 (chair), -02, -03, -04, -05, -06, -07, -08, -09,
-10 (independent member) and the three Division Presidents. It meets monthly; minutes, resolutions and
action items use ORBITAL's meeting model (EV).

## 5. Division B: ORBITAL

### 5.1 Executive offices (preserved)

ORBITAL's 18 offices keep their codes (`ORB-EXE-01` … `-18`), mandates and responsibilities exactly as
in the ORBITAL plan (`crates/organisation/src/offices.rs`, EV). In the unified tree they are at rank 3
(Division Executive), except `ORB-EXE-01` (rank 2). Dotted lines to the group:

| ORBITAL office | Group counterpart | Line |
|----------------|-------------------|------|
| ORB-EXE-05 CFO, -09 CQSO, -11 CISO, -15 CLRAO | GRP-EXE-04, -10, -11, -14 | **Solid to group** (control functions, UADR-018), dotted to ORBITAL CEO |
| ORB-EXE-02 COO, -03 CTO, -04 CSO, -06 CRDO, -07 CMOO, -08 CMIO, -10 CIO, -12 CHRO, -13 CPSCO, -14 CSBDO, -16 CICO, -17 CIFO, -18 CDAIO | the group office of the same kind (CMIO → GRP-EXE-07; CRDO → GRP-EXE-08) | Solid to ORBITAL CEO, dotted to group |

### 5.2 Departments and divisions (preserved)

| Code | Department | Line office | ORBITAL divisions | Status |
|------|-----------|-------------|-------------------|--------|
| ORB-A | Aerospace Engineering | CTO | A1 Aerodynamics, A2 Flight Mechanics, A3 Structural Engineering, A4 Thermal Engineering, A5 Propulsion Engineering, A6 Avionics, A7 Guidance, Navigation and Control | EV |
| ORB-B | Launch Vehicle | CTO | B1 Launch Vehicle Design, B2 Rocket Stage Development, B3 Propulsion Integration, B4 Vehicle Assembly, B5 Launch Vehicle Testing, B6 Flight Qualification | EV |
| ORB-C | Satellite Systems | CTO | C1 Satellite Design, C2 Communication Satellites, C3 Earth Observation Satellites, C4 Navigation Satellites, C5 Scientific Satellites, C6 Satellite Integration and Testing | EV |
| ORB-D | Spacecraft | CTO | D1 Crew Vehicles, D2 Cargo Spacecraft, D3 Orbital Modules, D4 Space Habitats, D5 Robotic Spacecraft, D6 Deep-Space Vehicles | EV |
| ORB-E | Space Science | CSO | E1 Astronomy, E2 Astrophysics, E3 Solar Physics, E4 Planetary Science, E5 Space Weather, E6 Earth Sciences, E7 Cosmology | EV |
| ORB-F | Research and Development | CRDO | F1 Advanced Propulsion Research, F2 Materials Science, F3 Robotics, F4 Artificial Intelligence, F5 Quantum Technology Research, F6 Advanced Manufacturing, F7 Experimental Systems | EV |
| ORB-G | Mission Operations | CMOO | G1 Mission Control, G2 Flight Dynamics, G3 Ground Station Operations, G4 Satellite Control, G5 Mission Planning, G6 Telemetry and Tracking, G7 Deep-Space Communications | EV |
| ORB-H | Manufacturing | CMIO | H1 Rocket Production, H2 Satellite Production, H3 Spacecraft Production, H4 Materials Processing, H5 Precision Manufacturing, H6 Assembly and Integration, H7 Industrial Automation | EV |
| ORB-I | Quality and Safety | CQSO | I1 Quality Assurance, I2 Quality Control, I3 Product Verification, I4 Configuration Management, I5 Risk Management, I6 Safety Engineering, I7 Audit and Compliance | EV |
| ORB-J | Corporate Services | COO | J1 Finance (→CFO), J2 Human Resources (→CHRO), J3 Procurement (→CPSCO), J4 Legal Affairs (→CLRAO), J5 Strategy (→CSBDO), J6 International Relations (→CICO), J7 Administration | EV |
| ORB-K | Digital Technology | CIO | K1 Software Engineering, K2 Cloud Infrastructure, K3 Database Engineering (→CDAIO), K4 Cybersecurity (→CISO), K5 AI and Machine Learning (→CDAIO), K6 Simulation Technology, K7 Data Science (→CDAIO) | EV |
| ORB-L | Infrastructure and Facilities (ORBITAL's own extension) | CIFO | L1 Facilities Management, L2 Launch Complex Infrastructure, L3 Utilities and Energy, L4 Maintenance Engineering, L5 Construction and Capital Works, L6 Campus Services and Physical Security | EV |

Division B Platform Engineering, which runs the central platform, is **`ORB-K1` + `ORB-K2` + `ORB-K3`**
under the ORBITAL CIO, serving the whole group under a service agreement with the group CIO (P).

### 5.3 ORBITAL Infrastructure Directors (new extension departments, P)

The directive asks for "ORBITAL Infrastructure Directors" and gives ORBITAL infrastructure scope that
its plan does not contain (audit GAP-12). Following ORBITAL's own pattern for department L
(`is_extension: true`), seven extension departments are proposed. The letter O is skipped to avoid
confusion with zero.

| Code | Department (Director = ORBITAL Infrastructure Director) | Line office | Divisions (proposed) | Works with existing units |
|------|--------------------------------------------------------|-------------|----------------------|---------------------------|
| ORB-M | Spaceport Services | CIFO | M1 Range Scheduling and Customer Services, M2 Payload Processing Services, M3 Propellant and Gas Services, M4 Range Safety Systems | `ORB-L2`, `ORB-FAC-20` |
| ORB-N | Orbital Transportation Services | CMOO | N1 Transport Planning, N2 Rendezvous and Servicing, N3 Space Tug Operations | `ORB-D1`, `ORB-D2` |
| ORB-P | Satellite Networks and Communications Infrastructure | CMOO | P1 Constellation Network Operations, P2 Ground Network Engineering, P3 Spectrum and Link Management | `ORB-G3`, `ORB-G7`, `ORB-FAC-13` |
| ORB-Q | Space Stations and Habitats Operations | CMOO | Q1 Station Operations, Q2 Habitat Systems and Life Support, Q3 Utilisation and Payload Services | `ORB-D3`, `ORB-D4` |
| ORB-R | Lunar and Planetary Infrastructure | CIFO | R1 Surface Power and Communications, R2 Surface Logistics and Construction, R3 In-Situ Resource Pilot Projects | `ORB-E4`, `ORB-D5` |
| ORB-S | Computing Infrastructure (Data Centres and HPC) | CIO | S1 Data Centre Operations, S2 HPC Services and Job Brokerage, S3 Energy and Cooling for Computing | `ORB-K2`, `ORB-FAC-15` |
| ORB-T | Space Economy and Commercial Services | CSBDO | T1 Commercial Launch and Spaceport Sales, T2 Data and Satellite Services Sales, T3 Pricing and Market Analysis | `ORB-J5` |

Robotics (`ORB-F3`), AI (`ORB-F4`, `ORB-K5`), supply chain (`ORB-J3`), research and testing
facilities (`ORB-F`, `ORB-FAC-16`) already exist in the ORBITAL plan and are not duplicated.

## 6. Division C: Semiconductor (proposed; the original plan has no organisation)

### 6.1 Basis

The Semiconductor plan defines buildings and functions (doc 03 §3) but no organisation, workforce
or executives (audit GAP-07). The structure below is derived one-to-one from those functions and
buildings, so every unit has a place on the VF-1 campus and a module in the simulator.

### 6.2 Division executives (rank 3)

| Code | Office | Reports to | Responsibilities | Line to group |
|------|--------|-----------|------------------|---------------|
| SEMI-EXE-02 | Vice-President Manufacturing | President C | Fab 1 operations, back-end operations, production performance | Dotted to GRP-EXE-07 |
| SEMI-EXE-03 | Vice-President Technology | President C | Process integration, lithography, R&D and pilot line, technology roadmap | Dotted to GRP-EXE-03 |
| SEMI-EXE-04 | Vice-President Quality and Reliability | President C (dotted) | Quality system, reliability, failure analysis, space-grade qualification | **Solid to GRP-EXE-10** |
| SEMI-EXE-05 | Vice-President Product and Design Engineering | President C | Chip design, product engineering, customer engineering | Dotted to GRP-EXE-09 |
| SEMI-EXE-06 | Vice-President Facilities and Environment, Health and Safety | President C | CUB, UPW, gases, chemicals, wastewater, power, fire and hazmat response | Dotted to GRP-EXE-17 and GRP-EXE-10 |
| SEMI-EXE-07 | Vice-President Supply Chain and Planning | President C | Production planning, warehouse, chemical logistics, procurement execution | Dotted to GRP-EXE-13 |
| SEMI-EXE-08 | Division CFO | President C (dotted) | Division ledger, standard costs, cost per wafer | **Solid to GRP-EXE-04** |
| SEMI-EXE-09 | Division HR Director | President C | Workforce, certifications (cleanroom, gas, chemical), shift crews | Dotted to GRP-EXE-12 |

### 6.3 Departments ("Semiconductor Division Directors", rank 4)

| Code | Department | Under | Home building(s) | Simulator basis | Status |
|------|-----------|-------|------------------|-----------------|--------|
| SEMI-D01 | Fab 1 Operations (shift operations, dispatching, Fab Operations Centre) | SEMI-EXE-02 | `FAB1`, `ENG` (Control Centre) | `fab.model`, `fab.dispatch`, five operating modes | P (behaviour EV) |
| SEMI-D02 | Process Engineering and Integration (wet, diffusion and thermal, implant, thin film, etch, CMP modules) | SEMI-EXE-03 | `FAB1` zones | `process.route`, `physics.*` | P (EV models) |
| SEMI-D03 | Lithography (operations and the new research laboratory) | SEMI-EXE-03 | `Z_LITHO`; new lab in `RND` (P) | Litho cells, reticle setups, rework | P |
| SEMI-D04 | Equipment Engineering and Maintenance | SEMI-EXE-02 | `FAB1`, sub-fab | `fab.tool` (E10, PM, qualification) | P (EV model) |
| SEMI-D05 | Automation and AMHS (OHT, stockers, AGVs, MES systems) | SEMI-EXE-02 | `FAB1`, bridges | `fab.amhs`, `layout.amhs_network` | P (EV model) |
| SEMI-D06 | Quality, Reliability and Failure Analysis, including Space-Grade Qualification and the Radiation Test Laboratory | SEMI-EXE-04 | `QAFA`; new radiation laboratory (P) | `fab.quality` (SPC, holds, excursions) | P |
| SEMI-D07 | Back-End Operations: Probe, Test, Assembly and Packaging, Advanced Packaging (new) | SEMI-EXE-02 | `TEST`, `AP` | Probe, back-end tool groups | P |
| SEMI-D08 | Design and Product Engineering (chip design, PDK and libraries, including radiation-hardened libraries) | SEMI-EXE-05 | `ENG`, `RND` | None (new, GAP-08) | P |
| SEMI-D09 | Facilities and Utilities (CUB, cooling towers, UPW, gases, chemicals, wastewater, substation, generators) | SEMI-EXE-06 | `CUB`, `CT`, `UPW`, `BCD`, `SGAS`, `BGAS`, `WWT`, `RAWW`, `SUB`, `GEN` | `fab.utilities` | P (EV model) |
| SEMI-D10 | Environment, Health and Safety (fire station, hazmat team, gas and chemical safety, permits) | SEMI-EXE-06 | `FIRE`, `HAZW` | Alarms | P |
| SEMI-D11 | Production Planning, Warehouse and Logistics | SEMI-EXE-07 | `WH`, gates | `process.capacity`, chemical logistics | P (EV model) |
| SEMI-D12 | R&D Centre and Pilot Line | SEMI-EXE-03 | `RND` | None (ED building) | P |
| SEMI-D13 | Space-Grade Products (business unit for radiation-hardened and radiation-tolerant parts for Divisions A and B) | President C | Pilot line in `RND` (qualification lots); `FAB2_PAD` (volume, Q-09) | None (new, GAP-10) | P |
| SEMI-D14 | Division Administration and Finance | SEMI-EXE-08 | `ADMIN` | Cost model | P |

### 6.4 Front-line roles in Division C

Manufacturing operators (cleanroom-certified, per module), equipment technicians, maintenance
technicians, process engineers, yield engineers, lithography engineers, metrology engineers,
reliability and failure-analysis engineers, design engineers, facilities technicians (CUB, UPW,
gases), EHS officers and the hazmat team, AMHS technicians, warehouse operators, planners,
administrative teams. The fab runs continuously; a four-crew rotating shift pattern is the proposed
default (ESTIMATED; replaces the original's simplifying assumption A4 "operators always available"
in its Phase 8 operator and shift model).

## 7. Capability allocation (the data behind UADR-014)

Interim allocation used by the interface register until Q-01 is answered. "Realised by" lists the
units that perform the capability today in the accessible plans.

| Capability | Directive division | Realised by (interim) | Status |
|-----------|-------------------|-----------------------|--------|
| Mission portfolio, mission directorship | A | Space Mission Directors (§8.1) using `ORB-G5` Mission Planning | P / B |
| Launch vehicle development | A | `ORB-B`, `ORB-A` | EV catalogue |
| Launch operations and launch campaigns | A | `ORB-G`, `ORB-B4`, `ORB-B5` | EV catalogue |
| Spacecraft and satellite development and manufacture | A | `ORB-C`, `ORB-D`, `ORB-H` | EV catalogue |
| Space science | A | `ORB-E` | EV catalogue |
| Mission operations and satellite control | A | `ORB-G1`, `ORB-G4` | EV catalogue |
| Launch complex and spaceport infrastructure | B | `ORB-L2`, `ORB-M` (P) | EV / P |
| Ground network and deep-space communications | B | `ORB-G3`, `ORB-G7`, `ORB-P` (P) | EV / P |
| Flight dynamics services | B | `ORB-G2` | EV catalogue |
| Data centres and HPC | B | `ORB-K2`, `ORB-S` (P) | EV / P |
| Orbital transportation services | B | `ORB-N` (P) | P |
| Stations, habitats, lunar and planetary infrastructure | B | `ORB-Q`, `ORB-R` (P) with `ORB-D3`, `-D4`, `-D5` | P |
| Space economy and commercial services | B | `ORB-T` (P), `ORB-J5` | P |
| Robotics, AI, supply chain, research and test facilities | B | `ORB-F3`, `ORB-F4`, `ORB-K5`, `ORB-J3`, `ORB-F`, `ORB-FAC-16` | EV catalogue |
| Front-end fabrication | C | SEMI-D01 to D05 | P (EV models) |
| Back-end, test, packaging | C | SEMI-D07 | P |
| Space-grade products and qualification | C | SEMI-D13, SEMI-D06 | P |
| Chip design | C | SEMI-D08 | P |

Under reading R2 of Q-01, the rows marked "A" would move to a Division A built from these ORBITAL
units; under R1 they move to the ISRO plan's own units. Either way only this table changes.

## 8. Decision rights

### 8.1 Space Mission Directors (required by the directive; Division A)

| Item | Definition |
|------|-----------|
| Role | One director per mission or mission family, accountable end to end for mission success |
| Reports to | President, Division A |
| Responsibilities | Mission requirements and baseline, mission budget and schedule, risk register, integration of launch, spacecraft, ground and science elements, consumption of infrastructure services from Division B and parts from Division C |
| Decision authority | Mission-level trade-offs within the approved baseline and budget; **recommends** go/no-go at flight and launch readiness reviews; cannot release a CQSO hold |
| KPIs | Milestones achieved, cost and schedule performance (ORBITAL EVM: CPI, SPI), open risks scoring ≥ 15, review-gate outcomes |
| Status | P (role); mission list B |

### 8.2 Key cross-division decisions (RACI: R responsible, A accountable, C consulted, I informed)

| Decision | R | A | C | I |
|----------|---|---|---|---|
| New programme (ORBITAL's section-20 chain, extended) | Sponsoring division | Group CEO, or group board above delegated limits | CSO, CTO, CMOO, CMIO/CMfgO, CFO, CPSCO, CQSO (ORBITAL chain, EV) + Chief Systems Architect + supplying division Presidents (P) | Group EC |
| Space-grade part-lot release | SEMI-D06 | SEMI-EXE-04 (under GRP-EXE-10) | Consuming programme, Chief Engineering Officer | A, B |
| Safety hold placement or release | Division quality head | **GRP-EXE-10 (CQSO)** | Affected Presidents | Group EC, ARC |
| Launch go/no-go | Launch Director (A) | President A | Range safety (CQSO line), Division B spaceport (ORB-M), Mission Director | Group CEO |
| Intercompany price list | Division CFOs | GRP-EXE-04 | Division Presidents, CLRAO | ARC |
| Capital project above division limit | Division President | Group CEO, then group board | GRP-EXE-04, -17, -06 | — |
| Interface change in the register | Proposing division | GRP-EXE-06 | All affected divisions | Group EC |

### 8.3 Delegation of authority

| Matrix | Values | Status |
|--------|--------|--------|
| Division B (ORBITAL) | ORBITAL defaults (EV, `default_limit_major`): CEO 250,000,000; CFO 50,000,000; COO 25,000,000; CTO 20,000,000; CMIO and CIFO 15,000,000; CSO, CRDO, CMOO, CIO, CPSCO 10,000,000; CQSO, CISO, CHRO, CSBDO, CLRAO, CICO, CDAIO 5,000,000, in whole units of the reporting currency. Above a limit: office → CFO → CEO → board | EV (currency to be confirmed, Q-04) |
| Group | Same structure; limits set by group board resolution | P (values Q-07) |
| Division C | Same structure, division scope | P |
| Division A | From the ISRO plan | B |

Routing at a division scope escalates beyond the division's limits to the group CFO, the group CEO
and the group board, preserving ORBITAL's rules: no self-approval, CQSO concurrence for
safety-critical requests, safety holds never overridden (EV for ORBITAL scope; scoping P).

## 9. Mapping the directive's role list

| Directive role | Defined in |
|----------------|-----------|
| Group executive leadership | §4 |
| CEO, CTO, COO, CFO, CIO | GRP-EXE-01, -03, -02, -04, -05 |
| Chief Systems Architect | GRP-EXE-06 |
| Chief Manufacturing Officer | GRP-EXE-07 |
| Chief Research Officer | GRP-EXE-08 |
| Chief Engineering Officer | GRP-EXE-09 |
| Space Mission Directors | §8.1 |
| Semiconductor Division Directors | §6.3 |
| ORBITAL Infrastructure Directors | §5.3 (and `ORB-L` director) |
| Department heads | ORBITAL §5.2, Division C §6.3; Division A B |
| Engineering managers, research scientists, manufacturing operators, technicians, administrative teams | Hierarchy ranks 8–11 (§3), Division C roles (§6.4), ORBITAL job families (Leadership, Management, Engineering, Science, Research, Technical, Corporate, Digital) |
