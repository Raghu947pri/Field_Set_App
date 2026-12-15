/**
 * MODULE 3 — FLIGHT DYNAMICS ENGINE: simulation orchestrator.
 *
 * Fixed physics step (default 1/240 s) advanced by an accumulator from the real frame time
 * (×time-scale), so results do not depend on the display frame rate. Each step:
 *   1. air data & sensors from the current state
 *   2. flight-control laws → surface / TVC / throttle commands
 *   3. actuators (rate limits, servo lags)
 *   4. propulsion (spool, afterburner, EGT, fuel burn) and mass-property update
 *   5. Dryden turbulence update (once per step)
 *   6. RK4 integration of the 6-DOF equations; aerodynamic, gear and gravity forces are
 *      re-evaluated at every RK4 stage, thrust is held over the step
 *   7. outputs, limits, crash detection
 * Deterministic: same initial condition, seed and inputs ⇒ bit-identical trajectories.
 */
import { CONTROL_SURFACES } from '../aircraft/geometry';
import { LIMITS, MASS } from '../aircraft/su57Data';
import { computeAero, type AeroOutput } from '../aero/aeroModel';
import { G0 } from '../core/constants';
import {
  clamp,
  qFromEuler,
  qRotate,
  qRotateInv,
  qToEuler,
  vNorm,
  type Vec3,
} from '../core/math';
import { Environment, type EnvironmentConfig, type EnvironmentSample } from '../environment/environment';
import { ActuatorSet } from '../fcs/actuators';
import { FlightControlSystem, computeSchedules, levconFor, mixSurfaces } from '../fcs/controlLaws';
import type { FcsConfig, FcsSensors, PilotInput } from '../fcs/types';
import { NEUTRAL_INPUT } from '../fcs/types';
import type { FlightCondition } from '../propulsion/engine';
import { MIL_DETENT } from '../propulsion/engine';
import { PropulsionSystem } from '../propulsion/propulsion';
import { calibratedAirspeed, equivalentAirspeed } from './airData';
import { gearForces, steeringAngle, type GearResult } from './gear';
import { derivative, makeMassProps, rk4Step, stateIsFinite, type MassProps, type RigidState } from './rigidBody';
import type { EngineSnapshot, SimSnapshot } from './snapshot';
import { trimLevelFlight } from './trim';

const D2R = Math.PI / 180;
export const MODEL_VERSION = 'su57-fdm 1.0.0';

export interface InitialCondition {
  onGround: boolean;
  posN: number;
  posE: number;
  alt: number; // m MSL (ignored on the ground)
  headingDeg: number;
  tas: number; // m/s (ignored on the ground)
  gammaDeg: number; // flight-path angle for the trim
  gearDown: boolean;
  fuelFraction: number; // 0..1 of max internal fuel
  /** Throttle lever for ground starts (airborne starts are trimmed). */
  throttle: number;
  /** Trim the aircraft for steady straight flight (airborne starts). */
  trim: boolean;
}

export const DEFAULT_IC: InitialCondition = {
  onGround: false,
  posN: 0,
  posE: -8000,
  alt: 3000,
  headingDeg: 90,
  tas: 200,
  gammaDeg: 0,
  gearDown: false,
  fuelFraction: 0.6,
  throttle: 0,
  trim: true,
};

export interface SimOptions {
  dt: number;
  seed: number;
  environment: Partial<EnvironmentConfig>;
  fcs: Partial<FcsConfig>;
}

interface AirState {
  vAir: Vec3; // air-relative body velocity
  wAir: Vec3; // body rates relative to air
  tas: number;
  alpha: number;
  beta: number;
}

export interface TrimReport {
  converged: boolean;
  alpha: number;
  de: number;
  lever: number;
  iterations: number;
  residual: number;
  message: string;
}

export class Simulation {
  dt: number;
  readonly env: Environment;
  readonly prop: PropulsionSystem;
  readonly fcs: FlightControlSystem;
  readonly act: ActuatorSet;
  state: RigidState;
  mp: MassProps;
  t = 0;
  frame = 0;
  seed: number;
  ic: InitialCondition;
  lastTrim: TrimReport | null = null;
  /** True after a crash or numerical failure; step() does nothing until reset. */
  halted = false;
  crashReason: string | null = null;
  private accumulator = 0;
  private alphaPrev = 0;
  private alphaDot = 0;
  private lastInput: PilotInput = { ...NEUTRAL_INPUT };
  private lastAero!: AeroOutput;
  private lastGear!: GearResult;
  private lastEnv!: EnvironmentSample;
  private lastAccel: Vec3 = { x: 0, y: 0, z: 0 };
  private lastLever: [number, number] = [0, 0];
  private gPeak: [number, number] = [1, 1];
  private warningsLatched: string[] = [];

