# 04 · Manufacturing Process Flow and Equipment

> **Provenance.** The route is a **representative, SIMPLIFIED 15-mask CMOS logic flow** assembled
> from textbook CMOS process structure. It is **not** any manufacturer's proprietary flow, and recipe
> settings (thicknesses, temperatures, doses) are **ESTIMATED** illustrative values. Physical
> constants and model equations are **REAL** where cited. Equipment throughput, reliability, power
> and cost figures are **ESTIMATED**, not vendor specifications.
> Source of truth: `data/process_flow.json` and `data/equipment.json`.

## 1. The 18 manufacturing stages

| # | Stage | Equipment (tool groups) | Inputs | Outputs | Quality checkpoint | Model in the simulator |
|---|-------|-------------------------|--------|---------|--------------------|------------------------|
| 1 | Silicon wafer preparation | SORT-MARK | Prime 300 mm Si(100) wafers, 775 µm nominal (SEMI M1); FOUPs (SEMI E47.1) | Laser-scribed, ID-tracked wafers | Incoming flatness/particles, ID read-back | Per-wafer handling time |
| 2 | Wafer cleaning | WET-SWC | UPW, SC-1, SC-2, dilute HF (RCA family, `RCA_CLEAN`) | Particle- and metal-free surface | Particle adders (inspection sampling) | 12-chamber spin processor cycle + lot overhead |
| 3 | Thermal oxidation | FUR-OX | Dry O₂ or pyrogenic steam, N₂ | Thermal SiO₂ | Ellipsometry thickness (SPC) | **Deal-Grove** kinetics + furnace ramp/batch cycle |
| 4 | Thin-film deposition | FUR-LPCVD, CVD-PE, CVD-MET, ALD, PVD, ECP | Precursors, targets, plating bath | Dielectric, barrier, seed and metal films | Thickness/uniformity, sheet resistance | Thickness ÷ rate (ALD: cycles × growth per cycle); chambers in parallel; load-lock pump-down |
| 5 | Photoresist coating | Track module of the litho cell | Resist, BARC, solvents | Coated wafer | Resist thickness | Pipeline latency inside the litho cell |
| 6 | Photolithography (cell and reticles) | LITHO-EUV / ARFI / KRF | Reticles, inline track-scanner cell | Patterned resist | Reticle qualification; setups | Reticle change = SEMI E10 **setup** (SDT); setup-avoidance dispatching |
| 7 | Mask alignment and exposure | Scanner module | Dose, alignment marks | Latent image | Overlay, focus | Rayleigh **CD = k₁λ/NA**, **DOF = k₂λ/NA²**; wafers/hour |
| 8 | Development | Track module | TMAH 2.38 % developer, PEB | Developed pattern | ADI CD and overlay → **rework** loop | Pipeline latency inside the litho cell |
| 9 | Etching | ETCH-COND, ETCH-DIEL, ASH | Cl₂/HBr/O₂, fluorocarbon plasmas | Transferred pattern; resist stripped | AEI CD (SPC → hold) | Depth ÷ etch rate × (1 + over-etch) per chamber |
| 10 | Ion implantation | IMP-HC, IMP-MC | Dopant sources, beam tune | Implanted profile | Dose; Rs after anneal | **Charge counting** t = n·q·dose·A / (I·η); beam tune = setup |
| 11 | Annealing | RTP, FUR-OX | N₂ / forming gas | Activated dopants, densified films | Sheet resistance (SPC) | RTP ramp/soak/cool; furnace anneal; Arrhenius thermal budget |
| 12 | CMP | CMP-DIEL, CMP-METAL | Slurry, pads, UPW | Planarised surface | Step height / thickness | **Preston** MRR = k_p·P·V, multi-platen pipeline |
| 13 | Metrology and inspection | MET-CD, MET-OVL, MET-FILM, INSP-DEF | Sampling plans, SPC limits | Measurements, defect counts | Shewhart charts (WE rules 1–2); excursion UCL | Sampled wafers × sites × time per site |
| 14 | Repeated multilayer processing | Re-entrant use of litho/etch/dep/CMP | – | Interconnect stack M1–M3 | Layer-to-layer overlay | Dual-damascene module expanded once per metal level |
| 15 | Wafer electrical test | WAT, PROBE | Probe cards, test programs | Parametric data, bin maps | Parametric pass; die yield | Gross dies per wafer; multi-site touchdowns; negative-binomial yield |
| 16 | Dicing | GRIND, DICE | Tapes, frames, blades | Thinned, singulated die | Chipping inspection | Street length ÷ feed speed ÷ spindles |
| 17 | Packaging | BOND, MOLD | Substrates, underfill, mould compound | Packaged units | X-ray / acoustic (sampled) | Units per hour; unit yield |
| 18 | Final quality inspection | FT, FVI | Test programs, handlers | Shippable units | Final test yield, outgoing inspection | Multi-site test time; UPH |

