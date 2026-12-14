// Surface distributions mapped onto the display meshes (per vertex).
//
//   Lifting surfaces: VLM loading dCp (+/- half on upper/lower) on top of the
//     thickness-sheet Cp, plus a vortex-suction band under the LERX / outer-wing
//     vortex cores sized so that its integral equals the model's vortex lift.
//   Bodies: source-panel Cp (with VLM-induced and thickness-sheet velocities).
//   Supersonic: local-inclination methods per vertex - tangent wedge (thin
//     surfaces) / tangent cone (bodies) on windward faces, Prandtl-Meyer
//     expansion on leeward faces; transonic values are a blend (no shocks).
//   Boundary layer: flat-plate thickness on the local run length; separation
//     risk from the model's separation / breakdown state (heuristic).

import { obliqueShock, expansion, coneTable, cpVacuum, cpMaxNewtonian, maxDeflection } from './gasdyn.js';
import { vortexSystem } from './field.js';
import { smoothstep, clamp, DEG } from '../geometry/math.js';

const LIFTING = { wing: 'wing', levcon: 'wing', leflap: 'wing', flaperon: 'wing', aileron: 'wing', stab: 'stab', fin: 'fin' };
const BODY = new Set(['fuselage', 'canopy', 'nacelle', 'nozzle', 'boom']);
const G = 1.4;

// Vortex suction band: integral A*w*sqrt(pi) per unit length equals the vortex
// normal force per unit length (q = 1). Peak capped at 2.5 by widening the band
// (same integral).
function band(side, pts, w, Aw, xbd) {
  let A = Aw / w;
  if (A > 2.5) {
    w = Aw / 2.5;
    A = 2.5;
  }
  return { side, pts, w, A, xbd };
}

export function vertexNormals(mesh) {
  const P = mesh.positions;
  const I = mesh.indices;
  const N = new Float32Array(P.length);
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) {
      N[k] += nx;
      N[k + 1] += ny;
      N[k + 2] += nz;
    }
  }
  for (let k = 0; k < N.length; k += 3) {
    const l = Math.hypot(N[k], N[k + 1], N[k + 2]) || 1;
    N[k] /= l;
    N[k + 1] /= l;
    N[k + 2] /= l;
  }
  return N;
}

export function speedFromCp(cp, M) {
  if (M < 0.05) return Math.sqrt(Math.max(0, 1 - cp));
  const pr = Math.max(1e-6, 1 + 0.5 * G * M * M * cp); // p / p_inf
  // isentropic from total conditions
  const t = 1 + 0.5 * (G - 1) * M * M;
  const Ml2 = Math.max(0, (2 / (G - 1)) * (t * Math.pow(pr, -(G - 1) / G) - 1));
  const Ml = Math.sqrt(Ml2);
  // V/Vinf = (Ml / M) * sqrt(Tl / Tinf) = (Ml/M) * sqrt(t / (1 + 0.2 Ml^2))
  return (Ml / M) * Math.sqrt(t / (1 + 0.5 * (G - 1) * Ml2));
}

