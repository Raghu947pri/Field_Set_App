// Off-body flow field for visualisation (ILLUSTRATIVE - not a CFD solution).
//
// Subsonic / transonic (M < 1): potential superposition evaluated at any point
//   V/Vinf = Vhat (+ rotation)                       freestream
//          + body source panels  (sum_k coef_k * sigma_k, precomputed bases)
//          + thin-surface thickness source sheets      (sigma = 2 Vx dz_t/dx)
//          + vortex lattice horseshoes                 (solved circulation)
//          + prescribed LERX / outer-wing vortex cores (vortex-lift model)
//   Cp from |V| (Karman-Tsien corrected), no shocks.
// Supersonic (M > 1): linear supersonic theory of the equivalent body of
//   revolution (roll-averaged Mach-plane area distribution); characteristics are
//   Mach lines - real shocks sit slightly ahead of them (no Whitham correction).

import { makeFieldEvaluator } from './panel.js';
import { horseshoeVel, segmentVel } from './vlm.js';
import { karmanTsien, taylorMaccoll, obliqueShock, maxDeflection } from './gasdyn.js';
import { smoothstep, clamp, v3, DEG } from '../geometry/math.js';

const TWO_PI = 2 * Math.PI;

// ------------------------------------------------------------------------------
// Prescribed vortex geometry (LERX, outer wing, tips) from the model state
// ------------------------------------------------------------------------------
export function vortexSystem(model, st, res) {
  const L = model.L;
  const p = L.p;
  const S = model.refs.S;
  const aDeg = Math.abs(st.alpha);
  const al = st.alpha * DEG;
  const Vhat = res.Vhat;
  const bDeg = st.beta || 0;
  const out = { lerx: [], outer: [], tips: [] };
  const lerxBy = { R: 0, L: 0 };
  const outerBy = { R: 0, L: 0 };
  for (const s of res.strips || []) {
    if (s.kind === 'lerx') lerxBy[s.side] += s.cnv;
    else if (s.kind === 'outer-vortex' || s.kind === 'outer-attached') outerBy[s.side] += s.cnv;
  }
  const xTEroot = L.xTE(p.wingKinkY);
  const finLE = L.fin.xLE(0);
  for (const side of ['R', 'L']) {
    const sg = side === 'R' ? 1 : -1;
    const levc = (st.defl && st.defl['levcon_' + side]) || 0;
    const ae = aDeg + (side === 'R' ? 0.6 : -0.6) * bDeg * Math.sign(st.alpha || 1) + 0.8 * levc;
    // breakdown: beyond the trailing edge below ~26 deg, approaching the apex by ~42 deg
    const xApex = p.lerxApexX;
    const xEnd = xTEroot + 2.0;
    const xBd = xEnd - (xEnd - xApex - 1.0) * smoothstep(26, 42, ae);
    // core path: ~75 % of the local LERX semi-span, rising with incidence
    const pts = [];
    const n = 28;
    const xMax = Math.max(xEnd + 6, 24);
    for (let i = 0; i <= n; i++) {
      const x = xApex + ((xMax - xApex) * i) / n;
      let y;
      if (x <= L.xKink) {
        const yLE = Math.min(p.wingKinkY, p.lerxApexY + (x - xApex) / Math.tan(L.lerxSweep * DEG));
        y = p.lerxApexY + 0.75 * (yLE - p.lerxApexY);
      } else {
        const yK = p.lerxApexY + 0.75 * (p.wingKinkY - p.lerxApexY);
        y = yK + (x - L.xKink) * 0.06; // drifts slightly outboard over the wing
      }
      const h = 0.15 + Math.max(0, Math.tan(Math.abs(al))) * 0.22 * (x - xApex);
      const zs = p.wingZ + Math.sign(st.alpha || 1) * h;
      pts.push([x, sg * y - Math.tan(bDeg * DEG) * (x - xApex) * 0.5, zs]);
    }
    const cnv = lerxBy[side];
    const Lv = Math.max(1.5, Math.min(xBd, xTEroot) - xApex);
    const gamma = (cnv * S) / (2 * Lv); // Gamma / Vinf (m)
    const yAt = (x) => {
      for (let i = 0; i < pts.length - 1; i++) if (pts[i + 1][0] >= x) {
        const t = (x - pts[i][0]) / (pts[i + 1][0] - pts[i][0]);
        return v3.add(pts[i], v3.scale(v3.sub(pts[i + 1], pts[i]), t));
      }
      return pts[pts.length - 1];
    };
    out.lerx.push({
      side,
      pts,
      gamma: Math.sign(st.alpha || 1) * sg * Math.abs(gamma),
      strength: Math.abs(gamma),
      cnv,
      xBreakdown: xBd,
      breakdownPoint: yAt(xBd),
      burstAheadOfFin: xBd < finLE,
      active: cnv > 1e-4,
      alphaEff: ae,
    });
    // outer-wing leading-edge vortex (separated outer panel)
    const cno = outerBy[side];
    if (cno > 1e-4) {
      const opts = [];
      const y0 = p.wingKinkY + 0.2;
      const y1 = L.semi - 0.2;
      for (let i = 0; i <= 12; i++) {
        const y = y0 + ((y1 - y0) * i) / 12;
        const x = L.xLE(y) + 0.18 * L.chord(y) + (i / 12) * 0.6;
        opts.push([x, sg * y, p.wingZ + 0.12 + 0.03 * aDeg * (i / 12)]);
      }
      const last = opts[opts.length - 1];
      for (let k = 1; k <= 4; k++) opts.push(v3.add(last, v3.scale(Vhat, 3 * k)));
      const len = (y1 - y0) / Math.cos(p.wingSweepLE * DEG);
      out.outer.push({ side, pts: opts, gamma: Math.sign(st.alpha || 1) * sg * (cno * S) / (2 * len), strength: (cno * S) / (2 * len), cnv: cno });
    }
  }
  // tip vortices: rolled-up wake of each wing half, strength = peak bound circulation
  const G = res.G;
  if (G) {
    for (const side of ['R', 'L']) {
      let gmax = 0;
      for (const strip of model.lat.strips) {
        if (strip.surf !== 'wing' || strip.side !== side) continue;
        let g = 0;
        for (const i of strip.panels) g += G[i];
        if (Math.abs(g) > Math.abs(gmax)) gmax = g;
      }
      const sg = side === 'R' ? 1 : -1;
      const y = L.semi * (Math.PI / 4) + 0.2; // rolled-up centroid ~ pi/4 semi-span
      const tip = [L.xTE(L.semi - 0.05), sg * (L.semi - 0.1), p.wingZ];
      const pts = [tip];
      for (let k = 1; k <= 24; k++) {
        const d = 0.8 * k;
        const roll = 1 - Math.exp(-d / 6);
        const yy = sg * ((L.semi - 0.1) * (1 - roll) + y * roll);
        pts.push([tip[0] + Vhat[0] * d, yy + Vhat[1] * d, tip[2] + Vhat[2] * d]);
      }
      out.tips.push({ side, pts, gamma: gmax, strength: Math.abs(gmax) });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------
// Subsonic field evaluator
// ------------------------------------------------------------------------------
export class FlowField {
  constructor(model, st, res, opts = {}) {
    this.model = model;
    this.st = st;
    this.res = res;
    this.M = st.mach;
    this.Vhat = res.Vhat;
    this.omega = res.omega || [0, 0, 0];
    this.ref = st.xref || model.xrefDefault;
    this.rcVlm = opts.rcVlm ?? 0.22;
    const coefs = model.basisCoefs(st, this.Vhat);
    this.coefs = coefs;
    const B = model.body;
    this.bodyEval = null;
    if (B) {
      const sig = new Float64Array(B.pan.n);
      for (const k of B.bases) {
        const c = coefs[k] || 0;
        if (!c) continue;
        const s = B.sigma[k];
        for (let i = 0; i < B.pan.n; i++) sig[i] += c * s[i];
      }
      // coarser near-field threshold than the surface solution: exact panel
      // integrals only within ~1.5 panel sizes (visualisation accuracy)
      this.bodyEval = makeFieldEvaluator({ ...B.pan, farFactor: opts.farFactor ?? 1.6 }, B.clusters, sig, opts.theta ?? 1.8);
    }
    const thin = model.thin;
    const sigT = Float64Array.from(thin.sigmaTri, (s) => s * this.Vhat[0]);
    this.thinEval = makeFieldEvaluator({ ...thin.pan, farFactor: opts.farFactor ?? 1.6 }, model.thinClusters, sigT, opts.theta ?? 1.8);
    this.vort = vortexSystem(model, st, res);
    this.filaments = [];
    if (opts.vortexFilaments !== false) {
      for (const v of [...this.vort.lerx, ...this.vort.outer]) {
        if (!(v.strength > 1e-4)) continue;
        for (let i = 0; i + 1 < v.pts.length; i++) {
          const a = v.pts[i];
          const b = v.pts[i + 1];
          const burst = v.xBreakdown !== undefined && a[0] > v.xBreakdown;
          this.filaments.push({ a, b, g: v.gamma, rc: burst ? 0.9 : 0.28 });
        }
      }
    }
    this.tmp = [0, 0, 0];
  }

  // perturbation + freestream velocity / Vinf at (x,y,z) -> out (array of 3)
  vel(x, y, z, out) {
    const V = this.Vhat;
    // relative wind including rotation about the reference point: V - w x (r - ref)
    const w = this.omega;
    const rx = x - this.ref[0], ry = y - this.ref[1], rz = z - this.ref[2];
    out[0] = V[0] - (w[1] * rz - w[2] * ry);
    out[1] = V[1] - (w[2] * rx - w[0] * rz);
    out[2] = V[2] - (w[0] * ry - w[1] * rx);
    if (this.bodyEval) this.bodyEval(x, y, z, out);
    this.thinEval(x, y, z, out);
    if (this.res.G) this.model.vlmInduced([x, y, z], this.res.G, this.rcVlm, out, 0.8);
    const P = [x, y, z];
    const t = this.tmp;
    for (const f of this.filaments) {
      t[0] = t[1] = t[2] = 0;
      segmentVel(P, f.a, f.b, f.rc, t);
      out[0] += f.g * t[0];
      out[1] += f.g * t[1];
      out[2] += f.g * t[2];
    }
    return out;
  }

  cpFromSpeed(q2) {
    const cpi = 1 - q2;
    return this.M < 0.95 ? karmanTsien(cpi, Math.min(this.M, 0.85)) : cpi;
  }

  // Modelled axial vorticity  omega_x * c / Vinf  (Lamb-Oseen cores on the
  // prescribed wake filaments, LERX and tip vortices). Not a computed field.
  vorticityX(x, y, z) {
    let w = 0;
    const c = this.model.refs.c;
    const addLine = (a, dir, len, g, rc0, grow) => {
      const px = x - a[0], py = y - a[1], pz = z - a[2];
      let s = px * dir[0] + py * dir[1] + pz * dir[2];
      if (s < 0 || s > len) return;
      const dx = px - s * dir[0], dy = py - s * dir[1], dz = pz - s * dir[2];
      const r2 = dx * dx + dy * dy + dz * dz;
      const rc = rc0 + grow * s;
      if (r2 > 9 * rc * rc) return;
      w += ((g * dir[0]) / (Math.PI * rc * rc)) * Math.exp(-r2 / (rc * rc));
    };
    const ws = this.wakeLines || (this.wakeLines = this.buildWake());
    for (const l of ws) addLine(l.a, l.dir, l.len, l.g, l.rc, l.grow);
    return w * c;
  }

  buildWake() {
    const lines = [];
    const { strips, panels } = this.model.lat;
    const G = this.res.G;
    const V = v3.norm(this.Vhat);
    if (G) {
      const bySurf = new Map();
      for (const st of strips) {
        const k = st.surf + st.side;
        if (!bySurf.has(k)) bySurf.set(k, []);
        let g = 0;
        for (const i of st.panels) g += G[i];
        bySurf.get(k).push({ st, g });
      }
      for (const list of bySurf.values()) {
        list.sort((a, b) => a.st.y0 - b.st.y0);
        for (let j = 0; j < list.length; j++) {
          const gIn = list[j].g;
          const gOut = j + 1 < list.length ? list[j + 1].g : 0;
          const dG = gIn - gOut;
          if (Math.abs(dG) < 1e-5) continue;
          const st = list[j].st;
          const last = panels[st.panels[st.panels.length - 1]];
          // trailing edge point at the outer edge of the strip
          const te = st.side === 'R' ? last.P[2] : last.P[3];
          // sign: shed vorticity along +V for the right side outer edge
          const sgn = st.side === 'R' ? 1 : -1;
          lines.push({ a: te, dir: V, len: 40, g: sgn * dG, rc: 0.18, grow: 0.025 });
        }
      }
    }
    for (const v of [...this.vort.lerx, ...this.vort.outer]) {
      if (!(v.strength > 1e-4)) continue;
      for (let i = 0; i + 1 < v.pts.length; i++) {
        const a = v.pts[i];
        const d = v3.sub(v.pts[i + 1], a);
        const len = v3.len(d);
        const burst = v.xBreakdown !== undefined && a[0] > v.xBreakdown;
        lines.push({ a, dir: v3.scale(d, 1 / len), len, g: v.gamma, rc: burst ? 0.8 : 0.22, grow: 0 });
      }
    }
    return lines;
  }
}

// ------------------------------------------------------------------------------
// Supersonic equivalent-body field (linear theory)
// ------------------------------------------------------------------------------
export class SupersonicField {
  constructor(aeroData, M, opts = {}) {
    this.M = M;
    this.beta = Math.sqrt(Math.max(M * M - 1, 1e-4));
    const tab = aeroData.areaMach;
    const keys = Object.keys(tab).map(Number).sort((a, b) => a - b);
    let k0 = keys[0];
    let k1 = keys[keys.length - 1];
    for (let i = 0; i + 1 < keys.length; i++) if (M >= keys[i] && M <= keys[i + 1]) {
      k0 = keys[i];
      k1 = keys[i + 1];
    }
    const t = k1 > k0 ? clamp((M - k0) / (k1 - k0), 0, 1) : 0;
    const A = tab[k0];
    const B = tab[k1];
    const n = A.S.length;
    this.x0 = A.x0;
    this.h = (A.x1 - A.x0) / (n - 1);
    const S = new Float64Array(n);
    for (let i = 0; i < n; i++) S[i] = Math.max(0, A.S[i] * (1 - t) + B.S[i] * t);
    // smooth (Gaussian, sigma ~ 0.35 m) then S''
    const sm = new Float64Array(n);
    const sig = (opts.smooth ?? 0.35) / this.h;
    const w = Math.ceil(3 * sig);
    for (let i = 0; i < n; i++) {
      let a = 0;
      let ws = 0;
      for (let j = -w; j <= w; j++) {
        const k = clamp(i + j, 0, n - 1);
        const g = Math.exp(-0.5 * (j / sig) ** 2);
        a += g * S[k];
        ws += g;
      }
      sm[i] = a / ws;
    }
    this.S = sm;
    this.S2 = new Float64Array(n);
    for (let i = 1; i < n - 1; i++) this.S2[i] = (sm[i + 1] - 2 * sm[i] + sm[i - 1]) / (this.h * this.h);
    this.n = n;
    // nose position: first station with appreciable area
    let i0 = 0;
    while (i0 < n - 1 && sm[i0] < 1e-4) i0++;
    this.xNose = this.x0 + i0 * this.h;
    this.zAxis = opts.zAxis ?? -0.1;
  }

  S2at(x) {
    const f = (x - this.x0) / this.h;
    const i = Math.floor(f);
    if (i < 0 || i >= this.n - 1) return 0;
    return this.S2[i] + (this.S2[i + 1] - this.S2[i]) * (f - i);
  }

  Req(x) {
    const f = (x - this.x0) / this.h;
    const i = clamp(Math.floor(f), 0, this.n - 2);
    const s = this.S[i] + (this.S[i + 1] - this.S[i]) * clamp(f - i, 0, 1);
    return Math.sqrt(Math.max(s, 0) / Math.PI);
  }

  // u, v_r (/Vinf) and Cp at axial station x, radius r
  at(x, r, nq = 56) {
    const b = this.beta;
    const br = Math.max(b * r, 1e-6);
    const d = x - this.x0;
    if (d <= br) return { u: 0, vr: 0, cp: 0 };
    const T = Math.acosh(d / br);
    const ht = T / nq;
    let su = 0;
    let sv = 0;
    for (let k = 0; k <= nq; k++) {
      const tt = k * ht;
      const ch = Math.cosh(tt);
      const f = this.S2at(x - br * ch);
      const wq = k === 0 || k === nq ? 0.5 : 1;
      su += wq * f;
      sv += wq * f * ch;
    }
    const u = (-su * ht) / TWO_PI;
    const vr = (b * sv * ht) / TWO_PI;
    return { u, vr, cp: -2 * u - vr * vr };
  }

  // velocity / Vinf at a point (axisymmetric about the equivalent-body axis)
  vel(x, y, z, out, Vhat = [1, 0, 0]) {
    const dz = z - this.zAxis;
    const r = Math.hypot(y, dz);
    const f = this.at(x, Math.max(r, 0.05), 28);
    out[0] = Vhat[0] + f.u;
    const vr = f.vr / Math.max(r, 0.05);
    out[1] = Vhat[1] + vr * y;
    out[2] = Vhat[2] + vr * dz;
    return out;
  }
}

// Shock / Mach-wave geometry for the 3-D overlay (illustrative).
export function shockSystem(model, sup, M, alphaDeg) {
  const out = { M, mu: Math.asin(1 / M), cones: [], notes: [] };
  if (M <= 1.0) return out;
  const L = model.L;
  const p = L.p;
  const mu = out.mu;
  // forebody equivalent cone from the area distribution at x = 2.5 m
  const xs = 2.5;
  const R = sup ? sup.Req(xs) : 0.6;
  const thc = Math.atan(R / Math.max(xs - (sup ? sup.xNose : 0), 0.5));
  let beta = mu;
  let attached = true;
  const tm = taylorMaccoll(M, thc);
  if (tm && Number.isFinite(tm.shock)) beta = tm.shock;
  else attached = false;
  out.nose = { coneHalfAngle: thc, shockAngle: beta, attached };
  // nose shock decaying toward the Mach angle downstream (far-field weakening)
  const prof = [];
  let r = 0;
  const x0 = sup ? sup.xNose : 0.2;
  for (let i = 0; i <= 60; i++) {
    const x = x0 + (i / 60) * 24;
    const ang = mu + (beta - mu) * Math.exp(-(x - x0) / 7);
    if (i) r += Math.tan(ang) * 0.4;
    prof.push([x, r]);
  }
  out.cones.push({ kind: 'bow', apex: [x0, 0, sup ? sup.zAxis : -0.1], profile: prof, label: `Nose shock ${(beta / DEG).toFixed(1)}° (Mach angle ${(mu / DEG).toFixed(1)}°)` });
  // tail recompression (Mach cone from the nozzle/boom region)
  const xt = p.nozzleExitX - 0.6;
  const prof2 = [];
  for (let i = 0; i <= 30; i++) prof2.push([xt + i * 0.5, 1.2 + i * 0.5 * Math.tan(mu)]);
  out.cones.push({ kind: 'tail', apex: [xt, 0, -0.2], profile: prof2, label: 'Tail recompression (Mach cone)' });
  // wing leading edge: subsonic or supersonic normal Mach number
  const Mn = M * Math.cos(p.wingSweepLE * DEG);
  out.leadingEdge = Mn < 1 ? 'subsonic' : 'supersonic';
  out.wingLE = { Mn, sweep: p.wingSweepLE, attached: false };
  if (Mn >= 1) {
    const dmax = maxDeflection(Mn).theta;
    const def = Math.abs(alphaDeg) * DEG * 0.7 + 0.04;
    if (def < dmax) {
      out.wingLE.attached = true;
      out.wingLE.shockAngleNormal = obliqueShock(Mn, def).beta;
    }
  }
  out.notes.push(out.leadingEdge === 'subsonic'
    ? `Wing LE subsonic (M·cosΛ = ${Mn.toFixed(2)}): no attached LE shock, Mach cones only.`
    : `Wing LE supersonic (M·cosΛ = ${Mn.toFixed(2)}): attached LE shock possible.`);
  // intake: schematic terminal shock at the lip plane
  out.intake = { x: p.lipX, normalShock: true, note: 'Schematic terminal shock at the intake mouth (critical operation assumed; ramp geometry not public).' };
  return out;
}

// ------------------------------------------------------------------------------
// Streamlines
// ------------------------------------------------------------------------------
export function rakeSeeds(model, kind, n, opts = {}) {
  const L = model.L;
  const p = L.p;
  const Vhat = opts.Vhat || [1, 0, 0];
  const zOff = opts.zOffset ?? 0;
  const targets = [];
  const up = opts.upstream ?? 0.9;
  if (kind === 'lerx') {
    for (const sg of [1, -1]) for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = p.lerxApexX + t * (L.xKink - p.lerxApexX) - 0.15;
      const y = p.lerxApexY + t * (p.wingKinkY - p.lerxApexY);
      targets.push([x, sg * (y + 0.05), p.wingZ + 0.04 + zOff]);
    }
  } else if (kind === 'span' || kind === 'lower') {
    for (let i = 0; i < n; i++) {
      const y = -L.semi * 0.97 + (2 * L.semi * 0.97 * i) / (n - 1);
      const ya = Math.abs(y);
      const x = (ya < p.wingRootY ? L.xLE(p.wingRootY) : L.xLE(ya)) - 0.3;
      targets.push([x, y, p.wingZ + (kind === 'span' ? 0.12 : -0.45) + zOff]);
    }
  } else if (kind === 'intake') {
    const k = Math.max(2, Math.round(Math.sqrt(n / 2)));
    for (const sg of [1, -1]) for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
      const y = 1.36 + (i / (k - 1) - 0.5) * 0.9;
      const z = -0.6 + (j / (k - 1) - 0.5) * 0.85 + zOff;
      targets.push([p.lipX - 0.4, sg * y, z]);
    }
  } else if (kind === 'fuselage') {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TWO_PI;
      targets.push([1.2, 0.55 * Math.cos(a), 0.05 + 0.55 * Math.sin(a) + zOff]);
    }
  } else if (kind === 'vertical') {
    const y = opts.y ?? 2.0;
    for (let i = 0; i < n; i++) targets.push([-1.5, y, -2.0 + (4.0 * i) / (n - 1) + zOff]);
  } else if (kind === 'fin') {
    for (const sg of [1, -1]) for (let i = 0; i < n; i++) {
      const s = ((i + 0.5) / n) * L.fin.span;
      const base = v3.add(L.fin.root, v3.scale(L.fin.eSpan, s));
      targets.push([L.fin.xLE(s) - 0.6, sg * base[1] + sg * 0.25, base[2] + zOff]);
    }
  } else {
    // grid
    const k = Math.max(2, Math.round(Math.sqrt(n)));
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
      targets.push([-1.5, -7 + (14 * i) / (k - 1), -2 + (4 * j) / (k - 1) + zOff]);
    }
  }
  // move each target upstream along -Vhat
  const vn = v3.norm(Vhat);
  return targets.map((t) => v3.sub(t, v3.scale(vn, kind === 'grid' || kind === 'vertical' ? 0 : up)));
}

