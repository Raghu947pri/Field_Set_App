/**
 * MODULE 1 — RENDERING: procedural mesh helpers (lofts, grids, caps, airfoil skins).
 *
 * Geometry is accumulated patch by patch. Normals are computed per patch (area-weighted
 * vertex normals), so neighbouring patches meet with crisp edges (chines, trailing edges,
 * control-surface cuts) while each patch is smooth.
 */
import * as THREE from 'three';
import type { Vec3 } from '../core/math';
import type { SurfacePlanform } from '../aircraft/geometry';
import { planformPoint } from '../aircraft/geometry';

export interface GridOptions {
  /** Wrap the u (column) direction into a closed ring. */
  closeU?: boolean;
  /** Expected outward normal near a point; the patch winding is chosen to match it. */
  expect?: (p: Vec3) => Vec3;
  /** Force reversed winding (ignored when `expect` is given). */
  flip?: boolean;
  /** Return true to omit the quad between rows i,i+1 and columns j,j+1. */
  skipQuad?: (i: number, j: number) => boolean;
  /** Per-vertex extra attribute values (same order as `MeshAccumulator.extraKeys`). */
  extra?: (i: number, j: number) => number[];
}

/** Accumulates indexed triangle patches into one BufferGeometry. */
export class MeshAccumulator {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly indices: number[] = [];
  readonly extra: number[][];

