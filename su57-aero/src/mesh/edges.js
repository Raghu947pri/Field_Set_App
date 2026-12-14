// Feature-edge extraction for display.
// Vertices are welded by position so that coincident shells (wing segments,
// hinge overlaps) are treated as one surface; triangles tagged 'seam'
// (internal segment caps that only exist to close each shell) are ignored, so
// joints between spanwise segments do not draw false lines on the skin.

export function featureEdges(mesh, angleDeg = 30, opts = {}) {
  const { positions: P, indices: I, tags, patchNames } = mesh;
  const skip = new Set(opts.skipPatches || ['seam']);
  const skipTag = patchNames ? patchNames.map((n) => skip.has(n)) : [];
  const eps = opts.weld || 1e-5;
  const key = (i) => `${Math.round(P[3 * i] / eps)},${Math.round(P[3 * i + 1] / eps)},${Math.round(P[3 * i + 2] / eps)}`;
  const weld = new Map();
  const rep = new Int32Array(P.length / 3);
  for (let i = 0; i < rep.length; i++) {
    const k = key(i);
    let r = weld.get(k);
    if (r === undefined) {
      r = i;
      weld.set(k, i);
    }
    rep[i] = r;
  }
  const nt = I.length / 3;
  const nrm = new Float64Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nrm[3 * t] = nx / l;
    nrm[3 * t + 1] = ny / l;
    nrm[3 * t + 2] = nz / l;
  }
  const edges = new Map();
  for (let t = 0; t < nt; t++) {
    if (tags && skipTag[tags[t]]) continue;
    for (let e = 0; e < 3; e++) {
      const a = rep[I[3 * t + e]], b = rep[I[3 * t + ((e + 1) % 3)]];
      if (a === b) continue;
      const k = a < b ? a * 4194304 + b : b * 4194304 + a;
      const rec = edges.get(k);
      if (rec) rec.push(t);
      else edges.set(k, [t]);
    }
  }
  const cosT = Math.cos((angleDeg * Math.PI) / 180);
  const out = [];
  const boundary = opts.boundary || false;
  for (const [k, ts] of edges) {
    let draw = false;
    if (ts.length === 2) {
      const [s, t] = ts;
      const d = nrm[3 * s] * nrm[3 * t] + nrm[3 * s + 1] * nrm[3 * t + 1] + nrm[3 * s + 2] * nrm[3 * t + 2];
      draw = d < cosT;
    } else if (ts.length === 1) draw = boundary;
    else draw = false; // >2: coincident shells (hinge overlaps) - not a visible crease
    if (!draw) continue;
    const a = Math.floor(k / 4194304), b = k % 4194304;
    out.push(P[3 * a], P[3 * a + 1], P[3 * a + 2], P[3 * b], P[3 * b + 1], P[3 * b + 2]);
  }
  return new Float32Array(out);
}
