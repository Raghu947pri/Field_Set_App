/**
 * MODULE 4b — BOUNDARY-LAYER ESTIMATES
 *
 * (a) Flat-plate correlations (zero pressure gradient):
 *     laminar — Blasius similarity solution: δ99 = 4.91x/√Re_x, δ* = 1.7208x/√Re_x,
 *               θ = 0.664x/√Re_x, c_f = 0.664/√Re_x, H = 2.59;
 *     turbulent — 1/7-power law: δ = 0.37x/Re_x^0.2, δ* = δ/8, θ = 7δ/72, H = 9/7,
 *               local skin friction from Schlichting: c_f = (2 log10 Re_x − 0.65)^−2.3.
 *     Laminar → turbulent at Re_x,tr (default 5×10⁵) with a virtual origin that keeps θ continuous.
 *
 * (b) Integral boundary layer along a surface with edge velocity Ue(s) (e.g. from the 2-D panel
 *     method), marching from the stagnation point:
 *     laminar   — Thwaites' method, θ² = 0.45ν/Ue⁶ ∫Ue⁵ds (stagnation value θ² = 0.075ν/Ue′),
 *                 shape factor and skin friction from the Cebeci–Bradshaw fits of H(λ), l(λ);
 *                 laminar separation when λ = θ²Ue′/ν < −0.09;
 *     transition — Michel's criterion Re_θ ≥ 1.174(1 + 22 400/Re_s)Re_s^0.46 (or a forced x/c);
 *     turbulent — Head's entrainment method (momentum integral + entrainment equation, Head's
 *                 H1(H) and F(H1) correlations, Ludwieg–Tillmann skin friction), integrated with
 *                 RK4; initial H = 1.4 at transition; turbulent separation when H > 2.4.
 *     Default treatment of laminar separation: transition through a short bubble (flagged).
 *
 * The boundary layer is NOT coupled back to the inviscid solution (no displacement-thickness
 * iteration), so it is an estimate of transition/separation tendencies, not a viscous solver.
 */
import type { AirfoilSolution } from './panel2d';

// ───────────────────────────── (a) Flat plate ─────────────────────────────

export type Regime = 'laminar' | 'turbulent';

export interface FlatPlatePoint {
  x: number;
  rex: number;
  regime: Regime;
  delta: number;
  deltaStar: number;
  theta: number;
  H: number;
  cf: number;
}

export function blasiusFlatPlate(x: number, ue: number, nu: number): FlatPlatePoint {
  const rex = (ue * x) / nu;
  const sr = Math.sqrt(Math.max(rex, 1e-30));
  return {
    x,
    rex,
    regime: 'laminar',
    delta: (4.91 * x) / sr,
    deltaStar: (1.7208 * x) / sr,
    theta: (0.664 * x) / sr,
    H: 2.59,
    cf: 0.664 / sr,
  };
}

/** Schlichting's local turbulent skin-friction correlation. */
export function schlichtingCf(rex: number): number {
  return Math.pow(2 * Math.log10(rex) - 0.65, -2.3);
}

/** Turbulent flat plate (1/7-power law) measured from a (virtual) origin. */
export function turbulentFlatPlate(x: number, ue: number, nu: number): FlatPlatePoint {
  const rex = (ue * x) / nu;
  const delta = (0.37 * x) / Math.pow(Math.max(rex, 1e-30), 0.2);
  return {
    x,
    rex,
    regime: 'turbulent',
    delta,
    deltaStar: delta / 8,
    theta: (7 * delta) / 72,
    H: 9 / 7,
    cf: schlichtingCf(Math.max(rex, 10)),
  };
}

/**
 * Flat-plate boundary layer at stations `xs`: laminar up to Re_x,tr, turbulent after, with a
 * virtual origin chosen so that θ is continuous at transition.
 */
