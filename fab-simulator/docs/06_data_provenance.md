# 06 · Data Provenance Policy

The brief requires that the simulator *never presents invented specifications as real-world facts*,
and that it distinguishes real engineering data, estimated parameters, simplified assumptions and
fictional demonstration data. This document defines how that is enforced.

## 1. The four classes

| Class | Badge | Meaning | Requirement |
|-------|-------|---------|-------------|
| **REAL** | `R` (green) | Physical constants, values set by standards, published model parameters, public vendor or standard values | **Must cite** an entry in `data/references.json` (enforced by `test_every_real_parameter_cites_a_reference`) |
| **ESTIMATED** | `E` (yellow) | Engineering estimate, order-of-magnitude consistent with public information; to be calibrated | A note explaining the basis is recommended when not obvious |
| **SIMPLIFIED** | `S` (blue) | A modelling assumption or simplification (e.g. "well-mixed zone", "scan efficiency 0.6") | Listed in the assumptions register ([05](05_simulation_and_engineering_models.md) section 8) |
| **FICTIONAL** | `F` (purple) | Invented demonstration data: site name and location, climate, products, prices, labour costs | Must never be presented as real; UI and API show the badge |

## 2. Encoding

In every master-data JSON file a numeric value is a **provenance tuple**:

```json
"na": [0.33, "-", "R", "ASML_OPTICS"],
"scanner_wph": [150, "wafers/h", "E", null, "Order of magnitude of public nameplate figures ..."],
"scan_efficiency": [0.6, "-", "S", null, "Fraction of beam charge landing on the wafer"],
"price_usd_per_l": [2500, "USD/L", "F"]
```

`[value, unit, class code, reference id or null, note]`. At load time every tuple becomes a
`fabsim.provenance.Param` and is registered under a dotted path (e.g.
`equipment.LITHO-EUV.params.na`) in the model's `ParamRegistry`.

## 3. Where provenance is visible

| Channel | How |
|---------|-----|
| REST | `GET /api/v1/parameters?prefix=equipment.LITHO-EUV&provenance=REAL`; `GET /api/v1/meta` returns the counts per class; `GET /api/v1/references` |
| PostgreSQL | `fab.parameter(path, value, unit, provenance, source, note)` with a CHECK constraint on the class |
| Web client | Badge next to every parameter in the Engineering inspector; legend in the status bar; FICTIONAL badges on costs, site and products |
| Documentation | Each document states the class of the figures it quotes |

## 4. Current inventory (release 0.2, Phase 2)

880 registered parameters: **18 REAL, 788 ESTIMATED, 46 SIMPLIFIED, 28 FICTIONAL**. The foundation
release had 752 (15 / 670 / 42 / 25). Phase 2 added `data/cleanroom.json`.

REAL parameters, all cited:

| Parameter | Value | Reference |
|-----------|-------|-----------|
| EUV wavelength / NA | 13.5 nm / 0.33 | `ASML_OPTICS` |
| ArF immersion wavelength / NA | 193 nm / 1.35 | `ASML_OPTICS` |
| KrF wavelength | 248 nm | `EXCIMER_LASERS` |
| Wafer diameter / nominal thickness | 300 mm / 775 µm | `SEMI_M1` |
| Wafers per FOUP | 25 | `SEMI_E47_1` |
| HEPA H14 / ULPA U15 integral efficiency | 99.995 % / 99.9995 % | `EN_1822` |
| Sharp-edged orifice discharge coefficient | 0.61 | `ORIFICE_LEAKAGE` |
| ISO 14644-1 minimum single sample volume / time / counts at the class limit | 2 L / 1 min / 20 | `ISO_14644_1` |
| UPW resistivity limit | 18.2 MΩ·cm | `UPW` |
| Latent heat of water near 30 °C; air density; air c_p | 2.43 MJ/kg; 1.2 kg/m³; 1005 J/(kg·K) | `PHYSICAL_CONSTANTS` |

Model constants hard-coded in `fabsim/physics` are also REAL and are documented in the docstrings
with their reference ids:

* Deal-Grove C₁, E₁, C₂, E₂ and the (100) factor (`DEAL_GROVE`);
* the ISO 14644-1 class formula and the Annex A Table A.1 sampling-location table (`ISO_14644_1`);
* the 100:1 recovery relation (`ISO_14644_3`);
* the Magnus saturation-pressure coefficients and the humidity-ratio constant 0.621945
  (`PSYCHROMETRICS`);
* the elementary charge and Boltzmann constant (SI 2019 exact values).

The FICTIONAL parameters are:

* the site (latitude, climate, wind, outdoor humidity);
* the wafer start rate of the reference scenario and the hot-lot share;
* the shift schedule;
* the HV feeder configuration;
* all prices and costs.

## 5. Reference register

`data/references.json` holds every source with:

* `citation` and `used_for`;
* `urls` (public sources; when a standard is paywalled, a secondary source is given);
* `checked`: **true** if the fact was cross-checked against the listed source while this release was
  prepared; **false** if it rests on standard textbook knowledge and still needs a primary-source check;
* `note` for caveats (e.g. "secondary vendor source; confirm clause in the purchased standard").

Checked in this release: ISO 14644-1 table values, ISO 14644-4 5–20 Pa guidance (secondary source),
SEMI E10 state definitions, SEMI E79 scope, SECS/GEM and GEM300 standard numbers, 300 mm wafer
thickness, FOUP 25 slots, Deal-Grove constants (dry and wet), EUV, ArFi and High-NA optics figures,
Preston equation, UPW purity and treatment train, and ballroom / mini-environment / FFU coverage
design practice. Not yet checked against a primary source: yield-model papers, dies-per-wafer
textbook formula, EN 1822 class limits, vibration criteria, ASHRAE balances, pump-down equation,
RCA clean paper, Little's law paper, solar declination formula and the KrF wavelength. These are
well established but are flagged `checked: false` until a primary-source check is done.

Phase 2 additions:

* **Checked:** ISO 14644-1 Annex A (Table A.1 sampling locations, 27 × A/1000 above 1,000 m², minimum
  sample volume and time); the ISO 14644-3 recovery test (secondary sources); LBNL fan-filter unit
  test reports (pressure range and whole-unit efficiency); raised-floor panel open area (patent and
  vendor sources).
* **Flagged `checked: false`:** the Magnus coefficients (the paper was confirmed, the values were not
  re-read), CONTAM power-law documentation, ASHRAE occupant heat gains and the personnel
  particle-emission order of magnitude (Whyte).

## 6. Rules for contributors

1. Every new numeric value in master data **must** be a provenance tuple.
2. Promoting a value to REAL requires a reference entry. Prefer primary sources (standards, papers,
   official vendor documentation) and set `checked` honestly.
3. Calibrating an ESTIMATED value against real data: change the value, keep or upgrade the class,
   and record the data source in the note or in a reference.
4. Do not copy proprietary recipes or confidential vendor specifications into the repository, even
   if a user has access to them. The project models representative processes only.
5. UI text and documentation must not state ESTIMATED or FICTIONAL values as facts. Use "simulated",
   "estimated" or "demo".
