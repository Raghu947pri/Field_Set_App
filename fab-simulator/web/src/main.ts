// VF-1 fab digital twin - web client bootstrap.
import * as THREE from 'three';
import './styles.css';
import { api } from './api';
import { AmhsView } from './scene/amhs';
import { CampusView, type WallOpening } from './scene/campus';
import { CleanroomView, type FabLevel, LAYERS, type LayerId, SERVICE_STYLE, SUBFAB_STYLE } from './scene/cleanroom';
import { applyClipping, CENTER, setCenter, toWorld } from './scene/coords';
import { FabView, type VizMode } from './scene/fab';
import { World } from './scene/world';
import { TelemetryStore } from './telemetry';
import type { CertificationResult, CleanroomArchitecture, E10State, EquipmentType, Facility, Layout, Meta, ProcessDescription } from './types';
import { esc, h, simDays } from './ui/dom';
import { type AppApi, type ModeId, Panels } from './ui/panels';

const SECTION_LAYERS: LayerId[] = ['ceiling', 'plenum'];

class App implements AppApi {
  store = new TelemetryStore();
  meta!: Meta;
  layout!: Layout;
  process!: ProcessDescription;
  arch!: CleanroomArchitecture;
  types = new Map<string, EquipmentType>();
  selectedTool: string | null = null;
  followedLot: string | null = null;
  fabLevel: FabLevel = 'cleanroom';
  private world!: World;
  private campus!: CampusView;
  private fab!: FabView;
  private amhs!: AmhsView;
  private cleanroom!: CleanroomView;
  private panels!: Panels;
  private labelsOn = true;
  private airflowOn = false;
  private lastUiRefresh = 0;
  private lastLabelUpdate = 0;
  private toolStateCache = new Map<string, E10State>();
  private toastTimer = 0;
  private lastFacility: Facility | null = null;
  private lastViewMode = 'orbit';
  private cutawayBeforeWalk = true;
  private sectionY = 560;
  private readonly sectionPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);

  async init(): Promise<void> {
    const status = document.getElementById('loading')!;
    status.textContent = 'Loading factory master data…';
    const [meta, layout, process, types, arch] = await Promise.all([
      api.get<Meta>('/meta'), api.get<Layout>('/layout'), api.get<ProcessDescription>('/process'), api.get<EquipmentType[]>('/equipment-types'),
      api.get<CleanroomArchitecture>('/cleanroom/architecture'),
    ]);
    this.meta = meta;
    this.layout = layout;
    this.process = process;
    this.arch = arch;
    for (const t of types) this.types.set(t.id, t);
    const [W, H] = layout.campus.site.extent_m;
    setCenter(W / 2, H / 2);

    status.textContent = 'Building 3D campus…';
    this.world = new World(document.getElementById('viewport')!);
    this.world.renderer.localClippingEnabled = true;
    this.campus = new CampusView(layout.campus, this.wallOpenings());
    this.fab = new FabView(layout, this.types);
    this.cleanroom = new CleanroomView(arch, layout);
    const floorZ = new Map<string, number>();
    for (const t of layout.tools) floorZ.set(`TOOL:${t.id}`, t.z);
    for (const s of layout.stockers) floorZ.set(`STK:${s.zone}`, s.z);
    this.amhs = new AmhsView(layout.locations, floorZ);
    this.world.scene.add(this.campus.group, this.fab.group, this.cleanroom.group, this.amhs.group);
    this.panels = new Panels(this);
    this.buildTopBar();
    this.bindPicking();

    this.store.onTools(() => this.syncToolStates());
    this.store.onFrame(() => this.onFrame());
    this.store.connect();
    this.world.onFrame((dt) => this.animate(dt));
    this.world.start();
    this.setMode('exploration');
    status.remove();
  }

  /** Doorways in building walls: fab airlocks and the gowning route (walk mode passes through). */
  private wallOpenings(): WallOpening[] {
    const out: WallOpening[] = this.layout.airlocks.map((a) => ({ building: a.building, rect: a.rect, z0: a.building === 'FAB1' ? 9.6 : 0, z1: a.building === 'FAB1' ? 12.8 : 3.2 }));
    const shower = this.arch.spaces.find((sp) => sp.id === 'SHOWER');
    if (shower) out.push({ building: 'GOWN', rect: [shower.rect[2] - 1, shower.rect[1], shower.rect[2] + 1, shower.rect[3]], z0: shower.floor_z, z1: shower.floor_z + 3.2 });
    for (const d of this.arch.doors) {
      const sp = this.arch.spaces.find((x) => x.id === d.a);
      if (!sp || (d.b !== 'OUT' && d.id !== 'D_MATAL_DOCK')) continue;
      const b = this.layout.campus.buildings.find((bb) => bb.rect[0] - 1 <= d.xy[0] && d.xy[0] <= bb.rect[2] + 1 && bb.rect[1] - 1 <= d.xy[1] && d.xy[1] <= bb.rect[3] + 1 &&
        ['FAB1', 'GOWN', 'TEST', 'AP'].includes(bb.id));
      if (b) out.push({ building: b.id, rect: [d.xy[0] - 1.2, d.xy[1] - 1.2, d.xy[0] + 1.2, d.xy[1] + 1.2], z0: sp.floor_z, z1: sp.floor_z + 2.8 });
    }
    return out;
  }

  // ---------------------------------------------------------------- AppApi
  selectTool(id: string | null, fly = false): void {
    this.selectedTool = id;
    this.fab.select(id);
    if (id && fly) {
      const tp = this.layout.tools.find((t) => t.id === id);
      if (tp && (tp.building === 'FAB1' || tp.building === 'TEST' || tp.building === 'AP')) this.setCutaway(true);
      if (this.fabLevel === 'subfab') this.setFabLevel('cleanroom', false);
      const pos = this.fab.toolPosition(id);
      if (pos) this.world.flyTo(pos, 38, 38, -30);
    }
    this.panels.onToolSelected();
    this.panels.refresh();
  }

  followLot(id: string | null): void {
    this.followedLot = id;
    if (id) {
      this.setCutaway(true);
      if (this.fabLevel === 'subfab') this.setFabLevel('cleanroom', false);
      const p = this.lotPosition(id);
      if (p) this.world.flyTo(p, 45, 40, -25);
      this.toast(`Following lot ${id}`);
    }
    this.panels.onLotFollowed();
    this.panels.refresh();
  }

  flyToBuilding(id: string): void {
    const b = this.campus.buildings.get(id);
    if (!b) return;
    const [x0, y0, x1, y1] = b.data.rect;
    const size = Math.max(x1 - x0, y1 - y0);
    if (id === 'FAB1' || id === 'TEST' || id === 'AP' || id === 'GOWN') this.setCutaway(true);
    const dist = id === 'GOWN' ? 120 : Math.max(size * 1.25, 120);
    this.world.flyTo(toWorld((x0 + x1) / 2, (y0 + y1) / 2, id === 'GOWN' ? 10 : 0), dist, id === 'FAB1' ? 55 : 40, -30);
  }

  enterCleanroom(): void {
    this.setCutaway(true);
    if (this.fabLevel !== 'cleanroom') this.setFabLevel('cleanroom', false);
    // start at the personnel airlock on the west wall, looking east along the AMHS spine;
    // turn around to see the air showers and the gowning rooms behind
    this.world.startWalk(432, 530, 9.6, 90);
    this.toast('Walk mode: W/A/S/D to move (Shift = faster), drag to look. Press Esc or choose a view to leave.');
    this.updateViewButtons();
  }

  overview(): void {
    this.world.flyTo(new THREE.Vector3(-60, 0, 0), 1150, 38, -40);
    this.updateViewButtons();
  }

  toast(msg: string): void {
    const el = document.getElementById('toast')!;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('show'), 3500);
  }

  /** Cleanroom level (default), sub-fab level (cleanroom level hidden) or a north-south section cut. */
  setFabLevel(level: FabLevel, fly = true): void {
    this.fabLevel = level;
    (document.getElementById('fablevel') as HTMLSelectElement).value = level;
    document.getElementById('section-y')!.hidden = level !== 'section';
    this.fab.group.visible = level !== 'subfab';
    this.amhs.group.visible = level !== 'subfab';
    this.cleanroom.setLevel(level);
    this.syncForcedLayers();
    const planes = level === 'section' ? [this.sectionPlane] : null;
    this.updateSectionPlane();
    this.cleanroom.setSection(level === 'section' ? this.sectionY : null);
    for (const root of [this.fab.group, this.cleanroom.group, this.amhs.group, ...this.campus.buildings.get('FAB1')!.shell]) applyClipping(root, planes);
    if (level !== 'cleanroom') this.setCutaway(true);
    if (fly) {
      const [x0, y0, x1, y1] = this.campus.buildings.get('FAB1')!.data.rect;
      if (level === 'subfab') this.world.flyTo(toWorld((x0 + x1) / 2, (y0 + y1) / 2, 4), 280, 32, -30);
      else if (level === 'section') this.world.flyTo(toWorld(x0 + 110, this.sectionY, 10), 78, 5, -22);
      else this.flyToBuilding('FAB1');
    }
    if (level === 'subfab') this.toast('Sub-fab level: dry pumps, abatement, chillers, RF racks, EUV source modules and utility mains under the tools. Click equipment to select its tool.');
    if (level === 'section') this.toast('Section cut: drag the slider to move the cut plane north-south through Fab 1.');
    this.updateViewButtons();
  }

  showCertification(res: CertificationResult): void {
    this.cleanroom.showCertification(res);
    if (this.fabLevel === 'subfab') this.setFabLevel('cleanroom', false);
    this.focusZone(res.zone);
  }

  focusZone(zoneId: string): void {
    const z = this.layout.zones.find((zz) => zz.id === zoneId);
    if (!z) return;
    const [x0, y0, x1, y1] = z.rect;
    this.setCutaway(true);
    this.world.flyTo(toWorld((x0 + x1) / 2, (y0 + y1) / 2, z.floor_z), Math.max(x1 - x0, y1 - y0) * 1.15, 55, -25);
  }

  // ------------------------------------------------------------- top bar
  private buildTopBar(): void {
    const modes = document.getElementById('modes')!;
    for (const m of this.meta.modes) {
      const b = document.createElement('button');
      b.textContent = m.name;
      b.title = m.description;
      b.dataset.mode = m.id;
      b.onclick = () => this.setMode(m.id as ModeId);
      modes.append(b);
    }
    const speed = document.getElementById('speed')!;
    for (const [label, value] of [['❚❚', 0], ['60×', 60], ['600×', 600], ['3600×', 3600], ['7200×', 7200]] as const) {
      const b = document.createElement('button');
      b.textContent = label;
      b.dataset.speed = String(value);
      b.title = value ? `${value} simulated seconds per second` : 'Pause';
      b.onclick = async () => {
        if (value === 0) await api.post('/sim/control', { action: this.store.paused ? 'resume' : 'pause' });
        else {
          await api.post('/sim/control', { action: 'speed', value });
          if (this.store.paused) await api.post('/sim/control', { action: 'resume' });
        }
      };
      speed.append(b);
    }
    const viz = document.getElementById('viz') as HTMLSelectElement;
    viz.onchange = () => this.setViz(viz.value as VizMode);
    const level = document.getElementById('fablevel') as HTMLSelectElement;
    level.onchange = () => this.setFabLevel(level.value as FabLevel);
    const slider = document.getElementById('section-y') as HTMLInputElement;
    slider.value = String(this.sectionY);
    slider.oninput = () => {
      this.sectionY = Number(slider.value);
      this.updateSectionPlane();
      this.cleanroom.setSection(this.sectionY);
    };
    this.buildLayersPopover();
    const toggle = (id: string, fn: () => void) => { document.getElementById(id)!.onclick = fn; };
    toggle('t-cutaway', () => this.setCutaway(!this.campus.isCutaway));
    toggle('t-labels', () => {
      this.labelsOn = !this.labelsOn;
      this.campus.setLabelsVisible(this.labelsOn);
      this.fab.setInteriorLabels(this.campus.isCutaway && this.labelsOn);
      this.cleanroom.setLabels(this.campus.isCutaway && this.labelsOn);
      this.updateViewButtons();
    });
    toggle('t-airflow', () => this.setAirflow(!this.airflowOn));
    toggle('v-overview', () => this.overview());
    toggle('v-top', () => { this.world.topView(); this.updateViewButtons(); });
    toggle('v-fab', () => this.flyToBuilding('FAB1'));
    toggle('v-walk', () => this.enterCleanroom());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.world.viewMode === 'walk') { this.world.setViewMode('orbit'); this.flyToBuilding('FAB1'); }
    });
    this.updateViewButtons();
  }

  private buildLayersPopover(): void {
    const pop = document.getElementById('layers-pop')!;
    const btn = document.getElementById('t-layers')!;
    const list = h('div', { class: 'layer-list' });
    for (const l of LAYERS) {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = this.cleanroom.isLayerOn(l.id);
      cb.onchange = () => this.cleanroom.setLayer(l.id, cb.checked);
      list.append(h('label', {}, cb, ` ${l.label}`));
    }
    const sw = (color: string, label: string) => `<span class="legend-row"><span class="sw" style="background:${color}"></span>${esc(label)}</span>`;
    const legend = h('div', { class: 'layer-legend' });
    legend.innerHTML = `<h4>Sub-fab equipment</h4>${Object.values(SUBFAB_STYLE).map((s) => sw(s.color, s.label)).join('')}` +
      `<h4>Utility mains</h4>${Object.values(SERVICE_STYLE).map((s) => sw(s.color, s.label)).join('')}` +
      `<h4>Doors</h4>${sw('#43a047', 'closed')}${sw('#ffb300', 'opening (traffic)')}${sw('#e53935', 'held open')}`;
    pop.append(list, legend);
    btn.onclick = (e) => {
      e.stopPropagation();
      pop.hidden = !pop.hidden;
      btn.classList.toggle('on', !pop.hidden);
    };
    pop.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', () => {
      pop.hidden = true;
      btn.classList.remove('on');
    });
  }

  private updateSectionPlane(): void {
    // keep the part of the building north of the cut (plan y >= sectionY); world Z = -(y - cy)
    this.sectionPlane.normal.set(0, 0, -1);
    this.sectionPlane.constant = CENTER.y - this.sectionY;
  }

  private syncForcedLayers(): void {
    const walk = this.world.viewMode === 'walk';
    const section = this.fabLevel === 'section';
    for (const id of SECTION_LAYERS) this.cleanroom.force(id, section || (walk && id === 'ceiling'));
  }

  private setAirflow(on: boolean): void {
    this.airflowOn = on;
    this.cleanroom.setAirflow(on);
    if (on) {
      this.setCutaway(true);
      if (this.fabLevel === 'section') applyClipping(this.cleanroom.group, [this.sectionPlane]);
    }
    this.updateViewButtons();
  }

  private setMode(mode: ModeId): void {
    document.querySelectorAll<HTMLButtonElement>('#modes button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    document.body.dataset.mode = mode;
    this.panels.setMode(mode);
    if (mode === 'engineering' || mode === 'operations') {
      if (!this.campus.isCutaway) this.flyToBuilding('FAB1');
      if (mode === 'engineering' && this.fab.vizMode === 'normal') this.setViz('engineering');
    }
    if (mode === 'manufacturing' && !this.campus.isCutaway) this.flyToBuilding('FAB1');
    if (mode === 'digital_twin') this.setViz('engineering');
  }

  private setViz(mode: VizMode): void {
    this.fab.vizMode = mode;
    (document.getElementById('viz') as HTMLSelectElement).value = mode;
    this.fab.applyToolColors(this.toolStateCache);
    this.applyZoneHeat();
    if (mode === 'technical' && !this.airflowOn) this.setAirflow(true);
    if (mode !== 'technical' && this.airflowOn) this.setAirflow(false);
    this.updateViewButtons();
  }

  private setCutaway(on: boolean): void {
    if (this.world?.viewMode === 'walk') {
      this.cutawayBeforeWalk = on;
      return;
    }
    this.campus.setCutaway(on);
    this.fab.setInteriorLabels(on && this.labelsOn);
    this.cleanroom.setLabels(on && this.labelsOn);
    this.updateViewButtons();
  }

  private updateViewButtons(): void {
    const set = (id: string, on: boolean) => document.getElementById(id)?.classList.toggle('on', on);
    set('t-cutaway', this.campus?.isCutaway ?? false);
    set('t-labels', this.labelsOn);
    set('t-airflow', this.airflowOn);
    set('v-walk', this.world?.viewMode === 'walk');
  }

  // ------------------------------------------------------------- picking
  private bindPicking(): void {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let down = { x: 0, y: 0 };
    const canvas = this.world.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return; // a drag, not a click
      const r = canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.world.camera);
      const interior = this.campus.isCutaway || this.world.viewMode === 'walk';
      const tool = interior && this.fab.group.visible ? this.fab.pick(ray) : null;
      if (tool) { this.selectTool(tool); return; }
      const sub = interior ? this.cleanroom.pick(ray) : null;
      if (sub) {
        const [kind, toolId] = sub;
        this.selectedTool = toolId;
        this.fab.select(toolId);
        this.panels.onToolSelected();
        this.panels.refresh();
        this.toast(`${SUBFAB_STYLE[kind]?.label ?? kind} of ${toolId} (sub-fab)`);
        return;
      }
      const hits = ray.intersectObjects(this.campus.pickables(), false);
      const bid = hits.find((hh) => hh.object.userData.buildingId)?.object.userData.buildingId as string | undefined;
      if (bid) {
        const b = this.campus.buildings.get(bid)!;
        this.toast(`${b.data.name}: ${b.data.description}`);
      }
    });
  }

  // ------------------------------------------------------------- updates
  private syncToolStates(): void {
    for (const [id, t] of this.store.tools) this.toolStateCache.set(id, t[1]);
    this.fab.applyToolColors(this.toolStateCache);
  }

  private applyZoneHeat(): void {
    const util = new Map<string, number>();
    for (const g of this.store.kpi?.groups ?? []) util.set(g.group, g.utilization);
    this.fab.applyZoneColors(util);
  }

  private onFrame(): void {
    const now = performance.now();
    // lots sitting on tool load ports
    const atTools = new Map<string, number>();
    for (const l of this.store.lots.values()) {
      if ((l[3] === 'ARRIVED' || l[3] === 'PROCESSING' || l[3] === 'HOLD') && l[4].startsWith('TOOL:')) {
        const id = l[4].slice(5);
        atTools.set(id, (atTools.get(id) ?? 0) + 1);
      }
    }
    this.fab.updateFoups(atTools);
    const f = this.store.facility;
    if (f && f !== this.lastFacility) {
      this.lastFacility = f;
      this.cleanroom.update(f);
    }
    if (now - this.lastUiRefresh > 700) {
      this.lastUiRefresh = now;
      this.applyZoneHeat();
      this.panels.refresh();
      this.renderClock();
    }
  }

  private renderClock(): void {
    const s = this.store;
    const el = document.getElementById('clock')!;
    const sunUp = s.sun.elevation_deg > 0;
    el.innerHTML = `<span class="${sunUp ? 'sun' : 'moon'}">${sunUp ? '☀' : '☾'}</span> ${esc(s.datetime.replace('T', ' ').replace('Z', ''))} ` +
      `<span class="muted">${simDays(s.simTime)}</span>`;
    document.querySelectorAll<HTMLButtonElement>('#speed button').forEach((b) => {
      const v = Number(b.dataset.speed);
      b.classList.toggle('active', v === 0 ? s.paused : !s.paused && v === s.speed);
    });
    const conn = document.getElementById('conn')!;
    conn.textContent = s.connected ? `● live · ${s.framesReceived} frames · ${s.tools.size} tools · ${s.lots.size} lots · ${s.transports.size} moves` : '○ reconnecting…';
    conn.className = s.connected ? 'ok' : 'bad';
  }

  private lotPosition(id: string): THREE.Vector3 | null {
    const moving = this.amhs.lotPositions.get(id);
    if (moving) return moving;
    const lot = this.store.lots.get(id);
    if (!lot) return null;
    const loc = lot[4];
    if (loc.startsWith('TOOL:')) return this.fab.toolPosition(loc.slice(5));
    const p = this.layout.locations[loc];
    return p ? toWorld(p[0], p[1], p[2]) : null;
  }

  private animate(dt: number): void {
    const now = this.store.simNow;
    this.store.retireTransports(now);
    this.amhs.update(this.store, now);
    this.world.setSun(this.store.sun.elevation_deg, this.store.sun.azimuth_deg);
    this.campus.setDaylight(this.world.daylight);
    this.fab.setNight(1 - this.world.daylight);
    this.cleanroom.setNight(1 - this.world.daylight);
    this.cleanroom.animate(dt);
    if (this.world.viewMode !== this.lastViewMode) {
      this.lastViewMode = this.world.viewMode;
      const walk = this.world.viewMode === 'walk';
      // walking: opaque walls seen from inside, nearby labels only
      if (walk) {
        this.cutawayBeforeWalk = this.campus.isCutaway;
        this.campus.setCutaway(false);
        this.campus.setLabelsVisible(false);
        this.fab.setInteriorLabels(false);
      } else {
        this.campus.setCutaway(this.cutawayBeforeWalk);
        this.campus.setLabelsVisible(this.labelsOn);
        this.fab.setInteriorLabels(this.cutawayBeforeWalk && this.labelsOn);
      }
      this.cleanroom.setLabelRange(walk ? this.world.camera : null, walk ? 45 : Infinity);
      this.syncForcedLayers();
      this.updateViewButtons();
    }
    if (this.followedLot) {
      const p = this.lotPosition(this.followedLot);
      if (p) this.world.follow(p);
    }
    const t = performance.now();
    if (t - this.lastLabelUpdate > 500) {
      this.lastLabelUpdate = t;
      const walk = this.world.viewMode === 'walk';
      this.fab.updateToolLabels(this.labelsOn && this.fabLevel === 'cleanroom' && (this.campus.isCutaway || walk), this.world.camera,
        walk ? 12 : 60, walk ? 35 : 140);
      if (walk) this.cleanroom.setLabelRange(this.world.camera, 45);
    }
  }
}

new App().init().catch((err) => {
  const el = document.getElementById('loading');
  if (el) el.textContent = `Could not reach the simulation service: ${err}. Start it with "python -m fabsim serve".`;
  console.error(err);
});
