# 05 · Simulation and Engineering Models

This document states every model in the foundation release: its equation, where its constants come
from (provenance), what it simplifies, and how it is verified. Wherever full physics such as CFD or
TCAD would be too expensive, a simplified numerical model is used and its assumptions are listed in
the **assumptions register** (section 8).

## 1. Discrete-event simulation (DES) framework

| Aspect | Implementation |
|--------|----------------|
| Time | Continuous simulated seconds (float) from 0, mapped to a UTC calendar epoch (`scenario.json`) |
| Event list | Binary heap of (time, sequence, event). Same-time events run in scheduling order, so runs are deterministic. |
| Cancellation | Lazy: the flagged event is skipped when popped |
| Randomness | Independent named streams seeded by CRC32(name) ⊕ seed (`failures`, `quality`, `sampling`, `release`, `facility`, `initial_wip`) |
| Initial state | Steady-state estimate: lots spread along the route by step time × (1 + u/(1−u)), the planned queueing factor, followed by an 8-day warm-up. KPI windows are kept across warm-up; cumulative counters and history are reset. |
| Reference scale | 3,000 wafer starts per day (125 lots per day), 269 tools, 160 OHT vehicles, about 50,000 events per simulated day, about 1 s CPU per simulated day |

## 2. Factory dynamics

### 2.1 Lots and the MES

* **Release.** One lot (25 wafers, SEMI E47.1 FOUP) every 86,400 / (starts ÷ 25) s at the material
  airlock. Product is drawn by mix, 2 % of lots are hot (FICTIONAL), and the on-site packaging
  share is drawn per product.
* **Due date.** Release time + 3.0 × raw process time through sort (ESTIMATED, `FACTORY_PHYSICS`).
* **Dispatching** (`fab/dispatch.py`). Hot lots go first, then the configured rule:
  FIFO (queue entry time), EDD (due date), SPT (step time), or
  **CR = (due − now) / remaining raw process time** (default).
* **Setups.** Litho reticle change (180–300 s) and implant beam tune (900 s) are SEMI E10 *setup*,
  i.e. scheduled downtime. Dispatch looks ahead 12 lots for one matching the tool's current setup
  family (SIMPLIFIED setup avoidance).
* **Batching** (furnaces, up to 6 lots of the same recipe): *full batch first*. A partial batch of at
  least 2 lots starts after the oldest lot has waited 90 min; any batch starts after 180 min; hot lots
  start immediately.
* **Direct delivery.** If the next tool group has an idle tool and an empty queue, the lot goes
  straight to that tool. Otherwise it goes to the group's stocker.
* **Sampling.** Metrology and inspection steps with sampling < 1 are skipped by a Bernoulli draw per lot.

### 2.2 Equipment: SEMI E10 states

```mermaid
stateDiagram-v2
  [*] --> SBY
  SBY --> PRD: lot(s) arrive, no setup needed
  SBY --> SDT: setup (reticle / beam tune)
  SDT --> PRD: setup done
  PRD --> SBY: run complete
  SBY --> SDT: PM due (time-based)
  SDT --> ENG: PM done → qualification
  ENG --> SBY: qualified
  PRD --> UDT: failure (run interrupted, remaining time kept)
  SBY --> UDT: failure / excursion investigation / operator take-down
  UDT --> PRD: repaired, resume interrupted run
  UDT --> SBY: repaired
```

* **Failures.** Exponential time to failure with mean MTBF (calendar time while up). Repair time is
  exponential with mean MTTR (SIMPLIFIED: real repair-time distributions are skewed, often lognormal).
  A run interrupted by a failure resumes after repair for its remaining time.
* **Preventive maintenance.** Due every `pm_interval_h` since the last PM end. Duration is uniform
  0.85–1.25 × nominal, followed by `qual_h` in ENG. PM ages are staggered at start.
* **Time-in-state accounting.** Accumulated per tool. Utilisation = PRD / calendar, availability =
  (PRD + SBY + ENG) / calendar (E10 uptime, `SEMI_E10`).