Stages 5, 7 and 8 happen **inside every litho-cell step** (stage 6), as in a real inline track and
scanner cell. The simulator records the coat, expose and develop sub-stage times in each lot's
history. Stage 14 is the re-entrant metal-level loop.

## 2. The representative route (`VF1-CMOS15`)

**163 steps, 15 masks, 3 copper metal levels, plus sort and on-site packaging.**

| Module (in order) | Masks (litho technology) | Purpose |
|-------------------|--------------------------|---------|
| LOT_START, PAD_STACK | – | Wafer ID, pad oxide (10 nm dry), LPCVD nitride hard mask (80 nm) |
| PATTERN_ETCH STI + STI_FILL | STI (ArFi) | Shallow trench isolation: litho, etch, liner, gap-fill, densify, CMP, nitride strip, **STI inspection** |
| IMPLANT_LAYER ×2, WELL_ANNEAL | NWELL, PWELL (KrF) | Well implants (P 400 keV, B 200 keV, 1e13 cm⁻²), drive-in |
| GATE_STACK + PATTERN_ETCH GATE | GATE (EUV) | Interfacial oxide, ALD high-k, poly-Si, gate patterning |
| IMPLANT_LAYER ×2, SPACER | NLDD, PLDD (KrF) | Extension implants, ALD nitride spacer, **gate-level inspection** |
| IMPLANT_LAYER ×2, ACTIVATION, SILICIDE | NSD, PSD (KrF) | Source/drain implants, spike anneal, NiPt silicide |
| CONTACT_PREP + PATTERN_ETCH CT + CONTACT_FILL | CT (EUV) | Pre-metal dielectric, contact etch, Ti/TiN + CVD-W, W CMP, **contact inspection** |
| METAL_LEVEL ×3 (multilayer loop) | M1 (EUV); V1 (EUV) + M2 (ArFi); V2 + M3 (ArFi) | Low-k ILD, via-first dual damascene, barrier/seed, Cu ECP, anneal, Cu CMP, **metal inspection** |
| PASSIVATION + PATTERN_ETCH PAD, FINAL_ANNEAL | PAD (KrF) | Passivation nitride, bond-pad opening, forming-gas anneal |
| FAB_OUT | – | Final inspection, **WAT** (fab out) |
| SORT | – | Wafer sort in the Probe & Test building |
| BACKEND (packaged share only) | – | Backgrind, dicing, flip-chip bond, mould, final test, final visual inspection |

Litho technology mix: **4 EUV** (GATE, CT, M1, V1), **4 ArF immersion** (STI, M2, V2, M3) and
**7 KrF** (implant masks, PAD). Steps per stage: cleaning 27, deposition 19, litho 15, etch 25
(including strips), implant 6, anneal 9, CMP 6, metrology and inspection 44, oxidation 3, plus test,
dicing, packaging and final QA.

**Raw process time (front-end through WAT):** 55.9 h. Real advanced flows have several hundred to
over a thousand steps and correspondingly longer raw process times. The simplified route keeps the
structure (re-entrant litho, etch, deposition and CMP loops) at a tractable size.

### 2.1 How step times are computed (examples at 25 wafers)

