// Renderer, cameras, controls, lighting and the day/night cycle.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { toWorld } from './coords';

export type ViewMode = 'orbit' | 'walk';

const DAY_SKY = new THREE.Color('#9fc5f0');
const DUSK_SKY = new THREE.Color('#e3a77a');
const NIGHT_SKY = new THREE.Color('#0a0f1e');

export class World {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly labels: CSS2DRenderer;
  readonly controls: OrbitControls;
  readonly sun = new THREE.DirectionalLight(0xffffff, 2.2);
  readonly hemi = new THREE.HemisphereLight(0xdfefff, 0x3a3f2f, 0.9);
  readonly ambientNight = new THREE.AmbientLight(0x6070a0, 0.0);
  /** 0 at night .. 1 in full daylight; materials read this for window glow and lamps. */
  daylight = 1;
  viewMode: ViewMode = 'orbit';
  private walkKeys = new Set<string>();
  private walkYaw = 0;
  private walkPitch = 0;
  private walkFloorY = 1.7;
  private tween: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t: number; dur: number } | null = null;
  private onFrameCbs: ((dt: number) => void)[] = [];
  private timer = new THREE.Timer();

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(host.clientWidth, host.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    host.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.setSize(host.clientWidth, host.clientHeight);
    this.labels.domElement.className = 'label-layer';
    host.appendChild(this.labels.domElement);

    this.camera = new THREE.PerspectiveCamera(50, host.clientWidth / host.clientHeight, 0.3, 8000);
    this.camera.position.set(-650, 620, 760);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(-60, 0, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 3200;
    this.controls.update();

    this.scene.background = DAY_SKY.clone();
    this.scene.fog = new THREE.Fog(DAY_SKY.clone(), 1800, 5200);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    const s = this.sun.shadow.camera as THREE.OrthographicCamera;
    s.left = -900; s.right = 900; s.top = 700; s.bottom = -700; s.near = 10; s.far = 4000;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.ambientNight);

    window.addEventListener('resize', () => this.resize());
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      this.walkKeys.add(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => this.walkKeys.delete(e.key.toLowerCase()));
    let dragging = false;
    let last = { x: 0, y: 0 };
    this.renderer.domElement.addEventListener('pointerdown', (e) => { dragging = true; last = { x: e.clientX, y: e.clientY }; });
    window.addEventListener('pointerup', () => { dragging = false; });
    window.addEventListener('pointermove', (e) => {
      if (!dragging || this.viewMode !== 'walk') return;
      this.walkYaw -= (e.clientX - last.x) * 0.004;
      this.walkPitch = THREE.MathUtils.clamp(this.walkPitch - (e.clientY - last.y) * 0.004, -1.2, 1.2);
      last = { x: e.clientX, y: e.clientY };
    });
  }

  onFrame(cb: (dt: number) => void): void {
    this.onFrameCbs.push(cb);
  }

  resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
  }

  /** Sun position from the simulation (elevation/azimuth in degrees, azimuth clockwise from north). */
  setSun(elevationDeg: number, azimuthDeg: number): void {
    const el = THREE.MathUtils.degToRad(elevationDeg);
    const az = THREE.MathUtils.degToRad(azimuthDeg);
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    const elevClamped = Math.max(elevationDeg, -6);
    this.daylight = THREE.MathUtils.clamp((elevClamped + 6) / 18, 0, 1);
    this.sun.position.copy(dir.clone().multiplyScalar(2000));
    this.sun.target.position.set(0, 0, 0);
    this.sun.intensity = 2.4 * THREE.MathUtils.clamp(Math.sin(el) * 2.2, 0, 1);
    this.sun.color.setHSL(0.09, 0.6, 0.55 + 0.4 * THREE.MathUtils.clamp(Math.sin(el), 0, 1));
    this.hemi.intensity = 0.3 + 0.7 * this.daylight;
    this.ambientNight.intensity = 0.7 * (1 - this.daylight);
    const sky = new THREE.Color();
    if (this.daylight > 0.5) sky.copy(DUSK_SKY).lerp(DAY_SKY, (this.daylight - 0.5) * 2);
    else sky.copy(NIGHT_SKY).lerp(DUSK_SKY, this.daylight * 2);
    (this.scene.background as THREE.Color).copy(sky);
    (this.scene.fog as THREE.Fog).color.copy(sky);
  }

  flyTo(target: THREE.Vector3, distance: number, elevationDeg = 45, azimuthDeg = -35, durationS = 1.4): void {
    this.setViewMode('orbit');
    const el = THREE.MathUtils.degToRad(elevationDeg);
    const az = THREE.MathUtils.degToRad(azimuthDeg);
    const offset = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(distance);
    this.tween = { from: this.camera.position.clone(), to: target.clone().add(offset), tFrom: this.controls.target.clone(), tTo: target.clone(), t: 0, dur: durationS };
  }

  topView(): void {
    this.setViewMode('orbit');
    this.tween = { from: this.camera.position.clone(), to: new THREE.Vector3(0, 1700, 1), tFrom: this.controls.target.clone(), tTo: new THREE.Vector3(0, 0, 0), t: 0, dur: 1.2 };
  }

  /** First-person walking at eye height above the given floor elevation (plan z). */
  startWalk(x: number, y: number, floorZ: number, headingDeg = 0): void {
    this.tween = null; // a fly-to still in progress would drag the camera away
    this.viewMode = 'walk';
    this.controls.enabled = false;
    this.walkFloorY = floorZ + 1.7;
    this.camera.position.copy(toWorld(x, y, this.walkFloorY));
    this.walkYaw = THREE.MathUtils.degToRad(-headingDeg);
    this.walkPitch = -0.05;
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode = mode;
    this.controls.enabled = mode === 'orbit';
  }

  follow(target: THREE.Vector3): void {
    if (this.viewMode !== 'orbit' || this.tween) return;
    const delta = target.clone().sub(this.controls.target);
    this.controls.target.add(delta);
    this.camera.position.add(delta);
  }

  start(): void {
    const loop = () => {
      requestAnimationFrame(loop);
      this.timer.update();
      const dt = Math.min(this.timer.getDelta(), 0.1);
      if (this.tween) {
        this.tween.t += dt / this.tween.dur;
        const k = this.tween.t >= 1 ? 1 : 1 - Math.pow(1 - this.tween.t, 3);
        this.camera.position.lerpVectors(this.tween.from, this.tween.to, k);
        this.controls.target.lerpVectors(this.tween.tFrom, this.tween.tTo, k);
        if (this.tween.t >= 1) this.tween = null;
      }
      if (this.viewMode === 'walk') this.updateWalk(dt);
      else this.controls.update();
      for (const cb of this.onFrameCbs) cb(dt);
      this.renderer.render(this.scene, this.camera);
      this.labels.render(this.scene, this.camera);
    };
    loop();
  }

  private updateWalk(dt: number): void {
    const speed = this.walkKeys.has('shift') ? 12 : 4;
    const forward = new THREE.Vector3(-Math.sin(this.walkYaw), 0, -Math.cos(this.walkYaw));
    const right = new THREE.Vector3(-forward.z, 0, forward.x);
    const move = new THREE.Vector3();
    if (this.walkKeys.has('w') || this.walkKeys.has('arrowup')) move.add(forward);
    if (this.walkKeys.has('s') || this.walkKeys.has('arrowdown')) move.sub(forward);
    if (this.walkKeys.has('d') || this.walkKeys.has('arrowright')) move.add(right);
    if (this.walkKeys.has('a') || this.walkKeys.has('arrowleft')) move.sub(right);
    if (move.lengthSq() > 0) this.camera.position.addScaledVector(move.normalize(), speed * dt);
    this.camera.position.y = this.walkFloorY;
    const look = new THREE.Vector3(
      -Math.sin(this.walkYaw) * Math.cos(this.walkPitch), Math.sin(this.walkPitch), -Math.cos(this.walkYaw) * Math.cos(this.walkPitch));
    this.camera.lookAt(this.camera.position.clone().add(look));
  }
}
