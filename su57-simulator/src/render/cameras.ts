/**
 * MODULE 1 — 3D RENDERING ENGINE: camera modes.
 *   inspect  — 360° orbit around the aircraft in body axes (drag = orbit, wheel = zoom, right-drag = pan)
 *   cockpit  — pilot eye point; drag to look around, wheel = field of view
 *   chase    — smoothed follow camera behind the aircraft; drag to orbit, wheel = distance
 *   tower    — fixed observation point (control tower, or a fixed point placed ahead of the
 *              aircraft when far from the airfield) with automatic zoom
 *   free     — detached camera: drag = look, right-drag = pan, wheel = move; double-click returns to the aircraft
 */
import * as THREE from 'three';
import { KEY_POINTS } from '../aircraft/geometry';
import { TOWER_POS } from './world';

export type CameraMode = 'inspect' | 'cockpit' | 'chase' | 'tower' | 'free';
export const CAMERA_MODES: { id: CameraMode; label: string }[] = [
  { id: 'inspect', label: '360° inspection' },
  { id: 'cockpit', label: 'Cockpit' },
  { id: 'chase', label: 'Chase' },
  { id: 'tower', label: 'Fixed observation' },
  { id: 'free', label: 'Free' },
];

export class CameraController {
  mode: CameraMode = 'chase';
  readonly camera: THREE.PerspectiveCamera;
  // Orbit (inspect / chase) parameters.
  private orbit = { az: -2.4, el: 0.32, dist: 32, panX: 0, panY: 0 };
  private chase = { az: 0, el: 0.18, dist: 34 };
  private look = { yaw: 0, pitch: 0, fov: 70 };
  private free = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, init: false };
  private fixedPoint = new THREE.Vector3();
  private chasePos = new THREE.Vector3();
  private chaseQ = new THREE.Quaternion();
  private chaseInit = false;
  private drag: { x: number; y: number; button: number } | null = null;
  /** When true (mouse flight with pointer lock), pointer drags do not move the camera. */
  inputLocked = false;

  constructor(camera: THREE.PerspectiveCamera, el: HTMLElement) {
    this.camera = camera;
    el.addEventListener('pointerdown', (e) => {
      if (this.inputLocked) return;
      this.drag = { x: e.clientX, y: e.clientY, button: e.button };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.drag || this.inputLocked) return;
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      this.onDrag(dx, dy, this.drag.button);
    });
    el.addEventListener('pointerup', () => (this.drag = null));
    el.addEventListener('pointercancel', () => (this.drag = null));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('dblclick', () => {
      if (this.mode === 'free') this.free.init = false;
      if (this.mode === 'cockpit') this.look.yaw = this.look.pitch = 0;
    });
  }

  setMode(m: CameraMode): void {
    this.mode = m;
    this.chaseInit = false;
    if (m === 'free') this.free.init = false;
    if (m === 'tower') this.fixedPoint.set(NaN, NaN, NaN);
    this.look.yaw = this.look.pitch = 0;
  }

  /** Set the chase-camera orbit angles (rad): azimuth from behind, elevation. */
  setChaseAngles(az: number, el: number): void {
    this.chase.az = az;
    this.chase.el = el;
  }

  /** Mouse wheel (called by the viewport when the wheel is not used for throttle). */
  wheel(dy: number): void {
    const k = Math.exp(dy * 0.0012);
    if (this.mode === 'inspect') this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist * k, 8, 400);
    else if (this.mode === 'chase') this.chase.dist = THREE.MathUtils.clamp(this.chase.dist * k, 12, 1500);
    else if (this.mode === 'cockpit') this.look.fov = THREE.MathUtils.clamp(this.look.fov * k, 25, 100);
    else if (this.mode === 'free') {
      const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.free.pitch, this.free.yaw, 0, 'YXZ'));
      this.free.pos.addScaledVector(dir, -dy * 0.3);
    }
  }

  private onDrag(dx: number, dy: number, button: number): void {
    const s = 0.005;
    switch (this.mode) {
      case 'inspect':
        if (button === 2 || button === 1) {
          this.orbit.panX -= dx * this.orbit.dist * 0.0015;
          this.orbit.panY += dy * this.orbit.dist * 0.0015;
        } else {
          this.orbit.az -= dx * s;
          this.orbit.el = THREE.MathUtils.clamp(this.orbit.el + dy * s, -1.5, 1.5);
        }
        break;
      case 'chase':
        this.chase.az -= dx * s;
        this.chase.el = THREE.MathUtils.clamp(this.chase.el + dy * s, -1.2, 1.4);
        break;
      case 'cockpit':
        this.look.yaw = THREE.MathUtils.clamp(this.look.yaw - dx * s, -2.6, 2.6);
        this.look.pitch = THREE.MathUtils.clamp(this.look.pitch - dy * s, -1.2, 1.3);
        break;
      case 'free':
        if (button === 2 || button === 1) {
          const right = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.free.yaw);
          this.free.pos.addScaledVector(right, -dx * 0.25);
          this.free.pos.y += dy * 0.25;
        } else {
          this.free.yaw -= dx * s;
          this.free.pitch = THREE.MathUtils.clamp(this.free.pitch - dy * s, -1.5, 1.5);
        }
        break;
      case 'tower':
        break;
    }
  }

  /** Field of view the HUD needs for conformal symbology in cockpit mode. */
  get fovY(): number {
    return this.camera.fov;
  }

  update(aircraft: THREE.Object3D, dt: number, groundSpeed: number): void {
    const cam = this.camera;
    const acPos = aircraft.position;
    const acQ = aircraft.quaternion;
    cam.near = this.mode === 'cockpit' ? 0.05 : 0.5;
    switch (this.mode) {
      case 'inspect': {
        cam.fov = 45;
        // Orbit in body axes (x fwd, y right, z down): camera rotates with the aircraft.
        const o = this.orbit;
        const local = new THREE.Vector3(
          Math.cos(o.el) * Math.cos(o.az) * o.dist,
          Math.cos(o.el) * Math.sin(o.az) * o.dist,
          -Math.sin(o.el) * o.dist,
        );
        const target = new THREE.Vector3(o.panX * Math.sin(o.az), -o.panX * Math.cos(o.az), -o.panY);
        const up = new THREE.Vector3(0, 0, -1).applyQuaternion(acQ);
        cam.position.copy(local).applyQuaternion(acQ).add(acPos);
        const tgtW = target.applyQuaternion(acQ).add(acPos);
        cam.up.copy(up);
        cam.lookAt(tgtW);
        break;
      }
      case 'cockpit': {
        cam.fov = this.look.fov;
        const eye = new THREE.Vector3(KEY_POINTS.pilotEye.x, KEY_POINTS.pilotEye.y, KEY_POINTS.pilotEye.z);
        cam.position.copy(eye).applyQuaternion(acQ).add(acPos);
        // Camera looks along body +x with body −z up; apply head yaw/pitch.
        const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0));
        const qBodyCam = new THREE.Quaternion().setFromRotationMatrix(m);
        const head = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.look.pitch, this.look.yaw, 0, 'YXZ'));
        cam.quaternion.copy(acQ).multiply(qBodyCam).multiply(head);
        cam.up.set(0, 1, 0);
        break;
      }
      case 'chase': {
        cam.fov = 55;
        // Smoothed attitude (yaw/pitch follow, roll damped) for a stable but responsive view.
        if (!this.chaseInit) {
          this.chaseQ.copy(acQ);
          this.chaseInit = true;
        } else {
          this.chaseQ.slerp(acQ, 1 - Math.exp(-dt * 3.5));
        }
        const c = this.chase;
        const local = new THREE.Vector3(-Math.cos(c.el) * Math.cos(c.az) * c.dist, -Math.cos(c.el) * Math.sin(c.az) * c.dist, -Math.sin(c.el) * c.dist - 3);
        const target = local.clone().applyQuaternion(this.chaseQ).add(acPos);
        if (this.chasePos.lengthSq() === 0 || this.chasePos.distanceTo(target) > 2000) this.chasePos.copy(target);
        this.chasePos.lerp(target, 1 - Math.exp(-dt * 8));
        cam.position.copy(this.chasePos);
        const up = new THREE.Vector3(0, 0, -1).applyQuaternion(this.chaseQ).lerp(new THREE.Vector3(0, 1, 0), 0.6).normalize();
        cam.up.copy(up);
        cam.lookAt(acPos);
        break;
      }
      case 'tower': {
        const distToTower = acPos.distanceTo(TOWER_POS);
        if (Number.isNaN(this.fixedPoint.x) || (this.fixedPoint.equals(TOWER_POS) === false && this.fixedPoint.distanceTo(acPos) > 25000)) {
          if (distToTower < 15000) this.fixedPoint.copy(TOWER_POS).setY(31);
          else {
            // Fly-by observation point: ahead of the aircraft, offset to the side, at ground level.
            const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(acQ).setY(0).normalize();
            const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
            this.fixedPoint.copy(acPos).addScaledVector(fwd, Math.min(4000, 30 * Math.max(groundSpeed, 50))).addScaledVector(side, 400);
            this.fixedPoint.y = Math.max(2, acPos.y - 150);
          }
        }
        cam.position.copy(this.fixedPoint);
        cam.up.set(0, 1, 0);
        cam.lookAt(acPos);
        const d = cam.position.distanceTo(acPos);
        cam.fov = THREE.MathUtils.clamp(2 * Math.atan(28 / d) * (180 / Math.PI), 0.6, 60);
        break;
      }
      case 'free': {
        cam.fov = 60;
        if (!this.free.init) {
          const back = new THREE.Vector3(-40, 15, 25).applyQuaternion(acQ);
          this.free.pos.copy(acPos).add(new THREE.Vector3(back.x, Math.abs(back.y) + 8, back.z));
          const d = acPos.clone().sub(this.free.pos);
          this.free.yaw = Math.atan2(-d.x, -d.z);
          this.free.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
          this.free.init = true;
        }
        cam.position.copy(this.free.pos);
        cam.up.set(0, 1, 0);
        cam.quaternion.setFromEuler(new THREE.Euler(this.free.pitch, this.free.yaw, 0, 'YXZ'));
        break;
      }
    }
    cam.updateProjectionMatrix();
  }
}
