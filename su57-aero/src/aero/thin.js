// Linearised thickness model for the thin lifting surfaces: planar source sheets
// on the vortex-lattice panels with strength sigma = 2 V_x dz_t/dx (half-thickness
// slope, NACA modified four-digit sections as built by the geometry kernel).

import { modifiedNaca4 } from '../geometry/airfoil.js';
import { lerp, clamp } from '../geometry/math.js';
import { preparePanels } from './panel.js';

function sectionFor(L, pn) {
  const p = L.p;
  const mid = pn.P.reduce((a, q) => [a[0] + q[0] / 4, a[1] + q[1] / 4, a[2] + q[2] / 4], [0, 0, 0]);
  if (pn.surf === 'wing') {
    const y = Math.abs(mid[1]);
    return { xLE: L.xLE(y), chord: L.chord(y), f: L.thick(y) };
  }
  if (pn.surf === 'stab') {
    const S = L.stab;
    const y = clamp(Math.abs(mid[1]), S.y0, S.y1);
    const tc = lerp(p.stabTcRoot, p.stabTcTip, (y - S.y0) / (S.y1 - S.y0));
    return { xLE: S.xLE(y), chord: S.chord(y), f: modifiedNaca4(tc, 0.4, 3, (0.5 * p.teThick) / S.chord(y)) };
  }
  const F = L.fin;
  const ry = Math.abs(mid[1]) - F.root[1];
  const rz = mid[2] - F.root[2];
  const s = clamp(ry * F.eSpan[1] + rz * F.eSpan[2], 0, F.span);
  const tc = lerp(p.finTcRoot, p.finTcTip, s / F.span);
  return { xLE: F.xLE(s), chord: F.chord(s), f: modifiedNaca4(tc, 0.4, 3, (0.5 * p.teThick) / F.chord(s)) };
}

// Returns { pan (triangle source panels), sigmaTri (per unit V_x), slope per lattice panel }
export function buildThicknessSheets(lat, L) {
  const n = lat.n;
  const slope = new Float64Array(n);
  const pos = [];
  const idx = [];
  const triOf = [];
  for (let i = 0; i < n; i++) {
    const pn = lat.panels[i];
    const sec = sectionFor(L, pn);
    const xa = 0.5 * (pn.P[0][0] + pn.P[1][0]);
    const xb = 0.5 * (pn.P[2][0] + pn.P[3][0]);
    const ea = clamp((xa - sec.xLE) / sec.chord, 0, 1);
    const eb = clamp((xb - sec.xLE) / sec.chord, 0, 1);
    slope[i] = eb > ea + 1e-6 ? (sec.f(eb) - sec.f(ea)) / (eb - ea) : 0;
    const base = pos.length / 3;
    for (const q of pn.P) pos.push(q[0], q[1], q[2]);
    // two triangles, oriented with the lattice normal
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    triOf.push(i, i);
  }
  const pan = preparePanels({ positions: Float64Array.from(pos), indices: Uint32Array.from(idx) }, { farFactor: 3 });
  const sigmaTri = new Float64Array(pan.n);
  for (let t = 0; t < pan.n; t++) sigmaTri[t] = 2 * slope[triOf[t]];
  return { pan, sigmaTri, slope, triOf: Int32Array.from(triOf) };
}
