// Engineering aerodynamic model of the Su-57-like configuration.
//
// Subsonic (M <= 0.85): vortex lattice (Prandtl-Glauert) potential loads, written as
//   a "no-suction" normal-force part plus leading-edge suction from the first
//   chordwise panel (Lan/Lamar). Suction is either realised (attached flow) or
//   rotated into vortex lift (Polhamus suction analogy) depending on the leading-
//   edge region, angle of attack, LEVCON / LE-flap setting and an empirical vortex-
//   breakdown model; post-stall forces blend into a flat-plate normal-force model.
// Transonic (0.85-1.2): lift-curve slope and aerodynamic centre faired between the
//   VLM and supersonic linear theory; drag rise from Korn + Lock faired into the
//   area-rule wave drag.  No shock prediction.
// Supersonic (M >= 1.2): delta-wing linear theory (subsonic/supersonic LE) for lift,
//   area centroids for the aerodynamic centre, Harris far-field wave drag from
//   Mach-plane area distributions, no leading-edge suction.
//
// Everything here is an estimate from a public-data reconstruction - see METHODS.md.

import { buildLattice, VLM, CONTROL_IDS, horseshoeVel, segmentVel } from './vlm.js';
import { preparePanels, panelVel, buildClusters, makeFieldEvaluator } from './panel.js';
import { buildThicknessSheets } from './thin.js';
import { flightState } from './atmosphere.js';
import { karmanTsien, cpMaxNewtonian, cpVacuum } from './gasdyn.js';
import { parasiteDrag, kornMdd, waveDrag } from './drag.js';
import { areaDistribution } from './arearule.js';
import { smoothstep, clamp, v3, DEG } from '../geometry/math.js';

export const BODY_BASES = new Set(['fuselage', 'canopy', 'nacelle', 'nozzle', 'boom']);
export const MODEL_LIMITS = {
  alpha: [-20, 80],
  beta: [-20, 20],
  mach: [0.1, 2.2],
};

// Complete elliptic integral of the second kind E(k) (AGM).
export function ellipE(k) {
  let a = 1;
  let b = Math.sqrt(1 - k * k);
  let c = k;
  let sum = 0.5 * c * c;
  let pow2 = 0.5;
  for (let i = 0; i < 30 && Math.abs(c) > 1e-15; i++) {
    const an = 0.5 * (a + b);
    const bn = Math.sqrt(a * b);
    c = 0.5 * (a - b);
    pow2 *= 2;
    sum += pow2 * c * c;
    a = an;
    b = bn;
  }
  const K = Math.PI / (2 * a);
  return K * (1 - sum);
}

const hermite = (t, a, b, sa, sb) => {
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * sa + (-2 * t3 + 3 * t2) * b + (t3 - t2) * sb;
};

// Area and centroid x of the aircraft's projection on the x-y plane (union of all
// components), by rasterising the triangles on a 5 cm grid.
export function planformArea(components, h = 0.05) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const c of components) {
    const P = c.mesh.positions;
    for (let i = 0; i < P.length; i += 3) {
      if (P[i] < x0) x0 = P[i];
      if (P[i] > x1) x1 = P[i];
      if (P[i + 1] < y0) y0 = P[i + 1];
      if (P[i + 1] > y1) y1 = P[i + 1];
    }
  }
  const nx = Math.ceil((x1 - x0) / h) + 1;
  const ny = Math.ceil((y1 - y0) / h) + 1;
  const cov = new Uint8Array(nx * ny);
  for (const c of components) {
    const P = c.mesh.positions;
    const I = c.mesh.indices;
    for (let t = 0; t < I.length; t += 3) {
      const ax = P[3 * I[t]], ay = P[3 * I[t] + 1];
      const bx = P[3 * I[t + 1]], by = P[3 * I[t + 1] + 1];
      const cx = P[3 * I[t + 2]], cy = P[3 * I[t + 2] + 1];
      const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(d) < 1e-12) continue;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / h));
      const i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx, cx) - x0) / h));
      const j0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - y0) / h));
      const j1 = Math.min(ny - 1, Math.ceil((Math.max(ay, by, cy) - y0) / h));
      for (let i = i0; i <= i1; i++) {
        const px = x0 + (i + 0.5) * h;
        for (let j = j0; j <= j1; j++) {
          const py = y0 + (j + 0.5) * h;
          const u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / d;
          const v = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / d;
          if (u >= 0 && v >= 0 && u + v <= 1) cov[i * ny + j] = 1;
        }
      }
    }
  }
  let n = 0;
  let sx = 0;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) if (cov[i * ny + j]) {
    n++;
    sx += x0 + (i + 0.5) * h;
  }
  return { area: n * h * h, xc: sx / Math.max(n, 1) };
}

// Panels sharing a vertex with the panel or with its vertex neighbours.
function twoRing(indices, n) {
  const v2t = new Map();
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const v = indices[3 * t + k];
    let a = v2t.get(v);
    if (!a) v2t.set(v, (a = []));
    a.push(t);
  }
  const one = [];
  for (let t = 0; t < n; t++) {
    const s = new Set();
    for (let k = 0; k < 3; k++) for (const u of v2t.get(indices[3 * t + k])) s.add(u);
    one.push(s);
  }
  const two = [];
  for (let t = 0; t < n; t++) {
    const s = new Set();
    for (const u of one[t]) for (const w of one[u]) s.add(w);
    s.delete(t);
    two.push(Int32Array.from(s));
  }
  return two;
}

