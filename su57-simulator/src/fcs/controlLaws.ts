/**
 * MODULE 7 — FLIGHT CONTROL SYSTEM: control laws, schedules, control allocation and autopilot.
 *
 * ────────────────────────────────────────────────────────────────────────────────────────────
 *  IMPORTANT: these are GENERIC research control laws written for this simulator. They are NOT
 *  the Su-57's flight-control system, whose laws, gains and limits are not public.
 * ────────────────────────────────────────────────────────────────────────────────────────────
 *
 *  DIRECT  Stick/pedals map linearly to surface deflections (plus manual pitch trim). With the
 *          (assumed) relaxed static stability the airframe is unstable in pitch in this mode.
 *  SAS     DIRECT plus stability augmentation: pitch-rate and α feedback (artificial static
 *          stability), roll damper, yaw damper (washed-out r) and β feedback. Gains scheduled
 *          with 1/q̄.
 *  CAS     Rate-command / attitude-hold law built on nonlinear dynamic inversion (NDI):
 *            pitch: q_cmd from stick (g- and rate-limited, turn-compensated), AoA and g limiters;
 *                   q̇_des = kq·e + kqi·∫e ; M_req = Iyy q̇_des + (Ixx−Izz)pr + Ixz(p²−r²)
 *            roll : p_cmd from stick (bank hold when released), ṗ_des = kp·e + kpi·∫e
 *            yaw  : r_cmd = turn coordination + stability-axis roll term + kβ(β − β_cmd)
 *          Control moments = required − onboard-model estimate of the bare-airframe moment,
 *          allocated to aerodynamic surfaces first and to thrust vectoring for the residual
 *          ("daisy-chain" allocation). Integrators have anti-windup.
 *  Schedules (all modes): leading-edge flaps with α/Mach, LEVCON with α, high-lift flaperons
 *  with gear lever and CAS, air-brake as split surfaces.
 *  Autopilot (CAS only): altitude, heading and speed (auto-throttle) hold.
 */
import { B_REF, C_REF, S_REF } from '../aircraft/geometry';
import { AERO, LIMITS, PROPULSION } from '../aircraft/su57Data';
import { longitudinalStatic, separationBlend } from '../aero/aeroModel';
import { controlMachFactor } from '../aero/compressibility';
import { clamp, smoothstep, wrapPi } from '../core/math';
import { G0 } from '../core/constants';
import type { FcsConfig, FcsSensors, PilotInput, SurfaceCommands } from './types';

const D2R = Math.PI / 180;

export const DEFAULT_FCS_CONFIG: FcsConfig = {
  mode: 'CAS',
  aoaLimit: LIMITS.aoaLimitNormal.value * D2R,
  highAlphaMode: false,
  aoaLimitHigh: LIMITS.aoaLimitHighAlpha.value * D2R,
  gMax: LIMITS.nzMax.value,
  gMin: LIMITS.nzMin.value,
  tvcEnabled: true,
  rollRateMax: 240 * D2R,
  pitchRateMax: 30 * D2R,
  gains: {
    kq: 5.0,
    kqi: 6.0,
    kp: 6.0,
    kpi: 2.0,
    kr: 3.0,
    kbeta: 1.5,
    sasKq: 0.35,
    sasKalpha: 0.25,
    sasKp: 0.12,
    sasKr: 0.6,
  },
};

const STAB_MIN = -30 * D2R;
const STAB_MAX = 15 * D2R;
const AIL_MAX = 20 * D2R;
const FIN_MAX = 25 * D2R;
const LEVCON_PITCH_RATIO = 0.4; // LEVCON deflection per stabilator deflection (nose-down = LE down)
const STAB_ROLL_RATIO = 0.5; // differential stabilator per unit roll command
const THRUST_Z = PROPULSION.nozzleArm.value; // used as TVC arm
const ENGINE_Z = 0.55; // thrust line below CG, m

export interface Schedules {
  lef: number;
  flap: number;
  ailDroop: number;
  levconSched: number;
}

