# INDUSTRIAL_AND_SEMICONDUCTOR_INTEGRATION

**Document ID:** UNTE-ENG-001 · **Version:** 1.0 · **Date:** 2026-12-15 · **Owners:** Group Chief Manufacturing Officer, Chief Engineering Officer, President Division C
Tags: **EV** existing verified · **ED** existing documented · **ES** stub · **P** proposed · **B** blocked · Provenance: **R** real · **E** estimated · **S** simplified · **F** fictional

> **Status.** The VF-1 fab model (Python) is EV. **Every flow from the fab to the space divisions
> described here is P**: none is implemented, and the fab cannot yet make space-grade parts
> (audit GAP-10). This document designs what must be added and how it connects, interface by
> interface ([register](../10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md) IF-CA-*, IF-AC-01, IF-CB-*, IF-BC-*).

---

## 1. What the VF-1 complex can and cannot supply today

| Need of Divisions A and B | VF-1 today (doc reference) | Gap |
|---------------------------|----------------------------|-----|
| Leading-edge logic (processors, accelerators) | `VF1-CMOS15`: 163 steps, 15 masks, 4 EUV layers, 3 copper metal levels; ≈ 3,000 wafer starts/day (doc 04; EV model) | The route is a simplified representative flow (its assumption A1); real products need product-specific routes with more metal levels |
| Microcontrollers | MC4 (0.20 cm², FICTIONAL) | No automotive or space variants |
| Radiation tolerance (total ionising dose, single-event latch-up, upsets, transients, functional interrupts) | None | No hardened process, no hardened libraries, no radiation testing (GAP-10) |
| Space packaging (hermetic ceramic, qualified non-hermetic) and screening | Flip-chip, mould, final test, visual inspection in `AP` (EV) | No hermetic sealing, no screening flow |
| Chip design | None (GAP-08) | No design centre, PDK or libraries |
| Advanced packaging (2.5D/3D, chiplets, HBM integration) | None (GAP-09) | Needed for data-centre accelerators |
| Lot traceability to the end product | Lot history inside the fab (EV); wafer-level tracking planned in its Phase 4 (ED) | No genealogy beyond the warehouse (GAP-15) |
| Failure analysis, reliability | `QAFA` building (ED, not simulated) | No defined service to other divisions |

## 2. Integration overview

```mermaid
flowchart LR
  subgraph C["Division C: VF-1"]
    FAB[Fab 1 leading-edge route]
    RH[Space-grade line<br/>mature-node SOI, P]
    DES[Design centre, P]
    BE[Back-end: probe, test,<br/>packaging, advanced packaging P]
    RAD[Reliability, FA and<br/>radiation laboratory, P]
  end
  subgraph A["Division A: ISRO"]
    AV[Avionics and flight computers]
    PL[Payloads: comms, navigation, EO]
    LV[Launch-vehicle electronics]
  end
  subgraph B["Division B: ORBITAL"]
    DC[Data centres and HPC]
    ROB[Robotics]
    NETW[Ground and satellite networks]
    INFRA[Stations, habitats, lunar infrastructure]
    LOG[Logistics]
  end
  DES --> FAB & RH
  FAB --> BE
  RH --> BE --> RAD
  RAD -- IF-CA-01..05 --> AV & PL & LV
  BE -- IF-CB-01 --> DC
  BE -- IF-CB-02 --> ROB
  BE -- IF-CB-03 --> NETW
  RAD -- IF-CB-04 --> INFRA
  A -- IF-AC-01 requirements, demand, anomalies --> DES & RAD
  DC -- IF-BC-01 compute --> DES & FAB
  LOG -- IF-BC-02 materials --> FAB
```

Rendered: [`../04_Unified_Master_Architecture/diagrams/03_industrial_connections.svg`](../04_Unified_Master_Architecture/diagrams/03_industrial_connections.svg).

## 3. Space-grade products for Division A (IF-CA-01 to IF-CA-05)

### 3.1 Two product tiers (P)

