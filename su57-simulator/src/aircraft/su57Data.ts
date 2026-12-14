/**
 * Aircraft parameter set with provenance tags (see docs/ARCHITECTURE.md):
 *   PUBLIC  — openly published, rounded, not verified against manufacturer data
 *   EST     — engineering estimate by a documented method
 *   ASSUMED — modelling assumption (no public source)
 *   GENERIC — typical value for the aircraft class
 *   STD     — standard / physical constant
 *
 * Nothing here is Su-57 flight-test, wind-tunnel or manufacturer data. Values are intentionally
 * kept in one place so they can be inspected (Model Docs tab) and modified.
 */
import type { Provenance } from './geometry';

export interface Param {
  value: number;
  unit: string;
  tag: Provenance;
  note: string;
}

const P = (value: number, unit: string, tag: Provenance, note: string): Param => ({ value, unit, tag, note });

export const MASS = {
  empty: P(18000, 'kg', 'PUBLIC', 'Empty weight, open sources (rounded)'),
  crew: P(120, 'kg', 'EST', 'Pilot with equipment'),
  fuelMax: P(10300, 'kg', 'PUBLIC', 'Maximum internal fuel, open sources'),
  mtow: P(35000, 'kg', 'PUBLIC', 'Maximum take-off weight, open sources (reference only)'),
  /** Inertia at the reference mass; scaled linearly with mass (I ∝ m) as fuel burns. */
  refMass: P(25000, 'kg', 'EST', 'Reference mass for the inertia estimate'),
  Ixx: P(54000, 'kg·m²', 'EST', 'Radius-of-gyration method (Roskam Pt V) with F-15-class R̄x = 0.21'),
  Iyy: P(290000, 'kg·m²', 'EST', 'Radius-of-gyration method with R̄y = 0.34'),
  Izz: P(335000, 'kg·m²', 'EST', 'Radius-of-gyration method, trimmed to satisfy Izz ≤ Ixx + Iyy'),
  Ixz: P(2500, 'kg·m²', 'EST', 'Small product of inertia (nose slightly below principal axis)'),
};

