/**
 * MODULE 1 — 3D RENDERING ENGINE: weather visuals — visibility fog (Koschmieder), cloud layer
 * (instanced soft sprites, wrapped around the camera) and rain streaks. Purely visual.
 */
import * as THREE from 'three';
import type { EnvironmentConfig } from '../environment/environment';

const CLOUD_REGION = 50000; // m, wrap-around square
const MAX_CLOUDS = 520;

function puffTexture(): THREE.CanvasTexture {
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  let s = 5;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 14; i++) {
    const x = n / 2 + (rnd() - 0.5) * n * 0.45, y = n / 2 + (rnd() - 0.5) * n * 0.3;
    const r = n * (0.18 + rnd() * 0.2);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, n, n);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class WeatherFx {
  private clouds: THREE.Sprite[] = [];
  private cloudSeeds: { x: number; z: number; y: number; s: number }[] = [];
  private rain: THREE.LineSegments;
  private rainPos: Float32Array;
  private readonly fog: THREE.FogExp2;
  private cloudMat: THREE.SpriteMaterial;
  private cfg: EnvironmentConfig | null = null;

  constructor(scene: THREE.Scene) {
    this.fog = new THREE.FogExp2(0xb7c6d4, 1e-5);
    scene.fog = this.fog;
    this.cloudMat = new THREE.SpriteMaterial({ map: puffTexture(), color: 0xf4f6f8, transparent: true, depthWrite: false, fog: true });
    let s = 21;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < MAX_CLOUDS; i++) {
      const sp = new THREE.Sprite(this.cloudMat);
      sp.visible = false;
      sp.renderOrder = 1;
      this.clouds.push(sp);
      this.cloudSeeds.push({ x: rnd() * CLOUD_REGION, z: rnd() * CLOUD_REGION, y: rnd(), s: 0.6 + rnd() * 0.9 });
      scene.add(sp);
    }
    const N = 3500;
    this.rainPos = new Float32Array(N * 6);
    for (let i = 0; i < N; i++) {
      const x = (rnd() - 0.5) * 80, y = (rnd() - 0.5) * 60, z = (rnd() - 0.5) * 80;
      this.rainPos.set([x, y, z, x, y - 1.2, z], i * 6);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xaab8c8, transparent: true, opacity: 0.35, fog: false }));
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    scene.add(this.rain);
  }

  setConfig(cfg: EnvironmentConfig): void {
    this.cfg = cfg;
    // FogExp2: f = exp(−(ρd)²); 2 % contrast at the meteorological visibility V → ρ = √3.912 / V.
    this.fog.density = Math.sqrt(3.912) / Math.max(cfg.visibility, 200);
    const grey = Math.min(1, cfg.cloudCover * 0.9 + cfg.rain * 0.4);
    this.fog.color.setRGB(0.72 - 0.18 * grey, 0.78 - 0.17 * grey, 0.85 - 0.16 * grey);
    const n = Math.round(MAX_CLOUDS * Math.min(1, cfg.cloudCover * 1.15));
    this.cloudMat.color.setScalar(cfg.rain > 0.3 ? 0.72 : 0.96);
    this.clouds.forEach((c, i) => (c.visible = i < n));
  }

  update(camPos: THREE.Vector3, dt: number, relVel: THREE.Vector3): void {
    const cfg = this.cfg;
    if (!cfg) return;
    const base = cfg.cloudBase, top = Math.max(cfg.cloudTop, base + 200);
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      if (!c.visible) continue;
      const sd = this.cloudSeeds[i];
      // Wrap cloud positions into a square region centred on the camera (static in the world).
      const wx = camPos.x + (((sd.x - camPos.x) % CLOUD_REGION) + CLOUD_REGION * 1.5) % CLOUD_REGION - CLOUD_REGION / 2;
      const wz = camPos.z + (((sd.z - camPos.z) % CLOUD_REGION) + CLOUD_REGION * 1.5) % CLOUD_REGION - CLOUD_REGION / 2;
      const size = (top - base) * 2.2 * sd.s + 600;
      c.position.set(wx, base + (top - base) * sd.y, wz);
      c.scale.set(size * 1.6, size, 1);
    }
    // Rain: falls in a box around the camera; streaks lengthen with relative speed.
    const raining = cfg.rain > 0.05 && camPos.y < top;
    this.rain.visible = raining;
    if (raining) {
      this.rain.position.copy(camPos);
      const fall = 9 * dt;
      const v = relVel.clone().multiplyScalar(-0.02);
      const len = 1.0 + Math.min(4, relVel.length() * 0.012);
      const p = this.rainPos;
      for (let i = 0; i < p.length; i += 6) {
        let y = p[i + 1] - fall - relVel.y * dt * 0.2;
        let x = p[i] - relVel.x * dt * 0.2, z = p[i + 2] - relVel.z * dt * 0.2;
        if (y < -30) y += 60;
        if (y > 30) y -= 60;
        if (x < -40) x += 80; else if (x > 40) x -= 80;
        if (z < -40) z += 80; else if (z > 40) z -= 80;
        p[i] = x; p[i + 1] = y; p[i + 2] = z;
        p[i + 3] = x + v.x * len; p[i + 4] = y - len + v.y * len; p[i + 5] = z + v.z * len;
      }
      (this.rain.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.rain.material as THREE.LineBasicMaterial).opacity = 0.15 + 0.35 * cfg.rain;
    }
  }
}