| Tier | For | Technology approach | Where made |
|------|-----|---------------------|-----------|
| **RH: radiation-hardened** | Launch-vehicle avionics, geostationary and deep-space spacecraft, crewed vehicles | A dedicated **mature-node silicon-on-insulator (SOI) CMOS flow** with radiation hardening by process, plus radiation-hardening-by-design libraries | Qualification lots on the `RND` pilot line (ISO 5 bays, doc 03); volume module on the `FAB2_PAD` (Q-09) |
| **RT: radiation-tolerant** | Low-Earth-orbit constellations, short missions, robotics and ground equipment | Parts from the VF-1 production flows with hardening by design where possible, radiation characterisation per design, lot acceptance testing and screening | Fab 1 (existing route), with added screening in the back-end |

Why a separate mature-node flow (UA-07): radiation-hardened parts are normally built on mature,
qualified processes with long product lifetimes and low volumes; the leading-edge EUV route is
optimised for density and cost at high volume. The established mitigation techniques the RH flow and
libraries would use are: SOI substrates (no bulk parasitic thyristor, so no classic latch-up, and a
smaller charge-collection volume); hardened isolation against dose-induced edge leakage; enclosed-
layout transistors; guard rings; dual-interlocked storage cells and triple modular redundancy for
upset hardening; error detection and correction on memories. These are design inputs for WP-4.3,
not claims about a built process.

### 3.2 Space-grade route (P)

A new route template `SEMI-VF1-RH-SOI` built with the existing route template engine
(`fabsim.process.route`, EV): SOI starting wafers (new item), KrF and ArF patterning on the existing
litho cell types, hardened isolation and well modules, fewer metal levels, extended wafer-level
reliability monitors and WAT. Mask count, layer stack and design rules are designed in WP-4.3; no
figures are asserted here.

### 3.3 Screening and qualification flow (P)

Per production lot (illustrative sequence, following the structure of the standards in §3.5):

1. Wafer lot acceptance: WAT parametrics, SEM inspection sample.
2. Die preparation, assembly into a hermetic ceramic package or a qualified non-hermetic package.
3. Internal visual inspection before sealing; seal and hermeticity tests (hermetic parts).
4. Temperature cycling, constant acceleration, particle impact noise detection, radiography.
5. Dynamic burn-in; electrical test at minimum, room and maximum temperature; delta limits.
6. Final electrical test, external visual, certificate of conformance.
7. Lot acceptance samples: destructive physical analysis; total-dose lot acceptance (RH tier).

Per design and process (once, re-run on change): life test, total ionising dose characterisation,
single-event effects characterisation (latch-up, upset cross-sections), packaging qualification.

Each step is a route step in the back-end model, so screening throughput and cost appear in the
simulation and the ledger.

### 3.4 Radiation test laboratory (P, DEP-017)

| Capability | Proposal | Provenance / note |
|------------|----------|-------------------|
| Total ionising dose | On-site gamma irradiator (cobalt-60) in a shielded room in an extension of `QAFA`; licensed by the radiation regulator (CLRAO) | P; source activity and shielding sized in WP-4.7 |
| Heavy-ion single-event effects | External accelerator facility under a partner agreement (UA-08) | P |
| Proton testing | External facility under agreement | P |
| Soft-error rate (neutrons, alpha) | Partner facility | P |
| Data | Test reports with dose, dose rate, temperature, bias, ion species, linear energy transfer, fluence, cross-sections; linked to wafer lot and design revision | Feeds IF-CA-05 |

### 3.5 Standards to be cited (REAL; add to the references register with `checked: false`)

| Area | Standard (for citation and verification in WP-4.3) |
|------|----------------------------------------------------|
| Microcircuit qualification and screening | MIL-PRF-38535 (qualified manufacturer listing); MIL-STD-883 test methods, including 1010 temperature cycling, 1014 seal, 1015 burn-in, 1019 ionising radiation (total dose), 2001 constant acceleration, 2010 internal visual, 2012 radiography, 2020 particle impact noise detection, 5004 screening, 5005 qualification |
| European space components | ESCC 9000 (generic specification for integrated circuits); ESCC 22900 (total dose test method); ESCC 25100 (single-event effects test method) |
| Single-event and soft-error testing | JEDEC JESD57 (heavy-ion single-event effects); JEDEC JESD89 (soft errors) |
| Space product assurance | ECSS-Q-ST-60 (electrical, electronic and electromechanical components); ECSS-Q-ST-60-15 (radiation hardness assurance) |
| Moisture-sensitive device handling | IPC/JEDEC J-STD-033 |

