// Indexed triangle-mesh builder with lofting and capping utilities.
// Every component is built as a closed, consistently oriented (outward normal)
// 2-manifold so it can be unioned (Manifold), exported as a CFD wall and checked.

export class MeshBuilder {
  constructor() {
    this.pos = [];
    this.tri = [];
    this.tag = [];
    this.patchNames = ['wall'];
    this.cur = 0;
  }

  patch(name) {
    let i = this.patchNames.indexOf(name);
    if (i < 0) {
      i = this.patchNames.length;
      this.patchNames.push(name);
    }
    this.cur = i;
    return this;
  }

  v(p) {
    this.pos.push(p[0], p[1], p[2]);
    return this.pos.length / 3 - 1;
  }

  ring(points) {
    return points.map((p) => this.v(p));
  }

  t(a, b, c) {
    if (a === b || b === c || a === c) return;
    this.tri.push(a, b, c);
    this.tag.push(this.cur);
  }

  d2(a, b) {
    const P = this.pos;
    const dx = P[3 * a] - P[3 * b];
    const dy = P[3 * a + 1] - P[3 * b + 1];
    const dz = P[3 * a + 2] - P[3 * b + 2];
    return dx * dx + dy * dy + dz * dz;
  }

  // Quad a-b-c-d (ordered around its boundary) split along the shorter diagonal.
  q(a, b, c, d) {
    if (a === b || a === d) return this.t(b, c, d);
    if (c === b || c === d) return this.t(a, b, d);
    if (this.d2(a, c) <= this.d2(b, d)) {
      this.t(a, b, c);
      this.t(a, c, d);
    } else {
      this.t(a, b, d);
      this.t(b, c, d);
    }
  }

  // Quads between consecutive closed rings (same length).
  loft(rings) {
    for (let i = 0; i + 1 < rings.length; i++) {
      const A = rings[i];
      const B = rings[i + 1];
      const M = A.length;
      for (let j = 0; j < M; j++) {
        const j1 = (j + 1) % M;
        this.q(A[j], A[j1], B[j1], B[j]);
      }
    }
  }

  // Triangle fan between a single pole vertex and a ring. `atStart` = pole precedes ring.
  pole(p, ring, atStart) {
    const M = ring.length;
    for (let j = 0; j < M; j++) {
      const j1 = (j + 1) % M;
      if (atStart) this.t(p, ring[j1], ring[j]);
      else this.t(p, ring[j], ring[j1]);
    }
  }

  // Fan cap from a new centre vertex (for convex / star-shaped rings).
  fan(ring, center, atStart) {
    this.pole(this.v(center), ring, atStart);
  }

  // Ladder cap pairing ring[k] with ring[M-k] (apex at index 0).
  ladder(ring, atStart) {
    const M = ring.length;
    for (let k = 0; k + 1 <= M - k - 1; k++) {
      const a = ring[k];
      const b = ring[k + 1];
      const c = ring[(M - k - 1) % M];
      const d = ring[(M - k) % M];
      if (atStart) this.q(b, a, d, c);
      else this.q(a, b, c, d);
    }
  }

  build() {
    return finalizeMesh({
      positions: Float64Array.from(this.pos),
      indices: Uint32Array.from(this.tri),
      tags: Uint16Array.from(this.tag),
      patchNames: this.patchNames.slice(),
    });
  }
}

export function signedVolume(m) {
  const P = m.positions;
  const I = m.indices;
  let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t];
    const b = 3 * I[t + 1];
    const c = 3 * I[t + 2];
    v +=
      P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
      P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
      P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

export function flipWinding(m) {
  const I = m.indices;
  for (let t = 0; t < I.length; t += 3) {
    const tmp = I[t + 1];
    I[t + 1] = I[t + 2];
    I[t + 2] = tmp;
  }
  return m;
}

// Ensure outward orientation (positive enclosed volume).
export function finalizeMesh(m) {
  if (signedVolume(m) < 0) flipWinding(m);
  return m;
}

export function mirrorY(m) {
  const P = Float64Array.from(m.positions);
  for (let i = 1; i < P.length; i += 3) P[i] = -P[i];
  const out = { ...m, positions: P, indices: Uint32Array.from(m.indices), tags: Uint16Array.from(m.tags) };
  return flipWinding(out);
}

// Concatenate meshes (keeps them as separate shells; patch names are merged).
export function concatMeshes(list) {
  const names = [];
  let nv = 0;
  let nt = 0;
  for (const m of list) {
    nv += m.positions.length;
    nt += m.indices.length;
    for (const n of m.patchNames) if (!names.includes(n)) names.push(n);
  }
  const positions = new Float64Array(nv);
  const indices = new Uint32Array(nt);
  const tags = new Uint16Array(nt / 3);
  let vo = 0;
  let to = 0;
  for (const m of list) {
    positions.set(m.positions, vo);
    const base = vo / 3;
    for (let i = 0; i < m.indices.length; i++) indices[to + i] = m.indices[i] + base;
    const remap = m.patchNames.map((n) => names.indexOf(n));
    for (let i = 0; i < m.tags.length; i++) tags[to / 3 + i] = remap[m.tags[i]];
    vo += m.positions.length;
    to += m.indices.length;
  }
  return { positions, indices, tags, patchNames: names };
}

export function transformMesh(m, fn) {
  const P = Float64Array.from(m.positions);
  for (let i = 0; i < P.length; i += 3) {
    const q = fn([P[i], P[i + 1], P[i + 2]]);
    P[i] = q[0];
    P[i + 1] = q[1];
    P[i + 2] = q[2];
  }
  return { ...m, positions: P };
}

export function meshBounds(m) {
  const P = m.positions;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (P[i + k] < min[k]) min[k] = P[i + k];
      if (P[i + k] > max[k]) max[k] = P[i + k];
    }
  }
  return { min, max };
}

export function surfaceArea(m) {
  const P = m.positions;
  const I = m.indices;
  let s = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t];
    const b = 3 * I[t + 1];
    const c = 3 * I[t + 2];
    const ux = P[b] - P[a];
    const uy = P[b + 1] - P[a + 1];
    const uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a];
    const vy = P[c + 1] - P[a + 1];
    const vz = P[c + 2] - P[a + 2];
    s += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  return s;
}
