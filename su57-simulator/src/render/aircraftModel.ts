/**
 * MODULE 1 — RENDERING: procedural Su-57 3-D model.
 *
 * Built entirely from the geometry module (`src/aircraft/geometry.ts` for lifting surfaces, hinge
 * lines, gear and nozzle positions; `src/aircraft/fuselageGeometry.ts` for body lofts), so what is
 * drawn matches what the flight model uses. Meshes are authored in BODY axes (x fwd, y right,
 * z down, metres, origin at the CG reference point); place `root` with the attitude helpers in
 * `src/render/frames.ts`.
 *
 * Per-surface deflection sign conventions accepted by `update()` (radians, from SurfaceSnapshot):
 *   stabilators, ailerons, flaperons : + trailing edge down
 *   leading-edge flaps                : + leading edge down
 *   LEVCONs                           : + leading edge up
 *   fins (all-moving vertical tails)  : + trailing edge left
 * Nozzles: `tvcPitch` + = nose-up (exhaust deflected up), `tvcYaw` + = nose-right (exhaust right).
 */
import * as THREE from 'three';
import type { Vec3 } from '../core/math';
import {
  ALL_MOVING_LIMITS,
  CONTROL_SURFACES,
  FIN_CANT,
  GEAR,
  KEY_POINTS,
  REFERENCE,
  designToBody,
  planform,
  planformArea,
  planformPoint,
  type ControlSurfaceDef,
  type GearLegDef,
  type Provenance,
  type SurfacePlanform,
} from '../aircraft/geometry';
import {
  COCKPIT,
  ENGINE_CORE,
  FUSELAGE,
  GEAR_BAYS,
  IRST,
  NACELLE,
  NOZZLE,
  PITOTS,
  TAIL_BOOM,
  TAIL_STING,
  fuselageLowerZ,
  fuselageSection,
  fuselageStations,
  fuselageUpperZ,
  nacelleRakeOffset,
  nacelleRingPoint,
  nacelleSection,
  type BodyOfRevolution,
} from '../aircraft/fuselageGeometry';
import type { EngineSnapshot, SurfaceSnapshot } from '../fdm/snapshot';
import {
  MeshAccumulator,
  buildAirfoilPatch,
  chordAt,
  countTriangles,
  cylinderBetween,
  linspace,
  planformNormal,
  tubeThrough,
  wheelGeometries,
} from './meshUtils';

export type ComponentCategory =
  | 'fuselage'
  | 'wing'
  | 'control'
  | 'tail'
  | 'propulsion'
  | 'gear'
  | 'cockpit'
  | 'sensor';

export interface ComponentInfo {
  id: string;
  name: string;
  category: ComponentCategory;
  description: string;
  aeroRole: string;
  specs: { label: string; value: string; tag: Provenance }[];
}

/** Skin mesh of a lifting surface with per-vertex planform coordinates (for pressure maps). */
export interface SurfaceMeshInfo {
  mesh: THREE.Mesh;
  planformId: string;
  eta: Float32Array; // spanwise fraction 0 (root) … 1 (tip), clamped
  xi: Float32Array; // chordwise fraction 0 (LE) … 1 (TE)
  upper: Uint8Array; // 1 = upper side (top surface; outboard side for fins)
}

export type RenderMode = 'solid' | 'wireframe' | 'xray';
export type SurfaceColorFn = (planformId: string, eta: number, xi: number, upper: boolean) => THREE.Color | null;

interface CompRecord {
  info: ComponentInfo;
  group: THREE.Group;
  explode: THREE.Vector3;
  meshes: THREE.Mesh[];
}

interface HingeRecord {
  pivot: THREE.Group;
  axis: THREE.Vector3;
  sign: number;
  min: number;
  max: number;
  value: number;
}

interface NozzleRecord {
  id: 'L' | 'R';
  pivot: THREE.Group;
  outer: THREE.BufferGeometry;
  inner: THREE.BufferGeometry;
  glowGroup: THREE.Group;
  glowOuter: THREE.Mesh;
  glowInner: THREE.Mesh;
  glowDisc: THREE.Mesh;
  length: number;
  exitR: number;
}

interface MeshOpts {
  internal?: boolean;
  planformId?: string;
  glow?: boolean;
  noPick?: boolean;
  noShadow?: boolean;
  renderOrder?: number;
}

type Materials = ReturnType<typeof createMaterials>;

const DEG = Math.PI / 180;
const SKIN_KEYS = ['eta', 'xi', 'upper'];
const UP: Vec3 = { x: 0, y: 0, z: -1 };

const bv = (X: number, Y: number, Z: number): Vec3 => designToBody(X, Y, Z);
const v3 = (p: Vec3): THREE.Vector3 => new THREE.Vector3(p.x, p.y, p.z);
const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
const fmt = (x: number, d = 1): string => x.toFixed(d);