export function traceStreamlines(velFn, seeds, opts = {}) {
  const h0 = opts.h ?? 0.14;
  const maxSteps = opts.maxSteps ?? 420;
  const box = opts.box || [-6, 32, -12, 12, -8, 8];
  const lines = [];
  const v1 = [0, 0, 0];
  const v2 = [0, 0, 0];
  for (const s of seeds) {
    const pts = [s[0], s[1], s[2]];
    let p = [s[0], s[1], s[2]];
    velFn(p[0], p[1], p[2], v1);
    let sp = Math.hypot(v1[0], v1[1], v1[2]);
    const speed = [sp];
    const time = [0];
    let tAcc = 0;
    let h = h0;
    for (let k = 0; k < maxSteps; k++) {
      if (sp < 0.03) break;
      const d1 = [v1[0] / sp, v1[1] / sp, v1[2] / sp];
      const pm = [p[0] + 0.5 * h * d1[0], p[1] + 0.5 * h * d1[1], p[2] + 0.5 * h * d1[2]];
      velFn(pm[0], pm[1], pm[2], v2);
      const s2 = Math.hypot(v2[0], v2[1], v2[2]);
      if (s2 < 0.03) break;
      const d2 = [v2[0] / s2, v2[1] / s2, v2[2] / s2];
      const turn = d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2];
      if (turn < 0.985 && h > 0.03) {
        h *= 0.5;
        k--;
        continue;
      }
      p = [p[0] + h * d2[0], p[1] + h * d2[1], p[2] + h * d2[2]];
      tAcc += h / s2;
      velFn(p[0], p[1], p[2], v1);
      sp = Math.hypot(v1[0], v1[1], v1[2]);
      pts.push(p[0], p[1], p[2]);
      speed.push(sp);
      time.push(tAcc);
      if (turn > 0.998) h = Math.min(h0 * 2.2, h * 1.25);
      if (p[0] < box[0] || p[0] > box[1] || p[1] < box[2] || p[1] > box[3] || p[2] < box[4] || p[2] > box[5]) break;
    }
    if (speed.length > 3) lines.push({ pts: Float32Array.from(pts), speed: Float32Array.from(speed), time: Float32Array.from(time) });
  }
  return lines;
}