export class AeroModel {
  constructor(ac, panelData, opts = {}) {
    this.ac = ac;
    this.L = ac.layout;
    const R = this.L.ref;
    this.refs = { S: R.S, b: R.b, c: R.c };
    this.xrefDefault = [R.xMacLE + 0.25 * R.c, 0, 0];
    this.lat = buildLattice(this.L, ac.components);
    this.vlm = new VLM(this.lat, this.refs);
    this.thin = buildThicknessSheets(this.lat, this.L);
    this.thinClusters = buildClusters(this.thin.pan, 16);
    this.kappaCache = new Map();
    this.compById = Object.fromEntries(ac.components.map((c) => [c.id, c]));

    // ---- body source panels (precomputed solution) ----
    this.body = null;
    if (panelData) {
      const pan = preparePanels(panelData.mesh, { farFactor: 4 });
      pan.compBase = Array.from(pan.comp, (ci) => (panelData.compIds[ci] || '').replace(/_[RL]$/, ''));
      pan.compId = Array.from(pan.comp, (ci) => panelData.compIds[ci]);
      this.body = { pan, sigma: panelData.sigma, vel: panelData.vel, bases: panelData.bases, clusters: buildClusters(pan, 24) };
      // intake face geometry (for mass-flow ratio) and nozzle exits
      const faces = { intake: [], jet: [] };
      for (let t = 0; t < pan.n; t++) {
        if (pan.bc[t] === 1) faces.intake.push(t);
        if (pan.bc[t] === 2) faces.jet.push(t);
      }
      this.body.faces = faces;
      this.body.sliver = panelData.sliver;
      this.body.ring = twoRing(panelData.mesh.indices, pan.n);
      this.precomputeCouplings();
      this.bodyProjections();
    }

    // ---- lifting-element planform data ----
    const area = (surf) => this.lat.panels.filter((p) => p.surf === surf).reduce((s, p) => s + p.area, 0);
    const centroidX = (surf) => {
      let a = 0;
      let x = 0;
      for (const p of this.lat.panels) if (p.surf === surf) {
        a += p.area;
        x += p.area * 0.25 * (p.P[0][0] + p.P[1][0] + p.P[2][0] + p.P[3][0]);
      }
      return x / a;
    };
    this.plan = {
      Sw: area('wing'),
      St: area('stab'),
      Sf: area('fin'),
      xw: centroidX('wing'),
      xt: centroidX('stab'),
      ARt: Math.pow(2 * (this.L.stab.y1 - this.L.stab.y0), 2) / area('stab'),
    };

    // ---- projected planform of the whole aircraft (post-stall normal force) ----
    this.planform = planformArea(ac.components);

    // ---- forebody volume for the Munk moment (x < LERX apex) ----
    const fus = this.compById.fuselage;
    const ad = areaDistribution(fus.mesh, { n: 240 });
    let vf = 0;
    let vAll = 0;
    let amax = 0;
    for (let i = 1; i < ad.x.length; i++) {
      const a = 0.5 * (ad.area[i] + ad.area[i - 1]) * ad.h;
      vAll += a;
      amax = Math.max(amax, ad.area[i]);
      if (ad.x[i] <= this.L.p.lerxApexX) vf += a;
    }
    this.fuse = { Vfore: vf, V: vAll, Amax: amax, length: this.L.p.length };

    this.extras = { wetted: opts.wetted || null, waveDragAt: opts.waveDragAt || null };
    this.dragItems = null;
  }

  setWetted(w) {
    this.extras.wetted = w;
    this.dragItems = null;
  }

  setWaveDrag(fn) {
    this.extras.waveDragAt = fn;
  }

  // Projected plan/side areas of the bodies (viscous cross-flow) from panel normals.
  bodyProjections() {
    const pan = this.body.pan;
    let side = 0;
    let sx = 0;
    let sz = 0;
    let planFore = 0;
    let pfx = 0;
    for (let t = 0; t < pan.n; t++) {
      const a = pan.area[t];
      const ny = Math.abs(pan.nrm[3 * t + 1]);
      const nz = Math.abs(pan.nrm[3 * t + 2]);
      side += 0.5 * ny * a;
      sx += 0.5 * ny * a * pan.c[3 * t];
      sz += 0.5 * ny * a * pan.c[3 * t + 2];
      if (pan.c[3 * t] < this.L.p.lerxApexX) {
        planFore += 0.5 * nz * a;
        pfx += 0.5 * nz * a * pan.c[3 * t];
      }
    }
    this.bodyProj = { side, xSide: sx / side, zSide: sz / side, planFore, xPlanFore: pfx / Math.max(planFore, 1e-9) };
  }

