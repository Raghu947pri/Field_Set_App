// Phase 2 cleanroom architecture in 3D, generated from /api/v1/cleanroom/architecture:
// FFU ceiling, supply plenum, return chases with dry cooling coils, waffle slab and raised floor,
// sub-fab columns, tool support equipment and utility mains, monitoring sensors, the gowning
// building interior, personnel, the pressure map with live door states, ISO 14644-1 sample
// points and airflow particles that follow the real return path (schematic, not CFD).
import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { ArchBox, CertificationResult, CleanroomArchitecture, Facility, Layout, Zone } from '../types';
import { boxFromRect, CENTER, setWorld, toWorld } from './coords';

export type LayerId = 'structure' | 'ceiling' | 'plenum' | 'chases' | 'columns' | 'subfab' | 'mains' | 'people' | 'sensors' | 'pressure' | 'certification';
export type FabLevel = 'cleanroom' | 'subfab' | 'section';

export const LAYERS: { id: LayerId; label: string; on: boolean }[] = [
  { id: 'structure', label: 'Waffle slab & raised floor', on: true },
  { id: 'ceiling', label: 'FFU ceiling', on: false },
  { id: 'plenum', label: 'Supply plenum', on: false },
  { id: 'chases', label: 'Return chases & dry coils', on: true },
  { id: 'columns', label: 'Sub-fab columns', on: true },
  { id: 'subfab', label: 'Sub-fab support equipment', on: true },
  { id: 'mains', label: 'Utility mains', on: true },
  { id: 'people', label: 'Personnel', on: true },
  { id: 'sensors', label: 'Monitoring sensors', on: false },
  { id: 'pressure', label: 'Pressure map & doors', on: false },
  { id: 'certification', label: 'Certification sample points', on: true },
];

/** Layers that sit on the cleanroom level and are hidden when looking at the sub-fab. */
const CLEANROOM_LEVEL = new Set<LayerId>(['structure', 'ceiling', 'plenum', 'people', 'pressure', 'certification', 'sensors']);

export const SUBFAB_STYLE: Record<string, { color: string; label: string }> = {
  dry_pump: { color: '#5c6bc0', label: 'Dry vacuum pump' },
  abatement: { color: '#ffa726', label: 'Point-of-use abatement' },
  chiller: { color: '#29b6f6', label: 'Process chiller / heat exchanger' },
  rf_rack: { color: '#455a64', label: 'RF generator rack' },
  euv_source: { color: '#ab47bc', label: 'EUV source modules' },
};

export const SERVICE_STYLE: Record<string, { color: string; label: string }> = {
  pcw_supply: { color: '#1e88e5', label: 'PCW supply' },
  pcw_return: { color: '#90caf9', label: 'PCW return' },
  upw_supply: { color: '#e0f7fa', label: 'UPW supply' },
  upw_return: { color: '#80deea', label: 'UPW return' },
  cda: { color: '#fdd835', label: 'Compressed dry air' },
  n2: { color: '#66bb6a', label: 'Nitrogen' },
  exhaust_acid: { color: '#ef5350', label: 'Acid exhaust' },
  exhaust_alkaline: { color: '#ab47bc', label: 'Alkaline exhaust' },
  exhaust_solvent: { color: '#8d6e63', label: 'Solvent exhaust' },
  exhaust_general: { color: '#9e9e9e', label: 'General exhaust' },
};

const DOOR_COLORS = { closed: '#43a047', open: '#ffb300', held: '#e53935' } as const;
const SUPPLY = new THREE.Color('#4fc3f7');
const RETURN = new THREE.Color('#ff8a65');
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

interface Person { zone: string; x: number; y: number; z: number; y0: number; y1: number; x0: number; x1: number; dir: number; speed: number; free: boolean }

