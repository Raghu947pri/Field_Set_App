/**
 * MODULE 5 — PROPULSION: single afterburning turbofan (simplified, physically consistent).
 *
 * Installed thrust lapse — Mattingly, "Aircraft Engine Design" (2002), low-bypass mixed-flow
 * turbofan:
 *     θ0 = (T/T_SL)(1 + 0.2M²),   δ0 = (P/P_SL)(1 + 0.2M²)^3.5
 *     max AB:  α_wet = δ0                          (θ0 ≤ TR),  δ0·[1 − 3.5(θ0 − TR)/θ0]  (θ0 > TR)
 *     MIL:     α_dry = r·δ0                        (θ0 ≤ TR),  r·δ0·[1 − 3.8(θ0 − TR)/θ0] (θ0 > TR)
 *   with r = F_dry,SLS / F_wet,SLS (Mattingly uses 0.6) and TR the throttle ratio.
 * Part power: F_dry = F_MIL·(N/100)^m, m chosen so that idle (N_idle) gives the idle thrust
 *   fraction; the lever schedules thrust linearly (lever → thrust fraction → N command).
 * Spool dynamics: first-order lag with a speed-dependent time constant (slower near idle),
 *   discretised exactly over each step.
 * Afterburner: requires N ≥ 95 %, light-off delay, first-order build-up from a minimum stage.
 * Fuel flow: Mattingly TSFC models c_dry = (0.9 + 0.30M)√θ, c_wet = (1.6 + 0.27M)√θ
 *   [lb/(lbf·h)], with a part-power penalty and a minimum (idle) flow.
 * EGT: lagged steady-state value T_t2 + ΔT_MIL·(N/100)³; a simple controller limits N so the
 *   steady-state EGT does not exceed a GENERIC limit (this produces the realistic loss of thrust
 *   at high Mach where the inlet total temperature is high).
 *
 * All engine numbers are open-source rounded figures or GENERIC class values — see su57Data.ts.
 * This is NOT a model of the real AL-41F1 / izdeliye 117 engine's performance.
 */
import { PROPULSION } from '../aircraft/su57Data';
import { clamp, lagExact } from '../core/math';
import { P0_ISA, T0_ISA } from '../core/constants';

const LB_PER_LBF_H_TO_SI = 0.45359237 / (4.4482216 * 3600); // kg/(N·s)

export interface FlightCondition {
  T: number; // static temperature, K
  P: number; // static pressure, Pa
  mach: number;
  qbar: number; // Pa
  cas: number; // m/s
  alt: number; // m
  onGround: boolean;
}

export interface EngineCommand {
  lever: number; // 0..1 (milDetent = MIL, 1 = max AB)
  master: boolean; // engine master switch (fuel/ignition)
}

export const MIL_DETENT = PROPULSION.milDetent.value;
const N_IDLE = PROPULSION.nIdle.value;
const IDLE_FRAC = PROPULSION.idleThrustFrac.value;
const M_EXP = Math.log(IDLE_FRAC) / Math.log(N_IDLE / 100);
const R_DRY = PROPULSION.thrustDrySLS.value / PROPULSION.thrustWetSLS.value;
const TR = PROPULSION.throttleRatio.value;

export interface Lapse {
  theta0: number;
  delta0: number;
  alphaDry: number;
  alphaWet: number;
  Tt2: number;
}

export function thrustLapse(fc: FlightCondition): Lapse {
  const k = 1 + 0.2 * fc.mach * fc.mach;
  const theta0 = (fc.T / T0_ISA) * k;
  const delta0 = (fc.P / P0_ISA) * Math.pow(k, 3.5);
  const over = theta0 > TR ? (theta0 - TR) / theta0 : 0;
  const alphaWet = Math.max(0, delta0 * (1 - 3.5 * over));
  const alphaDry = Math.max(0, R_DRY * delta0 * (1 - 3.8 * over));
  return { theta0, delta0, alphaDry, alphaWet, Tt2: fc.T * k };
}

/** Core speed (%) giving a thrust fraction f of MIL thrust. */
export function nForThrustFraction(f: number): number {
  return 100 * Math.pow(clamp(f, IDLE_FRAC, 1), 1 / M_EXP);
}

/** Fraction of MIL thrust at core speed N (%). */
export function thrustFractionAtN(n: number): number {
  return n <= 0 ? 0 : Math.pow(clamp(n, 0, 100) / 100, M_EXP);
}

