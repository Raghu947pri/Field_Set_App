/**
 * MODULE 1 — 3D RENDERING ENGINE: the flight-test range — flat terrain, runway 09/27 with
 * markings and PAPI, taxiway, apron, hangars and control tower, sky and sun.
 * Units: metres; Three.js frame x = East, y = Up, z = South.
 */
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { RUNWAY } from '../scenarios/scenarios';

export const TOWER_POS = new THREE.Vector3(1750, 0, -320); // E 1750 m, N 320 m
const TERRAIN_SIZE = 160000;
const TEX_PERIOD = 2000; // m covered by one repeat of the ground texture

function makeGroundTexture(): THREE.CanvasTexture {
  const n = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5b6b45';
  g.fillRect(0, 0, n, n);
  // Field patchwork (seeded, deterministic).
  let s = 9;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const palette = ['#5f7048', '#6a7a4c', '#546640', '#7a7d52', '#66734a', '#4f603d', '#7d7a58', '#5c6d47'];
  for (let i = 0; i < 160; i++) {
    const w = 60 + rnd() * 220, h = 60 + rnd() * 220;
    g.fillStyle = palette[Math.floor(rnd() * palette.length)];
    g.globalAlpha = 0.65;
    g.fillRect(rnd() * n, rnd() * n, w, h);
  }
  g.globalAlpha = 1;
  // Fine noise.
  const img = g.getImageData(0, 0, n, n);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = (rnd() - 0.5) * 18;
    img.data[i] += v;
    img.data[i + 1] += v;
    img.data[i + 2] += v;
  }
  g.putImageData(img, 0, 0);
  // Tracks and 1-km reference grid (engineering range look).
  g.strokeStyle = 'rgba(160,150,120,0.55)';
  g.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    g.moveTo(rnd() * n, 0);
    g.lineTo(rnd() * n, n);
    g.stroke();
  }
  g.strokeStyle = 'rgba(210,220,200,0.22)';
  g.lineWidth = 1.5;
  for (let k = 0; k <= 2; k++) {
    const p = (k * n) / 2;
    g.beginPath(); g.moveTo(p, 0); g.lineTo(p, n); g.stroke();
    g.beginPath(); g.moveTo(0, p); g.lineTo(n, p); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.repeat.set(TERRAIN_SIZE / TEX_PERIOD, TERRAIN_SIZE / TEX_PERIOD);
  return t;
}

function asphaltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#2f3134';
  g.fillRect(0, 0, 256, 256);
  const img = g.getImageData(0, 0, 256, 256);
  let s = 3;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 16807) % 2147483647;
    const v = ((s / 2147483647) - 0.5) * 22;
    img.data[i] += v; img.data[i + 1] += v; img.data[i + 2] += v;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Seven-segment style digit drawn with rectangles (runway designators). */
const SEGMENTS: Record<string, number[]> = {
  '0': [0, 1, 2, 4, 5, 6], '1': [2, 5], '2': [0, 2, 3, 4, 6], '3': [0, 2, 3, 5, 6], '4': [1, 2, 3, 5],
  '5': [0, 1, 3, 5, 6], '6': [0, 1, 3, 4, 5, 6], '7': [0, 2, 5], '8': [0, 1, 2, 3, 4, 5, 6], '9': [0, 1, 2, 3, 5, 6],
};

export class World {
  readonly group = new THREE.Group();
  readonly sky: Sky;
  readonly sun = new THREE.DirectionalLight(0xfff4e0, 2.6);
  readonly hemi = new THREE.HemisphereLight(0xc9dcf0, 0x4a5240, 0.9);
  readonly terrain: THREE.Mesh;
  private papi: { mesh: THREE.Mesh; angle: number }[] = [];
  readonly sunDir = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    // Sky (Preetham analytic daylight model from three.js examples).
    this.sky = new Sky();
    this.sky.scale.setScalar(450000);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 4;
    u.rayleigh.value = 1.4;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.8;
    const elev = 38 * (Math.PI / 180), az = 205 * (Math.PI / 180);
    this.sunDir.set(Math.cos(elev) * Math.sin(az), Math.sin(elev), -Math.cos(elev) * Math.cos(az));
    u.sunPosition.value.copy(this.sunDir);
    scene.add(this.sky);

