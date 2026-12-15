// Mode panels: Exploration, Manufacturing, Engineering, Factory Operations, Digital Twin.
import { api } from '../api';
import type { TelemetryStore } from '../telemetry';
import type { CertificationResult, CleanroomArchitecture, E10State, EquipmentType, Facility, GroupRow, Layout, LotDetail, Meta,
  ProcessDescription, ToolDetail } from '../types';
import type { FabLevel } from '../scene/cleanroom';
import { E10_COLORS, E10_LABELS } from '../scene/fab';
import { CATEGORY_COLORS } from '../scene/campus';
import { LineChart } from './charts';
import { esc, fmt, h, paramRow, pct, provBadge, simDays } from './dom';

export type ModeId = 'exploration' | 'manufacturing' | 'engineering' | 'operations' | 'digital_twin';

export interface AppApi {
  store: TelemetryStore;
  meta: Meta;
  layout: Layout;
  process: ProcessDescription;
  types: Map<string, EquipmentType>;
  arch: CleanroomArchitecture;
  fabLevel: FabLevel;
  selectedTool: string | null;
  followedLot: string | null;
  selectTool(id: string | null, fly?: boolean): void;
  followLot(id: string | null): void;
  flyToBuilding(id: string): void;
  enterCleanroom(): void;
  overview(): void;
  toast(msg: string): void;
  setFabLevel(level: FabLevel, fly?: boolean): void;
  showCertification(res: CertificationResult): void;
  focusZone(zoneId: string): void;
}

type EngTab = 'equipment' | 'cleanroom' | 'utilities';

const DP_COLORS: Record<string, string> = {
  filter: '#4fc3f7', amc_filter: '#ba68c8', raised_floor: '#81c784', waffle_slab: '#aed581', subfab: '#ffd54f',
  return_chase: '#ffb74d', dry_coil: '#ff8a65', return_and_coil: '#ff8a65',
};
const SPACE_CHAINS: [string, string[]][] = [
  ['Personnel', ['OUT', 'LOBBY', 'PRE', 'GOWN', 'SHOWER', 'BALLROOM', 'LITHO']],
  ['Material', ['OUT', 'DOCK', 'MATAL', 'BALLROOM']],
  ['AMHS / back-end', ['BALLROOM', 'BRIDGE', 'TEST_CR', 'AP_ASSY', 'AP_FT', 'OUT']],
];
const SCENARIOS: Record<string, { label: string; value: string; hint: string }> = {
  hold_door: { label: 'Hold a door open', value: '', hint: 'door held open; FMS door-ajar alarm, pressure collapse across it' },
  mau_trip: { label: 'Make-up air unit trip', value: '0.5', hint: 'value = remaining make-up air fraction (0-0.99)' },
  ffu_fail: { label: 'FFU outage', value: '0.2', hint: 'value = share of the zone FFUs switched off' },
  particle_source: { label: 'Particle source (maintenance)', value: '5e7', hint: 'value = particles >= 0.5 um per second' },
};

const CATEGORY_ORDER = ['fab', 'backend', 'lab', 'office', 'support', 'utility', 'hazmat', 'power', 'logistics', 'expansion', 'site'];

export class Panels {
  private left: HTMLElement;
  private right: HTMLElement;
  private dash: HTMLElement;
  private mode: ModeId = 'exploration';
  private updater: (() => void) | null = null;
  private toolDetail: ToolDetail | null = null;
  private lotDetail: LotDetail | null = null;
  private charts: { metric: string; chart: LineChart }[] = [];
  private lastHistoryFetch = 0;
  private engTab: EngTab = 'equipment';
  private crZone = 'Z_LITHO';
  private certResult: CertificationResult | null = null;

  constructor(private app: AppApi) {
    this.left = document.getElementById('left')!;
    this.right = document.getElementById('right')!;
    this.dash = document.getElementById('dash')!;
    setInterval(() => this.poll(), 2000);
  }

  setMode(mode: ModeId): void {
    this.mode = mode;
    this.left.innerHTML = '';
    this.dash.classList.toggle('open', mode === 'digital_twin');
    const builders: Record<ModeId, () => void> = {
      exploration: () => this.buildExploration(),
      manufacturing: () => this.buildManufacturing(),
      engineering: () => this.buildEngineering(),
      operations: () => this.buildOperations(),
      digital_twin: () => this.buildDigitalTwin(),
    };
    builders[mode]();
    this.refresh();
  }

  get currentMode(): ModeId {
    return this.mode;
  }

  /** Called on KPI/frame updates (throttled by the caller). */
  refresh(): void {
    this.updater?.();
    this.renderRight();
  }

  private async poll(): Promise<void> {
    try {
      if (this.app.selectedTool && (this.mode === 'engineering' || this.mode === 'operations')) {
        this.toolDetail = await api.get<ToolDetail>(`/equipment/${encodeURIComponent(this.app.selectedTool)}`);
      }
      if (this.app.followedLot && this.mode === 'manufacturing') {
        this.lotDetail = await api.get<LotDetail>(`/lots/${encodeURIComponent(this.app.followedLot)}`);
      }
      if (this.mode === 'digital_twin' && performance.now() - this.lastHistoryFetch > 8000) {
        this.lastHistoryFetch = performance.now();
        const metrics = this.charts.map((c) => c.metric).join(',');
        const hist = await api.get<Record<string, [number, number][]>>(`/kpi/history?metrics=${metrics}&points=400`);
        for (const c of this.charts) c.chart.draw(hist[c.metric] ?? []);
      }
      this.updater?.();
    } catch {
      /* lot finished or server restarting - next poll retries */
    }
  }

  onToolSelected(): void {
    this.toolDetail = null;
    if (this.mode === 'engineering' && this.engTab !== 'equipment' && this.app.selectedTool) {
      this.engTab = 'equipment';
      this.setMode('engineering');
    }
    if (this.app.selectedTool && this.mode !== 'engineering' && this.mode !== 'operations') this.app.toast(`Selected ${this.app.selectedTool} - open Engineering or Operations for details`);
    void this.poll();
  }

  onLotFollowed(): void {
    this.lotDetail = null;
    void this.poll();
  }