| Recipe | Model | Inputs | Result |
|--------|-------|--------|--------|
| OX-PAD-10NM | Deal-Grove (dry, 900 °C, (100)) + furnace cycle | B = 0.0040 µm²/h, B/A = 0.0095 µm/h | Oxidation 65 min; total batch cycle 3.9 h (ramps 10/4 °C/min from 600 °C standby, load/unload 40 min) |
| OX-LINER-5NM | Deal-Grove (dry, 1000 °C) | B/A = 0.045 µm/h | Oxidation 7 min; batch cycle 3.5 h (dominated by ramps) |
| LPCVD-SIN-80NM | Thickness ÷ rate (3 nm/min) | 780 °C | Deposition 27 min; batch cycle 3.3 h |
| LITHO-GATE | EUV cell, 150 wph (ESTIMATED) | λ = 13.5 nm, NA = 0.33 (REAL), k₁ = 0.40 | 29 min per lot; resolution k₁λ/NA = 16.4 nm; DOF = 62 nm |
| LITHO-STI | ArFi cell, 260 wph | λ = 193 nm, NA = 1.35 (REAL), k₁ = 0.30 | 21 min per lot; resolution 42.9 nm |
| IMP-NSD | Charge counting | As, 3e15 cm⁻², 15 mA, η = 0.6 | 37.8 s implant per wafer; 24 min per lot |
| IMP-NWELL | Charge counting | P, 1e13 cm⁻², 1.5 mA | 1.3 s implant per wafer; 8 min per lot (wafer-exchange bound) |
| CMP-STI | Preston, k_p = 2.1e-13 Pa⁻¹, 20 kPa, 1 m/s | 420 nm removal | 252 nm/min, 100 s polish, 35 min per lot |
| ETCH-CT | Depth ÷ rate × 1.25 over-etch, 4 chambers | 320 nm at 350 nm/min | 69 s per wafer; load-lock pump-down 18 s (V/S·ln(P₀/P)); 16 min per lot |
| SORT (AX9) | 554 gross dies, 8 sites, 2 s per die + 0.6 s index | – | 70 touchdowns per wafer, 106 min per lot |

## 3. Equipment catalogue (32 types)

| Type | Category | Time model | Avail. (est.) | MTBF / MTTR (h) | PM every / duration (h) | Power idle / run (kW) | Tools at reference scale |
|------|----------|------------|---------------|-----------------|-------------------------|-----------------------|--------------------------|
| SORT-MARK | wafer handling | per wafer | 0.99 | 600 / 2 | 720 / 4 | 4 / 7 | 2 |
| WET-SWC | wet process | per wafer (12 ch.) | 0.97 | 350 / 4 | 500 / 8 | 40 / 95 | 30 |
| FUR-OX | thermal (batch 6 lots) | furnace + Deal-Grove | 0.98 | 700 / 6 | 1000 / 12 | 60 / 220 | 28 |
| FUR-LPCVD | thermal (batch) | furnace | 0.95 | 500 / 8 | 600 / 16 | 60 / 200 | 8 |
| CVD-PE | deposition (4 ch.) | deposition | 0.95 | 250 / 5 | 400 / 10 | 50 / 130 | 9 |
| CVD-MET | deposition (4 ch.) | deposition | 0.95 | 250 / 5 | 350 / 10 | 50 / 120 | 2 |
| ALD | deposition (4 ch.) | ALD cycles | 0.96 | 300 / 5 | 500 / 10 | 40 / 90 | 6 |
| PVD | deposition (5 ch.) | deposition | 0.96 | 300 / 5 | 600 / 12 | 50 / 140 | 4 |
| ECP | deposition (8 cells) | deposition | 0.97 | 300 / 4 | 400 / 8 | 30 / 60 | 5 |
| LITHO-EUV | lithography cell | litho cell | 0.90 | 120 / 6 | 168 / 8 | 700 / 1300 | 13 |
| LITHO-ARFI | lithography cell | litho cell | 0.95 | 200 / 4 | 336 / 8 | 180 / 320 | 9 |
| LITHO-KRF | lithography cell | litho cell | 0.97 | 300 / 4 | 336 / 6 | 120 / 220 | 15 |
| ETCH-COND | etch (4 ch.) | etch | 0.94 | 200 / 5 | 300 / 8 | 60 / 160 | 3 |
| ETCH-DIEL | etch (4 ch.) | etch | 0.94 | 200 / 5 | 300 / 8 | 60 / 170 | 11 |
| ASH | etch (2 ch.) | per wafer | 0.98 | 400 / 3 | 600 / 6 | 30 / 80 | 15 |
| IMP-HC | implant | charge counting | 0.92 | 150 / 6 | 300 / 10 | 90 / 220 | 10 |
| IMP-MC | implant | charge counting | 0.95 | 200 / 5 | 400 / 8 | 70 / 160 | 3 |
| RTP | thermal (2 ch.) | RTP cycle | 0.97 | 350 / 4 | 500 / 6 | 30 / 250 | 13 |
| CMP-DIEL | CMP (3 platens) | Preston | 0.96 | 250 / 4 | 300 / 8 | 45 / 110 | 6 |
| CMP-METAL | CMP (3 platens) | Preston | 0.96 | 250 / 4 | 300 / 8 | 45 / 110 | 14 |
| MET-CD | metrology (CD-SEM) | sampled sites | 0.99 | 500 / 3 | 500 / 4 | 8 / 12 | 7 |
| MET-OVL | metrology (overlay) | sampled sites | 0.99 | 600 / 3 | 600 / 4 | 6 / 9 | 7 |
| MET-FILM | metrology (film/Rs) | sampled sites | 0.99 | 700 / 2 | 700 / 3 | 4 / 6 | 2 |
| INSP-DEF | inspection | sampled wafers | 0.98 | 400 / 4 | 500 / 6 | 15 / 25 | 7 |
| WAT | parametric test | sampled sites | 0.99 | 500 / 3 | 500 / 4 | 8 / 12 | 5 |
| PROBE | wafer sort | touchdowns | 0.98 | 300 / 3 | 500 / 6 | 15 / 30 | 12 |
| GRIND | back-end | per wafer | 0.97 | 400 / 4 | 400 / 6 | 30 / 70 | 2 |
| DICE | back-end | street length | 0.98 | 400 / 3 | 300 / 4 | 10 / 25 | 2 |
| BOND | back-end | units/hour | 0.98 | 300 / 3 | 400 / 4 | 10 / 25 | 7 |
| MOLD | back-end | units/hour | 0.98 | 400 / 4 | 500 / 6 | 25 / 70 | 3 |
| FT | back-end | multi-site test | 0.98 | 300 / 3 | 500 / 4 | 15 / 35 | 7 |
| FVI | back-end | units/hour | 0.99 | 500 / 2 | 600 / 3 | 5 / 8 | 2 |

