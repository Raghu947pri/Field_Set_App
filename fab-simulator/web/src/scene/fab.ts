// Fab interior: cleanroom zones, procedurally composed tools (instanced), stockers, OHT track,
// FOUPs on load ports and the technical airflow visualisation.
import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { E10State, EquipmentType, Layout, ToolPlacement, Zone } from '../types';
import { boxFromRect, setWorld, toWorld } from './coords';

export const E10_COLORS: Record<E10State, string> = {
  PRD: '#2ecc71', SBY: '#f1c40f', ENG: '#3498db', SDT: '#e67e22', UDT: '#e74c3c', NST: '#7f8c8d',
};
export const E10_LABELS: Record<E10State, string> = {
  PRD: 'Productive', SBY: 'Standby', ENG: 'Engineering', SDT: 'Scheduled down', UDT: 'Unscheduled down', NST: 'Non-scheduled',
};
const CATEGORY_TOOL_COLORS: Record<string, string> = {
  LITHOGRAPHY: '#e8e2c8', ETCH: '#d9dde3', DEPOSITION: '#d4e2e4', THERMAL: '#e6dccf', IMPLANT: '#dcd3e6', CMP: '#d6d9cf',
  WET_PROCESS: '#cfdfe8', METROLOGY: '#dfe7f0', TEST: '#d5e8dd', BACKEND: '#d8e6d2', WAFER_HANDLING: '#e3e3e3',
};
const ISO_COLORS: Record<number, string> = { 5: '#3fa7d6', 6: '#59cd90', 7: '#fac05e', 8: '#f79d84' };

export type VizMode = 'normal' | 'technical' | 'engineering';

interface ToolRef {
  placement: ToolPlacement;
  type: EquipmentType;
  body: number;
  light: number;
  scanner: number; // instance index in the scanner-module mesh (litho cells), -1 otherwise
  ports: THREE.Vector3[];
}

function heatColor(v: number): THREE.Color {
  // 0 -> blue, 0.5 -> green, 0.8 -> yellow, 1 -> red
  const c = new THREE.Color();
  c.setHSL(THREE.MathUtils.clamp(0.66 - v * 0.66, 0, 0.66), 0.75, 0.5);
  return c;
}

export class FabView {
  readonly group = new THREE.Group();
  readonly tools = new Map<string, ToolRef>();
  readonly toolIds: string[] = [];
  private bodyMesh!: THREE.InstancedMesh;
  private lightMesh!: THREE.InstancedMesh;
  private scannerMesh: THREE.InstancedMesh | null = null;
  private foupMesh!: THREE.InstancedMesh;
  private zoneFloors = new Map<string, THREE.Mesh>();
  private zoneLabels: CSS2DObject[] = [];
  private toolLabels = new Map<string, CSS2DObject>();
  private highlight: THREE.Mesh;
  private airflow: THREE.Points | null = null;
  private airflowParams: Float32Array | null = null;
  private airflowZones: Zone[] = [];
  vizMode: VizMode = 'normal';
  readonly maxFoups = 1200;

  constructor(private layout: Layout, private types: Map<string, EquipmentType>) {
    this.buildZones();
    this.buildTools();
    this.buildStockers();
    this.buildRail();
    this.highlight = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#00e5ff', wireframe: true }));
    this.highlight.visible = false;
    this.group.add(this.highlight);
  }

