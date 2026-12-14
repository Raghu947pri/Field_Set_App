/**
 * MODULE 4 — AERODYNAMIC MODEL: Mach-number dependent quantities.
 *
 * Built once at start-up from documented formulas, then evaluated with monotone C¹ (PCHIP)
 * interpolation so that the flight model has no derivative jumps across the transonic range.
 *
 *  • Lift-curve slope (potential lift constant Kp of the Polhamus model)
 *      M ≤ 0.85 : DATCOM / Helmbold–Diederich swept-wing formula
 *                 CLα = 2πA / (2 + √(A²β²/κ² · (1 + tan²Λc/2 / β²) + 4)),  β = √(1 − M²)
 *      M ≥ 1.4  : supersonic linear theory with tip relief (Ackeret, Aβ > 1)
 *                 CLα = (4/β)(1 − 1/(2Aβ)),  β = √(M² − 1)
 *      0.85–1.4 : PCHIP bridge through an assumed transonic peak (ASSUMED shape)
 *    multiplied by a wing-body/LEVCON factor kWingBody [EST].
 *  • Zero-lift drag CD0(M): subsonic value with a transonic wave-drag rise peaking near M 1.1 —
 *    typical 5th-generation fighter shape [EST].
 *  • Drag-due-to-lift factor K(M): 1/(π e A) subsonic, Raymer's supersonic expression
 *      K = A(M² − 1) cosΛLE / (4A√(M² − 1) − 2)   for M ≥ 1.2.
 *  • Static margin SM(M): aerodynamic-centre shift aft from subsonic (relaxed stability) to
 *    supersonic [ASSUMED/EST].
 */
import { Pchip } from '../core/interp';
import { AERO } from '../aircraft/su57Data';
import { REFERENCE, REFERENCE_TRAPEZOID } from '../aircraft/geometry';
import { smoothstep } from '../core/math';

const A = REFERENCE.aspectRatio.value;
const LAMBDA_LE = (REFERENCE.leSweep.value * Math.PI) / 180;

/** Half-chord sweep of the reference trapezoid. */
export const TAN_SWEEP_HALF = (() => {
  const t = REFERENCE_TRAPEZOID;
  // body axes: x forward; half-chord line from root to tip
  const rootMid = (t.rootLE.x + t.rootTE.x) / 2;
  const tipMid = (t.tipLE.x + t.tipTE.x) / 2;
  return (rootMid - tipMid) / (t.tipLE.y - t.rootLE.y);
})();

/** DATCOM / Helmbold–Diederich wing lift-curve slope [1/rad], subsonic. */
export function datcomLiftSlope(mach: number, aspect = A, tanHalf = TAN_SWEEP_HALF, kappa = AERO.sectionKappa.value): number {
  const b2 = Math.max(1 - mach * mach, 0.05);
  const root = Math.sqrt(((aspect * aspect * b2) / (kappa * kappa)) * (1 + (tanHalf * tanHalf) / b2) + 4);
  return (2 * Math.PI * aspect) / (2 + root);
}

/** Supersonic linear-theory lift slope with tip relief [1/rad]. */
export function supersonicLiftSlope(mach: number, aspect = A): number {
  const b = Math.sqrt(Math.max(mach * mach - 1, 1e-6));
  return (4 / b) * (1 - 1 / (2 * aspect * b));
}

const kWB = AERO.kWingBody.value;

const clAlphaTable = (() => {
  const Ms = [0, 0.2, 0.4, 0.6, 0.7, 0.8, 0.85];
  const ys = Ms.map((m) => datcomLiftSlope(m) * kWB);
  const peak = datcomLiftSlope(0.85) * kWB * 1.04; // assumed transonic peak (+4 %)
  const sup = [1.4, 1.6, 1.8, 2.0, 2.2, 2.5, 3.0];
  return new Pchip(
    [...Ms, 1.0, ...sup],
    [...ys, peak, ...sup.map((m) => supersonicLiftSlope(m) * kWB)],
  );
})();

/** Potential lift-curve slope of the configuration [1/rad]. */
export function clAlpha(mach: number): number {
  return clAlphaTable.eval(Math.max(0, mach));
}

const cd0Table = new Pchip(
  [0, 0.6, 0.8, 0.88, 0.95, 1.0, 1.05, 1.1, 1.2, 1.4, 1.6, 1.8, 2.0, 2.5, 3.0],
  [1, 1, 1.027, 1.135, 1.568, 1.973, 2.216, 2.27, 2.216, 2.027, 1.865, 1.757, 1.676, 1.595, 1.55],
);

/** Zero-lift drag coefficient (clean). */
export function cd0(mach: number): number {
  return AERO.CD0.value * cd0Table.eval(Math.max(0, mach));
}

const kSub = 1 / (Math.PI * AERO.oswald.value * A);

export function raymerSupersonicK(mach: number): number {
  const m2 = mach * mach - 1;
  return (A * m2 * Math.cos(LAMBDA_LE)) / (4 * A * Math.sqrt(m2) - 2);
}

const kTable = (() => {
  const sub = [0, 0.6, 0.8, 0.9];
  const subK = [kSub, kSub, kSub * 1.02, kSub * 1.05];
  const sup = [1.2, 1.4, 1.6, 1.8, 2.0, 2.5, 3.0];
  return new Pchip([...sub, ...sup], [...subK, ...sup.map(raymerSupersonicK)]);
})();

/** Drag-due-to-lift factor K in CDi = K·CL² (full leading-edge suction regime). */
export function inducedK(mach: number): number {
  return kTable.eval(Math.max(0, mach));
}

const smTable = new Pchip(
  [0, 0.7, 0.9, 1.0, 1.1, 1.2, 1.5, 2.0, 3.0],
  [
    AERO.staticMarginSub.value,
    AERO.staticMarginSub.value,
    AERO.staticMarginSub.value + 0.02,
    0.02,
    0.05,
    AERO.staticMarginTrans.value,
    0.09,
    AERO.staticMarginSup.value,
    AERO.staticMarginSup.value + 0.005,
  ],
);

/** Static margin (fraction of c̄; positive = aerodynamic centre aft of CG = stable). */
export function staticMargin(mach: number): number {
  return smTable.eval(Math.max(0, mach));
}

/** Vortex-lift reduction with Mach number (vortex lift weakens in supersonic flow) [ASSUMED]. */
export function vortexMachFactor(mach: number): number {
  return 1 - 0.6 * smoothstep(0.8, 1.4, mach);
}

/** Vortex-breakdown / separation blend centre reduction with Mach [ASSUMED], rad. */
export function alphaBreakMachShift(mach: number): number {
  return ((12 * Math.PI) / 180) * smoothstep(0.5, 1.0, mach);
}

/** Control-surface effectiveness scaling with Mach (∝ surface lift slope). */
export function controlMachFactor(mach: number): number {
  return clAlpha(mach) / clAlpha(0.3);
}