/** Lever → commanded core speed (dry range). */
export function leverToN(lever: number): number {
  const dry = clamp(lever / MIL_DETENT, 0, 1);
  return nForThrustFraction(IDLE_FRAC + (1 - IDLE_FRAC) * dry);
}

/** Lever → afterburner demand 0..1 (0 below the detent). */
export function leverToAb(lever: number): number {
  return lever > MIL_DETENT + 1e-6 ? clamp((lever - MIL_DETENT) / (1 - MIL_DETENT), 0, 1) : 0;
}

export function egtSteady(n: number, Tt2: number): number {
  return Tt2 + PROPULSION.egtRiseMil.value * Math.pow(clamp(n, 0, 110) / 100, 3);
}

export function tsfcDry(mach: number, T: number): number {
  return (PROPULSION.tsfcDry0.value + PROPULSION.tsfcDryM.value * mach) * Math.sqrt(T / T0_ISA) * LB_PER_LBF_H_TO_SI;
}

export function tsfcWet(mach: number, T: number): number {
  return (PROPULSION.tsfcWet0.value + PROPULSION.tsfcWetM.value * mach) * Math.sqrt(T / T0_ISA) * LB_PER_LBF_H_TO_SI;
}

export interface EngineOutputs {
  thrust: number;
  thrustDry: number;
  thrustAb: number;
  fuelFlow: number;
}

export class Engine {
  readonly id: 'L' | 'R';
  /** Core speed, %. */
  n = 0;
  /** Exhaust gas temperature, K. */
  egt = 288.15;
  /** Afterburner level 0..1 (actual). */
  ab = 0;
  abLit = false;
  private abTimer = 0;
  /** Engine is lit and producing power. */
  running = false;
  /** Failure injected by the user (stops the engine, prevents relight). */
  failed = false;
  private relightTimer = 0;
  limiting = false;
  thrust = 0;
  thrustDry = 0;
  thrustAb = 0;
  fuelFlow = 0;
  nozzle = 0.5;
  warnings: string[] = [];
  lever = 0;

  constructor(id: 'L' | 'R') {
    this.id = id;
  }

  /** Put the engine directly in a steady state for a given lever (used by trim/scenario set-up). */
  setSteady(lever: number, fc: FlightCondition): void {
    this.running = true;
    this.failed = false;
    this.lever = lever;
    const lapse = thrustLapse(fc);
    const nLim = this.nLimit(lapse.Tt2);
    this.n = Math.min(leverToN(lever), nLim);
    const abDemand = leverToAb(lever);
    this.ab = abDemand > 0 && this.n >= 95 ? PROPULSION.abMinFrac.value + (1 - PROPULSION.abMinFrac.value) * abDemand : 0;
    this.abLit = this.ab > 0;
    this.abTimer = this.abLit ? PROPULSION.abDelay.value : 0;
    this.egt = egtSteady(this.n, lapse.Tt2);
    this.evaluate(fc, lapse);
  }

  /** Steady-state net thrust for a lever position (pure function, used by the trim solver). */
  static steadyThrust(lever: number, fc: FlightCondition): number {
    const e = new Engine('L');
    e.setSteady(lever, fc);
    return e.thrust;
  }

  shutdown(): void {
    this.running = false;
    this.abLit = false;
  }

  private nLimit(Tt2: number): number {
    const limitK = PROPULSION.egtLimit.value + 273.15;
    const head = (limitK - Tt2) / PROPULSION.egtRiseMil.value;
    return head <= 0 ? 0 : Math.min(100, 100 * Math.cbrt(head));
  }

