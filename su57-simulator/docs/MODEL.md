# Model documentation

This document describes every physical model in the simulator, its equations, data sources and
limitations. Parameter values live in `src/aircraft/su57Data.ts` and `src/aircraft/geometry.ts`,
each with a provenance tag:

| Tag | Meaning |
|---|---|
| `PUBLIC` | Openly published figure (rounded); not verified against manufacturer data |
| `EST` | Engineering estimate by a documented method (DATCOM, Raymer, Roskam, Mattingly, …) |
| `ASSUMED` | Modelling assumption chosen for plausibility; no public source |
| `GENERIC` | Typical value for the aircraft class, not Su-57-specific |
| `STD` | Standard / physical constant |

**The simulator does not reproduce the Su-57's classified flight-control system, aerodynamic
database or engine performance.** Results are the behaviour of this documented model, not of the
real aircraft.

---

## 1. Frames and units

SI internally. Flat, non-rotating Earth with North-East-Down axes (origin at the runway-09
threshold); body axes at the CG reference point (x forward, y right, z down). Attitude is a unit
quaternion (body → NED); ZYX Euler angles are derived for display only. α = atan2(w, u),
β = asin(v/V) of the air-relative velocity.

## 2. Flight-dynamics engine — `src/fdm/`

Rigid-body equations (`rigidBody.ts`):

```
ṗ_NED = C_nb(q) · V_b
V̇_b   = F_b / m − ω × V_b + C_bn · g_NED
q̇     = ½ q ⊗ (0, ω)
ω̇     = I⁻¹ (M_b − ω × I ω)          I with Ixz product of inertia
```

* `F_b, M_b` = aerodynamics + propulsion (per nozzle, r × F) + landing gear, about the CG.
* Gravity g(h) = g0 (R/(R+h))² (inverse square; constant-g option for conservation tests).
* Integration: classical RK4, fixed step (default 1/240 s, selectable 1/120 … 1/480 s).
  Aerodynamic, gear and gravity forces are re-evaluated at every RK4 stage; thrust, actuator
  positions and turbulence are held over the step (zero-order hold); the quaternion is
  re-normalised after each step.
* The simulation advances in fixed steps from an accumulator fed with real frame time × time
  scale, so the display frame rate never changes the result. Same scenario + seed + inputs ⇒
  bit-identical trajectories.
* Mass = empty + crew + fuel; inertia scaled ∝ mass (the İω and ṁV terms are neglected). CG is
  fixed at the reference point.
* Trim (`trim.ts`): damped Newton–Raphson on [α, δe, throttle] so that u̇ = ẇ = q̇ = 0 for steady,
  straight flight at a given altitude, TAS and flight-path angle, with the FCS surface schedules of
  the active mode applied.
* Landing gear (`gear.ts`): three spring–damper struts (stroke limits, bump stops) with
  tanh-regularised rolling, braking and side friction, speed-scheduled nose-wheel steering, and
  structural hard points (belly, nacelles, nozzles, tips) for crash detection (sink rate > 6 m/s,
  gear-up contact, ultimate load factor 1.5 × limit).
* Air data (`airData.ts`): TAS, EAS, CAS from the subsonic isentropic and Rayleigh supersonic pitot
  relations (no position error modelled, so IAS = CAS), Mach, dynamic pressure, Reynolds number.

## 3. Aerodynamic model — `src/aero/aeroModel.ts`, `compressibility.ts`

Reference: S = 78.8 m² (PUBLIC), b = 14.1 m (PUBLIC), c̄ = 6.73 m (EST, from the estimated
planform). Moments about the CG reference point.

**Longitudinal, symmetry plane (valid −180° … 180°)**

```
L = ½ ρ V² S CL          D = ½ ρ V² S CD
CL_att = CL0 cos²α + Kp(M) sinα cos²α + Kv cosα sinα |sinα|        (Polhamus suction analogy)
CD_att = CD0(M) + (1 − s)·K(M)·CL_att²·φ_ge + s·CL_att·tanα           (s: leading-edge-suction loss)
CN_fp  = CD90 sinα,  CA_fp = CD0 cosα                                 (flat plate, separated flow)
C      = (1 − σ) C_att + σ C_fp,   σ = ½[1 + tanh((|α| − α_b)/w)]      (σ = 1 for |α| ≥ 90°)
Cm     = (1 − σ)[Cm0 cos²α + CN_att · x_cp(α)] + σ · CN_fp · x_cp90
x_cp   = −SM(M) + Δx_v · CL_vortex/CL_att
```

