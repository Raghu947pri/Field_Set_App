// Compressible-flow relations used by the engineering estimates.
import { GAMMA } from './atmosphere.js';

const g = GAMMA;

export function beta(M) {
  return Math.sqrt(Math.abs(1 - M * M));
}

// Isentropic Cp from the local-to-freestream speed ratio squared.
export function cpIsentropic(M, v2) {
  if (M < 1e-3) return 1 - v2;
  const base = 1 + ((g - 1) / 2) * M * M * (1 - v2);
  if (base <= 0) return cpVacuum(M);
  return (2 / (g * M * M)) * (Math.pow(base, g / (g - 1)) - 1);
}

export function cpVacuum(M) {
  return -2 / (g * M * M);
}

// Critical pressure coefficient (local Mach = 1).
export function cpStar(M) {
  if (M < 1e-3) return -Infinity;
  return (2 / (g * M * M)) * (Math.pow((2 + (g - 1) * M * M) / (g + 1), g / (g - 1)) - 1);
}

export function prandtlGlauert(cp0, M) {
  return cp0 / beta(Math.min(M, 0.98));
}

export function karmanTsien(cp0, M) {
  const Ms = Math.min(M, 0.98);
  const b = Math.sqrt(1 - Ms * Ms);
  return cp0 / (b + ((Ms * Ms) / (1 + b)) * (cp0 / 2));
}

// Prandtl-Meyer function nu(M), radians.
export function prandtlMeyer(M) {
  if (M <= 1) return 0;
  const k = Math.sqrt((g + 1) / (g - 1));
  const b = Math.sqrt(M * M - 1);
  return k * Math.atan(b / k) - Math.atan(b);
}

export function inversePrandtlMeyer(nu) {
  const numax = (Math.PI / 2) * (Math.sqrt((g + 1) / (g - 1)) - 1);
  if (nu <= 0) return 1;
  if (nu >= numax * 0.999) return 50;
  let M = 1 + nu * 2;
  for (let i = 0; i < 60; i++) {
    const f = prandtlMeyer(M) - nu;
    const dnu = Math.sqrt(M * M - 1) / (M * (1 + ((g - 1) / 2) * M * M));
    const step = f / dnu;
    M = Math.max(1.000001, M - step);
    if (Math.abs(step) < 1e-10) break;
  }
  return M;
}

export function staticPressureRatio(M) {
  return Math.pow(1 + ((g - 1) / 2) * M * M, -g / (g - 1));
}

// Deflection angle theta for shock angle b at Mach M.
export function thetaBetaM(M, b) {
  const s = Math.sin(b);
  return Math.atan((2 / Math.tan(b)) * (M * M * s * s - 1) / (M * M * (g + Math.cos(2 * b)) + 2));
}

export function maxDeflection(M) {
  // maximise theta over beta (golden section)
  let a = Math.asin(1 / M);
  let b = Math.PI / 2;
  for (let i = 0; i < 80; i++) {
    const m1 = b - (b - a) / 1.618034;
    const m2 = a + (b - a) / 1.618034;
    if (thetaBetaM(M, m1) < thetaBetaM(M, m2)) a = m1;
    else b = m2;
  }
  const bm = (a + b) / 2;
  return { theta: thetaBetaM(M, bm), beta: bm };
}

// Weak oblique shock. Returns null if detached.
export function obliqueShock(M, theta) {
  if (M <= 1) return null;
  const mx = maxDeflection(M);
  if (theta > mx.theta) return null;
  let a = Math.asin(1 / M);
  let b = mx.beta;
  for (let i = 0; i < 80; i++) {
    const m = (a + b) / 2;
    if (thetaBetaM(M, m) < theta) a = m;
    else b = m;
  }
  const bs = (a + b) / 2;
  const Mn1 = M * Math.sin(bs);
  const p21 = 1 + ((2 * g) / (g + 1)) * (Mn1 * Mn1 - 1);
  const Mn2 = Math.sqrt((1 + ((g - 1) / 2) * Mn1 * Mn1) / (g * Mn1 * Mn1 - (g - 1) / 2));
  const M2 = Mn2 / Math.sin(bs - theta);
  return { beta: bs, p21, M2, cp: (p21 - 1) / ((g / 2) * M * M) };
}

// Prandtl-Meyer expansion through angle dtheta (>0) from Mach M.
export function expansion(M, dtheta) {
  const nu2 = prandtlMeyer(M) + dtheta;
  const M2 = inversePrandtlMeyer(nu2);
  const p21 = staticPressureRatio(M2) / staticPressureRatio(M);
  return { M2, p21, cp: (p21 - 1) / ((g / 2) * M * M) };
}