  step(dt: number, cmd: EngineCommand, fc: FlightCondition, fuelAvailable: boolean): void {
    this.lever = clamp(cmd.lever, 0, 1);
    this.warnings = [];
    const lapse = thrustLapse(fc);

    // ── Run state logic (flame-out, failures, relight).
    if (this.failed || !cmd.master || !fuelAvailable) {
      if (this.running && !fuelAvailable) this.warnings.push('FLAMEOUT');
      this.running = false;
      this.relightTimer = 0;
    } else if (!this.running) {
      // Relight / start: on the ground the starter motors the core; in flight the windmilling
      // core is lit when inside the (GENERIC) relight envelope.
      const inEnvelope = fc.onGround || (fc.cas >= PROPULSION.relightMinCas.value && fc.alt <= PROPULSION.relightMaxAlt.value);
      if (inEnvelope) {
        this.relightTimer += dt;
        if (fc.onGround) this.n = lagExact(this.n, 26, 3.0, dt);
        if (this.relightTimer > 3 && this.n > 12) this.running = true;
      } else {
        this.relightTimer = 0;
        this.warnings.push('RELIGHT ENV');
      }
    }

    // ── Spool dynamics.
    if (this.running) {
      const nLim = this.nLimit(lapse.Tt2);
      const nCmdRaw = leverToN(this.lever);
      const nCmd = Math.min(nCmdRaw, nLim);
      this.limiting = nCmdRaw > nLim + 0.05;
      const x = clamp((this.n - N_IDLE) / (100 - N_IDLE), 0, 1);
      let tau = PROPULSION.spoolTauLow.value + (PROPULSION.spoolTauHigh.value - PROPULSION.spoolTauLow.value) * x;
      if (this.n < N_IDLE) tau = 1.6; // start-up acceleration to idle
      if (nCmd < this.n) tau *= PROPULSION.spoolDecelFactor.value;
      this.n = lagExact(this.n, nCmd, tau, dt);
    } else {
      this.limiting = false;
      const nWm = PROPULSION.windmillN.value * clamp(fc.mach / 0.8, 0, 1.6);
      if (!fc.onGround || this.relightTimer === 0) this.n = lagExact(this.n, nWm, 4.0, dt);
    }

    // ── Afterburner.
    const abDemand = this.running ? leverToAb(this.lever) : 0;
    if (abDemand > 0 && this.n >= 95) {
      this.abTimer += dt;
      if (this.abTimer >= PROPULSION.abDelay.value) this.abLit = true;
    } else {
      this.abTimer = 0;
      this.abLit = false;
    }
    const abTarget = this.abLit ? PROPULSION.abMinFrac.value + (1 - PROPULSION.abMinFrac.value) * abDemand : 0;
    this.ab = lagExact(this.ab, abTarget, this.abLit ? PROPULSION.abTau.value : 0.25, dt);
    if (this.ab < 1e-4 && !this.abLit) this.ab = 0;

    // ── EGT.
    const egtTarget = this.running ? egtSteady(this.n, lapse.Tt2) : lapse.Tt2 + 60 * (this.n / 100);
    this.egt = lagExact(this.egt, egtTarget, this.running ? PROPULSION.egtTau.value : 12, dt);
    if (this.egt - 273.15 > PROPULSION.egtLimit.value + 5) this.warnings.push('EGT');
    if (this.limiting) this.warnings.push('EGT LIMIT');
    if (this.failed) this.warnings.push('ENG FAIL');

    this.evaluate(fc, lapse);
  }

  /** Thrust, fuel flow and nozzle position from the current internal state. */
  private evaluate(fc: FlightCondition, lapse: Lapse): void {
    const Fwet0 = PROPULSION.thrustWetSLS.value;
    const Fmil = lapse.alphaDry * Fwet0;
    const Fmax = Math.max(lapse.alphaWet * Fwet0, Fmil);
    if (this.running) {
      const frac = thrustFractionAtN(this.n);
      this.thrustDry = Fmil * frac;
      this.thrustAb = (Fmax - Fmil) * this.ab;
      this.thrust = this.thrustDry + this.thrustAb;
      const cDry = tsfcDry(fc.mach, fc.T) * (1 + 0.6 * (1 - frac) * (1 - frac));
      const cWet = tsfcWet(fc.mach, fc.T);
      const cMil = tsfcDry(fc.mach, fc.T);
      const cAb = Fmax > Fmil + 1 ? (cWet * Fmax - cMil * Fmil) / (Fmax - Fmil) : cWet;
      const minFlow = PROPULSION.idleFuelFlow.value * Math.max(lapse.delta0, 0.25);
      this.fuelFlow = Math.max(minFlow, cDry * this.thrustDry) + cAb * this.thrustAb;
      this.nozzle = this.ab > 0 ? 0.4 + 0.6 * this.ab : 0.4 + 0.25 * (1 - frac);
    } else {
      // Windmilling: inlet/ram drag of the unlit engine (GENERIC equivalent flat-plate area).
      this.thrustDry = 0;
      this.thrustAb = 0;
      this.thrust = -0.25 * fc.qbar;
      this.fuelFlow = 0;
      this.nozzle = 0.7;
    }
  }
}
