# 03 · Factory Master Plan: VF-1 Virtual Semiconductor Campus

> **Provenance.** The campus is a **FICTIONAL** design created for this simulator. Its arrangement
> follows publicly documented fab-campus practice: ballroom cleanrooms with mini-environments,
> utilities next to the fab, hazardous yards downwind, and phased expansion
> (`FAB_CLEANROOM_DESIGN`, `ISO_14644_*` in [references](../data/references.json)). Dimensions and
> heights are **ESTIMATED** design values. Utility figures quoted below are **simulation outputs**
> at the reference scenario (3,000 wafer starts per day, about 90k per month), computed from
> estimated inputs. They are not data from any real facility.
>
> Source of truth: `data/campus_layout.json` and `data/fab_layout.json`. Drawings are regenerated
> with `python -m fabsim render-plan`.

## 1. Site overview

![VF-1 site plan](img/site_plan.svg)

| Item | Value |
|------|-------|
| Site extent | 1,500 m × 1,000 m (150 ha), origin at the south-west corner, x = east, y = north |
| Buildings and yards | 25 entries (production, back-end, labs, offices, utilities, hazmat, power, logistics, site) |
| Built footprint including utility yards (excluding parking and expansion pad) | ≈ 48 ha |
| Fab 1 footprint | 440 m × 220 m (9.7 ha), 30 m high |
| Classified (ISO 5–8) production area | ≈ 118,000 m² in 11 zones (Fab 1, Probe & Test, Assembly & Packaging) |
| Expansion | Fab 2 pad of equal size north of Fab 1, utilities stubbed from the CUB and pipe racks |
| Gates | Staff and visitor gate (south-west) separated from the truck and hazmat gate (south-east) |

## 2. Planning principles

| Principle | Application in VF-1 |
|-----------|--------------------|
| Short, protected material flow | A linear flow along the south side: **Fab 1 → (AMHS bridge) → Probe & Test → (AGV bridge) → Assembly & Packaging → (conveyor) → Warehouse → truck gate** |
| Utilities adjacent to the load | The CUB, cooling towers and UPW plant sit directly east of Fab 1 (pipe-rack runs of tens of metres) |
| Hazard segregation and wind | Prevailing wind (fictional) from the west. Bulk chemicals, specialty gas and silane, hazardous waste, wastewater, scrubbers and the generator plant are **downwind (east)** of the fab make-up-air intakes. Offices and labs are upwind (west). |
| Separate traffic | Staff use the west avenue and parking. Chemical, gas and logistics trucks use a dedicated route from the truck gate along the east side, with no crossing of personnel routes. |
| Vibration and EMI | The fab sits in the middle of the site, away from the perimeter road and the HV substation. Litho floor target VC-D (ESTIMATED, `VC_CRITERIA`). |
| Redundancy | Two HV feeders and four transformers (N-1 check), chillers N+1, diesel generators plus UPS for critical loads, two raw-water tanks |
| Expansion | A Fab 2 pad mirrors Fab 1; roads and pipe racks are already routed past it |
| Emergency response | On-site fire station and hazmat team; fire-water tank next to the utility core |

## 3. Building schedule