* **Availability estimate** used in planning:
  `A = 1 − MTTR/(MTBF+MTTR) − (PM + qual)/(PM interval + PM + qual)`.

### 2.3 AMHS

* **OHT.** Directed rail graph (5.0 km). Each move is served by the nearest idle vehicle, searched over
  key nodes in order of rail distance to the pick-up point (reverse Dijkstra, cached).
  Move timetable: t0 assign → t1 arrive at pick-up (empty travel) → t2 hoist done → t3 arrive at
  drop-off (loaded travel) → t4 hoist done. Travel = length / 4 m/s + 10 s lumped overhead;
  hoist = 15 s (ESTIMATED). There is **no blocking or congestion** model (SIMPLIFIED; Phase 5).
* **AGV.** Counted fleet of 24 on straight polylines through building corridors and bridges, 1.2 m/s,
  60 s handling.
* Clients animate vehicles and FOUPs from the timetable, so there is no per-tick position traffic.

### 2.4 Capacity planning (`process/capacity.py`)

```
load_g    = Σ_steps on g  lots/day × P(visit) × [ t_step (+ setup allowance) | t_batch / (0.75·max_batch) ]
tools_g   = max(2, ⌈ load_g / (86,400 · A_g · u_target,g) ⌉)
setup allowance = setup_s × 0.5 × (1 − 1/F_g)        (F_g = distinct setup families on g)
```

## 3. Process models

| Model | Equation | Constants and provenance | Simplifications |
|-------|----------|--------------------------|-----------------|
| **Thermal oxidation** (Deal-Grove) | x² + A·x = B·(t + τ); B = C₁e^(−E₁/kT); B/A = C₂e^(−E₂/kT); τ = (xᵢ² + A·xᵢ)/B | (111) Si, 1 atm: dry C₁ = 7.72e2 µm²/h, E₁ = 1.23 eV, C₂ = 6.23e6 µm/h, E₂ = 2.0 eV; wet C₁ = 3.86e2, E₁ = 0.78, C₂ = 1.63e8, E₂ = 2.05; C₂ ÷ 1.68 for (100); dry xᵢ = 25 nm. **REAL** (`DEAL_GROVE`) | No partial-pressure correction for steam; thin dry oxides below 25 nm use xᵢ = 0, which over-estimates time; a Massoud thin-oxide term is planned |
| **Furnace cycle** | t = load/unload + ΔT/ramp↑ + stabilise + t_process + purge + ΔT/ramp↓ | Ramps and handling **ESTIMATED** | Linear ramps, no ramp-phase oxidation |
| **Lithography** | CD = k₁λ/NA; DOF = k₂λ/NA²; t_lot = overhead + latency + n·3600/wph | λ = 13.5 / 193 / 248 nm and NA 0.33 / 1.35 **REAL** (`ASML_OPTICS`); k₁, k₂, wph **ESTIMATED** | Throughput independent of dose and field count |
| **Ion implantation** | t = n·q·Φ·A / (I_beam·η) | q (CODATA), 300 mm wafer area **REAL**; beam currents **ESTIMATED**; η = 0.6 **SIMPLIFIED** | No beam-current dependence on energy or species |
| **Dopant thermal budget** | D = D₀e^(−Eₐ/kT), L = 2√(∫D dt) | Arrhenius form **REAL**; D₀ **ESTIMATED** (published prefactors differ by charge-state model) | For relative comparisons only (spike vs furnace) |
| **CMP** (Preston) | MRR = k_p·P·V; t = removal / MRR; multi-platen pipeline | Form **REAL** (`PRESTON`); k_p **ESTIMATED** to give 250 nm/min (oxide), 350 nm/min (Cu) | Linear P·V; no pattern-density dishing or erosion yet |
| **Deposition / etch / ALD** | t = thickness ÷ rate (ALD: ⌈thickness/GPC⌉ × cycle); chambers in parallel: ⌈n/chambers⌉ × (t + overhead) | Rates **ESTIMATED** | Uniform rates, no loading effects |
| **Load-lock pump-down** | t = (V/S)·ln(P₀/P₁) | Form **REAL** (`VACUUM_PUMPDOWN`); V, S **ESTIMATED** | Outgassing neglected (lower bound) |
| **RTP** | t = handling + ΔT/ramp↑ + soak + ΔT/cool | **ESTIMATED** | Linear ramps |
| **Probe / dicing** | Touchdowns = ⌈gross dies / sites⌉; street length ≈ 2πR²/pitch | Gross dies per wafer formula **REAL** (`DIES_PER_WAFER`); test times **ESTIMATED** | Square dies |