export const AERO = {
  // ── Lift (attached flow: Polhamus leading-edge-suction analogy)
  CL0: P(0.04, '–', 'EST', 'Zero-α lift (camber / LEF schedule)'),
  KvPos: P(2.5, '–', 'EST', 'Polhamus vortex-lift constant, positive α (LEVCON/LERX vortices)'),
  KvNeg: P(0.8, '–', 'EST', 'Vortex-lift constant, negative α (weaker lower-surface vortices)'),
  alphaBreakPos: P(42, 'deg', 'EST', 'Vortex-breakdown blend centre (low Mach), positive α'),
  alphaBreakNeg: P(22, 'deg', 'EST', 'Separation blend centre, negative α'),
  breakWidthPos: P(7, 'deg', 'EST', 'Blend half-width, positive α'),
  breakWidthNeg: P(6, 'deg', 'EST', 'Blend half-width, negative α'),
  CD90: P(1.8, '–', 'EST', 'Normal-force coefficient at α = 90° (fighter wind-tunnel trends)'),
  CY90: P(0.55, '–', 'EST', 'Side-force coefficient at β = 90° (side area / S)'),
  // ── Drag
  CD0: P(0.0185, '–', 'EST', 'Subsonic zero-lift drag, clean (5th-gen fighter class)'),
  oswald: P(0.874, '–', 'EST', 'Raymer eq. for swept wings: 4.61(1−0.045A^0.68)(cosΛLE)^0.15 − 3.1'),
  suctionLossStart: P(8, 'deg', 'ASSUMED', 'α where leading-edge suction starts to be lost'),
  suctionLossEnd: P(20, 'deg', 'ASSUMED', 'α beyond which drag-due-to-lift = CL·tanα (no suction)'),
  dCDgear: P(0.025, '–', 'EST', 'Landing gear drag increment'),
  dCDairbrake: P(0.07, '–', 'EST', 'Air-brake (split surfaces) drag increment at full deployment'),
  CDte: P(0.09, '1/rad²', 'EST', 'Profile-drag increase with trailing-edge deflection (quadratic)'),
  CDtrim: P(0.12, '1/rad²', 'EST', 'Profile-drag increase with stabilator deflection (quadratic)'),
  // ── Side force
  CYbeta: P(-0.95, '1/rad', 'EST', 'Side-force derivative (fuselage + canted fins)'),
  CYdr: P(0.16, '1/rad', 'EST', 'Side force per fin deflection'),
  CYp: P(0.0, '1/rad', 'EST', 'Neglected'),
  CYr: P(0.45, '1/rad', 'EST', 'Fin contribution, DATCOM form 2·(lv/b)·CYβ,v'),
  // ── Rolling moment
  Clbeta0: P(-0.07, '1/rad', 'EST', 'Dihedral effect at α = 0 (sweep, fin cant)'),
  ClbetaAlpha: P(-0.25, '1/rad²', 'EST', 'Increase of |Clβ| with α (swept-wing ∝ CL tanΛ)'),
  Clp: P(-0.30, '–', 'EST', 'Roll damping (per p·b/2V)'),
  Clr0: P(0.05, '–', 'EST', 'Clr at CL = 0'),
  ClrCL: P(0.25, '–', 'EST', 'Clr ≈ CL/4 (Etkin & Reid)'),
  ClAil: P(0.05, '1/rad', 'EST', 'Roll effectiveness of ailerons (per differential deflection)'),
  ClFlap: P(0.03, '1/rad', 'EST', 'Roll effectiveness of flaperons (per differential deflection)'),
  ClStab: P(0.06, '1/rad', 'EST', 'Roll effectiveness of differential stabilators'),
  Cldr: P(0.012, '1/rad', 'EST', 'Roll due to fin deflection (fins above CG)'),
  // ── Pitching moment
  Cm0: P(-0.01, '–', 'EST', 'Zero-lift pitching moment'),
  staticMarginSub: P(-0.03, 'c̄', 'ASSUMED', 'Relaxed static stability: aerodynamic centre 3 % c̄ ahead of CG (subsonic)'),
  staticMarginTrans: P(0.07, 'c̄', 'EST', 'Aerodynamic centre shift aft in transonic flow (M ≈ 1.2)'),
  staticMarginSup: P(0.11, 'c̄', 'EST', 'Supersonic static margin (M ≈ 2)'),
  vortexCpShift: P(0.18, 'c̄', 'EST', 'Vortex-lift centre of pressure ahead of wing a.c. (pitch-up)'),
  cp90: P(-0.12, 'c̄', 'EST', 'Centre of pressure at α = 90° relative to CG (planform centroid aft → nose-down)'),
  Cmq: P(-5.0, '–', 'EST', 'Pitch damping (per q·c̄/2V)'),
  Cmadot: P(-1.5, '–', 'EST', 'α̇ derivative (per α̇·c̄/2V), lagged'),
  Cmde: P(-0.85, '1/rad', 'EST', 'Stabilator pitch effectiveness (both tails, symmetric)'),
  CLde: P(0.40, '1/rad', 'EST', 'Stabilator lift effectiveness'),
  Cmlevcon: P(0.12, '1/rad', 'EST', 'LEVCON pitch effectiveness (+ LE up → nose up)'),
  CLlevcon: P(0.10, '1/rad', 'EST', 'LEVCON lift effectiveness'),
  CLte: P(0.85, '1/rad', 'EST', 'Lift per area-weighted trailing-edge deflection (0.6·flaperon + 0.4·aileron)'),
  Cmte: P(-0.15, '1/rad', 'EST', 'Pitching moment per area-weighted trailing-edge deflection'),
  kWingBody: P(1.10, '–', 'EST', 'Wing-body + LEVCON lift-slope factor applied to the DATCOM wing slope'),
  sectionKappa: P(0.95, '–', 'EST', 'Section lift-slope ratio κ = clα/2π (thin section)'),
  CLq: P(3.0, '–', 'EST', 'Lift due to pitch rate (per q·c̄/2V)'),
  // ── Yawing moment
  Cnbeta0: P(0.11, '1/rad', 'EST', 'Directional stability at low α'),
  CnbetaHigh: P(-0.04, '1/rad', 'EST', 'Directional stability at high α (fins blanketed)'),
  Cnr: P(-0.25, '–', 'EST', 'Yaw damping (per r·b/2V)'),
  CnpCL: P(-0.125, '–', 'EST', 'Cnp ≈ −CL/8 (Etkin & Reid)'),
  Cndr: P(-0.10, '1/rad', 'EST', 'Fin yaw effectiveness (+δr = TE left → nose left)'),
  Cnda: P(-0.008, '1/rad', 'EST', 'Adverse yaw from roll surfaces'),
  // ── Ground effect
  groundEffect: P(1, '–', 'STD', 'McCormick induced-drag factor φ = (16h/b)²/(1+(16h/b)²)'),
};

