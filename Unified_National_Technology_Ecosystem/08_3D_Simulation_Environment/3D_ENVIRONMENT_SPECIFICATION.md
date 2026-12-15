# 3D_ENVIRONMENT_SPECIFICATION

**Document ID:** UNTE-3D-001 · **Version:** 1.0 · **Date:** 2026-12-15 · **Owner:** Group CTO
Tags: **EV** existing verified · **ED** existing documented · **ES** stub · **P** proposed · **B** blocked · Provenance **R/E/S/F**

> **What exists.** One working 3D client: the Semiconductor plan's Three.js control centre for the
> VF-1 campus (EV per its own tests and screenshots; not rebuilt here). The ORBITAL brief requires a
> Bevy 3D campus (not started, ED). A separate Rust/Bevy 0.15 solar-system renderer exists on
> `claude/gracious-newton-g8flff` (not one of the three plans; reuse candidate). **The unified
> environment described here is P.**

---

## 1. Goals

1. **One world.** A user moves continuously from the group headquarters to a rocket factory, a fab
   cleanroom, a data centre, the launch pad and orbit, without leaving the application.
2. **Connected, not decorative.** Every building, machine, vehicle and person on screen is bound to a
   record in the platform and shows live (or simulated, and labelled so) state. The ORBITAL brief:
   "every interactive control must have a defined action"; "avoid static mock-ups presented as working
   systems".
3. **Follow the flow.** The signature interaction: follow a part from wafer start in Division C
   through packaging, logistics, satellite integration, launch and orbit, using the genealogy graph.

## 2. Technology (UADR-006)

| Concern | Choice | Reason |
|---------|--------|--------|
| Engine | **Bevy** (Rust, ECS), version pinned in WP-6.1 | Rust mandate; required by the ORBITAL brief; already used by the solar-system project (0.15) |
| Rendering | wgpu: Direct3D 12 or Vulkan on Windows 11; WebGPU in browsers, WebGL2 fallback | One codebase, native and web |
| In-world UI | `bevy_egui` (as in the solar-system project) for HUD and inspectors | Proven in the user's own codebase |
| Dashboards | Platform web UI (server-rendered, ORBITAL plan; Leptos or Dioxus as the ORBITAL brief suggests) embedded or linked | Data-dense UI belongs to the web layer (Semi doc 02 evaluation) |
| Assets | Blender → glTF 2.0; procedural fallback geometry | Semi doc 02 §7 asset conventions adopted unchanged |
| Kept clients | The Three.js VF-1 client stays as the reference implementation of the fab contract; the UE5 client of Semi ADR-004 remains optional (Q-11) | Directive: preserve existing features |

## 3. World model

### 3.1 Scales

| Scale | Extent | Example |
|-------|--------|---------|
| Corridor | Hundreds of km (F) | Sites linked by road, rail, sea and air (UA-06) |
| Site / campus | 1–10 km | VF-1: 1,500 m × 1,000 m (EV data) |
| Building | 10–500 m | `SEMI-FAB1` 440 m × 220 m × 30 m (EV data) |
| Room / zone | 1–200 m | `SEMI-Z_LITHO` 192 m × 96 m |
| Equipment | 0.1–20 m | Litho cell, stage welding fixture, antenna |
| Orbit | 10⁴–10⁸ m | LEO to lunar distance |
| Solar system | 10¹² m | Overview (solar-system renderer) |

### 3.2 Coordinates

* **Site frames:** metres, x east, y north, z up, origin at the site's south-west corner (Semi ADR-008,
  adopted for every site). Each site has a FICTIONAL WGS-84 anchor (latitude, longitude, height).
* **Globe:** site frame → ECEF via the anchor, using ORBITAL's WGS-84 conversions (`orbital-mechanics::frames`, EV).
* **Render frame:** Bevy is right-handed, Y up: `(X, Y, Z) = (x − cx, z, −(y − cy))`, the same mapping
  the VF-1 Three.js client uses, so VF-1 layout data imports without change.
* **Precision:** world positions kept in f64 with a floating origin (camera-relative rendering in
  grid cells) to avoid f32 jitter at corridor and orbital scales.
* **Orbits:** ECI states from `orbital-mechanics` (EV); rendered at true scale near a spacecraft and with
  a labelled, non-physical scale in overview views.

### 3.3 Streaming

The world is partitioned into cells per site; exteriors load by distance with LOD0–LOD2; interiors
load through portals when entered; equipment detail loads on approach. Target: 60 fps at campus
scale on the reference GPU (the VF-1 NFR, extended to every site).

## 4. Navigation and modes