* Kp(M): DATCOM / Helmbold–Diederich swept-wing lift slope (subsonic), supersonic linear theory
  with tip relief (M ≥ 1.4), PCHIP bridge through the transonic peak, × wing-body factor (EST).
* Kv (vortex lift of the LEVCON / LERX vortices), α_b (vortex-breakdown blend centre, reduced with
  Mach, increased by leading-edge flaps), CD90, CY90: EST from fighter wind-tunnel trends.
* CD0(M): subsonic value with a transonic wave-drag rise peaking near M 1.1 (EST).
* K(M) = 1/(π e A) subsonic with Raymer's swept-wing Oswald factor; Raymer's supersonic expression
  above M 1.2.
* Static margin SM(M): −3 % c̄ subsonic (relaxed stability, ASSUMED), moving aft to +11 % c̄
  supersonic (EST). The vortex-lift centre of pressure ahead of the wing a.c. produces the
  characteristic pitch-up near 30–40° α; the planform centroid aft of the CG gives the nose-down
  recovery moment beyond ≈ 45°.
* Sideslip: crossflow principle — symmetry-plane forces × cos²β, lateral force
  CY = CYβ sinβ|cosβ| − CY90 sinβ|sinβ|.
* Rotary and control derivatives (Clβ(α), Clp, Clr(CL), Cnβ(α), Cnr, Cnp(CL), Cmq, Cmα̇ (lagged),
  CLq, control powers of stabilators, ailerons, flaperons, differential tails, fins, LEVCONs,
  trailing-edge flaps) are linear, with effectiveness losses at high α (∝ σ) and Mach (∝ lift-slope
  ratio). Gear and air-brake drag increments. McCormick ground effect on induced drag.
* The reported lift and drag are recomputed by projecting the applied body-axis force onto the
  wind axes, so displayed values always satisfy L = ½ρV²S·CL for the force actually applied.

**Analysis solvers (not in the real-time loop)**

* `vlm.ts` — vortex-lattice method: horseshoe vortices on the wing, LEVCONs, stabilators, canted
  fins and a flat body carry-through (440 panels by default), planar fixed wake, Prandtl–Glauert /
  Göthert compressibility (≤ M 0.85), Trefftz-plane induced drag, LU-factorised influence matrix
  per Mach bucket with unit solutions so any flight state is solved in ≈ 0.2 ms.
* `panel2d.ts` — 2-D panel method with Kutta condition and Kármán–Tsien compressibility.
* `boundaryLayer.ts` — Thwaites laminar method, Michel transition, Head's entrainment turbulent
  method; flat-plate (Blasius / 1/7-power) correlations. Uncoupled from the inviscid solution.

## 4. Propulsion — `src/propulsion/`

Two independent engines feeding from one internal fuel quantity.

```
θ0 = (T/T_SL)(1 + 0.2M²),   δ0 = (P/P_SL)(1 + 0.2M²)^3.5
α_wet = δ0 · [1 − 3.5 (θ0 − TR)/θ0]⁺      α_dry = r · δ0 · [1 − 3.8 (θ0 − TR)/θ0]⁺    (Mattingly 2002)
F_dry = F_wet,SLS · α_dry · (N/100)^m,   F_AB = F_wet,SLS (α_wet − α_dry) · AB
ṁ_f   = c_dry F_dry (part-power penalty) + c_AB F_AB,   c = (c0 + c1 M) √θ
```

* F_wet,SLS = 142 kN, F_dry,SLS = 88 kN per engine — rounded open-source figures used as nominal
  inputs (`PUBLIC`); r = F_dry/F_wet; TR = 1.10 calibrated so that the model's level-flight
  maximum speed at 11 km is ≈ M 2.0 (public figure).
* Spool: first-order lag with speed-dependent time constant (slower near idle), exact
  discretisation. Lever schedules thrust linearly (lever → thrust fraction → N command).
* Afterburner: ≥ 95 % N, light-off delay, first-order build-up; continuous modulation.
* EGT: lagged T_t2 + ΔT_MIL (N/100)³ with a generic temperature limiter that reduces N — this is
  what limits thrust at high Mach. Limit values are GENERIC, not engine data.