function gridTexture(bg: string, fg: string, cells: number, hole: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = fg;
  const pitch = 128 / cells;
  const size = pitch * hole;
  for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) g.fillRect(i * pitch + (pitch - size) / 2, j * pitch + (pitch - size) / 2, size, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function pressureColor(p: number, status: string): THREE.Color {
  if (status === 'NEGATIVE') return new THREE.Color('#e53935');
  if (status === 'LOW') return new THREE.Color('#ffb300');
  const c = new THREE.Color();
  c.setHSL(0.58 - THREE.MathUtils.clamp(p / 25, 0, 1) * 0.12, 0.75, 0.62 - THREE.MathUtils.clamp(p / 25, 0, 1) * 0.22);
  return c;
}

export class CleanroomView {
  readonly group = new THREE.Group();
  level: FabLevel = 'cleanroom';
  private layers = new Map<LayerId, THREE.Group>();
  private layerOn = new Map<LayerId, boolean>();
  private forced = new Set<LayerId>();
  private interior = new THREE.Group();
  private glow: { mat: THREE.MeshStandardMaterial; k: number }[] = [];
  private zones = new Map<string, Zone>();
  private archZones = new Map<string, CleanroomArchitecture['zones'][number]>();
  private zoneVel = new Map<string, number>();
  private labels: CSS2DObject[] = [];
  private labelsOn = false;
  private spaces = new Map<string, { mat: THREE.MeshBasicMaterial; edge: THREE.LineBasicMaterial; div: HTMLDivElement; name: string }>();
  private doors = new Map<string, THREE.MeshBasicMaterial>();
  private subfabMeshes: { mesh: THREE.InstancedMesh; kind: string; refs: (string | null)[] }[] = [];
  private bodyMesh!: THREE.InstancedMesh;
  private headMesh!: THREE.InstancedMesh;
  private persons: Person[] = [];
  private readonly maxPeople = 480;
  private pins!: THREE.InstancedMesh;
  private readonly maxPins = 800;
  private airflow: THREE.Points | null = null;
  private airflowOn = false;
  private flow: { params: Float32Array; strips: [number, number, number, number][][]; zones: Zone[] } | null = null;
  private section: THREE.Group | null = null;
  private labelRange = Infinity;
  private camera: THREE.Camera | null = null;

  constructor(private arch: CleanroomArchitecture, private layout: Layout) {
    for (const z of layout.zones) this.zones.set(z.id, z);
    for (const z of arch.zones) {
      this.archZones.set(z.id, z);
      this.zoneVel.set(z.id, z.design_velocity_mps);
    }
    for (const l of LAYERS) {
      const g = new THREE.Group();
      g.name = `layer-${l.id}`;
      this.layers.set(l.id, g);
      this.layerOn.set(l.id, l.on);
      this.group.add(g);
    }
    this.group.add(this.interior);
    this.buildStructure();
    this.buildGowning();
    this.buildCeiling();
    this.buildPlenumAndChases();
    this.buildColumns();
    this.buildSubfab();
    this.buildMains();
    this.buildPeople();
    this.buildSensors();
    this.buildPressure();
    this.buildPins();
    this.applyVisibility();
  }

  // ------------------------------------------------------------------ helpers
  private layer(id: LayerId): THREE.Group {
    return this.layers.get(id)!;
  }

  private mat(color: string, opts: THREE.MeshStandardMaterialParameters = {}, glow = 0): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.1, ...opts });
    if (glow > 0) {
      m.emissive = new THREE.Color(color);
      m.emissiveIntensity = 0;
      this.glow.push({ mat: m, k: glow });
    }
    return m;
  }

  private ghost(color: string, opacity: number): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, transparent: true, opacity, depthWrite: false, roughness: 0.9, side: THREE.DoubleSide });
  }

  private boxes(boxes: ArchBox[], material: THREE.Material): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(UNIT_BOX, material, Math.max(boxes.length, 1));
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const s = new THREE.Vector3();
    boxes.forEach(([, x, y, z, sx, sy, h], i) => mesh.setMatrixAt(i, m4.compose(setWorld(v, x, y, z + h / 2), q, s.set(sx, h, sy))));
    mesh.count = boxes.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }

  private label(text: string, x: number, y: number, z: number, cls = 'alabel'): CSS2DObject {
    const div = document.createElement('div');
    div.className = cls;
    div.innerHTML = text;
    const obj = new CSS2DObject(div);
    obj.position.copy(toWorld(x, y, z));
    obj.visible = false;
    this.labels.push(obj);
    return obj;
  }

  private levelZ(id: string, fallback: [number, number]): [number, number] {
    const lv = this.arch.levels.find((l) => l.id === id);
    return lv ? [lv.z0, lv.z1] : fallback;
  }

  // ---------------------------------------------------------------- structure
  private buildStructure(): void {
    const g = this.layer('structure');
    const ballroom = this.arch.spaces.find((s) => s.id === 'BALLROOM');
    if (!ballroom) return;
    const [x0, y0, x1, y1] = ballroom.rect;
    const [wz0, wz1] = this.levelZ('WAFFLE', [8.1, 9.0]);
    const [rz0, rz1] = this.levelZ('RAISED', [9.0, 9.6]);
    const waffleTex = gridTexture('#8d959c', '#2f353b', 2, 0.55);
    waffleTex.repeat.set((x1 - x0) / 2.4, (y1 - y0) / 2.4);
    const waffle = boxFromRect(ballroom.rect, wz0, wz1 - wz0, new THREE.MeshStandardMaterial({ map: waffleTex, roughness: 0.95 }));
    waffle.receiveShadow = true;
    const tileTex = gridTexture('#cfd5da', '#9aa4ad', 4, 0.3);
    tileTex.repeat.set((x1 - x0) / 2.4, (y1 - y0) / 2.4);
    const raised = boxFromRect(ballroom.rect, rz0, rz1 - rz0 - 0.04, new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.8 }));
    raised.receiveShadow = true;
    g.add(waffle, raised);
    g.add(this.label('Waffle slab · raised floor<span>return air through perforated tiles and slab openings</span>', x0 + 30, y0 - 2, wz0 - 1));
    // receiving dock annex east of the material airlock (FAB1 envelope node DOCK)
    const dock = this.arch.spaces.find((s) => s.id === 'DOCK');
    if (dock) {
      const base = boxFromRect(dock.rect, 0, dock.floor_z, this.mat('#aab4bd', { roughness: 0.9 }));
      const shell = boxFromRect(dock.rect, dock.floor_z, 4.5, this.ghost('#cfd8dc', 0.35));
      this.interior.add(base, shell);
    }
  }

  /** Gowning building interior on the cleanroom level: lobby, pre-gown, gowning room, air showers. */
  private buildGowning(): void {
    const g = this.interior;
    const gown = this.layout.campus.buildings.find((b) => b.id === 'GOWN');
    if (!gown) return;
    const rooms = this.arch.spaces.filter((s) => s.building === 'GOWN');
    if (!rooms.length) return;
    const z = rooms[0].floor_z;
    g.add(boxFromRect(gown.rect, z - 0.3, 0.3, this.mat('#9aa3ab', { roughness: 0.95 })));
    // suspended ceiling of the gowning level
    g.add(boxFromRect([gown.rect[0] + 0.6, gown.rect[1] + 0.6, gown.rect[2] - 0.6, gown.rect[3] - 0.6], z + 3.2, 0.05,
      new THREE.MeshStandardMaterial({ color: '#e6ebef', roughness: 0.9, side: THREE.DoubleSide, emissive: '#e6ebef', emissiveIntensity: 0.5 })));
    const floorColors: Record<string, string> = { LOBBY: '#cfd8dc', PRE: '#e3f2fd', GOWN: '#e8f5e9', SHOWER: '#e1f5fe' };
    for (const r of rooms) {
      g.add(boxFromRect(r.rect, z, 0.05, this.mat(floorColors[r.id] ?? '#eceff1', { roughness: 0.6 }, 0.35)));
      g.add(this.label(r.name.replace(/\s*\(.*\)$/, ''), (r.rect[0] + r.rect[2]) / 2, r.rect[1] + 3, z + 3.2, 'alabel room'));
    }
    // partitions with door openings at the door positions
    const glass = this.ghost('#b3e5fc', 0.3);
    const doorsAtX = new Map<number, number[]>();
    for (const d of this.arch.doors) {
      const [dx, dy] = d.xy;
      if (dx >= gown.rect[0] && dx <= gown.rect[2] + 0.1) doorsAtX.set(dx, [...(doorsAtX.get(dx) ?? []), dy]);
    }
    for (const r of rooms.filter((rr) => rr.id !== 'SHOWER')) {
      const wx = r.rect[2];
      if (wx >= gown.rect[2]) continue;
      const gaps = (doorsAtX.get(wx) ?? []).sort((a, b) => a - b);
      let yStart = r.rect[1];
      for (const gy of [...gaps, r.rect[3] + 1]) {
        const yEnd = Math.min(gy - 0.9, r.rect[3]);
        if (yEnd > yStart + 0.2) g.add(boxFromRect([wx - 0.1, yStart, wx + 0.1, yEnd], z, 3.0, glass));
        yStart = gy + 0.9;
      }
    }
    // two air-shower tunnels with nozzle strips
    const shower = rooms.find((r) => r.id === 'SHOWER');
    if (shower) {
      const [sx0, sy0, sx1, sy1] = shower.rect;
      const tunnel = this.ghost('#81d4fa', 0.32);
      const nozzle = this.mat('#607d8b');
      const mid = (sy0 + sy1) / 2;
      for (const cy of [mid - 5.5, mid + 5.5]) {
        g.add(boxFromRect([sx0 + 0.3, cy - 1.0, sx1 - 0.3, cy + 1.0], z, 2.4, tunnel));
        for (const side of [-0.95, 0.95]) g.add(boxFromRect([sx0 + 0.6, cy + side - 0.05, sx1 - 0.6, cy + side + 0.05], z + 0.4, 1.7, nozzle));
      }
    }
    // gowning benches and garment cabinets
    const bench = this.mat('#b0bec5');
    for (const r of rooms) {
      if (r.id === 'PRE') g.add(boxFromRect([(r.rect[0] + r.rect[2]) / 2 - 0.25, r.rect[1] + 6, (r.rect[0] + r.rect[2]) / 2 + 0.25, r.rect[3] - 6], z, 0.45, bench));
      if (r.id === 'GOWN') {
        for (let y = r.rect[1] + 4; y < r.rect[3] - 4; y += 4) {
          if (Math.abs(y - 530) < 3) continue;
          g.add(boxFromRect([r.rect[0] + 0.3, y, r.rect[0] + 1.0, y + 3], z, 2.1, bench));
        }
      }
    }
  }

  // ------------------------------------------------------------------ ceiling
  private buildCeiling(): void {
    const g = this.layer('ceiling');
    const strips = this.arch.ffu_strips;
    const mod = this.arch.ffu_module_m;
    // ceiling surfaces face down, away from sun and sky: give them the glow of the cleanroom lighting
    const ffu = new THREE.InstancedMesh(UNIT_BOX, new THREE.MeshStandardMaterial({ color: '#f5f7f9', roughness: 0.45, emissive: '#e3e9ee', emissiveIntensity: 0.6 }), strips.length);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const s = new THREE.Vector3();
    const joints: number[] = [];
    strips.forEach(([, x, y0, y1, z], i) => {
      // filter faces protrude 5 cm below the ceiling grid; fan boxes sit in the plenum above
      ffu.setMatrixAt(i, m4.compose(setWorld(v, x, (y0 + y1) / 2, z + 0.13), q, s.set(mod * 0.97, 0.36, y1 - y0)));
      for (let y = y0; y <= y1 + 1e-6; y += mod) {
        const a = toWorld(x - mod / 2, y, z - 0.06);
        const b = toWorld(x + mod / 2, y, z - 0.06);
        joints.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    });
    ffu.instanceMatrix.needsUpdate = true;
    const jg = new THREE.BufferGeometry();
    jg.setAttribute('position', new THREE.Float32BufferAttribute(joints, 3));
    g.add(ffu, new THREE.LineSegments(jg, new THREE.LineBasicMaterial({ color: '#7b8794' })));
    const panel = new THREE.MeshStandardMaterial({ color: '#dde2e7', roughness: 0.9, side: THREE.DoubleSide, emissive: '#cfd6dc', emissiveIntensity: 0.55 });
    const amber = new THREE.MeshStandardMaterial({ color: '#f3dc8a', roughness: 0.9, side: THREE.DoubleSide, emissive: '#ffcf4d', emissiveIntensity: 0.5 });
    for (const z of this.layout.zones) {
      const h = this.archZones.get(z.id)?.height_m ?? 7;
      g.add(boxFromRect(z.rect, z.floor_z + h - 0.02, 0.02, z.yellow_light ? amber : panel));
    }
    // AMHS spine between the zone rows of the ballroom
    const fabZones = this.layout.zones.filter((z) => z.building === 'FAB1');
    const south = fabZones.filter((z) => z.side === 'S');
    const north = fabZones.filter((z) => z.side === 'N');
    if (south.length && north.length) {
      const y0 = Math.max(...south.map((z) => z.rect[3]));
      const y1 = Math.min(...north.map((z) => z.rect[1]));
      const x0 = Math.min(...fabZones.map((z) => z.rect[0]));
      const x1 = Math.max(...fabZones.map((z) => z.rect[2]));
      const h = this.archZones.get(south[0].id)?.height_m ?? 7;
      if (y1 > y0) g.add(boxFromRect([x0, y0, x1, y1], south[0].floor_z + h - 0.02, 0.02, panel));
    }
  }

  // ------------------------------------------------------- plenum and return path
  private buildPlenumAndChases(): void {
    const p = this.arch.plenum;
    const plenum = boxFromRect(p.rect, p.z0, p.z1 - p.z0, this.ghost('#81d4fa', 0.1));
    this.layer('plenum').add(plenum, this.label('Supply plenum<span>pressurised, feeds every FFU</span>', (p.rect[0] + p.rect[2]) / 2, p.rect[3] - 8, p.z1 + 1));
    const g = this.layer('chases');
    const chaseMat = this.ghost('#ffab91', 0.16);
    const grille = this.ghost('#90a4ae', 0.28);
    const [, cz1] = this.levelZ('CLEANROOM', [9.6, 16.6]);
    const [floorZ] = this.levelZ('CLEANROOM', [9.6, 16.6]);
    for (const c of this.arch.chases) {
      const [x0, y0, x1, y1] = c.rect;
      g.add(boxFromRect(c.rect, c.z0, c.z1 - c.z0, chaseMat));
      const wall: [number, number, number, number] = c.side === 'N' ? [x0, y0, x1, y0 + 0.25] : [x0, y1 - 0.25, x1, y1];
      g.add(boxFromRect(wall, floorZ, cz1 - floorZ, grille));
      if (x1 - x0 > 100) g.add(this.label(`${c.name}<span>${c.dcc_modules} dry-coil modules · ${c.face_area_m2.toLocaleString()} m² face</span>`, (x0 + x1) / 2, (y0 + y1) / 2, c.z1 + 2));
    }
    g.add(this.boxes(this.arch.dcc, this.mat('#4dd0e1', { roughness: 0.5, metalness: 0.4 }, 0.3)));
  }

  private buildColumns(): void {
    const size = this.arch.column_size_m;
    const [, top] = this.levelZ('SUBFAB', [0, 8.1]);
    const boxes: ArchBox[] = this.arch.columns.map(([x, y]) => ['column', x, y, 0, size, size, top, null]);
    this.layer('columns').add(this.boxes(boxes, this.mat('#a1a8ae', { roughness: 0.95 }, 0.2)));
  }

  private buildSubfab(): void {
    const g = this.layer('subfab');
    const byKind = new Map<string, ArchBox[]>();
    for (const b of this.arch.subfab_boxes) byKind.set(b[0], [...(byKind.get(b[0]) ?? []), b]);
    for (const [kind, boxes] of byKind) {
      const mesh = this.boxes(boxes, this.mat(SUBFAB_STYLE[kind]?.color ?? '#90a4ae', { roughness: 0.55, metalness: 0.25 }, 0.35));
      mesh.userData.kind = kind;
      this.subfabMeshes.push({ mesh, kind, refs: boxes.map((b) => b[7]) });
      g.add(mesh);
    }
    const ballroom = this.arch.spaces.find((s) => s.id === 'BALLROOM');
    if (ballroom) g.add(this.label('Sub-fab<span>pumps, abatement, chillers, RF and power under every tool</span>', ballroom.rect[0] + 40, ballroom.rect[1] + 20, 3));
  }

  private buildMains(): void {
    const g = this.layer('mains');
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 14);
    const mats = new Map<string, THREE.MeshStandardMaterial>();
    const up = new THREE.Vector3(0, 1, 0);
    for (const m of this.arch.mains) {
      if (!mats.has(m.service)) mats.set(m.service, this.mat(SERVICE_STYLE[m.service]?.color ?? '#9e9e9e', { roughness: 0.45, metalness: 0.35 }, 0.3));
      const material = mats.get(m.service)!;
      for (let i = 0; i < m.points.length - 1; i++) {
        const a = toWorld(...m.points[i]);
        const b = toWorld(...m.points[i + 1]);
        const dir = b.clone().sub(a);
        const len = dir.length();
        if (len < 0.01) continue;
        let mesh: THREE.Mesh;
        if (m.kind === 'pipe') {
          mesh = new THREE.Mesh(cyl, material);
          mesh.scale.set(m.size[0] / 2, len, m.size[0] / 2);
          mesh.quaternion.setFromUnitVectors(up, dir.normalize());
        } else {
          mesh = new THREE.Mesh(UNIT_BOX, material);
          const alongX = Math.abs(dir.x) >= Math.abs(dir.z);
          mesh.scale.set(alongX ? len : m.size[0], m.size[1], alongX ? m.size[0] : len);
        }
        mesh.position.copy(a.clone().add(b).multiplyScalar(0.5));
        mesh.userData.main = m.id;
        mesh.castShadow = true;
        g.add(mesh);
      }
    }
  }

  // ------------------------------------------------------------------ people
  private buildPeople(): void {
    const body = new THREE.CapsuleGeometry(0.24, 1.05, 4, 10);
    const head = new THREE.SphereGeometry(0.17, 12, 8);
    this.bodyMesh = new THREE.InstancedMesh(body, this.mat('#fafafa', { roughness: 0.8 }, 0.35), this.maxPeople);
    this.headMesh = new THREE.InstancedMesh(head, this.mat('#4fc3f7', { roughness: 0.3, metalness: 0.3 }, 0.35), this.maxPeople);
    this.bodyMesh.count = this.headMesh.count = 0;
    this.bodyMesh.castShadow = true;
    this.layer('people').add(this.bodyMesh, this.headMesh);
  }

  private newPerson(zone: string): Person | null {
    const z = this.zones.get(zone);
    if (z) {
      const aisles = z.aisles.length ? z.aisles : [{ x: (z.rect[0] + z.rect[2]) / 2, y0: z.rect[1], y1: z.rect[3] }];
      const a = aisles[Math.floor(Math.random() * aisles.length)];
      const y0 = Math.min(a.y0, a.y1) + 1.5;
      const y1 = Math.max(a.y0, a.y1) - 1.5;
      const x = a.x + (Math.random() < 0.5 ? -0.8 : 0.8);
      return { zone, x, y: y0 + Math.random() * Math.max(y1 - y0, 0.1), z: z.floor_z, x0: x, x1: x, y0, y1, dir: Math.random() < 0.5 ? -1 : 1, speed: 0.6 + Math.random() * 0.6, free: false };
    }
    const room = this.arch.spaces.find((s) => s.id === zone);
    if (!room) return null;
    const [rx0, ry0, rx1, ry1] = room.rect;
    return { zone, x: rx0 + 1 + Math.random() * (rx1 - rx0 - 2), y: ry0 + 4 + Math.random() * (ry1 - ry0 - 8), z: room.floor_z,
      x0: rx0 + 1, x1: rx1 - 1, y0: ry0 + 4, y1: ry1 - 4, dir: Math.random() < 0.5 ? -1 : 1, speed: 0.4 + Math.random() * 0.4, free: true };
  }

  /** Match the simulated head-counts (zone -> people) with walking figures. */
  setPeople(counts: Map<string, number>): void {
    const want = new Map(counts);
    const keep: Person[] = [];
    const have = new Map<string, number>();
    for (const p of this.persons) {
      const n = have.get(p.zone) ?? 0;
      if (n < (want.get(p.zone) ?? 0)) {
        keep.push(p);
        have.set(p.zone, n + 1);
      }
    }
    for (const [zone, n] of want) {
      for (let i = have.get(zone) ?? 0; i < n && keep.length < this.maxPeople; i++) {
        const p = this.newPerson(zone);
        if (p) keep.push(p);
      }
    }
    this.persons = keep;
  }

  private animatePeople(dt: number): void {
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    let i = 0;
    for (const p of this.persons) {
      if (p.free) {
        p.y += p.dir * p.speed * dt;
        p.x += Math.sin(p.y * 0.7) * 0.3 * dt;
        p.x = THREE.MathUtils.clamp(p.x, p.x0, p.x1);
      } else p.y += p.dir * p.speed * dt;
      if (p.y > p.y1) { p.y = p.y1; p.dir = -1; }
      if (p.y < p.y0) { p.y = p.y0; p.dir = 1; }
      this.bodyMesh.setMatrixAt(i, m4.compose(setWorld(v, p.x, p.y, p.z + 0.78), q, one));
      this.headMesh.setMatrixAt(i, m4.compose(setWorld(v, p.x, p.y, p.z + 1.66), q, one));
      i++;
    }
    this.bodyMesh.count = this.headMesh.count = i;
    this.bodyMesh.instanceMatrix.needsUpdate = true;
    this.headMesh.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------------ sensors
  private buildSensors(): void {
    const g = this.layer('sensors');
    const counters = this.arch.sensors.filter((s) => s.kind === 'particle_counter');
    const dps = this.arch.sensors.filter((s) => s.kind === 'dp_transmitter');
    const probe = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.12, 1, 8), this.mat('#26a69a', {}, 0.6), counters.length);
    const head = new THREE.InstancedMesh(new THREE.SphereGeometry(0.22, 10, 8), this.mat('#00e5ff', {}, 0.8), counters.length);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    counters.forEach((s, i) => {
      probe.setMatrixAt(i, m4.compose(setWorld(v, s.x, s.y, s.z - 0.5), q, one));
      head.setMatrixAt(i, m4.compose(setWorld(v, s.x, s.y, s.z + 0.05), q, one));
    });
    const dp = this.boxes(dps.map((s) => ['dp', s.x, s.y, s.z, 0.45, 0.45, 0.45, s.id] as ArchBox), this.mat('#ff7043', {}, 0.6));
    g.add(probe, head, dp);
  }

  // ----------------------------------------------------------------- pressure
  private buildPressure(): void {
    const g = this.layer('pressure');
    for (const s of this.arch.spaces) {
      const [x0, y0, x1, y1] = s.rect;
      const lift = s.id === 'BALLROOM' ? 0.25 : 0.35;
      const mat = new THREE.MeshBasicMaterial({ color: '#4fc3f7', transparent: true, opacity: s.id === 'BALLROOM' ? 0.18 : 0.4, depthWrite: false });
      const plane = boxFromRect(s.rect, s.floor_z + lift, 0.04, mat);
      const edgeMat = new THREE.LineBasicMaterial({ color: '#4fc3f7' });
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(x1 - x0, 0.04, y1 - y0)), edgeMat);
      edge.position.copy(plane.position);
      const [lx, ly] = s.label_xy;
      const label = this.label('', lx, ly, s.floor_z + (s.id === 'BALLROOM' || s.id === 'LITHO' ? 9 : 4.2), 'plabel');
      this.spaces.set(s.id, { mat, edge: edgeMat, div: label.element as HTMLDivElement, name: s.name });
      g.add(plane, edge, label);
    }
    for (const d of this.arch.doors) {
      const rooms = [d.a, d.b].map((id) => this.arch.spaces.find((s) => s.id === id)).filter((s) => s !== undefined);
      const z = rooms[0]?.floor_z ?? 0;
      // a door in a wall at x = const has its leaf in the y-z plane
      const inXWall = rooms.some((r) => Math.abs(r!.rect[0] - d.xy[0]) < 0.6 || Math.abs(r!.rect[2] - d.xy[0]) < 0.6);
      const mat = new THREE.MeshBasicMaterial({ color: DOOR_COLORS.closed, transparent: true, opacity: 0.6, depthWrite: false });
      const m = new THREE.Mesh(new THREE.BoxGeometry(inXWall ? 0.12 : 1.8, 2.3, inXWall ? 1.8 : 0.12), mat);
      m.position.copy(toWorld(d.xy[0], d.xy[1], z + 1.15));
      this.doors.set(d.id, mat);
      g.add(m);
    }
  }

  // -------------------------------------------------------------- certification
  private buildPins(): void {
    this.pins = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.35, 0.35, 2.4, 8), new THREE.MeshBasicMaterial(), this.maxPins);
    this.pins.count = 0;
    this.layer('certification').add(this.pins);
  }

  /** Sample locations of an ISO 14644-1 test: green within the class limits, red above. */
  showCertification(res: CertificationResult): void {
    const z = this.archZones.get(res.zone)?.floor_z ?? this.zones.get(res.zone)?.floor_z ?? 0;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const ok = new THREE.Color('#00e676');
    const bad = new THREE.Color('#ff1744');
    let n = 0;
    for (const loc of res.locations.slice(0, this.maxPins)) {
      this.pins.setMatrixAt(n, m4.compose(setWorld(v, loc.x, loc.y, z + 1.2), q, one));
      this.pins.setColorAt(n, loc.pass ? ok : bad);
      n++;
    }
    this.pins.count = n;
    this.pins.instanceMatrix.needsUpdate = true;
    if (this.pins.instanceColor) this.pins.instanceColor.needsUpdate = true;
    this.setLayer('certification', true);
  }

  clearCertification(): void {
    this.pins.count = 0;
  }

  // ------------------------------------------------------------------ airflow
  setAirflow(on: boolean): void {
    this.airflowOn = on;
    if (on && !this.airflow) this.buildAirflow();
    if (this.airflow) this.airflow.visible = on && this.level !== 'subfab';
  }

  private buildAirflow(): void {
    const zones = this.layout.zones.filter((z) => z.building === 'FAB1');
    const strips = zones.map((z) => this.arch.ffu_strips.filter((s) => s[0] === z.id).map(([, x, y0, y1, zc]) => [x, y0, y1, zc] as [number, number, number, number]));
    const n = 9000;
    const params = new Float32Array(n * 5); // zone, strip, u along strip, lateral, phase
    for (let i = 0; i < n; i++) {
      const zi = Math.floor(Math.random() * zones.length);
      params[i * 5] = zi;
      params[i * 5 + 1] = Math.floor(Math.random() * Math.max(strips[zi].length, 1));
      params[i * 5 + 2] = Math.random();
      params[i * 5 + 3] = Math.random() - 0.5;
      params[i * 5 + 4] = Math.random();
    }
    this.flow = { params, strips, zones };
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    this.airflow = new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.2, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false }));
    this.airflow.frustumCulled = false;
    this.group.add(this.airflow);
  }

  /** Circuit per particle: FFU -> room down-flow -> raised floor + waffle -> sub-fab -> return chase
   *  (through the dry coil) -> supply plenum -> back to its FFU. Speed scales with the live face velocity. */
  private updateAirflow(dt: number): void {
    if (!this.airflow || !this.airflow.visible || !this.flow) return;
    const { params: p, strips, zones } = this.flow;
    const pos = this.airflow.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = this.airflow.geometry.getAttribute('color') as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    const c = new THREE.Color();
    const mod = this.arch.ffu_module_m;
    const plenumZ = (this.arch.plenum.z0 + this.arch.plenum.z1) / 2;
    const [wz0] = this.levelZ('WAFFLE', [8.1, 9.0]);
    const chases = this.arch.chases;
    const dcc = this.arch.dcc[0];
    const coilZ = dcc ? dcc[3] : 14;
    for (let i = 0; i < pos.count; i++) {
      const z = zones[p[i * 5]];
      const st = strips[p[i * 5]][p[i * 5 + 1]];
      if (!st) continue;
      const [sx, sy0, sy1, ceil] = st;
      const x = sx + p[i * 5 + 3] * mod * 0.9;
      const y = sy0 + p[i * 5 + 2] * (sy1 - sy0);
      const vel = this.zoneVel.get(z.id) ?? z.face_velocity_mps;
      let ph = p[i * 5 + 4] + dt * (vel / 0.4) / 24;
      if (ph >= 1) ph -= 1;
      p[i * 5 + 4] = ph;
      // matching return chase on this side, nearest in x
      let best = chases[0];
      let bestD = Infinity;
      for (const ch of chases) {
        if (ch.side !== z.side) continue;
        const d = x < ch.rect[0] ? ch.rect[0] - x : x > ch.rect[2] ? x - ch.rect[2] : 0;
        if (d < bestD) { bestD = d; best = ch; }
      }
      const cx = THREE.MathUtils.clamp(x, best.rect[0] + 1, best.rect[2] - 1);
      const cy = (best.rect[1] + best.rect[3]) / 2;
      if (ph < 0.4) { // room down-flow
        const f = ph / 0.4;
        setWorld(v, x, y, ceil - f * (ceil - z.floor_z));
        c.copy(SUPPLY).lerp(RETURN, f * 0.35);
      } else if (ph < 0.47) { // raised floor and waffle slab
        const f = (ph - 0.4) / 0.07;
        setWorld(v, x, y, z.floor_z - f * (z.floor_z - wz0 + 1.5));
        c.copy(SUPPLY).lerp(RETURN, 0.35 + f * 0.4);
      } else if (ph < 0.66) { // sub-fab towards the chase
        const f = (ph - 0.47) / 0.19;
        setWorld(v, x + (cx - x) * f, y + (cy - y) * f, wz0 - 1.5 - Math.sin(f * Math.PI) * 1.5);
        c.copy(RETURN);
      } else if (ph < 0.84) { // up the chase, through the dry coil
        const f = (ph - 0.66) / 0.18;
        const zz = wz0 - 1.5 + f * (plenumZ - wz0 + 1.5);
        setWorld(v, cx, cy, zz);
        c.copy(RETURN).lerp(SUPPLY, THREE.MathUtils.clamp((zz - coilZ) / 2, 0, 1));
      } else { // plenum back to the FFU
        const f = (ph - 0.84) / 0.16;
        setWorld(v, cx + (x - cx) * f, cy + (y - cy) * f, plenumZ - Math.max(0, f - 0.85) / 0.15 * (plenumZ - ceil));
        c.copy(SUPPLY);
      }
      pos.setXYZ(i, v.x, v.y, v.z);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  // ---------------------------------------------------------------- live state
  update(f: Facility): void {
    const cs = f.cleanroom_system;
    if (!cs) return;
    const counts = new Map<string, number>();
    for (const z of f.cleanroom) {
      this.zoneVel.set(z.id, z.face_velocity_mps);
      counts.set(z.id, z.people);
    }
    // people in the gowning chain: split between pre-gown and the gowning room
    const g = Math.round(cs.personnel.gowning_in_progress);
    counts.set('PRE', Math.ceil(g / 2));
    counts.set('GOWN', Math.floor(g / 2));
    counts.set('LOBBY', Math.round(g / 3));
    this.setPeople(counts);
    for (const s of cs.spaces) {
      const ref = this.spaces.get(s.id);
      if (!ref) continue;
      const col = pressureColor(s.p_pa, s.status);
      ref.mat.color.copy(col);
      ref.edge.color.copy(col);
      ref.div.className = `plabel ${s.status !== 'OK' ? 'bad' : ''}`;
      ref.div.innerHTML = `${ref.name.replace(/\s*\(.*\)$/, '').replace(/ \/.*$/, '')} <b>${s.p_pa.toFixed(1)} Pa</b>`;
      ref.div.title = `set point ${s.target_pa.toFixed(1)} Pa · alarm below ${s.alarm_below_pa.toFixed(1)} Pa · ${s.status}`;
    }
    for (const l of cs.links) {
      const mat = this.doors.get(l.id);
      if (mat) mat.color.set(DOOR_COLORS[l.state as keyof typeof DOOR_COLORS] ?? DOOR_COLORS.closed);
    }
  }

  animate(dt: number): void {
    if (this.layer('people').visible) this.animatePeople(dt);
    this.updateAirflow(dt);
  }

  // --------------------------------------------------------------- visibility
  setLayer(id: LayerId, on: boolean): void {
    this.layerOn.set(id, on);
    this.applyVisibility();
  }

  isLayerOn(id: LayerId): boolean {
    return this.layerOn.get(id) ?? false;
  }

  /** Temporarily force a layer on (walk mode, section view) without changing the user's choice. */
  force(id: LayerId, on: boolean): void {
    if (on) this.forced.add(id);
    else this.forced.delete(id);
    this.applyVisibility();
  }

  setLevel(level: FabLevel): void {
    this.level = level;
    this.applyVisibility();
  }

  private applyVisibility(): void {
    for (const [id, g] of this.layers) {
      let on = (this.layerOn.get(id) ?? false) || this.forced.has(id);
      if (this.level === 'subfab' && CLEANROOM_LEVEL.has(id)) on = false;
      g.visible = on;
    }
    this.interior.visible = this.level !== 'subfab';
    if (this.airflow) this.airflow.visible = this.airflowOn && this.level !== 'subfab';
    this.updateLabels();
  }

  setLabels(on: boolean): void {
    this.labelsOn = on;
    this.updateLabels();
  }

  /** Walk mode: only labels within ``range`` metres of the camera (CSS labels ignore walls). */
  setLabelRange(camera: THREE.Camera | null, range: number): void {
    this.camera = camera;
    this.labelRange = range;
    this.updateLabels();
  }

  private updateLabels(): void {
    const cam = this.camera?.position;
    const wp = new THREE.Vector3();
    for (const l of this.labels) {
      let o: THREE.Object3D | null = l.parent;
      let visible = true;
      while (o && o !== this.group) {
        if (!o.visible) visible = false;
        o = o.parent;
      }
      const pressure = l.element.classList.contains('plabel');
      const section = l.element.classList.contains('slabel');
      visible = visible && (this.labelsOn || pressure || section);
      if (visible && cam && Number.isFinite(this.labelRange)) visible = l.getWorldPosition(wp).distanceTo(cam) < this.labelRange;
      l.visible = visible;
    }
  }

  /** Section view: outline of the cut and level markers at plan y (null hides them). */
  setSection(y: number | null): void {
    if (y !== null && !this.section) this.buildSection();
    if (this.section) {
      this.section.visible = y !== null;
      if (y !== null) this.section.position.z = -(y + 0.05 - CENTER.y);
    }
    this.updateLabels();
  }

  private buildSection(): void {
    const fab = this.layout.campus.buildings.find((b) => b.id === 'FAB1');
    if (!fab) return;
    const g = new THREE.Group();
    const [x0, , x1] = fab.rect;
    const top = Number(fab.height_m[0]);
    const pts: number[] = [];
    const seg = (xa: number, za: number, xb: number, zb: number) => {
      const a = toWorld(xa, CENTER.y, za);
      const b = toWorld(xb, CENTER.y, zb);
      pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
    };
    seg(x0, 0, x1, 0); seg(x1, 0, x1, top); seg(x1, top, x0, top); seg(x0, top, x0, 0);
    const levelPts: number[] = [];
    this.arch.levels.forEach((lv, i) => {
      const a = toWorld(x0 - 6, CENTER.y, lv.z0);
      const b = toWorld(x1, CENTER.y, lv.z0);
      levelPts.push(a.x, a.y, a.z, b.x, b.y, b.z);
      const lbl = this.label(`${lv.name.split(' (')[0]}<span>${lv.z0.toFixed(1)}-${lv.z1.toFixed(1)} m</span>`, x0 + 96 + (i % 2) * 30, CENTER.y, (lv.z0 + lv.z1) / 2, 'alabel slabel');
      g.add(lbl);
    });
    const outline = new THREE.BufferGeometry();
    outline.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const levels = new THREE.BufferGeometry();
    levels.setAttribute('position', new THREE.Float32BufferAttribute(levelPts, 3));
    g.add(new THREE.LineSegments(outline, new THREE.LineBasicMaterial({ color: '#ff5252' })),
      new THREE.LineSegments(levels, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55 })));
    this.section = g;
    this.group.add(g);
  }

  setNight(night: number): void {
    for (const { mat, k } of this.glow) mat.emissiveIntensity = night * k;
  }

  /** Clicked sub-fab equipment -> [kind, tool id]. */
  pick(ray: THREE.Raycaster): [string, string] | null {
    if (!this.layer('subfab').visible) return null;
    const hits = ray.intersectObjects(this.subfabMeshes.map((s) => s.mesh), false);
    if (!hits.length || hits[0].instanceId === undefined) return null;
    const entry = this.subfabMeshes.find((s) => s.mesh === hits[0].object);
    const ref = entry?.refs[hits[0].instanceId];
    return entry && ref ? [entry.kind, ref] : null;
  }
}