  constructor(opts: Partial<SimOptions> = {}) {
    this.dt = opts.dt ?? 1 / 240;
    this.seed = opts.seed ?? 1234;
    this.env = new Environment({ ...opts.environment, turbulenceSeed: opts.environment?.turbulenceSeed ?? this.seed });
    this.prop = new PropulsionSystem();
    this.fcs = new FlightControlSystem(opts.fcs);
    this.act = new ActuatorSet();
    this.mp = this.massProps();
    this.ic = { ...DEFAULT_IC };
    this.state = { pos: { x: 0, y: 0, z: -3000 }, vel: { x: 200, y: 0, z: 0 }, q: qFromEuler(Math.PI / 2, 0, 0), w: { x: 0, y: 0, z: 0 } };
    this.reset(this.ic);
  }

  // ───────────────────────────── Set-up ─────────────────────────────

  massProps(): MassProps {
    const m = MASS.empty.value + MASS.crew.value + this.prop.fuelMass;
    const k = m / MASS.refMass.value;
    return makeMassProps(m, MASS.Ixx.value * k, MASS.Iyy.value * k, MASS.Izz.value * k, MASS.Ixz.value * k);
  }

  /** Reset to an initial condition (trimmed if requested). */
  reset(ic: InitialCondition = this.ic, seed = this.seed): TrimReport | null {
    this.ic = { ...ic };
    this.seed = seed;
    this.t = 0;
    this.frame = 0;
    this.halted = false;
    this.crashReason = null;
    this.accumulator = 0;
    this.alphaDot = 0;
    this.gPeak = [1, 1];
    this.warningsLatched = [];
    this.env.reset(seed);
    this.prop.fuelMass = clamp(ic.fuelFraction, 0, 1) * this.prop.fuelCapacity;
    this.prop.tvcEnabled = this.fcs.config.tvcEnabled;
    this.mp = this.massProps();
    const psi = ic.headingDeg * D2R;
    this.lastTrim = null;

    if (ic.onGround) {
      // Static-equilibrium estimate: CG 2.16 m above the runway, level, then settle.
      this.state = { pos: { x: ic.posN, y: ic.posE, z: -2.16 }, vel: { x: 0, y: 0, z: 0 }, q: qFromEuler(psi, 0, 0), w: { x: 0, y: 0, z: 0 } };
      const gearDown = true;
      const sch = computeSchedules(0, 0, 0, gearDown, true);
      this.act.setImmediate(mixSurfaces({ de: 0, da: 0, dr: 0, levcon: 0, lef: sch.lef, flap: sch.flap, ailDroop: sch.ailDroop, airbrake: 0, gearDown, tvp: 0, tvy: 0, tvMax: 0 }));
      this.prop.setSteady(clamp(ic.throttle, 0, 1), this.flightCondition(0, 0, true));
      this.fcs.reset({ airborne: false, throttle: ic.throttle });
      this.lastLever = [ic.throttle, ic.throttle];
      this.lastInput = { ...NEUTRAL_INPUT, throttleL: ic.throttle, throttleR: ic.throttle, gearDown: true, wheelBrake: 1 };
      this.evaluateOutputs();
      // Settle on the gear (2 s with brakes, controls neutral), then restart the clock.
      for (let i = 0; i < Math.round(2 / this.dt); i++) this.step(this.lastInput);
      this.state.pos.x = ic.posN;
      this.state.pos.y = ic.posE;
      this.state.vel = { x: 0, y: 0, z: 0 };
      this.t = 0;
      this.frame = 0;
      this.gPeak = [1, 1];
      this.evaluateOutputs();
      return null;
    }

    // Airborne start, trimmed for steady straight flight.
    const report = trimLevelFlight(this, { alt: ic.alt, tas: ic.tas, gamma: ic.gammaDeg * D2R, gearDown: ic.gearDown });
    this.lastTrim = report;
    const theta = report.alpha + ic.gammaDeg * D2R;
    this.state = {
      pos: { x: ic.posN, y: ic.posE, z: -ic.alt },
      vel: { x: ic.tas * Math.cos(report.alpha), y: 0, z: ic.tas * Math.sin(report.alpha) },
      q: qFromEuler(psi, theta, 0),
      w: { x: 0, y: 0, z: 0 },
    };
    const atm = this.env.atmosphereAt(ic.alt);
    const mach = ic.tas / atm.a;
    const cas = calibratedAirspeed(ic.tas, atm.a, atm.P);
    const fc = this.flightCondition(ic.alt, ic.tas, false);
    this.prop.setSteady(report.lever, fc);
    const sch = computeSchedules(report.alpha, mach, cas, ic.gearDown, false);
    const mode = this.fcs.config.mode;
    this.act.setImmediate(
      mixSurfaces({
        de: report.de,
        da: 0,
        dr: 0,
        levcon: levconFor(mode, sch.levconSched, report.de),
        lef: sch.lef,
        flap: sch.flap,
        ailDroop: sch.ailDroop,
        airbrake: 0,
        gearDown: ic.gearDown,
        tvp: 0,
        tvy: 0,
        tvMax: 0,
      }),
    );
    this.act.pos.gear = ic.gearDown ? 1 : 0;
    this.fcs.reset({ trimDE: report.de, airborne: true, throttle: report.lever });
    this.alphaPrev = report.alpha;
    this.lastLever = [report.lever, report.lever];
    this.lastInput = { ...NEUTRAL_INPUT, throttleL: report.lever, throttleR: report.lever, gearDown: ic.gearDown, wheelBrake: 0 };
    this.mp = this.massProps();
    this.evaluateOutputs();
    if (mode === 'CAS') this.fcs.initializeCasTrim(report.de, this.sensors(), ic.gearDown);
    return report;
  }