export class SurfaceMapper {
  constructor(model, components) {
    this.model = model;
    this.components = components;
    const L = model.L;
    this.L = L;
    const lat = model.lat;
    // strips grouped by surface family + side, with their chordwise panel layout
    const groups = new Map();
    lat.strips.forEach((st, j) => {
      const k = st.surf + st.side;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(j);
    });
    for (const list of groups.values()) list.sort((a, b) => lat.strips[a].y0 - lat.strips[b].y0);
    this.groups = groups;
    const F = L.fin;
    this.spanOf = (surf, x, y, z) => {
      if (surf === 'fin') return (Math.abs(y) - F.root[1]) * F.eSpan[1] + (z - F.root[2]) * F.eSpan[2];
      return Math.abs(y);
    };
    // per strip: chordwise centre fractions of its panels
    this.stripInfo = lat.strips.map((st) => {
      const surf = st.surf;
      const pans = st.panels.map((i) => lat.panels[i]);
      const etaMid = 0.5 * (st.y0 + st.y1);
      const xRange = (pn, eta) => {
        const sA = this.spanOf(surf, ...pn.P[0]);
        const sB = this.spanOf(surf, ...pn.P[1]);
        const t = Math.abs(sB - sA) > 1e-9 ? (eta - sA) / (sB - sA) : 0;
        return [pn.P[0][0] + t * (pn.P[1][0] - pn.P[0][0]), pn.P[3][0] + t * (pn.P[2][0] - pn.P[3][0])];
      };
      const le = xRange(pans[0], etaMid)[0];
      const te = xRange(pans[pans.length - 1], etaMid)[1];
      const xc = pans.map((pn) => {
        const [a, b] = xRange(pn, etaMid);
        return (0.5 * (a + b) - le) / Math.max(te - le, 1e-6);
      });
      return { surf, side: st.side, y0: st.y0, y1: st.y1, lerx: !!st.lerx, xRange, first: pans[0], last: pans[pans.length - 1], xc, panels: st.panels, n: pans[0].n };
    });

    // vertex -> lattice / body panel maps (static)
    this.maps = new Map();
    const B = model.body;
    let grid = null;
    if (B) grid = this.buildGrid(B.pan, 0.35);
    for (const c of components) {
      const m = c.mesh;
      const nv = m.positions.length / 3;
      const N = vertexNormals(m);
      const fam = LIFTING[c.base];
      const entry = { id: c.id, base: c.base, side: c.side, nv, N, kind: fam ? 'lift' : BODY.has(c.base) ? 'body' : 'other' };
      if (fam) {
        const list = this.groups.get(fam + c.side) || [];
        entry.strip = new Int32Array(nv);
        entry.strip2 = new Int32Array(nv);
        entry.w2 = new Float32Array(nv);
        entry.xi = new Float32Array(nv);
        entry.upper = new Uint8Array(nv);
        entry.run = new Float32Array(nv);
        for (let v = 0; v < nv; v++) {
          const x = m.positions[3 * v], y = m.positions[3 * v + 1], z = m.positions[3 * v + 2];
          const eta = this.spanOf(fam, x, y, z);
          // strip containing eta (clamped), neighbour for spanwise interpolation
          let k = 0;
          while (k < list.length - 1 && this.stripInfo[list[k]].y1 < eta) k++;
          const j = list[k];
          const si = this.stripInfo[j];
          const mid = 0.5 * (si.y0 + si.y1);
          const k2 = eta > mid ? Math.min(k + 1, list.length - 1) : Math.max(k - 1, 0);
          const j2 = list[k2];
          const s2 = this.stripInfo[j2];
          const mid2 = 0.5 * (s2.y0 + s2.y1);
          const w = j2 === j ? 0 : clamp((eta - mid) / (mid2 - mid), 0, 1);
          const le = si.xRange(si.first, clamp(eta, si.y0, si.y1))[0];
          const te = si.xRange(si.last, clamp(eta, si.y0, si.y1))[1];
          const xi = clamp((x - le) / Math.max(te - le, 1e-6), 0, 1);
          entry.strip[v] = j;
          entry.strip2[v] = j2;
          entry.w2[v] = w;
          entry.xi[v] = xi;
          entry.run[v] = Math.max(0.01, x - le);
          const pn = si.first.n;
          entry.upper[v] = N[3 * v] * pn[0] + N[3 * v + 1] * pn[1] + N[3 * v + 2] * pn[2] >= 0 ? 1 : 0;
        }
      } else if (grid) {
        entry.panel = new Int32Array(nv);
        entry.run = new Float32Array(nv);
        const x0 = c.base === 'nacelle' || c.base === 'nozzle' ? L.p.lipX : 0;
        for (let v = 0; v < nv; v++) {
          const x = m.positions[3 * v], y = m.positions[3 * v + 1], z = m.positions[3 * v + 2];
          entry.panel[v] = this.nearestPanel(B.pan, grid, x, y, z, N[3 * v], N[3 * v + 1], N[3 * v + 2]);
          entry.run[v] = Math.max(0.02, x - x0);
        }
      }
      this.maps.set(c.id, entry);
    }
  }