/** Automatic surface schedules shared by all modes (and by the trim solver). */
export function computeSchedules(alpha: number, mach: number, cas: number, gearDown: boolean, wow: boolean): Schedules {
  const lef = wow ? 0 : clamp(alpha - 2 * D2R, 0, 30 * D2R) * (1 - smoothstep(0.9, 1.1, mach));
  const flapFrac = gearDown ? clamp((130 - cas) / 30, 0, 1) : 0;
  return {
    lef,
    flap: 20 * D2R * flapFrac,
    ailDroop: 10 * D2R * flapFrac,
    levconSched: wow ? 0 : clamp(-0.5 * (alpha - 12 * D2R), -20 * D2R, 10 * D2R),
  };
}

export interface MixInput {
  de: number;
  da: number;
  dr: number;
  levcon: number;
  lef: number;
  flap: number;
  ailDroop: number;
  airbrake: number;
  gearDown: boolean;
  tvp: number;
  tvy: number;
  tvMax: number;
}

/** Logical channels → physical surface commands (incl. differential tails and split air-brake). */
export function mixSurfaces(m: MixInput): SurfaceCommands {
  const de = clamp(m.de, STAB_MIN, STAB_MAX);
  const da = clamp(m.da, -AIL_MAX, AIL_MAX);
  const dr = clamp(m.dr, -FIN_MAX, FIN_MAX);
  const stabDiff = clamp(STAB_ROLL_RATIO * da, -10 * D2R, 10 * D2R);
  const finToe = 20 * D2R * m.airbrake;
  return {
    stabL: de + stabDiff,
    stabR: de - stabDiff,
    aileronL: da + m.ailDroop + 18 * D2R * m.airbrake,
    aileronR: -da + m.ailDroop + 18 * D2R * m.airbrake,
    flaperonL: da + m.flap - 12 * D2R * m.airbrake,
    flaperonR: -da + m.flap - 12 * D2R * m.airbrake,
    finL: dr + finToe,
    finR: dr - finToe,
    levconL: m.levcon,
    levconR: m.levcon,
    lefL: m.lef,
    lefR: m.lef,
    airbrake: m.airbrake,
    gear: m.gearDown ? 1 : 0,
    tvcPitch: clamp(m.tvp, -m.tvMax, m.tvMax),
    tvcYaw: clamp(m.tvy, -m.tvMax, m.tvMax),
  };
}

/** LEVCON command for a mode in steady flight. */
export function levconFor(mode: FcsConfig['mode'], levconSched: number, de: number): number {
  return mode === 'DIRECT' ? 0 : mode === 'SAS' ? levconSched : levconSched - LEVCON_PITCH_RATIO * de;
}

export interface AutopilotState {
  altHold: boolean;
  hdgHold: boolean;
  spdHold: boolean;
  altTarget: number;
  hdgTarget: number;
  spdTarget: number; // CAS, m/s
}

export interface FcsOutput {
  cmd: SurfaceCommands;
  /** Throttle lever override from the auto-throttle (null = pilot lever). */
  throttleOverride: number | null;
}

export class FlightControlSystem {
  config: FcsConfig;
  ap: AutopilotState = { altHold: false, hdgHold: false, spdHold: false, altTarget: 0, hdgTarget: 0, spdTarget: 150 };
  limiterAoa = false;
  limiterG = false;
  /** Diagnostics (rad/s). */
  qCmd = 0;
  pCmd = 0;
  rCmd = 0;
  private qInt = 0;
  private pInt = 0;
  private trimDE = 0;
  private airborneTime = 0;
  private rWash = 0;
  private atInt = 0;
  private atBase = 0.6;

  constructor(config: Partial<FcsConfig> = {}) {
    this.config = { ...DEFAULT_FCS_CONFIG, ...config, gains: { ...DEFAULT_FCS_CONFIG.gains, ...(config.gains ?? {}) } };
  }

  /** Reset internal states. `trimDE` initialises the DIRECT/SAS trim for a bumpless start. */
  reset(opts: { trimDE?: number; airborne?: boolean; throttle?: number } = {}): void {
    this.qInt = 0;
    this.pInt = 0;
    this.rWash = 0;
    this.trimDE = opts.trimDE ?? 0;
    this.airborneTime = opts.airborne ? 10 : 0;
    this.atInt = 0;
    this.atBase = opts.throttle ?? 0.6;
    this.limiterAoa = this.limiterG = false;
  }

  setMode(mode: FcsConfig['mode']): void {
    if (mode !== this.config.mode) {
      this.config.mode = mode;
      this.qInt = 0;
      this.pInt = 0;
    }
  }

  get activeAoaLimit(): number {
    return this.config.highAlphaMode ? this.config.aoaLimitHigh : this.config.aoaLimit;
  }

