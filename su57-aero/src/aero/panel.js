// Low-order 3D source panel method (Hess & Smith type) on the closed outer
// mould line: constant-strength source triangles, collocation at centroids,
// Neumann (flow-tangency / transpiration) boundary condition.
//
// Exact closed-form near-field influence (in-plane log terms + solid angle),
// point-source far field. Used for the thickness/volume part of the surface
// pressure and for the off-body velocity field (streamlines, slices).

import { gmres } from './linalg.js';

const INV4PI = 1 / (4 * Math.PI);

export function preparePanels(mesh, opts = {}) {
  const { positions: P, indices: I } = mesh;
  const n = I.length / 3;
  const pan = {
    n,
    c: new Float64Array(3 * n),
    nrm: new Float64Array(3 * n),
    area: new Float64Array(n),
    size: new Float64Array(n),
    vtx: new Float64Array(9 * n),
    comp: mesh.comp ? Int32Array.from(mesh.comp) : new Int32Array(n),
    tag: mesh.tag ? Int32Array.from(mesh.tag) : new Int32Array(n),
    bc: mesh.bc ? Int8Array.from(mesh.bc) : new Int8Array(n), // 0 wall, 1 intake face, 2 nozzle exit
  };
  for (let t = 0; t < n; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    for (let k = 0; k < 3; k++) {
      pan.vtx[9 * t + k] = P[a + k];
      pan.vtx[9 * t + 3 + k] = P[b + k];
      pan.vtx[9 * t + 6 + k] = P[c + k];
      pan.c[3 * t + k] = (P[a + k] + P[b + k] + P[c + k]) / 3;
    }
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1e-30;
    pan.nrm[3 * t] = nx / l;
    pan.nrm[3 * t + 1] = ny / l;
    pan.nrm[3 * t + 2] = nz / l;
    pan.area[t] = 0.5 * l;
    const e1 = Math.hypot(ux, uy, uz);
    const e2 = Math.hypot(vx, vy, vz);
    const e3 = Math.hypot(P[c] - P[b], P[c + 1] - P[b + 1], P[c + 2] - P[b + 2]);
    pan.size[t] = Math.max(e1, e2, e3);
  }
  pan.farFactor = opts.farFactor || 4;
  return pan;
}