  buildGrid(pan, h) {
    const cells = new Map();
    const key = (i, j, k) => (i + 512) * 1048576 + (j + 512) * 1024 + (k + 512);
    for (let t = 0; t < pan.n; t++) {
      const i = Math.floor(pan.c[3 * t] / h), j = Math.floor(pan.c[3 * t + 1] / h), k = Math.floor(pan.c[3 * t + 2] / h);
      const kk = key(i, j, k);
      let a = cells.get(kk);
      if (!a) cells.set(kk, (a = []));
      a.push(t);
    }
    return { cells, h, key };
  }

  nearestPanel(pan, grid, x, y, z, nx, ny, nz) {
    const { cells, h, key } = grid;
    const i0 = Math.floor(x / h), j0 = Math.floor(y / h), k0 = Math.floor(z / h);
    let best = -1;
    let bs = Infinity;
    for (let r = 1; r <= 4 && best < 0; r++) {
      for (let i = i0 - r; i <= i0 + r; i++) for (let j = j0 - r; j <= j0 + r; j++) for (let k = k0 - r; k <= k0 + r; k++) {
        const a = cells.get(key(i, j, k));
        if (!a) continue;
        for (const t of a) {
          const dx = pan.c[3 * t] - x, dy = pan.c[3 * t + 1] - y, dz = pan.c[3 * t + 2] - z;
          const dot = pan.nrm[3 * t] * nx + pan.nrm[3 * t + 1] * ny + pan.nrm[3 * t + 2] * nz;
          const s = dx * dx + dy * dy + dz * dz + 0.12 * (1 - dot) + (dot < 0 ? 1.0 : 0);
          if (s < bs) {
            bs = s;
            best = t;
          }
        }
      }
    }
    return Math.max(best, 0);
  }

  // value along the chord of strip j at fraction xi (interpolating panel centres)
  chordVal(j, xi, arr) {
    const si = this.stripInfo[j];
    const xc = si.xc;
    const P = si.panels;
    if (xi <= xc[0]) return arr[P[0]];
    for (let k = 0; k + 1 < xc.length; k++) if (xi <= xc[k + 1]) {
      const t = (xi - xc[k]) / (xc[k + 1] - xc[k]);
      return arr[P[k]] + t * (arr[P[k + 1]] - arr[P[k]]);
    }
    return arr[P[P.length - 1]];
  }

  // Supersonic lookup tables at Mach M
  supTables(M) {
    const key = Math.round(M * 100);
    if (this._supKey === key) return this._sup;
    const wedge = new Float32Array(91);
    const pm = new Float32Array(121);
    const cmax = cpMaxNewtonian(M);
    const dmax = maxDeflection(M).theta;
    for (let i = 0; i <= 90; i++) {
      const d = i * 0.5 * DEG;
      wedge[i] = d < dmax * 0.98 ? obliqueShock(M, Math.max(d, 1e-4)).cp : cmax * Math.sin(d) ** 2;
    }
    const cv = cpVacuum(M);
    for (let i = 0; i <= 120; i++) {
      const d = i * 0.5 * DEG;
      let cp;
      try {
        cp = expansion(M, d).cp;
      } catch (e) {
        cp = cv;
      }
      pm[i] = Math.max(Number.isFinite(cp) ? cp : cv, 0.85 * cv);
    }
    const cone = coneTable(M, 40, 1);
    this._sup = { wedge, pm, cone, cmax };
    this._supKey = key;
    return this._sup;
  }