  // Thin-sheet and body-source influences between the two surface models.
  precomputeCouplings() {
    const lat = this.lat;
    const th = this.thin;
    const B = this.body;
    // thin-sheet velocity (per unit V_x) at lattice panel centres (in-sheet limit)
    const nL = lat.n;
    this.uThinLat = new Float64Array(3 * nL);
    const v = [0, 0, 0];
    const evalThin = makeFieldEvaluator(th.pan, this.thinClusters, th.sigmaTri, 3);
    for (let i = 0; i < nL; i++) {
      const c = v3.scale(v3.add(v3.add(lat.panels[i].P[0], lat.panels[i].P[1]), v3.add(lat.panels[i].P[2], lat.panels[i].P[3])), 0.25);
      v[0] = v[1] = v[2] = 0;
      evalThin(c[0], c[1], c[2] + 1e-6, v);
      this.uThinLat[3 * i] = v[0];
      this.uThinLat[3 * i + 1] = v[1];
      this.uThinLat[3 * i + 2] = v[2];
    }
    // body bases at lattice centres
    this.uBodyLat = {};
    for (const k of B.bases) {
      const ev = makeFieldEvaluator(B.pan, B.clusters, B.sigma[k]);
      const arr = new Float64Array(3 * nL);
      for (let i = 0; i < nL; i++) {
        const p = lat.panels[i];
        const c = v3.scale(v3.add(v3.add(p.P[0], p.P[1]), v3.add(p.P[2], p.P[3])), 0.25);
        v[0] = v[1] = v[2] = 0;
        ev(c[0], c[1], c[2], v);
        arr[3 * i] = v[0];
        arr[3 * i + 1] = v[1];
        arr[3 * i + 2] = v[2];
      }
      this.uBodyLat[k] = arr;
    }
    // thin-sheet velocity at body panel centroids
    const nb = B.pan.n;
    this.uThinBody = new Float64Array(3 * nb);
    for (let j = 0; j < nb; j++) {
      v[0] = v[1] = v[2] = 0;
      evalThin(B.pan.c[3 * j], B.pan.c[3 * j + 1], B.pan.c[3 * j + 2], v);
      this.uThinBody[3 * j] = v[0];
      this.uThinBody[3 * j + 1] = v[1];
      this.uThinBody[3 * j + 2] = v[2];
    }
  }

  // ------------------------------------------------------------------------------
  // Drag build-up items from wetted areas (union mesh).
  // ------------------------------------------------------------------------------
  buildDragItems() {
    const w = this.extras.wetted;
    if (!w) return null;
    const L = this.L;
    const p = L.p;
    const sum = (base) => Object.entries(w).filter(([id]) => id.replace(/_[RL]$/, '') === base).reduce((s, [, a]) => s + a, 0);
    const wingSwet = ['wing', 'levcon', 'leflap', 'flaperon', 'aileron'].reduce((s, b) => s + sum(b), 0);
    const sweepM = Math.atan(Math.tan(p.wingSweepLE * DEG) - (4 * 0.4 * (1 - L.ref.lambda)) / (L.ref.AR * (1 + L.ref.lambda)));
    const deq = Math.sqrt((4 * this.fuse.Amax) / Math.PI);
    const stabMac = (2 / 3) * L.stab.rootChord;
    const finMac = (2 / 3) * ((p.finRootChord * p.finRootChord + p.finRootChord * p.finTipChord + p.finTipChord * p.finTipChord) / (p.finRootChord + p.finTipChord));
    this.dragItems = [
      { name: 'Fuselage + canopy', kind: 'body', Swet: sum('fuselage') + sum('canopy'), len: p.length, fineness: p.length / deq, Q: 1.0 },
      { name: 'Wing, LERX & control surfaces', kind: 'surface', Swet: wingSwet, len: 0.82 * L.ref.c, tc: 0.045, sweepM, Q: 1.0 },
      { name: 'Stabilators', kind: 'surface', Swet: sum('stab'), len: stabMac, tc: 0.04, sweepM: (p.stabSweepLE - 6) * DEG, Q: 1.04 },
      { name: 'Fins', kind: 'surface', Swet: sum('fin'), len: finMac, tc: 0.04, sweepM: (p.finSweepLE - 6) * DEG, Q: 1.04 },
      { name: 'Nacelles & nozzles', kind: 'nacelle', Swet: sum('nacelle') + sum('nozzle'), len: p.nozzleExitX - p.lipX, fineness: (p.nozzleExitX - p.lipX) / (2.3 * p.nacR), Q: 1.0 },
      { name: 'Tail booms', kind: 'body', Swet: sum('boom'), len: 6.0, fineness: 6.0 / 0.55, Q: 1.0 },
    ];
    const ann = Math.PI * (Math.pow(p.nozzleExitR + 0.035, 2) - Math.pow(p.nozzleExitR, 2));
    this.baseArea = 2 * ann;
    return this.dragItems;
  }

  // ------------------------------------------------------------------------------
  // Suction normalisation so that full realised suction reproduces Trefftz CDi.
  // ------------------------------------------------------------------------------
  kappa(Ms) {
    const key = Math.round(Ms * 100);
    if (this.kappaCache.has(key)) return this.kappaCache.get(key);
    const a = 4 * DEG;
    const Vhat = [Math.cos(a), 0, Math.sin(a)];
    const G = this.vlm.circulation({ mach: Ms, Vhat });
    const pot = this.potentialForces(G, Vhat, [0, 0, 0], this.xrefDefault);
    const d = Vhat;
    const CDns = v3.dot(pot.F, d);
    const CDi = this.vlm.trefftz(G);
    const suc = this.vlm.leSuction(G);
    let cs = 0;
    for (const s of suc) cs += s.cs * -v3.dot(s.dir, d);
    const k = cs > 1e-9 ? clamp((CDns - CDi) / cs, 0.2, 3) : 1;
    const out = { kappa: k, CDi, CLa: v3.dot(pot.F, [-Math.sin(a), 0, Math.cos(a)]) / Math.sin(a), e: 0 };
    out.e = (out.CLa * Math.sin(a)) ** 2 / (Math.PI * this.L.ref.AR * CDi);
    this.kappaCache.set(key, out);
    return out;
  }

