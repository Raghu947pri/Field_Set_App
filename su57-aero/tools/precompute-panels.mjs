// Build-time solution of the source-panel problem on the closed (faired-inlet)
// union of the thick bodies (fuselage, canopy, nacelles, nozzles, booms).
// Thin lifting surfaces are handled by linearised thickness source sheets and the
// vortex lattice (see src/aero/model.js). Writes src/data/panels.js.
// Usage: node tools/precompute-panels.mjs [--res 0.16] [--simplify 0.004]
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Module from 'manifold-3d/manifold.js';
import { buildAircraft } from '../src/geometry/aircraft.js';
import { initManifold, unionComponents } from '../src/geometry/union.js';
import { preparePanels, assemble, solveBases, standardBases, surfaceVelocities } from '../src/aero/panel.js';
import { encodePanelData } from '../src/aero/paneldata.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]]] : a), []));
const res = Number(args.res ?? 0.16);
const simplify = Number(args.simplify ?? 0.004);
const here = path.dirname(fileURLToPath(import.meta.url));

const t0 = performance.now();
const wasm = await initManifold(Module);
const ac = buildAircraft(undefined, { res, closedInlets: true });
const BODY = new Set(['fuselage', 'canopy', 'nacelle', 'nozzle', 'boom']);
const U = unionComponents(wasm, ac.components, { filter: (c) => BODY.has(c.base), simplify: simplify || undefined });
const nt = U.indices.length / 3;
const bc = new Int8Array(nt);
for (let t = 0; t < nt; t++) {
  const pn = ac.components[U.comp[t]].mesh.patchNames[U.tag[t]];
  bc[t] = pn === 'intake_face' ? 1 : pn === 'nozzle_exit' ? 2 : 0;
}
const pan = preparePanels({ ...U, bc });
console.log(`panels ${pan.n}  union vol ${U.volume.toFixed(3)} m3  area ${U.area.toFixed(2)} m2  genus ${U.genus}`);
const A = assemble(pan, (f) => process.stdout.write(`\rassemble ${(100 * f).toFixed(0)}%   `));
const t1 = performance.now();
console.log(`\nassembled in ${((t1 - t0) / 1000).toFixed(1)} s`);
const sols = solveBases(pan, A, standardBases(pan), { tol: 1e-6 });
for (const [k, s] of Object.entries(sols)) console.log(`  basis ${k}: ${s.iterations} it, residual ${s.residual.toExponential(2)}`);
const t2 = performance.now();
const vel = surfaceVelocities(pan, sols, (f) => process.stdout.write(`\rsurface velocity ${(100 * f).toFixed(0)}%   `));
const t3 = performance.now();
console.log(`\nsolved in ${((t2 - t1) / 1000).toFixed(1)} s, velocities in ${((t3 - t2) / 1000).toFixed(1)} s`);
// Sliver panels (from boolean intersections) get unreliable centroid velocities:
// flag them and replace their surface velocity by the area-weighted mean of
// well-shaped neighbours that share a vertex.
const sliver = new Uint8Array(pan.n);
const areas = Array.from(pan.area).sort((a, b) => a - b);
const medA = areas[areas.length >> 1];
for (let t = 0; t < pan.n; t++) {
  const h = (2 * pan.area[t]) / pan.size[t]; // smallest altitude
  if (h < 0.12 * Math.sqrt(medA) || pan.area[t] < 0.02 * medA) sliver[t] = 1;
}
// Crevice outliers: in the concave fuselage/nacelle junctions the low-order
// near-field of facing walls gives unphysical tangential speeds (> 6 Vinf).
// Caps sit well above legitimate values (circular cylinder 2 Vinf; the wide,
// chined fuselage edges reach ~3 Vinf in cross-flow); panels above them are
// treated like slivers (neighbour replacement).
const CAPS = { ux: 1.9, uy: 3.2, uz: 3.2 };
let capped = 0;
for (let t = 0; t < pan.n; t++) {
  for (const [k, cap] of Object.entries(CAPS)) {
    const v = vel[k];
    if (!v) continue;
    // basis velocities exclude the unit onset flow: add it back for the cap test
    const on = k === 'ux' ? [1, 0, 0] : k === 'uy' ? [0, 1, 0] : [0, 0, 1];
    const vx = v[3 * t] + on[0], vy = v[3 * t + 1] + on[1], vz = v[3 * t + 2] + on[2];
    const nx = pan.nrm[3 * t], ny = pan.nrm[3 * t + 1], nz = pan.nrm[3 * t + 2];
    const vn = vx * nx + vy * ny + vz * nz;
    const tan = Math.hypot(vx - vn * nx, vy - vn * ny, vz - vn * nz);
    if (tan > cap && !sliver[t]) {
      sliver[t] = 1;
      capped++;
    }
  }
}
console.log(`crevice outliers above speed caps: ${capped}`);
const vtx2tri = new Map();
for (let t = 0; t < pan.n; t++) for (let k = 0; k < 3; k++) {
  const v = U.indices[3 * t + k];
  if (!vtx2tri.has(v)) vtx2tri.set(v, []);
  vtx2tri.get(v).push(t);
}
let fixed = 0;
for (let pass = 0; pass < 10; pass++) {
  for (let t = 0; t < pan.n; t++) {
    if (!sliver[t]) continue;
    const nb = new Set();
    for (let k = 0; k < 3; k++) for (const s of vtx2tri.get(U.indices[3 * t + k])) if (s !== t && sliver[s] !== 1) nb.add(s);
    if (!nb.size) continue;
    for (const key of Object.keys(vel)) {
      let a = 0, x = 0, y = 0, z = 0;
      for (const s of nb) {
        const w = pan.area[s];
        a += w;
        x += w * vel[key][3 * s];
        y += w * vel[key][3 * s + 1];
        z += w * vel[key][3 * s + 2];
      }
      vel[key][3 * t] = x / a;
      vel[key][3 * t + 1] = y / a;
      vel[key][3 * t + 2] = z / a;
    }
    sliver[t] = 2;
    fixed++;
  }
}
console.log(`sliver panels: ${sliver.reduce((s, v) => s + (v ? 1 : 0), 0)} (velocity replaced: ${fixed})`);
const compIds = ac.components.map((c) => c.id);
const payload = encodePanelData({ U, pan, sols, vel, compIds, res, sliver });
const out = path.join(here, '../src/data/panels.js');
writeFileSync(out, `// Generated by tools/precompute-panels.mjs - do not edit.\n// Source-panel solution on the faired-inlet body union (res=${res}, simplify=${simplify}, ${pan.n} panels).\nexport const PANEL_DATA = ${JSON.stringify(payload)};\n`);
console.log(`wrote ${out} (${(JSON.stringify(payload).length / 1024).toFixed(0)} KiB)`);