// Velocity induced at (px,py,pz) by unit-strength source panel t, added to out*s.
// selfSide: when evaluating at the panel's own centroid, +1 = limit from outside.
export function panelVel(pan, t, px, py, pz, s, out, forceExact = false) {
  const cx = pan.c[3 * t], cy = pan.c[3 * t + 1], cz = pan.c[3 * t + 2];
  const dx = px - cx, dy = py - cy, dz = pz - cz;
  const r2 = dx * dx + dy * dy + dz * dz;
  const sz = pan.size[t] * pan.farFactor;
  if (!forceExact && r2 > sz * sz) {
    const k = (s * pan.area[t] * INV4PI) / (r2 * Math.sqrt(r2));
    out[0] += k * dx;
    out[1] += k * dy;
    out[2] += k * dz;
    return;
  }
  const V = pan.vtx;
  const o = 9 * t;
  const nx = pan.nrm[3 * t], ny = pan.nrm[3 * t + 1], nz = pan.nrm[3 * t + 2];
  // vertex vectors relative to P
  const R = [
    [V[o] - px, V[o + 1] - py, V[o + 2] - pz],
    [V[o + 3] - px, V[o + 4] - py, V[o + 5] - pz],
    [V[o + 6] - px, V[o + 7] - py, V[o + 8] - pz],
  ];
  const rl = R.map((v) => Math.hypot(v[0], v[1], v[2]));
  let ix = 0, iy = 0, iz = 0;
  for (let k = 0; k < 3; k++) {
    const a = R[k];
    const b = R[(k + 1) % 3];
    const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
    const d = Math.hypot(ex, ey, ez);
    if (d < 1e-14) continue;
    // outward in-plane edge normal m = t x n  (edge tangent t, CCW about n)
    let mx = (ey * nz - ez * ny) / d, my = (ez * nx - ex * nz) / d, mz = (ex * ny - ey * nx) / d;
    const sum = rl[k] + rl[(k + 1) % 3];
    const den = Math.max(sum - d, 1e-12 * (sum + 1e-30));
    const L = Math.log((sum + d) / den);
    ix += mx * L;
    iy += my * L;
    iz += mz * L;
  }
  // signed solid angle (Van Oosterom & Strackee); positive on the +n side
  const [a, b, c] = R;
  const [ra, rb, rc] = rl;
  const trip = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  const den = ra * rb * rc + (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * rc + (a[0] * c[0] + a[1] * c[1] + a[2] * c[2]) * rb + (b[0] * c[0] + b[1] * c[1] + b[2] * c[2]) * ra;
  let om = -2 * Math.atan2(trip, den);
  const k = s * INV4PI;
  out[0] += k * (ix + nx * om);
  out[1] += k * (iy + ny * om);
  out[2] += k * (iz + nz * om);
}

// Velocity at a panel's own centroid (outer limit).
function selfVel(pan, t, s, out) {
  const cx = pan.c[3 * t], cy = pan.c[3 * t + 1], cz = pan.c[3 * t + 2];
  const nx = pan.nrm[3 * t], ny = pan.nrm[3 * t + 1], nz = pan.nrm[3 * t + 2];
  const eps = 1e-7 * pan.size[t];
  panelVel(pan, t, cx + eps * nx, cy + eps * ny, cz + eps * nz, s, out, true);
}

// Normal-velocity influence matrix (Float32, row-major).
export function assemble(pan, onProgress) {
  const n = pan.n;
  const A = new Float32Array(n * n);
  const v = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const px = pan.c[3 * i], py = pan.c[3 * i + 1], pz = pan.c[3 * i + 2];
    const nx = pan.nrm[3 * i], ny = pan.nrm[3 * i + 1], nz = pan.nrm[3 * i + 2];
    const row = i * n;
    for (let j = 0; j < n; j++) {
      v[0] = v[1] = v[2] = 0;
      if (j === i) selfVel(pan, j, 1, v);
      else panelVel(pan, j, px, py, pz, 1, v);
      A[row + j] = v[0] * nx + v[1] * ny + v[2] * nz;
    }
    if (onProgress && i % 256 === 0) onProgress(i / n);
  }
  return A;
}

// Solve the basis problems. bases: { name: Float64Array rhs }.
export function solveBases(pan, A, bases, opts = {}) {
  const out = {};
  for (const [k, b] of Object.entries(bases)) {
    const r = gmres(A, pan.n, b, { tol: opts.tol || 1e-6, restart: 60, maxIter: 600 });
    out[k] = { sigma: Float32Array.from(r.x), iterations: r.iterations, residual: r.residual };
  }
  return out;
}

// Standard right-hand sides: freestream components and transpiration patches
// (unit inflow through intake faces, unit outflow through nozzle exits).
export function standardBases(pan) {
  const n = pan.n;
  const b = {};
  for (const [name, e] of [['ux', [1, 0, 0]], ['uy', [0, 1, 0]], ['uz', [0, 0, 1]]]) {
    const r = new Float64Array(n);
    for (let i = 0; i < n; i++) r[i] = -(e[0] * pan.nrm[3 * i] + e[1] * pan.nrm[3 * i + 1] + e[2] * pan.nrm[3 * i + 2]);
    b[name] = r;
  }
  for (const [name, code, sgn] of [['intake', 1, -1], ['jet', 2, 1]]) {
    const r = new Float64Array(n);
    let any = false;
    for (let i = 0; i < n; i++) if (pan.bc[i] === code) {
      r[i] = sgn;
      any = true;
    }
    if (any) b[name] = r;
  }
  return b;
}