  /** Flight condition for the propulsion model. */
  flightCondition(alt: number, tas: number, onGround: boolean): FlightCondition {
    const atm = this.env.atmosphereAt(alt);
    return {
      T: atm.T,
      P: atm.P,
      mach: tas / atm.a,
      qbar: 0.5 * atm.rho * tas * tas,
      cas: calibratedAirspeed(tas, atm.a, atm.P),
      alt,
      onGround,
    };
  }

  // ───────────────────────────── Physics ─────────────────────────────

  private airState(s: RigidState, env: EnvironmentSample): AirState {
    const wB = qRotateInv(s.q, env.windNED);
    const vAir = {
      x: s.vel.x - wB.x - env.gustBody.x,
      y: s.vel.y - wB.y - env.gustBody.y,
      z: s.vel.z - wB.z - env.gustBody.z,
    };
    const tas = Math.hypot(vAir.x, vAir.y, vAir.z);
    return {
      vAir,
      wAir: { x: s.w.x - env.gustRates.x, y: s.w.y - env.gustRates.y, z: s.w.z - env.gustRates.z },
      tas,
      alpha: Math.atan2(vAir.z, vAir.x),
      beta: tas > 1e-6 ? Math.asin(clamp(vAir.y / tas, -1, 1)) : 0,
    };
  }

  aeroAt(s: RigidState, env: EnvironmentSample): AeroOutput {
    const air = this.airState(s, env);
    return computeAero({
      uA: air.vAir.x,
      vA: air.vAir.y,
      wA: air.vAir.z,
      p: air.wAir.x,
      q: air.wAir.y,
      r: air.wAir.z,
      alphaDot: this.alphaDot,
      rho: env.atmos.rho,
      a: env.atmos.a,
      mu: env.atmos.mu,
      hAGL: -s.pos.z - this.env.terrainElevation,
      controls: this.act.pos,
    });
  }

