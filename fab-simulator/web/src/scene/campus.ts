// Campus master plan geometry generated from /api/v1/layout (the same data the simulation uses).
import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { Building, Campus } from '../types';
import { boxFromRect, toWorld } from './coords';

export const CATEGORY_COLORS: Record<string, string> = {
  fab: '#d9dee5', expansion: '#cfd6c4', support: '#b7c3cf', office: '#c9c0dc', lab: '#b9a7dd', backend: '#bfe0d2',
  logistics: '#e2c9a0', utility: '#e9c49c', hazmat: '#e8a9a6', power: '#eadb93', site: '#b0b8bc',
};

/** Buildings drawn as walls + roof so the interior can be shown in cutaway (GOWN: gowning rooms). */
const INTERIOR_BUILDINGS = new Set(['FAB1', 'TEST', 'AP', 'GOWN']);

function windowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#ffd98a';
  for (let y = 6; y < 64; y += 16) for (let x = 4; x < 64; x += 12) if (Math.random() > 0.25) g.fillRect(x, y, 7, 8);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A doorway or pass-through cut into a building wall: plan rectangle crossing the wall, z range. */
export interface WallOpening {
  building: string;
  rect: [number, number, number, number];
  z0: number;
  z1: number;
}

/** Split an axis-aligned wall into boxes around the openings that cross it. */
function wallPieces(r: [number, number, number, number], height: number, openings: WallOpening[]): [[number, number, number, number], number, number][] {
  const [x0, y0, x1, y1] = r;
  const alongX = x1 - x0 >= y1 - y0;
  const lo = alongX ? x0 : y0;
  const hi = alongX ? x1 : y1;
  const cuts = openings
    .filter((o) => o.rect[0] < x1 && o.rect[2] > x0 && o.rect[1] < y1 && o.rect[3] > y0)
    .map((o) => ({ a: Math.max(lo, alongX ? o.rect[0] : o.rect[1]), b: Math.min(hi, alongX ? o.rect[2] : o.rect[3]), z0: o.z0, z1: o.z1 }))
    .sort((m, n) => m.a - n.a);
  const span = (a: number, b: number): [number, number, number, number] => (alongX ? [a, y0, b, y1] : [x0, a, x1, b]);
  const out: [[number, number, number, number], number, number][] = [];
  let pos = lo;
  for (const c of cuts) {
    if (c.a > pos) out.push([span(pos, c.a), 0, height]);
    if (c.z0 > 0) out.push([span(c.a, c.b), 0, c.z0]);
    if (c.z1 < height) out.push([span(c.a, c.b), c.z1, height - c.z1]);
    pos = Math.max(pos, c.b);
  }
  if (pos < hi) out.push([span(pos, hi), 0, height]);
  return out;
}

export interface BuildingObject {
  data: Building;
  shell: THREE.Object3D[];      // hidden / ghosted in cutaway
  pickable: THREE.Mesh[];
  label: CSS2DObject;
  center: THREE.Vector3;
}

export class CampusView {
  readonly group = new THREE.Group();
  readonly buildings = new Map<string, BuildingObject>();
  private glowMaterials: THREE.MeshStandardMaterial[] = [];
  private lamps: THREE.Mesh[] = [];
  private cutaway = false;
  private labelsVisible = true;

  constructor(private campus: Campus, private openings: WallOpening[] = []) {
    this.build();
  }