  // No-suction potential forces: F_i = 2G_i/S [Vx (x^ x l) + Vy (y^ x l)].
  potentialForces(G, Vhat, omega, ref, perPanel = false) {
    const { panels } = this.lat;
    const S = this.refs.S;
    const F = [0, 0, 0];
    const M = [0, 0, 0];
    const per = perPanel ? new Float64Array(3 * panels.length) : null;
    for (let i = 0; i < panels.length; i++) {
      const p = panels[i];
      const mx = 0.5 * (p.A[0] + p.B[0]);
      const my = 0.5 * (p.A[1] + p.B[1]);
      const mz = 0.5 * (p.A[2] + p.B[2]);
      // local relative wind: V - omega x (r - ref)
      const qx = mx - ref[0], qy = my - ref[1], qz = mz - ref[2];
      const vx = Vhat[0] - (omega[1] * qz - omega[2] * qy);
      const vy = Vhat[1] - (omega[2] * qx - omega[0] * qz);
      const lx = p.B[0] - p.A[0];
      const ly = p.B[1] - p.A[1];
      const lz = p.B[2] - p.A[2];
      const g = (2 * G[i]) / S;
      // x^ x l = (0, -lz, ly); y^ x l = (lz, 0, -lx)
      const fx = g * vy * lz;
      const fy = g * -vx * lz;
      const fz = g * (vx * ly - vy * lx);
      F[0] += fx;
      F[1] += fy;
      F[2] += fz;
      const rx = mx - ref[0], ry = my - ref[1], rz = mz - ref[2];
      M[0] += ry * fz - rz * fy;
      M[1] += rz * fx - rx * fz;
      M[2] += rx * fy - ry * fx;
      if (per) {
        per[3 * i] = fx;
        per[3 * i + 1] = fy;
        per[3 * i + 2] = fz;
      }
    }
    return { F, M, per };
  }

  // Supersonic linear-theory lift-curve slope (per rad, on Sref) and AC.
  supersonicLift(M) {
    const L = this.L;
    const B = Math.sqrt(Math.max(M * M - 1, 1e-4));
    const lamLE = L.p.wingSweepLE * DEG;
    const m = B / Math.tan(lamLE);
    const ARw = (2 * L.semi) ** 2 / this.plan.Sw;
    const tip = clamp(1 - 1 / (2 * ARw * B), 0.5, 1);
    let CLaW;
    if (m < 1) CLaW = (2 * Math.PI) / Math.tan(lamLE) / ellipE(Math.sqrt(1 - m * m));
    else CLaW = 4 / B;
    CLaW *= tip;
    const tipT = clamp(1 - 1 / (2 * this.plan.ARt * B), 0.5, 1);
    const CLaT = (4 / B) * tipT * 0.9 * 0.8;
    const aw = (CLaW * this.plan.Sw) / this.refs.S;
    const at = (CLaT * this.plan.St) / this.refs.S;
    return { CLa: aw + at, xac: (aw * this.plan.xw + at * this.plan.xt) / (aw + at), leadingEdge: m < 1 ? 'subsonic' : 'supersonic', m };
  }

  // Subsonic reference: VLM lift slope & AC at M = 0.85 (cached).
  vlmRef(Ms) {
    const key = 'ref' + Math.round(Ms * 100);
    if (this.kappaCache.has(key)) return this.kappaCache.get(key);
    const a = 2 * DEG;
    const ref = this.xrefDefault;
    const run = (al) => {
      const Vhat = [Math.cos(al), 0, Math.sin(al)];
      const G = this.vlm.circulation({ mach: Ms, Vhat });
      return this.potentialForces(G, Vhat, [0, 0, 0], ref);
    };
    const p1 = run(a);
    const p0 = run(-a);
    const CN = (r) => r.F[2];
    const CLa = (CN(p1) - CN(p0)) / (2 * a);
    const Cma = (p1.M[1] / this.refs.c - p0.M[1] / this.refs.c) / (2 * a);
    // geometry-axis M_y is the nose-up pitching moment (x aft, y right, z up)
    const out = { CLa, Cma, xac: ref[0] - (Cma / CLa) * this.refs.c };
    this.kappaCache.set(key, out);
    return out;
  }

  // Lift-curve-slope ratio and AC position vs Mach (relative to the M = 0.85 VLM).
  // Below M 0.85 the lattice itself is Prandtl-Glauert stretched, so r = 1 and the
  // reported slope and AC come from the lattice at that Mach.
  compressibility(M) {
    const Ms = 0.85;
    if (M <= Ms) {
      const loc = this.vlmRef(Math.max(M, 0));
      return { r: 1, xac: loc.xac, xacSub: loc.xac, CLa: loc.CLa, regime: 'subsonic' };
    }
    const sub = this.vlmRef(Ms);
    const sup12 = this.supersonicLift(1.2);
    if (M >= 1.2) {
      const s = this.supersonicLift(M);
      return { r: s.CLa / sub.CLa, xac: s.xac, xacSub: sub.xac, CLa: s.CLa, regime: 'supersonic', le: s.leadingEdge };
    }
    const t = (M - Ms) / (1.2 - Ms);
    const pgSlope = 0.5 * sub.CLa * (Ms / (1 - Ms * Ms)) * (1.2 - Ms);
    const s13 = this.supersonicLift(1.25);
    const supSlope = ((s13.CLa - sup12.CLa) / 0.05) * (1.2 - Ms);
    const CLa = hermite(t, sub.CLa, sup12.CLa, pgSlope, supSlope);
    const xac = sub.xac + (sup12.xac - sub.xac) * smoothstep(0, 1, t);
    return { r: CLa / sub.CLa, xac, xacSub: sub.xac, CLa, regime: 'transonic' };
  }