export function flatPlateProfile(
  xs: ArrayLike<number>,
  ue: number,
  nu: number,
  opts: { transitionRe?: number } = {},
): FlatPlatePoint[] {
  const reTr = opts.transitionRe ?? 5e5;
  const xt = (reTr * nu) / ue;
  const thetaT = blasiusFlatPlate(xt, ue, nu).theta;
  // θ_turb(ξ) = 0.036 ξ^0.8 (ν/ue)^0.2  ⇒  ξ_t = (θ_t / (0.036 (ν/ue)^0.2))^(1/0.8)
  const xiT = Math.pow(thetaT / ((7 / 72) * 0.37 * Math.pow(nu / ue, 0.2)), 1 / 0.8);
  const x0 = xt - xiT;
  const out: FlatPlatePoint[] = [];
  for (let k = 0; k < xs.length; k++) {
    const x = xs[k];
    if (x <= xt) out.push(blasiusFlatPlate(x, ue, nu));
    else {
      const t = turbulentFlatPlate(x - x0, ue, nu);
      out.push({ ...t, x, rex: (ue * x) / nu, cf: schlichtingCf((ue * x) / nu) });
    }
  }
  return out;
}

// ───────────────────────────── Correlations ─────────────────────────────

/** Thwaites' correlations (Cebeci & Bradshaw fits): shear parameter l(λ) and shape factor H(λ). */
export function thwaitesLH(lambda: number): { l: number; H: number } {
  const lam = Math.max(-0.1, Math.min(0.1, lambda));
  if (lam >= 0) return { l: 0.22 + 1.57 * lam - 1.8 * lam * lam, H: 2.61 - 3.75 * lam + 5.24 * lam * lam };
  return { l: 0.22 + 1.402 * lam + (0.018 * lam) / (lam + 0.107), H: 2.088 + 0.0731 / (lam + 0.14) };
}

/** Michel's transition criterion: critical momentum-thickness Reynolds number. */
export function michelReTheta(reS: number): number {
  return 1.174 * (1 + 22400 / Math.max(reS, 1)) * Math.pow(Math.max(reS, 1), 0.46);
}

/** Head's shape-factor relation H1(H). */
export function headH1(H: number): number {
  if (H <= 1.6) return 3.3 + 0.8234 * Math.pow(Math.max(H - 1.1, 1e-6), -1.287);
  return 3.3 + 1.5501 * Math.pow(H - 0.6778, -3.064);
}

/** Inverse of headH1 (H1 ≤ 3.3 ⇒ separated, returns Infinity). */
export function headHfromH1(H1: number): number {
  if (H1 <= 3.3) return Infinity;
  if (H1 >= 5.3) return 1.1 + Math.pow((H1 - 3.3) / 0.8234, -1 / 1.287);
  return 0.6778 + Math.pow((H1 - 3.3) / 1.5501, -1 / 3.064);
}

/** Head's entrainment function F(H1) = 0.0306 (H1 − 3)^−0.6169. */
export function headEntrainment(H1: number): number {
  return 0.0306 * Math.pow(Math.max(H1 - 3, 1e-6), -0.6169);
}

/** Ludwieg–Tillmann turbulent skin friction. */
export function ludwiegTillmannCf(H: number, reTheta: number): number {
  return 0.246 * Math.pow(10, -0.678 * H) * Math.pow(Math.max(reTheta, 1), -0.268);
}

// ───────────────────────────── (b) Integral boundary layer ─────────────────────────────

export type BLState = 'laminar' | 'turbulent' | 'separated';

export interface BLStationInput {
  s: number; // arc length from the stagnation point
  ue: number; // edge velocity (same units as the reference velocity; ≥ 0)
}

export interface BLMarchOptions {
  /** Force transition at this arc length (if reached laminar). */
  forcedTransitionS?: number;
  /** What to do at laminar separation: 'transition' (short bubble, default) or 'separate'. */
  laminarSeparation?: 'transition' | 'separate';
  /** Turbulent separation threshold on H (default 2.4). */
  turbulentSeparationH?: number;
  /** Laminar separation threshold on λ (default −0.09). */
  laminarSeparationLambda?: number;
  /** Initial turbulent shape factor at transition (default 1.4). */
  initialTurbulentH?: number;
}

export interface BLMarchResult {
  s: number[];
  ue: number[];
  dueds: number[];
  theta: number[];
  deltaStar: number[];
  H: number[];
  cf: number[];
  lambda: number[];
  state: BLState[];
  transitionIndex: number | null;
  transitionS: number | null;
  transitionReason: 'michel' | 'laminar-separation' | 'forced' | null;
  laminarSeparationS: number | null;
  separationIndex: number | null;
  separationS: number | null;
}