  private build(): void {
    const [W, H] = this.campus.site.extent_m;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(W + 600, H + 600), new THREE.MeshStandardMaterial({ color: '#7d9a62', roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.copy(toWorld(W / 2, H / 2, -0.05));
    ground.receiveShadow = true;
    this.group.add(ground);
    const site = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ color: '#93ad78', roughness: 1 }));
    site.rotation.x = -Math.PI / 2;
    site.position.copy(toWorld(W / 2, H / 2, 0.0));
    site.receiveShadow = true;
    this.group.add(site);
    // fence
    const fencePts = [[0, 0], [W, 0], [W, H], [0, H], [0, 0]].map(([x, y]) => toWorld(x, y, 2));
    this.group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(fencePts), new THREE.LineBasicMaterial({ color: '#d0d0d0' })));

    const roadMat = new THREE.MeshStandardMaterial({ color: '#55595e', roughness: 0.95 });
    for (const road of this.campus.roads) {
      for (let i = 0; i < road.points.length - 1; i++) {
        const [x0, y0] = road.points[i];
        const [x1, y1] = road.points[i + 1];
        const len = Math.hypot(x1 - x0, y1 - y0) + road.width_m;
        const geo = new THREE.BoxGeometry(Math.abs(x1 - x0) > 0.1 ? len : road.width_m, 0.12, Math.abs(y1 - y0) > 0.1 ? len : road.width_m);
        const m = new THREE.Mesh(geo, roadMat);
        m.position.copy(toWorld((x0 + x1) / 2, (y0 + y1) / 2, 0.06));
        m.receiveShadow = true;
        this.group.add(m);
      }
    }
    // street lamps along roads (glow at night)
    const lampGeo = new THREE.SphereGeometry(1.4, 8, 6);
    const lampMat = new THREE.MeshStandardMaterial({ color: '#333', emissive: '#ffcf7a', emissiveIntensity: 0 });
    this.glowMaterials.push(lampMat);
    for (const road of this.campus.roads) {
      for (let i = 0; i < road.points.length - 1; i++) {
        const [x0, y0] = road.points[i];
        const [x1, y1] = road.points[i + 1];
        const len = Math.hypot(x1 - x0, y1 - y0);
        const n = Math.floor(len / 60);
        for (let k = 1; k < n; k++) {
          const f = k / n;
          const lamp = new THREE.Mesh(lampGeo, lampMat);
          lamp.position.copy(toWorld(x0 + (x1 - x0) * f + road.width_m * 0.7, y0 + (y1 - y0) * f + road.width_m * 0.7, 9));
          this.lamps.push(lamp);
          this.group.add(lamp);
        }
      }
    }

    const tex = windowTexture();
    for (const b of this.campus.buildings) this.addBuilding(b, tex);
    this.addSiteObjects();
  }

  private addBuilding(b: Building, tex: THREE.CanvasTexture): void {
    const height = Number(b.height_m[0]);
    const color = CATEGORY_COLORS[b.category] ?? '#aaaaaa';
    const shell: THREE.Object3D[] = [];
    const pickable: THREE.Mesh[] = [];
    const [x0, y0, x1, y1] = b.rect;
    const center = toWorld((x0 + x1) / 2, (y0 + y1) / 2, height / 2);
    if (b.category === 'expansion' || b.category === 'site') {
      const pad = boxFromRect(b.rect, 0, Math.max(height, 0.2), new THREE.MeshStandardMaterial({ color, roughness: 1 }));
      pad.receiveShadow = true;
      pad.userData.buildingId = b.id;
      pickable.push(pad);
      this.group.add(pad);
    } else if (b.yard) {
      const pad = boxFromRect(b.rect, 0, 0.3, new THREE.MeshStandardMaterial({ color: '#a7a9a3', roughness: 1 }));
      pad.receiveShadow = true;
      pad.userData.buildingId = b.id;
      pickable.push(pad);
      this.group.add(pad);
      if (b.block) {
        const blk = boxFromRect(b.block, 0, height, new THREE.MeshStandardMaterial({ color, roughness: 0.8 }));
        blk.castShadow = blk.receiveShadow = true;
        blk.userData.buildingId = b.id;
        pickable.push(blk);
        this.group.add(blk);
      }
      if (b.cells) this.addCoolingTowerCells(b);
    } else if (INTERIOR_BUILDINGS.has(b.id)) {
      // shell made of walls + roof so the interior can be cut away
      const wallMat = new THREE.MeshStandardMaterial({ color, roughness: 0.7, transparent: true, opacity: 1 });
      const t = 0.6;
      const walls: [number, number, number, number][] = [[x0, y0, x1, y0 + t], [x0, y1 - t, x1, y1], [x0, y0, x0 + t, y1], [x1 - t, y0, x1, y1]];
      const mine = this.openings.filter((o) => o.building === b.id);
      for (const r of walls) {
        for (const [piece, z0, hgt] of wallPieces(r, height, mine)) {
          const w = boxFromRect(piece, z0, hgt, wallMat);
          w.castShadow = w.receiveShadow = true;
          w.userData.buildingId = b.id;
          w.userData.wall = true;
          shell.push(w);
          pickable.push(w);
          this.group.add(w);
        }
      }
      const roof = boxFromRect(b.rect, height - 0.5, 0.5, new THREE.MeshStandardMaterial({ color: '#c3c8ce', roughness: 0.9 }));
      roof.castShadow = roof.receiveShadow = true;
      roof.userData.buildingId = b.id;
      shell.push(roof);
      pickable.push(roof);
      this.group.add(roof);
      if (b.levels) {
        // sub-fab ground slab; the waffle slab, raised floor, columns, chases and sub-fab equipment
        // come from the cleanroom architecture (scene/cleanroom.ts)
        const slab = boxFromRect(b.rect, 0, 0.3, new THREE.MeshStandardMaterial({ color: '#8f979e', roughness: 0.95 }));
        slab.receiveShadow = true;
        slab.userData.keep = true;
        shell.push(slab);
        this.group.add(slab);
      } else {
        const floor = boxFromRect(b.rect, 0, 0.2, new THREE.MeshStandardMaterial({ color: '#c9ced3', roughness: 0.9 }));
        floor.receiveShadow = true;
        this.group.add(floor);
      }
      for (const eq of b.roof_equipment ?? []) {
        const n = eq.count;
        const [ex0, ey0, ex1, ey1] = eq.rect;
        const w = (ex1 - ex0) / n;
        const mat = new THREE.MeshStandardMaterial({ color: eq.type === 'scrubber' ? '#9fb7c9' : eq.type === 'voc' ? '#c9b49f' : '#b8bec4', roughness: 0.6 });
        for (let i = 0; i < n; i++) {
          const unit = boxFromRect([ex0 + i * w + 1, ey0, ex0 + (i + 1) * w - 1, ey1], height, eq.height, mat);
          unit.castShadow = true;
          shell.push(unit);
          this.group.add(unit);
          if (eq.type === 'scrubber') {
            const stack = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 14, 10), mat);
            stack.position.copy(toWorld(ex0 + (i + 0.5) * w, (ey0 + ey1) / 2, height + eq.height + 7));
            shell.push(stack);
            this.group.add(stack);
          }
        }
      }
    } else {
      const glow = ['office', 'lab', 'support'].includes(b.category);
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.75 });
      if (glow) {
        const t2 = tex.clone();
        t2.needsUpdate = true;
        t2.repeat.set(Math.max(1, (x1 - x0) / 20), Math.max(1, height / 8));
        mat.emissiveMap = t2;
        mat.emissive = new THREE.Color('#ffffff');
        mat.emissiveIntensity = 0;
        this.glowMaterials.push(mat);
      }
      const box = boxFromRect(b.rect, 0, height, mat);
      box.castShadow = box.receiveShadow = true;
      box.userData.buildingId = b.id;
      pickable.push(box);
      this.group.add(box);
    }
    const div = document.createElement('div');
    div.className = `blabel cat-${b.category}`;
    div.textContent = b.name.replace(/\s*\(.*\)$/, '');
    const label = new CSS2DObject(div);
    label.position.copy(toWorld((x0 + x1) / 2, (y0 + y1) / 2, Math.max(height, 4) + 8));
    this.group.add(label);
    this.buildings.set(b.id, { data: b, shell, pickable, label, center });
  }

  private addCoolingTowerCells(b: Building): void {
    const { rows, cols } = b.cells!;
    const [x0, y0, x1, y1] = b.rect;
    const cw = (x1 - x0 - 8) / cols;
    const ch = (y1 - y0 - 8) / rows;
    const cellMat = new THREE.MeshStandardMaterial({ color: '#cfd8dc', roughness: 0.8 });
    const fanMat = new THREE.MeshStandardMaterial({ color: '#607d8b', roughness: 0.5 });
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx0 = x0 + 4 + c * cw;
        const cy0 = y0 + 4 + r * ch;
        const cell = boxFromRect([cx0 + 0.6, cy0 + 0.6, cx0 + cw - 0.6, cy0 + ch - 0.6], 0, 12, cellMat);
        cell.castShadow = true;
        cell.userData.buildingId = b.id;
        this.group.add(cell);
        const fan = new THREE.Mesh(new THREE.CylinderGeometry(Math.min(cw, ch) * 0.35, Math.min(cw, ch) * 0.4, 3, 16), fanMat);
        fan.position.copy(toWorld(cx0 + cw / 2, cy0 + ch / 2, 13.5));
        this.group.add(fan);
      }
    }
  }

  private addSiteObjects(): void {
    const tankMat = new THREE.MeshStandardMaterial({ color: '#dfe3e6', roughness: 0.4, metalness: 0.3 });
    for (const t of this.campus.tanks) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(t.diameter_m / 2, t.diameter_m / 2, t.height_m, 28), tankMat);
      m.position.copy(toWorld(t.center[0], t.center[1], t.height_m / 2));
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
    }
    const boxMat = new THREE.MeshStandardMaterial({ color: '#7b8b6f', roughness: 0.7 });
    for (const b of this.campus.boxes) {
      const m = boxFromRect(b.rect, 0, b.height_m, boxMat);
      m.castShadow = true;
      this.group.add(m);
    }
    const rackMat = new THREE.MeshStandardMaterial({ color: '#8d6e63', roughness: 0.6 });
    const postGeo = new THREE.BoxGeometry(0.5, 1, 0.5);
    for (const rack of this.campus.pipe_racks) {
      this.addPolylineBeam(rack.points, rack.z_m, 3.0, 1.4, rackMat);
      for (let i = 0; i < rack.points.length - 1; i++) {
        const [x0, y0] = rack.points[i];
        const [x1, y1] = rack.points[i + 1];
        const len = Math.hypot(x1 - x0, y1 - y0);
        for (let d = 0; d <= len; d += 12) {
          const f = len > 0 ? d / len : 0;
          const post = new THREE.Mesh(postGeo, rackMat);
          post.scale.y = rack.z_m;
          post.position.copy(toWorld(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, rack.z_m / 2));
          this.group.add(post);
        }
      }
    }
    const bridgeMat = new THREE.MeshStandardMaterial({ color: '#80cbc4', roughness: 0.4, transparent: true, opacity: 0.85 });
    for (const br of this.campus.bridges) this.addPolylineBeam(br.points, br.z_m, br.width_m, 3.2, bridgeMat);
  }

  private addPolylineBeam(points: [number, number][], z: number, width: number, height: number, mat: THREE.Material): void {
    for (let i = 0; i < points.length - 1; i++) {
      const [x0, y0] = points[i];
      const [x1, y1] = points[i + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      const horizontal = Math.abs(x1 - x0) > Math.abs(y1 - y0);
      const geo = new THREE.BoxGeometry(horizontal ? len + width : width, height, horizontal ? width : len + width);
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(toWorld((x0 + x1) / 2, (y0 + y1) / 2, z));
      m.castShadow = true;
      this.group.add(m);
    }
  }

  setCutaway(on: boolean): void {
    this.cutaway = on;
    for (const [id, b] of this.buildings) {
      if (!INTERIOR_BUILDINGS.has(id)) continue;
      for (const o of b.shell) {
        const mesh = o as THREE.Mesh;
        if (mesh.userData.wall) {
          const mat = mesh.material as THREE.MeshStandardMaterial;
          mat.opacity = on ? 0.12 : 1;
          mat.depthWrite = !on;
        } else if (!mesh.userData.keep) {
          o.visible = !on;
        }
      }
    }
  }

  get isCutaway(): boolean {
    return this.cutaway;
  }

  setLabelsVisible(on: boolean): void {
    this.labelsVisible = on;
    for (const b of this.buildings.values()) b.label.visible = on;
  }

  get labelsOn(): boolean {
    return this.labelsVisible;
  }

  /** Night lighting: office windows and street lamps glow as daylight fades. */
  setDaylight(daylight: number): void {
    const night = 1 - daylight;
    for (const m of this.glowMaterials) m.emissiveIntensity = night * (m.emissiveMap ? 0.9 : 3.0);
  }

  pickables(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const b of this.buildings.values()) out.push(...b.pickable);
    return out;
  }
}
