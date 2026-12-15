# ORBITAL_AND_ISRO_INTEGRATION

**Document ID:** UNTE-ENG-002 · **Version:** 1.0 · **Date:** 2026-12-15 · **Owners:** Presidents of Divisions A and B, Chief Systems Architect
Tags: **EV** existing verified · **ED** existing documented · **ES** stub · **P** proposed · **B** blocked

> **Read this first.** The original ISRO plan was not found (audit GAP-01), and every capability the
> directive gives Division A is specified inside the ORBITAL plan (audit F-1). This document
> therefore defines the A↔B relationship **between capabilities** (UADR-014). It holds under both
> readings of open question Q-01; §10 shows exactly what changes under each. **No A↔B interface is
> implemented** (all P); Division A's internal design is B.

---

## 1. Operating model: infrastructure as a service (UADR-015, Q-03)

| Division B, ORBITAL, provides | Division A, ISRO, provides |
|-------------------------------|----------------------------|
| The spaceport and launch complex as infrastructure (pads, assembly buildings, propellant farms, range systems) | Launch vehicles, launch campaigns and the launch decision |
| The ground network (ground stations, deep-space antennas, data relay) | Mission operations: commanding, health monitoring, anomaly response |
| Flight dynamics and mission-planning infrastructure | Mission design and mission directorship |
| Data centres and HPC | Science and mission data products |
| Test facilities and research laboratories as bookable services | Spacecraft and payload engineering |
| Orbital logistics and the infrastructure in orbit and on the Moon (stations, habitats, lunar and planetary infrastructure) | Crew and cargo transport flights, exploration missions |
| The central software platform | — |

Each provision is a **service agreement** (P) with a catalogue entry, service levels, a price list for
intercompany charging ([finance](../09_Finance_And_Resources/UNIFIED_FINANCE_AND_RESOURCE_SYSTEM.md) §5)
and a named owner on both sides. One spaceport and one ground network serve the group (directive
rule 5: no unnecessary duplicates).

## 2. Interim realisation (until Q-01)

Capabilities in Division A's scope are, today, specified only by ORBITAL units. They stay in Division
B ([organisation](../05_Executive_And_Organization/EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md) §7) and are
consumed by Division A's leadership (President and Space Mission Directors) through the interfaces
below. The interfaces do not change when the units move.

## 3. Division A → Division B

### IF-AB-01 Launch services

