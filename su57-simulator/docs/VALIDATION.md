# Verification and validation

All checks are implemented once in `src/validation/physicsChecks.ts` and
`src/validation/solverChecks.ts`. They are executed by the unit-test suite (`npm test`, 61 tests
including module-level tests) and can be re-run with their full result tables in the app
(*Validation* tab, in a background worker). Results below are from the current version.

These checks verify that the implementation is mathematically and numerically correct and
consistent with published theory. They **do not** validate Su-57-specific behaviour: no Su-57
flight-test or wind-tunnel data is available, and the aircraft parameters are open-source figures
and engineering estimates.

## Flight-dynamics model

| Check | Method | Result |
|---|---|---|
| ISA | T, P, ρ at 0–47 km vs U.S. Standard Atmosphere 1976 tables | max relative error 3.7 × 10⁻⁶; a0 = 340.294 m/s, μ0 = 1.7894 × 10⁻⁵ Pa·s |
| Lift / drag equations | body-axis force projected on wind axes vs ½ρV²S·C | discrepancy 0 (to machine precision) |
| Aerodynamic consistency | 0.25° sweep −180…180° | continuous (max ΔCL 0.03/0.25° criterion met), CD > 0 everywhere, CLα within 2 % of DATCOM×kWB, CLmax 1.78 at 34°, (L/D)max in the 7–14 band |
| Conservation | RK4, dt = 1/240 s | free fall error 5 × 10⁻¹² m (10 s); projectile energy drift < 10⁻⁹ (60 s); torque-free body: ΔH/H 6 × 10⁻¹², ΔT/T 1 × 10⁻¹³ (60 s); quaternion norm error 2 × 10⁻¹⁶; Δv = F·t/m to 2 × 10⁻¹⁴ |
| Propulsion | calibration, transient, mass balance, lapse equation | 88.0 / 142.0 kN SLS (inputs reproduced); idle → 95 % MIL thrust in 4.5 s; fuel-mass balance error 4 × 10⁻¹¹ kg; Mattingly α_wet reproduced exactly |
| Dryden turbulence | 4000 s at V = 200 m/s, σ = 2.5 m/s, two time steps | σu,v,w within 1.5 % of target for dt = 1/60 and 1/240 s; longitudinal autocorrelation at L/V = 0.363–0.373 (theory e⁻¹ = 0.368) |
| Trim + stability | Newton trim, then 60 s hands-off in CAS | residuals 2 × 10⁻¹⁵ – 1 × 10⁻⁹; max altitude excursion 0.7–3.1 m |
| Time-step independence | 10 s CAS manoeuvre vs dt = 1/1920 s reference | position error 0.146 / 0.035 / 0.021 / 0.011 m for dt = 1/60 … 1/480 s — monotonic convergence (≈1st-order overall because the control laws are sampled at dt) |
| Numerical stability | 600 s cruise with holds; 40 s random full-stick inputs; 30 s post-stall departure in DIRECT; parked on gear | no divergence; |Δh| < 10 m in 600 s; nz < 10.5 g; finite state through ±180° α; gear loads = weight within 2.4 × 10⁻⁴, creep < 1 cm/s |
| Repeatability | same turbulent scenario twice | bit-identical |
| Published performance (consistency) | automated take-off; full-AB trim at 11 km | ground roll 362 m (public ≈ 350 m); max level Mach 2.02 (public ≈ 2.0; TR calibrated to this) |

## Aerodynamic solvers

| Check | Result |
|---|---|
| VLM mesh convergence (full Su-57 lattice, 48 → 1120 panels) | CLα → 2.924 /rad (Richardson), observed order 2.6, GCI 0.28 %; Cmα GCI 2.6 %; K GCI 0.27 % |
| VLM vs Helmbold (rectangular wings, A = 2–10) | within 5.3 % of Helmbold (VLM systematically lower, as expected for converged lifting-surface results), within 2.6 % of the Jones edge-corrected lifting line |
| VLM elliptic wing | span efficiency e → 0.999 (Richardson); CLα within 1.8 % of Jones |
| VLM vs DATCOM (reference trapezoid, M 0–0.8) | worst deviation 2.6 % |
| Panel method convergence (NACA 0012, α = 5°) | Cl → 0.6029, GCI 0.27 %; inviscid pressure drag 1 × 10⁻⁴ (≈ 0, d'Alembert) |
| Panel method vs thin-airfoil theory | max Cl deviation 1.1 %; NACA 2412 α_L0 = −2.15°, Cm,c/4 = −0.055 |
| Integral boundary layer vs flat plate | laminar θ within 1.0 % of Blasius; turbulent cf within 7.2 % of Schlichting; transition Re_x ≈ 1.7 × 10⁶ (Michel) |

## Known discrepancies (documented, not hidden)

* The VLM (lifting surfaces only) gives a static margin of about +9 % c̄; the flight model assumes
  −3 % c̄ including the uncomputed destabilising fuselage contribution. Both values are shown on
  the *Aero analysis* tab.
* Time-step convergence is close to first order overall: the RK4 integrator is fourth order, but
  the control laws, actuators and engine states are updated once per step.
* The VLM is linear and inviscid; above ≈ 15° α the app labels its overlays as reference only.