/** Second-order derivative on a non-uniform grid. */
function derivative(s: number[], f: number[]): number[] {
  const n = s.length;
  const d = new Array<number>(n).fill(0);
  if (n < 2) return d;
  for (let i = 1; i < n - 1; i++) {
    const h0 = s[i] - s[i - 1], h1 = s[i + 1] - s[i];
    d[i] = (h0 * h0 * f[i + 1] - h1 * h1 * f[i - 1] + (h1 * h1 - h0 * h0) * f[i]) / (h0 * h1 * (h0 + h1));
  }
  d[0] = (f[1] - f[0]) / (s[1] - s[0]);
  d[n - 1] = (f[n - 1] - f[n - 2]) / (s[n - 1] - s[n - 2]);
  return d;
}

/** ∫ ue⁵ ds over an interval, exact for linearly varying ue. */
function intUe5(s0: number, s1: number, u0: number, u1: number): number {
  const ds = s1 - s0;
  const du = u1 - u0;
  if (Math.abs(du) < 1e-9 * Math.max(Math.abs(u0), Math.abs(u1), 1e-30)) return ds * Math.pow(0.5 * (u0 + u1), 5);
  return (ds * (Math.pow(u1, 6) - Math.pow(u0, 6))) / (6 * du);
}

/**
 * March the integral boundary layer along stations ordered by increasing s (s[0] = 0 at the
 * stagnation point or plate leading edge). ν is the kinematic viscosity in the same units
 * (with unit chord and unit reference velocity, ν = 1/Re).
 */