* Thrust acts at each nozzle exit (8.2 m aft of the CG, ±1.55 m lateral, 0.55 m below — EST)
  along the vectored nozzle axis (±15°, 60°/s — ASSUMED). Failed engines windmill (drag) and relight
  only inside a generic envelope.

## 5. Environment — `src/environment/`

* ISA (U.S. Standard Atmosphere 1976 layers to 84.852 km geopotential), geometric → geopotential
  conversion, ISA + ΔT convention (standard pressure–altitude relation, offset temperature),
  sea-level pressure setting, Sutherland viscosity, a = √(γRT).
* Mean wind: user surface wind at 10 m with a logarithmic boundary-layer profile
  (z0 = 0.05 m) up to 300 m AGL, constant above.
* Dryden turbulence (MIL-F-8785C / MIL-HDBK-1797 scale lengths and intensities with low-altitude
  model below 1000 ft): longitudinal component as an exact Gauss–Markov process, transverse
  components as the second-order Dryden filter in normalised state space with exact discretisation
  (Φ and Q = I − ΦΦᵀ), so the statistics are time-step independent; angular gusts per the Dryden
  forms. Seeded and repeatable.
* Weather presets set visibility (Koschmieder fog), cloud layer, rain (visual only) together with
  wind and turbulence.

## 6. Flight-control system — `src/fcs/` (generic, NOT the Su-57 FCS)

* **DIRECT** — stick to surfaces with manual trim. The airframe is unstable in pitch in this mode
  because of the assumed relaxed static stability.
* **SAS** — pitch-rate + α feedback (artificial stability), roll damper, washed-out yaw damper and
  β feedback; gains ∝ 1/q̄.
* **CAS** — rate-command / attitude-hold law using nonlinear dynamic inversion:
  q̇_des = kq e + kqi ∫e, M_req = Iyy q̇_des + (Ixx − Izz) p r + Ixz (p² − r²), minus an onboard
  model of the bare-airframe moment; g limiter (+9/−3 g), AoA limiter (26°, or 70° in high-α
  research mode with the stick fully aft), turn compensation, stability-axis roll coordination and
  sideslip suppression. Turn compensation is computed from the body-axis gravity vector
  (q = (g/V)·g_y²/g_z, r = (g/V)·g_y) rather than Euler angles, so it remains well defined
  through vertical attitudes, and it fades smoothly to zero towards inverted flight. Control moments go to the aerodynamic surfaces first and to thrust
  vectoring for the remainder. Bounded integrators with anti-windup.
* Ground law (rotation-rate damping, tail-strike protection) on the runway; powered-approach
  pitch-rate limit with the gear down; schedules for leading-edge flaps, LEVCONs and high-lift
  flaperons; split-surface air brake.
* Autopilot: altitude hold (flight-path outer loop), heading hold (bank command), auto-throttle.
* Actuators: position limits, rate limits, first-order servo lags (GENERIC).

## 7. Visualisation provenance

| Badge | Meaning |
|---|---|
| `COMPUTED · VLM` | Inviscid vortex-lattice solution, lifting surfaces only |
| `COMPUTED · PANEL+BL` | 2-D panel method with uncoupled integral boundary layer |
| `FLIGHT MODEL` | Direct output of the real-time model |
| `SEMI-EMPIRICAL` | Correlation-based estimate |
| `ILLUSTRATIVE` | Qualitative depiction (e.g. vortex roll-up geometry, shock placement) |

None of the overlays is a Navier–Stokes CFD solution. The Mach-cone half-angle μ = asin(1/M) is
exact; shock shapes are illustrative.

## 8. Main limitations

* No Su-57 aerodynamic, engine or control-law data; static margin, high-α characteristics,
  control powers and inertia are estimates.
* Flat Earth, rigid airframe, fixed CG, no engine gyroscopic coupling, no inlet distortion or
  surge, no stores or weapon-bay effects, no sensor noise or failures other than engine failure.
* The VLM is linear and omits the fuselage: unreliable above ≈ 15° α and above M 0.85. It finds a
  static margin of about +9 % c̄ for the lifting surfaces alone, whereas the flight model assumes
  −3 % c̄ including the (uncomputed) destabilising fuselage contribution; this difference is shown
  on the *Aero analysis* tab.
* Transonic aerodynamics are tabulated, not computed.
