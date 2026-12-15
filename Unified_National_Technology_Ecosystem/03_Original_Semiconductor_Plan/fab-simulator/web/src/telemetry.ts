// WebSocket telemetry client and the client-side state store.
// The store mirrors the authoritative simulation state from a snapshot plus incremental frames,
// and extrapolates simulation time between frames for smooth animation.

import type { Alarm, E10State, Facility, Frame, KPI, LotBrief, Snapshot, ToolBrief, TransportJob } from './types';

type Listener = () => void;

export class TelemetryStore {
  tools = new Map<string, ToolBrief>();
  lots = new Map<string, LotBrief>();
  transports = new Map<string, TransportJob>();
  idleVehicles = new Map<string, [number, number, number]>();
  kpi: KPI | null = null;
  facility: Facility | null = null;
  alarms = new Map<string, Alarm>();
  events: Alarm[] = [];
  simTime = 0;
  datetime = '';
  sun = { elevation_deg: 30, azimuth_deg: 180 };
  speed = 600;
  paused = false;
  dispatchRule = 'CR';
  startsPerDay = 0;
  connected = false;
  framesReceived = 0;
  private wallAtFrame = performance.now();
  private toolListeners: Listener[] = [];
  private kpiListeners: Listener[] = [];
  private frameListeners: Listener[] = [];
  private ws: WebSocket | null = null;

  /** Simulation time extrapolated to "now" for smooth animation between frames. */
  get simNow(): number {
    if (this.paused) return this.simTime;
    return this.simTime + ((performance.now() - this.wallAtFrame) / 1000) * this.speed;
  }

  onTools(fn: Listener) { this.toolListeners.push(fn); }
  onKpi(fn: Listener) { this.kpiListeners.push(fn); }
  onFrame(fn: Listener) { this.frameListeners.push(fn); }

  disconnect(): void {
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }

  connect(): void {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/telemetry`);
    this.ws = ws;
    ws.onopen = () => { this.connected = true; };
    ws.onclose = () => {
      this.connected = false;
      setTimeout(() => this.connect(), 2000);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data as string);
      if (msg.type === 'snapshot') this.applySnapshot(msg as Snapshot);
      else if (msg.type === 'frame') this.applyFrame(msg as Frame);
    };
  }

  private applySnapshot(s: Snapshot): void {
    this.tools.clear();
    for (const t of s.tools) this.tools.set(t[0], t);
    this.lots.clear();
    for (const l of s.lots) this.lots.set(l[0], l);
    this.transports.clear();
    for (const j of s.transports) this.transports.set(j.id, j);
    this.idleVehicles.clear();
    for (const [id, x, y, z] of s.vehicles) this.idleVehicles.set(id, [x, y, z]);
    this.kpi = s.kpi;
    this.facility = s.facility;
    this.alarms.clear();
    for (const a of s.alarms) this.alarms.set(a.id, a);
    this.events = s.recent_events ?? [];
    this.dispatchRule = s.dispatch_rule;
    this.startsPerDay = s.wafer_starts_per_day;
    this.timeUpdate(s.sim_time, s.datetime, s.speed, s.paused, s.sun);
    this.toolListeners.forEach((f) => f());
    this.kpiListeners.forEach((f) => f());
    this.frameListeners.forEach((f) => f());
  }

  private applyFrame(f: Frame): void {
    this.framesReceived++;
    for (const t of f.tools) this.tools.set(t[0], t);
    for (const l of f.lots) this.lots.set(l[0], l);
    for (const id of f.lots_removed) this.lots.delete(id);
    for (const j of f.transports) {
      this.transports.set(j.id, j);
      this.idleVehicles.delete(j.veh);
    }
    for (const a of f.alarms) {
      if (a.active) this.alarms.set(a.id, a);
      this.events.unshift(a);
    }
    if (this.events.length > 200) this.events.length = 200;
    for (const id of f.alarms_cleared) this.alarms.delete(id);
    if (f.kpi) this.kpi = f.kpi;
    if (f.facility) this.facility = f.facility;
    this.timeUpdate(f.sim_time, f.datetime, f.speed, f.paused, f.sun);
    if (f.tools.length) this.toolListeners.forEach((fn) => fn());
    if (f.kpi || f.facility) this.kpiListeners.forEach((fn) => fn());
    this.frameListeners.forEach((fn) => fn());
  }

  private timeUpdate(t: number, dt: string, speed: number, paused: boolean, sun: { elevation_deg: number; azimuth_deg: number }) {
    this.simTime = t;
    this.datetime = dt;
    this.speed = speed;
    this.paused = paused;
    this.sun = sun;
    this.wallAtFrame = performance.now();
  }

  /** Remove finished moves; park their vehicles at the drop-off point. */
  retireTransports(now: number): void {
    for (const [id, j] of this.transports) {
      if (now > j.t[4] + 1) {
        const path = j.loaded.length ? j.loaded : j.empty;
        if (path.length && j.kind === 'OHT') this.idleVehicles.set(j.veh, path[path.length - 1]);
        this.transports.delete(id);
      }
    }
  }

  toolState(id: string): E10State {
    return (this.tools.get(id)?.[1] ?? 'SBY') as E10State;
  }
}
