// Animated AMHS: OHT vehicles on the rail, AGVs in the back-end, FOUPs being carried and hoisted.
// Positions are interpolated from the move timetable published by the simulation:
//   t0 assign -> t1 arrive at pick-up (empty path) -> t2 hoist done -> t3 arrive at drop-off (loaded path) -> t4 done
import * as THREE from 'three';
import type { TelemetryStore } from '../telemetry';
import type { TransportJob } from '../types';
import { setWorld } from './coords';

type P3 = [number, number, number];
const VEHICLE_SCALE = 1.3; // slight visual exaggeration so vehicles stay visible from a distance

function pathLengths(path: P3[]): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++) {
    const [ax, ay, az] = path[i - 1];
    const [bx, by, bz] = path[i];
    out.push(out[i - 1] + Math.hypot(bx - ax, by - ay, bz - az));
  }
  return out;
}

function along(path: P3[], cum: number[], f: number, out: P3): P3 {
  if (path.length === 0) return out;
  if (path.length === 1 || f <= 0) { out[0] = path[0][0]; out[1] = path[0][1]; out[2] = path[0][2]; return out; }
  const total = cum[cum.length - 1];
  if (f >= 1 || total <= 0) { const l = path[path.length - 1]; out[0] = l[0]; out[1] = l[1]; out[2] = l[2]; return out; }
  const d = f * total;
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const seg = cum[i] - cum[i - 1];
  const k = seg > 0 ? (d - cum[i - 1]) / seg : 0;
  const a = path[i - 1];
  const b = path[i];
  out[0] = a[0] + (b[0] - a[0]) * k;
  out[1] = a[1] + (b[1] - a[1]) * k;
  out[2] = a[2] + (b[2] - a[2]) * k;
  return out;
}

export class AmhsView {
  readonly group = new THREE.Group();
  private oht: THREE.InstancedMesh;
  private agv: THREE.InstancedMesh;
  private foup: THREE.InstancedMesh;
  private ohtIndex = new Map<string, number>();
  private cache = new WeakMap<TransportJob, { empty: number[]; loaded: number[] }>();
  readonly lotPositions = new Map<string, THREE.Vector3>();

  constructor(private locations: Record<string, [number, number, number]>, private floorZ: Map<string, number>, maxVehicles = 600) {
    this.oht = new THREE.InstancedMesh(new THREE.BoxGeometry(0.9 * VEHICLE_SCALE, 0.7 * VEHICLE_SCALE, 0.7 * VEHICLE_SCALE),
      new THREE.MeshStandardMaterial({ color: '#eceff1', roughness: 0.3, metalness: 0.4, emissive: '#1e88e5', emissiveIntensity: 0.25 }), maxVehicles);
    this.agv = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.5, 1.0), new THREE.MeshStandardMaterial({ color: '#ffca28', roughness: 0.5 }), 64);
    this.foup = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42 * VEHICLE_SCALE, 0.34 * VEHICLE_SCALE, 0.38 * VEHICLE_SCALE),
      new THREE.MeshStandardMaterial({ color: '#ff7043', roughness: 0.4, emissive: '#ff7043', emissiveIntensity: 0.2 }), maxVehicles + 64);
    this.oht.count = this.agv.count = this.foup.count = 0;
    this.group.add(this.oht, this.agv, this.foup);
  }

  private vehicleSlot(id: string): number {
    let i = this.ohtIndex.get(id);
    if (i === undefined) {
      i = this.ohtIndex.size;
      this.ohtIndex.set(id, i);
    }
    return i;
  }

  update(store: TelemetryStore, now: number): void {
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const v = new THREE.Vector3();
    const p: P3 = [0, 0, 0];
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    let maxSlot = -1;
    const used = new Set<number>();
    let nAgv = 0;
    let nFoup = 0;
    this.lotPositions.clear();
    for (const job of store.transports.values()) {
      const [t0, t1, t2, t3, t4] = job.t;
      if (now < t0) continue;
      let c = this.cache.get(job);
      if (!c) {
        c = { empty: pathLengths(job.empty), loaded: pathLengths(job.loaded) };
        this.cache.set(job, c);
      }
      let carrying = false;
      let hoist = 0; // 0 = FOUP at vehicle, 1 = FOUP at the port
      if (now < t1) along(job.empty, c.empty, (now - t0) / Math.max(t1 - t0, 1e-6), p);
      else if (now < t2) { along(job.loaded, c.loaded, 0, p); carrying = true; hoist = 1 - Math.abs((now - t1) / Math.max(t2 - t1, 1e-6) * 2 - 1); }
      else if (now < t3) { along(job.loaded, c.loaded, (now - t2) / Math.max(t3 - t2, 1e-6), p); carrying = true; }
      else { along(job.loaded, c.loaded, 1, p); carrying = now < t4; hoist = now < t4 ? 1 - Math.abs((now - t3) / Math.max(t4 - t3, 1e-6) * 2 - 1) : 0; }
      if (!job.loaded.length && !job.empty.length) {
        const loc = this.locations[job.src];
        if (!loc) continue;
        p[0] = loc[0]; p[1] = loc[1]; p[2] = loc[2];
      }
      if (job.kind === 'OHT') {
        const slot = this.vehicleSlot(job.veh);
        used.add(slot);
        maxSlot = Math.max(maxSlot, slot);
        m4.compose(setWorld(v, p[0], p[1], p[2] - 0.2), q, s);
        this.oht.setMatrixAt(slot, m4);
        if (carrying && nFoup < this.foup.instanceMatrix.count) {
          const port = now < t2 ? job.src : job.dst;
          const floor = this.floorZ.get(port) ?? p[2] - 4;
          const zTop = p[2] - 0.9;
          const zPort = Math.min(zTop, floor + 1.2);
          const z = zTop + (zPort - zTop) * hoist;
          m4.compose(setWorld(v, p[0], p[1], z), q, s);
          this.foup.setMatrixAt(nFoup++, m4);
          this.lotPositions.set(job.lot, v.clone());
        }
      } else if (nAgv < 64) {
        m4.compose(setWorld(v, p[0], p[1], p[2] - 0.6), q, s);
        this.agv.setMatrixAt(nAgv++, m4);
        if (carrying) {
          m4.compose(setWorld(v, p[0], p[1], p[2] - 0.15), q, s);
          this.foup.setMatrixAt(nFoup++, m4);
          this.lotPositions.set(job.lot, v.clone());
        }
      }
    }
    for (const [id, pos] of store.idleVehicles) {
      const slot = this.vehicleSlot(id);
      if (used.has(slot)) continue;
      used.add(slot);
      maxSlot = Math.max(maxSlot, slot);
      m4.compose(setWorld(v, pos[0], pos[1], pos[2] - 0.2), q, s);
      this.oht.setMatrixAt(slot, m4);
    }
    for (let i = 0; i <= maxSlot; i++) if (!used.has(i)) this.oht.setMatrixAt(i, hidden);
    this.oht.count = maxSlot + 1;
    this.agv.count = nAgv;
    this.foup.count = nFoup;
    this.oht.instanceMatrix.needsUpdate = true;
    this.agv.instanceMatrix.needsUpdate = true;
    this.foup.instanceMatrix.needsUpdate = true;
  }
}