  update(inp: PilotInput, s: FcsSensors, currentThrottle: number): FcsOutput {
    const c = this.config;
    const g = c.gains;
    const dt = s.dt;
    const V = Math.max(s.tas, 30);
    const qS = s.qbar * S_REF;
    this.limiterAoa = false;
    this.limiterG = false;

    // ── Manual trim (DIRECT / SAS): ±2°/s trim rate.
    this.trimDE = clamp(this.trimDE - inp.pitchTrim * 2 * D2R * dt, -10 * D2R, 10 * D2R);

    // ── Schedules (all modes).
    const wow = s.weightOnWheels;
    this.airborneTime = wow ? 0 : this.airborneTime + dt;
    const { lef, flap, ailDroop, levconSched } = computeSchedules(s.alpha, s.mach, s.cas, inp.gearDown, wow);
    const airbrake = inp.airbrake ? 1 : 0;

    // ── Direct law (also used on the ground in every mode).
    const deDirect = -inp.stickPitch * (inp.stickPitch > 0 ? -STAB_MIN : STAB_MAX) + this.trimDE;
    const daDirect = inp.stickRoll * AIL_MAX;
    const drDirect = -inp.pedals * FIN_MAX;
    const tvMax = c.tvcEnabled ? PROPULSION.tvcMax.value * D2R : 0;

    let de = deDirect;
    let da = daDirect;
    let dr = drDirect;
    let tvp = inp.stickPitch * tvMax;
    let tvy = inp.pedals * tvMax;
    let levcon = c.mode === 'DIRECT' ? 0 : levconSched;
    let throttleOverride: number | null = null;

    const gs = clamp(20000 / Math.max(s.qbar, 1), 0.25, 3); // 1/q̄ gain schedule (q̄_ref = 20 kPa)

    // Ground / take-off law (SAS & CAS): direct stick authority for rotation plus pitch-rate
    // damping (rotation rate ≈ 5–7°/s at full aft stick) and a tail-strike protection that
    // reduces nose-up command above 8° pitch [generic design]. CAS blends out of it after lift-off.
    const deGround = deDirect - this.trimDE + 3.0 * s.q + 3.0 * Math.max(0, s.theta - 8 * D2R);
    if (c.mode !== 'DIRECT' && wow) {
      de = deGround;
      tvp = 0;
      tvy = 0;
    } else if (c.mode === 'SAS') {
      de += g.sasKq * gs * s.q + g.sasKalpha * gs * s.alpha;
      da -= g.sasKp * gs * s.p;
      // Washout filter on yaw rate (τ = 1 s) for the yaw damper.
      this.rWash += (s.r - this.rWash) * Math.min(1, dt / 1.0);
      dr += g.sasKr * gs * (s.r - this.rWash) - 0.4 * gs * s.beta;
      tvp = clamp(tvp - 0.5 * s.q, -tvMax, tvMax);
    }

    if (c.mode === 'CAS' && !wow) {
      const blend = smoothstep(0, 1.5, this.airborneTime);
      const cas = this.casLaw(inp, s, V, qS, levconSched, tvMax);
      de = (1 - blend) * deGround + blend * cas.de;
      da = (1 - blend) * da + blend * cas.da;
      dr = (1 - blend) * dr + blend * cas.dr;
      tvp = (1 - blend) * tvp + blend * cas.tvp;
      tvy = (1 - blend) * tvy + blend * cas.tvy;
      levcon = levconSched - LEVCON_PITCH_RATIO * (de - this.trimDE * (1 - blend));
      if (this.ap.spdHold) throttleOverride = this.autothrottle(s, currentThrottle, dt);
    } else {
      this.qInt = 0;
      this.pInt = 0;
      this.qCmd = s.q;
      this.pCmd = s.p;
      this.rCmd = s.r;
    }

    // ── Mixer: logical channels → physical surfaces.
    const cmd = mixSurfaces({ de, da, dr, levcon, lef, flap, ailDroop, airbrake, gearDown: inp.gearDown, tvp, tvy, tvMax });
    return { cmd, throttleOverride };
  }

