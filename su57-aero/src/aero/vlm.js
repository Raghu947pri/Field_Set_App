// Vortex-lattice method (horseshoe vortices, flat mean surfaces) for the
// wing + LERX/LEVCON, stabilators and canted fins, both sides.
//
//  * Compressibility: Prandtl-Glauert / Goethert rule - influence coefficients are
//    computed on the lattice stretched by 1/beta in x, boundary conditions and
//    forces use the physical geometry.
//  * Unit solutions are stored for freestream components, body rotation about the
//    origin and every control surface, so any flight condition is a superposition.
//  * Induced drag from a Trefftz-plane analysis; leading-edge suction per strip
//    from the first chordwise panel (Lan / Lamar) for the suction analogy.
//
// Geometry frame: x aft, y starboard, z up (origin at nose tip).

import { luFactor, luSolve } from './linalg.js';
import { v3 } from '../geometry/math.js';

export const CONTROL_IDS = [
  'levcon_R', 'levcon_L', 'leflap_R', 'leflap_L', 'flaperon_R', 'flaperon_L',
  'aileron_R', 'aileron_L', 'stab_R', 'stab_L', 'fin_R', 'fin_L',
];

const FOUR_PI = 4 * Math.PI;

function uniformBreaks(a, b, target) {
  const n = Math.max(1, Math.round((b - a) / target));
  const out = [];
  for (let i = 0; i <= n; i++) out.push(a + ((b - a) * i) / n);
  return out;
}