export function marchBoundaryLayer(stations: BLStationInput[], nu: number, opts: BLMarchOptions = {}): BLMarchResult {
  const n = stations.length;
  const s = stations.map((p) => p.s);
  const ue = stations.map((p) => Math.max(p.ue, 0));
  const due = derivative(s, ue);
  const lamSep = opts.laminarSeparationLambda ?? -0.09;
  const Hsep = opts.turbulentSeparationH ?? 2.4;
  const H0t = opts.initialTurbulentH ?? 1.4;
  const res: BLMarchResult = {
    s,
    ue,
    dueds: due,
    theta: new Array(n).fill(NaN),
    deltaStar: new Array(n).fill(NaN),
    H: new Array(n).fill(NaN),
    cf: new Array(n).fill(NaN),
    lambda: new Array(n).fill(NaN),
    state: new Array<BLState>(n).fill('laminar'),
    transitionIndex: null,
    transitionS: null,
    transitionReason: null,
    laminarSeparationS: null,
    separationIndex: null,
    separationS: null,
  };
  if (n < 2) return res;

  // ── Laminar (Thwaites)
  let integral = 0;
  let k = 0;
  let turbulentFrom = -1;
  for (k = 0; k < n; k++) {
    let theta2: number;
    if (k === 0) {
      if (ue[0] < 1e-12) {
        // Stagnation point: Thwaites' similarity value θ² = 0.075 ν / Ue′.
        const slope = s[1] > 0 ? ue[1] / s[1] : due[0];
        theta2 = (0.075 * nu) / Math.max(slope, 1e-12);
      } else {
        theta2 = 0; // sharp leading edge (flat plate)
      }
    } else {
      integral += intUe5(s[k - 1], s[k], ue[k - 1], ue[k]);
      theta2 = (0.45 * nu * integral) / Math.pow(Math.max(ue[k], 1e-12), 6);
    }
    const theta = Math.sqrt(Math.max(theta2, 0));
    const lambda = k === 0 && ue[0] < 1e-12 ? 0.075 : (theta2 * due[k]) / nu;
    const { l, H } = thwaitesLH(lambda);
    res.theta[k] = theta;
    res.H[k] = H;
    res.deltaStar[k] = H * theta;
    res.lambda[k] = lambda;
    res.cf[k] = ue[k] > 1e-9 && theta > 0 ? (2 * nu * l) / (ue[k] * theta) : NaN;
    res.state[k] = 'laminar';
    if (k === 0) continue;
    // Laminar separation?
    if (lambda < lamSep) {
      res.laminarSeparationS = s[k];
      if ((opts.laminarSeparation ?? 'transition') === 'separate') {
        markSeparated(res, k);
        return res;
      }
      res.transitionReason = 'laminar-separation';
      turbulentFrom = k;
      break;
    }
    // Forced or natural transition?
    if (opts.forcedTransitionS !== undefined && s[k] >= opts.forcedTransitionS) {
      res.transitionReason = 'forced';
      turbulentFrom = k;
      break;
    }
    const reS = (ue[k] * s[k]) / nu;
    const reT = (ue[k] * theta) / nu;
    if (reS > 0 && reT >= michelReTheta(reS)) {
      res.transitionReason = 'michel';
      turbulentFrom = k;
      break;
    }
  }
  if (turbulentFrom < 0) return res; // laminar to the end

  res.transitionIndex = turbulentFrom;
  res.transitionS = s[turbulentFrom];

  // ── Turbulent (Head), starting at the transition station with θ continuous and H = H0t.
  let theta = res.theta[turbulentFrom];
  let Y = Math.max(ue[turbulentFrom], 1e-9) * theta * headH1(H0t);
  const setTurb = (i: number, th: number, H: number): void => {
    res.theta[i] = th;
    res.H[i] = H;
    res.deltaStar[i] = H * th;
    res.cf[i] = ludwiegTillmannCf(H, (ue[i] * th) / nu);
    res.lambda[i] = NaN;
    res.state[i] = 'turbulent';
  };
  setTurb(turbulentFrom, theta, H0t);

  const rhs = (ss: number, th: number, yy: number, i0: number): [number, number] | null => {
    // Linear interpolation of ue and ue' within [s_i0, s_i0+1].
    const t = (ss - s[i0]) / (s[i0 + 1] - s[i0]);
    const u = ue[i0] + t * (ue[i0 + 1] - ue[i0]);
    const du = due[i0] + t * (due[i0 + 1] - due[i0]);
    if (u <= 1e-9 || th <= 0) return null;
    const H1 = yy / (u * th);
    const H = headHfromH1(H1);
    if (!Number.isFinite(H)) return null;
    const cf = ludwiegTillmannCf(H, (u * th) / nu);
    const dth = cf / 2 - (H + 2) * (th / u) * du;
    const dY = u * headEntrainment(H1);
    return [dth, dY];
  };

  for (let i = turbulentFrom; i < n - 1; i++) {
    const sub = 4;
    const h = (s[i + 1] - s[i]) / sub;
    let ss = s[i];
    let failed = false;
    for (let m = 0; m < sub; m++) {
      const k1 = rhs(ss, theta, Y, i);
      const k2 = k1 && rhs(ss + h / 2, theta + (h / 2) * k1[0], Y + (h / 2) * k1[1], i);
      const k3 = k2 && rhs(ss + h / 2, theta + (h / 2) * k2[0], Y + (h / 2) * k2[1], i);
      const k4 = k3 && rhs(ss + h, theta + h * k3[0], Y + h * k3[1], i);
      if (!k1 || !k2 || !k3 || !k4) {
        failed = true;
        break;
      }
      theta += (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
      Y += (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
      ss += h;
    }
    const u1 = Math.max(ue[i + 1], 1e-9);
    const H = failed ? Infinity : headHfromH1(Y / (u1 * theta));
    if (failed || !(H < Hsep) || !(theta > 0)) {
      markSeparated(res, i + 1);
      return res;
    }
    setTurb(i + 1, theta, H);
  }
  return res;
}

function markSeparated(res: BLMarchResult, from: number): void {
  res.separationIndex = from;
  res.separationS = res.s[from];
  for (let i = from; i < res.s.length; i++) {
    res.state[i] = 'separated';
    res.theta[i] = NaN;
    res.deltaStar[i] = NaN;
    res.H[i] = NaN;
    res.cf[i] = 0;
  }
}

// ───────────────────────────── Airfoil wrapper ─────────────────────────────

export interface SurfaceBL extends BLMarchResult {
  surface: 'upper' | 'lower';
  /** Station chordwise position x/c and surface coordinates (stagnation point first). */
  xc: number[];
  x: number[];
  y: number[];
  /** Outward unit normal at each station (for drawing δ*). */
  nx: number[];
  ny: number[];
  transitionXc: number | null;
  laminarSeparationXc: number | null;
  separationXc: number | null;
}

export interface AirfoilBL {
  reynolds: number;
  upper: SurfaceBL;
  lower: SurfaceBL;
  notes: string[];
}

export interface AirfoilBLOptions {
  forcedTransitionXc?: { upper?: number; lower?: number };
  laminarSeparation?: 'transition' | 'separate';
  turbulentSeparationH?: number;
  /**
   * Stations aft of this x/c are not marched (default 0.98). The inviscid solution has a
   * stagnation point at the closed trailing edge; an uncoupled boundary-layer method would report
   * that local deceleration as separation, which is a numerical artefact.
   */
  trailingEdgeCutoff?: number;
}

/**
 * Integral boundary layer on both surfaces of a panel-method solution.
 * @param reynolds chord Reynolds number V∞c/ν
 */
export function airfoilBoundaryLayer(sol: AirfoilSolution, reynolds: number, opts: AirfoilBLOptions = {}): AirfoilBL {
  const n = sol.n;
  const nu = sol.chord / reynolds; // with V∞ = 1
  // Locate the stagnation point between control points k and k+1 (Vt changes sign − → +).
  let k = -1;
  for (let i = 0; i < n - 1; i++) {
    if (sol.vt[i] <= 0 && sol.vt[i + 1] > 0) {
      if (k < 0 || Math.abs(i - sol.stagnationIndex) < Math.abs(k - sol.stagnationIndex)) k = i;
    }
  }
  if (k < 0) k = Math.max(0, Math.min(n - 2, sol.stagnationIndex));
  const f = sol.vt[k + 1] !== sol.vt[k] ? -sol.vt[k] / (sol.vt[k + 1] - sol.vt[k]) : 0.5;
  const sStag = sol.sc[k] + f * (sol.sc[k + 1] - sol.sc[k]);
  const xStag = sol.xc[k] + f * (sol.xc[k + 1] - sol.xc[k]);
  const yStag = sol.yc[k] + f * (sol.yc[k + 1] - sol.yc[k]);
  const xmin = Math.min(...Array.from(sol.nodeX));

  const build = (surface: 'upper' | 'lower'): SurfaceBL => {
    const idx: number[] = [];
    if (surface === 'upper') for (let i = k + 1; i < n; i++) idx.push(i);
    else for (let i = k; i >= 0; i--) idx.push(i);
    const st: BLStationInput[] = [{ s: 0, ue: 0 }];
    const xs = [xStag], ys = [yStag];
    const th0 = sol.theta[k];
    const nxs = [-Math.sin(th0)], nys = [Math.cos(th0)];
    const cutoff = opts.trailingEdgeCutoff ?? 0.98;
    for (const i of idx) {
      if ((sol.xc[i] - xmin) / sol.chord > cutoff) break;
      const sv = surface === 'upper' ? sol.sc[i] - sStag : sStag - sol.sc[i];
      st.push({ s: Math.max(sv, 1e-12), ue: Math.abs(sol.vt[i]) });
      xs.push(sol.xc[i]);
      ys.push(sol.yc[i]);
      nxs.push(-Math.sin(sol.theta[i]));
      nys.push(Math.cos(sol.theta[i]));
    }
    const forcedXc = surface === 'upper' ? opts.forcedTransitionXc?.upper : opts.forcedTransitionXc?.lower;
    let forcedS: number | undefined;
    if (forcedXc !== undefined) {
      const j = xs.findIndex((x, m) => m > 0 && (x - xmin) / sol.chord >= forcedXc);
      if (j > 0) forcedS = st[j].s;
    }
    const m = marchBoundaryLayer(st, nu, {
      forcedTransitionS: forcedS,
      laminarSeparation: opts.laminarSeparation,
      turbulentSeparationH: opts.turbulentSeparationH,
    });
    const xcArr = xs.map((x) => (x - xmin) / sol.chord);
    const at = (sv: number | null): number | null => {
      if (sv === null) return null;
      const j = m.s.findIndex((q) => q >= sv);
      return j >= 0 ? xcArr[j] : null;
    };
    return {
      ...m,
      surface,
      xc: xcArr,
      x: xs,
      y: ys,
      nx: nxs,
      ny: nys,
      transitionXc: at(m.transitionS),
      laminarSeparationXc: at(m.laminarSeparationS),
      separationXc: at(m.separationS),
    };
  };

  return {
    reynolds,
    upper: build('upper'),
    lower: build('lower'),
    notes: [
      'Thwaites laminar + Michel transition + Head turbulent; uncoupled from the inviscid solution.',
      'Laminar separation is treated as transition through a short bubble unless configured otherwise.',
      `Stations aft of x/c = ${(opts.trailingEdgeCutoff ?? 0.98).toFixed(2)} are not marched (inviscid trailing-edge stagnation artefact).`,
    ],
  };
}
