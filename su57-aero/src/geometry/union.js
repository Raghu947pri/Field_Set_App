// Boolean union of the component solids with Manifold (exact, robust mesh
// booleans), carrying component and patch identity through faceID.

import { rotateAbout, DEG } from './math.js';

let wasmPromise = null;

// factory: the manifold-3d Module function; opts may include wasmBinary.
export function initManifold(factory, opts = {}) {
  if (!wasmPromise) {
    wasmPromise = factory(opts).then((w) => {
      w.setup();
      return w;
    });
  }
  return wasmPromise;
}

export function deflectMesh(comp, deg) {
  const m = comp.mesh;
  if (!deg || !comp.hinge) return m;
  const P = Float64Array.from(m.positions);
  const o = comp.hinge.origin;
  const k = comp.hinge.axis;
  const a = deg * DEG;
  for (let i = 0; i < P.length; i += 3) {
    const r = rotateAbout([P[i], P[i + 1], P[i + 2]], o, k, a);
    P[i] = r[0];
    P[i + 1] = r[1];
    P[i + 2] = r[2];
  }
  return { ...m, positions: P };
}

/**
 * Union all (or selected) components. Returns an indexed mesh with per-triangle
 * component index (`comp`) and component-local patch index (`tag`).
 */
export function unionComponents(wasm, components, opts = {}) {
  const { Manifold, Mesh } = wasm;
  const defl = opts.deflections || {};
  const keep = opts.filter || (() => true);
  const parts = [];
  const used = [];
  components.forEach((c, ci) => {
    if (!keep(c)) return;
    const m = deflectMesh(c, defl[c.id] || 0);
    const nt = m.indices.length / 3;
    const faceID = new Uint32Array(nt);
    for (let t = 0; t < nt; t++) faceID[t] = (ci << 8) | m.tags[t];
    const mesh = new Mesh({ numProp: 3, vertProperties: Float32Array.from(m.positions), triVerts: Uint32Array.from(m.indices), faceID });
    mesh.merge();
    const man = new Manifold(mesh);
    const st = man.status();
    if (st !== 'NoError') throw new Error(`component ${c.id} is not a valid solid: ${st}`);
    parts.push(man);
    used.push(ci);
  });
  let u = Manifold.union(parts);
  if (opts.simplify) u = u.simplify(opts.simplify);
  const out = u.getMesh();
  const nt = out.triVerts.length / 3;
  const comp = new Int32Array(nt);
  const tag = new Int32Array(nt);
  for (let t = 0; t < nt; t++) {
    comp[t] = out.faceID[t] >> 8;
    tag[t] = out.faceID[t] & 255;
  }
  const res = {
    positions: Float64Array.from(out.vertProperties),
    indices: Uint32Array.from(out.triVerts),
    comp,
    tag,
    volume: u.volume(),
    area: u.surfaceArea(),
    genus: u.genus(),
    status: u.status(),
  };
  for (const p of parts) p.delete?.();
  u.delete?.();
  return res;
}

// Patch name of a union triangle.
export function patchName(components, comp, tag, mode = 'components') {
  const c = components[comp];
  const pn = c.mesh.patchNames[tag] || 'wall';
  if (pn === 'intake_face' || pn === 'engine_face' || pn === 'nozzle_exit') return `${pn}_${c.side}`;
  if (mode === 'bc') return 'aircraft_wall';
  return c.id;
}

// Wetted area per component id from a union mesh.
export function wettedAreas(components, U) {
  const out = {};
  const P = U.positions;
  const I = U.indices;
  for (let t = 0; t < I.length / 3; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const A = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    const comp = components[U.comp[t]];
    const pn = comp.mesh.patchNames[U.tag[t]];
    if (pn === 'intake_face' || pn === 'engine_face' || pn === 'nozzle_exit') continue;
    out[comp.id] = (out[comp.id] || 0) + A;
  }
  return out;
}