  constructor(readonly extraKeys: string[] = []) {
    this.extra = extraKeys.map(() => []);
  }

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  /** Add a structured grid rows[i][j] (i = station direction, j = around/along the section). */
  addGrid(rows: Vec3[][], opts: GridOptions = {}): void {
    const nI = rows.length;
    if (nI < 2) return;
    const nJ = rows[0].length;
    const base = this.vertexCount;
    const vn = new Float64Array(nI * nJ * 3);
    const tris: number[] = [];
    const jMax = opts.closeU ? nJ : nJ - 1;
    for (let i = 0; i < nI - 1; i++) {
      for (let j = 0; j < jMax; j++) {
        if (opts.skipQuad && opts.skipQuad(i, j)) continue;
        const j1 = (j + 1) % nJ;
        const a = i * nJ + j, b = (i + 1) * nJ + j, c = (i + 1) * nJ + j1, d = i * nJ + j1;
        tris.push(a, b, c, a, c, d);
      }
    }
    let flip = !!opts.flip;
    if (opts.expect) flip = this.decideFlip(rows, tris, nJ, opts.expect);
    if (flip) for (let k = 0; k < tris.length; k += 3) { const t = tris[k + 1]; tris[k + 1] = tris[k + 2]; tris[k + 2] = t; }
    // Area-weighted vertex normals within the patch.
    const P = (k: number) => rows[Math.floor(k / nJ)][k % nJ];
    for (let k = 0; k < tris.length; k += 3) {
      const pa = P(tris[k]), pb = P(tris[k + 1]), pc = P(tris[k + 2]);
      const ux = pb.x - pa.x, uy = pb.y - pa.y, uz = pb.z - pa.z;
      const vx = pc.x - pa.x, vy = pc.y - pa.y, vz = pc.z - pa.z;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const v of [tris[k], tris[k + 1], tris[k + 2]]) {
        vn[v * 3] += nx; vn[v * 3 + 1] += ny; vn[v * 3 + 2] += nz;
      }
    }
    for (let i = 0; i < nI; i++) {
      for (let j = 0; j < nJ; j++) {
        const k = i * nJ + j;
        const p = rows[i][j];
        this.positions.push(p.x, p.y, p.z);
        let nx = vn[k * 3], ny = vn[k * 3 + 1], nz = vn[k * 3 + 2];
        const l = Math.hypot(nx, ny, nz);
        if (l > 1e-12) { nx /= l; ny /= l; nz /= l; } else if (opts.expect) {
          const e = opts.expect(p); const le = Math.hypot(e.x, e.y, e.z) || 1;
          nx = e.x / le; ny = e.y / le; nz = e.z / le;
        } else { nx = 0; ny = 0; nz = -1; }
        this.normals.push(nx, ny, nz);
        const ex = opts.extra ? opts.extra(i, j) : undefined;
        for (let e = 0; e < this.extra.length; e++) this.extra[e].push(ex ? ex[e] ?? 0 : 0);
      }
    }
    for (const t of tris) this.indices.push(base + t);
  }

  /** Flat polygon cap (triangle fan around the centroid); `normal` gives the facing side. */
  addCap(points: Vec3[], normal: Vec3, extra?: number[]): void {
    if (points.length < 3) return;
    const c = points.reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y, z: s.z + p.z }), { x: 0, y: 0, z: 0 });
    c.x /= points.length; c.y /= points.length; c.z /= points.length;
    const nl = Math.hypot(normal.x, normal.y, normal.z) || 1;
    const n = { x: normal.x / nl, y: normal.y / nl, z: normal.z / nl };
    const base = this.vertexCount;
    const push = (p: Vec3) => {
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(n.x, n.y, n.z);
      for (let e = 0; e < this.extra.length; e++) this.extra[e].push(extra ? extra[e] ?? 0 : 0);
    };
    push(c);
    points.forEach(push);
    const m = points.length;
    for (let k = 0; k < m; k++) {
      const a = base, b = base + 1 + k, d = base + 1 + ((k + 1) % m);
      // Orient each triangle to face `normal`.
      const pb = points[k], pd = points[(k + 1) % m];
      const ux = pb.x - c.x, uy = pb.y - c.y, uz = pb.z - c.z;
      const vx = pd.x - c.x, vy = pd.y - c.y, vz = pd.z - c.z;
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      if (fx * n.x + fy * n.y + fz * n.z >= 0) this.indices.push(a, b, d);
      else this.indices.push(a, d, b);
    }
  }

  /** Strip between two polylines of equal length (e.g. a lip or a cut face), flat-ish shading. */
  addStrip(a: Vec3[], b: Vec3[], opts: GridOptions = {}): void {
    this.addGrid([a, b], opts);
  }

  toGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    this.extraKeys.forEach((key, e) => {
      if (key === 'upper') g.setAttribute(key, new THREE.Uint8BufferAttribute(this.extra[e].map((v) => (v ? 1 : 0)), 1));
      else g.setAttribute(key, new THREE.Float32BufferAttribute(this.extra[e], 1));
    });
    g.setIndex(this.indices);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }

  private decideFlip(rows: Vec3[][], tris: number[], nJ: number, expect: (p: Vec3) => Vec3): boolean {
    // Majority vote over a sample of non-degenerate triangles.
    let score = 0;
    const P = (k: number) => rows[Math.floor(k / nJ)][k % nJ];
    const stride = Math.max(3, Math.floor(tris.length / 3 / 40) * 3);
    for (let k = 0; k < tris.length; k += stride) {
      const pa = P(tris[k]), pb = P(tris[k + 1]), pc = P(tris[k + 2]);
      const ux = pb.x - pa.x, uy = pb.y - pa.y, uz = pb.z - pa.z;
      const vx = pc.x - pa.x, vy = pc.y - pa.y, vz = pc.z - pa.z;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-10) continue;
      const cx = (pa.x + pb.x + pc.x) / 3, cy = (pa.y + pb.y + pc.y) / 3, cz = (pa.z + pb.z + pc.z) / 3;
      const e = expect({ x: cx, y: cy, z: cz });
      score += Math.sign(nx * e.x + ny * e.y + nz * e.z);
    }
    return score < 0;
  }
}

// ───────────────────────────── Airfoil skins ─────────────────────────────

/** NACA 4-digit symmetric half-thickness / chord at x/c, closed trailing edge. */
export function nacaHalfThickness(xi: number, tc: number): number {
  const x = Math.min(1, Math.max(0, xi));
  return 5 * tc * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1036 * x * x * x * x);
}

/** Cosine-clustered samples between a and b (denser at both ends when `both`, else at a). */
export function clustered(a: number, b: number, n: number, both = true): number[] {
  const out: number[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const s = both ? 0.5 - 0.5 * Math.cos(Math.PI * t) : 1 - Math.cos((Math.PI / 2) * t);
    out.push(a + (b - a) * s);
  }
  return out;
}

export function linspace(a: number, b: number, n: number): number[] {
  const out: number[] = [];
  for (let k = 0; k <= n; k++) out.push(a + ((b - a) * k) / n);
  return out;
}