Every type also carries footprint, exhaust, UPW, chemical and gas consumption per wafer, quality
parameters (defect adder, drift, scrap probability, CD drift for litho) and an ESTIMATED capital cost.
All of them are visible with provenance badges in the Engineering mode inspector and at
`GET /api/v1/equipment-types`.

**Tool counts** come from the static capacity plan (`python -m fabsim plan`). Each group is sized
for its load at a target utilisation: 92 % EUV, 90 % ArFi, 88 % KrF, 85 % elsewhere. That reflects
the industry practice of running the most expensive tools hardest. Every group has at least 2 tools
for redundancy.

## 4. Quality checkpoints and loops

| Mechanism | Implementation |
|-----------|----------------|
| SPC on metrology | 37 charts (one per measurement recipe). Measurement = target + tool offset (litho CD drift since PM; overlay drift) + Gaussian noise. Western Electric rule 1 (beyond 3σ) and rule 2 (2 of 3 beyond 2σ) raise OOC events. |
| Out of spec | ADI CD and overlay go to **litho rework** (back to the litho step, up to 2 reworks). Film, Rs and AEI CD go to **engineering hold** (1–4 h disposition) with a yield penalty. |
| SPC-triggered maintenance | When a rework is caused by litho CD drift beyond half the spec window, the scanner gets an early PM. |
| Defect excursions | Hidden particle excursions start on random tools (mean once per 4,000 h per tool) and multiply defect adders by 25. They are cleared by PM, or detected when a lot's accumulated adders exceed 2.2 × its nominal adders since its previous inspection. The suspect tools are then taken down for investigation and chamber clean (UDT). |
| Scrap | Per-wafer breakage probability per step; WAT parametric failures (1.5 % per wafer). |
| Die yield | Negative-binomial model per lot from its accumulated defect density, die area and clustering α, × hold penalties. |
| Final test | Unit yield at bond, mould, FT and FVI. |

## 5. Products (FICTIONAL)

| Product | Die area | Gross dies / wafer (3 mm edge exclusion) | Mix | On-site packaging | Probe | Clustering α |
|---------|----------|-------------------------------------------|-----|-------------------|-------|--------------|
| AX9 application processor | 1.10 cm² | 554 | 70 % | 25 % of lots | 8 sites, 2.0 s/die | 2.0 |
| MC4 microcontroller | 0.20 cm² | 3,248 | 30 % | 0 % (shipped as sorted wafers) | 16 sites, 0.8 s/die | 3.0 |

Typical simulated outcome: die yield ≈ 90 % at D₀ ≈ 0.23 cm⁻², line yield ≈ 98.4 %, final-test
yield ≈ 98.5 %. These are simulation results from ESTIMATED inputs, not industry benchmarks.