  /** CAS / NDI law. Returns logical channel commands. */
  private casLaw(inp: PilotInput, s: FcsSensors, V: number, qS: number, levconSched: number, tvMax: number) {
    const c = this.config;
    const g = c.gains;
    const dt = s.dt;
    const { p, q, r } = s;
    // Turn compensation uses the body-axis gravity components (cosθ·sinφ, cosθ·cosφ) instead of
    // Euler angles, so it stays well behaved through vertical and inverted attitudes.
    // Level-turn pitch rate (g/V)·cosθ·sinφ·tanφ = (g/V)·gy²/gz, bounded at ≈75° bank (n ≤ 3.9).
    const gy = s.gravY;
    const gz = Math.max(s.gravZ, 0.26);

    // ── Pitch command.
    // Faded out smoothly towards inverted flight (no automatic pull towards the ground, and no
    // discontinuity that would make the response depend on the time step).
    const qBank = (((G0 / V) * gy * gy) / gz) * smoothstep(-0.1, 0.26, s.gravZ);
    // Powered-approach (gear down) gains: pitch-rate authority reduced to 12°/s.
    const qRateMax = inp.gearDown ? Math.min(c.pitchRateMax, 12 * D2R) : c.pitchRateMax;
    const qUp = Math.min(qRateMax, Math.max(0.05, ((c.gMax - 1) * G0) / V));
    const qDn = Math.min(qRateMax, Math.max(0.05, ((1 - c.gMin) * G0) / V));
    let qCmd = qBank + (inp.stickPitch >= 0 ? inp.stickPitch * qUp : inp.stickPitch * qDn);

    // Altitude hold (outer loop on flight-path angle) when the stick is neutral.
    if (this.ap.altHold && Math.abs(inp.stickPitch) < 0.05) {
      const vsCmd = clamp(0.12 * (this.ap.altTarget - s.alt), -60, 60);
      const gammaCmd = Math.asin(clamp(vsCmd / V, -0.5, 0.5));
      qCmd = qBank * Math.cos(s.gamma) + clamp(1.2 * (gammaCmd - s.gamma), -6 * D2R, 6 * D2R);
    }

    // AoA limiter (proportional pitch-rate authority reduction approaching the limit). In high-α
    // research mode the extended limit is only available with the stick well aft, so releasing the
    // stick recovers to the normal-mode limit automatically.
    const aLim = c.highAlphaMode
      ? c.aoaLimit + (c.aoaLimitHigh - c.aoaLimit) * clamp((inp.stickPitch - 0.2) / 0.6, 0, 1)
      : c.aoaLimit;
    const qAlphaMax = 2.0 * (aLim - s.alpha) + Math.min(qBank, 0.05);
    if (qCmd > qAlphaMax) {
      qCmd = qAlphaMax;
      this.limiterAoa = true;
    }
    const qAlphaMin = 1.5 * (-15 * D2R - s.alpha);
    if (qCmd < qAlphaMin) qCmd = qAlphaMin;
    // g limiter.
    const gMargin = 0.4;
    if (s.nz > c.gMax - gMargin) {
      qCmd = Math.min(qCmd, q - (2.5 * (s.nz - (c.gMax - gMargin)) * G0) / V);
      this.limiterG = true;
    }
    if (s.nz < c.gMin + gMargin) {
      qCmd = Math.max(qCmd, q + (2.5 * (c.gMin + gMargin - s.nz) * G0) / V);
      this.limiterG = true;
    }
    this.qCmd = qCmd;

    // ── Roll command.
    const alphaFade = 1 - 0.7 * smoothstep(15 * D2R, 35 * D2R, Math.abs(s.alpha));
    const qbarFade = clamp(s.qbar / 6000, 0.3, 1);
    const pMax = c.rollRateMax * alphaFade * qbarFade * (c.highAlphaMode ? 0.6 : 1);
    let pCmd = inp.stickRoll * pMax;
    if (this.ap.hdgHold && Math.abs(inp.stickRoll) < 0.05) {
      const e = wrapPi(this.ap.hdgTarget - s.psi);
      const phiCmd = clamp(2.5 * e, -35 * D2R, 35 * D2R);
      pCmd = clamp(1.5 * (phiCmd - s.phi), -20 * D2R, 20 * D2R);
      this.pInt = 0;
    } else if (this.ap.altHold && Math.abs(inp.stickRoll) < 0.05 && Math.abs(s.phi) < 5 * D2R) {
      pCmd = clamp(-1.0 * s.phi, -5 * D2R, 5 * D2R); // gentle wings-level with altitude hold
      this.pInt = 0;
    }
    this.pCmd = pCmd;

    // ── Yaw command.
    const betaCmd = -inp.pedals * 8 * D2R;
    const rCoord = (G0 / V) * gy;
    const rCmd = rCoord + p * Math.tan(clamp(s.alpha, -20 * D2R, 45 * D2R)) + g.kbeta * (s.beta - betaCmd);
    this.rCmd = rCmd;

    // ── Desired accelerations (NDI outer loops).
    const eq = qCmd - q;
    const ep = pCmd - p;
    const er = rCmd - r;
    const qIntPrev = this.qInt;
    const pIntPrev = this.pInt;
    // Integrators are bounded (≈ ±0.6 rad/s² of trim authority) and bled off while an envelope
    // limiter is active, so they cannot wind up during limiter-dominated manoeuvres.
    if (this.limiterAoa || this.limiterG) this.qInt *= Math.max(0, 1 - 2 * dt);
    else this.qInt = clamp(this.qInt + eq * dt, -0.1, 0.1);
    this.pInt = clamp(this.pInt + ep * dt, -0.1, 0.1);
    const qdotDes = g.kq * eq + g.kqi * this.qInt;
    const pdotDes = g.kp * ep + g.kpi * this.pInt;
    const rdotDes = g.kr * er;

    const { Ixx, Iyy, Izz, Ixz } = s;
    const Mreq = Iyy * qdotDes + (Ixx - Izz) * p * r + Ixz * (p * p - r * r);
    const Lreq = Ixx * pdotDes - Ixz * rdotDes + (Izz - Iyy) * q * r - Ixz * p * q;
    const Nreq = Izz * rdotDes - Ixz * pdotDes + (Iyy - Ixx) * p * q + Ixz * q * r;

    // ── Onboard model of the bare-airframe moments (static table + nominal derivatives).
    const sigma = separationBlend(s.alpha, s.mach);
    const kM = controlMachFactor(s.mach);
    const etaE = (1 - 0.5 * sigma) * kM;
    const etaRoll = (1 - 0.7 * sigma) * kM * (s.mach > 1 ? 0.85 : 1);
    const etaFin = (1 - 0.7 * sigma) * kM;
    const Vn = Math.max(s.tas, 1);
    const qHat = (q * C_REF) / (2 * Vn);
    const pHat = (p * B_REF) / (2 * Vn);
    const rHat = (r * B_REF) / (2 * Vn);
    const lon = longitudinalStatic(s.alpha, s.mach);
    const cb2 = Math.cos(s.beta) ** 2;
    const M0 =
      qS * C_REF * (lon.Cm * cb2 + AERO.Cmq.value * (1 - 0.3 * sigma) * qHat + AERO.Cmlevcon.value * levconSched) +
      s.thrustTotal * ENGINE_Z;
    const sb = Math.sin(s.beta);
    const aC = clamp(s.alpha, -0.3, 0.6);
    const Clb = (AERO.Clbeta0.value + AERO.ClbetaAlpha.value * aC) * (1 - 0.5 * sigma);
    const L0 = qS * B_REF * (Clb * sb + AERO.Clp.value * (1 - 0.6 * sigma) * pHat + (AERO.Clr0.value + AERO.ClrCL.value * lon.CLatt * (1 - sigma)) * rHat);
    const sn = smoothstep(20 * D2R, 40 * D2R, Math.abs(s.alpha));
    const Cnb = AERO.Cnbeta0.value * (1 - sn) + AERO.CnbetaHigh.value * sn;
    const N0 = qS * B_REF * (Cnb * sb + AERO.Cnr.value * (1 - 0.5 * sigma) * rHat + AERO.CnpCL.value * lon.CLatt * (1 - sigma) * pHat);

    // ── Pitch allocation: stabilators (+ coupled LEVCON) first, TVC for the residual.
    const Be = qS * C_REF * (AERO.Cmde.value * etaE - LEVCON_PITCH_RATIO * AERO.Cmlevcon.value);
    const dM = Mreq - M0;
    const Btv = tvMax > 0 ? Math.max(s.thrustTotal, 0) * THRUST_Z : 0;
    // At low dynamic pressure a share of the demand is given to TVC up front (split, not added);
    // the aerodynamic surfaces take the rest and TVC also absorbs whatever they cannot deliver.
    const tvShare = Btv > 1 ? 0.3 * (1 - smoothstep(1500, 3500, s.qbar)) : 0;
    const dMaero = (1 - tvShare) * dM;
    const de = clamp(Math.abs(Be) > 1 ? dMaero / Be : 0, STAB_MIN, STAB_MAX);
    let tvp = 0;
    if (Btv > 1) tvp = clamp((dM - Be * de) / Btv, -tvMax, tvMax);
    const resM = dM - Be * de - Btv * tvp; // moment demand that could not be met
    // Anti-windup: stop integrating if saturated in the direction of the error.
    if (Math.abs(resM) > 1 && Math.sign(resM) === Math.sign(eq)) this.qInt = qIntPrev;

    // ── Roll/yaw allocation: solve the 2×2 surface problem, TVC yaw for the residual.
    const ClaTot = AERO.ClAil.value + AERO.ClFlap.value + STAB_ROLL_RATIO * AERO.ClStab.value;
    const BLa = qS * B_REF * ClaTot * etaRoll;
    const BLr = qS * B_REF * AERO.Cldr.value * etaFin;
    const BNa = qS * B_REF * 2 * AERO.Cnda.value * etaRoll;
    const BNr = qS * B_REF * AERO.Cndr.value * etaFin;
    const dL = Lreq - L0;
    const dN = Nreq - N0;
    const det = BLa * BNr - BLr * BNa;
    let da = 0;
    let dr = 0;
    if (Math.abs(det) > 1) {
      da = (dL * BNr - BLr * dN) / det;
      dr = (BLa * dN - BNa * dL) / det;
    }
    const daSat = clamp(da, -AIL_MAX, AIL_MAX);
    const drSat = clamp(dr, -FIN_MAX, FIN_MAX);
    const resL = dL - BLa * daSat - BLr * drSat;
    let resN = dN - BNa * daSat - BNr * drSat;
    let tvy = 0;
    if (tvMax > 0 && Btv > 1) {
      tvy = clamp(resN / Btv, -tvMax, tvMax);
      resN -= Btv * tvy;
    }
    if (Math.abs(resL) > 1 && Math.sign(resL) === Math.sign(ep)) this.pInt = pIntPrev;

    return { de, da: daSat, dr: drSat, tvp, tvy };
  }

