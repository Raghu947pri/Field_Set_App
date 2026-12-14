/**
 * Dev harness for the procedural Su-57 model (not part of the app build).
 * URL params: view=top|side|front|rear|iso|iso2|under|cockpit|close, gear=0..1, mode=solid|wireframe|xray,
 * explode=0..1, deflect=1, anim=1, ab=0..1, nozzle=0..1, tvcp=deg, tvcy=deg, highlight=<id>,
 * pressure=1, quality=high|low, fov=deg, dist=m
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Su57Model } from '../src/render/aircraftModel';
import { makeDemoSnapshot } from '../src/fdm/demoSnapshot';
import { attitudeToThree } from '../src/render/frames';
import { quatIdentity } from '../src/core/math';
import type { EngineSnapshot, SurfaceSnapshot } from '../src/fdm/snapshot';

const P = new URLSearchParams(location.search);
const num = (k: string, d: number) => (P.has(k) ? Number(P.get(k)) : d);
const D2R = Math.PI / 180;

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b2129);
scene.add(new THREE.HemisphereLight(0xdbe8f5, 0x3a3f45, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.position.set(-18, 30, -14);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera as THREE.OrthographicCamera;
sc.left = -14; sc.right = 14; sc.top = 14; sc.bottom = -14; sc.near = 1; sc.far = 90;
sun.shadow.bias = -0.0005;
scene.add(sun);
const fill = new THREE.DirectionalLight(0xbcd4ff, 0.6);
fill.position.set(20, 6, 18);
scene.add(fill);
const below = new THREE.DirectionalLight(0xc8d6e4, 0.0);
below.position.set(4, -30, -6);
scene.add(below);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(200, 200),
  new THREE.MeshStandardMaterial({ color: 0x3a4148, roughness: 0.95 }),
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -2.12;
ground.receiveShadow = true;
scene.add(ground);
const grid = new THREE.GridHelper(200, 100, 0x55606a, 0x444c54);
grid.position.y = -2.115;
scene.add(grid);

const model = new Su57Model({ quality: (P.get('quality') as 'high' | 'low') ?? 'high' });
const holder = new THREE.Group();
holder.quaternion.copy(attitudeToThree(quatIdentity()));
holder.add(model.root);
scene.add(holder);

const mode = (P.get('mode') ?? 'solid') as 'solid' | 'wireframe' | 'xray';
model.setRenderMode(mode);
model.setExploded(num('explode', 0));
if (P.get('highlight')) model.setHighlight(P.get('highlight'));
if (P.get('pressure') === '1') {
  model.setSurfaceColorFn((id, eta, xi, upper) => {
    // Demo map: suction peak near the LE on upper surfaces.
    const cp = upper ? -2.2 * Math.exp(-xi * 6) * (1 - 0.5 * eta) : 0.6 * Math.exp(-xi * 4);
    const t = Math.min(1, Math.max(0, (cp + 2.2) / 2.8));
    void id;
    return new THREE.Color().setHSL(0.66 - 0.66 * t, 0.85, 0.5);
  });
}

const fov = num('fov', 28);
if (['under', 'low', 'gearView', 'noseUnder'].includes(P.get('view') ?? '')) { below.intensity = 1.6; ground.visible = false; grid.visible = P.get('view') === 'under'; }
const camera = new THREE.PerspectiveCamera(fov, window.innerWidth / window.innerHeight, 0.05, 2000);
const view = P.get('view') ?? 'iso';
const dist = num('dist', 0);
const views: Record<string, { pos: [number, number, number]; target?: [number, number, number]; up?: [number, number, number] }> = {
  top: { pos: [0, 52, 0.001], up: [0, 0, -1] },
  under: { pos: [0, -52, 0.001], up: [0, 0, -1] },
  side: { pos: [52, 0.6, 0], target: [0, 0.6, 0] },
  front: { pos: [0, 0.8, -52], target: [0, 0.4, 0] },
  rear: { pos: [0, 1.5, 52], target: [0, 0.4, 0] },
  iso: { pos: [26, 15, -24] },
  iso2: { pos: [-24, 13, 25] },
  low: { pos: [20, -4, -16], target: [0, -0.8, 0] },
  close: { pos: [9, 3.5, -12], target: [0, 0.4, -4] },
  closeRear: { pos: [-7, 2.5, 13], target: [0, 0, 6] },
  gearView: { pos: [12, -1.2, -6], target: [0, -1.2, -1] },
  noseUnder: { pos: [3, -6, -12], target: [0, -0.3, -8.5] },
  noseTop: { pos: [3, 5, -13], target: [0, 0.3, -8] },
};
const controls = new OrbitControls(camera, renderer.domElement);
if (view === 'cockpit') {
  const eye = model.pilotEye.clone();
  model.root.updateWorldMatrix(true, true);
  const w = eye.applyMatrix4(model.root.matrixWorld);
  camera.position.copy(w);
  camera.lookAt(w.x, w.y - 0.12, w.z - 5);
  controls.target.set(w.x, w.y - 0.12, w.z - 0.5);
} else {
  const v = views[view] ?? views.iso;
  const pos = new THREE.Vector3(...v.pos);
  if (dist > 0) pos.setLength(dist);
  camera.position.copy(pos);
  if (v.up) camera.up.set(...v.up);
  const tgt = new THREE.Vector3(...(v.target ?? [0, 0, 0]));
  camera.lookAt(tgt);
  controls.target.copy(tgt);
}
controls.update();

const surfaces: SurfaceSnapshot = {
  stabL: 0, stabR: 0, aileronL: 0, aileronR: 0, flaperonL: 0, flaperonR: 0, finL: 0, finR: 0,
  levconL: 0, levconR: 0, lefL: 0, lefR: 0, airbrake: 0, gear: num('gear', 1),
};
if (P.get('deflect') === '1') {
  Object.assign(surfaces, {
    stabL: -12 * D2R, stabR: 8 * D2R, aileronL: 15 * D2R, aileronR: -15 * D2R,
    flaperonL: 12 * D2R, flaperonR: 12 * D2R, finL: 15 * D2R, finR: 15 * D2R,
    levconL: 15 * D2R, levconR: 15 * D2R, lefL: 20 * D2R, lefR: 20 * D2R,
  });
}
const demo = makeDemoSnapshot(0);
const engines = demo.engines.map((e): EngineSnapshot => ({
  ...e,
  nozzle: num('nozzle', 0.2),
  afterburner: num('ab', 0),
  tvcPitch: num('tvcp', 0) * D2R,
  tvcYaw: num('tvcy', 0) * D2R,
})) as [EngineSnapshot, EngineSnapshot];

const info = document.getElementById('info')!;
info.textContent = `tris ${Math.round(model.triangleCount)} · components ${model.components.length} · view ${view} · mode ${mode}`;
(window as unknown as Record<string, unknown>).__info = {
  tris: model.triangleCount,
  components: model.components.map((c) => c.id),
};

const raycaster = new THREE.Raycaster();
renderer.domElement.addEventListener('pointermove', (ev) => {
  const ndc = new THREE.Vector2((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const id = model.pick(raycaster);
  model.setHighlight(id);
  info.textContent = `tris ${Math.round(model.triangleCount)} · ${id ?? '—'}`;
});

const anim = P.get('anim') === '1';
let t = 0;
let frames = 0;
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  t += dt;
  if (anim) {
    const s = makeDemoSnapshot(t);
    model.update({ surfaces: s.surfaces, engines: s.engines }, dt);
  } else {
    model.update({ surfaces, engines }, dt);
  }
  controls.update();
  renderer.render(scene, camera);
  frames++;
  if (frames === 4) (window as unknown as Record<string, unknown>).__ready = true;
  requestAnimationFrame(frame);
}
frame();
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