| ID | Building / yard | Category | Plan rect [x0, y0, x1, y1] (m) | Footprint | Height | Function |
|----|-----------------|----------|-------------------------------|-----------|--------|----------|
| FAB1 | Main semiconductor fabrication building | fab | 420, 420, 860, 640 | 96,800 m² | 30 m | Front-end fab: sub-fab, waffle slab, ballroom cleanroom, plenum, interstitial |
| FAB2_PAD | Fab 2 expansion pad | expansion | 420, 700, 860, 920 | 96,800 m² | pad | Future second module |
| GOWN | Personnel entry, gowning and air showers | support | 380, 490, 420, 570 | 3,200 m² | 18 m | Staged gowning into the cleanroom level |
| ENG | Engineering offices & Fab Operations Centre | office | 150, 480, 330, 580 | 18,000 m² | 24 m | MES, AMHS and facility monitoring: the Control Centre |
| QAFA | Quality, metrology & failure analysis labs | lab | 150, 610, 330, 690 | 14,400 m² | 18 m | Off-line metrology, physical FA, reliability |
| RND | R&D centre & pilot line | lab | 150, 730, 330, 900 | 30,600 m² | 22 m | Process development (ISO 5 bays) |
| ADMIN | Administration headquarters | office | 150, 300, 330, 420 | 21,600 m² | 28 m | Management, reception |
| TEST | Wafer probe & test | backend | 640, 300, 860, 390 | 19,800 m² | 18 m | Wafer sort (probers + ATE) |
| AP | Assembly & packaging | backend | 640, 160, 860, 270 | 24,200 m² | 20 m | Backgrind, dicing, flip-chip, moulding, final test, FVI |
| WH | Automated warehouse & logistics (AS/RS) | logistics | 900, 150, 1080, 260 | 19,800 m² | 30 m | Raw wafers, consumables, finished goods, docks |
| CUB | Central utility building | utility | 900, 440, 1040, 640 | 28,000 m² | 26 m | Chillers, PCW, boilers/heat recovery, CDA, house vacuum |
| CT | Cooling-tower yard | utility | 1060, 440, 1180, 640 | 24,000 m² | 14 m | 2 × 6 induced-draft cells |
| UPW | Ultrapure water plant | utility | 900, 300, 1060, 410 | 17,600 m² | 16 m | RO, EDI, UV-TOC, polishing loop, degas, UF |
| BCD | Bulk chemical storage & distribution | hazmat | 1110, 290, 1200, 400 | 9,900 m² | 12 m | Acids, bases, solvents, developer, slurries |
| SGAS | Specialty gas building & silane bunker | hazmat | 1240, 300, 1320, 380 | 6,400 m² | 10 m | Gas cabinets, bulk specialty gases |
| HAZW | Hazardous waste storage | hazmat | 1340, 300, 1430, 380 | 7,200 m² | 8 m | Segregated waste before off-site treatment |
| WWT | Wastewater treatment | utility (yard) | 1240, 440, 1460, 640 | 44,000 m² | 12 m | Fluoride, acid/alkali, CMP and ammonia streams; reclaim |
| BGAS | Bulk gas yard (N₂ ASU, O₂, Ar, H₂) | utility (yard) | 1240, 690, 1440, 800 | 22,000 m² | 12 m (ASU 40 m) | On-site nitrogen with liquid back-up |
| RAWW | Raw / industrial water | utility (yard) | 1240, 130, 1460, 260 | 28,600 m² | 10 m | Intake, clarification, storage tanks |
| GEN | Emergency generators & UPS | power | 1060, 840, 1180, 940 | 12,000 m² | 12 m | Life-safety and critical-load back-up |
| SUB | HV substation (GIS) & switchyard | power (yard) | 1300, 840, 1460, 970 | 20,800 m² | 12 m | Dual feeders, step-down transformers |
| FIRE | Fire station & emergency response | support | 900, 700, 1000, 780 | 8,000 m² | 10 m | Hazmat team, fire-water pumps |
| PARK, GATE_MAIN, GATE_TRUCK | Parking and gates | site | – | – | – | Access control |

Connections, all modelled and rendered: four bridges (ENG → gowning personnel bridge, Fab 1 → Probe
AMHS bridge, Probe → AP AGV bridge, AP → warehouse conveyor); eight pipe racks (CUB, main
chemical/gas/UPW/drain rack, UPW, BCD, WWT drains, bulk gas, condenser water, industrial water); and
eleven roads.

## 4. Fab 1: building section and cleanroom concept

### 4.1 Vertical section (ESTIMATED design levels)

```
 z (m)
 30.0 ┬──────────────────────────────────────────────── roof: MAUs, scrubbers + stacks, VOC oxidiser
      │  INTERSTITIAL / truss level (ducts, cable trays, MAU distribution)
 20.6 ┼────────────────────────────────────────────────
      │  SUPPLY PLENUM (pressurised, feeds the FFU ceiling)
 16.6 ┼═══ FFU / ULPA-HEPA ceiling grid ════════════════ ↓ unidirectional down-flow
      │  CLEANROOM - ballroom, tools + EFEM/load ports, OHT rail at +5.0 m above floor
  9.6 ┼─── raised floor ───────────────────────────────── ↓ return air
  9.0 ┼─── waffle slab (0.9 m deep, open cells)* ──────── ↓
  8.1 ┼────────────────────────────────────────────────  ↓ → side return chases ↑ to plenum
      │  SUB-FAB: vacuum pumps, local scrubbers, power distribution, PCW, chemical/gas laterals
  0.0 ┴────────────────────────────────────────────────
  *waffle depth and free area follow a published modelling study (FAB_CLEANROOM_DESIGN); ESTIMATED
```