  /**
   * Initialise the CAS pitch integrator so that, at the current (trimmed) condition, the NDI law
   * outputs exactly `deTrim` — bumpless start from a trimmed state.
   */
  initializeCasTrim(deTrim: number, s: FcsSensors, gearDown: boolean): void {
    const sch = computeSchedules(s.alpha, s.mach, s.cas, gearDown, false);
    const sigma = separationBlend(s.alpha, s.mach);
    const etaE = (1 - 0.5 * sigma) * controlMachFactor(s.mach);
    const qS = s.qbar * S_REF;
    const lon = longitudinalStatic(s.alpha, s.mach);
    const M0 = qS * C_REF * (lon.Cm + AERO.Cmlevcon.value * sch.levconSched) + s.thrustTotal * ENGINE_Z;
    const Be = qS * C_REF * (AERO.Cmde.value * etaE - LEVCON_PITCH_RATIO * AERO.Cmlevcon.value);
    const kqi = this.config.gains.kqi;
    this.qInt = clamp((deTrim * Be + M0) / (s.Iyy * kqi), -0.1, 0.1);
    this.pInt = 0;
    this.airborneTime = 10;
    this.trimDE = deTrim;
  }

  private autothrottle(s: FcsSensors, current: number, dt: number): number {
    const e = this.ap.spdTarget - s.cas;
    this.atInt = clamp(this.atInt + e * dt, -150, 150);
    const lever = this.atBase + 0.025 * e + 0.004 * this.atInt;
    // Rate-limit lever motion (10 %/s) for smooth engine response.
    const out = clamp(current + clamp(lever - current, -0.1 * dt, 0.1 * dt), 0, 1);
    if ((out <= 0 && e < 0) || (out >= 1 && e > 0)) this.atInt -= e * dt;
    return out;
  }

  /** Engage the auto-throttle around the current lever position (bumpless). */
  engageAutothrottle(lever: number, casTarget: number): void {
    this.atBase = lever;
    this.atInt = 0;
    this.ap.spdTarget = casTarget;
    this.ap.spdHold = true;
  }
}
