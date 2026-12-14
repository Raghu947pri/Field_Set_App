import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAircraft } from '../src/geometry/aircraft.js';
import { meshReport } from '../src/mesh/quality.js';

const ac = buildAircraft(undefined, { res: 1 });

test('every component is a closed, consistently oriented 2-manifold', () => {
  for (const c of ac.components) {
    const r = meshReport(c.mesh);
    assert.equal(r.boundaryEdges, 0, `${c.id} has ${r.boundaryEdges} open edges`);
    assert.equal(r.nonManifoldEdges, 0, `${c.id} has non-manifold edges`);
    assert.equal(r.inconsistentEdges, 0, `${c.id} has inconsistent winding`);
    assert.ok(r.volume > 0, `${c.id} volume ${r.volume}`);
  }
});

test('overall dimensions match the published envelope', () => {
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  for (const c of ac.components) {
    const P = c.mesh.positions;
    for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], P[i + k]);
      max[k] = Math.max(max[k], P[i + k]);
    }
  }
  assert.ok(Math.abs(max[0] - min[0] - 20.1) < 0.05, `length ${max[0] - min[0]}`);
  assert.ok(Math.abs(max[1] - min[1] - 14.1) < 0.05, `span ${max[1] - min[1]}`);
});