### 4.2 Cleanroom concept

* **Ballroom with mini-environments.** Wafers travel only in sealed FOUPs (25-slot, SEMI E47.1) and
  are opened only inside tool EFEMs (mini-environments). The open room can therefore be held at
  **ISO 6**, with **ISO 5** in lithography, instead of the much stricter class at wafer level. This
  is the approach described in public fab design case studies (`FAB_CLEANROOM_DESIGN`).
* **Airflow.** FFUs push air through ULPA (litho) or HEPA filters down through the room, through the
  raised floor and waffle slab, into the sub-fab and side return chases, and back up to the supply
  plenum. Make-up air units on the roof replace exhaust air and keep the room pressurised.
* **Pressure cascade.** Set points relative to outdoors rise step by step along the personnel route:
  lobby 2.5 Pa → pre-gown 5 → gowning room 10 → air showers 12.5 → ballroom 15 → litho enclosure 20.
  The material route is dock 1 → airlock 10 → ballroom. The AMHS bridge (13) and the back-end
  cleanrooms (10, final test 5) complete the cascade. Steps of 2–5 Pa sit within the usual 5–20 Pa
  band between classes (`ISO_14644_4`). Doors open with the simulated traffic and the pressures dip
  for a moment; see [09](09_cleanroom_architecture.md) for the network model and the alarms.
* **Yellow-light lithography.** The litho zone is lit without short wavelengths, so resist is not
  exposed. It is rendered with amber ceiling panels.
* **Personnel and material entry.** Personnel enter from the gowning building (lobby, pre-gown,
  gowning room, two interlocked air-shower tunnels) through the west wall. Consumables and raw-wafer
  FOUPs enter through a material transfer airlock from the east receiving dock. Finished front-end
  lots leave through the enclosed AMHS bridge to Probe & Test (south wall).
* **Return path and sub-fab.** Return air passes through the perforated raised floor and the waffle
  slab into the sub-fab, then rises in the north and south return chases through 277 dry cooling coil
  modules into the supply plenum. Every front-end tool has its pumps, abatement, chillers and RF racks
  directly below it in the sub-fab, next to the PCW, UPW, CDA and N₂ mains and four exhaust duct
  banks. See [09](09_cleanroom_architecture.md) and the generated section drawing
  `img/fab1_section.svg`.

### 4.3 Zoning plan

![Fab 1 cleanroom plan](img/fab1_cleanroom_plan.svg)