function createMaterials() {
  const std = (color: number, roughness: number, metalness: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  return {
    skinUpper: std(0x6c7a87, 0.64, 0.18),
    skinLower: std(0x9aa3ab, 0.6, 0.15),
    edge: std(0x56616b, 0.58, 0.2),
    radome: std(0x4b545c, 0.55, 0.12),
    door: std(0x959ea6, 0.6, 0.15, { side: THREE.DoubleSide }),
    glass: std(0xc9ad62, 0.06, 0.55, {
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    frame: std(0x2b3136, 0.5, 0.35),
    nozzleOuter: std(0x7b756d, 0.42, 0.75, { flatShading: true }),
    nozzleInner: std(0x3a3532, 0.62, 0.5, { flatShading: true, side: THREE.DoubleSide }),
    duct: std(0x121518, 0.9, 0.05),
    compressor: std(0x34383c, 0.45, 0.65),
    engine: std(0x5d5952, 0.48, 0.7),
    engineHot: std(0x4a3f38, 0.5, 0.65),
    tyre: std(0x1c1c1d, 0.92, 0.0),
    hub: std(0x7c838a, 0.45, 0.5),
    strut: std(0xd0d5da, 0.22, 0.88),
    gearLeg: std(0x8c939a, 0.5, 0.4),
    bay: std(0x1e2327, 0.85, 0.1, { side: THREE.DoubleSide }),
    cockpit: std(0x2a2f34, 0.82, 0.08, { side: THREE.DoubleSide }),
    seat: std(0x37342f, 0.85, 0.05),
    panel: std(0x1d2125, 0.8, 0.1),
    mfd: new THREE.MeshBasicMaterial({ color: 0x070a0c }),
    hudGlass: std(0x8fffc0, 0.05, 0.2, { transparent: true, opacity: 0.09, depthWrite: false, side: THREE.DoubleSide }),
    irst: std(0x18232a, 0.12, 0.85),
    navRed: new THREE.MeshBasicMaterial({ color: 0xff3b30 }),
    navGreen: new THREE.MeshBasicMaterial({ color: 0x34e070 }),
    light: new THREE.MeshBasicMaterial({ color: 0xf4f1e0 }),
    abOuter: new THREE.MeshBasicMaterial({
      color: 0xff5e1a,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    abInner: new THREE.MeshBasicMaterial({
      color: 0xffb35a,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    abDisc: new THREE.MeshBasicMaterial({
      color: 0xff9a40,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    // Mode materials
    wire: new THREE.MeshBasicMaterial({ color: 0x46c2e8, wireframe: true, transparent: true, opacity: 0.55 }),
    wireInternal: new THREE.MeshBasicMaterial({ color: 0x5d7f91, wireframe: true, transparent: true, opacity: 0.28 }),
    xray: std(0xa9c9d9, 0.5, 0.0, { transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide }),
    pressure: std(0xffffff, 0.7, 0.0, { vertexColors: true }),
  };
}

export class Su57Model {
  readonly root = new THREE.Group();
  readonly components: ComponentInfo[] = [];
  /** Pilot eye point in body axes (for the cockpit camera). */
  readonly pilotEye: THREE.Vector3;
  /** Total triangles (all parts, gear included). */
  readonly triangleCount: number;

  private readonly quality: 'high' | 'low';
  private readonly mats: Materials;
  private readonly comps = new Map<string, CompRecord>();
  private readonly hinges = new Map<string, HingeRecord>();
  private readonly meshes: THREE.Mesh[] = [];
  private readonly skins: SurfaceMeshInfo[] = [];
  private readonly gearLegs: { pivot: THREE.Group; stow: THREE.Quaternion; base: THREE.Vector3; lift: number }[] = [];
  private readonly gearDoors: { pivot: THREE.Group; axis: THREE.Vector3; angle: number }[] = [];
  private readonly bayWells: THREE.Mesh[] = [];
  private readonly nozzles: NozzleRecord[] = [];
  private readonly mfdMeshes: THREE.Mesh[] = [];
  private readonly highlightCache = new Map<THREE.Material, THREE.Material>();
  private readonly ownedExtraMaterials: THREE.Material[] = [];
  private mode: RenderMode = 'solid';
  private highlightId: string | null = null;
  private colorFn: SurfaceColorFn | null = null;
  private time = 0;
  private gearValue = -1;
  private readonly identityQ = new THREE.Quaternion();

  constructor(opts: { quality?: 'high' | 'low' } = {}) {
    this.quality = opts.quality ?? 'high';
    this.mats = createMaterials();
    this.root.name = 'Su57Model';
    this.pilotEye = v3(KEY_POINTS.pilotEye);

    this.buildFuselage();
    this.buildCanopyAndCockpit();
    this.buildSensors();
    this.buildWing('R');
    this.buildWing('L');
    for (const side of ['R', 'L'] as const) {
      this.buildLevcon(side);
      this.buildStabilator(side);
      this.buildFin(side);
      this.buildNacelle(side);
      this.buildEngine(side);
      this.buildNozzle(side);
    }
    this.buildTailSting();
    this.buildGear();

    this.triangleCount = countTriangles(this.root);
    this.applyMaterials();
    this.setGear(1);
    this.updateGlow();
  }

  // ───────────────────────────── Public API ─────────────────────────────

  update(state: { surfaces: SurfaceSnapshot; engines: [EngineSnapshot, EngineSnapshot] }, dt: number): void {
    this.time += Math.max(0, dt);
    const s = state.surfaces;
    this.setHinge('levcon_L', s.levconL);
    this.setHinge('levcon_R', s.levconR);
    this.setHinge('stab_L', s.stabL);
    this.setHinge('stab_R', s.stabR);
    this.setHinge('fin_L', s.finL);
    this.setHinge('fin_R', s.finR);
    this.setHinge('lef_L', s.lefL);
    this.setHinge('lef_R', s.lefR);
    this.setHinge('flaperon_L', s.flaperonL);
    this.setHinge('flaperon_R', s.flaperonR);
    this.setHinge('aileron_L', s.aileronL);
    this.setHinge('aileron_R', s.aileronR);
    this.setGear(s.gear);
    for (const e of state.engines) this.setNozzle(e);
    this.updateGlow(state.engines);
  }

  setRenderMode(mode: 'solid' | 'wireframe' | 'xray'): void {
    this.mode = mode;
    this.applyMaterials();
    this.updateGlowVisibility();
  }

  setHighlight(id: string | null): void {
    this.highlightId = id && this.comps.has(id) ? id : null;
    this.applyMaterials();
  }

  pick(raycaster: THREE.Raycaster): string | null {
    const hits = raycaster.intersectObject(this.root, true);
    for (const h of hits) {
      const o = h.object;
      if (o.userData.noPick || o.userData.glow) continue;
      if (!isVisibleInHierarchy(o)) continue;
      let p: THREE.Object3D | null = o;
      while (p && !p.userData.componentId) p = p.parent;
      if (p) return p.userData.componentId as string;
    }
    return null;
  }

  setExploded(f: number): void {
    const k = clamp(f, 0, 1);
    for (const c of this.comps.values()) c.group.position.copy(c.explode).multiplyScalar(k);
  }

  getComponentObject(id: string): THREE.Object3D | undefined {
    return this.comps.get(id)?.group;
  }

  getSurfaceMeshes(): SurfaceMeshInfo[] {
    return this.skins;
  }

  /**
   * Vertex-colour override for lifting-surface skins (pressure maps). Colours are evaluated
   * immediately; call again (same or new function) whenever the underlying field changes.
   * `null` restores the normal materials.
   */
  setSurfaceColorFn(fn: SurfaceColorFn | null): void {
    this.colorFn = fn;
    if (fn) {
      const fallback = new THREE.Color(0x8a939b);
      for (const s of this.skins) {
        const g = s.mesh.geometry;
        let col = g.getAttribute('color') as THREE.BufferAttribute | undefined;
        if (!col) {
          col = new THREE.Float32BufferAttribute(new Float32Array(s.eta.length * 3), 3);
          g.setAttribute('color', col);
        }
        const arr = col.array as Float32Array;
        for (let i = 0; i < s.eta.length; i++) {
          const c = fn(s.planformId, s.eta[i], s.xi[i], s.upper[i] === 1) ?? fallback;
          arr[i * 3] = c.r;
          arr[i * 3 + 1] = c.g;
          arr[i * 3 + 2] = c.b;
        }
        col.needsUpdate = true;
      }
    }
    this.applyMaterials();
  }

  setMfdTextures(textures: THREE.Texture[]): void {
    this.mfdMeshes.forEach((m, i) => {
      const tex = textures[i];
      const old = m.userData.base as THREE.Material;
      if (old !== this.mats.mfd && this.ownedExtraMaterials.includes(old)) {
        old.dispose();
        this.ownedExtraMaterials.splice(this.ownedExtraMaterials.indexOf(old), 1);
      }
      if (tex) {
        const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
        this.ownedExtraMaterials.push(mat);
        m.userData.base = mat;
      } else {
        m.userData.base = this.mats.mfd;
      }
    });
    this.highlightCache.forEach((m) => m.dispose());
    this.highlightCache.clear();
    this.applyMaterials();
  }

  dispose(): void {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    Object.values(this.mats).forEach((m) => (m as THREE.Material).dispose());
    this.highlightCache.forEach((m) => m.dispose());
    this.ownedExtraMaterials.forEach((m) => m.dispose());
    this.highlightCache.clear();
    this.root.removeFromParent();
  }

  // ───────────────────────────── Materials ─────────────────────────────

  private applyMaterials(): void {
    for (const m of this.meshes) {
      const ud = m.userData;
      if (ud.glow) continue;
      let mat = ud.base as THREE.Material;
      if (this.mode === 'wireframe') mat = ud.internal ? this.mats.wireInternal : this.mats.wire;
      else if (this.colorFn && ud.planformId) mat = this.mats.pressure;
      else if (this.mode === 'xray' && !ud.internal) mat = this.mats.xray;
      if (this.highlightId && ud.componentId === this.highlightId) mat = this.highlighted(mat);
      m.material = mat;
      m.castShadow = this.mode === 'solid' && !ud.noShadow;
    }
  }

  private highlighted(mat: THREE.Material): THREE.Material {
    let h = this.highlightCache.get(mat);
    if (!h) {
      h = mat.clone();
      const std = h as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) {
        std.emissive = new THREE.Color(0x2aa3d6);
        std.emissiveIntensity = 0.85;
        if (std.transparent) std.opacity = Math.max(std.opacity, 0.45);
      } else {
        (h as THREE.MeshBasicMaterial).color = new THREE.Color(0xffc35a);
        (h as THREE.MeshBasicMaterial).opacity = 0.95;
      }
      this.highlightCache.set(mat, h);
    }
    return h;
  }

  // ───────────────────────────── Builders: infrastructure ─────────────────────────────

  private makeComp(
    id: string,
    name: string,
    category: ComponentCategory,
    description: string,
    aeroRole: string,
    specs: ComponentInfo['specs'],
    explode: [number, number, number] = [0, 0, 0],
    parent: THREE.Object3D = this.root,
  ): CompRecord {
    const group = new THREE.Group();
    group.name = id;
    group.userData.componentId = id;
    parent.add(group);
    const info: ComponentInfo = { id, name, category, description, aeroRole, specs };
    const rec: CompRecord = { info, group, explode: new THREE.Vector3(...explode), meshes: [] };
    this.comps.set(id, rec);
    this.components.push(info);
    return rec;
  }

  private addMesh(
    rec: CompRecord,
    geom: THREE.BufferGeometry,
    mat: THREE.Material,
    opts: MeshOpts = {},
    parent: THREE.Object3D = rec.group,
  ): THREE.Mesh {
    const m = new THREE.Mesh(geom, mat);
    m.name = `${rec.info.id}:${rec.meshes.length}`;
    m.userData = {
      componentId: rec.info.id,
      base: mat,
      internal: !!opts.internal,
      planformId: opts.planformId,
      glow: !!opts.glow,
      noPick: !!opts.noPick,
      noShadow: !!opts.noShadow || !!opts.glow,
    };
    m.castShadow = !m.userData.noShadow;
    m.receiveShadow = !opts.glow;
    if (opts.renderOrder !== undefined) m.renderOrder = opts.renderOrder;
    parent.add(m);
    rec.meshes.push(m);
    this.meshes.push(m);
    if (opts.planformId) {
      this.skins.push({
        mesh: m,
        planformId: opts.planformId,
        eta: geom.getAttribute('eta').array as Float32Array,
        xi: geom.getAttribute('xi').array as Float32Array,
        upper: geom.getAttribute('upper').array as Uint8Array,
      });
    }
    return m;
  }

  private addAcc(rec: CompRecord, acc: MeshAccumulator, mat: THREE.Material, opts: MeshOpts = {}, parent?: THREE.Object3D, offset?: Vec3): void {
    if (acc.vertexCount === 0) return;
    const g = acc.toGeometry();
    if (offset) g.translate(-offset.x, -offset.y, -offset.z);
    this.addMesh(rec, g, mat, opts, parent ?? rec.group);
  }

  private makeHinge(rec: CompRecord, point: Vec3, axis: THREE.Vector3, sign: number, min: number, max: number): THREE.Group {
    const pivot = new THREE.Group();
    pivot.position.set(point.x, point.y, point.z);
    pivot.name = `${rec.info.id}:hinge`;
    rec.group.add(pivot);
    this.hinges.set(rec.info.id, { pivot, axis: axis.clone().normalize(), sign, min, max, value: NaN });
    return pivot;
  }

  private setHinge(id: string, value: number): void {
    const h = this.hinges.get(id);
    if (!h || !Number.isFinite(value)) return;
    const lo = Math.min(h.min * 1.5, -0.02), hi = Math.max(h.max * 1.5, 0.02);
    const v = clamp(value, lo, hi);
    if (v === h.value) return;
    h.value = v;
    h.pivot.quaternion.setFromAxisAngle(h.axis, h.sign * v);
  }

  // ───────────────────────────── Fuselage ─────────────────────────────

  private buildFuselage(): void {
    const q = this.quality;
    const fus = this.makeComp(
      'fuselage',
      'Fuselage (centre body)',
      'fuselage',
      'Chined forward fuselage blending into a wide, flat lifting-body centre section with a dorsal spine, tail booms and a weapons-bay tunnel between the engine nacelles.',
      'Contributes body lift and pitching moment; the chines and wing-root extensions shed vortices at high angle of attack.',
      [
        { label: 'Overall length', value: `${REFERENCE.length.value} m`, tag: 'PUBLIC' },
        { label: 'Overall height (on gear)', value: `${REFERENCE.height.value} m`, tag: 'PUBLIC' },
        { label: 'Centre-body width at wing root', value: `${fmt(2 * FUSELAGE.w(12), 2)} m`, tag: 'EST' },
        { label: 'Loft source', value: 'Scaled from public three-views', tag: 'EST' },
      ],
    );
    const nose = this.makeComp(
      'nose',
      'Nose radome',
      'fuselage',
      'Radar radome with the chined, flattened cross-section that continues aft along the forebody.',
      'Sets the forebody pressure field and the forebody vortex system at high angle of attack and sideslip.',
      [{ label: 'Radome length', value: `${fmt(FUSELAGE.radomeJoint, 1)} m`, tag: 'EST' }],
      [1.4, 0, 0],
    );

    const xs = fuselageStations(q);
    const secs = xs.map(fuselageSection);
    const nIn = q === 'high' ? 8 : 4;
    const nOut = q === 'high' ? 16 : 8;
    const nLow = q === 'high' ? 16 : 8;
    const nShelf = q === 'high' ? 4 : 2;
    const range = (n: number) => Array.from({ length: n + 1 }, (_, k) => k / n);
    const inner = secs.map((s) => range(nIn).map((t) => { const y = s.wOpen * t; return bv(s.X, y, fuselageUpperZ(s, y)); }));
    const outer = secs.map((s) => range(nOut).map((t) => {
      const y = s.wOpen + (s.wt - s.wOpen) * Math.sin((t * Math.PI) / 2);
      return bv(s.X, y, fuselageUpperZ(s, y));
    }));
    const topShelf = secs.map((s) => range(nShelf).map((t) => { const y = s.wt + (s.w - s.wt) * t; return bv(s.X, y, s.zc); }));
    const low = secs.map((s) => range(nLow).map((t) => {
      const y = s.wb * Math.sin((t * Math.PI) / 2);
      return bv(s.X, y, fuselageLowerZ(s, y));
    }));
    const shelf = secs.map((s) => range(nShelf).map((t) => { const y = s.wb + (s.w - s.wb) * t; return bv(s.X, y, s.zc); }));
    const mirror = (rows: Vec3[][]) => rows.map((r) => r.map((p) => ({ x: p.x, y: -p.y, z: p.z })));
    const expectUp = (p: Vec3): Vec3 => ({ x: 0, y: p.y * 0.4, z: -1 });
    const expectDown = (p: Vec3): Vec3 => ({ x: 0, y: p.y * 0.4, z: 1 });

    const iJ = xs.indexOf(FUSELAGE.radomeJoint);
    const parts: { rec: CompRecord; i0: number; i1: number; upper: THREE.Material; lower: THREE.Material }[] = [
      { rec: nose, i0: 0, i1: iJ, upper: this.mats.radome, lower: this.mats.radome },
      { rec: fus, i0: iJ, i1: xs.length - 1, upper: this.mats.skinUpper, lower: this.mats.skinLower },
    ];
    for (const part of parts) {
      const U = new MeshAccumulator(), L = new MeshAccumulator();
      const sl = <T,>(rows: T[]) => rows.slice(part.i0, part.i1 + 1);
      const skip = (i: number) => {
        const a = xs[part.i0 + i], b = xs[part.i0 + i + 1];
        return a >= COCKPIT.xFront - 1e-9 && b <= COCKPIT.xRear + 1e-9;
      };
      for (const rows of [sl(inner), mirror(sl(inner))]) U.addGrid(rows, { expect: expectUp, skipQuad: (i) => skip(i) });
      for (const rows of [sl(outer), mirror(sl(outer)), sl(topShelf), mirror(sl(topShelf))]) U.addGrid(rows, { expect: expectUp });
      for (const rows of [sl(low), mirror(sl(low)), sl(shelf), mirror(sl(shelf))]) L.addGrid(rows, { expect: expectDown });
      this.addAcc(part.rec, U, part.upper);
      this.addAcc(part.rec, L, part.lower);
    }

    // Aft end cap (aft deck between booms, hidden behind the nozzles from most angles).
    const sEnd = secs[secs.length - 1];
    const capPts: Vec3[] = [];
    for (const t of linspace(-1, 1, 24)) { const y = sEnd.w * t; capPts.push(bv(sEnd.X, y, fuselageUpperZ(sEnd, y))); }
    for (const t of linspace(1, -1, 24).slice(1, -1)) { const y = sEnd.w * t; capPts.push(bv(sEnd.X, y, fuselageLowerZ(sEnd, y))); }
    const cap = new MeshAccumulator();
    cap.addCap(capPts, { x: -1, y: 0, z: 0 });
    this.addAcc(fus, cap, this.mats.edge);

    // Tail booms carrying the stabilator pivots (part of the fuselage structure).
    for (const s of [1, -1] as const) {
      const acc = new MeshAccumulator();
      acc.addGrid(this.revolve(TAIL_BOOM, s, q === 'high' ? 40 : 18, q === 'high' ? 20 : 12), {
        closeU: true,
        expect: (p) => ({ x: 0, y: p.y - s * designToBody(0, TAIL_BOOM.cy, 0).y, z: p.z - designToBody(0, 0, TAIL_BOOM.cz).z }),
      });
      this.addAcc(fus, acc, this.mats.skinLower);
    }

    // Air-data probes.
    for (const pt of PITOTS) {
      const s = fuselageSection(pt.X);
      const a = bv(pt.X, pt.side * (s.w - 0.01), s.zc + 0.02);
      const b = bv(pt.X - pt.length, pt.side * (s.w * 0.94), s.zc + 0.02);
      this.addMesh(fus, cylinderBetween(a, b, pt.radius, 8, pt.radius * 0.6), this.mats.frame, { noShadow: true });
    }
  }

  /** Rings of a body of revolution (elliptic sections), body axes. */
  private revolve(b: BodyOfRevolution, side: 1 | -1, nX: number, nT: number): Vec3[][] {
    const rows: Vec3[][] = [];
    for (const X of linspace(b.x0, b.x1, nX)) {
      const r = Math.max(0, b.r(X));
      const ring: Vec3[] = [];
      for (let k = 0; k < nT; k++) {
        const t = (2 * Math.PI * k) / nT;
        ring.push(bv(X, side * b.cy + r * Math.cos(t), b.cz + r * b.squash * Math.sin(t)));
      }
      rows.push(ring);
    }
    return rows;
  }

  // ───────────────────────────── Canopy & cockpit ─────────────────────────────

  private buildCanopyAndCockpit(): void {
    const q = this.quality;
    const canopy = this.makeComp(
      'canopy',
      'Canopy',
      'cockpit',
      'One-piece bubble transparency with a windscreen arch; the gold tint represents a metallised radar-reflective coating.',
      'Low-drag fairing over the cockpit; shapes the flow onto the dorsal spine.',
      [
        { label: 'Transparency length', value: `${fmt(COCKPIT.canopyEnd - COCKPIT.xFront, 1)} m`, tag: 'EST' },
        { label: 'Height above sill', value: `${fmt(COCKPIT.canopyTop(6.0) - fuselageUpperZ(fuselageSection(6.0), fuselageSection(6.0).wOpen), 2)} m`, tag: 'EST' },
      ],
      [0, 0, -1.3],
    );
    const cockpit = this.makeComp(
      'cockpit',
      'Cockpit',
      'cockpit',
      'Single-seat cockpit: ejection seat, centre stick, throttle quadrant, instrument panel with three multifunction displays, glare shield and head-up display.',
      'No aerodynamic role. The first-person camera sits at the design eye point.',
      [
        { label: 'Design eye point (X aft of nose)', value: `${fmt(10.8 - KEY_POINTS.pilotEye.x, 2)} m`, tag: 'EST' },
        { label: 'Displays modelled', value: '3 MFD planes + HUD', tag: 'ASSUMED' },
      ],
      [0, 0, -0.6],
    );

    const xs = fuselageStations(q).filter((x) => x >= COCKPIT.xFront - 1e-9 && x <= COCKPIT.xRear + 1e-9);
    const rearXs = linspace(COCKPIT.xRear, COCKPIT.canopyEnd, q === 'high' ? 10 : 5).slice(1);
    const nC = q === 'high' ? 28 : 14;
    const canopySection = (X: number): { wc: number; zb: number; zt: number } => {
      const s = fuselageSection(X);
      const wc = X <= COCKPIT.xRear + 1e-9 ? s.wOpen : Math.max(0, COCKPIT.canopyRearHalfWidth(X));
      const zb = fuselageUpperZ(s, wc);
      const zt = Math.max(zb, COCKPIT.canopyTop(X));
      return { wc, zb, zt };
    };
    const canopyPoint = (X: number, t: number, grow = 0): Vec3 => {
      const { wc, zb, zt } = canopySection(X);
      const y = (wc + grow) * Math.sin(t);
      const z = zb + (zt - zb + grow) * Math.pow(Math.max(0, Math.cos(t)), 2 / 2.4);
      return bv(X, y, z);
    };
    const rows = [...xs, ...rearXs].map((X) =>
      Array.from({ length: nC + 1 }, (_, k) => canopyPoint(X, -Math.PI / 2 + (Math.PI * k) / nC)),
    );
    const glass = new MeshAccumulator();
    glass.addGrid(rows, { expect: (p) => ({ x: 0, y: p.y, z: -0.5 }) });
    this.addAcc(canopy, glass, this.mats.glass, { noShadow: true, renderOrder: 5 });

    // Windscreen arch and sill rails.
    const arch = Array.from({ length: 17 }, (_, k) => canopyPoint(COCKPIT.windscreenArchX, -Math.PI / 2 + (Math.PI * k) / 16, 0.012));
    this.addMesh(canopy, tubeThrough(arch, 0.018, false, 6), this.mats.frame);
    for (const s of [1, -1]) {
      const rail = xs.map((X) => { const c = canopySection(X); return bv(X, s * (c.wc + 0.005), c.zb + 0.01); });
      this.addMesh(canopy, tubeThrough(rail, 0.02, false, 6), this.mats.frame);
    }

    // Cockpit tub (dark interior below the opening).
    const floor = COCKPIT.floorZ;
    const tubRows = xs.map((X) => {
      const s = fuselageSection(X);
      const w = s.wOpen, zb = fuselageUpperZ(s, w);
      const side = (sg: number) => [
        bv(X, sg * w, zb),
        bv(X, sg * w * 0.97, zb - 0.3 * (zb - floor)),
        bv(X, sg * w * 0.9, floor + 0.07),
        bv(X, sg * w * 0.8, floor),
      ];
      return [...side(1), ...side(-1).reverse()];
    });
    const tub = new MeshAccumulator();
    tub.addGrid(tubRows, { expect: (p) => ({ x: 0, y: -p.y, z: 1 }) });
    tub.addCap(tubRows[0], { x: -1, y: 0, z: 0 });
    tub.addCap(tubRows[tubRows.length - 1], { x: 1, y: 0, z: 0 });
    this.addAcc(cockpit, tub, this.mats.cockpit, { internal: true });

    // Instrument panel, MFDs, glare shield, HUD.
    const P = COCKPIT.panel;
    const tilt = P.tiltDeg * DEG;
    const zMid = (P.zBottom + P.zTop) / 2;
    const pc = v3(bv(P.X + 0.03, 0, zMid));
    const nAft = new THREE.Vector3(-Math.cos(tilt), 0, -Math.sin(tilt)); // toward the pilot, slightly up
    const uPanel = new THREE.Vector3(Math.sin(tilt), 0, -Math.cos(tilt)); // panel "up", top leaning forward
    const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), uPanel, nAft);
    const qPanel = new THREE.Quaternion().setFromRotationMatrix(basis);
    const panelGeom = new THREE.BoxGeometry(2 * P.halfWidth, (P.zTop - P.zBottom) / Math.cos(tilt), 0.05);
    panelGeom.applyQuaternion(qPanel);
    panelGeom.translate(pc.x, pc.y, pc.z);
    this.addMesh(cockpit, panelGeom, this.mats.panel, { internal: true });
    for (const [Y, Z, w, h] of COCKPIT.mfds) {
      const g = new THREE.PlaneGeometry(w, h);
      g.applyQuaternion(qPanel);
      const s = (Z - zMid) / Math.cos(tilt);
      const c = pc.clone().addScaledVector(uPanel, s).add(new THREE.Vector3(0, Y, 0)).addScaledVector(nAft, 0.028);
      g.translate(c.x, c.y, c.z);
      this.mfdMeshes.push(this.addMesh(cockpit, g, this.mats.mfd, { internal: true, noShadow: true }));
    }
    const C = COCKPIT.coaming;
    const coaming = new THREE.BoxGeometry(C.depth, 2 * C.halfWidth, 0.05);
    const cc = bv(C.X + C.depth / 2, 0, C.z);
    coaming.translate(cc.x, cc.y, cc.z);
    this.addMesh(cockpit, coaming, this.mats.panel, { internal: true });
    const H = COCKPIT.hud;
    for (const dz of [0, 0.012]) {
      const hg = new THREE.PlaneGeometry(2 * H.halfWidth, H.z1 - H.z0);
      // Face aft, leaning back ~25°.
      const lean = 25 * DEG;
      const nH = new THREE.Vector3(-Math.cos(lean), 0, -Math.sin(lean));
      const uH = new THREE.Vector3(-Math.sin(lean), 0, Math.cos(lean)).negate();
      hg.applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), uH, nH)));
      const hc = bv(H.X + dz, 0, (H.z0 + H.z1) / 2);
      hg.translate(hc.x, hc.y, hc.z);
      this.addMesh(cockpit, hg, this.mats.hudGlass, { internal: true, noShadow: true, renderOrder: 6 });
    }

    // Seat.
    const S = COCKPIT.seat;
    const seatBox = (X0: number, X1: number, z0: number, z1: number, hw: number) => {
      const g = new THREE.BoxGeometry(X1 - X0, 2 * hw, z1 - z0);
      const c = bv((X0 + X1) / 2, 0, (z0 + z1) / 2);
      g.translate(c.x, c.y, c.z);
      return g;
    };
    this.addMesh(cockpit, seatBox(S.X - 0.42, S.X - 0.02, S.zPan - 0.08, S.zPan + 0.04, S.halfWidth), this.mats.seat, { internal: true });
    this.addMesh(cockpit, seatBox(S.X - 0.04, S.X + 0.1, S.zPan, S.zTop - 0.12, S.halfWidth), this.mats.seat, { internal: true });
    this.addMesh(cockpit, seatBox(S.X - 0.06, S.X + 0.12, S.zTop - 0.14, S.zTop, S.halfWidth * 0.7), this.mats.seat, { internal: true });
    // Side consoles.
    for (const s of [1, -1]) {
      const g = new THREE.BoxGeometry(1.2, 0.12, 0.08);
      const c = bv(5.5, s * 0.33, 0.5);
      g.translate(c.x, c.y, c.z);
      this.addMesh(cockpit, g, this.mats.panel, { internal: true });
    }
    // Stick and throttle.
    const St = COCKPIT.stick;
    this.addMesh(cockpit, cylinderBetween(bv(St.X, 0, St.zBase), bv(St.X - 0.04, 0, St.zTop), 0.016, 8), this.mats.frame, { internal: true });
    const grip = new THREE.BoxGeometry(0.06, 0.05, 0.11);
    const gc = bv(St.X - 0.045, 0, St.zTop + 0.04);
    grip.translate(gc.x, gc.y, gc.z);
    this.addMesh(cockpit, grip, this.mats.seat, { internal: true });
    const T = COCKPIT.throttle;
    const thr = new THREE.BoxGeometry(0.1, 0.05, 0.08);
    const tc = bv(T.X, T.Y, T.z);
    thr.translate(tc.x, tc.y, tc.z);
    this.addMesh(cockpit, thr, this.mats.seat, { internal: true });
  }

  // ───────────────────────────── Sensors ─────────────────────────────

  private buildSensors(): void {
    const irst = this.makeComp(
      'irst',
      'IRST sensor ball',
      'sensor',
      'Optical/infrared search-and-track turret ahead of the windscreen, offset to starboard.',
      'Negligible aerodynamic effect; included as an identifiable external feature.',
      [
        { label: 'Ball diameter', value: `${fmt(IRST.radius * 2, 2)} m`, tag: 'EST' },
        { label: 'Lateral offset', value: `${fmt(IRST.Y, 2)} m starboard`, tag: 'EST' },
      ],
      [0.4, 0.3, -0.8],
    );
    const s = fuselageSection(IRST.X);
    const zs = fuselageUpperZ(s, IRST.Y);
    const c = bv(IRST.X, IRST.Y, zs + IRST.protrusion - IRST.radius * 0.35);
    const ball = new THREE.SphereGeometry(IRST.radius, 24, 16);
    ball.translate(c.x, c.y, c.z);
    this.addMesh(irst, ball, this.mats.irst);
    const collar = cylinderBetween(bv(IRST.X, IRST.Y, zs - 0.02), bv(IRST.X, IRST.Y, zs + 0.035), IRST.radius * 1.15, 24);
    this.addMesh(irst, collar, this.mats.edge);
  }

  // ───────────────────────────── Wings & control surfaces ─────────────────────────────

  private buildWing(side: 'L' | 'R'): void {
    const q = this.quality;
    const p = planform(`wing_${side}`);
    const s = side === 'R' ? 1 : -1;
    const up = planformNormal(p, UP);
    const exposedArea = planformArea(p);
    const wing = this.makeComp(
      `wing_${side}`,
      `${side === 'R' ? 'Right' : 'Left'} wing`,
      'wing',
      'Exposed wing panel: trapezoidal planform with a sharply swept leading edge and a thin symmetric section. Carries the leading-edge flap, flaperon and aileron.',
      'Primary lifting surface; its sweep and low aspect ratio set the lift-curve slope, induced drag and the high-α vortex lift.',
      [
        { label: 'Exposed panel area', value: `${fmt(exposedArea, 1)} m²`, tag: 'EST' },
        { label: 'Span (tip to tip)', value: `${REFERENCE.span.value} m`, tag: 'PUBLIC' },
        { label: 'Leading-edge sweep', value: `${REFERENCE.leSweep.value}°`, tag: 'EST' },
        { label: 'Thickness/chord', value: `${fmt(p.thickness * 100, 1)} %`, tag: 'ASSUMED' },
        { label: 'Reference area (both sides, gross)', value: `${REFERENCE.wingArea.value} m²`, tag: 'PUBLIC' },
      ],
      [0, 1.7 * s, 0],
    );
    const U = new MeshAccumulator(SKIN_KEYS), L = new MeshAccumulator(SKIN_KEYS), Cp = new MeshAccumulator(SKIN_KEYS);
    const devices = CONTROL_SURFACES.filter((d) => d.side === side);
    const bps = new Set<number>([0, 1]);
    devices.forEach((d) => { bps.add(d.eta0); bps.add(d.eta1); });
    const etas = [...bps].sort((a, b) => a - b);
    const nSpan = q === 'high' ? 44 : 18;
    const nXi = q === 'high' ? 24 : 10;
    for (let k = 0; k < etas.length - 1; k++) {
      const a = etas[k], b = etas[k + 1];
      const inside = (d: ControlSurfaceDef) => d.eta0 <= a + 1e-9 && d.eta1 >= b - 1e-9;
      const le = devices.find((d) => d.edge === 'LE' && inside(d));
      const te = devices.find((d) => d.edge === 'TE' && inside(d));
      const xi0 = le ? le.chordFraction : 0;
      const xi1 = te ? 1 - te.chordFraction : 1;
      buildAirfoilPatch(p, {
        eta0: a,
        eta1: b,
        xi0,
        xi1,
        nEta: Math.max(1, Math.round((b - a) * nSpan)),
        nXi: Math.max(4, Math.round((xi1 - xi0) * nXi)),
        upNormal: up,
        capTip: b >= 1 - 1e-9,
      }, U, L, Cp);
    }
    // Root extension buried in the fuselage (closes the wing–body junction).
    const rootMid = planformPoint(p, 0, 0.5), tipMid = planformPoint(p, 1, 0.5);
    const spanY = tipMid.y - rootMid.y;
    const rootChord = chordAt(p, 0);
    buildAirfoilPatch(p, {
      eta0: -0.075,
      eta1: 0,
      xi0: 0.04,
      xi1: 1,
      nEta: 2,
      nXi,
      upNormal: up,
      capRoot: true,
      point: (e, x) => { const r = planformPoint(p, 0, x); return { x: r.x, y: r.y + e * spanY, z: r.z }; },
      chord: () => rootChord,
    }, U, L, Cp);
    this.addAcc(wing, U, this.mats.skinUpper, { planformId: p.id });
    this.addAcc(wing, L, this.mats.skinLower, { planformId: p.id });
    this.addAcc(wing, Cp, this.mats.edge, { planformId: p.id });

    // Navigation light (red port, green starboard).
    const tip = planformPoint(p, 1, 0.42);
    const light = new THREE.SphereGeometry(0.045, 10, 8);
    light.translate(tip.x, tip.y + s * 0.03, tip.z);
    this.addMesh(wing, light, side === 'R' ? this.mats.navGreen : this.mats.navRed, { noShadow: true });

    // Hinged devices.
    for (const d of devices) this.buildDevice(wing, p, d, up, nSpan, nXi);
  }

  private buildDevice(wing: CompRecord, p: SurfacePlanform, d: ControlSurfaceDef, up: Vec3, nSpan: number, nXi: number): void {
    const isTE = d.edge === 'TE';
    const s = d.side === 'R' ? 1 : -1;
    const kind = d.id.split('_')[0];
    const roles: Record<string, string> = {
      lef: 'Increases effective camber at the leading edge, delaying leading-edge separation and reducing drag at moderate-to-high angle of attack.',
      flaperon: 'Symmetric deflection adds lift for take-off and landing; differential deflection gives roll control.',
      aileron: 'Differential deflection produces rolling moment (with some adverse yaw).',
    };
    const rec = this.makeComp(
      d.id,
      d.name,
      'control',
      d.function,
      roles[kind] ?? d.function,
      [
        { label: 'Span (fraction of panel)', value: `${fmt(d.eta0, 2)} – ${fmt(d.eta1, 2)}`, tag: 'EST' },
        { label: 'Chord fraction', value: `${fmt(d.chordFraction * 100, 0)} %`, tag: 'EST' },
        { label: 'Deflection range', value: `${fmt(d.min / DEG, 0)}° … ${fmt(d.max / DEG, 0)}°`, tag: 'ASSUMED' },
        { label: 'Sign convention', value: isTE ? '+ trailing edge down' : '+ leading edge down', tag: 'STD' },
      ],
      isTE ? [-0.5, 0.12 * s, 0] : [0.55, 0, 0],
      wing.group,
    );
    const xiH = isTE ? 1 - d.chordFraction : d.chordFraction;
    const hp = planformPoint(p, d.eta0, xiH), he = planformPoint(p, d.eta1, xiH);
    const axis = new THREE.Vector3(he.x - hp.x, he.y - hp.y, he.z - hp.z).normalize();
    if (axis.y < 0) axis.negate(); // positive rotation about a +y-pointing hinge = trailing edge down
    const pivot = this.makeHinge(rec, hp, axis, isTE ? 1 : -1, d.min, d.max);
    const U = new MeshAccumulator(SKIN_KEYS), L = new MeshAccumulator(SKIN_KEYS), C = new MeshAccumulator(SKIN_KEYS);
    buildAirfoilPatch(p, {
      eta0: d.eta0,
      eta1: d.eta1,
      xi0: isTE ? xiH : 0,
      xi1: isTE ? 1 : xiH,
      nEta: Math.max(2, Math.round((d.eta1 - d.eta0) * nSpan)),
      nXi: Math.max(4, Math.round(d.chordFraction * nXi * 1.8)),
      upNormal: up,
      capRoot: true,
      capTip: true,
    }, U, L, C);
    this.addAcc(rec, U, isTE ? this.mats.skinUpper : this.mats.edge, { planformId: p.id }, pivot, hp);
    this.addAcc(rec, L, isTE ? this.mats.skinLower : this.mats.edge, { planformId: p.id }, pivot, hp);
    this.addAcc(rec, C, this.mats.edge, { planformId: p.id }, pivot, hp);
  }

  // ───────────────────────────── All-moving surfaces ─────────────────────────────

  private buildAllMoving(
    rec: CompRecord,
    p: SurfacePlanform,
    opts: { prefer: Vec3; axis: THREE.Vector3; sign: number; min: number; max: number; eta0: number; upperMat: THREE.Material; lowerMat: THREE.Material },
  ): void {
    const q = this.quality;
    const up = planformNormal(p, opts.prefer);
    const hp = p.hinge!.point;
    const pivot = this.makeHinge(rec, hp, opts.axis, opts.sign, opts.min, opts.max);
    const U = new MeshAccumulator(SKIN_KEYS), L = new MeshAccumulator(SKIN_KEYS), C = new MeshAccumulator(SKIN_KEYS);
    buildAirfoilPatch(p, {
      eta0: opts.eta0,
      eta1: 1,
      xi0: 0,
      xi1: 1,
      nEta: q === 'high' ? 18 : 8,
      nXi: q === 'high' ? 20 : 10,
      upNormal: up,
      capRoot: true,
      capTip: true,
    }, U, L, C);
    this.addAcc(rec, U, opts.upperMat, { planformId: p.id }, pivot, hp);
    this.addAcc(rec, L, opts.lowerMat, { planformId: p.id }, pivot, hp);
    this.addAcc(rec, C, this.mats.edge, { planformId: p.id }, pivot, hp);
  }

  private buildLevcon(side: 'L' | 'R'): void {
    const p = planform(`levcon_${side}`);
    const s = side === 'R' ? 1 : -1;
    const lim = ALL_MOVING_LIMITS.levcon;
    const rec = this.makeComp(
      `levcon_${side}`,
      `${side === 'R' ? 'Right' : 'Left'} LEVCON`,
      'control',
      'Leading-edge vortex controller: the Su-57\'s all-moving wing-root extension, hinged along its trailing edge. It fills the role usually played by canards.',
      'Controls the strength and position of the root vortex; provides pitch control and vortex management at high angle of attack.',
      [
        { label: 'Area (one side)', value: `${fmt(planformArea(p), 2)} m²`, tag: 'EST' },
        { label: 'Leading-edge sweep', value: `${fmt(leSweepDeg(p), 0)}°`, tag: 'EST' },
        { label: 'Deflection range', value: `${fmt(lim.min / DEG, 0)}° … +${fmt(lim.max / DEG, 0)}°`, tag: 'ASSUMED' },
        { label: 'Sign convention', value: '+ leading edge up', tag: 'STD' },
      ],
      [0.8, 0.6 * s, -0.6],
    );
    this.buildAllMoving(rec, p, {
      prefer: UP,
      axis: new THREE.Vector3(0, 1, 0),
      sign: 1,
      min: lim.min,
      max: lim.max,
      eta0: -0.02,
      upperMat: this.mats.skinUpper,
      lowerMat: this.mats.skinLower,
    });
  }

  private buildStabilator(side: 'L' | 'R'): void {
    const p = planform(`stab_${side}`);
    const s = side === 'R' ? 1 : -1;
    const lim = ALL_MOVING_LIMITS.stab;
    const rec = this.makeComp(
      `stab_${side}`,
      `${side === 'R' ? 'Right' : 'Left'} stabilator`,
      'tail',
      'All-moving horizontal tail mounted on the tail boom beside the engine nacelle, pivoting about a spanwise axis.',
      'Symmetric deflection gives pitch control and trim; differential deflection assists roll.',
      [
        { label: 'Area (one side)', value: `${fmt(planformArea(p), 2)} m²`, tag: 'EST' },
        { label: 'Leading-edge sweep', value: `${fmt(leSweepDeg(p), 0)}°`, tag: 'EST' },
        { label: 'Deflection range', value: `${fmt(lim.min / DEG, 0)}° … +${fmt(lim.max / DEG, 0)}°`, tag: 'ASSUMED' },
        { label: 'Sign convention', value: '+ trailing edge down', tag: 'STD' },
      ],
      [-1.1, 1.3 * s, 0],
    );
    this.buildAllMoving(rec, p, {
      prefer: UP,
      axis: new THREE.Vector3(0, 1, 0),
      sign: 1,
      min: lim.min,
      max: lim.max,
      eta0: -0.04,
      upperMat: this.mats.skinUpper,
      lowerMat: this.mats.skinLower,
    });
  }

  private buildFin(side: 'L' | 'R'): void {
    const p = planform(`fin_${side}`);
    const s = side === 'R' ? 1 : -1;
    const lim = ALL_MOVING_LIMITS.fin;
    const rec = this.makeComp(
      `fin_${side}`,
      `${side === 'R' ? 'Right' : 'Left'} vertical tail`,
      'tail',
      'All-moving vertical tail, canted outboard, pivoting about an axis along its span.',
      'Provides directional stability and yaw control; opposite (toe-out) deflection can act as an air brake.',
      [
        { label: 'Area (one side)', value: `${fmt(planformArea(p), 2)} m²`, tag: 'EST' },
        { label: 'Cant angle', value: `${fmt(FIN_CANT / DEG, 0)}° outboard`, tag: 'EST' },
        { label: 'Deflection range', value: `±${fmt(lim.max / DEG, 0)}°`, tag: 'ASSUMED' },
        { label: 'Sign convention', value: '+ trailing edge left', tag: 'STD' },
      ],
      [-0.4, 0.7 * s, -1.2],
    );
    const ax = p.hinge!.axis;
    const axis = new THREE.Vector3(ax.x, ax.y, ax.z).normalize();
    if (axis.z > 0) axis.negate(); // point the axis upward (body −z)
    this.buildAllMoving(rec, p, {
      prefer: { x: 0, y: s, z: 0 },
      axis,
      sign: -1, // positive rotation about the upward axis would move the trailing edge right
      min: lim.min,
      max: lim.max,
      eta0: -0.3, // root extension buried in the aft fuselage
      upperMat: this.mats.skinUpper,
      lowerMat: this.mats.skinUpper,
    });
  }

  // ───────────────────────────── Propulsion ─────────────────────────────

  private buildNacelle(side: 'L' | 'R'): void {
    const q = this.quality;
    const s = side === 'R' ? 1 : -1;
    const nacelle = this.makeComp(
      `nacelle_${side}`,
      `${side === 'R' ? 'Right' : 'Left'} engine nacelle`,
      'propulsion',
      'Engine nacelle slung under the centre body, widely spaced from its twin to leave a weapons-bay tunnel between them.',
      'Houses one afterburning turbofan; its external shape adds wetted area and contributes to the area distribution.',
      [
        { label: 'Engine (class)', value: 'AL-41F1-class afterburning turbofan', tag: 'PUBLIC' },
        { label: 'Engine centre-line offset', value: `${fmt(Math.abs(KEY_POINTS.nozzleR.y), 2)} m from aircraft centre line`, tag: 'EST' },
      ],
      [0, 0.35 * s, 0.9],
    );
    const intake = this.makeComp(
      `intake_${side}`,
      `${side === 'R' ? 'Right' : 'Left'} air intake`,
      'propulsion',
      'Raked, trapezoidal intake beneath the LEVCON, standing off the fuselage side; the dark duct leads to the compressor face.',
      'Decelerates and delivers air to the engine. Intake flow distortion at extreme angle of attack or sideslip is an engine operating limit.',
      [
        { label: 'Capture area (approx.)', value: `${fmt(4 * NACELLE.hw(NACELLE.xLip) * NACELLE.hh(NACELLE.xLip) * 0.92, 2)} m²`, tag: 'EST' },
        { label: 'Lip rake (bottom aft)', value: `${fmt(NACELLE.rake, 2)} m`, tag: 'EST' },
      ],
      [1.0, 0.3 * s, 0.9],
    );
    const step = q === 'high' ? 0.2 : 0.45;
    const xs = [NACELLE.xLip, NACELLE.xLip + 0.05, NACELLE.xLip + 0.15, NACELLE.xLip + 0.3, ...linspace(NACELLE.xLip + 0.5, NACELLE.xEnd, Math.ceil((NACELLE.xEnd - NACELLE.xLip - 0.5) / step))];
    const nT = q === 'high' ? 48 : 24;
    const ring = (X: number, inset = 0): Vec3[] => {
      const sec = nacelleSection(X);
      return Array.from({ length: nT }, (_, k) => {
        const t = (2 * Math.PI * k) / nT;
        const r = nacelleRingPoint(sec, t, inset);
        return bv(X + nacelleRakeOffset(X, r.zr), s * r.Y, r.Z);
      });
    };
    const centre = (p: Vec3): Vec3 => {
      const X = 10.8 - p.x;
      const sec = nacelleSection(Math.min(NACELLE.xEnd, Math.max(NACELLE.xLip, X)));
      return { x: p.x, y: s * sec.cy, z: -sec.cz };
    };
    const outer = new MeshAccumulator();
    const outerRows = xs.map((X) => ring(X));
    outer.addGrid(outerRows, { closeU: true, expect: (p) => { const c = centre(p); return { x: 0, y: p.y - c.y, z: p.z - c.z }; } });
    this.addAcc(nacelle, outer, this.mats.skinLower);
    const endCap = new MeshAccumulator();
    endCap.addCap(outerRows[outerRows.length - 1], { x: -1, y: 0, z: 0 });
    this.addAcc(nacelle, endCap, this.mats.nozzleInner, { internal: true });

    // Intake: lip, dark duct and compressor face.
    const ductXs = linspace(NACELLE.xLip, NACELLE.ductEnd, q === 'high' ? 14 : 6);
    const ductRows = ductXs.map((X) => ring(X, NACELLE.ductInset));
    const duct = new MeshAccumulator();
    duct.addGrid(ductRows, { closeU: true, expect: (p) => { const c = centre(p); return { x: 0, y: c.y - p.y, z: c.z - p.z }; } });
    this.addAcc(intake, duct, this.mats.duct, { internal: true });
    const lip = new MeshAccumulator();
    lip.addStrip(outerRows[0], ductRows[0], { closeU: true, expect: () => ({ x: 1, y: 0, z: 0 }) });
    this.addAcc(intake, lip, this.mats.edge);
    const face = new MeshAccumulator();
    face.addCap(ductRows[ductRows.length - 1], { x: 1, y: 0, z: 0 });
    this.addAcc(intake, face, this.mats.compressor, { internal: true });
    const sec = nacelleSection(NACELLE.ductEnd);
    const spinner = new THREE.ConeGeometry(0.15, 0.32, 20);
    spinner.rotateZ(-Math.PI / 2); // +Y → +x (forward)
    const sc = bv(NACELLE.ductEnd - 0.16, s * sec.cy, sec.cz);
    spinner.translate(sc.x, sc.y, sc.z);
    this.addMesh(intake, spinner, this.mats.compressor, { internal: true });
  }

  private buildEngine(side: 'L' | 'R'): void {
    const s = side === 'R' ? 1 : -1;
    const rec = this.makeComp(
      `engine_${side}`,
      `${side === 'R' ? 'Right' : 'Left'} engine (simplified)`,
      'propulsion',
      'Simplified representation of the twin-spool afterburning turbofan (fan/compressor, core, afterburner duct), visible in x-ray and exploded views.',
      'Produces thrust; performance comes from the propulsion model, not from this geometry.',
      [
        { label: 'Type', value: 'Afterburning turbofan with vectoring nozzle', tag: 'PUBLIC' },
        { label: 'Performance model', value: 'See propulsion module (labelled estimates)', tag: 'ASSUMED' },
      ],
      [-0.6, 0.5 * s, 1.9],
    );
    const body: BodyOfRevolution = {
      x0: ENGINE_CORE.x0,
      x1: ENGINE_CORE.x1,
      cy: ENGINE_CORE.cy,
      cz: ENGINE_CORE.cz,
      r: ENGINE_CORE.r,
      squash: 1,
    };
    const rows = this.revolve(body, s, 30, 24);
    const cold = new MeshAccumulator(), hot = new MeshAccumulator();
    const split = Math.floor(rows.length * 0.55);
    const cy = s * ENGINE_CORE.cy;
    const ex = (p: Vec3): Vec3 => ({ x: 0, y: p.y - cy, z: p.z + ENGINE_CORE.cz });
    cold.addGrid(rows.slice(0, split + 1), { closeU: true, expect: ex });
    hot.addGrid(rows.slice(split), { closeU: true, expect: ex });
    cold.addCap(rows[0], { x: 1, y: 0, z: 0 });
    this.addAcc(rec, cold, this.mats.engine, { internal: true });
    this.addAcc(rec, hot, this.mats.engineHot, { internal: true });
  }

  private buildNozzle(side: 'L' | 'R'): void {
    const s = side === 'R' ? 1 : -1;
    const exit = side === 'R' ? KEY_POINTS.nozzleR : KEY_POINTS.nozzleL;
    const pivotPt = { x: 10.8 - NOZZLE.pivotX, y: exit.y, z: exit.z };
    const length = pivotPt.x - exit.x; // positive (exit is aft of the pivot)
    const rec = this.makeComp(
      `nozzle_${side}`,
      `${side === 'R' ? 'Right' : 'Left'} thrust-vectoring nozzle`,
      'propulsion',
      'Axisymmetric convergent–divergent nozzle with variable exit area (opens with afterburner) that deflects as a whole for thrust vectoring.',
      'Expands the exhaust to produce thrust; vectoring adds pitch and yaw control moments independent of dynamic pressure.',
      [
        { label: 'Exit diameter (closed … open)', value: `${fmt(2 * NOZZLE.exitRadiusMin, 2)} … ${fmt(2 * NOZZLE.exitRadiusMax, 2)} m`, tag: 'EST' },
        { label: 'Nozzle length', value: `${fmt(length, 2)} m`, tag: 'EST' },
        { label: 'Lever arm to CG (TVC)', value: `${fmt(-exit.x, 1)} m`, tag: 'EST' },
        { label: 'Vectoring limit', value: 'Set in the propulsion model', tag: 'ASSUMED' },
      ],
      [-1.3, 0.25 * s, 0.35],
    );
    const pivot = new THREE.Group();
    pivot.position.set(pivotPt.x, pivotPt.y, pivotPt.z);
    pivot.name = `${rec.info.id}:pivot`;
    rec.group.add(pivot);

    const outer = this.nozzleShell(NOZZLE.baseRadius, NOZZLE.exitRadiusMin, length);
    const inner = this.nozzleShell(NOZZLE.baseRadius - 0.03, NOZZLE.exitRadiusMin - 0.025, length - 0.01);
    this.addMesh(rec, outer, this.mats.nozzleOuter, {}, pivot);
    this.addMesh(rec, inner, this.mats.nozzleInner, {}, pivot);
    // Base collar and flame holder disc.
    const collar = new THREE.CylinderGeometry(NOZZLE.baseRadius + 0.012, NOZZLE.baseRadius + 0.012, 0.14, 36, 1, true);
    collar.rotateZ(Math.PI / 2);
    collar.translate(-0.05, 0, 0);
    this.addMesh(rec, collar, this.mats.nozzleOuter, {}, pivot);
    const disc = new THREE.CircleGeometry(NOZZLE.baseRadius - 0.05, 32);
    disc.rotateY(-Math.PI / 2); // face aft (−x)
    disc.translate(-0.3, 0, 0);
    this.addMesh(rec, disc, this.mats.compressor, { internal: true }, pivot);

    // Afterburner glow: restrained additive cones + exit disc, scaled by AB level.
    const glowGroup = new THREE.Group();
    glowGroup.position.set(-length, 0, 0);
    glowGroup.rotation.z = Math.PI / 2; // local +Y → body −x (aft)
    pivot.add(glowGroup);
    const coneG = new THREE.ConeGeometry(1, 1, 24, 1, true);
    coneG.translate(0, 0.5, 0); // base (wide end) at the exit plane y = 0, tip downstream at y = 1
    const glowOuter = this.addMesh(rec, coneG, this.mats.abOuter, { glow: true, noPick: true, renderOrder: 10 }, glowGroup);
    const glowInner = this.addMesh(rec, coneG.clone(), this.mats.abInner, { glow: true, noPick: true, renderOrder: 11 }, glowGroup);
    const discG = new THREE.CircleGeometry(1, 28);
    discG.rotateY(-Math.PI / 2);
    const glowDisc = this.addMesh(rec, discG, this.mats.abDisc, { glow: true, noPick: true, renderOrder: 9 }, pivot);
    glowDisc.position.set(-length + 0.06, 0, 0);
    this.nozzles.push({ id: side, pivot, outer, inner, glowGroup, glowOuter, glowInner, glowDisc, length, exitR: NOZZLE.exitRadiusMin });
  }

  /** Petalled nozzle shell (local x = 0 at the pivot, exit at x = −length), serrated exit edge. */
  private nozzleShell(rBase: number, rExit: number, length: number): THREE.BufferGeometry {
    const n = NOZZLE.petals * 2;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 3 * 3);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const idx: number[] = [];
    for (let r = 0; r < 2; r++) {
      for (let k = 0; k < n; k++) {
        const a = r * n + k, b = (r + 1) * n + k, c = (r + 1) * n + ((k + 1) % n), d = r * n + ((k + 1) % n);
        idx.push(a, b, c, a, c, d);
      }
    }
    g.setIndex(idx);
    g.userData = { rBase, length, n };
    this.writeNozzleShell(g, rExit);
    return g;
  }

  private writeNozzleShell(g: THREE.BufferGeometry, rExit: number): void {
    const { rBase, length, n } = g.userData as { rBase: number; length: number; n: number };
    const pos = (g.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const rMid = rBase - 0.42 * (rBase - rExit);
    const rings = [
      { x: 0, r: rBase },
      { x: -0.45 * length, r: rMid },
      { x: -length, r: rExit },
    ];
    for (let ri = 0; ri < 3; ri++) {
      for (let k = 0; k < n; k++) {
        const t = (2 * Math.PI * k) / n;
        const serr = ri === 2 && k % 2 === 1 ? 0.075 : 0; // shorter petal tips → saw-tooth edge
        const o = (ri * n + k) * 3;
        pos[o] = rings[ri].x + serr;
        pos[o + 1] = rings[ri].r * Math.cos(t);
        pos[o + 2] = rings[ri].r * Math.sin(t);
      }
    }
    (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }

  private setNozzle(e: EngineSnapshot): void {
    const rec = this.nozzles.find((n) => n.id === e.id);
    if (!rec) return;
    const rExit = NOZZLE.exitRadiusMin + (NOZZLE.exitRadiusMax - NOZZLE.exitRadiusMin) * clamp(Number.isFinite(e.nozzle) ? e.nozzle : 0, 0, 1);
    if (Math.abs(rExit - rec.exitR) > 1e-4) {
      rec.exitR = rExit;
      this.writeNozzleShell(rec.outer, rExit);
      this.writeNozzleShell(rec.inner, rExit - 0.025);
    }
    const p = clamp(Number.isFinite(e.tvcPitch) ? e.tvcPitch : 0, -0.5, 0.5);
    const y = clamp(Number.isFinite(e.tvcYaw) ? e.tvcYaw : 0, -0.5, 0.5);
    // Exhaust up for +pitch (rotation about +y by −pitch), exhaust right for +yaw (about +z by −yaw).
    const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -p);
    const qz = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -y);
    rec.pivot.quaternion.copy(qz).multiply(qy);
  }

  private updateGlow(engines?: [EngineSnapshot, EngineSnapshot]): void {
    for (const n of this.nozzles) {
      const e = engines?.find((x) => x.id === n.id);
      const ab = clamp(e && Number.isFinite(e.afterburner) ? e.afterburner : 0, 0, 1);
      n.glowGroup.userData.ab = ab;
      const flick = 1 + 0.035 * Math.sin(this.time * 41 + (n.id === 'L' ? 0 : 1.7)) + 0.025 * Math.sin(this.time * 67.3);
      const r = n.exitR * 0.86;
      const L = (1.3 + 2.4 * ab) * flick;
      n.glowOuter.scale.set(r, L, r);
      n.glowInner.scale.set(r * 0.62, L * 0.5, r * 0.62);
      n.glowDisc.scale.setScalar(n.exitR * 0.9);
      (n.glowOuter.material as THREE.MeshBasicMaterial).opacity = 0.1 + 0.22 * ab;
      (n.glowInner.material as THREE.MeshBasicMaterial).opacity = 0.18 + 0.32 * ab;
      (n.glowDisc.material as THREE.MeshBasicMaterial).opacity = 0.25 + 0.4 * ab;
    }
    this.updateGlowVisibility();
  }

  private updateGlowVisibility(): void {
    for (const n of this.nozzles) {
      const on = (n.glowGroup.userData.ab ?? 0) > 0.01 && this.mode !== 'wireframe';
      n.glowOuter.visible = on;
      n.glowInner.visible = on;
      n.glowDisc.visible = on;
    }
  }

  private buildTailSting(): void {
    const rec = this.makeComp(
      'tail_sting',
      'Tail sting',
      'fuselage',
      'Central tail fairing between the engines, extending aft of the nozzles.',
      'Fairs the inter-nacelle region and reduces base drag between the nozzles.',
      [{ label: 'Length aft of nozzle exit', value: `${fmt(TAIL_STING.x1 - 19.0, 2)} m`, tag: 'EST' }],
      [-1.4, 0, 0],
    );
    const acc = new MeshAccumulator();
    const rows = this.revolve(TAIL_STING, 1, this.quality === 'high' ? 36 : 16, this.quality === 'high' ? 28 : 14);
    acc.addGrid(rows, { closeU: true, expect: (p) => ({ x: 0, y: p.y, z: p.z + TAIL_STING.cz }) });
    acc.addCap(rows[0], { x: 1, y: 0, z: 0 });
    this.addAcc(rec, acc, this.mats.skinLower);
  }

  // ───────────────────────────── Landing gear ─────────────────────────────

  private buildGear(): void {
    for (const leg of GEAR) this.buildGearLeg(leg);
  }

  private buildGearLeg(leg: GearLegDef): void {
    const isNose = leg.id === 'nose';
    const s = leg.id === 'mainL' ? -1 : 1;
    const id = isNose ? 'gear_nose' : leg.id === 'mainL' ? 'gear_mainL' : 'gear_mainR';
    const rec = this.makeComp(
      id,
      leg.name,
      'gear',
      isNose
        ? 'Steerable twin-wheel nose leg with oleo-pneumatic strut; retracts aft into a bay under the cockpit.'
        : 'Single-wheel main leg with oleo-pneumatic strut; retracts into a bay in the nacelle underside.',
      'Ground contact (modelled as a spring–damper strut with tyre friction); adds drag and a pitching moment when extended.',
      [
        { label: 'Wheel radius', value: `${fmt(leg.wheelRadius, 2)} m`, tag: 'EST' },
        { label: 'Strut stroke', value: `${fmt(leg.strokeMax, 2)} m`, tag: 'EST' },
        { label: 'Strut stiffness', value: `${fmt(leg.stiffness / 1e3, 0)} kN/m`, tag: 'EST' },
        { label: 'Strut damping', value: `${fmt(leg.damping / 1e3, 0)} kN·s/m`, tag: 'EST' },
        { label: 'Steerable / braked', value: `${leg.steerable ? 'steerable' : 'fixed'} / ${leg.braked ? 'braked' : 'unbraked'}`, tag: 'EST' },
      ],
      isNose ? [0, 0, 1.0] : [0, 0.4 * s, 1.0],
    );
    const P = leg.pivot;
    const A = { x: leg.contact.x, y: leg.contact.y, z: leg.contact.z - leg.wheelRadius }; // axle (z down)
    const rel = (p: Vec3): Vec3 => ({ x: p.x - P.x, y: p.y - P.y, z: p.z - P.z });
    const legPivot = new THREE.Group();
    legPivot.position.set(P.x, P.y, P.z);
    legPivot.name = `${id}:leg`;
    rec.group.add(legPivot);
    const o = { internal: true };
    const ra = rel(A);
    if (isNose) {
      const M = { x: ra.x * 0.55, y: 0, z: ra.z * 0.55 };
      this.addMesh(rec, cylinderBetween({ x: 0, y: 0, z: -0.05 }, M, 0.075, 12), this.mats.gearLeg, o, legPivot);
      this.addMesh(rec, cylinderBetween(M, { x: ra.x, y: 0, z: ra.z - 0.02 }, 0.052, 12), this.mats.strut, o, legPivot);
      this.addMesh(rec, cylinderBetween({ x: ra.x, y: -0.25, z: ra.z }, { x: ra.x, y: 0.25, z: ra.z }, 0.035, 10), this.mats.gearLeg, o, legPivot);
      for (const dy of [-0.17, 0.17]) {
        const w = wheelGeometries({ x: ra.x, y: dy, z: ra.z }, leg.wheelRadius, 0.16, this.quality === 'high' ? 28 : 16);
        this.addMesh(rec, w.tyre, this.mats.tyre, o, legPivot);
        this.addMesh(rec, w.hub, this.mats.hub, o, legPivot);
      }
      // Torque link and taxi light.
      this.addMesh(rec, cylinderBetween({ x: M.x + 0.12, y: 0, z: M.z + 0.05 }, { x: ra.x + 0.1, y: 0, z: ra.z - 0.1 }, 0.02, 6), this.mats.gearLeg, o, legPivot);
      const lamp = cylinderBetween({ x: M.x * 0.6 + 0.07, y: 0, z: M.z * 0.6 }, { x: M.x * 0.6 + 0.13, y: 0, z: M.z * 0.6 }, 0.045, 12);
      this.addMesh(rec, lamp, this.mats.light, { internal: true, noShadow: true }, legPivot);
    } else {
      const K = { x: ra.x, y: ra.y - 0.2 * s, z: ra.z - 0.12 };
      const M = { x: K.x * 0.5, y: K.y * 0.5, z: K.z * 0.5 };
      this.addMesh(rec, cylinderBetween({ x: 0, y: 0, z: -0.05 }, M, 0.11, 14), this.mats.gearLeg, o, legPivot);
      this.addMesh(rec, cylinderBetween(M, K, 0.078, 14), this.mats.strut, o, legPivot);
      this.addMesh(rec, cylinderBetween({ x: ra.x, y: ra.y - 0.22 * s, z: ra.z }, { x: ra.x, y: ra.y, z: ra.z }, 0.05, 10), this.mats.gearLeg, o, legPivot);
      const w = wheelGeometries(ra, leg.wheelRadius, 0.3, this.quality === 'high' ? 32 : 16);
      this.addMesh(rec, w.tyre, this.mats.tyre, o, legPivot);
      this.addMesh(rec, w.hub, this.mats.hub, o, legPivot);
      // Side brace.
      this.addMesh(rec, cylinderBetween({ x: M.x * 0.9, y: M.y * 0.9, z: M.z * 0.9 }, { x: 0.35, y: -0.38 * s, z: 0.02 }, 0.03, 8), this.mats.gearLeg, o, legPivot);
    }
    const stow = new THREE.Quaternion();
    if (isNose) stow.setFromAxisAngle(new THREE.Vector3(0, 1, 0), GEAR_BAYS.noseStowPitch);
    else {
      const qp = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), GEAR_BAYS.mainStowPitch);
      const qr = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), s * GEAR_BAYS.mainStowRoll);
      stow.copy(qp).multiply(qr);
    }
    // The nose leg also rises slightly into its bay as it folds (keeps the folded strut inside the skin).
    this.gearLegs.push({ pivot: legPivot, stow, base: legPivot.position.clone(), lift: isNose ? 0.09 : 0 });

    // Doors (curved, following the skin) and dark bay wells.
    if (isNose) {
      const B = GEAR_BAYS.nose;
      for (const sd of [1, -1] as const) {
        const grid = (off: number, hwScale: number) => linspace(B.x0, B.x1, 8).map((X) => {
          const sec = fuselageSection(X);
          return linspace(0, sd * B.halfWidth * hwScale, 4).map((y) => bv(X, y, fuselageLowerZ(sec, y) - off));
        });
        this.addDoor(rec, grid(0.012, 1), grid(0.005, 0.96), sd);
      }
    } else {
      const B = GEAR_BAYS.main;
      const grid = (off: number, shrink: number) => linspace(B.x0 + shrink, B.x1 - shrink, 8).map((X) => {
        const sec = nacelleSection(X);
        // Arc on the nacelle underside between bottom-centre and lower-outboard.
        // t = −π/2 is bottom centre, t → 0 is outboard (see nacelleRingPoint).
        return linspace(-Math.PI / 2 + 0.05, -Math.PI / 2 + 0.95, 5).map((t) => {
          const r = nacelleRingPoint(sec, t, -off);
          return bv(X, s * r.Y, r.Z);
        });
      });
      this.addDoor(rec, grid(0.012, 0), grid(0.005, 0.03), s);
    }
  }

  /** Curved gear door hinged along its outboard edge, plus the dark bay well it covers. */
  private addDoor(rec: CompRecord, door: Vec3[][], well: Vec3[][], outward: 1 | -1): void {
    const lastJ = door[0].length - 1;
    const h0 = door[0][lastJ], h1 = door[door.length - 1][lastJ];
    const axis = new THREE.Vector3(h1.x - h0.x, h1.y - h0.y, h1.z - h0.z).normalize();
    const pivot = new THREE.Group();
    pivot.position.set(h0.x, h0.y, h0.z);
    rec.group.add(pivot);
    const acc = new MeshAccumulator();
    acc.addGrid(door, { expect: () => ({ x: 0, y: 0, z: 1 }) });
    const g = acc.toGeometry();
    g.translate(-h0.x, -h0.y, -h0.z);
    this.addMesh(rec, g, this.mats.door, {}, pivot);
    // Choose the opening direction that swings the door outboard and down.
    const mid = door[Math.floor(door.length / 2)][0];
    const c = new THREE.Vector3(mid.x - h0.x, mid.y - h0.y, mid.z - h0.z);
    const score = (ang: number) => {
      const r = c.clone().applyAxisAngle(axis, ang);
      return r.y * outward + r.z;
    };
    const open = 85 * DEG;
    const angle = score(open) >= score(-open) ? open : -open;
    this.gearDoors.push({ pivot, axis, angle });
    const wacc = new MeshAccumulator();
    wacc.addGrid(well, { expect: () => ({ x: 0, y: 0, z: 1 }) });
    const wm = this.addMesh(rec, wacc.toGeometry(), this.mats.bay, { noShadow: true, noPick: true });
    this.bayWells.push(wm);
  }

  private setGear(g: number): void {
    const v = clamp(Number.isFinite(g) ? g : 1, 0, 1);
    if (v === this.gearValue) return;
    this.gearValue = v;
    const ext = smooth(0.15, 1.0, v);
    for (const l of this.gearLegs) {
      l.pivot.quaternion.slerpQuaternions(l.stow, this.identityQ, ext);
      l.pivot.position.copy(l.base);
      l.pivot.position.z -= l.lift * (1 - ext); // body −z = up
    }
    const open = smooth(0.0, 0.18, v);
    for (const d of this.gearDoors) d.pivot.quaternion.setFromAxisAngle(d.axis, d.angle * open);
    for (const w of this.bayWells) w.visible = v > 0.005;
    for (const l of this.gearLegs) l.pivot.visible = v > 0.001 || this.mode !== 'solid';
  }
}

// ───────────────────────────── helpers ─────────────────────────────

function isVisibleInHierarchy(o: THREE.Object3D): boolean {
  let p: THREE.Object3D | null = o;
  while (p) {
    if (!p.visible) return false;
    p = p.parent;
  }
  return true;
}

function leSweepDeg(p: SurfacePlanform): number {
  const dx = p.rootLE.x - p.tipLE.x;
  const dy = Math.hypot(p.tipLE.y - p.rootLE.y, p.tipLE.z - p.rootLE.z);
  return (Math.atan2(dx, dy) * 180) / Math.PI;
}
