/**
 * MODULE 9 — CFD VISUALISATION: aerodynamic analysis overlays and view modes.
 *
 *   normal    — no overlays
 *   airflow   — streamlines + moving tracer particles (COMPUTED · VLM), tip vortices (position
 *               ILLUSTRATIVE, strength from VLM), LEVCON vortices (ILLUSTRATIVE), shocks
 *   pressure  — lifting-surface ΔCp colour map (COMPUTED · VLM), boundary-layer displacement
 *               thickness and separation at mid-span (COMPUTED · PANEL+BL), separated-flow
 *               overlay from the flight model's separation blend (FLIGHT MODEL)
 *   velocity  — velocity-magnitude slice plane and streamlines (COMPUTED · VLM)
 *   forces    — lift, drag, side force, thrust, weight and resultant vectors, α / β arcs
 *               (FLIGHT MODEL)
 * Shock waves: Mach-cone half-angle μ = asin(1/M) is exact; shock placement is ILLUSTRATIVE.
 * All overlays live in the aircraft's body frame (child of the aircraft placement node).
 */
import * as THREE from 'three';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { KEY_POINTS, planform, planformPoint } from '../aircraft/geometry';
import type { SimSnapshot } from '../fdm/snapshot';
import type { Su57Model } from '../render/aircraftModel';
import type { VlmResult, Panel } from '../aero/vlm';
import { FlowField, type SectionAnalysis } from './flowField';

export type VizMode = 'normal' | 'airflow' | 'pressure' | 'velocity' | 'forces';
export type BadgeKind = 'computed' | 'model' | 'semi' | 'illustrative' | 'warning';

export const VIZ_MODES: { id: VizMode; label: string }[] = [
  { id: 'normal', label: 'Normal flight' },
  { id: 'airflow', label: 'Airflow' },
  { id: 'pressure', label: 'Pressure analysis' },
  { id: 'velocity', label: 'Velocity analysis' },
  { id: 'forces', label: 'Aerodynamic forces' },
];

export interface VizLegend {
  title: string;
  items: { label: string; kind: BadgeKind; text: string }[];
  colorbar: { label: string; min: number; max: number; scheme: 'cp' | 'speed' } | null;
}

const D2R = Math.PI / 180;

/** Diverging blue–white–red (Cp) and sequential (speed) colour maps. */
export function colorMap(t: number, scheme: 'cp' | 'speed', out = new THREE.Color()): THREE.Color {
  const x = Math.max(0, Math.min(1, t));
  if (scheme === 'cp') {
    // t = 0 → strong suction (blue), 0.5 → white, 1 → stagnation (red)
    if (x < 0.5) {
      const k = x / 0.5;
      return out.setRGB(0.12 + 0.82 * k, 0.32 + 0.62 * k, 0.78 + 0.18 * k);
    }
    const k = (x - 0.5) / 0.5;
    return out.setRGB(0.94 + 0.02 * k, 0.94 - 0.62 * k, 0.96 - 0.72 * k);
  }
  const stops = [
    [0.07, 0.12, 0.35],
    [0.1, 0.45, 0.75],
    [0.2, 0.75, 0.75],
    [0.85, 0.85, 0.35],
    [0.95, 0.45, 0.2],
  ];
  const f = x * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(f));
  const k = f - i;
  const a = stops[i], b = stops[i + 1];
  return out.setRGB(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
}

export function colorMapCss(t: number, scheme: 'cp' | 'speed'): string {
  return '#' + colorMap(t, scheme).getHexString();
}

const CP_MIN = -2.0, CP_MAX = 1.0;
const SPEED_MIN = 0.85, SPEED_MAX = 1.15;

function label(text: string, cls = 'viz-label'): CSS2DObject {
  const el = document.createElement('div');
  el.className = cls;
  el.textContent = text;
  return new CSS2DObject(el);
}

export class AeroVizManager {
  mode: VizMode = 'normal';
  readonly root = new THREE.Group();
  readonly labelRenderer: CSS2DRenderer;
  readonly flow = new FlowField();
  section: SectionAnalysis | null = null;
  sliceOrientation: 'xz' | 'xy' = 'xz';