The group CQSO decides which regime each programme follows; Division A's own requirements come from
the ISRO plan (B).

### 3.6 Products (FICTIONAL)

| Code | Product | Tier | Interface | Basis |
|------|---------|------|-----------|-------|
| `SEMI-PRD-RH-CPU` | Radiation-hardened flight processor | RH | IF-CA-02 | New design |
| `SEMI-PRD-RH-SRAM` | Radiation-hardened memory with error correction | RH | IF-CA-02 | New design |
| `SEMI-PRD-RH-PMIC` | Power management for avionics | RH | IF-CA-04 | New design |
| `SEMI-PRD-RH-IO` | Avionics interface transceivers (SpaceWire, MIL-STD-1553, CAN) | RH | IF-CA-03 | New design |
| `SEMI-PRD-RT-MCU` | Radiation-tolerant microcontroller derived from MC4 | RT | IF-CA-04, IF-CB-02 | MC4 (FICTIONAL, VF-1) |
| `SEMI-PRD-RT-GNSS` | Navigation receiver ASIC | RT | IF-CA-03 | New design |
| `SEMI-PRD-RT-CIS` | CMOS image sensor for Earth observation and star trackers | RT | IF-CA-04 | New design and process module |
| `SEMI-PRD-NX-ACC` | Data-centre AI accelerator | Commercial | IF-CB-01 | New design, VF-1 EUV route + advanced packaging |
| `SEMI-PRD-NX-NET` | Network switch and modem ASICs | Commercial / RT | IF-CB-03 | New design |

Field-programmable logic is sourced externally through IF-BC-02 until a business case exists (P).

### 3.7 Worked capacity example (method EV, inputs E/F)

Formulas from the VF-1 model (doc 05, R): gross dies `N = π(d/2)²/S − πd/√(2S)` with d = 294 mm;
negative-binomial yield `Y = (1 + A·D₀/α)^(−α)`. The same code reproduces the plan's own figures
(AX9 1.10 cm² → 554 dies; MC4 0.20 cm² → 3,248 dies).

| Product (F) | Die area | Gross dies | D₀ (E) | α | Die yield | Screening / test yield (E) | Good parts per wafer |
|-------------|---------:|-----------:|-------:|--:|----------:|---------------------------:|---------------------:|
| RH processor | 0.80 cm² | 775 | 0.30 cm⁻² | 2 | 0.797 | 0.90 | ≈ 556 |
| RT microcontroller | 0.20 cm² | 3,248 | 0.23 cm⁻² | 3 | 0.955 | 0.92 | ≈ 2,855 |
| Data-centre accelerator | 6.00 cm² | 86 | 0.23 cm⁻² | 2 | 0.350 | 0.97 | ≈ 29 |

Demand illustration (F): 50 spacecraft a year × 4 processors × 3 (flight, spare, test unit) = 600 RH
processors ≈ **1.1 wafers a year**. 10,000 accelerators a year ≈ **342 wafers a year**, about
0.03 % of VF-1's 1,095,000 wafer starts a year at the reference scenario.

**Consequence:** group-internal demand is tiny next to VF-1's volume. The space-grade line is sized by
capability, qualification and lifetime support, not by wafer volume; VF-1's volume serves external
customers (a separate revenue stream, finance §4). Long-term supply needs lifetime buys and
die banking for flight programmes (P).

### 3.8 Traceability and genealogy (DEP-014)

```
wafer lot ─▶ wafer ─▶ die (x, y) ─▶ package lot ─▶ serial number ─▶ board ─▶ unit ─▶ subsystem ─▶ spacecraft / launch vehicle
     ▲                                                                                                    │
     └──────────────── isro.anomaly.reported.v1 (where-from query) ◀──────────────────────────────────────┘
```

`unte-genealogy` stores each arrow as a `GenealogyEdge`. Where-used answers "which spacecraft carry
parts from wafer lot L?"; where-from answers "which wafer lot did the failed part on spacecraft S come
from?". The fab's lot history (EV) and its planned wafer-level tracking (Phase 4, ED) supply the
first three arrows.

### 3.9 Feedback from Division A (IF-AC-01)