## 4. Quality and yield models

| Element | Model |
|---------|-------|
| Defect adders | Each processed lot gains `adder_cm2 × (1 + drift_k · min(h_since_PM / PM_interval, 2)) × (25 if excursion)`. Adders, drift and multiplier are ESTIMATED or SIMPLIFIED. |
| Inspection UCL | Measured = accumulated adders since the lot's previous inspection × lognormal(0, 0.15). Alarm if > 2.2 × the nominal adders for the steps the lot actually ran. |
| SPC | Shewhart chart per measurement recipe; rule 1 and rule 2 (Western Electric); OOS → rework or hold |
| Die yield | Negative binomial **Y = (1 + A·D/α)^(−α)** (`YIELD_MODELS`), D = the lot's accumulated defect density |
| Gross dies | **N = π(d/2)²/S − πd/√(2S)**, d = 294 mm after 3 mm edge exclusion |
| Line yield | 1 − scrapped / started wafers (breakage per step, WAT parametric failures) |

## 5. Facility and utility models (`fab/utilities.py`)

Evaluated every 300 s of simulated time.

| System | Model | Provenance |
|--------|-------|------------|
| Tool power | Idle in SBY; run in PRD; idle + 0.8·(run − idle) in ENG; 0.6 × idle in SDT; 0.5 × idle in UDT | ESTIMATED / SIMPLIFIED |
| Sub-fab | Per tool: dry pumps (4 kW, 60 % when not processing), abatement by type, chillers, RF racks, EUV source auxiliaries, from the tool type's support-unit list | ESTIMATED |
| Electrical total | Tools + sub-fab + FFUs + MAU fans + exhaust fans + chillers + pumps + tower fans + UPW + WWT + N₂ ASU + CDA + house vacuum + lighting + heating/humidification + offices. MVA = MW / PF; transformer loading; N-1 check. | ESTIMATED inputs |
| Fan power | P = Q·Δp / η (MAU, exhaust, FFUs); FFU flow and pressure from fan curves solved against the system curves (Phase 2, [09](09_cleanroom_architecture.md)) | REAL relations, ESTIMATED inputs |
| Cooling | Load = 0.9 × (tools + sub-fab) + FFUs + lighting + MAU fans + people + outdoor-air sensible cooling + MAU dehumidification; chillers staged ⌈load/(0.9·cap)⌉, N+1 check; P = load/COP | SIMPLIFIED |
| Cooling tower | E = Q/h_fg; B = E/(COC − 1) − D; M = E + B + D | REAL balance (`COOLING_TOWER_BALANCE`), h_fg ≈ 2.43 MJ/kg |
| Outdoor climate | T_out = mean + seasonal·cos(2π(doy − 200)/365) + diurnal·cos(2π(h − 15)/24) | FICTIONAL climate |
| Cleanroom airflow | Generated FFU ceiling (1.2 m modules in strips); quadratic fan curves against filter (linear), raised floor and waffle slab (orifice on the open area), shared sub-fab / chase / dry-coil return; FFU failures and repairs | Relations REAL; curve shape SIMPLIFIED; design values ESTIMATED |
| Cleanroom particles | Well-mixed balance: C = (G + Q_oa(1 − η_oa)C_out) / (Q_r·η + Q_oa) with the live recirculation and occupancy; class N = log₁₀C + 2.08·log₁₀(D/0.1) | ISO formula REAL (`ISO_14644_1`); filter classes REAL (`EN_1822`); emissions ESTIMATED; well-mixed SIMPLIFIED |
| Pressurisation | Multizone power-law network Q = C·Δpⁿ (12 spaces, envelope cracks n = 0.65, doors and openings n = 0.5), Newton-Raphson; make-up air set for the set points with doors closed; doors sampled from personnel, material and lot traffic; alarms with a 120 s delay | Method REAL (`AIRFLOW_NETWORK`, `ORIFICE_LEAKAGE`); leakage and set points ESTIMATED; instantaneous door states SIMPLIFIED |
| Humidity | Moisture balance per building air system; MAU dew-point control with latent feed-forward; Magnus psychrometrics; dehumidification to the chillers, adiabatic humidification to the heating plant | Relations REAL (`PSYCHROMETRICS`); control SIMPLIFIED; outdoor RH FICTIONAL |
| Personnel | Two 12 h shifts, head-counts per building, gowning transits with a shift-change surge, 75 W / 55 W per person | ESTIMATED; schedule FICTIONAL |
| Certification | ISO 14644-1:2015 Annex A sampling plan and acceptance; simulated counts (lognormal spatial factor, Poisson) | Procedure REAL (`ISO_14644_1`); counts SIMPLIFIED |
| Zone temperature | C·dT/dt = Q_air − ρc_p·Q_r·(T − T_supply); PI supply-air control with a lagged feed-forward; explicit Euler sub-stepping | SIMPLIFIED lumped model |
| UPW | Production = used + baseline; feed = production / 0.70 recovery; resistivity 18.2 MΩ·cm with a slight degradation near capacity; TOC | Purity limit REAL (`UPW`); recovery, kWh/m³ ESTIMATED |
| Water balance | City water = UPW feed + tower make-up + domestic − reclaim (45 % of used UPW) | ESTIMATED |
| Gases | N₂ = baseline purge + per-wafer use; ASU kWh/Nm³ | ESTIMATED |
| Chemicals | Tank level −= use; reorder below 30–40 % → truck delivery after lead time → refill (logistics event) | ESTIMATED; prices FICTIONAL |
| Cost | Utilities + tool depreciation (5 y) + facility depreciation (15 y) + maintenance (6 %/y of tool capital) + labour + raw wafers | FICTIONAL demonstration economics |