  // ------------------------------------------------------------------ zones
  private buildZones(): void {
    for (const z of this.layout.zones) {
      const mat = new THREE.MeshStandardMaterial({ color: z.yellow_light ? '#f3e6b0' : '#e7eaee', roughness: 0.85 });
      const floor = boxFromRect(z.rect, z.floor_z, 0.06, mat);
      floor.receiveShadow = true;
      floor.userData.zoneId = z.id;
      this.zoneFloors.set(z.id, floor);
      this.group.add(floor);
      // perimeter strip in the zone colour
      const [x0, y0, x1, y1] = z.rect;
      const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(([x, y]) => toWorld(x, y, z.floor_z + 0.12));
      this.group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: z.color })));
      if (z.yellow_light) {
        // amber ceiling panels: lithography areas use yellow light (no short wavelengths that expose resist)
        const ceil = boxFromRect(z.rect, z.floor_z + 7.0, 0.05, new THREE.MeshBasicMaterial({ color: '#ffd54f', transparent: true, opacity: 0.25 }));
        this.group.add(ceil);
      }
      const div = document.createElement('div');
      div.className = 'zlabel';
      div.innerHTML = `${z.name}<span>ISO ${z.iso_class}</span>`;
      const label = new CSS2DObject(div);
      label.position.copy(toWorld((x0 + x1) / 2, (y0 + y1) / 2, z.floor_z + 8));
      label.visible = false;
      this.zoneLabels.push(label);
      this.group.add(label);
    }
  }

  // ------------------------------------------------------------------ tools
  private buildTools(): void {
    const placements = this.layout.tools;
    const n = placements.length;
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    this.bodyMesh = new THREE.InstancedMesh(unitBox, new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.15 }), n);
    this.bodyMesh.castShadow = this.bodyMesh.receiveShadow = true;
    this.lightMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.12, 0.7, 8), new THREE.MeshBasicMaterial(), n);
    const partsSpec: { geo: THREE.BufferGeometry; color: string; mats: THREE.Matrix4[] }[] = [
      { geo: unitBox, color: '#b0bec5', mats: [] },                                    // 0 EFEM / front end
      { geo: unitBox, color: '#90a4ae', mats: [] },                                    // 1 load ports
      { geo: new THREE.CylinderGeometry(0.9, 0.9, 1.6, 14), color: '#cfd8dc', mats: [] }, // 2 process chambers
      { geo: unitBox, color: '#eceff1', mats: [] },                                    // 3 scanner module
      { geo: new THREE.CylinderGeometry(1.1, 1.1, 0.25, 20), color: '#78909c', mats: [] }, // 4 CMP platens
      { geo: new THREE.CylinderGeometry(0.45, 0.45, 1, 10), color: '#b39ddb', mats: [] }, // 5 implant beamline
    ];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const tmpV = new THREE.Vector3();
    const s = new THREE.Vector3();
    const add = (idx: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, rot?: THREE.Quaternion) => {
      partsSpec[idx].mats.push(new THREE.Matrix4().compose(setWorld(tmpV, x, y, z), rot ?? q.identity(), s.set(sx, sz, sy)));
    };
    const horizontalY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);

    placements.forEach((p, i) => {
      const et = this.types.get(p.type)!;
      const dir = p.facing === 'E' ? 1 : -1;
      const bodyH = et.shape === 'litho' ? p.h * 0.7 : p.h;
      m4.compose(setWorld(tmpV, p.x, p.y, p.z + bodyH / 2), q.identity(), s.set(p.sx, bodyH, p.sy));
      this.bodyMesh.setMatrixAt(i, m4);
      // status light tower at the front corner
      m4.compose(setWorld(tmpV, p.x + dir * (p.sx / 2 - 0.3), p.y + p.sy / 2 - 0.4, p.z + p.h + 0.35), q.identity(), s.set(1, 1, 1));
      this.lightMesh.setMatrixAt(i, m4);
      // EFEM along the aisle-facing side + two load ports outside it
      const frontX = p.x + dir * (p.sx / 2 - 0.6);
      add(0, frontX, p.y, p.z + 1.25, 1.2, Math.min(p.sy * 0.55, 4.2), 2.5);
      const ports: THREE.Vector3[] = [];
      for (const off of [-0.6, 0.6]) {
        const py = p.y + off * Math.min(p.sy * 0.3, 1.4);
        add(1, p.x + dir * (p.sx / 2 + 0.25), py, p.z + 0.45, 0.5, 0.55, 0.9);
        ports.push(toWorld(p.x + dir * (p.sx / 2 + 0.25), py, p.z + 1.12));
      }
      // shape-specific accents
      let scanner = -1;
      if (et.shape === 'cluster') {
        const nCh = Math.max(2, et.chambers || 4);
        for (let c = 0; c < nCh; c++) {
          const a = (c / (nCh - 1) - 0.5) * Math.PI * 0.9;
          const r = Math.min(p.sx, p.sy) * 0.3;
          add(2, p.x - dir * (Math.cos(a) * r * 0.6), p.y + Math.sin(a) * r * 1.2, p.z + p.h + 0.8, 1, 1, 1);
        }
      } else if (et.shape === 'litho') {
        scanner = partsSpec[3].mats.length;
        add(3, p.x - dir * p.sx * 0.1, p.y - p.sy * 0.18, p.z + p.h / 2, p.sx * 0.78, p.sy * 0.58, p.h);
      } else if (et.shape === 'cmp') {
        for (let c = 0; c < 3; c++) add(4, p.x - dir * 0.8, p.y + (c - 1) * Math.min(2.6, p.sy / 3.2), p.z + p.h + 0.13, 1, 1, 1);
      } else if (et.shape === 'implanter') {
        add(5, p.x - dir * p.sx * 0.12, p.y, p.z + p.h + 0.45, 1, p.sy * 0.7, 1, horizontalY);
      }
      const ref: ToolRef = { placement: p, type: et, body: i, light: i, scanner, ports };
      this.tools.set(p.id, ref);
      this.toolIds.push(p.id);
    });
    this.bodyMesh.instanceMatrix.needsUpdate = true;
    this.lightMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.bodyMesh, this.lightMesh);
    partsSpec.forEach((part, idx) => {
      if (!part.mats.length) return;
      // the scanner module uses white base colour + per-instance colour so it can show E10 state
      const color = idx === 3 ? '#ffffff' : part.color;
      const mesh = new THREE.InstancedMesh(part.geo, new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.2 }), part.mats.length);
      part.mats.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.castShadow = true;
      if (idx === 3) this.scannerMesh = mesh;
      this.group.add(mesh);
    });
    this.foupMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 0.34, 0.38), new THREE.MeshStandardMaterial({ color: '#ff7043', roughness: 0.4 }), this.maxFoups);
    this.foupMesh.count = 0;
    this.group.add(this.foupMesh);
    this.applyToolColors(new Map());
  }

  private buildStockers(): void {
    const mat = new THREE.MeshStandardMaterial({ color: '#c7b07a', roughness: 0.6 });
    for (const st of this.layout.stockers) {
      const m = boxFromRect([st.x - st.sx / 2, st.y - st.sy / 2, st.x + st.sx / 2, st.y + st.sy / 2], st.z, st.h, mat);
      m.castShadow = true;
      m.userData.stockerId = st.id;
      this.group.add(m);
    }
    const alMat = new THREE.MeshStandardMaterial({ color: '#ef5350', roughness: 0.6 });
    for (const al of this.layout.airlocks) {
      const z = al.building === 'FAB1' ? 9.6 : 0;
      this.group.add(boxFromRect(al.rect, z, 3, alMat));
    }
  }

  private buildRail(): void {
    const { nodes, edges } = this.layout.rail;
    const pos: number[] = [];
    for (const [a, b] of edges) {
      const pa = toWorld(nodes[a][0], nodes[a][1], nodes[a][2] + 0.4);
      const pb = toWorld(nodes[b][0], nodes[b][1], nodes[b][2] + 0.4);
      pos.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.group.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#26c6da' })));
  }

  /** Production areas are lit around the clock: add interior "light" as daylight fades. */
  setNight(night: number): void {
    const body = this.bodyMesh.material as THREE.MeshStandardMaterial;
    body.emissive.set('#8a96a3');
    body.emissiveIntensity = 0.55 * night;
    for (const [id, mesh] of this.zoneFloors) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.emissive.copy(mat.color);
      mat.emissiveIntensity = 0.5 * night * (this.layout.zones.find((z) => z.id === id)?.yellow_light ? 1.2 : 1);
    }
  }

  // ------------------------------------------------------------- updates
  /** Colour tool bodies and status lights for the current visualisation mode. */
  applyToolColors(states: Map<string, E10State>): void {
    const c = new THREE.Color();
    const scannerDefault = new THREE.Color(this.vizMode === 'technical' ? '#b8c2cc' : '#eceff1');
    for (const [id, ref] of this.tools) {
      const st = states.get(id) ?? 'SBY';
      if (this.vizMode === 'engineering') c.set(E10_COLORS[st]);
      else if (this.vizMode === 'technical') c.set('#b8c2cc');
      else c.set(CATEGORY_TOOL_COLORS[ref.type.category] ?? '#dddddd');
      this.bodyMesh.setColorAt(ref.body, c);
      if (this.scannerMesh && ref.scanner >= 0) {
        const sc = this.vizMode === 'engineering' ? c : scannerDefault;
        this.scannerMesh.setColorAt(ref.scanner, sc);
      }
      this.lightMesh.setColorAt(ref.light, c.set(E10_COLORS[st]));
    }
    if (this.scannerMesh?.instanceColor) this.scannerMesh.instanceColor.needsUpdate = true;
    if (this.bodyMesh.instanceColor) this.bodyMesh.instanceColor.needsUpdate = true;
    if (this.lightMesh.instanceColor) this.lightMesh.instanceColor.needsUpdate = true;
  }

  /** Zone floor colouring: ISO class (technical) or group utilisation heat (engineering). */
  applyZoneColors(groupUtil: Map<string, number>): void {
    for (const z of this.layout.zones) {
      const mesh = this.zoneFloors.get(z.id)!;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (this.vizMode === 'technical') mat.color.set(ISO_COLORS[Math.round(z.iso_class)] ?? '#cccccc');
      else if (this.vizMode === 'engineering') {
        const vals = z.groups.map((g) => groupUtil.get(g) ?? 0);
        const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
        mat.color.copy(heatColor(avg)).lerp(new THREE.Color('#ffffff'), 0.45);
      } else mat.color.set(z.yellow_light ? '#f3e6b0' : '#e7eaee');
    }
  }

  /** Place FOUP markers on load ports for lots that sit on a tool. */
  updateFoups(lotsAtTools: Map<string, number>): void {
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    let n = 0;
    for (const [toolId, count] of lotsAtTools) {
      const ref = this.tools.get(toolId);
      if (!ref) continue;
      for (let i = 0; i < Math.min(count, ref.ports.length) && n < this.maxFoups; i++) {
        m4.compose(ref.ports[i], q, s);
        this.foupMesh.setMatrixAt(n++, m4);
      }
    }
    this.foupMesh.count = n;
    this.foupMesh.instanceMatrix.needsUpdate = true;
  }

  setInteriorLabels(on: boolean): void {
    for (const l of this.zoneLabels) l.visible = on;
  }

  /** Equipment labels for the tools nearest the camera (bounded for legibility and speed). */
  updateToolLabels(enabled: boolean, camera: THREE.Camera, maxLabels = 60, maxDist = 140): void {
    if (!enabled) {
      for (const l of this.toolLabels.values()) l.visible = false;
      return;
    }
    const camPos = camera.position;
    const near: [string, number][] = [];
    for (const [id, ref] of this.tools) {
      const p = toWorld(ref.placement.x, ref.placement.y, ref.placement.z + ref.placement.h);
      const d = p.distanceTo(camPos);
      if (d < maxDist) near.push([id, d]);
    }
    near.sort((a, b) => a[1] - b[1]);
    const show = new Set(near.slice(0, maxLabels).map(([id]) => id));
    for (const id of show) {
      if (!this.toolLabels.has(id)) {
        const ref = this.tools.get(id)!;
        const div = document.createElement('div');
        div.className = 'tlabel';
        div.textContent = id;
        const obj = new CSS2DObject(div);
        obj.position.copy(toWorld(ref.placement.x, ref.placement.y, ref.placement.z + ref.placement.h + 1.4));
        this.toolLabels.set(id, obj);
        this.group.add(obj);
      }
    }
    for (const [id, obj] of this.toolLabels) obj.visible = show.has(id);
  }

  select(toolId: string | null): void {
    if (!toolId) {
      this.highlight.visible = false;
      return;
    }
    const ref = this.tools.get(toolId);
    if (!ref) return;
    const p = ref.placement;
    this.highlight.visible = true;
    this.highlight.position.copy(toWorld(p.x, p.y, p.z + p.h / 2));
    this.highlight.scale.set(p.sx + 0.8, p.h + 0.8, p.sy + 0.8);
  }

  pick(raycaster: THREE.Raycaster): string | null {
    const hits = raycaster.intersectObject(this.bodyMesh, false);
    if (hits.length && hits[0].instanceId !== undefined) return this.toolIds[hits[0].instanceId];
    return null;
  }

  toolPosition(toolId: string): THREE.Vector3 | null {
    const ref = this.tools.get(toolId);
    if (!ref) return null;
    return toWorld(ref.placement.x, ref.placement.y, ref.placement.z + ref.placement.h / 2);
  }

  // -------------------------------------------------------------- airflow
  /** Technical view: unidirectional down-flow through the FFU ceiling, return via waffle slab,
   *  sub-fab and wall chases back to the supply plenum (schematic, not CFD). */
  setAirflow(on: boolean): void {
    if (!on) {
      if (this.airflow) this.airflow.visible = false;
      return;
    }
    if (!this.airflow) this.buildAirflow();
    this.airflow!.visible = true;
  }

  private buildAirflow(): void {
    this.airflowZones = this.layout.zones.filter((z) => z.building === 'FAB1');
    const n = 5000;
    const params = new Float32Array(n * 4); // zone index, u, v, phase
    for (let i = 0; i < n; i++) {
      params[i * 4] = Math.floor(Math.random() * this.airflowZones.length);
      params[i * 4 + 1] = Math.random();
      params[i * 4 + 2] = Math.random();
      params[i * 4 + 3] = Math.random();
    }
    this.airflowParams = params;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    const colors = new Float32Array(n * 3);
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this.airflow = new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.3, vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false }));
    this.group.add(this.airflow);
  }

  updateAirflow(dt: number): void {
    if (!this.airflow || !this.airflow.visible || !this.airflowParams) return;
    const pos = this.airflow.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = this.airflow.geometry.getAttribute('color') as THREE.BufferAttribute;
    const p = this.airflowParams;
    const v = new THREE.Vector3();
    const supply = new THREE.Color('#4fc3f7');
    const ret = new THREE.Color('#ff8a65');
    const c = new THREE.Color();
    // circuit: [0,0.45) cleanroom down-flow, [0.45,0.6) waffle/sub-fab to wall, [0.6,0.8) wall chase up, [0.8,1) plenum back
    for (let i = 0; i < pos.count; i++) {
      const z = this.airflowZones[p[i * 4]];
      const [x0, y0, x1, y1] = z.rect;
      const x = x0 + p[i * 4 + 1] * (x1 - x0);
      const y = y0 + p[i * 4 + 2] * (y1 - y0);
      let ph = p[i * 4 + 3] + dt * (0.03 + z.face_velocity_mps * 0.05);
      if (ph >= 1) ph -= 1;
      p[i * 4 + 3] = ph;
      const wallY = z.side === 'N' ? 640 : 420;
      if (ph < 0.45) {
        const f = ph / 0.45;
        setWorld(v, x, y, 16.4 - f * 6.6);
        c.copy(supply);
      } else if (ph < 0.6) {
        const f = (ph - 0.45) / 0.15;
        setWorld(v, x, y + (wallY - y) * f, 9.3 - Math.min(f * 4, 1) * 5.5);
        c.copy(supply).lerp(ret, f);
      } else if (ph < 0.8) {
        const f = (ph - 0.6) / 0.2;
        setWorld(v, x, wallY + (z.side === 'N' ? -1.5 : 1.5), 3.8 + f * 15);
        c.copy(ret);
      } else {
        const f = (ph - 0.8) / 0.2;
        setWorld(v, x, wallY + (y - wallY) * f, 18.8);
        c.copy(ret).lerp(supply, f);
      }
      pos.setXYZ(i, v.x, v.y, v.z);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }
}