/** Unit normal of a planform's mean plane, oriented by `prefer` (e.g. body "up" (0,0,−1)). */
export function planformNormal(p: SurfacePlanform, prefer: Vec3): Vec3 {
  const a = { x: p.tipTE.x - p.rootLE.x, y: p.tipTE.y - p.rootLE.y, z: p.tipTE.z - p.rootLE.z };
  const b = { x: p.tipLE.x - p.rootTE.x, y: p.tipLE.y - p.rootTE.y, z: p.tipLE.z - p.rootTE.z };
  let n = { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
  const l = Math.hypot(n.x, n.y, n.z) || 1;
  n = { x: n.x / l, y: n.y / l, z: n.z / l };
  if (n.x * prefer.x + n.y * prefer.y + n.z * prefer.z < 0) n = { x: -n.x, y: -n.y, z: -n.z };
  return n;
}

export function chordAt(p: SurfacePlanform, eta: number): number {
  const le = planformPoint(p, eta, 0), te = planformPoint(p, eta, 1);
  return Math.hypot(te.x - le.x, te.y - le.y, te.z - le.z);
}

export interface AirfoilPatchOptions {
  eta0: number;
  eta1: number;
  xi0: number;
  xi1: number;
  nEta: number;
  nXi: number;
  /** Outward normal of the "upper" side (top for horizontal surfaces, outboard for fins). */
  upNormal: Vec3;
  /** Close the root (eta0) and tip (eta1) ends with flat caps. */
  capRoot?: boolean;
  capTip?: boolean;
  /** Point generator; defaults to planformPoint (allows unswept root extensions). */
  point?: (eta: number, xi: number) => Vec3;
  chord?: (eta: number) => number;
}

/**
 * Thin-airfoil skin over part of a planform: upper and lower surfaces offset ±t(xi)·c along the
 * planform normal, plus caps at the ends and at intermediate-chord cuts (hinge lines).
 * Adds three vertex attributes: eta, xi (planform fractions, clamped to [0,1]) and upper (0/1).
 * Returns separate accumulators for the upper skin, lower skin and edge caps.
 */
export function buildAirfoilPatch(
  p: SurfacePlanform,
  o: AirfoilPatchOptions,
  upper: MeshAccumulator,
  lower: MeshAccumulator,
  caps: MeshAccumulator,
): void {
  const pt = o.point ?? ((e: number, x: number) => planformPoint(p, e, x));
  const chord = o.chord ?? ((e: number) => chordAt(p, e));
  const etas = linspace(o.eta0, o.eta1, o.nEta);
  const xis = clustered(o.xi0, o.xi1, o.nXi, true);
  const n = o.upNormal;
  const off = (q: Vec3, s: number): Vec3 => ({ x: q.x + n.x * s, y: q.y + n.y * s, z: q.z + n.z * s });
  const up: Vec3[][] = [], lo: Vec3[][] = [];
  for (const e of etas) {
    const c = chord(e);
    const ru: Vec3[] = [], rl: Vec3[] = [];
    for (const x of xis) {
      const base = pt(e, x);
      const h = nacaHalfThickness(x, p.thickness) * c;
      ru.push(off(base, h));
      rl.push(off(base, -h));
    }
    up.push(ru);
    lo.push(rl);
  }
  const ex = (i: number, j: number, isUpper: number) => [
    Math.min(1, Math.max(0, etas[i])),
    Math.min(1, Math.max(0, xis[j])),
    isUpper,
  ];
  upper.addGrid(up, { expect: () => n, extra: (i, j) => ex(i, j, 1) });
  const nn = { x: -n.x, y: -n.y, z: -n.z };
  lower.addGrid(lo, { expect: () => nn, extra: (i, j) => ex(i, j, 0) });

  // End caps (root / tip): polygon upper LE→TE then lower TE→LE.
  const spanDir = (() => {
    const a = pt(o.eta0, 0.5), b = pt(o.eta1, 0.5);
    const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const l = Math.hypot(d.x, d.y, d.z) || 1;
    return { x: d.x / l, y: d.y / l, z: d.z / l };
  })();
  const ring = (i: number) => [...up[i], ...lo[i].slice().reverse()];
  const etaC = (e: number) => Math.min(1, Math.max(0, e));
  if (o.capRoot) caps.addCap(ring(0), { x: -spanDir.x, y: -spanDir.y, z: -spanDir.z }, [etaC(o.eta0), 0.5, 1]);
  if (o.capTip) caps.addCap(ring(etas.length - 1), spanDir, [etaC(o.eta1), 0.5, 1]);

  // Cut faces at intermediate chord stations (hinge lines).
  const chordDir = (() => {
    const a = pt((o.eta0 + o.eta1) / 2, 0), b = pt((o.eta0 + o.eta1) / 2, 1);
    const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const l = Math.hypot(d.x, d.y, d.z) || 1;
    return { x: d.x / l, y: d.y / l, z: d.z / l };
  })();
  if (o.xi0 > 1e-6) {
    const a = up.map((r) => r[0]), b = lo.map((r) => r[0]);
    const fwd = { x: -chordDir.x, y: -chordDir.y, z: -chordDir.z };
    caps.addStrip(a, b, { expect: () => fwd, extra: (i) => [etaC(etas[i]), o.xi0, 1] });
  }
  if (o.xi1 < 1 - 1e-6) {
    const last = xis.length - 1;
    const a = up.map((r) => r[last]), b = lo.map((r) => r[last]);
    caps.addStrip(a, b, { expect: () => chordDir, extra: (i) => [etaC(etas[i]), o.xi1, 1] });
  }
}

// ───────────────────────────── Primitive helpers ─────────────────────────────

/** Cylinder (radius r) between two body-axis points. */
export function cylinderBetween(a: Vec3, b: Vec3, r: number, segments = 12, r2 = r): THREE.BufferGeometry {
  const va = new THREE.Vector3(a.x, a.y, a.z), vb = new THREE.Vector3(b.x, b.y, b.z);
  const len = va.distanceTo(vb);
  const g = new THREE.CylinderGeometry(r2, r, len, segments, 1, false);
  // CylinderGeometry is along +Y, centred; rotate +Y onto (b − a).
  const dir = vb.clone().sub(va).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  g.applyQuaternion(q);
  const mid = va.clone().add(vb).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return g;
}

/** Wheel with tyre and hub, axle along body y, centred at `c`. */
export function wheelGeometries(c: Vec3, radius: number, width: number, segments = 28): {
  tyre: THREE.BufferGeometry;
  hub: THREE.BufferGeometry;
} {
  const tyre = new THREE.CylinderGeometry(radius, radius, width, segments, 1, false);
  const hub = new THREE.CylinderGeometry(radius * 0.5, radius * 0.5, width * 1.04, segments, 1, false);
  // Rounded tyre shoulders: pull the cap rims in slightly.
  const pos = tyre.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const x = pos.getX(i), z = pos.getZ(i);
    const rr = Math.hypot(x, z);
    if (rr > radius * 0.9 && Math.abs(Math.abs(y) - width / 2) < 1e-6) {
      const k = 0.93;
      pos.setX(i, x * k);
      pos.setZ(i, z * k);
    }
  }
  tyre.computeVertexNormals();
  for (const g of [tyre, hub]) g.translate(c.x, c.y, c.z); // cylinder axis is Y = body y already
  return { tyre, hub };
}

/** Smooth tube through body-axis points. */
export function tubeThrough(points: Vec3[], radius: number, closed = false, radial = 6): THREE.BufferGeometry {
  const pts = points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
  const curve = new THREE.CatmullRomCurve3(pts, closed, 'centripetal');
  return new THREE.TubeGeometry(curve, Math.max(8, points.length * 3), radius, radial, closed);
}

/** Flat quad (two triangles) through 4 corners, facing `normal`. */
export function quadGeometry(c: [Vec3, Vec3, Vec3, Vec3], normal: Vec3): THREE.BufferGeometry {
  const acc = new MeshAccumulator();
  acc.addGrid([[c[0], c[1]], [c[3], c[2]]], { expect: () => normal });
  return acc.toGeometry();
}

/** Count triangles below an object. */
export function countTriangles(obj: THREE.Object3D): number {
  let n = 0;
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.geometry) {
      const g = m.geometry;
      n += g.index ? g.index.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3;
    }
  });
  return n;
}