  supCp(M, delta, thin, T) {
    const dDeg = delta / DEG;
    if (dDeg >= 0) {
      if (thin) {
        const f = Math.min(dDeg / 0.5, 90);
        const i = Math.floor(f);
        const a = T.wedge[Math.min(i, 90)];
        const b = T.wedge[Math.min(i + 1, 90)];
        return a + (b - a) * (f - i);
      }
      const c = T.cone;
      const f = dDeg / c.step;
      const i = Math.floor(f);
      if (c.detachAt && dDeg >= c.detachAt) return T.cmax * Math.sin(delta) ** 2;
      if (i + 1 >= c.cp.length) return T.cmax * Math.sin(delta) ** 2;
      return c.cp[i] + (c.cp[i + 1] - c.cp[i]) * (f - i);
    }
    const f = Math.min(-dDeg / 0.5, 120);
    const i = Math.floor(f);
    const a = T.pm[Math.min(i, 120)];
    const b = T.pm[Math.min(i + 1, 120)];
    return a + (b - a) * (f - i);
  }

  // Upper/lower lattice Cp: attached upper, separated upper (strip-mean loading)
  upperLower(dist, up, upS, lo) {
    const lat = this.model.lat;
    for (let i = 0; i < lat.n; i++) {
      up[i] = dist.cpT[i] - 0.5 * dist.dCp[i];
      lo[i] = dist.cpT[i] + 0.5 * dist.dCp[i];
    }
    for (const st of lat.strips) {
      let a = 0;
      let f = 0;
      for (const i of st.panels) {
        a += lat.panels[i].area;
        f += lat.panels[i].area * dist.dCp[i];
      }
      const mean = f / Math.max(a, 1e-9);
      for (const i of st.panels) upS[i] = dist.cpT[i] - 0.5 * mean;
    }
  }

  // Separation state per strip: LERX strips are vortex flow by definition (1);
  // outer-wing strips from the model's separation fraction.
  stripSeparation(res) {
    const lat = this.model.lat;
    const sep = new Float32Array(lat.strips.length);
    for (const s of res.strips || []) {
      if (s.kind === 'lerx') sep[s.strip] = 1;
      else if (s.kind === 'outer-attached' || s.kind === 'outer-vortex') sep[s.strip] = s.sep || 0;
    }
    return sep;
  }

