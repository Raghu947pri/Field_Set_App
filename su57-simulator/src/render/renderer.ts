/**
 * MODULE 1 — 3D RENDERING ENGINE: WebGL renderer, scene graph and per-frame update.
 * Consumes only SimSnapshot + environment configuration — no physics calculations here.
 */
import * as THREE from 'three';
import type { EnvironmentConfig } from '../environment/environment';
import type { SimSnapshot } from '../fdm/snapshot';
import { CameraController, type CameraMode } from './cameras';
import { attitudeToThree, nedToThree } from './frames';
import { WeatherFx } from './weatherFx';
import { World } from './world';

class Trail {
  readonly line: THREE.Line;
  private pts: Float32Array;
  private n = 0;
  private readonly max = 3000;
  private last = new THREE.Vector3(1e9, 0, 0);
  constructor(scene: THREE.Scene) {
    this.pts = new Float32Array(this.max * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pts, 3));
    g.setDrawRange(0, 0);
    this.line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x46c2e8, transparent: true, opacity: 0.7 }));
    this.line.frustumCulled = false;
    scene.add(this.line);
  }
  clear(): void {
    this.n = 0;
    this.last.set(1e9, 0, 0);
    this.line.geometry.setDrawRange(0, 0);
  }
  push(p: THREE.Vector3): void {
    if (p.distanceTo(this.last) < 15) return;
    this.last.copy(p);
    if (this.n >= this.max) {
      this.pts.copyWithin(0, 3);
      this.n = this.max - 1;
    }
    this.pts.set([p.x, p.y, p.z], this.n * 3);
    this.n++;
    const g = this.line.geometry;
    g.setDrawRange(0, this.n);
    (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}

export class RenderEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(55, 1, 0.5, 260000);
  readonly world: World;
  readonly weather: WeatherFx;
  readonly cameras: CameraController;
  /** Aircraft placement node (body axes inside). */
  readonly aircraftRoot = new THREE.Group();
  readonly trail: Trail;
  private readonly canvas: HTMLCanvasElement;
  private relVel = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.55;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.world = new World(this.scene);
    this.weather = new WeatherFx(this.scene);
    this.scene.add(this.aircraftRoot);
    this.trail = new Trail(this.scene);
    this.cameras = new CameraController(this.camera, canvas);
  }

  setCameraMode(m: CameraMode): void {
    this.cameras.setMode(m);
  }

  setEnvironment(cfg: EnvironmentConfig): void {
    this.weather.setConfig(cfg);
  }

  resize(): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    const pr = this.renderer.getPixelRatio();
    if (this.canvas.width !== Math.round(w * pr) || this.canvas.height !== Math.round(h * pr)) {
      this.renderer.setSize(w, h, false);
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Place the aircraft and update cameras/world for a snapshot. */
  update(s: SimSnapshot, dt: number, showTrail: boolean): void {
    nedToThree(s.posN, s.posE, -s.alt, this.aircraftRoot.position);
    attitudeToThree(s.q, this.aircraftRoot.quaternion);
    this.aircraftRoot.updateMatrixWorld(true);
    this.cameras.update(this.aircraftRoot, dt, s.groundSpeed);
    this.world.update(this.camera.position, this.aircraftRoot.position);
    // Air-relative velocity (for rain streaks), Three frame.
    this.relVel.set(s.vE - s.windNED.y, -(s.vD - s.windNED.z), -(s.vN - s.windNED.x));
    this.weather.update(this.camera.position, dt, this.cameras.mode === 'cockpit' || this.cameras.mode === 'chase' ? this.relVel : new THREE.Vector3());
    this.trail.line.visible = showTrail;
    if (showTrail) this.trail.push(this.aircraftRoot.position);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
