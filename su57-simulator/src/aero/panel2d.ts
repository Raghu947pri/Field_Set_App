/**
 * MODULE 4b — 2-D PANEL METHOD (Hess–Smith)
 *
 * Constant-strength source panels (one unknown per panel) plus a single uniform vortex
 * distribution on all panels, closed by the Kutta condition (equal tangential velocity magnitude on
 * the two trailing-edge panels). References: Hess & Smith (1967); Moran, "An Introduction to
 * Theoretical and Computational Aerodynamics" (1984), ch. 4; Katz & Plotkin §11.
 *
 * Inviscid, incompressible potential flow; compressibility is approximated a posteriori with the
 * Kármán–Tsien rule applied to each panel Cp (subcritical flow only).
 *
 * Coordinates: unit chord, ordered TE → lower surface → LE → upper surface → TE (clockwise),
 * closed (first point == last point), as produced by src/aero/airfoils.ts. With clockwise
 * ordering, each panel's left normal points out of the body.
 */
import type { AirfoilCoords } from './airfoils';
import { LUDecomposition } from './linalg';

const INV_2PI = 1 / (2 * Math.PI);

export interface AirfoilSolution {
  name: string;
  alpha: number; // rad
  mach: number;
  n: number; // number of panels
  chord: number;
  /** Panel end nodes (n + 1 points). */
  nodeX: Float64Array;
  nodeY: Float64Array;
  /** Control points (panel mid-points). */
  xc: Float64Array;
  yc: Float64Array;
  /** Panel length and orientation angle. */
  length: Float64Array;
  theta: Float64Array;
  /** Arc length from node 0 (lower TE) to each control point. */
  sc: Float64Array;
  /** Source strengths (per unit V∞) and the uniform vortex strength (clockwise positive). */
  q: Float64Array;
  gamma: number;
  /** Tangential velocity / V∞ along the panel direction (lower surface negative, upper positive). */
  vt: Float64Array;
  /** Incompressible pressure coefficient 1 − (Vt/V∞)². */
  cp: Float64Array;
  /** Kármán–Tsien corrected Cp (equal to cp when mach = 0). */
  cpc: Float64Array;
  /** Lift coefficient from the circulation, Cl = 2Γ/(V∞c) (incompressible). */
  clCirculation: number;
  /** Lift / pressure-drag / quarter-chord pitching moment from integrating cpc (compressible if mach > 0). */
  clPressure: number;
  cdPressure: number;
  cm: number;
  /** Prandtl–Glauert-scaled circulation lift (incompressible Cl / β), for reference. */
  clPrandtlGlauert: number;
  /** Index of the control point closest to the stagnation point (max Cp). */
  stagnationIndex: number;
  /** Interpolated arc-length position of the stagnation point (Vt = 0). */
  stagnationS: number;
}

export interface PanelOptions {
  mach?: number;
}

/** Kármán–Tsien compressibility correction of an incompressible Cp. */
export function karmanTsien(cp0: number, mach: number): number {
  if (!(mach > 0)) return cp0;
  const m = Math.min(mach, 0.95);
  const b = Math.sqrt(1 - m * m);
  return cp0 / (b + ((m * m) / (1 + b)) * (cp0 / 2));
}

/**
 * Solve the potential flow around an airfoil at angle of attack `alphaRad`.
 */