| Flow | Content | Use in Division C |
|------|---------|-------------------|
| Requirements | Part requirements, derating rules, radiation environment per mission | Design inputs, qualification plans |
| Demand | Multi-year demand from the mission manifest | Production planning, lifetime buys |
| In-orbit anomalies | Upsets, latch-ups, failures with spacecraft, time, orbit and environment | Root cause via genealogy; SPC and process changes; corrective action through ORBITAL's non-conformance and CAPA process |

### 3.10 Software and events

| Flow | Crates | Events |
|------|--------|--------|
| Part-lot release | `semi-space-grade`, `unte-inventory`, `orbital-approvals` (human release) | `semi.part_lot.released.v1` |
| Qualification evidence | `semi-space-grade`, `unte-engineering` | `semi.part_lot.qualification_updated.v1` |
| Holds | `orbital-approvals::safety`, `unte-genealogy` | `grp.safety_hold.placed.v1` |
| Demand | `unte-procurement`, `semi-mes` (planning) | `grp.demand_forecast.published.v1` |
| Anomalies | `isro-*` (B), `unte-genealogy` | `isro.anomaly.reported.v1` |

## 4. Chip design and development (new; GAP-08)

| Element | Proposal |
|---------|----------|
| Organisation | SEMI-D08 Design and Product Engineering ([organisation](../05_Executive_And_Organization/EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md) §6.3) |
| Process design kits | One per route (`VF1-CMOS15`, `VF1-RH-SOI`), versioned like master data, with provenance |
| Libraries | Standard cells, I/O and memories per route; radiation-hardened variants for the RH route |
| Flow | Specification → architecture → RTL → verification → synthesis → place and route → sign-off → tape-out → mask set (reticles procured externally, IF-BC-02) → first silicon → characterisation → qualification |
| Compute | Simulation, verification and computational lithography on Division B HPC (IF-BC-01) |
| Tools | Commercial EDA under licence plus open-source tools where adequate (evaluated in WP-4.3) |
| Management | Tape-outs, mask sets and PDK versions in `semi-design`; review gates use ORBITAL's milestones (SRR, PDR, CDR) |

## 5. Advanced packaging (new; GAP-09)

Needed for `SEMI-PRD-NX-ACC` (IF-CB-01) and for compact space modules (IF-CB-04).

| Capability | Equipment types to add to the master data (ESTIMATED parameters, WP-4.5) |
|-----------|-------------------------------------------------------------------------|
| Through-silicon vias and interposers | Deep silicon etch, liner deposition, via fill and plating, thinning and reveal (front-end modules) |
| Micro-bumping and assembly | Bump plating, temporary bonding and debonding, thermo-compression bonding, underfill |
| 3D stacking | Hybrid bonding (later) |
| Fan-out | Wafer-level moulding and redistribution layers |
| Test | Known-good-die test, interposer test, system-level test |

Each new tool type enters `equipment.json` as provenance-tagged data with an E10 state model, so the
existing capacity planner sizes it.

## 6. Lithography research laboratory (new; GAP-11)

Located in `RND` (P): an ArF immersion research cell, electron-beam lithography for research and
prototype masks, resist and process research, CD-SEM and atomic-force metrology, and computational
lithography on Division B HPC. EUV research uses engineering lots on the production EUV cells
(Fab 1 already has 13). Purpose: future-node development for VF-1, and process development for the
RH route.

## 7. Semiconductor → ORBITAL (IF-CB-01 to IF-CB-04)

| Interface | What Division C supplies | Division B use | Notes |
|-----------|-------------------------|----------------|-------|
| IF-CB-01 | `SEMI-PRD-NX-ACC` accelerators; server processors | ORBITAL data centres and HPC (`ORB-S`, `ORB-FAC-15`) | Servers are assembled by external contract manufacturers through IF-BC-02 (P) |
| IF-CB-02 | `SEMI-PRD-RT-MCU` motor control, sensor-fusion ICs | Robotics (`ORB-F3`, `ORB-FAC-10`) | — |
| IF-CB-03 | `SEMI-PRD-NX-NET` switch and modem ASICs | Ground network (`ORB-P`), satellite networks, stations | Space-borne parts take the RT or RH path |
| IF-CB-04 | RH and RT computing modules | Stations, habitats, lunar infrastructure (`ORB-Q`, `ORB-R`) | Same flow as IF-CA-01 |