  /** Sum of non-gravitational forces & moments at a state (used by RK4 and by the trim). */
  forcesAt(s: RigidState, thrust: { force: Vec3; moment: Vec3 }, steering: number, brake: number): { force: Vec3; moment: Vec3; aero: AeroOutput; gear: GearResult; env: EnvironmentSample } {
    const env = this.env.sample(-s.pos.z);
    const aero = this.aeroAt(s, env);
    const gear = gearForces(s, { position: this.act.pos.gear, brakeL: brake, brakeR: brake, steering }, this.env.terrainElevation);
    return {
      force: {
        x: aero.force.x + thrust.force.x + gear.force.x,
        y: aero.force.y + thrust.force.y + gear.force.y,
        z: aero.force.z + thrust.force.z + gear.force.z,
      },
      moment: {
        x: aero.moment.x + thrust.moment.x + gear.moment.x,
        y: aero.moment.y + thrust.moment.y + gear.moment.y,
        z: aero.moment.z + thrust.moment.z + gear.moment.z,
      },
      aero,
      gear,
      env,
    };
  }

  sensors(): FcsSensors {
    const s = this.state;
    const e = qToEuler(s.q);
    const a = this.lastAero;
    const env = this.lastEnv;
    const vNED = qRotate(s.q, s.vel);
    const gs = Math.hypot(vNED.x, vNED.y);
    const V = Math.hypot(vNED.x, vNED.y, vNED.z);
    const I = this.mp.I;
    return {
      dt: this.dt,
      t: this.t,
      alpha: a.alpha,
      beta: a.beta,
      p: s.w.x,
      q: s.w.y,
      r: s.w.z,
      nz: -(this.lastAccel.z - this.gravityBody().z) / G0,
      ny: (this.lastAccel.y - this.gravityBody().y) / G0,
      tas: a.V,
      cas: calibratedAirspeed(a.V, env.atmos.a, env.atmos.P),
      mach: a.mach,
      qbar: a.qbar,
      theta: e.theta,
      phi: e.phi,
      psi: e.psi,
      gamma: V > 1 ? Math.asin(clamp(-vNED.z / V, -1, 1)) : 0,
      ...(() => {
        const gb = qRotateInv(s.q, { x: 0, y: 0, z: 1 });
        return { gravX: gb.x, gravY: gb.y, gravZ: gb.z };
      })(),
      alt: -s.pos.z,
      verticalSpeed: -vNED.z,
      weightOnWheels: this.weightOnWheels(),
      groundSpeed: gs,
      thrustTotal: this.prop.totalThrust,
      mass: this.mp.mass,
      Ixx: I[0],
      Iyy: I[4],
      Izz: I[8],
      Ixz: -I[2],
    };
  }

  private gravityBody(): Vec3 {
    return qRotateInv(this.state.q, { x: 0, y: 0, z: this.lastEnv.g });
  }

  weightOnWheels(): boolean {
    const w = this.lastGear?.wheels;
    return !!w && w.some((x) => x.id !== 'nose' && x.load > 1000);
  }

  /** Advance exactly one physics step with the given pilot input. */
  step(input: PilotInput): void {
    if (this.halted) return;
    const dt = this.dt;
    this.lastInput = input;

    // 1–2. Sensors and control laws.
    const sens = this.sensors();
    const fcsOut = this.fcs.update(input, sens, this.lastLever[0]);
    const leverL = fcsOut.throttleOverride ?? input.throttleL;
    const leverR = fcsOut.throttleOverride ?? input.throttleR;
    this.lastLever = [leverL, leverR];

    // 3. Actuators.
    this.act.step(dt, fcsOut.cmd);

    // 4. Propulsion and mass properties.
    const alt = -this.state.pos.z;
    const fc: FlightCondition = {
      T: this.lastEnv.atmos.T,
      P: this.lastEnv.atmos.P,
      mach: sens.mach,
      qbar: sens.qbar,
      cas: sens.cas,
      alt,
      onGround: sens.weightOnWheels,
    };
    this.prop.tvcEnabled = this.fcs.config.tvcEnabled;
    this.prop.step(dt, { leverL, leverR, masterL: input.masterL, masterR: input.masterR, tvcPitch: fcsOut.cmd.tvcPitch, tvcYaw: fcsOut.cmd.tvcYaw }, fc);
    this.mp = this.massProps();

    // 5. Turbulence.
    this.env.step(dt, sens.tas, alt - this.env.terrainElevation);

    // 6. Integrate.
    const thrust = this.prop.forceMoment();
    const steering = steeringAngle(input.pedals, sens.groundSpeed);
    const brake = clamp(input.wheelBrake, 0, 1);
    const mp = this.mp;
    const f = (s: RigidState) => {
      const fm = this.forcesAt(s, thrust, steering, brake);
      return derivative(s, fm, mp, fm.env.g);
    };
    const { next } = rk4Step(this.state, f, dt);
    this.state = next;
    this.t += dt;
    this.frame++;

    // 7. Outputs and checks.
    this.evaluateOutputs(thrust, steering, brake);
    const a = this.lastAero.alpha;
    const rawAd = (a - this.alphaPrev) / dt;
    this.alphaDot += (clamp(rawAd, -5, 5) - this.alphaDot) * Math.min(1, dt / 0.05);
    this.alphaPrev = a;
    this.checkLimits();
  }