  /**
   * st: flight state; res: coefficients(st, true); dist: model.distributions(st, res)
   * returns Map id -> { cp, speed, bl (mm), risk } per display vertex
   */
  compute(st, res, dist, opts = {}) {
    const M = st.mach;
    const wSup = smoothstep(0.95, 1.2, M);
    const Vhat = res.Vhat;
    const lat = this.model.lat;
    const S = this.model.refs.S;
    const n = lat.n;
    const up = new Float64Array(n);
    const upS = new Float64Array(n);
    const lo = new Float64Array(n);
    if (dist) this.upperLower(dist, up, upS, lo);
    const vs = vortexSystem(this.model, st, res);
    const bands = [];

    const xTE = this.L.xTE(this.L.p.wingKinkY);
    for (const v of vs.lerx) {
      if (!v.active) continue;
      const h = Math.abs(v.pts[Math.min(10, v.pts.length - 1)][2] - this.L.p.wingZ);
      const w = 0.35 + 0.45 * h;
      const Lv = Math.max(1.5, Math.min(v.xBreakdown, xTE) - this.L.p.lerxApexX);
      bands.push(band(v.side, v.pts, w, (v.cnv * S) / Math.sqrt(Math.PI) / Lv, v.xBreakdown));
    }
    for (const v of vs.outer) {
      let len = 0;
      for (let i = 0; i + 1 < 13; i++) len += Math.hypot(v.pts[i + 1][0] - v.pts[i][0], v.pts[i + 1][1] - v.pts[i][1]);
      bands.push(band(v.side, v.pts.slice(0, 13), 0.45, (v.cnv * S) / Math.sqrt(Math.PI) / Math.max(len, 1), Infinity));
    }
    const T = wSup > 0 ? this.supTables(Math.max(M, 1.05)) : null;
    const fs = res.fs;
    const rePerM = fs ? fs.rePerM : 1e7;
    const ps = res.postStall || 0;
    const aRad = st.alpha * DEG;
    // separation state per strip (from the model's suction bookkeeping)
    const stripSep = this.stripSeparation(res);
    const out = new Map();
    const dist2D = (x, y, pts) => {
      let best = Infinity;
      for (let i = 0; i + 1 < pts.length; i++) {
        const ax = pts[i][0], ay = pts[i][1];
        const bx = pts[i + 1][0], by = pts[i + 1][1];
        const dx = bx - ax, dy = by - ay;
        const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
        if (d < best) best = d;
      }
      return best;
    };
    for (const c of this.components) {
      const e = this.maps.get(c.id);
      const m = c.mesh;
      const nv = e.nv;
      const cp = new Float32Array(nv);
      const speed = new Float32Array(nv);
      const bl = new Float32Array(nv);
      const risk = new Float32Array(nv);
      const thin = e.kind === 'lift';
      for (let v = 0; v < nv; v++) {
        const x = m.positions[3 * v], y = m.positions[3 * v + 1], z = m.positions[3 * v + 2];
        let csub = 0;
        let rk = 0;
        if (e.kind === 'lift' && dist) {
          const j = e.strip[v];
          const j2 = e.strip2[v];
          const w2 = e.w2[v];
          const xi = e.xi[v];
          if (e.upper[v]) {
            // attached loading (with LE suction peak) blended into the separated /
            // vortex-flow loading (chordwise-uniform) by the strip separation state
            const s1 = stripSep[j];
            const s2 = stripSep[j2];
            const a1 = (1 - s1) * this.chordVal(j, xi, up) + s1 * this.chordVal(j, xi, upS);
            const a2 = (1 - s2) * this.chordVal(j2, xi, up) + s2 * this.chordVal(j2, xi, upS);
            csub = (1 - w2) * a1 + w2 * a2;
          } else csub = (1 - w2) * this.chordVal(j, xi, lo) + w2 * this.chordVal(j2, xi, lo);
          if (e.upper[v] && LIFTING[c.base] === 'wing') {
            for (const b of bands) {
              if (b.side !== c.side) continue;
              const d = dist2D(x, y, b.pts);
              if (d > 3 * b.w) continue;
              const decay = x > b.xbd ? Math.exp(-(x - b.xbd) / 1.5) * 0.7 + 0.3 * Math.exp(-(x - b.xbd) / 6) : 1;
              csub -= b.A * Math.exp(-((d / b.w) ** 2)) * decay;
            }
            const sj = this.stripInfo[j].lerx ? 0 : stripSep[j];
            const sj2 = this.stripInfo[j2].lerx ? 0 : stripSep[j2];
            const sep = (1 - e.w2[v]) * sj + e.w2[v] * sj2;
            rk = Math.max(rk, sep * smoothstep(1 - sep - 0.05, 1 - sep + 0.15, xi));
            for (const b of bands) if (b.side === c.side && Number.isFinite(b.xbd) && x > b.xbd && dist2D(x, y, b.pts) < 2.5 * b.w) rk = Math.max(rk, 0.8);
          }
          if (ps > 0) {
            const plateau = e.upper[v] ? -0.25 - 0.55 * Math.abs(Math.sin(aRad)) : 0.95 * Math.sin(aRad) ** 2 + 0.1;
            csub = (1 - ps) * csub + ps * plateau;
            if (e.upper[v]) rk = Math.max(rk, ps);
          }
        } else if (e.kind === 'body' && dist && dist.bodyCp) {
          csub = dist.bodyCp[e.panel[v]];
          // crude leeward cross-flow separation risk on the forebody at incidence
          const nz = e.N[3 * v + 2];
          rk = smoothstep(18, 35, Math.abs(st.alpha)) * smoothstep(0.2, 0.8, nz * Math.sign(st.alpha || 1));
        }
        let c2 = csub;
        if (T) {
          const nx = e.N[3 * v], ny = e.N[3 * v + 1], nz = e.N[3 * v + 2];
          const dn = -(nx * Vhat[0] + ny * Vhat[1] + nz * Vhat[2]);
          const delta = Math.asin(clamp(dn, -1, 1));
          const csup = this.supCp(Math.max(M, 1.05), delta, thin, T);
          c2 = (1 - wSup) * csub + wSup * csup;
        }
        c2 = clamp(c2, cpVacuum(Math.max(M, 0.3)) * 0.98, cpMaxNewtonian(Math.max(M, 0.05)));
        cp[v] = c2;
        speed[v] = speedFromCp(c2, M);
        const s = e.run ? e.run[v] : 1;
        const rex = Math.max(rePerM * s, 10);
        const turb = rex > 5e5;
        bl[v] = 1000 * (turb ? (0.37 * s) / Math.pow(rex, 0.2) : (5 * s) / Math.sqrt(rex));
        risk[v] = rk;
      }
      out.set(c.id, { cp, speed, bl, risk });
    }
    return out;
  }