## 8. Shared industrial infrastructure

| Resource | Today | Sharing proposal | Constraint |
|----------|-------|------------------|-----------|
| Industrial gases | VF-1 on-site nitrogen ASU, 40,000 Nm³/h capacity at about 23 % load (doc 03, E); bulk O₂, Ar, H₂ yard | Group gas contracts through IF-BC-02; spare ASU capacity supplies nitrogen to nearby group sites only if co-located (UA-06) | Specialty-gas consumption not yet modelled (GAP-21) |
| Cleanroom engineering | Fab ISO 5–8 zones with particle, pressure and temperature models (EV) | The same ISO 14644-1 class and particle models monitor spacecraft integration cleanrooms (`ORB-FAC-05`) | Fab and spacecraft halls stay separate buildings |
| Failure analysis and metrology | `QAFA` (ED) | Group service for space hardware failure analysis and destructive physical analysis | Capacity planning in WP-4.6 |
| Environmental testing | `ORB-FAC-16`: static fire, vibration, acoustic, thermal vacuum (EV catalogue) | Qualification of electronic modules for A and B | Bookings through IF-BA-05 |
| Power and water | VF-1 HV substation and UPW plant (EV model) | Group energy procurement; water-reuse know-how | Site-specific |
| Emergency response | VF-1 fire station and hazmat team (ED) | Group hazmat standards shared with the launch complex | Different hazards |

## 9. Manufacturing logistics

| Leg | From → To | Handling |
|-----|-----------|----------|
| Raw materials | Suppliers → VF-1 `WH` / gate | Wafers, chemicals, gases, spares (VF-1 chemical logistics EV) |
| Finished parts | VF-1 `WH` → group logistics (`ORB-FAC-18`) | Bonded stores for space-grade parts: ESD protection, dry nitrogen storage, moisture-sensitivity control, shelf-life tracking |
| Kitting | `ORB-FAC-18` → `ORB-FAC-03`, `-04`, `-05` and data centres | Kits per work order, genealogy captured at each move |
| Returns | Integration sites → `QAFA` | Failed parts for analysis, with where-from query |

## 10. Research and test connections

| Joint area | Division C unit | Division B unit (ORBITAL plan) |
|-----------|-----------------|--------------------------------|
| Materials | SEMI-D12 R&D | `ORB-F2` Materials Science, `ORB-FAC-07` |
| Quantum devices and timing | SEMI-D12 | `ORB-F5` Quantum Technology Research |
| AI for manufacturing (defect classification, predictive maintenance) | SEMI-D02, SEMI-D04 | `ORB-F4`, `ORB-K5` |
| Advanced manufacturing | SEMI-D07 | `ORB-F6` |
| Radiation effects | SEMI-D06 | `ORB-E5` Space Weather (environment models) |

## 11. Implementation (roadmap Phase 4)

| WP | Deliverable | Acceptance |
|----|-------------|-----------|
| WP-4.1 | `semi-fabsim-bridge` (fab events and KPIs on the backbone) | Contract tests against the running Python service; fab KPIs on the group dashboard from stored data |
| WP-4.2 | `unte-inventory`, `unte-genealogy` | Where-used and where-from on a synthetic 10⁶-edge graph within the SLO |
| WP-4.3 | Space-grade product line definition: route, PDK, libraries, screening flow | Route loads in the fab model; screening steps sized by the capacity planner |
| WP-4.4 | IF-CA-01 to -05 in software | A part-lot release appears in Division A's inventory; a hold on the lot blocks an FRR approval in a test scenario |
| WP-4.5 | IF-CB-01 to -04; advanced-packaging tool types | New equipment types validated by `fabsim validate` |
| WP-4.6 | Research laboratories integration | Laboratory bookings across divisions |
| WP-4.7 | Radiation testing capability and data model | Test report linked to lot and design revision |
| WP-4.8 | Rust port stages S1–S3 | Parity gates of the Rust architecture §12 |
| WP-4.9 | Cross-division safety holds | End-to-end test: hold on a part lot → affected missions held → release by the CQSO only |