  /** Recompute output quantities (forces, accelerations) at the current state. */
  private evaluateOutputs(thrust = this.prop.forceMoment(), steering = 0, brake = 0): void {
    const fm = this.forcesAt(this.state, thrust, steering, brake);
    this.lastAero = fm.aero;
    this.lastGear = fm.gear;
    this.lastEnv = fm.env;
    const d = derivative(this.state, fm, this.mp, fm.env.g);
    // Inertial acceleration expressed in body axes: V̇ + ω × V.
    const w = this.state.w, v = this.state.vel;
    this.lastAccel = {
      x: d.dVel.x + (w.y * v.z - w.z * v.y),
      y: d.dVel.y + (w.z * v.x - w.x * v.z),
      z: d.dVel.z + (w.x * v.y - w.y * v.x),
    };
  }

  private checkLimits(): void {
    if (!stateIsFinite(this.state)) {
      this.halt('Numerical failure (non-finite state) — simulation halted');
      return;
    }
    const nz = -(this.lastAccel.z - this.gravityBody().z) / G0;
    if (!this.weightOnWheels()) {
      this.gPeak[0] = Math.max(this.gPeak[0], nz);
      this.gPeak[1] = Math.min(this.gPeak[1], nz);
    }
    if (nz > 1.5 * LIMITS.nzMax.value || nz < 1.5 * LIMITS.nzMin.value) {
      this.halt(`Structural failure: load factor ${nz.toFixed(1)} g exceeded ultimate load (1.5 × limit)`);
      return;
    }
    const g = this.lastGear;
    if (g.anyContact) {
      if (g.maxSinkRate > LIMITS.sinkRateCrash.value) {
        this.halt(`Hard landing: contact sink rate ${g.maxSinkRate.toFixed(1)} m/s (limit ${LIMITS.sinkRateCrash.value} m/s)`);
        return;
      }
      if (g.bellyContact) {
        const gearDown = this.act.pos.gear > 0.98;
        if (!gearDown || g.maxSinkRate > 2) {
          this.halt(gearDown ? 'Airframe struck the ground' : 'Gear-up ground contact (belly landing)');
          return;
        }
        if (!this.warningsLatched.includes('TAIL STRIKE')) this.warningsLatched.push('TAIL STRIKE');
      }
    }
    if (-this.state.pos.z < this.env.terrainElevation - 2) this.halt('Terrain impact');
  }

  private halt(reason: string): void {
    this.halted = true;
    this.crashReason = reason;
  }

  /**
   * Advance the simulation by a wall-clock frame interval (scaled), running as many fixed
   * steps as needed (capped to avoid a spiral of death after long stalls).
   */
  advance(frameDt: number, input: PilotInput | (() => PilotInput), timeScale = 1, maxSteps = 240, onStep?: () => void): number {
    this.accumulator += Math.min(frameDt, 0.25) * timeScale;
    let n = 0;
    while (this.accumulator >= this.dt && n < maxSteps) {
      this.step(typeof input === 'function' ? input() : input);
      this.accumulator -= this.dt;
      n++;
      onStep?.();
      if (this.halted) {
        this.accumulator = 0;
        break;
      }
    }
    if (n >= maxSteps) this.accumulator = 0;
    return n;
  }

  // ───────────────────────────── Snapshot ─────────────────────────────