function lerp3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// Build the lattice from the planform layout and the component hinge axes.
export function buildLattice(L, components, opts = {}) {
  const p = L.p;
  const dy = opts.dy || 0.3;
  const panels = [];
  const strips = [];
  const hinges = {};
  for (const c of components) if (c.hinge) hinges[c.id] = c.hinge;

  const addStrip = (surf, region0, cornersFn, chordBreaks, side, meta) => {
    // cornersFn(u, t) -> point for spanwise u in [0,1] (inner->outer), chordwise t in [0,1]
    const strip = { surf, side, panels: [], ...meta };
    const sIdx = strips.length;
    strips.push(strip);
    for (const seg of chordBreaks) {
      for (let k = 0; k < seg.n; k++) {
        const t0 = seg.t0 + ((seg.t1 - seg.t0) * k) / seg.n;
        const t1 = seg.t0 + ((seg.t1 - seg.t0) * (k + 1)) / seg.n;
        const P1 = cornersFn(0, t0, seg);
        const P2 = cornersFn(1, t0, seg);
        const P3 = cornersFn(1, t1, seg);
        const P4 = cornersFn(0, t1, seg);
        panels.push({ surf, side, region: seg.region || region0, strip: sIdx, row: strip.panels.length, P: [P1, P2, P3, P4] });
        strip.panels.push(panels.length - 1);
      }
    }
  };

  // ---------------- wing + LERX/LEVCON (right side) ----------------
  const keys = [0, p.wingRootY, p.levconTipY, p.flaperonY0, p.wingKinkY, p.leFlapY0, p.flaperonY1, p.aileronY1, p.leFlapY1, L.semi]
    .filter((v, i, a) => a.indexOf(v) === i)
    .sort((a, b) => a - b);
  const ys = [0];
  for (let i = 0; i + 1 < keys.length; i++) {
    const seg = uniformBreaks(keys[i], keys[i + 1], dy);
    for (let k = 1; k < seg.length; k++) ys.push(seg[k]);
  }
  const zW = p.wingZ;
  for (let i = 0; i + 1 < ys.length; i++) {
    const ya = ys[i];
    const yb = ys[i + 1];
    const ym = 0.5 * (ya + yb);
    let le = null;
    if (ym > p.wingRootY && ym < p.levconTipY) le = { region: 'levcon', x: () => p.levconHingeX };
    else if (ym > p.leFlapY0 && ym < p.leFlapY1) le = { region: 'leflap', x: (y) => L.leHinge(y) };
    let te = null;
    if (ym > p.flaperonY0 && ym < p.flaperonY1) te = { region: 'flaperon', x: (y) => L.flapHinge(y) };
    else if (ym > p.aileronY0 && ym < p.aileronY1) te = { region: 'aileron', x: (y) => L.ailHinge(y) };
    // chordwise stations as x at both strip edges
    const edgeX = (y) => {
      const xs = [L.xLE(y)];
      if (le) xs.push(Math.max(le.x(y), L.xLE(y)));
      if (te) xs.push(te.x(y));
      xs.push(L.xTE(y));
      return xs;
    };
    const xa = edgeX(ya);
    const xb = edgeX(yb);
    const segs = [];
    let j = 0;
    if (le) segs.push({ region: le.region, j0: j, j1: ++j, n: 2 });
    segs.push({ region: 'wing', j0: j, j1: ++j, n: le ? 7 : 9 });
    if (te) segs.push({ region: te.region, j0: j, j1: ++j, n: 3 });
    const breaksT = segs.map((s) => ({ ...s, t0: 0, t1: 1 }));
    const corners = (u, t, seg) => {
      const x0 = u ? xb[seg.j0] : xa[seg.j0];
      const x1 = u ? xb[seg.j1] : xa[seg.j1];
      return [x0 + (x1 - x0) * t, u ? yb : ya, zW];
    };
    const sweepLE = Math.atan2(L.xLE(yb) - L.xLE(ya), yb - ya);
    addStrip('wing', 'wing', corners, breaksT, 'R', {
      y0: ya,
      y1: yb,
      sweepLE,
      leRegion: le ? le.region : 'wing',
      lerx: ym < p.wingKinkY,
      chord: 0.5 * (L.chord(ya) + L.chord(yb)),
    });
  }

  // ---------------- stabilator ----------------
  const S = L.stab;
  const sy = uniformBreaks(S.y0, S.y1, 0.33);
  for (let i = 0; i + 1 < sy.length; i++) {
    const ya = sy[i];
    const yb = sy[i + 1];
    const corners = (u, t) => {
      const y = u ? yb : ya;
      return [S.xLE(y) + t * S.chord(y), y, S.z];
    };
    addStrip('stab', 'stab', corners, [{ region: 'stab', t0: 0, t1: 1, n: 6 }], 'R', {
      y0: ya,
      y1: yb,
      sweepLE: Math.atan2(S.xLE(yb) - S.xLE(ya), yb - ya),
      leRegion: 'stab',
      chord: 0.5 * (S.chord(ya) + S.chord(yb)),
    });
  }

  // ---------------- fin ----------------
  const F = L.fin;
  const ss = uniformBreaks(0, F.span, 0.38);
  for (let i = 0; i + 1 < ss.length; i++) {
    const sa = ss[i];
    const sb = ss[i + 1];
    const corners = (u, t) => {
      const s = u ? sb : sa;
      const base = v3.add(F.root, v3.scale(F.eSpan, s));
      return [F.xLE(s) + t * F.chord(s), base[1], base[2]];
    };
    addStrip('fin', 'fin', corners, [{ region: 'fin', t0: 0, t1: 1, n: 6 }], 'R', {
      y0: sa,
      y1: sb,
      sweepLE: Math.atan2(F.xLE(sb) - F.xLE(sa), sb - sa),
      leRegion: 'fin',
      chord: 0.5 * (F.chord(sa) + F.chord(sb)),
    });
  }

  // Derived quantities for the right side.
  for (const pn of panels) finishPanel(pn);

  // ---------------- mirror to the left ----------------
  const nR = panels.length;
  const nSR = strips.length;
  const M = (v) => [v[0], -v[1], v[2]];
  for (let s = 0; s < nSR; s++) {
    const st = strips[s];
    const ns = { ...st, side: 'L', panels: [], mirrorOf: s };
    strips.push(ns);
    st.mirror = strips.length - 1;
    ns.mirror = s;
  }
  for (let i = 0; i < nR; i++) {
    const r = panels[i];
    const P = [M(r.P[1]), M(r.P[0]), M(r.P[3]), M(r.P[2])];
    const q = {
      surf: r.surf,
      side: 'L',
      region: r.region,
      strip: strips[r.strip].mirror,
      row: r.row,
      P,
      A: M(r.B),
      B: M(r.A),
      cp: M(r.cp),
      n: M(r.n),
      area: r.area,
      chord: r.chord,
      span: r.span,
      mirror: i,
    };
    r.mirror = panels.length;
    panels.push(q);
    strips[q.strip].panels.push(panels.length - 1);
  }

  // Control-surface membership and hinge axes.
  const ctrl = {};
  for (const id of CONTROL_IDS) {
    const [base, side] = id.split('_');
    const idx = [];
    panels.forEach((pn, i) => {
      if (pn.side === side && pn.region === base) idx.push(i);
    });
    const h = hinges[id];
    ctrl[id] = { panels: idx, axis: h ? v3.norm(h.axis) : [0, 1, 0], origin: h ? h.origin : [0, 0, 0] };
  }
  return { panels, strips, ctrl, n: panels.length, layout: L };
}

