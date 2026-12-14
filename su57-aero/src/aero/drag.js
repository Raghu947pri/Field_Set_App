// Drag build-up (conceptual-design methods, Raymer ch. 12 style):
// component skin friction with form & interference factors, roughness cut-off
// Reynolds number, leakage/protuberance allowance, base drag, transonic drag
// rise (Korn equation + Lock's fourth-power law) faired into the supersonic
// area-rule wave drag.

export const ROUGHNESS = {
  'smooth paint (assumed)': 0.634e-5,
  'camouflage paint': 1.015e-5,
  'production sheet metal': 0.405e-5,
  'smooth molded composite': 0.052e-5,
};

export function cfTurbulent(Re, M) {
  return 0.455 / (Math.pow(Math.log10(Re), 2.58) * Math.pow(1 + 0.144 * M * M, 0.65));
}

export function cfLaminar(Re) {
  return 1.328 / Math.sqrt(Re);
}

export function cutoffRe(len, k, M) {
  return M < 0.9 ? 38.21 * Math.pow(len / k, 1.053) : 44.62 * Math.pow(len / k, 1.053) * Math.pow(M, 1.16);
}

export function formFactor(item, M) {
  if (item.kind === 'surface') {
    const xc = item.xcMax ?? 0.4;
    const tc = item.tc;
    return (1 + (0.6 / xc) * tc + 100 * Math.pow(tc, 4)) * (1.34 * Math.pow(Math.max(M, 0.05), 0.18) * Math.pow(Math.cos(item.sweepM), 0.28));
  }
  const f = item.fineness;
  if (item.kind === 'nacelle') return 1 + 0.35 / f;
  return 1 + 60 / (f * f * f) + f / 400;
}

/**
 * items: [{ name, kind: 'surface'|'body'|'nacelle', Swet, len, tc?, sweepM?, fineness?, Q, laminar? }]
 * fs: flight state (mach, rePerM); opts: { k, leakage, Sref }
 */
export function parasiteDrag(items, fs, opts = {}) {
  const k = opts.k ?? 0.634e-5;
  const Sref = opts.Sref;
  const M = fs.mach;
  const rows = [];
  let CDf = 0;
  for (const it of items) {
    const ReRaw = fs.rePerM * it.len;
    const Rc = cutoffRe(it.len, k, Math.max(M, 0.05));
    const Re = Math.min(ReRaw, Rc);
    const lam = it.laminar ?? 0;
    const Cf = lam * cfLaminar(Re) + (1 - lam) * cfTurbulent(Re, M);
    const FF = formFactor(it, M);
    const Q = it.Q ?? 1;
    const CD = (Cf * FF * Q * it.Swet) / Sref;
    CDf += CD;
    rows.push({ name: it.name, Swet: it.Swet, len: it.len, Re, roughLimited: Rc < ReRaw, Cf, FF, Q, CD });
  }
  const leak = (opts.leakage ?? 0.05) * CDf;
  // base & boattail (nozzle lip annulus), jet-on
  const Abase = opts.baseArea ?? 0;
  const cpb = M < 0.8 ? -0.12 : M < 1 ? -0.12 - 0.3 * (M - 0.8) : -Math.min(0.7, 1 / (M * M));
  const CDbase = (-cpb * Abase) / Sref;
  return { CD0: CDf + leak + CDbase, CDf, leak, CDbase, rows };
}

// Korn equation (drag-divergence Mach) for the outer wing.
export function kornMdd({ kappa = 0.87, tc, sweep, CL = 0 }) {
  const c = Math.cos(sweep);
  return kappa / c - tc / (c * c) - CL / (10 * c * c * c);
}

/**
 * Compressibility (wave) drag at Mach M.
 *  supersonicAt(M) -> area-rule CD_wave (M >= 1), provided by the caller.
 *  Mdd: drag-divergence Mach (already clamped for body/area-rule effects).
 */
export function waveDrag(M, { Mdd, supersonicAt }) {
  const Mcrit = Mdd - Math.cbrt(0.1 / 80);
  if (M <= Mcrit) return { CDw: 0, regime: 'sub', Mcrit, Mdd };
  const lock = (m) => 20 * Math.pow(Math.max(0, m - Mcrit), 4);
  if (M <= Mdd) return { CDw: lock(M), regime: 'drag-rise', Mcrit, Mdd };
  const Mpk = 1.05;
  if (M < Mpk) {
    const a = lock(Mdd);
    const b = supersonicAt(Mpk);
    const t = (M - Mdd) / (Mpk - Mdd);
    // cubic Hermite: start slope = Lock slope, end slope 0
    const s0 = 80 * Math.pow(Mdd - Mcrit, 3) * (Mpk - Mdd);
    const h00 = 2 * t * t * t - 3 * t * t + 1;
    const h10 = t * t * t - 2 * t * t + t;
    const h01 = -2 * t * t * t + 3 * t * t;
    return { CDw: Math.max(0, h00 * a + h10 * s0 + h01 * b), regime: 'transonic', Mcrit, Mdd };
  }
  return { CDw: supersonicAt(M), regime: 'supersonic', Mcrit, Mdd };
}

// Supersonic drag-due-to-lift factor (Raymer eq. 12.51, zero suction).
export function kSupersonic(M, AR, sweepLE) {
  const B = Math.sqrt(Math.max(M * M - 1, 1e-6));
  return ((AR * (M * M - 1)) / (4 * AR * B - 2)) * Math.cos(sweepLE);
}
