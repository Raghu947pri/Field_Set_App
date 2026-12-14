// Sliver clean-up for closed triangle meshes from boolean operations.
//
// Flips an interior edge when its two triangles are coplanar to within a small
// dihedral tolerance, form a convex quad, belong to the same boundary patch, and the
// flip raises the smaller of their minimum angles. Vertices never move and the mesh
// stays closed, manifold and consistently oriented, so the surface is unchanged up
// to the dihedral tolerance.

const DEG = Math.PI / 180;

function minAngle(P, a, b, c) {
  const ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2];
  const bx = P[3 * b], by = P[3 * b + 1], bz = P[3 * b + 2];
  const cx = P[3 * c], cy = P[3 * c + 1], cz = P[3 * c + 2];
  const l2ab = (bx - ax) ** 2 + (by - ay) ** 2 + (bz - az) ** 2;
  const l2bc = (cx - bx) ** 2 + (cy - by) ** 2 + (cz - bz) ** 2;
  const l2ca = (ax - cx) ** 2 + (ay - cy) ** 2 + (az - cz) ** 2;
  const ang = (o, p, q) => {
    // angle opposite to the edge with squared length o (law of cosines)
    const d = 2 * Math.sqrt(p * q);
    if (d <= 0) return 0;
    return Math.acos(Math.max(-1, Math.min(1, (p + q - o) / d)));
  };
  return Math.min(ang(l2bc, l2ab, l2ca), ang(l2ca, l2ab, l2bc), ang(l2ab, l2bc, l2ca));
}

function normal(P, a, b, c, out) {
  const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
  const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
  out[0] = uy * vz - uz * vy;
  out[1] = uz * vx - ux * vz;
  out[2] = ux * vy - uy * vx;
  return Math.hypot(out[0], out[1], out[2]);
}

// mesh: { positions, indices, patch? }. Returns { indices, flips, passes }.
export function flipSlivers(mesh, opts = {}) {
  const maxDihedral = (opts.maxDihedralDeg ?? 0.5) * DEG;
  const trigger = (opts.triggerDeg ?? 20) * DEG;
  const maxPasses = opts.maxPasses ?? 10;
  const P = mesh.positions;
  const I = Uint32Array.from(mesh.indices);
  const patch = mesh.patch || null;
  const nv = P.length / 3;
  const nt = I.length / 3;
  const key = (a, b) => a * nv + b;
  const owner = new Map(); // directed edge a->b -> triangle
  for (let t = 0; t < nt; t++) {
    for (let k = 0; k < 3; k++) owner.set(key(I[3 * t + k], I[3 * t + ((k + 1) % 3)]), t);
  }
  const cosMax = Math.cos(maxDihedral);
  const n0 = [0, 0, 0], n1 = [0, 0, 0], m0 = [0, 0, 0], m1 = [0, 0, 0];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  let flips = 0;
  let passes = 0;
  for (; passes < maxPasses; passes++) {
    let changed = 0;
    for (let t = 0; t < nt; t++) {
      if (minAngle(P, I[3 * t], I[3 * t + 1], I[3 * t + 2]) >= trigger) continue;
      for (let k = 0; k < 3; k++) {
        // t = (a, b, c) with edge a->b; neighbour u = (b, a, d)
        const a = I[3 * t + k], b = I[3 * t + ((k + 1) % 3)], c = I[3 * t + ((k + 2) % 3)];
        const u = owner.get(key(b, a));
        if (u === undefined || u === t) continue;
        if (patch && patch[u] !== patch[t]) continue;
        let d = -1;
        for (let j = 0; j < 3; j++) {
          const x = I[3 * u + j];
          if (x !== a && x !== b) d = x;
        }
        if (d < 0 || d === c || owner.has(key(c, d)) || owner.has(key(d, c))) continue;
        const A0 = normal(P, a, b, c, n0);
        const A1 = normal(P, b, a, d, n1);
        if (A0 <= 0 || A1 <= 0) continue;
        if (dot(n0, n1) / (A0 * A1) < cosMax) continue;
        // new triangles (c, a, d) and (d, b, c) must keep the orientation (convex quad)
        const B0 = normal(P, c, a, d, m0);
        const B1 = normal(P, d, b, c, m1);
        if (B0 <= 0 || B1 <= 0) continue;
        if (dot(m0, n0) <= 0 || dot(m1, n0) <= 0 || dot(m0, n1) <= 0 || dot(m1, n1) <= 0) continue;
        const before = Math.min(minAngle(P, a, b, c), minAngle(P, b, a, d));
        const after = Math.min(minAngle(P, c, a, d), minAngle(P, d, b, c));
        if (after <= before + 1e-6) continue;
        owner.delete(key(a, b));
        owner.delete(key(b, a));
        I[3 * t] = c;
        I[3 * t + 1] = a;
        I[3 * t + 2] = d;
        I[3 * u] = d;
        I[3 * u + 1] = b;
        I[3 * u + 2] = c;
        owner.set(key(c, a), t);
        owner.set(key(a, d), t);
        owner.set(key(d, c), t);
        owner.set(key(d, b), u);
        owner.set(key(b, c), u);
        owner.set(key(c, d), u);
        flips++;
        changed++;
        break; // triangle t changed; revisit it on the next pass
      }
    }
    if (!changed) break;
  }
  return { indices: I, flips, passes };
}

