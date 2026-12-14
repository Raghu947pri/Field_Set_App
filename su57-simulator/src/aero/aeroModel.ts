/**
 * MODULE 4 — AERODYNAMIC MODEL (real-time).
 *
 * Coefficient build-up valid over the full ±180° angle-of-attack and sideslip range:
 *
 *  Longitudinal (symmetry-plane flow, angle α):
 *    attached:  CL_att = CL0·cos²α + Kp(M)·sinα·cos²α + Kv·cosα·sinα·|sinα|      (Polhamus 1966)
 *               CD_att = CD0(M) + (1−s)·K(M)·CL_att²·φ_ge + s·CL_att·tanα          (s: suction loss)
 *    separated: CN = CD90·sinα, CA = CD0·cosα  →  CL_fp = (CD90−CD0)sinα cosα,
 *               CD_fp = CD90 sin²α + CD0 cos²α                                     (flat plate, Hoerner)
 *    blend:     C = (1−σ)·C_att + σ·C_fp,   σ(α) = ½(1 + tanh((|α| − α_b)/w))      (σ = 1 for |α| ≥ 90°)
 *    moment:    Cm_att = Cm0 + CN_att·x_cp(α),  x_cp = x_ac(M) + Δx_v·(CL_vortex/CL_att)
 *               Cm_fp  = CN_fp·x_cp90 ;  Cm_static = (1−σ)Cm_att + σ·Cm_fp
 *  Crossflow principle for sideslip: the symmetry-plane forces scale with cos²β and the lateral
 *  force follows CY_b = CYβ·sinβ·|cosβ| − CY90·sinβ·|sinβ|.
 *
 *  Lift  L = ½ ρ V² S CL   and   Drag D = ½ ρ V² S CD   (wind axes) — the reported L and D are
 *  recomputed by projecting the final body-axis force onto the wind axes, so they always equal
 *  ½ρV²S·C of the force actually applied.
 *
 *  Rotary and control derivatives are linear in the non-dimensional rates (p̂ = pb/2V,
 *  q̂ = qc̄/2V, r̂ = rb/2V) and deflections, with documented effectiveness losses at high α
 *  and Mach. All coefficients are referenced to S = 78.8 m², b = 14.1 m, c̄ = 6.73 m about the
 *  CG reference point. Values: src/aircraft/su57Data.ts (tags EST/ASSUMED — not Su-57 data).
 */
import { B_REF, C_REF, S_REF } from '../aircraft/geometry';
import { AERO } from '../aircraft/su57Data';
import { clamp, smoothstep, type Vec3 } from '../core/math';
import {
  alphaBreakMachShift,
  cd0,
  clAlpha,
  controlMachFactor,
  inducedK,
  staticMargin,
  vortexMachFactor,
} from './compressibility';

const D2R = Math.PI / 180;

/** Physical control-surface positions (rad) and configuration fractions. */
export interface AeroControls {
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
  airbrake: number; // 0..1
  gear: number; // 0..1
}

export const NEUTRAL_CONTROLS: AeroControls = {
  stabL: 0,
  stabR: 0,
  aileronL: 0,
  aileronR: 0,
  flaperonL: 0,
  flaperonR: 0,
  finL: 0,
  finR: 0,
  levconL: 0,
  levconR: 0,
  lefL: 0,
  lefR: 0,
  airbrake: 0,
  gear: 0,
};

export interface AeroInput {
  /** Air-relative velocity in body axes (aircraft velocity minus wind & gusts), m/s. */
  uA: number;
  vA: number;
  wA: number;
  /** Body angular rates relative to the air mass, rad/s. */
  p: number;
  q: number;
  r: number;
  alphaDot: number; // rad/s (lagged estimate)
  rho: number;
  a: number; // speed of sound
  mu: number;
  hAGL: number; // height of the CG above ground, m (ground effect)
  controls: AeroControls;
}