  // ------------------------------------------------------------- right panel
  private renderRight(): void {
    const k = this.app.store.kpi;
    if (!k) return;
    const card = (label: string, value: string, sub = '', cls = '') => `<div class="kcard ${cls}"><div class="kl">${label}</div><div class="kv">${value}</div><div class="ks">${sub}</div></div>`;
    const alarms = [...this.app.store.alarms.values()].sort((a, b) => b.t - a.t);
    const sevOrder = { critical: 0, major: 1, warning: 2, info: 3 } as const;
    alarms.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity] || b.t - a.t);
    this.right.innerHTML =
      `<h3>Live production</h3><div class="kgrid">` +
      card('WIP', fmt(k.wip_lots, 0), `${fmt(k.wip_wafers, 0)} wafers`) +
      card('Fab outs', fmt(k.fab_outs_per_day, 0), 'wafers / day') +
      card('Cycle time', k.cycle_time_days === null ? '–' : `${k.cycle_time_days.toFixed(2)} d`, k.x_factor ? `X-factor ${k.x_factor.toFixed(2)}` : '') +
      card('Utilisation', pct(k.utilization), `OEE ${pct(k.oee)}`) +
      card('Die yield', pct(k.die_yield), k.d0_per_cm2 ? `D0 ${k.d0_per_cm2.toFixed(3)} /cm²` : '') +
      card('Tools down', `${k.tools_down}`, `of ${k.tools_total}`, k.tools_down > k.tools_total * 0.08 ? 'warn' : '') +
      card('Power', `${fmt(k.power_mw)} MW`, `cooling ${fmt(k.cooling_mw)} MW`) +
      card('Water', `${fmt(k.city_water_m3_per_day, 0)}`, 'm³/day intake') +
      `</div><h3>Alarms <span class="count">${alarms.length}</span></h3><div class="alarms">` +
      (alarms.slice(0, 8).map((a) => `<div class="alarm sev-${a.severity}"><b>${esc(a.source)}</b> ${esc(a.message)}<i>${simDays(a.t)}</i></div>`).join('') ||
        '<div class="muted">No active alarms</div>') +
      `</div>`;
  }

  // --------------------------------------------------------------- exploration
  private buildExploration(): void {
    const { layout, meta } = this.app;
    const campus = layout.campus;
    const [W, H] = campus.site.extent_m;
    const fabTools = layout.tools.filter((t) => t.building === 'FAB1').length;
    const crArea = layout.zones.reduce((a, z) => a + (z.rect[2] - z.rect[0]) * (z.rect[3] - z.rect[1]), 0);
    const intro = h('div', { class: 'section' });
    intro.innerHTML = `<h2>${esc(meta.site)}</h2>
      <p class="muted">Campus layout is a ${provBadge('FICTIONAL')} design that follows public fab-campus practice
      (hazardous yards downwind, utilities next to the fab, phased expansion pad).</p>
      <div class="facts"><div><b>${(W * H / 1e4).toFixed(0)} ha</b>site</div><div><b>${campus.buildings.length}</b>buildings &amp; yards</div>
      <div><b>${(crArea / 1e3).toFixed(0)}k m²</b>classified area</div><div><b>${fabTools}</b>fab tools</div>
      <div><b>${(layout.rail.track_length_m / 1000).toFixed(1)} km</b>OHT track</div><div><b>${layout.stockers.length}</b>stockers</div></div>`;
    const views = h('div', { class: 'btnrow' },
      h('button', { onclick: () => this.app.overview() }, 'Campus overview'),
      h('button', { onclick: () => this.app.flyToBuilding('FAB1') }, 'Fab 1 cutaway'),
      h('button', { onclick: () => this.app.enterCleanroom() }, 'Walk the cleanroom'),
      h('button', { onclick: () => this.app.setFabLevel('subfab') }, 'Sub-fab level'),
      h('button', { onclick: () => this.app.setFabLevel('section') }, 'Section cut'),
      h('button', { onclick: () => this.app.flyToBuilding('GOWN') }, 'Gowning'));
    const list = h('div', { class: 'section' });
    const groups = new Map<string, typeof campus.buildings>();
    for (const b of campus.buildings) {
      if (!groups.has(b.category)) groups.set(b.category, []);
      groups.get(b.category)!.push(b);
    }
    const desc = h('div', { class: 'section desc muted' }, 'Select a building to fly to it.');
    for (const cat of CATEGORY_ORDER) {
      const items = groups.get(cat);
      if (!items) continue;
      list.append(h('div', { class: 'cat', style: `border-color:${CATEGORY_COLORS[cat] ?? '#888'}` }, cat));
      for (const b of items) {
        list.append(h('div', {
          class: 'item', onclick: () => {
            this.app.flyToBuilding(b.id);
            desc.innerHTML = `<b>${esc(b.name)}</b><br>${esc(b.description)}<br><span class="muted">Footprint ${(b.rect[2] - b.rect[0]).toFixed(0)} × ${(b.rect[3] - b.rect[1]).toFixed(0)} m, height ${b.height_m[0]} m ${provBadge('ESTIMATED')}</span>`;
          },
        }, b.name));
      }
    }
    this.left.append(intro, views, desc, list);
    this.updater = null;
  }

  // ------------------------------------------------------------ manufacturing
  private buildManufacturing(): void {
    const { process } = this.app;
    const head = h('div', { class: 'section' });
    head.innerHTML = `<h2>Manufacturing flow</h2><p class="muted">${esc(process.route_name)} ${provBadge('SIMPLIFIED')}<br>
      ${process.steps.length} route steps · ${process.mask_layers.length} masks (${process.mask_layers.join(', ')})<br>
      Raw process time (front-end): ${Object.entries(process.raw_process_time_h).map(([p, v]) => `${p} ${v.toFixed(1)} h`).join(' · ')}</p>`;
    const follow = h('div', { class: 'section' });
    const input = h('input', { placeholder: 'Lot ID, e.g. L000123', class: 'lotinput' });
    follow.append(
      h('h3', {}, 'Follow a wafer lot'),
      h('div', { class: 'btnrow' },
        input,
        h('button', { onclick: () => input.value && this.app.followLot(input.value.trim()) }, 'Follow'),
        h('button', { onclick: () => this.followRandom(false) }, 'Random'),
        h('button', { onclick: () => this.followRandom(true) }, 'Hot lot'),
        h('button', { onclick: () => this.app.followLot(null) }, 'Stop')),
    );
    const lotCard = h('div', { class: 'section lotcard' });
    const stages = h('div', { class: 'section' });
    this.left.append(head, follow, lotCard, stages);
    this.updater = () => {
      const k = this.app.store.kpi;
      const wip = k?.wip_by_stage ?? {};
      const maxW = Math.max(1, ...Object.values(wip));
      stages.innerHTML = `<h3>18 process stages · live WIP (lots)</h3>` + process.stages.map((s) => {
        const n = wip[String(s.n)] ?? 0;
        const note = [5, 7, 8].includes(s.n) ? '<i>inside every litho cell step</i>' : s.n === 14 ? '<i>M1-M3 dual-damascene loop</i>' : '';
        return `<div class="stage"><span class="sn">${s.n}</span><span class="sname" title="${esc(s.model)}">${esc(s.name)} ${note}</span>` +
          `<span class="sbar"><span style="width:${(100 * n) / maxW}%"></span></span><span class="sv">${n || ''}</span></div>`;
      }).join('');
      const d = this.lotDetail;
      if (!this.app.followedLot) { lotCard.innerHTML = '<p class="muted">Pick a lot to follow it through the fab; the camera tracks its FOUP.</p>'; return; }
      if (!d) { lotCard.innerHTML = `<p class="muted">Loading ${esc(this.app.followedLot)}…</p>`; return; }
      const stage = process.stages.find((s) => s.n === d.stage);
      const hist = d.history.slice(-8).reverse();
      const lastLitho = [...d.history].reverse().find((x) => x.substages);
      lotCard.innerHTML = `<h3>Lot ${esc(d.id)} ${d.priority ? '<span class="hot">HOT</span>' : ''}</h3>
        <div class="kv2"><span>Product</span><b>${esc(d.product_name)}</b><span>Status</span><b>${esc(d.status)}</b>
        <span>Location</span><b>${esc(d.location)}</b><span>Wafers</span><b>${d.wafers}/${d.wafers_start}</b>
        <span>Stage</span><b>${d.stage} · ${esc(stage?.name ?? '')}</b><span>Step</span><b>${d.step + 1}/${d.steps_total}: ${esc(d.current_step.name)}</b>
        <span>Tool group</span><b>${esc(d.current_step.group)}</b><span>Defect density</span><b>${d.defect_density_cm2.toFixed(4)} /cm²</b>
        <span>Reworks</span><b>${d.rework_count}</b>${d.hold_reason ? `<span>Hold</span><b class="bad">${esc(d.hold_reason)}</b>` : ''}
        ${d.good_die ? `<span>Good die</span><b>${d.good_die.toLocaleString()} / ${d.gross_die.toLocaleString()}</b>` : ''}</div>
        <div class="progress"><span style="width:${(100 * d.step) / d.steps_total}%"></span></div>
        ${lastLitho?.substages ? `<p class="muted">Last litho (${esc(lastLitho.name)}): ` + Object.entries(lastLitho.substages).map(([k2, [a, b]]) => `${k2.replace('_', ' ').toLowerCase()} ${((b - a) / 60).toFixed(1)} min`).join(' → ') + '</p>' : ''}
        <table class="tbl"><tr><th>Step</th><th>Tool</th><th>min</th></tr>${hist.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.tool)}</td><td class="num">${((x.t_end - x.t_start) / 60).toFixed(0)}</td></tr>`).join('')}</table>`;
    };
  }

  private followRandom(hot: boolean): void {
    const lots = [...this.app.store.lots.values()].filter((l) => (!hot || l[6] > 0) && l[3] !== 'DONE');
    if (!lots.length) { this.app.toast(hot ? 'No hot lot in the line right now' : 'No lots yet'); return; }
    const moving = lots.filter((l) => l[3] === 'TRANSPORT' || l[3] === 'PROCESSING');
    const pick = (moving.length ? moving : lots)[Math.floor(Math.random() * (moving.length || lots.length))];
    this.app.followLot(pick[0]);
  }

  // -------------------------------------------------------------- engineering
  private buildEngineering(): void {
    const tabs = h('div', { class: 'tabs' });
    const body = h('div');
    const defs: [EngTab, string][] = [['equipment', 'Equipment'], ['cleanroom', 'Cleanroom'], ['utilities', 'Utilities']];
    const render = () => {
      tabs.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === this.engTab));
      body.innerHTML = '';
      if (this.engTab === 'equipment') this.buildEquipmentTab(body);
      else if (this.engTab === 'cleanroom') this.buildCleanroomTab(body);
      else this.buildUtilitiesTab(body);
      this.updater?.();
    };
    for (const [id, label] of defs) tabs.append(h('button', { 'data-tab': id, onclick: () => { this.engTab = id; render(); } }, label));
    this.left.append(h('h2', {}, 'Engineering'), tabs, body);
    render();
  }

  private buildEquipmentTab(body: HTMLElement): void {
    const inspector = h('div', { class: 'section' });
    const picker = h('select', {
      onchange: (e: Event) => {
        const v = (e.target as HTMLSelectElement).value;
        if (v) this.app.selectTool(v, true);
      },
    });
    picker.innerHTML = '<option value="">Jump to a tool…</option>' + [...new Set(this.app.layout.tools.map((t) => t.type))].sort()
      .map((g) => `<optgroup label="${esc(g)}">${this.app.layout.tools.filter((t) => t.type === g).map((t) => `<option>${esc(t.id)}</option>`).join('')}</optgroup>`).join('');
    body.append(h('div', { class: 'btnrow' }, picker), inspector);
    this.updater = () => { inspector.innerHTML = this.toolInspectorHtml(); };
  }

  private buildUtilitiesTab(body: HTMLElement): void {
    const utilities = h('div', { class: 'section' });
    body.append(utilities);
    this.updater = () => { utilities.innerHTML = this.utilitiesHtml(); };
  }

  // ---------------------------------------------------------------- cleanroom
  private buildCleanroomTab(body: HTMLElement): void {
    const { app } = this;
    const zoneOptions = () => app.arch.zones.map((z) => `<option value="${esc(z.id)}" ${z.id === this.crZone ? 'selected' : ''}>${esc(z.name)}</option>`).join('');
    const views = h('div', { class: 'btnrow' },
      h('button', { onclick: () => app.setFabLevel('cleanroom') }, 'Cleanroom level'),
      h('button', { onclick: () => app.setFabLevel('subfab') }, 'Sub-fab'),
      h('button', { onclick: () => app.setFabLevel('section') }, 'Section cut'),
      h('button', { onclick: () => app.flyToBuilding('GOWN') }, 'Gowning'));
    const air = h('div', { class: 'section' });
    const zoneSel = h('select', {
      onchange: (e: Event) => {
        this.crZone = (e.target as HTMLSelectElement).value;
        app.focusZone(this.crZone);
        this.updater?.();
      },
    });
    zoneSel.innerHTML = zoneOptions();
    const zoneBox = h('div', { class: 'section' });
    const cascade = h('div', { class: 'section' });
    const env = h('div', { class: 'section' });
    // ISO 14644-1 classification test
    const certZone = h('select');
    certZone.innerHTML = zoneOptions();
    const certState = h('select');
    certState.innerHTML = '<option value="operational">operational</option><option value="at_rest">at rest</option>';
    const certOut = h('div');
    const certBtn = h('button', {
      onclick: async () => {
        certBtn.disabled = true;
        try {
          this.certResult = await api.post<CertificationResult>('/cleanroom/certification', { zone: certZone.value, state: certState.value });
          app.showCertification(this.certResult);
          app.toast(`ISO 14644-1 test of ${this.certResult.name}: ${this.certResult.pass ? 'PASS' : 'FAIL'}`);
        } catch (err) {
          app.toast(String(err));
        } finally {
          certBtn.disabled = false;
        }
        this.updater?.();
      },
    }, 'Run ISO 14644-1 classification');
    // operator scenarios
    const action = h('select');
    action.innerHTML = Object.entries(SCENARIOS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('');
    const target = h('select');
    const minutes = h('input', { type: 'number', value: '30', min: '1', max: '10080', step: '5', class: 'num-in', title: 'duration, simulated minutes' });
    const value = h('input', { type: 'text', class: 'num-in', title: 'value' });
    const hint = h('div', { class: 'muted small' });
    const fillTargets = () => {
      const a = action.value;
      const opts = a === 'hold_door' ? app.arch.doors.map((d) => [d.id, `${d.id} (${d.a} ↔ ${d.b})`])
        : a === 'mau_trip' ? [['FAB1', 'Fab 1 + gowning'], ['TEST', 'Probe & Test'], ['AP', 'Assembly & Packaging']]
          : app.arch.zones.map((z) => [z.id, z.name]);
      target.innerHTML = opts.map(([id, label]) => `<option value="${esc(id)}">${esc(label)}</option>`).join('');
      value.value = SCENARIOS[a].value;
      value.disabled = a === 'hold_door';
      hint.textContent = SCENARIOS[a].hint;
    };
    action.onchange = fillTargets;
    fillTargets();
    const send = async (payload: Record<string, unknown>) => {
      try {
        const res = await api.post<{ message: string }>('/cleanroom/command', payload);
        app.toast(`${res.message} - effect at the next facility update (5 simulated minutes)`);
      } catch (err) {
        app.toast(String(err));
      }
    };
    const scenOut = h('div');
    const scen = h('div', { class: 'section' },
      h('h3', {}, 'Operator scenarios'),
      h('div', { class: 'btnrow' }, action, target),
      h('div', { class: 'btnrow' }, h('label', {}, 'min '), minutes, h('label', {}, 'value '), value,
        h('button', {
          onclick: () => send({ action: action.value, target: target.value, minutes: Number(minutes.value),
            value: value.disabled || value.value === '' ? null : Number(value.value) }),
        }, 'Apply'),
        h('button', { onclick: () => send({ action: 'clear' }) }, 'Clear all')),
      hint, scenOut);
    const cert = h('div', { class: 'section' },
      h('h3', {}, 'ISO 14644-1 classification'),
      h('p', { class: 'muted small', html: `Annex A procedure ${provBadge('REAL', 'ISO 14644-1:2015 sampling plan and acceptance')}: sampling locations from Table A.1, ` +
        `single sample volume for 20 counts at the class limit (min 2 L, 1 min), every location within the limit at each considered size. ` +
        `The particle counts are simulated from the zone model ${provBadge('SIMPLIFIED')}.` }),
      h('div', { class: 'btnrow' }, certZone, certState), h('div', { class: 'btnrow' }, certBtn), certOut);
    body.append(views, air, h('h3', {}, 'Zone air path'), h('div', { class: 'btnrow' }, zoneSel), zoneBox, cascade, env, cert, scen);
    this.updater = () => {
      const f = app.store.facility;
      if (!f?.cleanroom_system) return;
      air.innerHTML = this.airSystemHtml(f);
      air.querySelectorAll('tr[data-zone]').forEach((tr) => tr.addEventListener('click', () => {
        this.crZone = (tr as HTMLElement).dataset.zone!;
        zoneSel.value = this.crZone;
        certZone.value = this.crZone;
        app.focusZone(this.crZone);
        this.updater?.();
      }));
      zoneBox.innerHTML = this.zoneAirHtml(f, this.crZone);
      cascade.innerHTML = this.cascadeHtml(f);
      env.innerHTML = this.environmentHtml(f);
      certOut.innerHTML = this.certHtml(f);
      scenOut.innerHTML = this.scenariosHtml(f);
    };
  }

  private airSystemHtml(f: Facility): string {
    const cs = f.cleanroom_system;
    const ap = cs.air_path;
    const rows = f.cleanroom.map((z) => `<tr data-zone="${esc(z.id)}" class="${z.status !== 'OK' ? 'bad' : ''} ${z.id === this.crZone ? 'sel' : ''}">` +
      `<td>${esc(z.name.split(' (')[0])}</td><td class="num">${z.iso_actual.toFixed(1)}/${z.iso_spec}</td><td class="num">${z.face_velocity_mps.toFixed(2)}</td>` +
      `<td class="num">${z.ach.toFixed(0)}</td><td class="num">${z.dp_pa === null ? '–' : z.dp_pa.toFixed(1)}</td><td class="num">${z.temperature_c.toFixed(2)}</td>` +
      `<td class="num">${z.rh_pct.toFixed(1)}</td><td class="num">${z.people}</td></tr>`).join('');
    return `<h3>Air system ${provBadge('SIMPLIFIED', 'fan curves against system curves; well-mixed particle balance; see docs/09')}</h3>
      <div class="kv2"><span>FFUs</span><b>${ap.ffu_total.toLocaleString()} installed · ${ap.ffu_failed} failed · ${(ap.ffu_power_kw / 1000).toFixed(2)} MW</b>
      <span>Fab 1 recirculation</span><b>${ap.q_fab_m3s.toLocaleString()} m³/s (design ${ap.q_fab_design_m3s.toLocaleString()})</b>
      <span>Return path ΔP</span><b>sub-fab ${ap.return_dp_pa.subfab.toFixed(1)} · chase ${ap.return_dp_pa.return_chase.toFixed(1)} · dry coil ${ap.return_dp_pa.dry_coil.toFixed(1)} Pa</b>
      <span>Dry cooling coils</span><b>${ap.dcc_modules} modules · ${ap.coil_face_velocity_mps.toFixed(2)} m/s face · ${(ap.dcc_load_kw / 1000).toFixed(1)} MW · CHW ${ap.dcc_chw_m3h.toLocaleString()} m³/h</b>
      <span>Make-up / exhaust air</span><b>${cs.mau.supply_m3s.toFixed(0)} / ${cs.mau.exhaust_m3s.toFixed(0)} m³/s</b></div>
      <table class="tbl click"><tr><th>Zone</th><th>ISO</th><th>v m/s</th><th>ACH</th><th>P Pa</th><th>T °C</th><th>RH %</th><th>ppl</th></tr>${rows}</table>`;
  }

  private zoneAirHtml(f: Facility, zoneId: string): string {
    const z = f.cleanroom.find((zz) => zz.id === zoneId);
    const az = this.app.arch.zones.find((zz) => zz.id === zoneId);
    if (!z || !az) return '';
    const parts = Object.entries(z.dp_breakdown_pa);
    const total = parts.reduce((a, [, v]) => a + v, 0) || 1;
    const bar = `<div class="stack">${parts.map(([k, v]) => `<span title="${esc(k.replace(/_/g, ' '))} ${v.toFixed(1)} Pa" style="width:${(100 * v) / total}%;background:${DP_COLORS[k] ?? '#90a4ae'}"></span>`).join('')}</div>` +
      `<div class="stack-legend">${parts.map(([k, v]) => `<span><i style="background:${DP_COLORS[k] ?? '#90a4ae'}"></i>${esc(k.replace(/_/g, ' '))} ${v.toFixed(1)}</span>`).join('')}</div>`;
    return `<div class="kv2"><span>Filter</span><b>${esc(az.filter)} (${(az.filter_efficiency * 100).toFixed(4)} % MPPS) ${provBadge('REAL', 'EN 1822 class efficiency')}</b>
      <span>FFUs</span><b>${z.ffu_count.toLocaleString()} (${z.ffu_failed} off) · coverage ${(z.ffu_coverage * 100).toFixed(0)} % · ${z.ffu_power_w_each.toFixed(0)} W each</b>
      <span>Face velocity</span><b>${z.face_velocity_mps.toFixed(3)} m/s (design ${z.design_velocity_mps}) · room down-flow ${z.room_downflow_mps.toFixed(3)} m/s</b>
      <span>Fan operating point</span><b>${z.fan_dp_pa.toFixed(0)} Pa · shut-off ${az.fan_shutoff_pa ?? '–'} Pa</b>
      <span>Recirculation</span><b>${z.recirc_m3_s.toLocaleString()} m³/s · ${z.ach.toFixed(0)} ACH · 100:1 recovery ${z.recovery_100_s ?? '–'} s ${provBadge('REAL', 'ISO 14644-3 recovery, well-mixed estimate')}</b>
      <span>Particles ≥0.5 µm</span><b>${z.particles_0p5_m3.toLocaleString()} /m³ (limit ${z.iso_limit_0p5_m3.toLocaleString()}) → ISO ${z.iso_actual.toFixed(2)}</b>
      <span>Heat to air</span><b>${z.heat_to_air_kw.toLocaleString()} kW · supply ${z.supply_air_c.toFixed(2)} °C</b>
      ${z.floor_open_area !== null ? `<span>Raised floor</span><b>${(z.floor_open_area * 100).toFixed(1)} % open area</b>` : ''}</div>
      <h4>Pressure budget along the air path (${z.fan_dp_pa.toFixed(0)} Pa)</h4>${bar}`;
  }

  private cascadeHtml(f: Facility): string {
    const cs = f.cleanroom_system;
    const sp = new Map(cs.spaces.map((s) => [s.id, s]));
    const name = (id: string) => id === 'OUT' ? 'Outdoors' : (sp.get(id)?.name ?? id).replace(/\s*\(.*\)$/, '').replace('Fab 1 ballroom', 'Ballroom');
    const pill = (id: string) => {
      const s = sp.get(id);
      const p = id === 'OUT' ? 0 : s?.p_pa ?? 0;
      const cls = s && s.status !== 'OK' ? 'bad' : s && s.doors_open.length ? 'warn' : '';
      return `<span class="pill ${cls}" title="${esc(s ? `set ${s.target_pa} Pa, alarm below ${s.alarm_below_pa} Pa` : 'reference')}">${esc(name(id))}<b>${p.toFixed(1)}</b></span>`;
    };
    const chains = SPACE_CHAINS.map(([label, ids]) => `<div class="chain"><i>${esc(label)}</i>${ids.map(pill).join('<span class="arr">→</span>')}</div>`).join('');
    const doors = cs.links.filter((l) => l.state === 'open' || l.state === 'held' || l.status !== 'OK');
    return `<h3>Pressure cascade ${provBadge('SIMPLIFIED', 'power-law airflow network (CONTAM-style), Pa relative to outdoors')}</h3>${chains}
      <p class="muted small">Pa relative to outdoors. Make-up air holds the set points with doors closed; the snapshot shows the doors open at this instant
      (traffic: ${Object.entries(cs.traffic_per_h).map(([k, v]) => `${k} ${v.toFixed(1)}/h`).join(' · ')}).</p>
      ${doors.length ? `<table class="tbl"><tr><th>Door / opening</th><th>State</th><th>ΔP Pa</th><th>Flow m³/s</th></tr>${doors.map((l) =>
        `<tr class="${l.status !== 'OK' ? 'bad' : ''}"><td>${esc(l.id)}</td><td>${esc(l.state)}${l.status !== 'OK' ? ' · ' + esc(l.status) : ''}</td><td class="num">${l.dp_pa.toFixed(2)}</td><td class="num">${l.q_m3s.toFixed(2)}</td></tr>`).join('')}</table>` : ''}`;
  }

  private environmentHtml(f: Facility): string {
    const cs = f.cleanroom_system;
    const hum = Object.entries(cs.humidity).map(([k, d]) => `<tr><td>${esc(k)}</td><td class="num">${d.rh_at_setpoint_pct.toFixed(1)}</td><td class="num">${d.dew_point_c.toFixed(2)}</td>` +
      `<td class="num">${(d.w_kg_kg * 1000).toFixed(2)}</td><td class="num">${(d.w_supply_kg_kg * 1000).toFixed(2)}</td><td class="num">${d.latent_gain_kg_h.toFixed(1)}</td><td class="num">${d.oa_m3s.toFixed(0)}</td></tr>`).join('');
    const pers = cs.personnel;
    return `<h3>Humidity & make-up air ${provBadge('REAL', 'Magnus psychrometrics')} ${provBadge('SIMPLIFIED', 'lumped moisture balance')}</h3>
      <table class="tbl"><tr><th>Air system</th><th>RH %</th><th>Dew pt °C</th><th>W g/kg</th><th>Supply W</th><th>Latent kg/h</th><th>OA m³/s</th></tr>${hum}</table>
      <p class="muted small">Outdoor (daily mean) ${cs.outdoor.daily_mean_c.toFixed(1)} °C, dew point ${cs.outdoor.dew_point_c.toFixed(1)} °C ·
      MAU dehumidification ${cs.mau.dehumidification_kw.toLocaleString()} kW · humidification ${cs.mau.humidification_kw.toLocaleString()} kW</p>
      <h3>Personnel & gowning ${provBadge('ESTIMATED')}</h3>
      <div class="kv2"><span>Shift</span><b>${pers.day_shift ? 'day' : 'night'} (two 12 h shifts ${provBadge('FICTIONAL')})</b>
      ${Object.entries(pers.buildings).map(([b, v]) => `<span>${esc(b)}</span><b>${v.headcount} gowned staff · ${v.passes_per_h.toFixed(0)} gowning-chain transits/h</b>`).join('')}
      <span>Gowning now</span><b>${pers.gowning_in_progress.toFixed(1)} people (6 min per entry)</b></div>`;
  }

  private certHtml(f: Facility): string {
    const r = this.certResult;
    const past = Object.values(f.cleanroom_system.certifications).sort((a, b) => b.t - a.t);
    const hist = past.length ? `<table class="tbl"><tr><th>Zone</th><th>State</th><th>Result</th><th>Class</th><th>When</th></tr>${past.slice(0, 8).map((c) =>
      `<tr class="${c.pass ? '' : 'bad'}"><td>${esc(c.name.split(' (')[0])}</td><td>${esc(c.state.replace('_', ' '))}</td><td>${c.pass ? 'PASS' : 'FAIL'}</td><td class="num">${c.achieved_class.toFixed(2)}</td><td>${simDays(c.t)}</td></tr>`).join('')}</table>` : '';
    if (!r) return hist || '<p class="muted">No test run yet. The sample locations appear on the zone floor (green within limits, red above).</p>';
    const sizes = r.sizes_um.map((sz) => `<tr><td>≥ ${sz} µm</td><td class="num">${r.class_limits_m3[String(sz)].toLocaleString()}</td>` +
      `<td class="num">${r.max_conc_m3[String(sz)].toLocaleString()}</td><td class="num">${r.mean_conc_m3[String(sz)].toLocaleString()}</td></tr>`).join('');
    return `<div class="certhead ${r.pass ? 'ok' : 'bad'}">${r.pass ? 'PASS' : 'FAIL'} · ISO ${r.iso_class} · ${esc(r.name)} (${esc(r.state.replace('_', ' '))})</div>
      <div class="kv2"><span>Locations</span><b>${r.locations_sampled} sampled (Table A.1 minimum ${r.locations_required} for ${r.area_m2.toLocaleString()} m²) · ${r.failed_locations} above limit</b>
      <span>Sample</span><b>${r.sample_volume_l} L in ${r.sample_time_s} s (minimum ${r.min_sample_l} L) at 28.3 L/min</b>
      <span>Test duration</span><b>${r.test_duration_h} h with one counter</b>
      <span>Worst location</span><b>ISO ${r.achieved_class.toFixed(2)} equivalent</b></div>
      <table class="tbl"><tr><th>Size</th><th>Limit /m³</th><th>Max /m³</th><th>Mean /m³</th></tr>${sizes}</table>${hist}`;
  }

  private scenariosHtml(f: Facility): string {
    const now = this.app.store.simTime;
    const active = f.cleanroom_system.scenarios;
    if (!active.length) return '<p class="muted small">No scenario active.</p>';
    return `<table class="tbl"><tr><th>Scenario</th><th>Target</th><th>Left</th></tr>${active.map((a) =>
      `<tr><td>${esc(SCENARIOS[a.action]?.label ?? a.action)}</td><td>${esc(a.target)}</td><td class="num">${Math.max(0, (a.until - now) / 60).toFixed(0)} min</td></tr>`).join('')}</table>`;
  }

  private e10Bar(fr: Record<E10State, number>): string {
    return `<div class="e10bar">${(Object.keys(E10_COLORS) as E10State[]).map((s) => fr[s] > 0.001 ?
      `<span title="${E10_LABELS[s]} ${(fr[s] * 100).toFixed(1)}%" style="width:${fr[s] * 100}%;background:${E10_COLORS[s]}"></span>` : '').join('')}</div>`;
  }

  private toolInspectorHtml(): string {
    const id = this.app.selectedTool;
    if (!id) return '<p class="muted">Click any tool in the 3D view (cutaway or walk mode) to inspect it.</p>';
    const d = this.toolDetail;
    if (!d) return `<p class="muted">Loading ${esc(id)}…</p>`;
    const et = d.equipment_type;
    const timing = d.current_timing ? Object.entries(d.current_timing).filter(([, v]) => typeof v === 'number' || typeof v === 'string')
      .map(([k, v]) => `<tr><td>${esc(k.replace(/_/g, ' '))}</td><td class="num">${typeof v === 'number' ? (Math.abs(v) < 0.01 ? v.toExponential(2) : (+v.toFixed(3)).toLocaleString()) : esc(v)}</td></tr>`).join('') : '';
    return `<h3>${esc(d.id)} <span class="chip" style="background:${E10_COLORS[d.state]}">${d.state}</span></h3>
      <p><b>${esc(et.name)}</b><br><span class="muted">${esc(et.description)}</span></p>
      <div class="kv2"><span>E10 state</span><b>${esc(d.state_label)} – ${esc(d.substate)}</b><span>Zone</span><b>${esc(d.zone)} (${esc(d.building)})</b>
      <span>Lots on tool</span><b>${d.lots.join(', ') || '–'}</b><span>Queue at group</span><b>${d.queue.length} lots</b>
      <span>Wafers processed</span><b>${d.wafers_processed.toLocaleString()}</b><span>Failures / PMs</span><b>${d.failures} / ${d.pm_count}</b>
      <span>Since last PM</span><b>${d.hours_since_pm.toFixed(1)} h (next in ${d.pm_due_in_h.toFixed(1)} h)</b>
      ${d.setup_family ? `<span>Setup</span><b>${esc(d.setup_family)}</b>` : ''}
      <span>Availability (est.)</span><b>${pct(et.availability_estimate)}</b></div>
      ${this.e10Bar(d.e10_fractions)}
      ${d.current_step_detail ? `<h4>Running: ${esc(d.current_step_detail.name)}</h4><table class="tbl">${timing}</table>` : ''}
      <h4>Process & equipment parameters</h4><table class="tbl">${Object.entries(et.params).map(([k, p]) => paramRow(k, p)).join('')}
      ${Object.entries(et.power_kw).map(([k, p]) => paramRow(`power ${k}`, p)).join('')}
      ${Object.entries(et.reliability).map(([k, p]) => paramRow(k, p)).join('')}
      ${Object.entries(et.quality).map(([k, p]) => paramRow(k, p)).join('')}${paramRow('tool cost', et.cost_musd)}</table>
      ${et.refs.length ? `<p class="muted">References: ${et.refs.map(esc).join(', ')} (see /api/v1/references)</p>` : ''}`;
  }

  private utilitiesHtml(): string {
    const f = this.app.store.facility;
    if (!f) return '';
    const el = f.electrical;
    const maxKw = Math.max(...Object.values(el.breakdown_kw));
    const bars = Object.entries(el.breakdown_kw).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
      `<div class="hbar"><span class="hl">${esc(k.replace(/_/g, ' '))}</span><span class="hb"><span style="width:${(100 * v) / maxKw}%"></span></span><span class="hv">${(v / 1000).toFixed(2)} MW</span></div>`).join('');
    return `<h3>Utilities & infrastructure ${provBadge('SIMPLIFIED', 'lumped balance models, see docs/05')}</h3>
      <div class="kv2"><span>Site load</span><b>${el.total_mw.toFixed(1)} MW (${el.apparent_mva.toFixed(1)} MVA, transformers ${pct(el.transformer_loading)}${el.n_minus_1_ok ? ', N-1 ok' : ', N-1 LOST'})</b>
      <span>Cooling</span><b>${f.cooling.load_mw.toFixed(1)} MW · chillers ${f.cooling.chillers_running}/${f.cooling.chillers_total} · COP ${f.cooling.cop}</b>
      <span>Cooling tower make-up</span><b>${f.cooling.tower.makeup_m3h.toFixed(0)} m³/h (evap ${f.cooling.tower.evaporation_m3h.toFixed(0)})</b>
      <span>Outdoor air</span><b>${f.outdoor_temp_c.toFixed(1)} °C · OA ${f.hvac.outdoor_air_m3_s.toFixed(0)} m³/s · exhaust ${f.hvac.exhaust_m3_s.toFixed(0)} m³/s</b>
      <span>FFUs</span><b>${f.hvac.ffu_total.toLocaleString()} units (${f.hvac.ffu_failed} off) · ${(f.hvac.ffu_power_kw / 1000).toFixed(2)} MW</b>
      <span>MAU latent</span><b>dehumidification ${(f.cooling.dehumidification_mw).toFixed(2)} MW · humidification ${(f.cooling.humidification_mw).toFixed(2)} MW · dry coils ${f.cooling.dry_coil_mw.toFixed(1)} MW</b>
      <span>UPW</span><b>${f.upw.production_m3h.toFixed(0)} / ${f.upw.capacity_m3h} m³/h · ${f.upw.resistivity_mohm_cm.toFixed(2)} MΩ·cm ${provBadge('REAL', '18.2 MΩ·cm theoretical purity')} · TOC ${f.upw.toc_ppb.toFixed(2)} ppb</b>
      <span>Water</span><b>intake ${f.water.city_water_m3_per_day.toLocaleString()} m³/d · reclaim ${f.water.reclaim_m3h.toFixed(0)} m³/h · waste ${f.water.wastewater_m3h.toFixed(0)} m³/h</b>
      <span>Nitrogen</span><b>${f.gases.n2_nm3h.toLocaleString()} Nm³/h (ASU ${pct(f.gases.asu_load)})</b></div>
      <h4>Electrical load breakdown</h4>${bars}
      <p class="muted small">Cleanroom air systems, pressures and certification: Cleanroom tab.</p>`;
  }

  // -------------------------------------------------------------- operations
  private buildOperations(): void {
    const s = this.app.store;
    const rule = h('select', {
      onchange: async (e: Event) => {
        const v = (e.target as HTMLSelectElement).value;
        await api.post('/mes/dispatch-rule', { rule: v });
        this.app.toast(`Dispatch rule: ${v}`);
      },
    });
    rule.innerHTML = this.app.meta.dispatch_rules.map((r) => `<option ${r === s.dispatchRule ? 'selected' : ''}>${r}</option>`).join('');
    const rate = h('input', { type: 'number', value: String(s.startsPerDay || 3000), min: '0', step: '100', class: 'num-in' });
    const mes = h('div', { class: 'section' },
      h('h3', {}, 'MES control'),
      h('div', { class: 'btnrow' }, h('label', {}, 'Dispatch rule '), rule),
      h('div', { class: 'btnrow' }, h('label', {}, 'Wafer starts/day '), rate,
        h('button', {
          onclick: async () => {
            await api.post('/mes/start-rate', { wafers_per_day: Number(rate.value) });
            this.app.toast(`Start rate ${rate.value} wafers/day`);
          },
        }, 'Apply')));
    const toolOps = h('div', { class: 'section' });
    const groups = h('div', { class: 'section' });
    const tanks = h('div', { class: 'section' });
    const alarms = h('div', { class: 'section' });
    this.left.append(h('h2', {}, 'Factory operations'), mes, toolOps, groups, tanks, alarms);
    this.updater = () => {
      const k = s.kpi;
      const id = this.app.selectedTool;
      const d = this.toolDetail;
      toolOps.innerHTML = `<h3>Equipment maintenance</h3>` + (id ? `<p>${esc(id)} ${d ? `<span class="chip" style="background:${E10_COLORS[d.state]}">${d.state}</span> ${esc(d.substate)}` : ''}</p>` :
        '<p class="muted">Select a tool (click in 3D or a group below) to schedule PM or take it down.</p>');
      if (id) {
        const row = h('div', { class: 'btnrow' });
        for (const [action, label] of [['start_pm', 'Start PM'], ['force_down', 'Take down'], ['restore', 'Restore']] as const) {
          row.append(h('button', {
            onclick: async () => {
              this.toolDetail = await api.post<ToolDetail>(`/equipment/${encodeURIComponent(id)}/command`, { action });
              this.app.toast(`${label}: ${id}`);
              this.refresh();
            },
          }, label));
        }
        toolOps.append(row);
      }
      if (!k) return;
      const rows = [...k.groups].sort((a, b) => b.bottleneck_score - a.bottleneck_score);
      const top = rows[0]?.group;
      groups.innerHTML = `<h3>Tool groups · bottleneck ranking</h3><p class="muted">Bottleneck score = utilisation + 0.05 × average queue wait (h).
        Planned utilisation comes from the static capacity model.</p>
        <table class="tbl click"><tr><th>Group</th><th>Tools</th><th>Down</th><th>Util</th><th>Plan</th><th>Queue</th><th>Wait h</th></tr>` +
        rows.map((r: GroupRow) => `<tr data-group="${esc(r.group)}" class="${r.group === top ? 'hot-row' : ''}"><td>${esc(r.group)}</td><td class="num">${r.tools}</td>` +
          `<td class="num">${r.down || ''}</td><td class="num">${pct(r.utilization, 0)}</td><td class="num">${r.planned_utilization === null ? '–' : pct(r.planned_utilization, 0)}</td>` +
          `<td class="num">${r.queue_lots || ''}</td><td class="num">${r.avg_wait_h ? r.avg_wait_h.toFixed(1) : ''}</td></tr>`).join('') + '</table>';
      groups.querySelectorAll('tr[data-group]').forEach((tr) => tr.addEventListener('click', () => {
        const g = (tr as HTMLElement).dataset.group!;
        const tool = this.app.layout.tools.find((t) => t.type === g);
        if (tool) this.app.selectTool(tool.id, true);
      }));
      const f = s.facility;
      tanks.innerHTML = f ? `<h3>Bulk chemicals (BCD) · logistics</h3>` + f.chemicals.map((c) =>
        `<div class="hbar"><span class="hl">${esc(c.name)}</span><span class="hb tank"><span style="width:${c.level_pct}%;background:${c.level_pct < 30 ? '#e67e22' : '#26a69a'}"></span></span>` +
        `<span class="hv">${c.level_pct.toFixed(0)}%${c.delivery_pending ? ' 🚚' : ''}</span></div>`).join('') +
        `<p class="muted">Use ${fmt(f.chemical_use_l_per_day, 0)} L/day · deliveries ${f.chemicals.reduce((a, c) => a + c.deliveries, 0)} · prices ${provBadge('FICTIONAL')}</p>` : '';
      const active = [...s.alarms.values()].sort((a, b) => b.t - a.t);
      alarms.innerHTML = `<h3>Active alarms (${active.length})</h3>` + (active.slice(0, 30).map((a) => `<div class="alarm sev-${a.severity}"><b>${esc(a.source)}</b> ${esc(a.message)}<i>${simDays(a.t)}</i></div>`).join('') || '<p class="muted">None</p>');
    };
  }

  // ------------------------------------------------------------- digital twin
  private buildDigitalTwin(): void {
    const grid = h('div', { class: 'section' });
    const events = h('div', { class: 'section' });
    this.left.append(h('h2', {}, 'Digital twin · control centre'), grid, events);
    this.dash.innerHTML = '';
    const defs: [string, string, string, string, number, number?, number?][] = [
      ['wip_lots', 'WIP (lots)', '', '#4fc3f7', 0],
      ['fab_outs_per_day', 'Fab outs (wafers/day)', '', '#81c784', 0],
      ['cycle_time_days', 'Cycle time (days)', 'd', '#ffb74d', 2],
      ['utilization', 'Equipment utilisation', '', '#ba68c8', 3, 0, 1],
      ['die_yield', 'Die yield', '', '#4db6ac', 3],
      ['power_mw', 'Electrical load (MW)', 'MW', '#fff176', 1],
      ['upw_m3h', 'UPW production (m³/h)', 'm³/h', '#64b5f6', 0],
      ['city_water_m3_per_day', 'Water intake (m³/day)', '', '#90caf9', 0],
      ['cost_per_wafer_usd', 'Cost per wafer (USD, fictional)', '$', '#e57373', 0],
      ['tools_down', 'Tools down', '', '#ef5350', 0],
      ['oht_utilization', 'OHT fleet utilisation', '', '#a1887f', 2, 0, 1],
      ['litho_temp_c', 'Litho zone temperature (°C)', '°C', '#ffd54f', 3],
    ];
    this.charts = defs.map(([metric, title, unit, color, digits, min, max]) => ({ metric, chart: new LineChart({ title, unit, color, digits, min, max }) }));
    for (const c of this.charts) this.dash.append(c.chart.el);
    this.lastHistoryFetch = 0;
    this.updater = () => {
      const k = this.app.store.kpi;
      const f = this.app.store.facility;
      if (!k) return;
      const crOk = f ? f.cleanroom.every((z) => z.status === 'OK') && (f.cleanroom_system?.spaces ?? []).every((sp) => sp.status === 'OK') : true;
      const c = (label: string, value: string, sub: string, cls = '') => `<div class="kcard ${cls}"><div class="kl">${label}</div><div class="kv">${value}</div><div class="ks">${sub}</div></div>`;
      grid.innerHTML = `<div class="kgrid three">` +
        c('Wafers in production', fmt(k.wip_wafers, 0), `${k.wip_lots} lots · ${k.queue_lots} queued`) +
        c('Throughput', fmt(k.fab_outs_per_day, 0), `wafers/day · ${fmt(k.moves_per_day, 0)} moves`) +
        c('Equipment utilisation', pct(k.utilization), `avail ${pct(k.availability)} · OEE ${pct(k.oee)}`) +
        c('Production yield', pct(k.die_yield), `line ${pct(k.line_yield, 2)} · FT ${pct(k.final_test_yield)}`) +
        c('Defect density', k.d0_per_cm2 === null ? '–' : `${k.d0_per_cm2.toFixed(3)}`, `/cm² · reworks ${fmt(k.reworks_per_day, 0)}/d`) +
        c('Cleanroom', crOk ? 'In spec' : 'ALARM', f ? `${f.cleanroom.length} zones · ${f.hvac.ffu_total.toLocaleString()} FFUs · ${f.cleanroom_system?.personnel.buildings.FAB1?.headcount ?? 0} staff in Fab 1` : '', crOk ? '' : 'bad') +
        c('Water', fmt(k.city_water_m3_per_day, 0), `m³/day · UPW ${fmt(k.upw_m3h, 0)} m³/h`) +
        c('Electricity', `${fmt(k.power_mw)} MW`, `${fmt((k.power_mw ?? 0) * 24, 0)} MWh/day`) +
        c('Chemicals', fmt(k.chemical_l_per_day, 0), 'L/day bulk chemicals') +
        c('Downtime', `${fmt(k.udt_hours_per_day, 0)} h`, `tool-hours unscheduled/day · ${k.tools_down} down now`) +
        c('Cost per wafer', k.cost_per_wafer_usd === null ? '–' : `$${fmt(k.cost_per_wafer_usd, 0)}`, `${provBadge('FICTIONAL')} $${fmt(k.cost_per_day_usd / 1e6, 2)}M/day`) +
        c('Efficiency', pct(k.schedule_attainment), `outs vs starts · X-factor ${k.x_factor?.toFixed(2) ?? '–'}`) +
        `</div><p class="muted">Little's law check: WIP ${k.littles_law.wip_fab_lots} lots vs TH×CT ${k.littles_law.predicted_wip_lots ?? '–'} lots.</p>`;
      events.innerHTML = `<h3>Event log</h3>` + this.app.store.events.slice(0, 25).map((a) =>
        `<div class="alarm sev-${a.severity}"><b>${esc(a.category)}</b> ${esc(a.message)}<i>${simDays(a.t)}</i></div>`).join('');
    };
  }
}