| Navigation | Behaviour |
|-----------|-----------|
| World map | All sites on the corridor map; click to fly |
| Fly-to and orbit camera | Damped orbit camera (as in the solar-system project) |
| Walk | W/A/S/D, drag to look, Shift to run, Esc to leave (VF-1 client controls, EV) |
| Cutaway | Building shells cut away to show interiors (VF-1, EV) |
| Follow | Follow a lot, FOUP, part, vehicle, launch vehicle or spacecraft (VF-1 follow-a-lot, EV, generalised) |
| Follow the flow | Camera tour along a genealogy path across sites (P) |

Operating modes generalise VF-1's five modes (EV) to the ecosystem:

| Mode | VF-1 origin | Ecosystem meaning |
|------|-------------|-------------------|
| 1 Exploration | Exploration | Any site, building, room |
| 2 Production | Manufacturing | Fab, rocket and satellite lines, packaging |
| 3 Engineering | Engineering | Inspect any equipment with provenance-badged parameters |
| 4 Operations | Factory Operations | Fab, launch complex, ground network, data centre operations (commands require permissions, human approval where applicable) |
| 5 Digital Twin | Digital Twin | KPI walls and live charts for any site |
| 6 Mission (new) | — | Mission control view, passes, orbits |
| 7 Executive (new) | — | Group and division dashboards in the boardroom |

Visual modes **Normal / Technical / Engineering** (VF-1, EV) apply everywhere; a day/night cycle uses
the sun position (VF-1 `core.simtime`, EV).

## 5. The fifteen environments

| ID | Environment (directive) | Facilities | Layout source | Status |
|----|------------------------|------------|---------------|--------|
| ENV-01 | Space agency headquarters | `ORB-FAC-01` Main Headquarters, 42,000 m², Central Campus (interim, Q-01); Division A HQ when its plan arrives | Area and zone EV; floor plan P | P / B |
| ENV-02 | Executive offices | Group HQ (P); `ORB-FAC-02` Executive Administration Building, 18,500 m²; VF-1 `ADMIN`, 21,600 m² | ORBITAL and VF-1 data | P |
| ENV-03 | Research and development facilities | `ORB-FAC-06` Propulsion Research Centre, `-07` Materials, `-08` Aerodynamics (under maintenance in seed), `-10` Robotics, `-14` Scientific Research Campus; VF-1 `RND`, 30,600 m² | Data EV; interiors P | P |
| ENV-04 | Rocket manufacturing complexes | `ORB-FAC-03` Rocket Manufacturing Complex, 96,000 m², Industrial Zone | Area EV; lines P | P |
| ENV-05 | Satellite manufacturing facilities | `ORB-FAC-04` Satellite Manufacturing Complex, 54,000 m²; `-05` Spacecraft Integration Facility, 38,000 m² | Area EV; halls P | P |
| ENV-06 | Launch facilities | `ORB-FAC-20` Launch Infrastructure, 120,000 m², Coastal Launch Complex | Area EV; pads P | P |
| ENV-07 | Mission control centres | `ORB-FAC-11` Mission Control, 15,000 m²; `-12` Satellite Control, 12,000 m²; `-13` Deep-Space Communication Centre, 6,400 m²; `-19` Training and Simulation, 13,500 m² | Area EV; rooms P | P |
| ENV-08 | Semiconductor fabrication factories | VF-1 campus: `SEMI-FAB1` (six levels), `FAB2_PAD`, 25 buildings and yards | **EV data and EV Three.js scene** | P (port) |
| ENV-09 | Cleanrooms | 11 classified zones ISO 5–8, `GOWN` gowning building, airlocks | **EV data** | P (port) |
| ENV-10 | Lithography research laboratories | New lab in `RND` (P); production `SEMI-Z_LITHO` (EV) | P / EV | P |
| ENV-11 | Wafer processing facilities | `SEMI-FAB1` zones: wet, diffusion and thermal, implant, thin film, CMP, etch, metrology | **EV data** | P (port) |
| ENV-12 | Chip packaging and testing facilities | `SEMI-TEST`, 19,800 m²; `SEMI-AP`, 24,200 m²; new advanced packaging, space-grade screening and radiation laboratory (P) | EV / P | P |
| ENV-13 | Data centres | `ORB-FAC-15` Data Centre, 8,800 m²; new HPC halls (`ORB-S`, P) | Area EV; halls P | P |
| ENV-14 | Advanced engineering laboratories | `ORB-FAC-09` Avionics Laboratory, 7,200 m²; `-16` Testing Facilities, 48,000 m²; VF-1 `QAFA`, 14,400 m² | Area EV; interiors P | P |
| ENV-15 | Logistics and transportation infrastructure | `ORB-FAC-18` Logistics and Warehouse Complex, 72,000 m²; VF-1 `WH` (AS/RS); VF-1 AMHS (5 km OHT, 160 vehicles; EV); corridor road, rail, port and airfield (P) | EV / P | P |
| ENV-S | Orbital segment (addition) | Constellations, stations, lunar infrastructure; solar-system overview | Reuse of the Bevy solar-system code (P) | P |