  setSliceOrientation(o: 'xz' | 'xy'): void {
    this.sliceOrientation = o;
    this.lastStreamT = -1;
  }
  private model: Su57Model | null = null;
  private lastSolveT = -1;
  private lastStreamT = -1;
  private res: VlmResult | null = null;
  private streamGroup = new THREE.Group();
  private particles: THREE.Points;
  private particleState: { line: number; s: number }[] = [];
  private lines: { pts: Float32Array; n: number; cum: Float32Array }[] = [];
  private vortexGroup = new THREE.Group();
  private shockGroup = new THREE.Group();
  private forceGroup = new THREE.Group();
  private sliceMesh: THREE.Mesh | null = null;
  private blLine: THREE.Line | null = null;
  private arcs = new THREE.Group();
  private legendCache: VizLegend = { title: '', items: [], colorbar: null };
  private panelIndex = new Map<string, { panels: Panel[]; ni: number; nj: number }>();
  private lastSnapshot: SimSnapshot | null = null;

  constructor(parent: THREE.Object3D, viewport: HTMLElement) {
    parent.add(this.root);
    this.root.add(this.streamGroup, this.vortexGroup, this.shockGroup, this.forceGroup, this.arcs);
    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.domElement.className = 'viz-label-layer';
    viewport.appendChild(this.labelRenderer.domElement);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(600 * 3), 3));
    this.particles = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xffffff, size: 0.35, sizeAttenuation: true, transparent: true, opacity: 0.9, depthWrite: false }));
    this.particles.frustumCulled = false;
    this.root.add(this.particles);
    // Panel lookup for surface colouring.
    for (const p of this.flow.solver.lattice.panels) {
      let e = this.panelIndex.get(p.surfaceId);
      if (!e) this.panelIndex.set(p.surfaceId, (e = { panels: [], ni: 0, nj: 0 }));
      e.panels.push(p);
      e.ni = Math.max(e.ni, p.i + 1);
      e.nj = Math.max(e.nj, p.j + 1);
    }
    this.setMode('normal');
  }

  setModel(m: Su57Model): void {
    this.model = m;
  }

  setMode(m: VizMode): void {
    this.mode = m;
    this.lastSolveT = this.lastStreamT = -1;
    this.streamGroup.visible = m === 'airflow' || m === 'velocity';
    this.particles.visible = m === 'airflow';
    this.vortexGroup.visible = m === 'airflow';
    this.shockGroup.visible = m === 'airflow' || m === 'pressure';
    this.forceGroup.visible = m === 'forces';
    this.arcs.visible = m === 'forces' || m === 'airflow';
    if (this.sliceMesh) this.sliceMesh.visible = m === 'velocity';
    if (this.blLine) this.blLine.visible = m === 'pressure';
    if (m !== 'pressure') this.model?.setSurfaceColorFn(null);
    this.labelRenderer.domElement.style.display = m === 'forces' || m === 'airflow' ? '' : 'none';
    if (m === 'normal') this.clearLabels(this.root);
  }

  get legend(): VizLegend {
    return this.legendCache;
  }

  resize(w: number, h: number): void {
    this.labelRenderer.setSize(w, h);
  }

  renderLabels(scene: THREE.Scene, camera: THREE.Camera): void {
    if (this.mode === 'forces' || this.mode === 'airflow') this.labelRenderer.render(scene, camera);
  }

  /** Per-frame update. Heavy work (VLM solve, streamlines, slices) is throttled. */
  update(s: SimSnapshot, now: number, dt: number): void {
    this.lastSnapshot = s;
    if (this.mode === 'normal') return;
    const needFlow = this.mode !== 'forces';
    if (needFlow && now - this.lastSolveT > 0.25) {
      this.lastSolveT = now;
      this.res = this.flow.solve(s);
      if (this.res && this.mode === 'pressure') {
        this.section = this.flow.section(this.res, s, 0.5);
        this.applyPressure(s);
        this.buildBoundaryLayer();
      }
      if (this.res && (this.mode === 'airflow' || this.mode === 'velocity') && now - this.lastStreamT > 0.6) {
        this.lastStreamT = now;
        this.buildStreamlines(this.res);
        if (this.mode === 'airflow') this.buildVortices(s, this.res);
        if (this.mode === 'velocity') this.buildSlice(this.res);
      }
    }
    if (this.mode === 'airflow' || this.mode === 'pressure') this.buildShocks(s);
    if (this.mode === 'forces' || this.mode === 'airflow') this.buildArcs(s);
    if (this.mode === 'forces') this.buildForces(s);
    if (this.mode === 'airflow') this.animateParticles(dt, s);
    this.updateLegend(s);
  }

  // ───────────────────────────── Streamlines & particles ─────────────────────────────

  private buildStreamlines(res: VlmResult): void {
    this.disposeGroup(this.streamGroup);
    this.lines = [];
    const seeds: THREE.Vector3[] = [];
    const xs = 14;
    for (const y of [-8.5, -6.5, -4.6, -3.0, -1.6, 0, 1.6, 3.0, 4.6, 6.5, 8.5]) for (const z of [-0.9, 0.3]) seeds.push(new THREE.Vector3(xs, y, z));
    // Seeds just outboard of the wing tips show the tip-vortex induced swirl.
    for (const y of [-7.25, 7.25]) for (const z of [-0.35, 0.35]) seeds.push(new THREE.Vector3(xs, y, z));
    const col = new THREE.Color();
    for (const sd of seeds) {
      // Start upstream along the free-stream direction so lines arrive at the aircraft.
      const sl = this.flow.streamline({ x: sd.x, y: sd.y, z: sd.z + Math.tan(res.alpha) * 4 }, res, 0.6, 75, true);
      if (sl.n < 2) continue;
      const pos = sl.pts.slice(0, sl.n * 3);
      const colors = new Float32Array(sl.n * 3);
      const cum = new Float32Array(sl.n);
      for (let i = 0; i < sl.n; i++) {
        colorMap((sl.speed[i] - SPEED_MIN) / (SPEED_MAX - SPEED_MIN), 'speed', col);
        colors.set([col.r, col.g, col.b], i * 3);
        if (i > 0) cum[i] = cum[i - 1] + Math.hypot(pos[i * 3] - pos[i * 3 - 3], pos[i * 3 + 1] - pos[i * 3 - 2], pos[i * 3 + 2] - pos[i * 3 - 1]);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 }));
      line.frustumCulled = false;
      this.streamGroup.add(line);
      this.lines.push({ pts: pos, n: sl.n, cum });
    }
    this.particleState = [];
    this.lines.forEach((l, i) => {
      const total = l.cum[l.n - 1];
      for (let k = 0; k < 8; k++) this.particleState.push({ line: i, s: (total * k) / 8 });
    });
  }

  private animateParticles(dt: number, s: SimSnapshot): void {
    const attr = this.particles.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    // Tracer speed: real time scaled down so the motion is readable (V × 0.15 m/s).
    const adv = Math.max(s.tas, 30) * 0.15 * dt;
    let k = 0;
    for (const p of this.particleState) {
      const l = this.lines[p.line];
      if (!l || k >= 600) continue;
      const total = l.cum[l.n - 1];
      p.s = (p.s + adv) % total;
      let i = 1;
      while (i < l.n - 1 && l.cum[i] < p.s) i++;
      const t = (p.s - l.cum[i - 1]) / Math.max(l.cum[i] - l.cum[i - 1], 1e-6);
      arr[k * 3] = l.pts[(i - 1) * 3] + (l.pts[i * 3] - l.pts[(i - 1) * 3]) * t;
      arr[k * 3 + 1] = l.pts[(i - 1) * 3 + 1] + (l.pts[i * 3 + 1] - l.pts[(i - 1) * 3 + 1]) * t;
      arr[k * 3 + 2] = l.pts[(i - 1) * 3 + 2] + (l.pts[i * 3 + 2] - l.pts[(i - 1) * 3 + 2]) * t;
      k++;
    }
    this.particles.geometry.setDrawRange(0, k);
    attr.needsUpdate = true;
  }

  // ───────────────────────────── Vortices ─────────────────────────────

  private buildVortices(s: SimSnapshot, res: VlmResult): void {
    this.disposeGroup(this.vortexGroup);
    const dir = new THREE.Vector3(-Math.cos(s.alpha) * Math.cos(s.beta), -Math.sin(s.beta), -Math.sin(s.alpha) * Math.cos(s.beta)).normalize();
    // Tip-vortex strength proxy: circulation of the outermost wing strips (VLM).
    const tip = (id: string) => {
      const l = res.spanLoad.find((x) => x.surfaceId === id);
      if (!l || l.ccl.length === 0) return 0;
      return Math.abs(l.ccl[Math.max(0, l.ccl.length - 3)]);
    };
    for (const side of ['L', 'R'] as const) {
      const wp = planform(`wing_${side}`);
      const strength = Math.min(1, tip(`wing_${side}`) * 4);
      if (strength < 0.02) continue;
      const start = new THREE.Vector3(wp.tipTE.x, wp.tipTE.y, wp.tipTE.z);
      const pts: THREE.Vector3[] = [];
      const sense = side === 'R' ? 1 : -1;
      const perp1 = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
      const perp2 = dir.clone().cross(perp1).normalize();
      for (let i = 0; i <= 260; i++) {
        const d = i * 0.18;
        const r = 0.25 + 0.35 * Math.min(1, d / 12);
        const th = sense * d * 1.1;
        // Core drifts inboard and down (illustrative roll-up).
        const core = start.clone().addScaledVector(dir, d).add(new THREE.Vector3(0, -sense * Math.min(0.9, d * 0.02), Math.min(1.2, d * 0.025)));
        pts.push(core.addScaledVector(perp1, Math.cos(th) * r).addScaledVector(perp2, Math.sin(th) * r));
      }
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      this.vortexGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xb48cf2, transparent: true, opacity: 0.25 + 0.65 * strength })));
    }
    // LEVCON / LERX vortices (illustrative) above ~8° α, with breakdown moving forward with α.
    const a = s.alpha / D2R;
    if (a > 8) {
      const burst = Math.max(0.12, Math.min(1, 1 - (a - 18) / 24));
      for (const side of ['L', 'R'] as const) {
        const lc = planform(`levcon_${side}`);
        const wp = planform(`wing_${side}`);
        const p0 = new THREE.Vector3(lc.rootLE.x, lc.rootLE.y, lc.rootLE.z - 0.2);
        const p1 = new THREE.Vector3((wp.tipLE.x + wp.tipTE.x) / 2, wp.tipLE.y * 0.82, wp.tipLE.z - 0.5);
        const axis = p1.clone().sub(p0);
        const len = axis.length();
        axis.normalize();
        const n1 = new THREE.Vector3(0, 0, 1).cross(axis).normalize();
        const n2 = axis.clone().cross(n1).normalize();
        const pts: THREE.Vector3[] = [];
        const sense = side === 'R' ? 1 : -1;
        for (let i = 0; i <= 220; i++) {
          const f = i / 220;
          if (f > burst) break;
          const r = 0.1 + 0.45 * f;
          const th = sense * f * 34;
          pts.push(p0.clone().addScaledVector(axis, f * len).addScaledVector(n1, Math.cos(th) * r).addScaledVector(n2, Math.sin(th) * r - 0.15 * f));
        }
        if (pts.length > 1) {
          const g = new THREE.BufferGeometry().setFromPoints(pts);
          this.vortexGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xf08bb8, transparent: true, opacity: 0.85 })));
        }
        if (burst < 1) {
          // Burst region: scattered points (turbulent, illustrative).
          const bp: number[] = [];
          let seed = side === 'R' ? 3 : 7;
          const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
          for (let i = 0; i < 160; i++) {
            const f = burst + (1 - burst) * (i / 160);
            const c = p0.clone().addScaledVector(axis, f * len);
            const spread = 0.4 + 1.6 * (f - burst);
            bp.push(c.x + rnd() * spread, c.y + rnd() * spread, c.z - 0.2 + rnd() * spread * 0.7);
          }
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
          this.vortexGroup.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xf08bb8, size: 0.12, transparent: true, opacity: 0.6, depthWrite: false })));
          const lb = label('vortex breakdown', 'viz-label viz-label--small');
          lb.position.copy(p0.clone().addScaledVector(axis, burst * len)).add(new THREE.Vector3(0, 0, -0.8));
          this.vortexGroup.add(lb);
        }
      }
    }
  }

  // ───────────────────────────── Shocks ─────────────────────────────

  private buildShocks(s: SimSnapshot): void {
    this.disposeGroup(this.shockGroup);
    const M = s.mach;
    const dir = new THREE.Vector3(-Math.cos(s.alpha) * Math.cos(s.beta), -Math.sin(s.beta), -Math.sin(s.alpha) * Math.cos(s.beta)).normalize();
    if (M >= 1.0) {
      const mu = Math.asin(1 / M);
      const mk = (apex: THREE.Vector3, len: number, color: number, opacity: number) => {
        const g = new THREE.ConeGeometry(len * Math.tan(mu), len, 48, 1, true);
        g.translate(0, -len / 2, 0); // apex at origin, opening toward −y
        const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, wireframe: false }));
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
        mesh.position.copy(apex);
        const wire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.ConeGeometry(len * Math.tan(mu), len, 24, 1, true).translate(0, -len / 2, 0), 1), new THREE.LineBasicMaterial({ color, transparent: true, opacity: opacity * 2.2 }));
        wire.quaternion.copy(mesh.quaternion);
        wire.position.copy(apex);
        this.shockGroup.add(mesh, wire);
      };
      const nose = KEY_POINTS.noseTip;
      mk(new THREE.Vector3(nose.x, nose.y, nose.z), 70, 0x9fd8ff, 0.1);
      const tail = KEY_POINTS.tailStingTip;
      mk(new THREE.Vector3(tail.x, tail.y, tail.z), 45, 0xffd28a, 0.07);
      const lb = label(`Mach cone μ = ${(mu / D2R).toFixed(1)}° (exact) · shape illustrative`, 'viz-label viz-label--small');
      lb.position.set(nose.x - 25, nose.y + 25 * Math.tan(mu) + 1, nose.z);
      this.shockGroup.add(lb);
    } else if (M > 0.82) {
      // Transonic normal shock on the wing upper surfaces (position illustrative).
      const xs = 0.35 + 0.5 * Math.min(1, (M - 0.82) / 0.18);
      for (const side of ['L', 'R'] as const) {
        const wp = planform(`wing_${side}`);
        const a = planformPoint(wp, 0.05, xs), b = planformPoint(wp, 0.92, xs);
        const h = 0.25 + 1.2 * ((M - 0.82) / 0.18);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([a.x, a.y, a.z, b.x, b.y, b.z, b.x, b.y, b.z - h, a.x, a.y, a.z - h], 3));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        this.shockGroup.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })));
      }
    }
  }

  // ───────────────────────────── Pressure ─────────────────────────────

  private panelAt(surfaceId: string, eta: number, xi: number): Panel | null {
    const e = this.panelIndex.get(surfaceId);
    if (!e) return null;
    let best: Panel | null = null, bd = Infinity;
    for (const p of e.panels) {
      const d = (p.eta - eta) ** 2 + (p.xi - xi) ** 2 * 0.6;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  private applyPressure(s: SimSnapshot): void {
    const res = this.res;
    if (!res || !this.model) return;
    const sepUpper = this.section?.bl.upper.separationXc ?? null;
    const sigma = s.stallBlend;
    const col = new THREE.Color();
    const sepColor = new THREE.Color(0x6b2a7a);
    this.model.setSurfaceColorFn((id, eta, xi, upper) => {
      const p = this.panelAt(id, eta, xi);
      if (!p) return null;
      const dcp = res.dCp[p.index];
      const cp = upper ? -0.5 * dcp : 0.5 * dcp;
      colorMap((cp - CP_MIN) / (CP_MAX - CP_MIN), 'cp', col);
      if (upper && id.startsWith('wing')) {
        const sepFrac = sigma > 0.25 ? Math.min(1, sigma) : 0;
        const bySection = sepUpper !== null && xi > sepUpper ? 0.55 : 0;
        const m = Math.max(sepFrac, bySection);
        if (m > 0) col.lerp(sepColor, m * 0.75);
      }
      return col.clone();
    });
  }

  private buildBoundaryLayer(): void {
    if (this.blLine) {
      this.blLine.geometry.dispose();
      this.root.remove(this.blLine);
      this.blLine = null;
    }
    const sec = this.section;
    if (!sec) return;
    const wp = planform('wing_R');
    const up = sec.bl.upper;
    const pts: THREE.Vector3[] = [];
    const EXAG = 100;
    for (let i = 0; i < up.xc.length; i++) {
      const xc = up.xc[i];
      if (xc < 0 || xc > 1) continue;
      const p = planformPoint(wp, sec.eta, xc);
      pts.push(new THREE.Vector3(p.x, p.y, p.z - 0.05 - up.deltaStar[i] * EXAG));
    }
    if (pts.length < 2) return;
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    this.blLine = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x7cfcb0 }));
    this.blLine.visible = this.mode === 'pressure';
    this.root.add(this.blLine);
  }

  // ───────────────────────────── Velocity slice ─────────────────────────────

  private buildSlice(res: VlmResult): void {
    const orient = this.sliceOrientation;
    const f = orient === 'xz' ? this.flow.slice(res, 'xz', 4.0, 96, 40, -18, 16, -6, 6) : this.flow.slice(res, 'xy', 0.9, 96, 64, -18, 16, -10, 10);
    const data = new Uint8Array(f.nx * f.ny * 4);
    const col = new THREE.Color();
    for (let j = 0; j < f.ny; j++)
      for (let i = 0; i < f.nx; i++) {
        const v = f.speed[j * f.nx + i];
        colorMap((v - SPEED_MIN) / (SPEED_MAX - SPEED_MIN), 'speed', col);
        // DataTexture rows run bottom → top; slice rows run c0 → c1.
        const k = (j * f.nx + (f.nx - 1 - i)) * 4;
        data[k] = col.r * 255; data[k + 1] = col.g * 255; data[k + 2] = col.b * 255; data[k + 3] = 215;
      }
    const tex = new THREE.DataTexture(data, f.nx, f.ny, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    if (this.sliceMesh) {
      (this.sliceMesh.material as THREE.MeshBasicMaterial).map?.dispose();
      this.sliceMesh.geometry.dispose();
      this.root.remove(this.sliceMesh);
    }
    // Plane in body axes: local u → body −x (so texture left = aft), v → body z or y.
    const w = f.x1 - f.x0, h = f.c1 - f.c0;
    const g = new THREE.PlaneGeometry(w, h);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    const cx = (f.x0 + f.x1) / 2, cc = (f.c0 + f.c1) / 2;
    if (orient === 'xz') {
      // Plane spanning body x (texture u, reversed) and body z (texture v) at y = 4.
      m.matrixAutoUpdate = false;
      m.matrix.makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)).setPosition(cx, 4.0, cc);
    } else {
      m.matrixAutoUpdate = false;
      m.matrix.makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1)).setPosition(cx, cc, 0.9);
    }
    m.renderOrder = 2;
    this.sliceMesh = m;
    this.root.add(m);
  }

  // ───────────────────────────── Forces & angles ─────────────────────────────

  private buildArcs(s: SimSnapshot): void {
    this.disposeGroup(this.arcs);
    const R = 11;
    const a = s.alpha;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const t = (a * i) / 40;
      pts.push(new THREE.Vector3(R * Math.cos(t), 0, R * Math.sin(t)));
    }
    const arc = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xe8b33f }));
    const xAxis = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(R + 3, 0, 0)]), new THREE.LineDashedMaterial({ color: 0x8d9aa7, dashSize: 0.6, gapSize: 0.4 }));
    xAxis.computeLineDistances();
    const vdir = new THREE.Vector3(Math.cos(a) * Math.cos(s.beta), Math.sin(s.beta), Math.sin(a) * Math.cos(s.beta));
    const vel = new THREE.ArrowHelper(vdir, new THREE.Vector3(0, 0, 0), R + 5, 0x46c2e8, 1.2, 0.6);
    const lb = label(`α ${(a / D2R).toFixed(1)}°   β ${(s.beta / D2R).toFixed(1)}°`);
    lb.position.set(R * Math.cos(a / 2) + 1, 0, R * Math.sin(a / 2));
    const lv = label('relative wind', 'viz-label viz-label--small');
    lv.position.copy(vdir.clone().multiplyScalar(R + 6.5));
    this.arcs.add(arc, xAxis, vel, lb, lv);
  }

  private buildForces(s: SimSnapshot): void {
    this.disposeGroup(this.forceGroup);
    const W = s.weight;
    const scale = 9 / Math.max(W, 1); // weight arrow = 9 m
    const a = s.alpha, b = s.beta;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    const xw = new THREE.Vector3(ca * cb, sb, sa * cb);
    const yw = new THREE.Vector3(-ca * sb, cb, -sa * sb);
    const zw = new THREE.Vector3(-sa, 0, ca);
    const origin = new THREE.Vector3(0, 0, 0);
    const arrow = (v: THREE.Vector3, color: number, text: string, at = origin) => {
      // Lengths are capped at 16 m so very large forces stay on screen (labels carry true values).
      if (v.length() > 16) v.setLength(16);
      const len = v.length();
      if (len < 0.15) return;
      const ar = new THREE.ArrowHelper(v.clone().normalize(), at, len, color, Math.min(1.6, len * 0.25), Math.min(0.8, len * 0.12));
      (ar.line.material as THREE.LineBasicMaterial).linewidth = 2;
      this.forceGroup.add(ar);
      const lb = label(text);
      lb.position.copy(at).addScaledVector(v, 1.08);
      this.forceGroup.add(lb);
    };
    const kN = (x: number) => `${(x / 1000).toFixed(1)} kN`;
    arrow(zw.clone().multiplyScalar(-s.lift * scale), 0x4fbf7a, `Lift ${kN(s.lift)}`);
    arrow(xw.clone().multiplyScalar(-s.drag * scale * 2), 0xec5b4f, `Drag ${kN(s.drag)} (×2)`);
    if (Math.abs(s.sideForce) > 200) arrow(yw.clone().multiplyScalar(s.sideForce * scale * 2), 0xe8b33f, `Side ${kN(s.sideForce)} (×2)`);
    const g = s.forceGravityBody;
    arrow(new THREE.Vector3(g.x, g.y, g.z).multiplyScalar(scale), 0xe3e9ef, `Weight ${kN(W)}`);
    // Thrust per engine at the nozzles (direction of the vectored thrust).
    s.engines.forEach((e, i) => {
      const n = i === 0 ? KEY_POINTS.nozzleL : KEY_POINTS.nozzleR;
      const cp = Math.cos(e.tvcPitch), sp = Math.sin(e.tvcPitch), cy = Math.cos(e.tvcYaw), sy = Math.sin(e.tvcYaw);
      const d = new THREE.Vector3(cp * cy, -sy, sp * cy).multiplyScalar(Math.max(e.thrust, 0) * scale);
      arrow(d, 0xc58cf2, `T${e.id} ${kN(e.thrust)}`, new THREE.Vector3(n.x, n.y, n.z).add(d.clone().multiplyScalar(-1)));
    });
    const fa = s.forceAeroBody, ft = s.forceThrustBody, fg = s.forceGearBody;
    const tot = new THREE.Vector3(fa.x + ft.x + fg.x + g.x, fa.y + ft.y + fg.y + g.y, fa.z + ft.z + fg.z + g.z);
    arrow(tot.multiplyScalar(scale), 0x46c2e8, `Resultant ${kN(tot.length() / scale)} (n = ${s.nz.toFixed(2)} g)`, new THREE.Vector3(0, 0, -1.2));
    const info = label(`CL ${s.CL.toFixed(3)}  CD ${s.CD.toFixed(4)}  L/D ${s.liftToDrag.toFixed(1)}  Cm ${s.Cm.toFixed(4)}  q̄ ${(s.qbar / 1000).toFixed(1)} kPa`, 'viz-label viz-label--info');
    info.position.set(-6, 0, -5.5);
    this.forceGroup.add(info);
  }

  // ───────────────────────────── Legend ─────────────────────────────

  private updateLegend(s: SimSnapshot): void {
    const items: VizLegend['items'] = [];
    const alphaDeg = s.alpha / D2R;
    const vlmWarn = () => {
      if (Math.abs(alphaDeg) > 15) items.push({ label: 'Validity', kind: 'warning', text: `α = ${alphaDeg.toFixed(0)}°: linear VLM is not valid beyond ≈15° (separated / vortex flow) — shown for reference only` });
      if (s.mach > 0.85) items.push({ label: 'Validity', kind: 'warning', text: `M ${s.mach.toFixed(2)}: Prandtl–Glauert correction clamped at M 0.85; transonic/supersonic flow not computed` });
      if (!this.res) items.push({ label: 'Status', kind: 'warning', text: 'Factorising the vortex-lattice influence matrix…' });
    };
    let colorbar: VizLegend['colorbar'] = null;
    let title = '';
    switch (this.mode) {
      case 'airflow':
        title = 'Airflow';
        items.push({ label: 'Streamlines', kind: 'computed', text: 'COMPUTED · VLM potential flow (inviscid, lifting surfaces only, no fuselage)' });
        items.push({ label: 'Tip vortices', kind: 'illustrative', text: 'Strength from VLM circulation; roll-up geometry ILLUSTRATIVE' });
        items.push({ label: 'LEVCON vortices', kind: 'illustrative', text: 'ILLUSTRATIVE — breakdown position scaled with α' });
        if (s.mach > 0.82) items.push({ label: 'Shocks', kind: 'illustrative', text: s.mach >= 1 ? 'Mach angle exact (μ = asin 1/M); shock shape ILLUSTRATIVE' : 'Transonic upper-surface shock position ILLUSTRATIVE' });
        vlmWarn();
        colorbar = { label: '|V| / V∞', min: SPEED_MIN, max: SPEED_MAX, scheme: 'speed' };
        break;
      case 'pressure':
        title = 'Pressure analysis';
        items.push({ label: 'Surface ΔCp', kind: 'computed', text: 'COMPUTED · VLM lifting pressure; upper/lower split ±ΔCp/2 (thin-surface assumption)' });
        items.push({ label: 'Boundary layer', kind: 'computed', text: 'COMPUTED · 2-D panel method + Thwaites/Head integral BL at mid-span (δ* ×100, uncoupled)' });
        items.push({ label: 'Separation', kind: 'model', text: 'Purple tint: separated flow from the BL solution and the flight model’s separation blend σ' });
        items.push({ label: 'Fuselage', kind: 'warning', text: 'Fuselage pressures are not computed (VLM models lifting surfaces only)' });
        vlmWarn();
        colorbar = { label: 'Cp', min: CP_MIN, max: CP_MAX, scheme: 'cp' };
        break;
      case 'velocity':
        title = 'Velocity analysis';
        items.push({ label: 'Slice', kind: 'computed', text: `COMPUTED · VLM |V|/V∞ on the ${this.sliceOrientation === 'xz' ? 'vertical plane at y = 4 m (right wing)' : 'horizontal plane 0.9 m below the wing'}; core radius 0.35 m` });
        items.push({ label: 'Streamlines', kind: 'computed', text: 'COMPUTED · VLM potential flow' });
        vlmWarn();
        colorbar = { label: '|V| / V∞', min: SPEED_MIN, max: SPEED_MAX, scheme: 'speed' };
        break;
      case 'forces':
        title = 'Aerodynamic force analysis';
        items.push({ label: 'Vectors', kind: 'model', text: 'FLIGHT MODEL — forces actually applied in the 6-DOF equations (drag & side force drawn ×2; arrows capped at 16 m)' });
        items.push({ label: 'Angles', kind: 'model', text: 'α and β from the air-relative velocity (wind + turbulence included)' });
        break;
      default:
        title = 'Normal flight';
    }
    this.legendCache = { title, items, colorbar };
  }

  // ───────────────────────────── Utilities ─────────────────────────────

  private clearLabels(o: THREE.Object3D): void {
    o.traverse((c) => {
      if (c instanceof CSS2DObject) c.element.remove();
    });
  }

  private disposeGroup(g: THREE.Group): void {
    for (const c of [...g.children]) {
      c.traverse((x) => {
        if (x instanceof CSS2DObject) x.element.remove();
        const m = x as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((mm) => mm.dispose());
        else mat?.dispose();
      });
      g.remove(c);
    }
  }

  get snapshot(): SimSnapshot | null {
    return this.lastSnapshot;
  }
}