// ------------------------------------------------------------------------------
// Slices
// ------------------------------------------------------------------------------
const AX = { x: [1, 2], y: [0, 2], z: [0, 1] }; // (u, v) component indices for a plane normal to axis
const AXI = { x: 0, y: 1, z: 2 };

// Section of closed component meshes by an axis-aligned plane; returns, for each
// grid row v_j, the inside intervals in u (union of all components).
export function insideMask(meshes, plane) {
  const a = AXI[plane.axis];
  const [iu, iv] = AX[plane.axis];
  const { nu, nv, u0, u1, v0, v1, value } = plane;
  const mask = new Uint8Array(nu * nv);
  const du = (u1 - u0) / (nu - 1);
  const dv = (v1 - v0) / (nv - 1);
  for (const m of meshes) {
    const P = m.positions;
    const I = m.indices;
    const rows = Array.from({ length: nv }, () => []);
    let any = false;
    for (let t = 0; t < I.length; t += 3) {
      const ia = 3 * I[t], ib = 3 * I[t + 1], ic = 3 * I[t + 2];
      const da = P[ia + a] - value, db = P[ib + a] - value, dc = P[ic + a] - value;
      if ((da > 0 && db > 0 && dc > 0) || (da < 0 && db < 0 && dc < 0)) continue;
      // intersection segment
      const pts = [];
      const edge = (i1, d1, i2, d2) => {
        if ((d1 > 0) !== (d2 > 0)) {
          const s = d1 / (d1 - d2);
          pts.push([P[i1 + iu] + s * (P[i2 + iu] - P[i1 + iu]), P[i1 + iv] + s * (P[i2 + iv] - P[i1 + iv])]);
        }
      };
      edge(ia, da, ib, db);
      edge(ib, db, ic, dc);
      edge(ic, dc, ia, da);
      if (pts.length !== 2) continue;
      const [p, q] = pts;
      const lo = Math.min(p[1], q[1]);
      const hi = Math.max(p[1], q[1]);
      const j0 = Math.max(0, Math.ceil((lo - v0) / dv));
      const j1 = Math.min(nv - 1, Math.floor((hi - v0) / dv));
      for (let j = j0; j <= j1; j++) {
        const v = v0 + j * dv;
        if (v < lo || v >= hi) continue; // half-open
        const s = (v - p[1]) / (q[1] - p[1]);
        rows[j].push(p[0] + s * (q[0] - p[0]));
        any = true;
      }
    }
    if (!any) continue;
    for (let j = 0; j < nv; j++) {
      const r = rows[j];
      if (r.length < 2) continue;
      r.sort((x, y) => x - y);
      for (let k = 0; k + 1 < r.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((r[k] - u0) / du));
        const i1 = Math.min(nu - 1, Math.floor((r[k + 1] - u0) / du));
        for (let i = i0; i <= i1; i++) mask[j * nu + i] = 1;
      }
    }
  }
  return mask;
}