// Perturbation velocity at panel centroids for each basis (Float32 xyz triplets).
export function surfaceVelocities(pan, sols, onProgress) {
  const n = pan.n;
  const keys = Object.keys(sols);
  const out = {};
  for (const k of keys) out[k] = new Float32Array(3 * n);
  const v = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const px = pan.c[3 * i], py = pan.c[3 * i + 1], pz = pan.c[3 * i + 2];
    for (let j = 0; j < n; j++) {
      v[0] = v[1] = v[2] = 0;
      if (j === i) selfVel(pan, j, 1, v);
      else panelVel(pan, j, px, py, pz, 1, v);
      for (const k of keys) {
        const s = sols[k].sigma[j];
        out[k][3 * i] += s * v[0];
        out[k][3 * i + 1] += s * v[1];
        out[k][3 * i + 2] += s * v[2];
      }
    }
    if (onProgress && i % 256 === 0) onProgress(i / n);
  }
  return out;
}

// ------------------------------------------------------------------------------------
// Fast field evaluation: panels grouped into spatial clusters; far clusters use
// a single monopole (sum of sigma*A at the area-weighted centroid).
// ------------------------------------------------------------------------------------
export function buildClusters(pan, target = 24) {
  const n = pan.n;
  // recursive bisection on the longest axis
  const idx = Array.from({ length: n }, (_, i) => i);
  const leaves = [];
  const split = (list) => {
    if (list.length <= target) {
      leaves.push(list);
      return;
    }
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const i of list) for (let k = 0; k < 3; k++) {
      mn[k] = Math.min(mn[k], pan.c[3 * i + k]);
      mx[k] = Math.max(mx[k], pan.c[3 * i + k]);
    }
    let ax = 0;
    for (let k = 1; k < 3; k++) if (mx[k] - mn[k] > mx[ax] - mn[ax]) ax = k;
    list.sort((a, b) => pan.c[3 * a + ax] - pan.c[3 * b + ax]);
    const h = list.length >> 1;
    split(list.slice(0, h));
    split(list.slice(h));
  };
  split(idx);
  const cl = leaves.map((members) => {
    let A = 0, x = 0, y = 0, z = 0;
    for (const i of members) {
      const a = pan.area[i];
      A += a;
      x += a * pan.c[3 * i];
      y += a * pan.c[3 * i + 1];
      z += a * pan.c[3 * i + 2];
    }
    x /= A;
    y /= A;
    z /= A;
    let r = 0;
    for (const i of members) r = Math.max(r, Math.hypot(pan.c[3 * i] - x, pan.c[3 * i + 1] - y, pan.c[3 * i + 2] - z) + pan.size[i]);
    return { members: Int32Array.from(members), c: [x, y, z], r };
  });
  return cl;
}

// sigma: combined source strengths (Float32/64 length n). Returns a function
// vel(px,py,pz,out) adding the perturbation velocity.
export function makeFieldEvaluator(pan, clusters, sigma, theta = 2.5) {
  const m = clusters.length;
  const Q = new Float64Array(m);
  const C = new Float64Array(3 * m);
  const Rr = new Float64Array(m);
  clusters.forEach((cl, k) => {
    let q = 0;
    for (const i of cl.members) q += sigma[i] * pan.area[i];
    Q[k] = q;
    C[3 * k] = cl.c[0];
    C[3 * k + 1] = cl.c[1];
    C[3 * k + 2] = cl.c[2];
    Rr[k] = cl.r * theta;
  });
  return (px, py, pz, out) => {
    for (let k = 0; k < m; k++) {
      const dx = px - C[3 * k], dy = py - C[3 * k + 1], dz = pz - C[3 * k + 2];
      const r2 = dx * dx + dy * dy + dz * dz;
      if (r2 > Rr[k] * Rr[k]) {
        const f = (Q[k] * INV4PI) / (r2 * Math.sqrt(r2));
        out[0] += f * dx;
        out[1] += f * dy;
        out[2] += f * dz;
      } else {
        const mem = clusters[k].members;
        for (let j = 0; j < mem.length; j++) {
          const t = mem[j];
          const s = sigma[t];
          if (s !== 0) panelVel(pan, t, px, py, pz, s, out);
        }
      }
    }
  };
}