export function solveAirfoil(coords: AirfoilCoords, alphaRad: number, opts: PanelOptions = {}): AirfoilSolution {
  const X = coords.x, Y = coords.y;
  const n = X.length - 1;
  if (n < 4) throw new Error('solveAirfoil: need at least 4 panels');
  const nodeX = Float64Array.from(X), nodeY = Float64Array.from(Y);
  const xc = new Float64Array(n), yc = new Float64Array(n);
  const len = new Float64Array(n), th = new Float64Array(n);
  const sn = new Float64Array(n), cs = new Float64Array(n);
  const sc = new Float64Array(n);
  let acc = 0;
  for (let j = 0; j < n; j++) {
    const dx = X[j + 1] - X[j], dy = Y[j + 1] - Y[j];
    len[j] = Math.hypot(dx, dy);
    th[j] = Math.atan2(dy, dx);
    sn[j] = Math.sin(th[j]);
    cs[j] = Math.cos(th[j]);
    xc[j] = 0.5 * (X[j] + X[j + 1]);
    yc[j] = 0.5 * (Y[j] + Y[j + 1]);
    sc[j] = acc + 0.5 * len[j];
    acc += len[j];
  }
  const perimeter = acc;
  let xmin = Infinity, xmax = -Infinity;
  for (const x of X) {
    if (x < xmin) xmin = x;
    if (x > xmax) xmax = x;
  }
  const chord = xmax - xmin;

  // Influence of panel j at control point i (unit source / unit clockwise vortex), projected on
  // the normal (n_i) and tangent (t_i) of panel i.
  const Asn = new Float64Array(n * n); // source → normal
  const Ast = new Float64Array(n * n); // source → tangential
  const Bvn = new Float64Array(n); // Σ_j vortex → normal
  const Bvt = new Float64Array(n); // Σ_j vortex → tangential
  for (let i = 0; i < n; i++) {
    const nxi = -sn[i], nyi = cs[i];
    const txi = cs[i], tyi = sn[i];
    let bvn = 0, bvt = 0;
    for (let j = 0; j < n; j++) {
      let lnr: number, beta: number;
      if (i === j) {
        lnr = 0;
        beta = Math.PI;
      } else {
        const dx = xc[i] - X[j], dy = yc[i] - Y[j];
        const xl = dx * cs[j] + dy * sn[j];
        const yl = -dx * sn[j] + dy * cs[j];
        const r1 = Math.hypot(xl, yl);
        const r2 = Math.hypot(xl - len[j], yl);
        lnr = Math.log(r1 / r2);
        beta = Math.atan2(yl, xl - len[j]) - Math.atan2(yl, xl);
        // Keep the subtended angle in (−π, π] (it never exceeds π for points off the panel).
        if (beta > Math.PI) beta -= 2 * Math.PI;
        else if (beta <= -Math.PI) beta += 2 * Math.PI;
      }
      // Local velocities (panel frame): source (ln r1/r2, β)/2π ; clockwise vortex (β, −ln r1/r2)/2π
      const us = lnr * INV_2PI, vs = beta * INV_2PI;
      const uv = beta * INV_2PI, vv = -lnr * INV_2PI;
      // To global.
      const Usx = us * cs[j] - vs * sn[j], Usy = us * sn[j] + vs * cs[j];
      const Uvx = uv * cs[j] - vv * sn[j], Uvy = uv * sn[j] + vv * cs[j];
      Asn[i * n + j] = Usx * nxi + Usy * nyi;
      Ast[i * n + j] = Usx * txi + Usy * tyi;
      bvn += Uvx * nxi + Uvy * nyi;
      bvt += Uvx * txi + Uvy * tyi;
    }
    Bvn[i] = bvn;
    Bvt[i] = bvt;
  }

  const ca = Math.cos(alphaRad), sa = Math.sin(alphaRad);
  const N1 = n + 1;
  const M = new Float64Array(N1 * N1);
  const rhs = new Float64Array(N1);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) M[i * N1 + j] = Asn[i * n + j];
    M[i * N1 + n] = Bvn[i];
    rhs[i] = -(ca * -sn[i] + sa * cs[i]); // −V∞·n_i
  }
  // Kutta condition: Vt(first panel) + Vt(last panel) = 0.
  for (let j = 0; j < n; j++) M[n * N1 + j] = Ast[j] + Ast[(n - 1) * n + j];
  M[n * N1 + n] = Bvt[0] + Bvt[n - 1];
  rhs[n] = -((ca * cs[0] + sa * sn[0]) + (ca * cs[n - 1] + sa * sn[n - 1]));

  const sol = new LUDecomposition(M, N1, true).solve(rhs);
  const q = sol.slice(0, n);
  const gamma = sol[n];

  const vt = new Float64Array(n), cp = new Float64Array(n), cpc = new Float64Array(n);
  const mach = opts.mach ?? 0;
  for (let i = 0; i < n; i++) {
    let s = gamma * Bvt[i] + ca * cs[i] + sa * sn[i];
    const row = i * n;
    for (let j = 0; j < n; j++) s += q[j] * Ast[row + j];
    vt[i] = s;
    cp[i] = 1 - s * s;
    cpc[i] = karmanTsien(cp[i], mach);
  }

  // Integrate pressures: F = −Σ Cp n l (outward normal n = (−sinθ, cosθ)).
  let Fx = 0, Fy = 0, Mz = 0;
  const xref = xmin + 0.25 * chord;
  for (let i = 0; i < n; i++) {
    const fx = -cpc[i] * -sn[i] * len[i];
    const fy = -cpc[i] * cs[i] * len[i];
    Fx += fx;
    Fy += fy;
    Mz += (xc[i] - xref) * fy - yc[i] * fx;
  }
  const clP = (Fy * ca - Fx * sa) / chord;
  const cdP = (Fx * ca + Fy * sa) / chord;
  const cm = -Mz / (chord * chord); // nose-up positive (clockwise in x-right, y-up axes)

  // Stagnation point: sign change of Vt from negative (lower) to positive (upper).
  let stagIdx = 0;
  let maxCp = -Infinity;
  for (let i = 0; i < n; i++) if (cp[i] > maxCp) {
    maxCp = cp[i];
    stagIdx = i;
  }
  let stagS = sc[stagIdx];
  for (let i = 0; i < n - 1; i++) {
    if (vt[i] <= 0 && vt[i + 1] > 0) {
      const f = -vt[i] / (vt[i + 1] - vt[i]);
      const cand = sc[i] + f * (sc[i + 1] - sc[i]);
      if (Math.abs(i - stagIdx) <= 2) {
        stagS = cand;
        break;
      }
      stagS = cand;
    }
  }

  const clCirc = (2 * gamma * perimeter) / chord;
  const beta = Math.sqrt(1 - Math.min(mach, 0.95) ** 2);
  return {
    name: coords.name,
    alpha: alphaRad,
    mach,
    n,
    chord,
    nodeX,
    nodeY,
    xc,
    yc,
    length: len,
    theta: th,
    sc,
    q,
    gamma,
    vt,
    cp,
    cpc,
    clCirculation: clCirc,
    clPressure: clP,
    cdPressure: cdP,
    cm,
    clPrandtlGlauert: clCirc / beta,
    stagnationIndex: stagIdx,
    stagnationS: stagS,
  };
}

/** Sum of panel source strengths × length (should vanish for a closed body: mass conservation). */
export function netSource(sol: AirfoilSolution): number {
  let s = 0;
  for (let i = 0; i < sol.n; i++) s += sol.q[i] * sol.length[i];
  return s;
}
