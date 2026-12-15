// Mode panels: Exploration, Manufacturing, Engineering, Factory Operations, Digital Twin.
import { api } from '../api';
import type { TelemetryStore } from '../telemetry';
import type { E10State, EquipmentType, GroupRow, Layout, LotDetail, Meta, ProcessDescription, ToolDetail } from '../types';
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
  selectedTool: string | null;
  followedLot: string | null;
  selectTool(id: string | null, fly?: boolean): void;
  followLot(id: string | null): void;
  flyToBuilding(id: string): void;
  enterCleanroom(): void;
  overview(): void;
  toast(msg: string): void;
}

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
      h('button', { onclick: () => this.app.enterCleanroom() }, 'Walk the cleanroom'));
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
    const inspector = h('div', { class: 'section' });
    const picker = h('select', {
      onchange: (e: Event) => {
        const v = (e.target as HTMLSelectElement).value;
        if (v) this.app.selectTool(v, true);
      },
    });
    picker.innerHTML = '<option value="">Jump to a tool…</option>' + [...new Set(this.app.layout.tools.map((t) => t.type))].sort()
      .map((g) => `<optgroup label="${esc(g)}">${this.app.layout.tools.filter((t) => t.type === g).map((t) => `<option>${esc(t.id)}</option>`).join('')}</optgroup>`).join('');
    const utilities = h('div', { class: 'section' });
    this.left.append(h('h2', {}, 'Engineering'), h('div', { class: 'btnrow' }, picker), inspector, utilities);
    this.updater = () => {
      inspector.innerHTML = this.toolInspectorHtml();
      utilities.innerHTML = this.utilitiesHtml();
    };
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
    const zones = f.cleanroom.map((z) => `<tr class="${z.status !== 'OK' ? 'bad' : ''}"><td>${esc(z.name.split(' (')[0])}</td><td class="num">${z.iso_actual.toFixed(1)} / ${z.iso_spec}</td>` +
      `<td class="num">${z.dp_pa.toFixed(1)}</td><td class="num">${z.temperature_c.toFixed(2)}</td><td class="num">${z.rh_pct.toFixed(1)}</td></tr>`).join('');
    return `<h3>Utilities & infrastructure ${provBadge('SIMPLIFIED', 'lumped balance models, see docs/05')}</h3>
      <div class="kv2"><span>Site load</span><b>${el.total_mw.toFixed(1)} MW (${el.apparent_mva.toFixed(1)} MVA, transformers ${pct(el.transformer_loading)}${el.n_minus_1_ok ? ', N-1 ok' : ', N-1 LOST'})</b>
      <span>Cooling</span><b>${f.cooling.load_mw.toFixed(1)} MW · chillers ${f.cooling.chillers_running}/${f.cooling.chillers_total} · COP ${f.cooling.cop}</b>
      <span>Cooling tower make-up</span><b>${f.cooling.tower.makeup_m3h.toFixed(0)} m³/h (evap ${f.cooling.tower.evaporation_m3h.toFixed(0)})</b>
      <span>Outdoor air</span><b>${f.outdoor_temp_c.toFixed(1)} °C · OA ${f.hvac.outdoor_air_m3_s.toFixed(0)} m³/s · exhaust ${f.hvac.exhaust_m3_s.toFixed(0)} m³/s</b>
      <span>FFUs</span><b>${f.hvac.ffu_total.toLocaleString()} units · ${(f.hvac.ffu_power_kw / 1000).toFixed(2)} MW</b>
      <span>UPW</span><b>${f.upw.production_m3h.toFixed(0)} / ${f.upw.capacity_m3h} m³/h · ${f.upw.resistivity_mohm_cm.toFixed(2)} MΩ·cm ${provBadge('REAL', '18.2 MΩ·cm theoretical purity')} · TOC ${f.upw.toc_ppb.toFixed(2)} ppb</b>
      <span>Water</span><b>intake ${f.water.city_water_m3_per_day.toLocaleString()} m³/d · reclaim ${f.water.reclaim_m3h.toFixed(0)} m³/h · waste ${f.water.wastewater_m3h.toFixed(0)} m³/h</b>
      <span>Nitrogen</span><b>${f.gases.n2_nm3h.toLocaleString()} Nm³/h (ASU ${pct(f.gases.asu_load)})</b></div>
      <h4>Electrical load breakdown</h4>${bars}
      <h4>Cleanroom zones</h4><table class="tbl"><tr><th>Zone</th><th>ISO act/spec</th><th>ΔP Pa</th><th>T °C</th><th>RH %</th></tr>${zones}</table>`;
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
      const crOk = f ? f.cleanroom.every((z) => z.status === 'OK') : true;
      const c = (label: string, value: string, sub: string, cls = '') => `<div class="kcard ${cls}"><div class="kl">${label}</div><div class="kv">${value}</div><div class="ks">${sub}</div></div>`;
      grid.innerHTML = `<div class="kgrid three">` +
        c('Wafers in production', fmt(k.wip_wafers, 0), `${k.wip_lots} lots · ${k.queue_lots} queued`) +
        c('Throughput', fmt(k.fab_outs_per_day, 0), `wafers/day · ${fmt(k.moves_per_day, 0)} moves`) +
        c('Equipment utilisation', pct(k.utilization), `avail ${pct(k.availability)} · OEE ${pct(k.oee)}`) +
        c('Production yield', pct(k.die_yield), `line ${pct(k.line_yield, 2)} · FT ${pct(k.final_test_yield)}`) +
        c('Defect density', k.d0_per_cm2 === null ? '–' : `${k.d0_per_cm2.toFixed(3)}`, `/cm² · reworks ${fmt(k.reworks_per_day, 0)}/d`) +
        c('Cleanroom', crOk ? 'In spec' : 'ALARM', f ? `${f.cleanroom.length} zones · ${f.hvac.ffu_total.toLocaleString()} FFUs` : '', crOk ? '' : 'bad') +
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