export interface AeroOutput {
  V: number;
  alpha: number;
  beta: number;
  mach: number;
  qbar: number;
  reynolds: number;
  /** Wind-axis coefficients of the applied force. */
  CL: number;
  CD: number;
  CY: number;
  /** Body-axis force coefficients. */
  CX: number;
  CYb: number;
  CZ: number;
  /** Moment coefficients about the CG (body axes). */
  Cl: number;
  Cm: number;
  Cn: number;
  force: Vec3; // N, body axes
  moment: Vec3; // N·m, body axes
  lift: number;
  drag: number;
  side: number;
  stallBlend: number;
  groundEffect: number; // φ (1 = out of ground effect)
}

/** Static longitudinal coefficients in the symmetry plane (no rates, no controls). */
export interface LongitudinalStatic {
  CL: number;
  CD: number;
  CN: number;
  CA: number;
  Cm: number;
  sigma: number;
  CLatt: number;
  CLvortex: number;
}

/** Separation blend σ(α) for given Mach and leading-edge-flap deflection. */
export function separationBlend(alpha: number, mach: number, lef = 0): number {
  const a = Math.abs(alpha);
  if (a >= Math.PI / 2) return 1;
  if (alpha >= 0) {
    const ab = AERO.alphaBreakPos.value * D2R + 4 * D2R * clamp(lef / (30 * D2R), 0, 1) - alphaBreakMachShift(mach);
    return 0.5 * (1 + Math.tanh((alpha - ab) / (AERO.breakWidthPos.value * D2R)));
  }
  const ab = AERO.alphaBreakNeg.value * D2R - 0.5 * alphaBreakMachShift(mach);
  return 0.5 * (1 + Math.tanh((-alpha - ab) / (AERO.breakWidthNeg.value * D2R)));
}

/** Leading-edge-suction loss fraction s(α): 0 → K·CL², 1 → CL·tanα. */
export function suctionLoss(alpha: number): number {
  return smoothstep(AERO.suctionLossStart.value * D2R, AERO.suctionLossEnd.value * D2R, Math.abs(alpha));
}

/** McCormick ground-effect factor on induced drag; h = height of the wing above ground. */
export function groundEffectFactor(h: number, span = B_REF): number {
  if (h <= 0) return 0.0;
  const x = (16 * h) / span;
  return (x * x) / (1 + x * x);
}

export function longitudinalStatic(alpha: number, mach: number, lef = 0, phiGE = 1): LongitudinalStatic {
  const sa = Math.sin(alpha);
  const ca = Math.cos(alpha);
  const sigma = separationBlend(alpha, mach, lef);
  const CD0 = cd0(mach);
  // Attached-flow model (only meaningful for |α| < 90°, where cos α > 0).
  let CLatt = 0;
  let CLv = 0;
  let CDatt = CD0;
  if (ca > 0) {
    const Kp = clAlpha(mach);
    const Kv = (alpha >= 0 ? AERO.KvPos.value : AERO.KvNeg.value) * vortexMachFactor(mach);
    CLv = Kv * ca * sa * Math.abs(sa);
    CLatt = AERO.CL0.value * ca * ca + Kp * sa * ca * ca + CLv;
    // Mild lift increase in ground effect (≈ +8 % of lift at touchdown height) [EST].
    CLatt *= 1 + 0.08 * (1 - phiGE);
    const s = suctionLoss(alpha);
    const tanA = Math.tan(clamp(alpha, -80 * D2R, 80 * D2R));
    CDatt = CD0 + (1 - s) * inducedK(mach) * CLatt * CLatt * phiGE + s * CLatt * tanA;
  }
  // Separated (flat-plate) model.
  const CD90 = AERO.CD90.value;
  const CLfp = (CD90 - CD0) * sa * ca;
  const CDfp = CD90 * sa * sa + CD0 * ca * ca;
  const CL = (1 - sigma) * CLatt + sigma * CLfp;
  const CD = (1 - sigma) * CDatt + sigma * CDfp;
  // Pitching moment from normal force and a moving centre of pressure (positive = forward of CG, in c̄).
  const CNatt = CLatt * ca + CDatt * sa;
  const xac = -staticMargin(mach);
  const fv = Math.abs(CLatt) > 1e-6 ? clamp(CLv / CLatt, 0, 1) : 0;
  const xcp = xac + AERO.vortexCpShift.value * fv;
  const CmAtt = AERO.Cm0.value * ca * ca + CNatt * xcp;
  const CNfp = CD90 * sa;
  const CmFp = CNfp * AERO.cp90.value;
  const Cm = (1 - sigma) * CmAtt + sigma * CmFp;
  const CN = CL * ca + CD * sa;
  const CA = CD * ca - CL * sa;
  return { CL, CD, CN, CA, Cm, sigma, CLatt, CLvortex: CLv };
}