## 6. KPI definitions

| KPI | Definition |
|-----|------------|
| WIP | Active lots and wafers (front-end, sort, back-end) |
| Fab outs / day | Wafers completing WAT over the trailing 24 h |
| Moves / day | Wafer-steps completed over the trailing 24 h |
| Cycle time | Release → fab out, mean of the last 200 lots (initial-WIP lots excluded); days per mask layer = CT / 15 |
| X-factor | CT / raw process time |
| Little's law | Predicted WIP = throughput (lots/day) × CT, compared with actual front-end WIP |
| Utilisation, availability | E10 fractions over the 15-min sample window, averaged over Fab 1 tools |
| OEE (simplified) | availability × (PRD / up time) × line yield. Note: SEMI E79 defines OEE in more detail. |
| Bottleneck score | utilisation + 0.05 × average queue wait (h), per tool group |
| Die / line / final-test yield | Section 4 |
| Schedule attainment | Fab outs per day / wafer starts per day |
| Cost per wafer | Daily cost / fab outs per day (FICTIONAL) |

## 7. Verification and validation

**Unit verification against published values** (`tests/test_physics.py`):

* ISO 14644-1 table values for classes 1–8 reproduced exactly (e.g. ISO 5 at 0.5 µm = 3,520 /m³).
* Rayleigh: EUV k₁ = 0.25 → 10.2 nm; High-NA k₁ = 0.325 → 8.0 nm; ArFi k₁ = 0.25 → 35.7 nm.
* Deal-Grove: the inverse is consistent with the forward model; linear and parabolic limits; 1 h at
  1000 °C gives about 58 nm dry and 388 nm wet on (100). These sit in the range of textbook
  oxidation charts (tolerance band in the test).