| Zone | Rect (m) | Area | ISO class | FFU coverage / face velocity | FFUs | Filter | Recirculation | Tool groups (tools at reference scale) |
|------|----------|------|-----------|------------------------------|------|--------|---------------|----------------------------------------|
| Z_WET Wet clean | 428–500 × 536–632 | 6,912 m² | 6 | 35 % / 0.40 m/s | 1,680 | HEPA H14 | 968 m³/s | WET-SWC (30), SORT-MARK (2) |
| Z_DIFF Diffusion & thermal | 500–580 × 536–632 | 7,680 m² | 6 | 30 % / 0.40 | 1,520 | HEPA H14 | 875 m³/s | FUR-OX (28), FUR-LPCVD (8), RTP (13) |
| Z_IMP Ion implantation | 580–650 × 536–632 | 6,720 m² | 6 | 30 % / 0.40 | 1,360 | HEPA H14 | 783 m³/s | IMP-HC (10), IMP-MC (3) |
| Z_TF Thin film | 650–770 × 536–632 | 11,520 m² | 6 | 30 % / 0.40 | 2,400 | HEPA H14 | 1,382 m³/s | CVD-PE (9), CVD-MET (2), ALD (6), PVD (4), ECP (5) |
| Z_CMP Planarisation | 770–852 × 536–632 | 7,872 m² | 6 | 30 % / 0.40 | 1,600 | HEPA H14 | 922 m³/s | CMP-DIEL (6), CMP-METAL (14) |
| Z_LITHO Photolithography | 428–620 × 428–524 | 18,432 m² | **5** | 60 % / 0.45 | 7,680 | **ULPA U15** + AMC | 4,977 m³/s | LITHO-EUV (13), LITHO-ARFI (9), LITHO-KRF (15) |
| Z_ETCH Plasma etch & strip | 620–740 × 428–524 | 11,520 m² | 6 | 30 % / 0.40 | 2,400 | HEPA H14 | 1,382 m³/s | ETCH-COND (3), ETCH-DIEL (11), ASH (15) |
| Z_METRO Metrology & test | 740–852 × 428–524 | 10,752 m² | 6 | 35 % / 0.40 | 2,560 | HEPA H14 | 1,475 m³/s | MET-CD (7), MET-OVL (7), MET-FILM (2), INSP-DEF (7), WAT (5) |
| Z_PROBE Wafer sort (TEST) | 646–854 × 306–384 | 16,224 m² | 7 | 20 % / 0.35 | 2,210 | HEPA H14 | 1,114 m³/s | PROBE (12) |
| Z_ASSY Assembly (AP) | 646–750 × 166–264 | 10,192 m² | 7 | 20 % / 0.35 | 1,377 | HEPA H14 | 694 m³/s | GRIND (2), DICE (2), BOND (7), MOLD (3) |
| Z_FT Final test (AP) | 750–854 × 166–264 | 10,192 m² | 8 | 15 % / 0.30 | 972 | HEPA H14 | 420 m³/s | FT (7), FVI (2) |

Coverage, velocity, class allocation and filter choice are **ESTIMATED** design inputs. FFU counts
come from the generated FFU ceiling (whole 1.2 m strips; Phase 2), and airflows are the fan operating
points at design. Filter efficiencies (H14 ≥ 99.995 %, U15 ≥ 99.9995 %) are EN 1822 class
limits (`EN_1822`). In normal operation the simulated zone-average particle levels correspond to
about ISO 3.8–4.5, inside every zone's specification. This is a well-mixed indicator, not a
work-height measurement (see [05](05_simulation_and_engineering_models.md)).

**Tool layout.** Zones are filled with *aisle modules* (tools on both sides of an aisle with an
intrabay OHT loop, then a service chase) running perpendicular to the central interbay spine. Modules
are spread evenly, and the remaining floor is **tool move-in space** for capacity growth. At the
reference scale Fab 1 holds 234 tools, Probe & Test 12 and Assembly & Packaging 23, for **269 tools**
in total.

## 5. Automated material handling (AMHS)

| Element | Design |
|---------|--------|
| Interbay | Eastbound and westbound lanes along the spine (y = 528 / 532 m) joined at both ends, with crossovers every 40 m |
| Intrabay | One loop per aisle, branching from and merging into the interbay lane on its zone side; load-port nodes for every tool |
| Stockers | One per zone on the spine edge (11 in total, including the back-end AGV buffers) |
| Track | 5.0 km, 385 nodes, 426 directed edges (generated) |
| Vehicles | 160 OHT vehicles at 4 m/s cruise speed (ESTIMATED), 15 s hoist, 10 s lumped per-move overhead (SIMPLIFIED); about 27 % average utilisation at the reference scale |
| Inter-building | Enclosed AMHS bridge Fab 1 → Probe & Test (descends to the sort buffer); AGVs at 1.2 m/s between Probe & Test, Assembly & Packaging and the warehouse |
| Assignment | Nearest idle vehicle by rail distance; FIFO for waiting requests; no congestion model yet (Phase 5) |

## 6. Utilities and infrastructure

Figures are simulation outputs at the reference scenario, rounded and **driven by ESTIMATED inputs**
(`data/utilities.json`).