function finishPanel(pn) {
  const [P1, P2, P3, P4] = pn.P;
  pn.A = lerp3(P1, P4, 0.25);
  pn.B = lerp3(P2, P3, 0.25);
  pn.cp = lerp3(lerp3(P1, P4, 0.75), lerp3(P2, P3, 0.75), 0.5);
  const d1 = v3.sub(P3, P1);
  const d2 = v3.sub(P2, P4);
  const cr = v3.cross(d1, d2);
  pn.area = 0.5 * v3.len(cr);
  pn.n = v3.norm(cr);
  pn.span = v3.len(v3.sub(pn.B, pn.A));
  pn.chord = pn.area / Math.max(pn.span, 1e-9);
}

// ------------------------------------------------------------------------------------
// Biot-Savart kernels (unit circulation). Points are [x,y,z]; rc is a core radius.
// ------------------------------------------------------------------------------------
export function segmentVel(P, A, B, rc, out) {
  const r1x = P[0] - A[0], r1y = P[1] - A[1], r1z = P[2] - A[2];
  const r2x = P[0] - B[0], r2y = P[1] - B[1], r2z = P[2] - B[2];
  const cx = r1y * r2z - r1z * r2y;
  const cy = r1z * r2x - r1x * r2z;
  const cz = r1x * r2y - r1y * r2x;
  const r0x = B[0] - A[0], r0y = B[1] - A[1], r0z = B[2] - A[2];
  const r0sq = r0x * r0x + r0y * r0y + r0z * r0z;
  const c2 = cx * cx + cy * cy + cz * cz + rc * rc * r0sq;
  const r1 = Math.sqrt(r1x * r1x + r1y * r1y + r1z * r1z);
  const r2 = Math.sqrt(r2x * r2x + r2y * r2y + r2z * r2z);
  if (r1 < 1e-12 || r2 < 1e-12 || c2 < 1e-24) return;
  const k = (r0x * (r1x / r1 - r2x / r2) + r0y * (r1y / r1 - r2y / r2) + r0z * (r1z / r1 - r2z / r2)) / (FOUR_PI * c2);
  out[0] += k * cx;
  out[1] += k * cy;
  out[2] += k * cz;
}

// Semi-infinite filament starting at A running along +x (vorticity along +x), sign s.
export function semiInfVel(P, A, rc, s, out) {
  const rx = P[0] - A[0], ry = P[1] - A[1], rz = P[2] - A[2];
  const r = Math.sqrt(rx * rx + ry * ry + rz * rz);
  // d = (1,0,0): d x r = (0, -rz, ry); |d x r|^2 = ry^2 + rz^2
  const h2 = ry * ry + rz * rz + rc * rc;
  if (r < 1e-12) return;
  const k = (s * (1 + rx / r)) / (FOUR_PI * h2);
  out[1] += -k * rz;
  out[2] += k * ry;
}

export function horseshoeVel(P, A, B, rc, out) {
  semiInfVel(P, A, rc, -1, out);
  segmentVel(P, A, B, rc, out);
  semiInfVel(P, B, rc, 1, out);
}

// ------------------------------------------------------------------------------------
// Solver
// ------------------------------------------------------------------------------------
export class VLM {
  constructor(lattice, refs) {
    this.lat = lattice;
    this.refs = refs; // { S, b, c }
    this.cache = new Map();
  }