export const PROPULSION = {
  thrustWetSLS: P(142000, 'N', 'PUBLIC', 'Max (afterburning) sea-level static thrust per engine — rounded open-source figure for the AL-41F1 class; nominal model input'),
  thrustDrySLS: P(88000, 'N', 'PUBLIC', 'Max dry (MIL) sea-level static thrust per engine — rounded open-source figure; nominal model input'),
  throttleRatio: P(1.10, '–', 'EST', 'Mattingly throttle ratio TR, calibrated so the model’s level-flight maximum speed at 11 km ≈ M 2.0 (public figure)'),
  nIdle: P(68, '%', 'GENERIC', 'Ground/flight idle core speed'),
  idleThrustFrac: P(0.06, '–', 'GENERIC', 'Idle thrust as fraction of MIL thrust'),
  spoolTauLow: P(2.4, 's', 'GENERIC', 'Spool time constant near idle (accel)'),
  spoolTauHigh: P(0.75, 's', 'GENERIC', 'Spool time constant near MIL (accel)'),
  spoolDecelFactor: P(0.8, '–', 'GENERIC', 'Decel time constant / accel time constant'),
  abDelay: P(0.4, 's', 'GENERIC', 'Afterburner light-off delay'),
  abTau: P(0.7, 's', 'GENERIC', 'Afterburner thrust time constant'),
  abMinFrac: P(0.0, '–', 'ASSUMED', 'Min-AB thrust as fraction of the AB increment (0 = continuous modulation; avoids a thrust gap at the detent)'),
  milDetent: P(0.8, '–', 'ASSUMED', 'Throttle lever position of the MIL/AB detent'),
  egtRiseMil: P(705, 'K', 'GENERIC', 'EGT rise above compressor inlet total temperature at MIL'),
  egtLimit: P(850, '°C', 'GENERIC', 'Generic EGT limit used by the simplified engine controller (not engine data)'),
  egtTau: P(1.5, 's', 'GENERIC', 'EGT thermal lag'),
  tsfcDry0: P(0.9, 'lb/lbf/h', 'GENERIC', 'Mattingly low-bypass mixed-flow model: c = (0.9 + 0.30 M)√θ'),
  tsfcDryM: P(0.30, 'lb/lbf/h', 'GENERIC', 'Mach coefficient of dry TSFC'),
  tsfcWet0: P(1.6, 'lb/lbf/h', 'GENERIC', 'Mattingly: c = (1.6 + 0.27 M)√θ at max AB'),
  tsfcWetM: P(0.27, 'lb/lbf/h', 'GENERIC', 'Mach coefficient of wet TSFC'),
  idleFuelFlow: P(0.06, 'kg/s', 'GENERIC', 'Minimum fuel flow per engine'),
  nozzleY: P(1.55, 'm', 'EST', 'Lateral offset of each engine axis'),
  nozzleArm: P(8.2, 'm', 'EST', 'Nozzle exit distance aft of CG (TVC moment arm)'),
  tvcMax: P(15, 'deg', 'ASSUMED', 'Thrust-vector deflection limit (pitch and yaw), configurable'),
  tvcRate: P(60, 'deg/s', 'ASSUMED', 'Thrust-vector actuator rate'),
  windmillN: P(14, '%', 'GENERIC', 'Windmilling core speed at M 0.8 (failed engine)'),
  relightMinCas: P(90, 'm/s', 'GENERIC', 'Minimum CAS for an airborne relight'),
  relightMaxAlt: P(12000, 'm', 'GENERIC', 'Maximum altitude for an airborne relight'),
};

export const ACTUATORS = {
  stabRate: P(60, 'deg/s', 'GENERIC', 'Stabilator rate limit'),
  ailRate: P(80, 'deg/s', 'GENERIC', 'Aileron / flaperon rate limit'),
  finRate: P(60, 'deg/s', 'GENERIC', 'Fin rate limit'),
  levconRate: P(30, 'deg/s', 'GENERIC', 'LEVCON rate limit'),
  lefRate: P(25, 'deg/s', 'GENERIC', 'Leading-edge flap rate limit'),
  servoTau: P(0.035, 's', 'GENERIC', 'Servo bandwidth time constant'),
  gearTime: P(7, 's', 'GENERIC', 'Gear extension / retraction time'),
  airbrakeTime: P(1.5, 's', 'GENERIC', 'Air-brake deployment time'),
};

export const LIMITS = {
  nzMax: P(9, 'g', 'PUBLIC', 'Positive load-factor limit (open sources)'),
  nzMin: P(-3, 'g', 'GENERIC', 'Negative load-factor limit'),
  aoaLimitNormal: P(26, 'deg', 'ASSUMED', 'Generic FCS AoA limit in normal mode'),
  aoaLimitHighAlpha: P(70, 'deg', 'ASSUMED', 'Generic AoA limit in high-α research mode'),
  vmaxCas: P(390, 'm/s', 'GENERIC', 'Generic maximum CAS (≈1400 km/h) — overspeed caution'),
  mmax: P(2.0, '–', 'PUBLIC', 'Maximum Mach (open sources) — overspeed caution'),
  gearVmax: P(140, 'm/s', 'GENERIC', 'Maximum CAS with gear extended (≈500 km/h)'),
  sinkRateCrash: P(6, 'm/s', 'GENERIC', 'Touchdown sink rate treated as structural failure'),
};

/** All tables for the documentation panel. */
export const PARAMETER_TABLES: { title: string; params: Record<string, Param> }[] = [
  { title: 'Mass and inertia', params: MASS },
  { title: 'Aerodynamics', params: AERO },
  { title: 'Propulsion', params: PROPULSION },
  { title: 'Actuators', params: ACTUATORS },
  { title: 'Limits', params: LIMITS },
];