  // Chordwise upper/lower Cp at spanwise station y on the wing (for the plot).
  chordwise(st, res, dist, y, surf = 'wing') {
    const side = y >= 0 ? 'R' : 'L';
    const list = this.groups.get(surf + side) || [];
    const eta = Math.abs(y);
    let j = list[0];
    for (const k of list) if (this.stripInfo[k].y0 <= eta && this.stripInfo[k].y1 >= eta) j = k;
    const si = this.stripInfo[j];
    const lat = this.model.lat;
    const xs = [];
    const cu = [];
    const cl = [];
    const vs = vortexSystem(this.model, st, res);
    const xLE = si.xRange(si.first, eta)[0];
    const xTE = si.xRange(si.last, eta)[1];
    const n = lat.n;
    const up = new Float64Array(n);
    const upS = new Float64Array(n);
    const lo = new Float64Array(n);
    this.upperLower(dist, up, upS, lo);
    const sj = this.stripSeparation(res)[j];
    for (let k = 0; k < si.panels.length; k++) {
      const i = si.panels[k];
      xs.push(si.xc[k]);
      let u = (1 - sj) * up[i] + sj * upS[i];
      const l = lo[i];
      if (surf === 'wing') {
        const x = xLE + si.xc[k] * (xTE - xLE);
        for (const v of vs.lerx) {
          if (v.side !== side || !v.active) continue;
          let yc = v.pts[0][1];
          for (let q = 0; q + 1 < v.pts.length; q++) if (v.pts[q + 1][0] >= x) {
            const t = (x - v.pts[q][0]) / (v.pts[q + 1][0] - v.pts[q][0]);
            yc = v.pts[q][1] + t * (v.pts[q + 1][1] - v.pts[q][1]);
            break;
          }
          const h = Math.abs(v.pts[10][2] - this.L.p.wingZ);
          const Lv = Math.max(1.5, Math.min(v.xBreakdown, this.L.xTE(this.L.p.wingKinkY)) - this.L.p.lerxApexX);
          const b = band(side, v.pts, 0.35 + 0.45 * h, (v.cnv * this.model.refs.S) / Math.sqrt(Math.PI) / Lv, v.xBreakdown);
          if (x > this.L.p.lerxApexX) u -= b.A * Math.exp(-(((Math.abs(y) - Math.abs(yc)) / b.w) ** 2)) * (x > v.xBreakdown ? 0.5 : 1);
        }
      }
      cu.push(u);
      cl.push(l);
    }
    return { xi: xs, upper: cu, lower: cl, chord: xTE - xLE, xLE, strip: j, y0: si.y0, y1: si.y1, subsonicOnly: st.mach > 0.95 };
  }
}