// Section outline polylines (segments) of meshes cut by an axis-aligned plane.
export function sectionSegments(meshes, axis, value) {
  const a = AXI[axis];
  const segs = [];
  for (const m of meshes) {
    const P = m.positions;
    const I = m.indices;
    const xf = m.transform || null;
    for (let t = 0; t < I.length; t += 3) {
      const ids = [3 * I[t], 3 * I[t + 1], 3 * I[t + 2]];
      const V = ids.map((i) => (xf ? xf([P[i], P[i + 1], P[i + 2]]) : [P[i], P[i + 1], P[i + 2]]));
      const d = V.map((v) => v[a] - value);
      if ((d[0] > 0 && d[1] > 0 && d[2] > 0) || (d[0] < 0 && d[1] < 0 && d[2] < 0)) continue;
      const pts = [];
      for (let e = 0; e < 3; e++) {
        const i1 = e;
        const i2 = (e + 1) % 3;
        if ((d[i1] > 0) !== (d[i2] > 0)) {
          const s = d[i1] / (d[i1] - d[i2]);
          pts.push([V[i1][0] + s * (V[i2][0] - V[i1][0]), V[i1][1] + s * (V[i2][1] - V[i1][1]), V[i1][2] + s * (V[i2][2] - V[i1][2])]);
        }
      }
      if (pts.length === 2) segs.push(...pts[0], ...pts[1]);
    }
  }
  return Float32Array.from(segs);
}