| Item | Specification |
|------|---------------|
| Purpose | Put ORBITAL-owned spacecraft, network satellites, station modules and lunar cargo into orbit |
| Provider capability (realised by) | Launch vehicle development and launch campaigns (`ORB-B`, `ORB-G`, interim) |
| Consumer | ORBITAL infrastructure programmes (`ORB-N`, `ORB-P`, `ORB-Q`, `ORB-R`; P) |
| Process | Launch request → manifest slot (with mass, orbit, window) → payload interface agreement → payload processing at the spaceport (IF-BA-06) → integrated launch campaign → launch → separation and early-orbit hand-over (IF-AB-02) |
| Data objects | `LaunchManifestEntry`, `PayloadInterfaceAgreement` (mechanical, electrical, data, environmental interfaces), `LaunchCampaign`, `LaunchResult` |
| Events | `isro.launch_manifest.updated.v1`, `isro.launch.campaign_completed.v1` |
| Engineering basis | `orbital-propulsion` staging and payload capacity (EV); fictional OLV-1 (500 kg payload) and OMV-2 (8,000 kg) example vehicles (EV, F). All Δv figures are ideal vacuum values; losses not modelled (ORBITAL's own limitation) |
| Service level (P) | Slot confirmation within 10 working days; manifest changes published within 1 hour |
| Approvals | Launch go/no-go is a human decision of Division A (RACI in the organisation document §8.2) |

### IF-AB-02 Mission operations for ORBITAL space assets

ORBITAL-owned spacecraft (network satellites, station modules, lunar relay) are operated by Division
A's mission operations teams under service agreements: commanding, health monitoring, anomaly
response, end-of-life disposal. Basis: `ORB-G1`, `ORB-G4` (interim). Data: `ServiceAgreement`,
`OperationsShift`, `SpacecraftStatus`. Event: `isro.spacecraft.status_changed.v1`. Approvals for
critical commands stay with the asset owner (Division B) and the CQSO where safety-critical.

### IF-AB-03 Mission data products

Telemetry archives, payload data, orbit-determination products (ephemerides) and space-weather data
(`ORB-E5`, interim) are published to the group data platform (SS-09). Each product carries
provenance; simulated data is always labelled simulated (ORBITAL brief §10: "clearly distinguish
simulated data from real external data"). Event: `isro.mission_data.product_available.v1`.

### IF-AB-04 Space transportation

Crew and cargo flights (`ORB-D1`, `ORB-D2` vehicles, interim) to stations, habitats and lunar
infrastructure, scheduled against Division B's orbital-logistics slots (IF-BA-04). Event:
`isro.transport.flight_scheduled.v1`.

### IF-AB-05 Exploration mission support

Lunar and planetary missions (ORBITAL brief §9: orbiters, landers, rovers, resource research) deliver
site surveys and precursor data for Division B's lunar and planetary infrastructure (`ORB-R`, P).
Event: `isro.exploration.survey_published.v1`.

## 4. Division B → Division A

### IF-BA-01 Mission planning infrastructure

| Item | Specification |
|------|---------------|
| Services | Orbit propagation (two-body and J2), Keplerian conversions, Hohmann transfers, ground tracks, conjunction screening (new), mission-planning workspaces |
| Basis | `orbital-mechanics`: 30 tests pass (EV), including propagation with RK4 and Dormand–Prince 5(4), frames (GMST, inertial to Earth-fixed, WGS-84). Conjunction screening and attitude simulation are not in the plan yet (P; ORBITAL brief §11 asks for attitude) |
| Limits (inherited) | Educational models, not certified; elliptic orbits only; precession, nutation and polar motion neglected (ORBITAL documentation) |
| Data / events | `OrbitState`, `ManoeuvrePlan`, `ConjunctionAlert`; `orbital.conjunction.alert_raised.v1` |

### IF-BA-02 Computational resources

HPC from Division B's data centres (`ORB-S`, `ORB-FAC-15`) for computational fluid dynamics,
structural and thermal analysis, trajectory optimisation, Monte Carlo dispersion analysis and science
data processing. Allocation by fair-share queues with programme priorities; every job is charged to a
programme cost object ([finance](../09_Finance_And_Resources/UNIFIED_FINANCE_AND_RESOURCE_SYSTEM.md) §5).
Event: `orbital.compute.allocation_granted.v1`. Depends on `orbital-compute` (DEP-018).

### IF-BA-03 Ground communications

| Item | Specification |
|------|---------------|
| Assets | Ground stations (`ORB-G3`), the Deep-Space Communication Centre (`ORB-FAC-13`, remote antenna site), network engineering (`ORB-P`, P) |
| Pass prediction (P) | Propagate the spacecraft with `orbital-mechanics` (EV), rotate to Earth-fixed with `frames` (EV), compute topocentric elevation and azimuth from the station's WGS-84 position (new function), apply the mask angle |
| Scheduling | Requests from mission operations; conflicts resolved by priority: crewed safety > launch and early orbit > spacecraft emergency > routine operations > science downlink (P) |
| Space-link protocols | CCSDS space packets for telemetry and telecommand (P, adaptor) |
| Data / events | `PassSchedule`, `LinkBudget`; `orbital.ground_pass.scheduled.v1` |
| Service level (P) | ≥ 99 % of scheduled passes delivered; schedule published 72 h ahead |

### IF-BA-04 Orbital logistics and simulation

Transport-slot planning to stations and lunar infrastructure; rendezvous and servicing planning;
federation scenarios combining launch, orbit, ground and logistics federates (`unte-federation`,
DEP-021). Event: `orbital.transport_slot.allocated.v1`.

### IF-BA-05 Research and engineering operations support

Bookable research and test facilities: propulsion research and test cells (`ORB-FAC-06`), materials
(`-07`), aerodynamics and wind tunnels (`-08`, currently "under maintenance" in the ORBITAL seed),
avionics and hardware-in-the-loop (`-09`), robotics (`-10`), testing facilities with static fire,
vibration, acoustic and thermal vacuum (`-16`); digital-engineering tools (`ORB-K6`). Event:
`orbital.facility_booking.confirmed.v1`.

### IF-BA-06 Spaceport and launch infrastructure

`ORB-FAC-20` Launch Infrastructure (Coastal Launch Complex, 120,000 m², launch pads, vehicle assembly
buildings and propellant farms; EV catalogue), maintained by `ORB-L2` and sold as a service by
`ORB-M` (P). Launch campaigns book pads, assembly bays, propellant services and range windows; the
asset registry (`orbital-infrastructure`, DEP-020) publishes availability. Event:
`orbital.asset.state_changed.v1`.

## 5. Mission control integration (directive Phase 5)

The Mission Control Centre (`ORB-FAC-11`) and Satellite Control Centre (`ORB-FAC-12`) become shared
operations facilities:

| Room / function | Operated by | Reads | Writes |
|-----------------|-------------|-------|--------|
| Flight control rooms | Division A mission operations | Telemetry streams, pass schedule, flight dynamics products | Telecommands (human-authorised), anomaly reports |
| Network operations | Division B (`ORB-P`) | Station status, link budgets | Pass schedule |
| Flight dynamics support | Division B (`ORB-G2`) | Tracking data | Orbit determination, manoeuvre plans, conjunction alerts |
| Launch control | Division A launch team at the spaceport, mirrored at `ORB-FAC-11` | Countdown, range status | Go/no-go (human) |
| Training and simulation | `ORB-FAC-19` (commissioning in the ORBITAL seed) | Federation scenarios | Training records |

The ORBITAL brief's mission-control dashboard (active missions, status, spacecraft position, orbital
information, telemetry, communication status, mission events, engineering alerts) is implemented
once on the platform and filtered by division and mission (P).

## 6. Division B's new infrastructure scope (GAP-12, Q-02)

| Directive item | Proposal (P) | Connection |
|----------------|--------------|-----------|
| Spaceports | `ORB-M` sells range time and payload processing to Division A and external customers | IF-BA-06, revenue stream "commercial launch and spaceport services" |
| Orbital transportation systems | `ORB-N` plans transport slots; vehicles built by `ORB-D1`/`D2` | IF-AB-04, IF-BA-04 |
| Satellite networks | `ORB-P` owns and operates constellations as networks | IF-AB-01 (deployment), IF-AB-02 (operations), IF-CB-03 (electronics) |
| Space stations | `ORB-Q` operates stations assembled from `ORB-D3` modules | IF-AB-04, IF-CB-04 |
| Lunar and planetary infrastructure | `ORB-R` surface power, communications, logistics, resource pilots | IF-AB-05, IF-CB-04 |
| HPC | `ORB-S` | IF-BA-02, IF-BC-01 |
| Space economy | `ORB-T` pricing, market simulation, commercial services | Finance revenue streams |

## 7. End-to-end workflow A: deploying a communications network (all P)

1. **Proposal.** `ORB-P` proposes a 24-satellite network (FICTIONAL). Approval follows ORBITAL's
   section-20 chain (CSO, CTO, CMOO, CMIO, CFO, CPSCO, CQSO, CEO, board) — EV logic — extended with
   the Chief Systems Architect and the supplying Division Presidents (P).
2. **Parts.** Avionics parts from Division C (IF-CA-01/02/04 for spacecraft; IF-CB-03 for ground
   terminals); genealogy recorded.
3. **Build.** Satellites built at `ORB-FAC-04`, integrated at `ORB-FAC-05`, tested at `ORB-FAC-16`
   (IF-BA-05 bookings).
4. **Launch.** Manifest slots and campaigns by Division A (IF-AB-01) at the spaceport (IF-BA-06).
5. **Operations.** Early-orbit hand-over, then routine operations by Division A under a service
   agreement (IF-AB-02), passes from the ground network (IF-BA-03), flight dynamics (IF-BA-01).
6. **Data and money.** Data products to the platform (IF-AB-03); intercompany charges for launch,
   operations, passes and parts; consolidation eliminates them at group level (IF-G-02).
7. **Dashboards.** Every step updates KPIs from stored data (IF-G-07).
8. **Safety.** If a part lot is held (UADR-013), affected satellites not yet launched are held
   automatically; launched ones get an operations advisory.

## 8. End-to-end workflow B: the ORBITAL brief's lunar programme, extended

The ORBITAL brief §20 defines the workflow for a new lunar exploration programme (CSO objectives →
CTO technical → CMOO operations → CMIO manufacturing → CFO budget → CPSCO procurement → CQSO quality
and safety → CEO review → board approval → directors execute → dashboards show progress). In the
unified group the same chain runs (EV routing logic), with three additions (P): Division C confirms
electronics capacity and qualification lead times (IF-CA-*), Division B confirms launch-complex,
ground-network and HPC capacity (IF-BA-*), and the Chief Systems Architect confirms the interfaces.

## 9. Software

| Capability | Crates | Status |
|-----------|--------|--------|
| Missions, launch, spacecraft, ground operations | `isro-missions`, `isro-launch`, `isro-spacecraft`, `isro-ground` | B |
| Mechanics, propulsion | `orbital-mechanics`, `orbital-propulsion` | EV |
| Infrastructure, network, compute, logistics, economy | `orbital-infrastructure`, `orbital-network`, `orbital-compute`, `orbital-logistics`, `orbital-economy` | P |
| Programmes, approvals, holds | `orbital-programmes`, `orbital-approvals` | EV (scoping P) |
| Federation | `unte-federation` | P |

## 10. What changes under each answer to Q-01

| | R1: a separate ISRO plan exists | R2: ORBITAL's agency organisation is the ISRO plan |
|-|---------------------------------|----------------------------------------------------|
| Division A organisation | From the ISRO plan | Built from `ORB-A`, `-B`, `-C`, `-D`, `-E`, `-G`, `-H` and their facilities (requires the owner's explicit approval because it splits the ORBITAL plan) |
| Division B | ORBITAL whole, plus infrastructure scope (§6) | ORBITAL's remaining units (`ORB-F`, `-I`, `-J`, `-K`, `-L`) plus `ORB-M` … `ORB-T` and the platform |
| Interfaces in this document | Unchanged | Unchanged |
| Capability allocation table | Rows marked A point to ISRO units | Rows marked A point to the moved ORBITAL units |
| Code | `isro-*` crates from the ISRO plan | `isro-*` crates seeded from the ORBITAL catalogue |

## 11. Implementation (roadmap Phase 5)

| WP | Deliverable | Acceptance | Blocked by |
|----|-------------|-----------|-----------|
| WP-5.1 | Satellite systems integration (`isro-spacecraft` ↔ `orbital-network`) | A spacecraft record gets passes and status end to end | DEP-001 |
| WP-5.2 | Mission control integration | Mission dashboard from stored data for a simulated mission | DEP-001 |
| WP-5.3 | Launch infrastructure integration | A campaign books pad and range; asset states shown in 3D | DEP-001, DEP-020 |
| WP-5.4 | Orbital logistics | Transport slots allocated for a station resupply scenario | DEP-021 |
| WP-5.5 | Data centres and HPC (`orbital-compute`) | Allocations charged to programmes; IF-BA-02 and IF-BC-01 contract tests | DEP-018 |
| WP-5.6 | Ground network (`orbital-network`) | Pass predictions agree with an independent propagator within an agreed tolerance | DEP-019 |