  snapshot(): SimSnapshot {
    const s = this.state;
    const a = this.lastAero;
    const env = this.lastEnv;
    const e = qToEuler(s.q);
    const vNED = qRotate(s.q, s.vel);
    const gs = Math.hypot(vNED.x, vNED.y);
    const V = Math.hypot(vNED.x, vNED.y, vNED.z);
    const gB = this.gravityBody();
    const acc = this.lastAccel;
    const sf = { x: acc.x - gB.x, y: acc.y - gB.y, z: acc.z - gB.z }; // specific force
    const nz = -sf.z / G0;
    const cas = calibratedAirspeed(a.V, env.atmos.a, env.atmos.P);
    const thrustFM = this.prop.forceMoment();
    const gear = this.lastGear;
    const mass = this.mp.mass;
    const weight = mass * env.g;
    const engines = this.prop.engines.map<EngineSnapshot>((en) => ({
      id: en.id,
      running: en.running,
      failed: en.failed,
      throttle: en.lever,
      n2: en.n,
      egtC: en.egt - 273.15,
      egtLimitC: 850,
      fuelFlow: en.fuelFlow,
      thrust: en.thrust,
      thrustDry: en.thrustDry,
      afterburner: en.ab,
      abLit: en.abLit,
      nozzle: en.nozzle,
      tvcPitch: this.prop.tvcPitch,
      tvcYaw: this.prop.tvcYaw,
      limiting: en.limiting,
      warnings: [...en.warnings],
    })) as [EngineSnapshot, EngineSnapshot];
    const onGround = this.weightOnWheels();
    const alphaStall = a.stallBlend > 0.35 || (a.alpha > 0 && a.alpha > this.fcs.activeAoaLimit + 4 * D2R);
    const flags = {
      onGround,
      stall: !onGround && alphaStall && a.V > 5,
      overspeed: cas > LIMITS.vmaxCas.value || a.mach > LIMITS.mmax.value,
      overG: nz > LIMITS.nzMax.value + 0.05 || nz < LIMITS.nzMin.value - 0.05,
      gearUnsafe: (this.act.pos.gear > 0.02 && this.act.pos.gear < 0.98) || (this.act.pos.gear > 0.5 && cas > LIMITS.gearVmax.value),
      lowFuel: this.prop.fuelMass < 0.1 * this.prop.fuelCapacity,
      crashed: this.halted && !!this.crashReason,
    };
    const warnings: string[] = [];
    if (flags.crashed && this.crashReason) warnings.push(this.crashReason);
    if (flags.stall) warnings.push('STALL — high angle of attack / separated flow');
    if (flags.overG) warnings.push('OVER-G');
    if (flags.overspeed) warnings.push('OVERSPEED');
    if (flags.gearUnsafe) warnings.push(this.act.pos.gear > 0.5 && cas > LIMITS.gearVmax.value ? 'GEAR SPEED' : 'GEAR IN TRANSIT');
    if (flags.lowFuel) warnings.push('LOW FUEL');
    for (const en of this.prop.engines) for (const w of en.warnings) warnings.push(`ENG ${en.id}: ${w}`);
    warnings.push(...this.warningsLatched);
    const sv = (k: keyof typeof this.act.pos) => this.act.pos[k];
    void CONTROL_SURFACES;
    return {
      t: this.t,
      frame: this.frame,
      posN: s.pos.x,
      posE: s.pos.y,
      alt: -s.pos.z,
      altAGL: -s.pos.z - this.env.terrainElevation,
      q: { ...s.q },
      heading: e.psi,
      pitch: e.theta,
      roll: e.phi,
      vN: vNED.x,
      vE: vNED.y,
      vD: vNED.z,
      groundSpeed: gs,
      verticalSpeed: -vNED.z,
      track: gs > 0.5 ? (Math.atan2(vNED.y, vNED.x) + 2 * Math.PI) % (2 * Math.PI) : e.psi,
      flightPath: V > 1 ? Math.asin(clamp(-vNED.z / V, -1, 1)) : 0,
      u: s.vel.x,
      v: s.vel.y,
      w: s.vel.z,
      tas: a.V,
      eas: equivalentAirspeed(a.V, env.atmos.rho),
      cas,
      mach: a.mach,
      qbar: a.qbar,
      p: s.w.x,
      qRate: s.w.y,
      r: s.w.z,
      alpha: a.alpha,
      beta: a.beta,
      alphaDot: this.alphaDot,
      accelBody: { ...acc },
      nx: sf.x / G0,
      ny: sf.y / G0,
      nz,
      gPeakPos: this.gPeak[0],
      gPeakNeg: this.gPeak[1],
      CL: a.CL,
      CD: a.CD,
      CY: a.CY,
      Cl: a.Cl,
      Cm: a.Cm,
      Cn: a.Cn,
      lift: a.lift,
      drag: a.drag,
      sideForce: a.side,
      liftToDrag: Math.abs(a.CD) > 1e-6 ? a.CL / a.CD : 0,
      stallBlend: a.stallBlend,
      forceAeroBody: { ...a.force },
      forceThrustBody: { ...thrustFM.force },
      forceGearBody: { ...gear.force },
      forceGravityBody: { x: gB.x * mass, y: gB.y * mass, z: gB.z * mass },
      momentBody: {
        x: a.moment.x + thrustFM.moment.x + gear.moment.x,
        y: a.moment.y + thrustFM.moment.y + gear.moment.y,
        z: a.moment.z + thrustFM.moment.z + gear.moment.z,
      },
      reynolds: a.reynolds,
      engines,
      thrustTotal: this.prop.totalThrust,
      fuelMass: this.prop.fuelMass,
      fuelCapacity: this.prop.fuelCapacity,
      fuelFlowTotal: this.prop.totalFuelFlow,
      mass,
      weight,
      atmos: {
        T: env.atmos.T,
        P: env.atmos.P,
        rho: env.atmos.rho,
        a: env.atmos.a,
        mu: env.atmos.mu,
        sigma: env.atmos.sigma,
        deltaISA: this.env.config.deltaISA,
        visibility: this.env.config.visibility,
      },
      windNED: { ...env.windNED },
      gustBody: { ...env.gustBody },
      input: {
        stickPitch: this.lastInput.stickPitch,
        stickRoll: this.lastInput.stickRoll,
        pedals: this.lastInput.pedals,
        throttle: 0.5 * (this.lastLever[0] + this.lastLever[1]),
        throttleL: this.lastLever[0],
        throttleR: this.lastLever[1],
        wheelBrake: this.lastInput.wheelBrake,
        airbrakeCmd: this.lastInput.airbrake,
        gearCmdDown: this.lastInput.gearDown,
        pitchTrim: this.lastInput.pitchTrim,
      },
      surfaces: {
        stabL: sv('stabL'),
        stabR: sv('stabR'),
        aileronL: sv('aileronL'),
        aileronR: sv('aileronR'),
        flaperonL: sv('flaperonL'),
        flaperonR: sv('flaperonR'),
        finL: sv('finL'),
        finR: sv('finR'),
        levconL: sv('levconL'),
        levconR: sv('levconR'),
        lefL: sv('lefL'),
        lefR: sv('lefR'),
        airbrake: sv('airbrake'),
        gear: sv('gear'),
      },
      fcsMode: this.fcs.config.mode,
      aoaLimit: this.fcs.activeAoaLimit,
      gLimitPos: this.fcs.config.gMax,
      gLimitNeg: this.fcs.config.gMin,
      tvcEnabled: this.fcs.config.tvcEnabled,
      limiter: { aoa: this.fcs.limiterAoa, g: this.fcs.limiterG },
      autopilot: {
        altHold: this.fcs.ap.altHold,
        hdgHold: this.fcs.ap.hdgHold,
        spdHold: this.fcs.ap.spdHold,
        altTarget: this.fcs.ap.altTarget,
        hdgTarget: this.fcs.ap.hdgTarget,
        spdTarget: this.fcs.ap.spdTarget,
        testInput: null,
      },
      wheels: gear.wheels.map((w) => ({ ...w })),
      weightOnWheels: onGround,
      flags,
      warnings,
      crashReason: this.crashReason,
    };
  }

  /** Total mechanical energy per unit weight (energy height), m. */
  energyHeight(): number {
    const vNED = qRotate(this.state.q, this.state.vel);
    const V2 = vNED.x ** 2 + vNED.y ** 2 + vNED.z ** 2;
    return -this.state.pos.z + V2 / (2 * G0);
  }

  get throttleMilDetent(): number {
    return MIL_DETENT;
  }

  /** Unit vector of the body x axis in NED (for cameras etc.). */
  noseVectorNED(): Vec3 {
    return vNorm(qRotate(this.state.q, { x: 1, y: 0, z: 0 }));
  }
}