  // ------------------------------------------------------------------------------
  // Core evaluation. st: { alpha, beta (deg), mach, altitude, dT, rho, pHat, qHat,
  //   rHat, defl: {id: deg}, xref: [x,y,z], mfr, jet }
  // ------------------------------------------------------------------------------
  coefficients(st, detail = false) {
    const L = this.L;
    const { S, b, c } = this.refs;
    const al = st.alpha * DEG;
    const be = (st.beta || 0) * DEG;
    const M = st.mach;
    const Ms = Math.min(M, 0.85);
    const Vhat = [Math.cos(al) * Math.cos(be), -Math.sin(be), Math.sin(al) * Math.cos(be)];
    const ref = st.xref || this.xrefDefault;
    const omega = [(-2 * (st.pHat || 0)) / b, (2 * (st.qHat || 0)) / c, (-2 * (st.rHat || 0)) / b];
    const defl = {};
    for (const id of CONTROL_IDS) defl[id] = ((st.defl && st.defl[id]) || 0) * DEG;
    // rotation about the reference point: -w x (r - ref) = -w x r + w x ref
    const wref = v3.cross(omega, ref);
    const G = this.vlm.circulation({ mach: Ms, Vhat: v3.add(Vhat, wref), omega, defl, VhatCtrl: Vhat });
    const comp = this.compressibility(M);
    const kap = this.kappa(Ms);

    // --- potential (no-suction) part, scaled for compressibility ---
    const pot = this.potentialForces(G, Vhat, omega, ref, detail);
    const r = comp.r;
    const Fp = v3.scale(pot.F, r);
    const Mp = v3.scale(pot.M, r);
    // AC shift (transonic / supersonic): moment of the normal force about the shifted AC
    if (M > 0.85) {
      const dx = comp.xac - comp.xacSub;
      // force at a point further aft by dx: extra moment = r x F with r = (dx,0,0)
      Mp[1] += -dx * Fp[2];
      Mp[2] += dx * Fp[1];
    }

    // --- leading-edge suction / vortex lift per LE strip ---
    const suc = this.vlm.leSuction(G);
    const aDeg = Math.abs(st.alpha);
    const bDeg = st.beta || 0;
    const sucFade = 1 - smoothstep(0.85, 1.5, M); // LE suction lost at supersonic speed
    const vortFade = 1 - smoothstep(0.9, 1.6, M);
    const levc = { R: ((st.defl && st.defl.levcon_R) || 0), L: ((st.defl && st.defl.levcon_L) || 0) };
    const lef = { R: ((st.defl && st.defl.leflap_R) || 0), L: ((st.defl && st.defl.leflap_L) || 0) };
    const Fs = [0, 0, 0];
    const Ms_ = [0, 0, 0];
    const strips = [];
    let CNvLerx = 0;
    let CNvOuter = 0;
    for (const s of suc) {
      const st_ = this.lat.strips[s.strip];
      const side = st_.side;
      const ae = aDeg + (side === 'R' ? 0.6 : -0.6) * bDeg * Math.sign(st.alpha || 1);
      let A = 1;
      let V = 0;
      let kind = 'attached';
      let bd = 1;
      if (st_.surf === 'wing' && st_.lerx) {
        const aeL = ae + 0.8 * levc[side];
        bd = 1 - 0.75 * smoothstep(26, 42, aeL);
        A = 0;
        V = bd * vortFade;
        kind = 'lerx';
      } else if (st_.surf === 'wing') {
        const aeO = ae - 0.6 * lef[side];
        const sep = smoothstep(7, 15, aeO);
        bd = 1 - 0.75 * smoothstep(14, 30, aeO);
        A = (1 - sep) * sucFade;
        V = sep * bd * vortFade;
        kind = sep > 0.5 ? 'outer-vortex' : 'outer-attached';
      } else {
        A = sucFade;
        V = 0;
        kind = st_.surf;
      }
      const cs = kap.kappa * s.cs * r;
      const cnv = (cs / s.cosL) * V;
      const fS = v3.scale(s.dir, cs * A);
      const nV = v3.scale(s.n, s.sign * cnv);
      const fx = fS[0] + nV[0], fy = fS[1] + nV[1], fz = fS[2] + nV[2];
      Fs[0] += fx;
      Fs[1] += fy;
      Fs[2] += fz;
      const pos = v3.add(s.le, [0.1 * st_.chord, 0, 0]);
      const m = v3.cross(v3.sub(pos, ref), [fx, fy, fz]);
      Ms_[0] += m[0];
      Ms_[1] += m[1];
      Ms_[2] += m[2];
      if (kind === 'lerx') CNvLerx += cnv;
      else if (kind.startsWith('outer')) CNvOuter += cnv;
      if (detail) strips.push({ strip: s.strip, side, surf: st_.surf, kind, cs, A, V, cnv, bd, sep: kind === 'lerx' ? 1 : kind.startsWith('outer') ? smoothstep(7, 15, ae - 0.6 * lef[side]) : 0, sign: s.sign, le: s.le, n: s.n, chord: st_.chord, y0: st_.y0, y1: st_.y1 });
    }

    // --- body terms: forebody Munk moment and viscous cross-flow ---
    const kk = 0.85;
    const Fb = [0, 0, 0];
    const Mb = [0, 0, 0];
    // Munk moments of the forebody (destabilising); geometry M_y > 0 is nose-up,
    // geometry M_z > 0 is nose-left (Cn = -M_z).
    const munkP = (2 * kk * this.fuse.Vfore * Math.sin(al) * Math.cos(al) * Math.cos(be)) / S;
    const munkY = (2 * kk * this.fuse.Vfore * Math.sin(be) * Math.cos(be)) / S;
    Mb[1] += munkP;
    Mb[2] += munkY;
    if (this.bodyProj) {
      const eta = 0.65;
      const cdc = 1.2;
      const sbe = Math.sin(be);
      // wind from the right (+beta) pushes the body toward -y
      const cyf = (-eta * cdc * this.bodyProj.side * sbe * Math.abs(sbe)) / S;
      Fb[1] += cyf;
      const rx = this.bodyProj.xSide - ref[0];
      const rz = this.bodyProj.zSide - ref[2];
      Mb[0] += -rz * cyf;
      Mb[2] += rx * cyf;
      const sal = Math.sin(al);
      const cnf = (eta * cdc * this.bodyProj.planFore * sal * Math.abs(sal)) / S;
      Fb[2] += cnf;
      Mb[1] += -(this.bodyProj.xPlanFore - ref[0]) * cnf;
    }

    // --- assemble (geometry axes, coefficient form; moments: M/b, M/c, M/b) ---
    let F = [Fp[0] + Fs[0] + Fb[0], Fp[1] + Fs[1] + Fb[1], Fp[2] + Fs[2] + Fb[2]];
    let Mo = [
      Mp[0] / b + Ms_[0] / b + Mb[0] / b,
      Mp[1] / c + Ms_[1] / c + Mb[1] / c,
      Mp[2] / b + Ms_[2] / b + Mb[2] / b,
    ];
    // note: Mp/Ms_ were accumulated as dimensional (coefficient * length) moments
    // --- post-stall blend toward a flat-plate normal force ---
    // Target: a normal-force plateau CN = CN90 |sin a|^0.2 (fighter wind-tunnel data
    // keep CN near its stall value well past CLmax), CN90 = 1.2 x planform area / S
    // (low-aspect-ratio plate broadside), acting at the planform centroid.
    const w = smoothstep(36, 58, aDeg) * (1 - smoothstep(1.0, 1.4, M));
    if (w > 0) {
      const sa = Math.sin(al);
      const CN90 = (1.2 * this.planform.area) / S;
      const CNfp = CN90 * Math.sign(sa) * Math.pow(Math.abs(sa), 0.2) * Math.cos(be);
      const xcp = this.planform.xc;
      const Ffp = [0, 0, CNfp];
      // force +z at x = xcp: M_y = rz*Fx - rx*Fz = -(xcp - xref) * CN
      const Mfp = [0, (-(xcp - ref[0]) * CNfp) / c, 0];
      F = F.map((v, i) => (1 - w) * v + w * (Ffp[i] + (i === 1 ? F[1] : 0)));
      Mo = Mo.map((v, i) => (i === 1 ? (1 - w) * v + w * Mfp[1] : v));
    }

    // --- wind / body axes ---
    const dhat = Vhat;
    const lhat = v3.norm(v3.cross(Vhat, [0, 1, 0]));
    const CL = v3.dot(F, lhat);
    const CDp = v3.dot(F, dhat);
    const CY = F[1];
    const Cl = -Mo[0];
    const Cm = Mo[1];
    const Cn = -Mo[2];

    // --- drag build-up ---
    const fs = flightState({ altitude: st.altitude ?? 6000, dT: st.dT || 0, rho: st.rho || null, mach: M });
    if (!this.dragItems && this.extras.wetted) this.buildDragItems();
    let par = { CD0: 0.0185, CDf: 0, leak: 0, CDbase: 0, rows: [] };
    if (this.dragItems) par = parasiteDrag(this.dragItems, fs, { Sref: S, k: st.roughness ?? 0.634e-5, baseArea: this.baseArea, leakage: st.leakage ?? 0.15 });
    const sweepQ = Math.atan(Math.tan(L.p.wingSweepLE * DEG) - (1 - L.ref.lambda) / (L.ref.AR * (1 + L.ref.lambda)));
    const MddKorn = kornMdd({ kappa: 0.87, tc: 0.045, sweep: sweepQ, CL: Math.max(0, CL) });
    const Mdd = Math.min(MddKorn, 0.93 - 0.05 * Math.max(0, CL - 0.3));
    const supAt = this.extras.waveDragAt || ((m) => 0.0);
    const wd = waveDrag(M, { Mdd, supersonicAt: supAt });
    const CD = par.CD0 + wd.CDw + CDp;

    const out = {
      regime: comp.regime,
      leadingEdge: comp.le,
      CL,
      CD,
      CDp,
      CD0: par.CD0,
      CDw: wd.CDw,
      CY,
      Cl,
      Cm,
      Cn,
      LD: CL / CD,
      CN: F[2],
      CA: F[0],
      F,
      M: Mo,
      CNvLerx,
      CNvOuter,
      Mdd,
      Mcrit: wd.Mcrit,
      kappa: kap.kappa,
      eTrefftz: kap.e,
      CLa: comp.CLa,
      xac: comp.xac,
      postStall: w,
      fs,
      parasite: par,
    };
    if (detail) {
      out.G = G;
      out.potPer = pot.per;
      out.r = r;
      out.strips = strips;
      out.Vhat = Vhat;
      out.omega = omega;
    }
    return out;
  }