  // Factorised AIC and unit solutions for a Mach number (subsonic, PG-stretched).
  solution(mach) {
    const M = Math.min(Math.max(mach, 0), 0.95);
    const key = Math.round(M * 100);
    if (this.cache.has(key)) return this.cache.get(key);
    const { panels, n, ctrl } = this.lat;
    const beta = Math.sqrt(1 - (key / 100) ** 2);
    const st = (q) => [q[0] / beta, q[1], q[2]];
    const As = panels.map((p) => st(p.A));
    const Bs = panels.map((p) => st(p.B));
    const A = new Float64Array(n * n);
    const v = [0, 0, 0];
    const rc = 0.02;
    for (let i = 0; i < n; i++) {
      const cpS = st(panels[i].cp);
      const ni = panels[i].n;
      for (let j = 0; j < n; j++) {
        v[0] = v[1] = v[2] = 0;
        horseshoeVel(cpS, As[j], Bs[j], rc, v);
        A[i * n + j] = (ni[0] * v[0]) / beta + ni[1] * v[1] + ni[2] * v[2];
      }
    }
    const piv = luFactor(A, n);
    // Right-hand sides.
    const rhs = {};
    const unit = (e) => panels.map((p) => -(e[0] * p.n[0] + e[1] * p.n[1] + e[2] * p.n[2]));
    rhs.ux = unit([1, 0, 0]);
    rhs.uy = unit([0, 1, 0]);
    rhs.uz = unit([0, 0, 1]);
    // rotation about origin: local relative wind = -omega x r
    const rot = (w) =>
      panels.map((p) => {
        const r = p.cp;
        const vr = v3.scale(v3.cross(w, r), -1);
        return -(vr[0] * p.n[0] + vr[1] * p.n[1] + vr[2] * p.n[2]);
      });
    rhs.wx = rot([1, 0, 0]);
    rhs.wy = rot([0, 1, 0]);
    rhs.wz = rot([0, 0, 1]);
    // controls: dn = a x n per radian; rhs = -(V . dn); V ~ (1,0,0) dominant, keep full unit x and z parts
    for (const id of CONTROL_IDS) {
      const c = ctrl[id];
      if (!c) continue;
      const bx = new Float64Array(n);
      const bz = new Float64Array(n);
      const by = new Float64Array(n);
      for (const i of c.panels) {
        const dn = v3.cross(c.axis, panels[i].n);
        bx[i] = -dn[0];
        by[i] = -dn[1];
        bz[i] = -dn[2];
      }
      rhs[id + ':x'] = bx;
      rhs[id + ':y'] = by;
      rhs[id + ':z'] = bz;
    }
    const sol = {};
    for (const k of Object.keys(rhs)) sol[k] = luSolve(A, piv, n, rhs[k]);
    const out = { mach: key / 100, beta, sol };
    this.cache.set(key, out);
    if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value);
    return out;
  }

  // Circulation for a condition. cond: { mach, Vhat:[3], omega:[3] (geometry axes, per unit V),
  // defl: {id: rad} }
  circulation(cond) {
    const s = this.solution(cond.mach);
    const n = this.lat.n;
    const G = new Float64Array(n);
    const add = (k, f) => {
      if (!f) return;
      const g = s.sol[k];
      for (let i = 0; i < n; i++) G[i] += f * g[i];
    };
    const V = cond.Vhat;
    add('ux', V[0]);
    add('uy', V[1]);
    add('uz', V[2]);
    const w = cond.omega || [0, 0, 0];
    add('wx', w[0]);
    add('wy', w[1]);
    add('wz', w[2]);
    const Vc = cond.VhatCtrl || V;
    for (const id of CONTROL_IDS) {
      const d = cond.defl?.[id] || 0;
      if (!d || !s.sol[id + ':x']) continue;
      const sd = Math.sin(d);
      add(id + ':x', sd * Vc[0]);
      add(id + ':y', sd * Vc[1]);
      add(id + ':z', sd * Vc[2]);
    }
    return G;
  }

  // Kutta-Joukowski forces with the local (freestream + rotation) velocity.
  // Returns force & moment coefficients in geometry axes (about ref point).
  forces(G, cond, ref) {
    const { panels } = this.lat;
    const { S, b, c } = this.refs;
    const V = cond.Vhat;
    const w = cond.omega || [0, 0, 0];
    const F = [0, 0, 0];
    const Mo = [0, 0, 0];
    const per = new Float64Array(panels.length * 3);
    for (let i = 0; i < panels.length; i++) {
      const p = panels[i];
      const mid = lerp3(p.A, p.B, 0.5);
      const vr = v3.scale(v3.cross(w, mid), -1);
      const Vl = v3.add(V, vr);
      const l = v3.sub(p.B, p.A);
      const f = v3.scale(v3.cross(Vl, l), (2 * G[i]) / S);
      per[3 * i] = f[0];
      per[3 * i + 1] = f[1];
      per[3 * i + 2] = f[2];
      F[0] += f[0];
      F[1] += f[1];
      F[2] += f[2];
      const m = v3.cross(v3.sub(mid, ref), f);
      Mo[0] += m[0];
      Mo[1] += m[1];
      Mo[2] += m[2];
    }
    return { F, M: [Mo[0] / b, Mo[1] / c, Mo[2] / b], per };
  }

  // Trefftz-plane induced drag (coefficient) for circulation G.
  trefftz(G) {
    const { strips, panels } = this.lat;
    const ns = strips.length;
    const Gs = new Float64Array(ns);
    const ya = [], za = [], yb = [], zb = [];
    for (let s = 0; s < ns; s++) {
      const st = strips[s];
      let g = 0;
      for (const i of st.panels) g += G[i];
      Gs[s] = g;
      const p0 = panels[st.panels[0]];
      ya.push(p0.A[1]);
      za.push(p0.A[2]);
      yb.push(p0.B[1]);
      zb.push(p0.B[2]);
    }
    let D = 0;
    const rc2 = 1e-4;
    for (let m = 0; m < ns; m++) {
      const ym = 0.5 * (ya[m] + yb[m]);
      const zm = 0.5 * (za[m] + zb[m]);
      const dyl = yb[m] - ya[m];
      const dzl = zb[m] - za[m];
      const len = Math.hypot(dyl, dzl);
      const ny = -dzl / len;
      const nz = dyl / len;
      let wn = 0;
      for (let j = 0; j < ns; j++) {
        // trailing vortex at B (+x vorticity, strength Gs) and at A (-x)
        for (const [yv, zv, sg] of [[yb[j], zb[j], 1], [ya[j], za[j], -1]]) {
          const dy = ym - yv;
          const dz = zm - zv;
          const r2 = dy * dy + dz * dz + rc2;
          const k = (sg * Gs[j]) / (2 * Math.PI * r2);
          wn += k * (-dz * ny + dy * nz);
        }
      }
      D += -0.5 * Gs[m] * wn * len;
    }
    return (2 * D) / this.refs.S;
  }

  // Leading-edge suction per LE strip from the first panel (Lan/Lamar):
  // suction force per unit span = pi rho G1^2 / (16 dx1); returns coefficient-form
  // in-plane suction (normal to the LE) and the panel geometry needed to place it.
  leSuction(G) {
    const { strips, panels } = this.lat;
    const S = this.refs.S;
    const out = [];
    for (let s = 0; s < strips.length; s++) {
      const st = strips[s];
      const i = st.panels[0];
      const p = panels[i];
      const g1 = G[i];
      const lle = v3.sub(p.P[1], p.P[0]); // LE edge vector
      const lenLE = v3.len(lle);
      const span = Math.hypot(p.B[1] - p.A[1], p.B[2] - p.A[2]); // width normal to x
      const cosL = Math.max(0.15, span / Math.max(lenLE, 1e-9));
      const dx1 = p.chord;
      const cs = (2 * Math.PI * g1 * g1 * span) / (16 * dx1 * S); // suction coefficient
      // suction direction: in panel plane, perpendicular to LE, pointing forward
      let t = v3.cross(p.n, v3.norm(lle));
      if (t[0] > 0) t = v3.scale(t, -1);
      out.push({ strip: s, panel: i, cs, cosL, sign: Math.sign(g1) || 1, dir: t, le: lerp3(p.P[0], p.P[1], 0.5), n: p.n });
    }
    return out;
  }

  // Panel loading dCp (potential, physical chord) for circulation G.
  deltaCp(G) {
    const { panels } = this.lat;
    const d = new Float64Array(panels.length);
    for (let i = 0; i < panels.length; i++) d[i] = (2 * G[i]) / Math.max(panels[i].chord, 1e-6);
    return d;
  }

  // Spanwise loading c*cl/cref per strip.
  spanLoad(G) {
    const { strips } = this.lat;
    const out = [];
    for (const st of strips) {
      let g = 0;
      for (const i of st.panels) g += G[i];
      const sg = st.side === 'L' ? -1 : 1;
      out.push({ surf: st.surf, side: st.side, y0: sg * st.y0, y1: sg * st.y1, ccl: 2 * g, cl: (2 * g) / st.chord, chord: st.chord });
    }
    return out;
  }
}