Floor areas are from ORBITAL's facility catalogue and VF-1's building schedule (both FICTIONAL
designs). Interiors marked P are designed in WP-6.3 to WP-6.6; until then each building renders as a
procedural shell with its correct footprint and its live status.

### 5.1 Content of each environment

For each environment the spec fixes six things. Items marked EV already exist in the VF-1 client or
data; all other items are P.

**ENV-01 Space agency headquarters.** *Layout:* lobby, operations briefing hall, department floors per
ORBITAL department, archives. *Equipment:* video walls bound to the CEO dashboard. *Workflows:*
programme review meetings (ORBITAL governance meeting model). *Personnel:* executive and department
staff from the workforce model. *Operational information:* active programmes, pending decisions,
critical risks (ORBITAL KPIs `org.*`).

**ENV-02 Executive offices.** *Layout:* boardroom, executive suites per office, committee rooms.
*Equipment:* in-room dashboards per executive office (each of the 19 group offices and ORBITAL's 18).
*Workflows:* board meetings, votes and resolutions replayed from governance records (EV logic).
*Operational information:* the office's KPI set ([organisation](../05_Executive_And_Organization/EXECUTIVE_AND_ORGANIZATION_STRUCTURE.md) §4).

**ENV-03 R&D facilities.** *Layout:* laboratories per ORBITAL division (F1–F7) and VF-1 pilot line.
*Equipment:* propulsion test cells, wind tunnels (FAC-08 shown "under maintenance" from its seed
status), robotics arenas, pilot-line tools. *Workflows:* laboratory bookings (IF-BA-05), TRL
progression. *Information:* project TRL, booking calendar.

**ENV-04 Rocket manufacturing complexes.** *Layout:* stage production lines (`ORB-H1`), materials
processing (`H4`), precision machining (`H5`), assembly and integration (`H6`), automation (`H7`).
*Machinery:* welding and machining cells, composite curing, stage integration fixtures, overhead
cranes (generic representations, ESTIMATED). *Workflows:* work orders and travellers
(`unte-manufacturing`). *Information:* work-order progress, equipment states.

**ENV-05 Satellite manufacturing facilities.** *Layout:* bus and payload production (`ORB-H2`),
cleanroom integration halls (`ORB-FAC-05`). *Equipment:* integration stands, ground support equipment.
*Workflows:* the ORBITAL brief's 13-stage satellite life cycle (requirements → … → end of life).
*Cleanroom state:* particle class and pressure computed with the VF-1 cleanroom models (EV models,
reused). *Information:* spacecraft build status, parts genealogy.

**ENV-06 Launch facilities.** *Layout:* pads, vehicle assembly buildings, propellant farms, range
control. *Workflows:* launch campaign (stacking, payload mate, roll-out, countdown, launch) driven by
the launch federate; ascent visualised from `orbital-propulsion` staging (ideal Δv; labelled as an
educational approximation). *Information:* campaign timeline, range status, go/no-go board (human
decisions only).

**ENV-07 Mission control centres.** *Layout:* flight control rooms, network operations, flight
dynamics, training simulators. *Equipment:* consoles bound to telemetry topics; antennas at
`ORB-FAC-13` point along computed pass tracks. *Workflows:* passes, anomaly handling.
*Information:* the ORBITAL brief's mission dashboard fields.

**ENV-08 Semiconductor fabrication factories.** *Layout:* the VF-1 campus and Fab 1 six-level section
(sub-fab → waffle slab → ballroom cleanroom → plenum → interstitial), EV data. *Machinery:* 269 tools
of 32 types placed procedurally (EV), OHT vehicles, stockers, AGVs (EV). *Workflows:* the 163-step
route, dispatching, PM and repairs (EV simulation). *Information:* VF-1 KPI wall (EV).

**ENV-09 Cleanrooms.** ISO 5 litho with yellow light and ISO 6–8 zones, FFU ceilings, raised floor,
airlocks, gowning sequence through `GOWN` (EV data). Technical view shows schematic airflow and ISO
class colouring (EV). Live zone temperature, humidity, pressure and particle class (EV models).

**ENV-10 Lithography research laboratories.** *Layout:* new research bay in `RND` (P) next to the
pilot line. *Equipment:* ArF immersion research cell, e-beam writer, CD-SEM, AFM (P). *Workflows:*
engineering lots, computational lithography jobs on Division B HPC (IF-BC-01).

**ENV-11 Wafer processing facilities.** The eight Fab 1 zones with their tool groups (EV): wet clean,
diffusion and thermal, implantation, thin film, CMP, photolithography, etch and strip, metrology.
*Workflows:* follow a lot through its 163 steps with litho sub-stage times (EV).

**ENV-12 Chip packaging and testing.** Probe and test (`TEST`), assembly and packaging (`AP`, EV);
advanced packaging line, space-grade screening (burn-in, PIND, radiography, hermeticity) and the
radiation laboratory (P). *Information:* lot genealogy, screening yield, certificates.

**ENV-13 Data centres.** *Layout:* white space with racks, cooling (CRAH or liquid cooling
distribution), electrical rooms (UPS, switchgear), generators. *Workflows:* job queues and
allocations (`orbital-compute`). *Information:* IT load, power, cooling, utilisation by division
(data-centre federate).

**ENV-14 Advanced engineering laboratories.** Hardware-in-the-loop avionics benches (`ORB-FAC-09`),
environmental test (thermal vacuum, vibration, acoustic, static fire at `ORB-FAC-16`), failure
analysis (VF-1 `QAFA`). *Workflows:* test campaigns and bookings (IF-BA-05).

**ENV-15 Logistics and transportation.** Warehouses (`ORB-FAC-18`, VF-1 `WH`), bonded stores for
space-grade parts, the corridor network with trucks, rail, special transporters for rocket stages and
port facilities (P). Inside the fab, the AMHS (EV). *Information:* shipments, inventory, transit
times (logistics federate).

## 6. People

* Personas come from the workforce model (`unte-workforce`): role, certifications, shift. All
  FICTIONAL; no real person is represented.
* Behaviours per environment: gowning and cleanroom movement, shift handover, launch-campaign
  positions, control-room staffing, laboratory work.
* Rendering: instanced, animated crowds; counts follow the workforce data, never hard-coded.
* The VF-1 plan's assumption A4 ("operators always available") is replaced by the shift model when
  personnel simulation is enabled (Phase 6), and the fab federate then sees operator availability.

## 7. Machinery and equipment assets

| Rule | Source |
|------|--------|
| One asset per equipment type id (e.g. `LITHO-EUV.glb`), LOD0–LOD2 | Semi doc 02 §7 (adopted) |
| Pivot at footprint centre, floor level; load-port side faces +X | Semi doc 02 §7 |
| PBR metal-roughness; colour coding as a runtime parameter | Semi doc 02 §7 |
| Named sub-components (doors, robots, platens, chambers) for interaction | Semi Phase 3 plan |
| Procedural fallback for every type until its asset exists | VF-1 client practice (EV) |
| Space-hardware assets (stages, satellites, pads, antennas) follow the same rules, ids from the platform's item and asset registries | P |

## 8. Binding to the platform

Every entity carries a `TwinBinding`:

```rust
pub struct TwinBinding {
    pub entity: Uuid,                 // platform id (deterministic for VF-1 codes, UADR-012)
    pub code: QualifiedCode,          // e.g. "SEMI-LITHO-EUV-07", "ORB-FAC-11"
    pub telemetry_topics: Vec<String>,// e.g. "semi.fab1.tools", "orbital.dc1.power"
    pub kpis: Vec<KpiCode>,
    pub provenance: ProvenanceClass,  // shown as a badge, as in the VF-1 inspector
    pub simulated: bool,              // always shown when the state comes from a simulation
}
```

The client subscribes to the unified telemetry channel (`/ws/v1/telemetry?topics=…`) and to the VF-1
contract v1 for the fab (unchanged). Commands go through REST with the user's permissions; the client
never changes state locally (Semi doc 08 §5 rule, adopted).

## 9. Acceptance tests (P)

| Test | Pass condition |
|------|----------------|
| Orientation | North arrow and the yellow-light litho zone appear where the VF-1 SVG plan shows them (the VF-1 UE5 acceptance test, adopted) |
| Fab parity | Every feature of the VF-1 Three.js client (five modes, cutaway, walk, follow-a-lot, airflow view, day/night) works in the Bevy client against the same contract |
| No hard-coded values | Every number on screen traces to a stored record, a telemetry topic or a model with a card |
| Follow the flow | A scenario part is followed from wafer start to a spacecraft in orbit across at least four sites |
| Performance | 60 fps at campus scale on the reference GPU; interior load under 2 s |
| Simulated data labelling | Every simulated value shows a simulated marker |

## 10. Implementation (roadmap Phase 6)

| WP | Deliverable |
|----|-------------|
| WP-6.1 | `unte-twin` skeleton: Bevy app, world cells, floating origin, site anchors, navigation |
| WP-6.2 | VF-1 campus from master data, parity with the Three.js client |
| WP-6.3 | ORBITAL campus: 20 facilities with correct areas, zones and status |
| WP-6.4 | Orbital segment reusing the solar-system renderer |
| WP-6.5 | Workflows and personnel |
| WP-6.6 | Asset pipeline and first assets (litho cell, cluster tool, launch pad, antenna) |
| WP-6.7 | Live states through the federation (all environments) |
| WP-6.8 | Rust fab service (port stages S4–S5) behind the same client |