    this.sun.position.copy(this.sunDir).multiplyScalar(500);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = sc.bottom = -35;
    sc.right = sc.top = 35;
    sc.near = 1;
    sc.far = 1500;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target, this.hemi);

    // Terrain.
    const tmat = new THREE.MeshLambertMaterial({ map: makeGroundTexture() });
    tmat.onBeforeCompile = (sh) => {
      // Large-scale colour variation in world space hides texture repetition from altitude.
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vWorldXZ;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldXZ = (modelMatrix * vec4(transformed,1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec2 vWorldXZ;
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(h2(i),h2(i+vec2(1,0)),f.x), mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x), f.y); }`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
float m = vn(vWorldXZ/9000.0)*0.6 + vn(vWorldXZ/2300.0)*0.4;
diffuseColor.rgb *= mix(vec3(0.82,0.86,0.78), vec3(1.12,1.06,0.92), m);`,
        );
    };
    this.terrain = new THREE.Mesh(new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE), tmat);
    this.terrain.rotation.x = -Math.PI / 2;
    this.terrain.receiveShadow = true;
    this.group.add(this.terrain);

    this.buildAirfield();
  }

  private buildAirfield(): void {
    const L = RUNWAY.length, W = RUNWAY.width;
    const asphalt = asphaltTexture();
    asphalt.repeat.set(L / 40, W / 40);
    const rwMat = new THREE.MeshLambertMaterial({ map: asphalt, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const rw = new THREE.Mesh(new THREE.PlaneGeometry(L + 120, W), rwMat);
    rw.rotation.x = -Math.PI / 2;
    rw.position.set(L / 2, 0.02, 0);
    rw.receiveShadow = true;
    this.group.add(rw);
    // Shoulders.
    const shMat = new THREE.MeshLambertMaterial({ color: 0x55585a, polygonOffset: true, polygonOffsetFactor: -0.5, polygonOffsetUnits: -0.5 });
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(L + 120, W + 16), shMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.set(L / 2, 0.01, 0);
    sh.receiveShadow = true;
    this.group.add(sh);

    const white = new THREE.MeshLambertMaterial({ color: 0xe8e8e2, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mark = (e: number, n: number, len: number, wid: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, wid), white);
      m.rotation.x = -Math.PI / 2;
      m.position.set(e, 0.04, -n);
      m.receiveShadow = true;
      this.group.add(m);
    };
    // Centre-line dashes, edge lines.
    for (let e = 120; e < L - 120; e += 60) mark(e, 0, 30, 0.9);
    mark(L / 2, W / 2 - 1, L, 0.9);
    mark(L / 2, -(W / 2 - 1), L, 0.9);
    for (const end of [0, 1]) {
      const sgn = end === 0 ? 1 : -1;
      const e0 = end === 0 ? 0 : L;
      // Threshold "piano keys".
      for (let i = 0; i < 8; i++) {
        const n = (i - 3.5) * 5.2 + (i >= 4 ? 2 : -2);
        mark(e0 + sgn * 25, n, 30, 1.8);
      }
      // Designator (09 / 27).
      const txt = end === 0 ? '09' : '27';
      this.digits(txt, e0 + sgn * 70, sgn, white);
      // Aiming-point markings (300 m) and touchdown-zone bars.
      mark(e0 + sgn * 345, 6, 45, 9);
      mark(e0 + sgn * 345, -6, 45, 9);
      for (const d of [150, 450, 600]) for (const nn of [9, -9]) mark(e0 + sgn * d, nn, 22, 1.8);
    }
    // Taxiway and apron.
    const twMat = new THREE.MeshLambertMaterial({ color: 0x3a3c3f, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const tw = new THREE.Mesh(new THREE.PlaneGeometry(L - 200, 23), twMat);
    tw.rotation.x = -Math.PI / 2;
    tw.position.set(L / 2, 0.015, -180);
    tw.receiveShadow = true;
    this.group.add(tw);
    for (const e of [200, L / 2, L - 200]) {
      const c = new THREE.Mesh(new THREE.PlaneGeometry(23, 180), twMat);
      c.rotation.x = -Math.PI / 2;
      c.position.set(e, 0.015, -90);
      c.receiveShadow = true;
      this.group.add(c);
    }
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(700, 220), twMat);
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(1600, 0.012, -320);
    apron.receiveShadow = true;
    this.group.add(apron);
    // Hangars (arched shelters) and the control tower.
    const hangarMat = new THREE.MeshLambertMaterial({ color: 0x8a8f86 });
    for (let i = 0; i < 6; i++) {
      const h = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 36, 24, 1, false, 0, Math.PI), hangarMat);
      h.rotation.z = Math.PI / 2;
      h.rotation.y = Math.PI / 2;
      h.position.set(1300 + i * 55, 0, -450);
      h.castShadow = h.receiveShadow = true;
      this.group.add(h);
    }
    const towerMat = new THREE.MeshLambertMaterial({ color: 0xb8b4aa });
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(6, 26, 6), towerMat);
    shaft.position.set(TOWER_POS.x, 13, TOWER_POS.z);
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 5.5, 5, 8), new THREE.MeshLambertMaterial({ color: 0x2c3e4a, emissive: 0x0a1a24 }));
    cab.position.set(TOWER_POS.x, 28.5, TOWER_POS.z);
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 0.8, 8), towerMat);
    roof.position.set(TOWER_POS.x, 31.4, TOWER_POS.z);
    for (const m of [shaft, cab, roof]) { m.castShadow = true; this.group.add(m); }
    // PAPI (4 lights left of runway 09 at 300 m; angles 2.5/2.83/3.17/3.5°).
    const angles = [3.5, 3.17, 2.83, 2.5];
    angles.forEach((a, i) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 1.2), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      m.position.set(300, 0.6, -(W / 2 + 15 + i * 9));
      this.group.add(m);
      this.papi.push({ mesh: m, angle: a });
    });
    // Runway edge lights.
    const lightGeo = new THREE.BoxGeometry(0.4, 0.4, 0.4);
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xfff1c8 });
    const edges = new THREE.InstancedMesh(lightGeo, lightMat, Math.ceil(L / 60) * 2 + 2);
    const mtx = new THREE.Matrix4();
    let k = 0;
    for (let e = 0; e <= L; e += 60) for (const nn of [W / 2 + 1.5, -(W / 2 + 1.5)]) { mtx.makeTranslation(e, 0.3, -nn); edges.setMatrixAt(k++, mtx); }
    edges.count = k;
    this.group.add(edges);
  }

  private digits(txt: string, e: number, sgn: number, mat: THREE.Material): void {
    // Digits read from an approaching aircraft: laid out along the runway direction.
    const H = 18, Wd = 9, T = 1.6;
    const segs = [
      [0, H / 2, Wd, T], [-Wd / 2, H / 4, T, H / 2], [Wd / 2, H / 4, T, H / 2], [0, 0, Wd, T],
      [-Wd / 2, -H / 4, T, H / 2], [Wd / 2, -H / 4, T, H / 2], [0, -H / 2, Wd, T],
    ];
    [...txt].forEach((ch, idx) => {
      const offsetN = (idx - (txt.length - 1) / 2) * (Wd + 4);
      for (const si of SEGMENTS[ch] ?? []) {
        const [cx, cy, w, h] = segs[si];
        // Local glyph frame: x → lateral (north, flipped for the reciprocal runway), y → along runway.
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
        m.rotation.x = -Math.PI / 2;
        m.rotation.z = sgn > 0 ? -Math.PI / 2 : Math.PI / 2;
        m.position.set(e + sgn * cy, 0.04, -sgn * -(offsetN + cx));
        this.group.add(m);
      }
    });
  }

  /** Per-frame update: terrain follows the camera; PAPI colours from the viewing angle. */
  update(camPos: THREE.Vector3, focus: THREE.Vector3): void {
    const snap = (v: number) => Math.round(v / TEX_PERIOD) * TEX_PERIOD;
    this.terrain.position.set(snap(camPos.x), 0, snap(camPos.z));
    // Shadow camera follows the focus (aircraft).
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 600);
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
    for (const p of this.papi) {
      const d = camPos.clone().sub(p.mesh.position);
      const elev = Math.atan2(d.y, Math.hypot(d.x, d.z)) * (180 / Math.PI);
      (p.mesh.material as THREE.MeshBasicMaterial).color.set(elev > p.angle ? 0xffffff : 0xff2a1a);
    }
  }
}
