// Minimal entry used by tools/shots.cjs to render engineering views headlessly.
import { Viewer } from './viewer.js';
import { buildAircraft } from '../geometry/aircraft.js';

const q = new URLSearchParams(location.search);
const v = new Viewer(document.getElementById('vp'), { preserveDrawingBuffer: true, background: q.get('bg') || '#0f141c' });
const ac = buildAircraft(undefined, { res: Number(q.get('res') || 1) });
v.setAircraft(ac);
for (const [k, val] of q.entries()) if (k.startsWith('d_')) v.setDeflection(k.slice(2), Number(val));
v.setRenderMode(q.get('mode') || 'shaded');
v.setProjection(q.get('proj') || 'persp');
v.setView(q.get('view') || 'iso', Number(q.get('fit') || 1));
if (q.get('zoom')) {
  const z = Number(q.get('zoom'));
  v.camera.position.sub(v.controls.target).multiplyScalar(1 / z).add(v.controls.target);
  v.ortho.zoom = z;
  v.ortho.updateProjectionMatrix();
}
if (q.get('tx')) v.controls.target.set(Number(q.get('tx')), Number(q.get('ty') || 0), Number(q.get('tz') || 0));
v.controls.update();
setTimeout(() => { window.__ready = true; }, 400);