// Collapse edges shorter than minLength (metres) into one endpoint. An edge is skipped
// when the collapse would break the manifold (link condition), flip or flatten a
// neighbouring triangle, or move a feature corner. Removes the needle triangles that
// boolean intersections leave next to existing vertices.
export function collapseShortEdges(mesh, opts = {}) {
  const minLength = opts.minLength ?? 1e-3;
  const featureDeg = (opts.featureDeg ?? 25) * DEG;
  const P = mesh.positions;
  const I = Int32Array.from(mesh.indices);
  const patch = mesh.patch || null;
  const nv = P.length / 3;
  const nt = I.length / 3;
  const dead = new Uint8Array(nt);
  const vt = Array.from({ length: nv }, () => []);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) vt[I[3 * t + k]].push(t);
  const len = (a, b) => Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
  const n0 = [0, 0, 0], n1 = [0, 0, 0];

  // feature degree of each vertex: sharp or patch-boundary edges incident to it
  const tn = new Float64Array(3 * nt);
  for (let t = 0; t < nt; t++) {
    const A = normal(P, I[3 * t], I[3 * t + 1], I[3 * t + 2], n0) || 1;
    tn[3 * t] = n0[0] / A;
    tn[3 * t + 1] = n0[1] / A;
    tn[3 * t + 2] = n0[2] / A;
  }
  const owner = new Map();
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) owner.set(I[3 * t + k] * nv + I[3 * t + ((k + 1) % 3)], t);
  const feat = new Uint8Array(nv);
  const cosF = Math.cos(featureDeg);
  for (const [k, t] of owner) {
    const a = Math.floor(k / nv), b = k - a * nv;
    if (a > b) continue;
    const u = owner.get(b * nv + a);
    if (u === undefined) continue;
    const c = tn[3 * t] * tn[3 * u] + tn[3 * t + 1] * tn[3 * u + 1] + tn[3 * t + 2] * tn[3 * u + 2];
    if (c < cosF || (patch && patch[t] !== patch[u])) {
      feat[a] = Math.min(255, feat[a] + 1);
      feat[b] = Math.min(255, feat[b] + 1);
    }
  }

  const alive = (t) => !dead[t];
  const ring = (v) => {
    const s = new Set();
    for (const t of vt[v]) if (alive(t)) for (let k = 0; k < 3; k++) s.add(I[3 * t + k]);
    s.delete(v);
    return s;
  };
  const edges = [];
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const a = I[3 * t + k], b = I[3 * t + ((k + 1) % 3)];
    if (a < b) {
      const l = len(a, b);
      if (l < minLength) edges.push([l, a, b]);
    }
  }
  edges.sort((x, y) => x[0] - y[0]);
  let collapsed = 0;
  const gone = new Uint8Array(nv);
  for (const [, a0, b0] of edges) {
    let a = a0, b = b0;
    if (gone[a] || gone[b]) continue;
    // keep the vertex that carries more feature edges
    if (feat[b] > feat[a]) [a, b] = [b, a];
    if (feat[b] > 2 && feat[a] > 2) continue; // two corners: leave it
    if (len(a, b) >= minLength) continue;
    const shared = vt[a].filter((t) => alive(t) && vt[b].includes(t));
    if (shared.length !== 2) continue;
    const opp = new Set();
    for (const t of shared) for (let k = 0; k < 3; k++) {
      const x = I[3 * t + k];
      if (x !== a && x !== b) opp.add(x);
    }
    if (opp.size !== 2) continue;
    const ra = ring(a);
    let ok = true;
    for (const x of ring(b)) if (ra.has(x) && !opp.has(x)) ok = false;
    if (!ok) continue;
    // the triangles around b must keep their orientation and some area
    for (const t of vt[b]) {
      if (!alive(t) || shared.includes(t)) continue;
      const v = [I[3 * t], I[3 * t + 1], I[3 * t + 2]];
      const A0 = normal(P, v[0], v[1], v[2], n0);
      const w = v.map((x) => (x === b ? a : x));
      const A1 = normal(P, w[0], w[1], w[2], n1);
      if (A1 <= 1e-14 || A0 <= 0 || (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]) / (A0 * A1) < 0.5) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (const t of shared) dead[t] = 1;
    for (const t of vt[b]) {
      if (!alive(t)) continue;
      for (let k = 0; k < 3; k++) if (I[3 * t + k] === b) I[3 * t + k] = a;
      vt[a].push(t);
    }
    vt[b] = [];
    gone[b] = 1;
    feat[a] = Math.max(feat[a], feat[b]);
    collapsed++;
  }

  // compact triangles and vertices
  const map = new Int32Array(nv).fill(-1);
  const keep = [];
  for (let t = 0; t < nt; t++) if (!dead[t]) keep.push(t);
  const idx = new Uint32Array(keep.length * 3);
  const pat = patch ? new Int32Array(keep.length) : null;
  let m = 0;
  keep.forEach((t, j) => {
    for (let k = 0; k < 3; k++) {
      const v = I[3 * t + k];
      if (map[v] < 0) map[v] = m++;
      idx[3 * j + k] = map[v];
    }
    if (pat) pat[j] = patch[t];
  });
  const pos = new Float32Array(3 * m);
  for (let v = 0; v < nv; v++) if (map[v] >= 0) {
    pos[3 * map[v]] = P[3 * v];
    pos[3 * map[v] + 1] = P[3 * v + 1];
    pos[3 * map[v] + 2] = P[3 * v + 2];
  }
  return { positions: pos, indices: idx, patch: pat, collapsed };
}

// Collapse short edges, then flip slivers on near-flat pairs.
export function cleanMesh(mesh, opts = {}) {
  const c = collapseShortEdges(mesh, opts);
  const f = flipSlivers({ positions: c.positions, indices: c.indices, patch: c.patch }, opts);
  return { positions: c.positions, indices: f.indices, patch: c.patch, collapsed: c.collapsed, flips: f.flips };
}