// Taylor-Maccoll conical flow: given freestream M and shock angle bs,
// integrate inward to the cone surface. Returns cone half-angle and surface state.
function tmFromShock(M, bs) {
  const delta = thetaBetaM(M, bs);
  const Mn1 = M * Math.sin(bs);
  const Mn2 = Math.sqrt((1 + ((g - 1) / 2) * Mn1 * Mn1) / (g * Mn1 * Mn1 - (g - 1) / 2));
  const M2 = Mn2 / Math.sin(bs - delta);
  const p21 = 1 + ((2 * g) / (g + 1)) * (Mn1 * Mn1 - 1);
  const Vp = 1 / Math.sqrt(2 / ((g - 1) * M2 * M2) + 1);
  let Vr = Vp * Math.cos(bs - delta);
  let Vt = -Vp * Math.sin(bs - delta);
  let th = bs;
  const k = (g - 1) / 2;
  const f = (t, vr, vt) => {
    const A = k * (1 - vr * vr - vt * vt);
    return [vt, (vt * vt * vr - A * (2 * vr + vt / Math.tan(t))) / (A - vt * vt)];
  };
  const h = -Math.max(1e-4, bs / 2000);
  for (let i = 0; i < 20000 && th > 1e-4; i++) {
    const k1 = f(th, Vr, Vt);
    const k2 = f(th + h / 2, Vr + (h / 2) * k1[0], Vt + (h / 2) * k1[1]);
    const k3 = f(th + h / 2, Vr + (h / 2) * k2[0], Vt + (h / 2) * k2[1]);
    const k4 = f(th + h, Vr + h * k3[0], Vt + h * k3[1]);
    const nVr = Vr + (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
    const nVt = Vt + (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
    if (nVt >= 0) {
      const s = Vt / (Vt - nVt);
      th += s * h;
      Vr = Vr + s * (nVr - Vr);
      Vt = 0;
      break;
    }
    th += h;
    Vr = nVr;
    Vt = nVt;
  }
  const Mc = Math.sqrt(2 / ((g - 1) * (1 / (Vr * Vr) - 1)));
  const pc2 = Math.pow((1 + k * M2 * M2) / (1 + k * Mc * Mc), g / (g - 1));
  const pc = p21 * pc2;
  return { cone: th, Mc, pc, cp: (pc - 1) / ((g / 2) * M * M) };
}

// Cone in supersonic flow: half-angle (rad) -> { shock, cp, Mc } or null if detached.
export function taylorMaccoll(M, cone) {
  if (M <= 1 || cone <= 0) return { shock: Math.asin(1 / Math.max(M, 1.0001)), cp: 0, Mc: M };
  let lo = Math.asin(1 / M) + 1e-6;
  let hi = Math.PI / 2 - 1e-4;
  // detachment check: find max achievable cone angle
  let best = { cone: 0 };
  for (let i = 1; i <= 24; i++) {
    const b = lo + ((hi - lo) * i) / 25;
    const r = tmFromShock(M, b);
    if (r.cone > best.cone) best = { ...r, b };
  }
  if (cone > best.cone) return null;
  hi = best.b;
  for (let i = 0; i < 50; i++) {
    const m = (lo + hi) / 2;
    if (tmFromShock(M, m).cone < cone) lo = m;
    else hi = m;
  }
  const r = tmFromShock(M, (lo + hi) / 2);
  return { shock: (lo + hi) / 2, cp: r.cp, Mc: r.Mc };
}

// Tabulated tangent-cone Cp for a given Mach (fast lookup for surface Cp).
export function coneTable(M, maxDeg = 40, step = 1) {
  const n = Math.round(maxDeg / step) + 1;
  const cp = new Float64Array(n);
  let last = 0;
  let detachAt = maxDeg;
  for (let i = 0; i < n; i++) {
    const r = taylorMaccoll(M, (i * step * Math.PI) / 180);
    if (r) last = cp[i] = r.cp;
    else {
      if (detachAt === maxDeg) detachAt = i * step;
      cp[i] = last;
    }
  }
  return { cp, step, maxDeg, detachAt };
}

// Modified Newtonian stagnation Cp (Rayleigh pitot).
export function cpMaxNewtonian(M) {
  if (M <= 1) {
    return (Math.pow(1 + ((g - 1) / 2) * M * M, g / (g - 1)) - 1) / ((g / 2) * M * M);
  }
  const p02 = Math.pow(((g + 1) * (g + 1) * M * M) / (4 * g * M * M - 2 * (g - 1)), g / (g - 1)) * ((1 - g + 2 * g * M * M) / (g + 1));
  return (p02 - 1) / ((g / 2) * M * M);
}