  // Linear derivatives about the current state by central differences of the full model.
  derivatives(st) {
    const base = { ...st, defl: { ...(st.defl || {}) } };
    const f = (mod) => this.coefficients({ ...base, ...mod, defl: { ...base.defl, ...(mod.defl || {}) } });
    const d = {};
    const da = 0.5;
    const ap = f({ alpha: st.alpha + da });
    const am = f({ alpha: st.alpha - da });
    const k = 1 / (2 * da * DEG);
    d.CLa = (ap.CL - am.CL) * k;
    d.CDa = (ap.CD - am.CD) * k;
    d.Cma = (ap.Cm - am.Cm) * k;
    const bp = f({ beta: (st.beta || 0) + da });
    const bm = f({ beta: (st.beta || 0) - da });
    d.CYb = (bp.CY - bm.CY) * k;
    d.Clb = (bp.Cl - bm.Cl) * k;
    d.Cnb = (bp.Cn - bm.Cn) * k;
    const h = 0.01;
    for (const [nm, key] of [['p', 'pHat'], ['q', 'qHat'], ['r', 'rHat']]) {
      const P = f({ [key]: (st[key] || 0) + h });
      const N = f({ [key]: (st[key] || 0) - h });
      const kk = 1 / (2 * h);
      d['CL' + nm] = (P.CL - N.CL) * kk;
      d['Cm' + nm] = (P.Cm - N.Cm) * kk;
      d['CY' + nm] = (P.CY - N.CY) * kk;
      d['Cl' + nm] = (P.Cl - N.Cl) * kk;
      d['Cn' + nm] = (P.Cn - N.Cn) * kk;
    }
    // control groups (per rad): symmetric pitch surfaces, antisymmetric roll, fins
    const groups = {
      stab: { stab_R: 1, stab_L: 1 },
      stabDiff: { stab_R: -1, stab_L: 1 },
      flaperon: { flaperon_R: 1, flaperon_L: 1 },
      aileron: { aileron_R: -1, aileron_L: 1 },
      levcon: { levcon_R: 1, levcon_L: 1 },
      leflap: { leflap_R: 1, leflap_L: 1 },
      rudder: { fin_R: 1, fin_L: 1 },
    };
    d.controls = {};
    for (const [g, map] of Object.entries(groups)) {
      const mk = (sg) => {
        const dd = {};
        for (const [id, s] of Object.entries(map)) dd[id] = (base.defl[id] || 0) + sg * s * 1.0;
        return f({ defl: dd });
      };
      const P = mk(1);
      const N = mk(-1);
      const kk = 1 / (2 * DEG);
      d.controls[g] = { CL: (P.CL - N.CL) * kk, CD: (P.CD - N.CD) * kk, Cm: (P.Cm - N.Cm) * kk, CY: (P.CY - N.CY) * kk, Cl: (P.Cl - N.Cl) * kk, Cn: (P.Cn - N.Cn) * kk };
    }
    const ref = st.xref || this.xrefDefault;
    d.xnp = ref[0] - (d.Cma / d.CLa) * this.refs.c;
    d.staticMargin = (d.xnp - ref[0]) / this.refs.c;
    return d;
  }

