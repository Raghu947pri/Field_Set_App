/**
 * SimSnapshot — the read-only view of the simulation state handed to every consumer
 * (renderer, instruments, HUD, telemetry, UI). Produced by Simulation.snapshot() after each
 * frame's physics steps. All values SI unless stated; angles in radians.
 *
 * Consumers must treat it as immutable data and must not import physics internals.
 */
import type { Quat, Vec3 } from '../core/math';

export type FcsMode = 'DIRECT' | 'SAS' | 'CAS';

export interface EngineSnapshot {
  id: 'L' | 'R';
  running: boolean;
  failed: boolean;
  /** Throttle lever position 0..1 (0 idle, `milDetent` = max dry, 1 = max afterburner). */
  throttle: number;
  /** Core spool speed, % of maximum. */
  n2: number;
  /** Exhaust gas temperature, °C. */
  egtC: number;
  /** EGT limit used by the (generic) engine controller, °C. */
  egtLimitC: number;
  /** Fuel flow, kg/s (dry + afterburner). */
  fuelFlow: number;
  /** Total installed gross thrust, N. */
  thrust: number;
  /** Dry (core) thrust component, N. */
  thrustDry: number;
  /** Afterburner level 0..1 (0 = off). */
  afterburner: number;
  abLit: boolean;
  /** Normalised nozzle exit area 0 (closed, idle) .. 1 (fully open, max AB). */
  nozzle: number;
  /** Actual thrust-vector deflections, rad (pitch + = nose-up, yaw + = nose-right). */
  tvcPitch: number;
  tvcYaw: number;
  /** Engine-controller limiter active (EGT / spool), for annunciation. */
  limiting: boolean;
  warnings: string[];
}

export interface SurfaceSnapshot {
  stabL: number;
  stabR: number;
  aileronL: number;
  aileronR: number;
  flaperonL: number;
  flaperonR: number;
  finL: number;
  finR: number;
  levconL: number;
  levconR: number;
  lefL: number;
  lefR: number;
  /** Air-brake deployment 0..1 (implemented as split control-surface deflection). */
  airbrake: number;
  /** Landing gear position 0 (up & locked) .. 1 (down & locked). */
  gear: number;
}

export interface ControlInputSnapshot {
  stickPitch: number; // -1..1, + aft
  stickRoll: number; // -1..1, + right
  pedals: number; // -1..1, + right
  throttle: number; // 0..1 (both engines unless split)
  throttleL: number;
  throttleR: number;
  wheelBrake: number; // 0..1
  airbrakeCmd: boolean;
  gearCmdDown: boolean;
  pitchTrim: number; // -1..1
}

export interface AtmosSnapshot {
  T: number; // K
  P: number; // Pa
  rho: number; // kg/m³
  a: number; // speed of sound, m/s
  mu: number; // dynamic viscosity, Pa·s
  sigma: number; // density ratio ρ/ρ0
  deltaISA: number; // K
  visibility: number; // m
}

export interface WheelSnapshot {
  id: 'nose' | 'mainL' | 'mainR';
  compression: number; // m
  load: number; // N (normal force)
  onGround: boolean;
}

export interface AutopilotSnapshot {
  altHold: boolean;
  hdgHold: boolean;
  spdHold: boolean;
  altTarget: number; // m
  hdgTarget: number; // rad
  spdTarget: number; // m/s CAS
  testInput: string | null; // name of active automated test input, if any
}

export interface SimSnapshot {
  t: number; // simulation time since scenario start, s
  frame: number; // physics step counter

  // ── Position (NED, m) / attitude
  posN: number;
  posE: number;
  alt: number; // m above MSL (runway at 0)
  altAGL: number; // m above terrain
  q: Quat; // body→NED
  heading: number; // ψ, rad [0, 2π)
  pitch: number; // θ, rad
  roll: number; // φ, rad

  // ── Velocities
  vN: number;
  vE: number;
  vD: number;
  groundSpeed: number; // m/s
  verticalSpeed: number; // m/s, + up
  track: number; // rad
  flightPath: number; // γ, rad
  u: number; // body inertial velocity, m/s
  v: number;
  w: number;
  tas: number; // true airspeed, m/s
  eas: number; // equivalent airspeed, m/s
  cas: number; // calibrated airspeed (= indicated, no position error modelled), m/s
  mach: number;
  qbar: number; // dynamic pressure, Pa

  // ── Rates, angles, accelerations
  p: number; // rad/s
  qRate: number; // rad/s (pitch rate; named qRate to avoid clash with quaternion)
  r: number; // rad/s
  alpha: number; // rad
  beta: number; // rad
  alphaDot: number; // rad/s
  accelBody: Vec3; // inertial acceleration in body axes, m/s²
  nx: number; // load factor along body x (specific force / g)
  ny: number;
  nz: number; // + in a pull-up (= −f_z / g)
  gPeakPos: number; // max nz since reset
  gPeakNeg: number; // min nz since reset

  // ── Aerodynamics (wind-axis coefficients, reference S, b, c̄)
  CL: number;
  CD: number;
  CY: number;
  Cl: number; // rolling-moment coefficient
  Cm: number;
  Cn: number;
  lift: number; // N
  drag: number; // N
  sideForce: number; // N
  liftToDrag: number;
  stallBlend: number; // 0 = attached-flow model, 1 = fully separated (flat-plate) model
  forceAeroBody: Vec3; // N
  forceThrustBody: Vec3; // N
  forceGearBody: Vec3; // N
  forceGravityBody: Vec3; // N
  momentBody: Vec3; // total moment about CG, N·m
  reynolds: number; // based on MAC

  // ── Propulsion / mass
  engines: [EngineSnapshot, EngineSnapshot];
  thrustTotal: number; // N
  fuelMass: number; // kg
  fuelCapacity: number; // kg
  fuelFlowTotal: number; // kg/s
  mass: number; // kg
  weight: number; // N

  // ── Environment
  atmos: AtmosSnapshot;
  windNED: Vec3; // mean wind at aircraft (velocity of the air mass), m/s
  gustBody: Vec3; // turbulence velocity in body axes, m/s

  // ── Controls & systems
  input: ControlInputSnapshot;
  surfaces: SurfaceSnapshot;
  fcsMode: FcsMode;
  aoaLimit: number; // rad (active limit)
  gLimitPos: number;
  gLimitNeg: number;
  tvcEnabled: boolean;
  limiter: { aoa: boolean; g: boolean };
  autopilot: AutopilotSnapshot;
  wheels: WheelSnapshot[];
  weightOnWheels: boolean;

  // ── Annunciations
  flags: {
    onGround: boolean;
    stall: boolean;
    overspeed: boolean;
    overG: boolean;
    gearUnsafe: boolean;
    lowFuel: boolean;
    crashed: boolean;
  };
  warnings: string[]; // master caution / warning messages (text)
  crashReason: string | null;
}