* Implant charge counting, Preston, pump-down, cooling-tower balance, orifice round trip, fan law,
  negative-binomial → Poisson limit, dies per wafer, solar noon azimuth = 180°.

**Cleanroom systems** (`tests/test_cleanroom.py`, Phase 2): saturation pressure against tabulated
values; network against the orifice equation and mass balance; fan operating point; ISO 14644-1
sampling table and sample volumes; set points held with doors closed; design-validation and scenario
alarms; passing and failing certifications. Details in [09](09_cleanroom_architecture.md).

**Model invariants** (`tests/test_layout_and_model.py`): E10 fractions sum to 1; tools inside zones
and non-overlapping; rail network strongly connected; lot/tool consistency; determinism; telemetry
frames well-formed.

**Steady-state behaviour at the reference scenario** (simulation output, 8-day warm-up):

| Metric | Value |
|--------|-------|
| Starts / fab outs | 3,000 / ≈ 3,000 wafers per day |
| WIP | ≈ 790–820 lots |
| Cycle time | ≈ 6.3–6.6 days (≈ 0.43 days per mask layer) |
| X-factor | ≈ 2.7–2.8 |
| Fab-1 tool utilisation / availability | ≈ 73–78 % / ≈ 92–95 % |
| Die yield / D₀ | ≈ 90 % / ≈ 0.23 cm⁻² |
| Site power / cooling | ≈ 73–79 MW / ≈ 46–50 MW |
| Water intake | ≈ 11,000–12,500 m³/day |

**Planned validation (Phase 10):** cross-check queueing results against an M/G/c approximation per
tool group; compare against a commercial DES on the same route; calibrate parameters against any
real data the project obtains, replacing ESTIMATED values and re-tagging them as REAL with a citation.

## 8. Assumptions register

| # | Assumption | Effect | Planned improvement (phase) |
|---|------------|--------|-----------------------------|
| A1 | Simplified 163-step route; one route for both products | Shorter raw process time, lower days per mask layer | Product-specific routes, longer FEOL/MOL (4) |
| A2 | Exponential failures and repairs | Variability may be under- or over-stated | Weibull/lognormal from data (5) |
| A3 | No OHT congestion or blocking | Transport times optimistic at high load | Zone-blocking model (5) |
| A4 | Operators always available (cleanroom staffing exists since Phase 2 but does not gate tools) | No staffing-induced waiting | Operator assignment to tools (8) |
| A5 | Well-mixed cleanroom particle model | Zone average, not work-height concentration | Coarse CFD or zonal model; offline CFD maps (7) |
| A6 | Lumped zone thermal model | No spatial gradients | Multi-node model per bay (7) |
| A7 | ~~Latent HVAC loads ignored~~ resolved in Phase 2 (MAU moisture balance); MAU dehumidify-and-reheat sensible penalty not modelled | Small underestimate of MAU cooling in humid climates | Full MAU coil sequence (6) |
| A8 | Thin dry oxides via Deal-Grove with xᵢ = 0 | Conservative (long) oxidation times below 25 nm | Massoud thin-oxide model (7) |
| A9 | Linear Preston CMP | No pattern-dependent dishing or erosion | Pattern-density model (7) |
| A10 | Defect adders linear in time since PM | Simplified tool-condition physics | Data-driven chamber-health model (8) |
| A11 | Cost model is fictional | Not a business case | Replace with project-specific data (8) |
| A12 | Fictional site, climate and wind | Demonstration only | Site-specific data (1) |
| A13 | Constant-volume pressurisation without room-pressure controllers; door states sampled at each update | Transients shown as snapshots; no controller recovery dynamics | Dynamic door events and controllers (6) |
| A14 | One FFU type per zone; lumped shared return path | No per-FFU or per-chase imbalance | FFU groups per bay, chase-level network (7) |
| A15 | Certification counts from the zone average with a lognormal spatial factor | No real spatial structure around sources | Zonal or CFD concentration maps (7) |
