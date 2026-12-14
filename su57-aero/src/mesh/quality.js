// Surface-mesh inspection: topology (watertightness, manifoldness, orientation,
// shells, genus) and element quality (aspect ratio, angles, equiangle skewness,
// edge lengths, dihedral jumps). Definitions follow common CFD pre-processor usage.

export function triangleMetrics(P, a, b, c) {
  const ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2];
  const bx = P[3 * b], by = P[3 * b + 1], bz = P[3 * b + 2];
  const cx = P[3 * c], cy = P[3 * c + 1], cz = P[3 * c + 2];
  const la = Math.hypot(bx - cx, by - cy, bz - cz);
  const lb = Math.hypot(ax - cx, ay - cy, az - cz);
  const lc = Math.hypot(ax - bx, ay - by, az - bz);
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const area = 0.5 * Math.hypot(nx, ny, nz);
  const lmax = Math.max(la, lb, lc);
  const lmin = Math.min(la, lb, lc);
  // Angles via law of cosines.
  const ang = (o, p, q) => {
    const c2 = (p * p + q * q - o * o) / (2 * p * q || 1);
    return (Math.acos(Math.max(-1, Math.min(1, c2))) * 180) / Math.PI;
  };
  const A = ang(la, lb, lc);
  const B = ang(lb, la, lc);
  const C = 180 - A - B;
  const amin = Math.min(A, B, C);
  const amax = Math.max(A, B, C);
  const skew = Math.max((amax - 60) / 120, (60 - amin) / 60);
  const aspect = area > 0 ? (Math.sqrt(3) / 4) * (lmax * lmax) / area : Infinity;
  return { area, lmin, lmax, amin, amax, skew, aspect, n: [nx, ny, nz] };
}

export function meshReport(mesh, opts = {}) {
  const P = mesh.positions;
  const I = mesh.indices;
  const nv = P.length / 3;
  const nt = I.length / 3;
  const edges = new Map();
  let degenerate = 0;
  let area = 0;
  let volume = 0;
  const aspect = new Float32Array(nt);
  const skew = new Float32Array(nt);
  const minAng = new Float32Array(nt);
  let lmin = Infinity;
  let lmax = 0;
  let lsum = 0;
  const normals = new Float64Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    const a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
    const m = triangleMetrics(P, a, b, c);
    area += m.area;
    if (m.area < 1e-12) degenerate++;
    aspect[t] = m.aspect;
    skew[t] = m.skew;
    minAng[t] = m.amin;
    lmin = Math.min(lmin, m.lmin);
    lmax = Math.max(lmax, m.lmax);
    lsum += m.lmin + m.lmax;
    const inv = 1 / (2 * m.area || 1);
    normals[3 * t] = m.n[0] * inv;
    normals[3 * t + 1] = m.n[1] * inv;
    normals[3 * t + 2] = m.n[2] * inv;
    volume +=
      (P[3 * a] * (P[3 * b + 1] * P[3 * c + 2] - P[3 * b + 2] * P[3 * c + 1]) -
        P[3 * a + 1] * (P[3 * b] * P[3 * c + 2] - P[3 * b + 2] * P[3 * c]) +
        P[3 * a + 2] * (P[3 * b] * P[3 * c + 1] - P[3 * b + 1] * P[3 * c])) /
      6;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = u < v ? u * nv + v : v * nv + u;
      let e = edges.get(key);
      if (!e) {
        e = { n: 0, fwd: 0, t0: t, t1: -1 };
        edges.set(key, e);
      } else e.t1 = t;
      e.n++;
      if (u < v) e.fwd++;
    }
  }
  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  let inconsistentEdges = 0;
  let featureEdges = 0;
  let maxDihedral = 0;
  for (const e of edges.values()) {
    if (e.n === 1) boundaryEdges++;
    else if (e.n > 2) nonManifoldEdges++;
    else {
      if (e.fwd !== 1) inconsistentEdges++;
      const i = 3 * e.t0;
      const j = 3 * e.t1;
      const d = normals[i] * normals[j] + normals[i + 1] * normals[j + 1] + normals[i + 2] * normals[j + 2];
      const ang = (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
      if (ang > (opts.featureAngle ?? 35)) featureEdges++;
      if (ang > maxDihedral) maxDihedral = ang;
    }
  }
  // Shells via union-find on vertices of triangles.
  const parent = new Int32Array(nv).map((_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const used = new Uint8Array(nv);
  for (let t = 0; t < nt; t++) {
    const a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
    used[a] = used[b] = used[c] = 1;
    const ra = find(a), rb = find(b), rc = find(c);
    parent[rb] = ra;
    parent[find(rc)] = find(ra);
  }
  const roots = new Set();
  let usedCount = 0;
  for (let i = 0; i < nv; i++) if (used[i]) {
    usedCount++;
    roots.add(find(i));
  }
  const shells = roots.size;
  const euler = usedCount - edges.size + nt;
  const closed = boundaryEdges === 0 && nonManifoldEdges === 0;
  const genus = closed ? Math.round((2 * shells - euler) / 2) : null;
  const stat = (arr) => {
    const s = Float32Array.from(arr).filter((x) => Number.isFinite(x)).sort();
    const q = (f) => s[Math.min(s.length - 1, Math.floor(f * s.length))] ?? 0;
    let mean = 0;
    for (const x of s) mean += x;
    return { min: s[0] ?? 0, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: s[s.length - 1] ?? 0, mean: mean / (s.length || 1) };
  };
  const hist = (arr, edgesH) => {
    const h = new Array(edgesH.length).fill(0);
    for (const x of arr) {
      let k = edgesH.length - 1;
      for (let i = 0; i < edgesH.length - 1; i++) if (x < edgesH[i + 1]) { k = i; break; }
      h[k]++;
    }
    return h;
  };
  return {
    vertices: nv,
    triangles: nt,
    edges: edges.size,
    boundaryEdges,
    nonManifoldEdges,
    inconsistentEdges,
    degenerate,
    closed,
    watertight: closed && inconsistentEdges === 0,
    shells,
    euler,
    genus,
    area,
    volume,
    featureEdges,
    maxDihedral,
    edgeLength: { min: lmin, max: lmax, mean: lsum / (2 * nt || 1) },
    aspect: stat(aspect),
    skew: stat(skew),
    minAngle: { ...stat(minAng), under1: minAng.reduce((n, x) => n + (x < 1 ? 1 : 0), 0) },
    skewHist: { edges: [0, 0.25, 0.5, 0.75, 0.9, 1], counts: hist(skew, [0, 0.25, 0.5, 0.75, 0.9, 1]) },
    perTri: opts.perTri ? { aspect, skew, minAng } : undefined,
  };
}
