// Export pipeline: watertight boolean union, file-format structure, ZIP and CSV import.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { Engine } from '../src/worker/engine.js';
import { stlBinary, objText, stepFacetedBrep, gmshGeo, openFoamCase } from '../src/export/formats.js';
import { crc32, makeZip } from '../src/export/zip.js';
import { parsePointCSV } from '../src/app/io.js';

const require = createRequire(import.meta.url);
const e = new Engine();
e.init();
e.setWasm({ binary: fs.readFileSync(require.resolve('manifold-3d/manifold.wasm')) });

let clean;
test('clean union is one closed genus-0 shell', async () => {
  clean = await e.exportMesh({ source: 'clean', res: 0.6 });
  const r = clean.report;
  assert.equal(r.watertight, true);
  assert.equal(r.shells, 1);
  assert.equal(r.genus, 0);
  assert.equal(r.boundaryEdges, 0);
  assert.equal(r.nonManifoldEdges, 0);
  assert.ok(r.volume > 55 && r.volume < 95, `volume ${r.volume}`);
});

test('stabilator and fin deflections keep the clean shell closed', async () => {
  const em = await e.exportMesh({ source: 'clean', res: 0.6, defl: { stab_L: -10, stab_R: -10, fin_L: 8, fin_R: 8 } });
  assert.equal(em.report.watertight, true);
  assert.equal(em.report.shells, 1);
});

test('sliver clean-up keeps the shell closed and the shape, and cuts the worst triangles', async () => {
  const raw = await e.exportMesh({ source: 'clean', res: 0.6, cleanup: false });
  const a = raw.report;
  const b = clean.report;
  assert.equal(b.watertight, true);
  assert.equal(b.genus, 0);
  assert.ok(Math.abs(b.volume - a.volume) / a.volume < 1e-3, `volume ${a.volume} -> ${b.volume}`);
  assert.ok(Math.abs(b.area - a.area) / a.area < 1e-3, `area ${a.area} -> ${b.area}`);
  assert.ok(b.aspect.p99 < 0.5 * a.aspect.p99, `aspect p99 ${a.aspect.p99} -> ${b.aspect.p99}`);
});

test('binary STL layout', () => {
  const buf = stlBinary(clean.mesh);
  const nt = clean.mesh.indices.length / 3;
  const u8 = new Uint8Array(buf.buffer || buf);
  assert.equal(u8.byteLength, 84 + 50 * nt);
  assert.equal(new DataView(u8.buffer, u8.byteOffset).getUint32(80, true), nt);
});

test('OBJ has one vertex line per vertex and one face line per triangle', () => {
  const txt = objText(clean.mesh);
  const v = txt.match(/^v /gm).length;
  const f = txt.match(/^f /gm).length;
  assert.equal(v, clean.mesh.positions.length / 3);
  assert.equal(f, clean.mesh.indices.length / 3);
});

test('STEP is an ISO 10303-21 faceted B-rep', () => {
  const txt = stepFacetedBrep(clean.mesh.bodies, { name: 'test' });
  assert.ok(txt.startsWith('ISO-10303-21;'));
  assert.ok(txt.trimEnd().endsWith('END-ISO-10303-21;'));
  assert.ok(txt.includes('FACETED_BREP') || txt.includes('MANIFOLD_SOLID_BREP'));
  assert.ok(txt.includes('CLOSED_SHELL'));
});

test('meshing templates: Gmsh groups and a runnable OpenFOAM case', () => {
  const geo = gmshGeo({ stl: 'a.stl', box: [-40, 80, -40, 40, -30, 30] });
  assert.ok(geo.includes('aircraft() = Surface{:};'), 'aircraft surfaces captured before the box');
  assert.ok(geo.includes('Physical Surface("aircraft") = {aircraft()};'));
  assert.ok(geo.includes('Field[1].SurfacesList = {aircraft()};'));
  assert.ok(/Mesh\.Algorithm3D = 1;/.test(geo) && /Mesh\.OptimizeNetgen = 1;/.test(geo), 'Delaunay with Netgen optimisation');
  const regions = ['aircraft_wall', 'intake_face_R', 'intake_face_L', 'nozzle_exit_R', 'nozzle_exit_L'];
  const foam = openFoamCase({ stl: 'a_patches.stl', regions, alpha: 4, beta: 0 });
  for (const f of ['system/controlDict', 'system/fvSchemes', 'system/fvSolution', 'system/blockMeshDict', 'system/snappyHexMeshDict', 'system/surfaceFeatureExtractDict', 'system/decomposeParDict']) assert.ok(foam[f], f);
  assert.ok(/numberOfSubdomains\s+4;/.test(foam['system/decomposeParDict']) && /method\s+hierarchical;/.test(foam['system/decomposeParDict']), 'decomposition needs no extra library');
  const snappy = foam['system/snappyHexMeshDict'];
  assert.ok(/errorReduction\s+0\.75;/.test(snappy) && /nSmoothScale\s+4;/.test(snappy), 'quality controls complete');
  for (const r of regions) assert.ok(snappy.includes(`${r} { level`), r);
  assert.ok(/patches\s+\( aircraft_wall \);/.test(foam['system/forceCoeffs']));
});

test('CRC-32 and ZIP container', async () => {
  assert.equal(crc32(new TextEncoder().encode('The quick brown fox jumps over the lazy dog')) >>> 0, 0x414fa339);
  const zip = await makeZip([{ name: 'a.txt', data: 'hello hello hello hello' }, { name: 'dir/b.bin', data: new Uint8Array([1, 2, 3]) }]);
  const u8 = new Uint8Array(zip.buffer || zip);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50, 'local header');
  assert.equal(dv.getUint32(u8.byteLength - 22, true), 0x06054b50, 'end of central directory');
  assert.equal(dv.getUint16(u8.byteLength - 22 + 10, true), 2, 'two entries');
});

test('CFD point-data import detects ParaView-style headers', () => {
  const rows = ['"Points:0","Points:1","Points:2","p","Cp"'];
  for (let i = 0; i < 12; i++) rows.push(`${i},${i * 0.1},0.5,101325,${(-0.1 * i).toFixed(2)}`);
  const d = parsePointCSV(rows.join('\n'));
  assert.equal(d.n, 12);
  assert.equal(d.columns.v, 4);
  assert.ok(Math.abs(d.V[3] + 0.3) < 1e-6);
  const plain = Array.from({ length: 10 }, (_, i) => `${i} 0 0 ${i / 10}`).join('\n');
  assert.equal(parsePointCSV(plain).n, 10);
});