// Sample a scalar quantity on an axis-aligned plane.
// quantity: 'cp' | 'speed' | 'vortx' | 'cpSup'
export function sampleSlice(field, plane, quantity, opts = {}) {
  const { nu, nv, u0, u1, v0, v1, value, axis } = plane;
  const vals = new Float32Array(nu * nv);
  const vecs = opts.vectors ? new Float32Array(2 * nu * nv) : null;
  const mask = opts.mask || new Uint8Array(nu * nv);
  const [iu, iv] = AX[axis];
  const a = AXI[axis];
  const P = [0, 0, 0];
  const v = [0, 0, 0];
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const k = j * nu + i;
      if (mask[k]) {
        vals[k] = NaN;
        continue;
      }
      P[a] = value;
      P[iu] = u0 + ((u1 - u0) * i) / (nu - 1);
      P[iv] = v0 + ((v1 - v0) * j) / (nv - 1);
      if (quantity === 'cpSup') {
        const r = Math.hypot(P[1], P[2] - field.zAxis);
        if (r < field.Req(P[0]) * 1.02) {
          vals[k] = NaN;
          continue;
        }
        vals[k] = field.at(P[0], r).cp;
        if (vecs) {
          field.vel(P[0], P[1], P[2], v);
          vecs[2 * k] = v[iu];
          vecs[2 * k + 1] = v[iv];
        }
        continue;
      }
      if (quantity === 'vortx') {
        vals[k] = field.vorticityX(P[0], P[1], P[2]);
      } else {
        field.vel(P[0], P[1], P[2], v);
        const q2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
        vals[k] = quantity === 'speed' ? Math.sqrt(q2) : field.cpFromSpeed(q2);
      }
      if (vecs) {
        if (quantity === 'vortx') field.vel(P[0], P[1], P[2], v);
        // cross-flow planes: subtract the freestream cross-flow so vortices show
        const sub = axis === 'x' ? field.Vhat || [0, 0, 0] : [0, 0, 0];
        vecs[2 * k] = v[iu] - sub[iu];
        vecs[2 * k + 1] = v[iv] - sub[iv];
      }
    }
  }
  return { vals, vecs, mask };
}