  // Stabilator setting for Cm = 0 at the current state (linear, one Newton step + polish).
  trim(st) {
    let dS = (st.defl && st.defl.stab_R) || 0;
    for (let it = 0; it < 4; it++) {
      const s = { ...st, defl: { ...(st.defl || {}), stab_R: dS, stab_L: dS } };
      const c0 = this.coefficients(s);
      const c1 = this.coefficients({ ...s, defl: { ...s.defl, stab_R: dS + 1, stab_L: dS + 1 } });
      const slope = c1.Cm - c0.Cm;
      if (Math.abs(slope) < 1e-7) break;
      dS = clamp(dS - c0.Cm / slope, -25, 15);
    }
    return dS;
  }

  // ------------------------------------------------------------------------------
  // Surface distributions (subsonic: VLM + thickness sheets + body panels;
  // supersonic: handled by local-inclination mapping in the worker).
  // ------------------------------------------------------------------------------
  distributions(st, res) {
    const out = {};
    const M = st.mach;
    const Ms = Math.min(M, 0.85);
    const lat = this.lat;
    const n = lat.n;
    const S = this.refs.S;
    const Vhat = res.Vhat;
    // body source combination coefficients
    const coefs = this.basisCoefs(st, Vhat);
    // lattice: dCp (potential, no-suction normal loading) and thickness Cp
    const dCp = new Float64Array(n);
    const cpT = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const p = lat.panels[i];
      const f = [res.potPer[3 * i], res.potPer[3 * i + 1], res.potPer[3 * i + 2]];
      dCp[i] = ((f[0] * p.n[0] + f[1] * p.n[1] + f[2] * p.n[2]) * S) / p.area;
      let ux = Vhat[0] * this.uThinLat[3 * i];
      if (this.body) for (const k of this.body.bases) ux += (coefs[k] || 0) * this.uBodyLat[k][3 * i];
      const cpi = -2 * ux;
      cpT[i] = M < 0.95 ? karmanTsien(cpi, Ms) : cpi;
    }
    out.dCp = dCp;
    out.cpT = cpT;
    // body panel Cp
    if (this.body) {
      const B = this.body;
      const nb = B.pan.n;
      const cp = new Float32Array(nb);
      const vel = new Float32Array(3 * nb);
      const G = res.G;
      const vv = [0, 0, 0];
      // vortex core radius for the lattice-induced velocity on body panels: the
      // carry-through lattice lies inside the fuselage, close to its surface
      const rc = 0.35;
      for (let j = 0; j < nb; j++) {
        let vx = Vhat[0] + Vhat[0] * this.uThinBody[3 * j];
        let vy = Vhat[1] + Vhat[0] * this.uThinBody[3 * j + 1];
        let vz = Vhat[2] + Vhat[0] * this.uThinBody[3 * j + 2];
        for (const k of B.bases) {
          const cf = coefs[k] || 0;
          if (!cf) continue;
          vx += cf * B.vel[k][3 * j];
          vy += cf * B.vel[k][3 * j + 1];
          vz += cf * B.vel[k][3 * j + 2];
        }
        // lifting-system induced velocity (horseshoes, strip-lumped for speed)
        vv[0] = vv[1] = vv[2] = 0;
        this.vlmInduced([B.pan.c[3 * j], B.pan.c[3 * j + 1], B.pan.c[3 * j + 2]], G, rc, vv);
        vx += vv[0];
        vy += vv[1];
        vz += vv[2];
        const nx = B.pan.nrm[3 * j], ny = B.pan.nrm[3 * j + 1], nz = B.pan.nrm[3 * j + 2];
        const vn = vx * nx + vy * ny + vz * nz;
        const tx = vx - vn * nx, ty = vy - vn * ny, tz = vz - vn * nz;
        const v2 = tx * tx + ty * ty + tz * tz;
        const cpi = 1 - v2;
        let c = M < 0.95 ? karmanTsien(cpi, Ms) : cpi;
        c = clamp(c, cpVacuum(Math.max(M, 0.3)), cpMaxNewtonian(Math.max(M, 0.05)));
        cp[j] = c;
        vel[3 * j] = tx;
        vel[3 * j + 1] = ty;
        vel[3 * j + 2] = tz;
      }
      // Junction outliers: low-order source panels give spurious centroid velocities
      // next to intersection curves (log-singular edge terms of adjacent panels).
      // Replace values that disagree strongly with the 2-ring median.
      const fixedCp = Float32Array.from(cp);
      const buf = [];
      let repaired = 0;
      for (let j = 0; j < nb; j++) {
        buf.length = 0;
        for (const k of B.ring[j]) if (!B.sliver[k]) buf.push(cp[k]);
        if (buf.length < 4) continue;
        buf.sort((x, y) => x - y);
        const med = buf[buf.length >> 1];
        const q1 = buf[Math.floor(buf.length * 0.2)];
        const q3 = buf[Math.floor(buf.length * 0.8)];
        const tol = 0.25 + 1.5 * (q3 - q1);
        if (B.sliver[j] || Math.abs(cp[j] - med) > tol) {
          fixedCp[j] = med;
          repaired++;
        }
      }
      out.bodyCp = fixedCp;
      out.bodyCpRaw = cp;
      out.repaired = repaired;
      out.bodyVel = vel;
    }
    out.coefs = coefs;
    return out;
  }

  basisCoefs(st, Vhat) {
    const c = { ux: Vhat[0], uy: Vhat[1], uz: Vhat[2], intake: 0, jet: 0 };
    if (this.body) {
      const pan = this.body.pan;
      let s = 0;
      let w = 0;
      for (const t of this.body.faces.intake) {
        const dn = -(pan.nrm[3 * t] * Vhat[0] + pan.nrm[3 * t + 1] * Vhat[1] + pan.nrm[3 * t + 2] * Vhat[2]);
        s += Math.max(0, dn) * pan.area[t];
        w += pan.area[t];
      }
      c.intake = (st.mfr ?? 0.8) * (w > 0 ? s / w : 1);
      c.jet = st.jet ?? 1.0;
    }
    return c;
  }

  // Lifting-system induced velocity, strips lumped into one horseshoe each when far.
  vlmInduced(P, G, rc, out, farK = 1.5) {
    const { panels, strips } = this.lat;
    for (const st of strips) {
      const p0 = panels[st.panels[0]];
      const pe = panels[st.panels[st.panels.length - 1]];
      const cx = 0.5 * (p0.A[0] + pe.B[0]);
      const cy = 0.5 * (p0.A[1] + p0.B[1]);
      const cz = 0.5 * (p0.A[2] + p0.B[2]);
      const d2 = (P[0] - cx) ** 2 + (P[1] - cy) ** 2 + (P[2] - cz) ** 2;
      const big = (st.chord * farK) ** 2;
      if (d2 > big) {
        let g = 0;
        let gx = 0;
        for (const i of st.panels) {
          g += G[i];
          gx += G[i] * 0.5 * (panels[i].A[0] + panels[i].B[0]);
        }
        if (g === 0) continue;
        const xb = gx / g;
        const A = [xb + (p0.A[0] - 0.5 * (p0.A[0] + p0.B[0])), p0.A[1], p0.A[2]];
        const B = [xb + (p0.B[0] - 0.5 * (p0.A[0] + p0.B[0])), p0.B[1], p0.B[2]];
        const v = [0, 0, 0];
        horseshoeVel(P, A, B, rc, v);
        out[0] += g * v[0];
        out[1] += g * v[1];
        out[2] += g * v[2];
      } else {
        for (const i of st.panels) {
          const v = [0, 0, 0];
          horseshoeVel(P, panels[i].A, panels[i].B, rc, v);
          out[0] += G[i] * v[0];
          out[1] += G[i] * v[1];
          out[2] += G[i] * v[2];
        }
      }
    }
  }
}

export { CONTROL_IDS, segmentVel, panelVel };