| System | Concept | Simulated operating point |
|--------|---------|---------------------------|
| Electrical | 2 × HV feeders (230 kV, FICTIONAL), 4 × 120 MVA transformers, MV campus ring, UPS for about 35 % critical load, diesel generators for life safety | ≈ 74 MW site load: tools ≈ 44 MW, chillers ≈ 7.6 MW, offices and labs 6 MW, CDA 3.5 MW, FFUs 2.3 MW, N₂ plant 2.3 MW, sub-fab pumps and abatement 2.8 MW. Transformers ≈ 17 % loaded, N-1 satisfied. |
| Cooling | 30 × 7 MW centrifugal chillers (COP 6, N+1), PCW at 18 °C, 12 cooling-tower cells | ≈ 46 MW cooling load, 8 chillers running; tower make-up ≈ 100 m³/h (evaporation ≈ 80 m³/h, blowdown ≈ 20 m³/h at 5 cycles of concentration) |
| HVAC / cleanroom | Rooftop MAUs (outdoor air = exhaust + pressurisation offset), process exhaust (acid, alkaline, VOC) with scrubbers and a VOC oxidiser, 26,146 FFUs | Outdoor air ≈ 190 m³/s; FFU power ≈ 2.3 MW; zones at 22.0 °C ± 0.05 K, 43 % RH, 10–14 Pa |
| Ultrapure water | Pretreatment → 2-pass RO → EDI → 185 nm UV-TOC → polishing loop → degasifier → UF (`UPW`) | ≈ 350 m³/h produced (capacity 1,600 m³/h); 18.2 MΩ·cm (REAL purity limit), TOC ≈ 0.5 ppb |
| Water / wastewater | Raw-water intake and tanks; reclaim of about 45 % of used rinse water; fluoride, acid/alkali and CMP streams to WWT | City-water intake ≈ 12,500 m³/day; reclaim ≈ 100 m³/h; wastewater ≈ 320 m³/h |
| Bulk gases | On-site ASU for N₂ (40,000 Nm³/h capacity) with LN₂ back-up; O₂, Ar, H₂ bulk | N₂ ≈ 9,100 Nm³/h (ASU ≈ 23 % loaded) |
| Specialty gases | Gas cabinets and bulk systems in a segregated building; silane bunker | Not yet consumption-modelled (Phase 6) |
| Chemicals | BCD tank farm with eight modelled chemicals, reorder points and truck lead times | ≈ 26,000 L/day; automatic truck deliveries logged as logistics events |
| CDA / vacuum | Compressed dry air plant, house vacuum; tool dry pumps in the sub-fab | Fixed loads (ESTIMATED) |
| Fire and life safety | Fire station, fire-water tank and pumps, hazmat team | Represented geometrically; incident scenarios in Phase 10 |

## 7. Flows

```mermaid
flowchart LR
  WH[Warehouse AS/RS] -- raw-wafer FOUPs --> AL[Fab 1 material airlock] --> FAB1[Fab 1 cleanroom<br/>163-step route]
  FAB1 -- AMHS bridge --> TEST[Probe & Test<br/>wafer sort]
  TEST -- packaged share --> AP[Assembly & Packaging<br/>grind, dice, bond, mould, FT, FVI]
  TEST -- tested wafers --> WH
  AP -- conveyor --> WH --> TRUCK[Truck gate]
  BCD[Bulk chemicals] -- pipe rack --> FAB1
  SGAS[Specialty gas] -- pipe rack --> FAB1
  BGAS[N2 / O2 / Ar / H2] -- pipe rack --> FAB1
  UPW[UPW plant] -- supply/return loop --> FAB1
  CUB[CUB: chillers, PCW, CDA] -- utility rack --> FAB1
  CUB -- condenser water --> CT[Cooling towers]
  FAB1 -- drains --> WWT[Wastewater treatment] -- reclaim --> UPW
  RAWW[Raw water] --> UPW
  RAWW --> CT
  SUB[HV substation] -- MV ring --> FAB1 & CUB & UPW & AP & TEST
  GEN[Generators + UPS] -. emergency .-> FAB1
  ENG[Engineering / FOC] -- personnel bridge --> GOWN[Gowning] --> FAB1
```

## 8. Phasing

1. **Phase 1 (this release):** full campus master plan, Fab 1 shell with interior zoning, back-end
   buildings, utility and hazmat yards, roads, racks and bridges in data and in 3D.
2. **Fab 1 ramp:** the tool sets grow with the start rate. The scenario parameter
   `wafer_starts_per_day` re-sizes and re-places the tools automatically.
3. **Fab 2:** a second fab module on the expansion pad, with shared utilities and an inter-fab
   AMHS link (roadmap Phase 5/6 stretch goal).