/**
 * Full aerodynamic forces and moments.
 */
export function computeAero(inp: AeroInput): AeroOutput {
  const { uA, vA, wA, rho, a, mu, controls: c } = inp;
  const V2 = uA * uA + vA * vA + wA * wA;
  const V = Math.sqrt(V2);
  const Vn = Math.max(V, 1); // for non-dimensional rates
  const alpha = Math.atan2(wA, uA);
  const beta = V > 1e-6 ? Math.asin(clamp(vA / V, -1, 1)) : 0;
  const mach = V / a;
  const qbar = 0.5 * rho * V2;
  const reynolds = (rho * V * C_REF) / mu;

  // Effective control channels from physical surface positions.
  const de = 0.5 * (c.stabL + c.stabR);
  const dStab = 0.5 * (c.stabL - c.stabR); // + = right roll
  const dAil = 0.5 * (c.aileronL - c.aileronR); // + = right roll
  const dFlp = 0.5 * (c.flaperonL - c.flaperonR);
  const teSym = 0.6 * 0.5 * (c.flaperonL + c.flaperonR) + 0.4 * 0.5 * (c.aileronL + c.aileronR);
  const dr = 0.5 * (c.finL + c.finR);
  const dlc = 0.5 * (c.levconL + c.levconR);
  const lef = 0.5 * (c.lefL + c.lefR);

  const hWing = Math.max(inp.hAGL - 0.1, 0.05);
  const phiGE = groundEffectFactor(hWing);
  const lon = longitudinalStatic(alpha, mach, lef, phiGE);
  const sigma = lon.sigma;
  const ca = Math.cos(alpha);
  const sa = Math.sin(alpha);
  const cb = Math.cos(beta);
  const sb = Math.sin(beta);
  const cb2 = cb * cb;

  const kM = controlMachFactor(mach);
  const etaE = (1 - 0.5 * sigma) * kM;
  const etaRoll = (1 - 0.7 * sigma) * kM * (mach > 1 ? 0.85 : 1);
  const etaFin = (1 - 0.7 * sigma) * kM;

  const pHat = (inp.p * B_REF) / (2 * Vn);
  const qHat = (inp.q * C_REF) / (2 * Vn);
  const rHat = (inp.r * B_REF) / (2 * Vn);
  const adHat = (inp.alphaDot * C_REF) / (2 * Vn);

  // ── Longitudinal increments (wind axes in the symmetry plane).
  const attached = 1 - sigma;
  const dCL =
    (AERO.CLde.value * de * etaE + AERO.CLlevcon.value * dlc + AERO.CLte.value * teSym * (1 - 0.5 * sigma)) * ca +
    AERO.CLq.value * qHat * attached;
  const dCD =
    AERO.CDtrim.value * de * de +
    AERO.CDte.value * teSym * teSym +
    AERO.dCDairbrake.value * clamp(c.airbrake, 0, 1) +
    AERO.dCDgear.value * clamp(c.gear, 0, 1);
  const CLsym = lon.CL + dCL;
  const CDsym = lon.CD + dCD;
  // Body-axis force coefficients of the symmetry-plane part, scaled by cos²β (crossflow).
  const CXsym = (CLsym * sa - CDsym * ca) * cb2;
  const CZsym = (-CLsym * ca - CDsym * sa) * cb2;
  // Lateral force (body y).
  const CYb =
    AERO.CYbeta.value * sb * Math.abs(cb) -
    AERO.CY90.value * sb * Math.abs(sb) +
    AERO.CYdr.value * dr * etaFin +
    AERO.CYr.value * rHat * attached +
    AERO.CYp.value * pHat;
  const CX = CXsym;
  const CZ = CZsym;

  // ── Moments.
  const CLforDeriv = lon.CLatt;
  const alphaClamped = clamp(alpha, -0.3, 0.6);
  const Clbeta = (AERO.Clbeta0.value + AERO.ClbetaAlpha.value * alphaClamped) * (1 - 0.5 * sigma);
  const Clp = AERO.Clp.value * (1 - 0.6 * sigma);
  const Clr = AERO.Clr0.value + AERO.ClrCL.value * CLforDeriv * attached;
  const Cl =
    Clbeta * sb +
    Clp * pHat +
    Clr * rHat +
    (AERO.ClAil.value * dAil + AERO.ClFlap.value * dFlp + AERO.ClStab.value * dStab) * etaRoll +
    AERO.Cldr.value * dr * etaFin;

  const Cmq = AERO.Cmq.value * (1 - 0.3 * sigma);
  const Cm =
    lon.Cm * cb2 +
    Cmq * qHat +
    AERO.Cmadot.value * adHat * attached +
    AERO.Cmde.value * de * etaE +
    AERO.Cmlevcon.value * dlc +
    AERO.Cmte.value * teSym * (1 - 0.5 * sigma);

  const sn = smoothstep(20 * D2R, 40 * D2R, Math.abs(alpha));
  const Cnbeta = AERO.Cnbeta0.value * (1 - sn) + AERO.CnbetaHigh.value * sn;
  const Cnr = AERO.Cnr.value * (1 - 0.5 * sigma);
  const Cnp = AERO.CnpCL.value * CLforDeriv * attached;
  const Cn =
    Cnbeta * sb +
    Cnr * rHat +
    Cnp * pHat +
    AERO.Cndr.value * dr * etaFin +
    AERO.Cnda.value * (dAil + dFlp) * etaRoll;

  const qS = qbar * S_REF;
  const force: Vec3 = { x: qS * CX, y: qS * CYb, z: qS * CZ };
  const moment: Vec3 = { x: qS * B_REF * Cl, y: qS * C_REF * Cm, z: qS * B_REF * Cn };

  // Project the applied force onto wind axes (x_w along the relative wind).
  // Unit vectors of wind axes in body coordinates:
  //   x_w = ( cosα cosβ,  sinβ,  sinα cosβ)
  //   y_w = (−cosα sinβ,  cosβ, −sinα sinβ)
  //   z_w = (−sinα,       0,     cosα)
  const drag = -(force.x * ca * cb + force.y * sb + force.z * sa * cb);
  const side = -force.x * ca * sb + force.y * cb - force.z * sa * sb;
  const lift = -(-force.x * sa + force.z * ca);
  const CL = qS > 1e-9 ? lift / qS : lon.CL;
  const CD = qS > 1e-9 ? drag / qS : lon.CD;
  const CY = qS > 1e-9 ? side / qS : 0;

  return {
    V,
    alpha,
    beta,
    mach,
    qbar,
    reynolds,
    CL,
    CD,
    CY,
    CX,
    CYb,
    CZ,
    Cl,
    Cm,
    Cn,
    force,
    moment,
    lift,
    drag,
    side,
    stallBlend: sigma,
    groundEffect: phiGE,
  };
}

/** Maximum lift coefficient of the static model at a Mach number (search over α). */
export function clMax(mach: number, lef = 0): { clMax: number; alpha: number } {
  let best = -Infinity, bestA = 0;
  for (let a = 0; a <= 70; a += 0.25) {
    const cl = longitudinalStatic(a * D2R, mach, lef).CL;
    if (cl > best) {
      best = cl;
      bestA = a;
    }
  }
  return { clMax: best, alpha: bestA * D2R };
}
