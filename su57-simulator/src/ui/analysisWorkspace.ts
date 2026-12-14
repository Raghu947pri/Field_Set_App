/**
 * DATA ANALYSIS WORKSPACE — engineering plots, flight summary and CSV export over the
 * flight-data recorder (MODULE 10).
 *
 * The time range chosen by drag-zooming any time plot is shared by every time plot and also
 * scopes the summary statistics, the scatter plots and the highlighted part of the ground track,
 * so all numbers on the page describe the same slice of the flight.
 *
 * Usage:
 *   const ws = new AnalysisWorkspace(container, recorder);
 *   ws.setVisible(true);         // when its tab is shown
 *   setInterval(() => ws.refresh(), 500);   // cheap no-op when nothing changed
 */
import '../styles/analysis.css';
import type { ChannelDef, RecorderView } from '../telemetry/types';
import { LinePlot, ScatterPlot, XYPathPlot, XLinkGroup, formatValue, type TableData } from '../telemetry/plot';
import { csvFileName, exportKeys, toCsv } from '../telemetry/csv';
import { copyText, formatBytes, primeDownloads, saveTextFile } from '../telemetry/export';
import {
  cumulativeDistance,
  finiteMax,
  finiteMaxAbs,
  finiteMean,
  finiteMin,
  firstFinite,
  indexRange,
  lastFinite,
  meanWhere,
  timeWhere,
  trapz,
} from '../telemetry/stats';

type AnyPlot = LinePlot | ScatterPlot | XYPathPlot;

interface Card {
  section: HTMLElement;
  sub: HTMLElement;
  tableBtn: HTMLButtonElement;
  tableHost: HTMLElement;
  plots: AnyPlot[];
  showTable: boolean;
}

/** Default channel subset offered for "export selected channels". */
const DEFAULT_SUBSET = [
  't', 'pos_n', 'pos_e', 'alt', 'tas', 'cas', 'mach', 'vs', 'heading', 'pitch', 'roll',
  'alpha', 'beta', 'nz', 'cl', 'cd', 'lift', 'drag', 'thrust_total', 'fuel', 'mass',
];

const LAYOUT = `
<div class="aw-bar">
  <div class="aw-range">
    <span class="aw-label">Time range</span>
    <span class="aw-range-val" data-ref="range">—</span>
    <span class="aw-range-note" data-ref="rangeNote"></span>
    <button type="button" class="aw-btn" data-ref="reset" disabled>Reset zoom</button>
    <span class="aw-hint">Drag across a time plot to zoom; double-click to reset</span>
  </div>
  <div class="aw-export">
    <label class="aw-field"><span>Export rate</span>
      <select data-ref="stride">
        <option value="1">Every sample</option>
        <option value="2">Every 2nd</option>
        <option value="5">Every 5th</option>
        <option value="10">Every 10th</option>
      </select>
    </label>
    <button type="button" class="aw-btn aw-btn--primary" data-ref="dl">Download CSV</button>
    <button type="button" class="aw-btn" data-ref="copy">Copy CSV</button>
    <details class="aw-subset" data-ref="subset">
      <summary class="aw-btn" data-ref="subsetLabel">Channels…</summary>
      <div class="aw-subset-pop">
        <div class="aw-subset-head">
          <strong>Export selected channels</strong>
          <span class="aw-subset-actions">
            <button type="button" class="aw-btn aw-btn--small" data-ref="selAll">All</button>
            <button type="button" class="aw-btn aw-btn--small" data-ref="selNone">None</button>
            <button type="button" class="aw-btn aw-btn--small" data-ref="selDefault">Default</button>
          </span>
        </div>
        <div class="aw-subset-groups" data-ref="groups"></div>
        <div class="aw-subset-foot">
          <span class="aw-sub">Time is always included as the first column.</span>
          <button type="button" class="aw-btn aw-btn--primary" data-ref="dlSel">Download selection</button>
          <button type="button" class="aw-btn" data-ref="copySel">Copy selection</button>
        </div>
      </div>
    </details>
  </div>
  <p class="aw-status" role="status" aria-live="polite" data-ref="status"></p>
</div>
<dl class="aw-meta" data-ref="meta"></dl>
<div class="aw-empty" data-ref="empty" hidden>
  <h3>No flight data recorded yet</h3>
  <p>Start a scenario with recording on in the Flight workspace. Plots, statistics and exports appear here as samples arrive.</p>
</div>
<div class="aw-grid" data-ref="grid"></div>
`;

export class AnalysisWorkspace {
  private readonly root: HTMLDivElement;
  private readonly rec: RecorderView;
  private visible = true;
  private dirty = true;
  private lastRev = -1;
  private lastLen = 0;
  private lastMeta: unknown = null;
  private readonly group = new XLinkGroup();
  /** The altitude profile has distance on x; it follows the time range through distance. */
  private readonly profileGroup = new XLinkGroup();
  private dist: Float64Array = new Float64Array(0);
  private readonly unsubGroup: () => void;
  private readonly refs: Record<string, HTMLElement> = {};
  private readonly cards: Card[] = [];
  private readonly selected = new Set<string>();
  private customX = 't';
  private customY = 'alt';

  // plots
  private groundTrack!: XYPathPlot;
  private profile!: LinePlot;
  private speed!: LinePlot;
  private altitude!: LinePlot;
  private aoa!: LinePlot;
  private lift!: ScatterPlot;
  private drag!: ScatterPlot;
  private engines!: LinePlot;
  private custom!: AnyPlot;
  private customHost: HTMLElement | null = null;
  private customCard!: Card;
  private summaryCard!: Card;
  private liftCard!: Card;
  private dragCard!: Card;
  private trackCard!: Card;
  private engineCard!: Card;
  private customXSel!: HTMLSelectElement;
  private customYSel!: HTMLSelectElement;

  constructor(container: HTMLElement, recorder: RecorderView) {
    this.rec = recorder;
    this.root = document.createElement('div');
    this.root.className = 'aw-root';
    this.root.innerHTML = LAYOUT; // static markup only; all data is set with textContent
    for (const el of Array.from(this.root.querySelectorAll<HTMLElement>('[data-ref]'))) this.refs[el.dataset.ref!] = el;
    container.appendChild(this.root);
    for (const k of DEFAULT_SUBSET) if (recorder.channels.some((c) => c.key === k)) this.selected.add(k);
    this.buildCards();
    this.buildSubsetPicker();
    this.bindBar();
    this.unsubGroup = this.group.subscribe((e) => {
      if (e === 'range') this.applyRange();
    });
    primeDownloads();
    this.refresh(true);
  }

  /** Re-read the recorder and redraw if it changed (or `force`). Cheap when nothing changed. */
  refresh(force = false): void {
    if (!this.visible) {
      this.dirty = true;
      return;
    }
    const rev = this.rec.revision;
    if (!force && !this.dirty && rev === this.lastRev) return;
    this.lastRev = rev;
    this.dirty = false;
    const n = this.rec.length;
    if (n < this.lastLen || this.rec.meta !== this.lastMeta) this.group.setRange(null); // a new recording
    this.lastLen = n;
    this.lastMeta = this.rec.meta;
    this.renderMeta();
    const has = n >= 2;
    this.refs.empty.hidden = has;
    this.refs.grid.hidden = !has;
    for (const id of ['dl', 'copy', 'dlSel', 'copySel']) (this.refs[id] as HTMLButtonElement).disabled = !has;
    if (!has) {
      this.refs.range.textContent = '—';
      this.refs.rangeNote.textContent = '';
      return;
    }
    this.updatePlots();
    this.applyRange();
  }

  /** Tell the workspace whether its panel is on screen (no work is done while hidden). */
  setVisible(v: boolean): void {
    const was = this.visible;
    this.visible = v;
    if (v && !was) requestAnimationFrame(() => this.refresh(true));
  }

  dispose(): void {
    this.unsubGroup();
    document.removeEventListener('pointerdown', this.onDocPointer, true);
    for (const c of this.cards) for (const p of c.plots) p.dispose();
    this.root.remove();
  }

  // ───────────────────────────── construction ─────────────────────────────

  private card(id: string, title: string, opts: { wide?: boolean; table?: boolean } = {}): Card {
    const section = document.createElement('section');
    section.className = 'aw-card' + (opts.wide ? ' aw-card--wide' : '');
    section.setAttribute('aria-labelledby', `aw-h-${id}`);
    const head = document.createElement('header');
    head.className = 'aw-card-head';
    const h = document.createElement('h3');
    h.id = `aw-h-${id}`;
    h.textContent = title;
    const sub = document.createElement('span');
    sub.className = 'aw-sub';
    const tableBtn = document.createElement('button');
    tableBtn.type = 'button';
    tableBtn.className = 'aw-btn aw-btn--small aw-tbl-btn';
    tableBtn.textContent = 'Table';
    tableBtn.setAttribute('aria-pressed', 'false');
    tableBtn.hidden = opts.table === false;
    head.append(h, sub, tableBtn);
    const tableHost = document.createElement('div');
    tableHost.className = 'aw-table-wrap';
    tableHost.hidden = true;
    section.append(head);
    const c: Card = { section, sub, tableBtn, tableHost, plots: [], showTable: false };
    tableBtn.addEventListener('click', () => {
      c.showTable = !c.showTable;
      tableBtn.setAttribute('aria-pressed', String(c.showTable));
      tableHost.hidden = !c.showTable;
      if (c.showTable) this.renderTables(c);
    });
    this.refs.grid.appendChild(section);
    this.cards.push(c);
    return c;
  }

  private plotHost(c: Card, cls: string): HTMLDivElement {
    const d = document.createElement('div');
    d.className = `aw-plot ${cls}`;
    c.section.insertBefore(d, c.tableHost.parentElement === c.section ? c.tableHost : null);
    return d;
  }

  private finishCard(c: Card): void {
    c.section.appendChild(c.tableHost);
  }

  private buildCards(): void {
    // Summary
    this.summaryCard = this.card('summary', 'Flight summary', { table: false });
    const sum = document.createElement('div');
    sum.className = 'aw-stats-groups';
    sum.dataset.ref = 'stats';
    this.refs.stats = sum;
    this.summaryCard.section.appendChild(sum);

    // Trajectory
    this.trackCard = this.card('traj', 'Flight trajectory');
    this.groundTrack = new XYPathPlot(this.plotHost(this.trackCard, 'aw-plot--track'), {
      xTitle: 'East [km]',
      yTitle: 'North [km]',
      cTitle: 'Altitude [m]',
      ariaLabel: 'Ground track, north versus east, coloured by altitude',
    });
    this.profile = new LinePlot(this.plotHost(this.trackCard, 'aw-plot--profile'), {
      xTitle: 'Along-track distance [km]',
      xLabel: 'distance',
      xUnit: 'km',
      group: this.profileGroup,
      ariaLabel: 'Altitude versus along-track distance',
    });
    this.trackCard.plots.push(this.groundTrack, this.profile);
    this.finishCard(this.trackCard);

    // Speed
    const speedCard = this.card('speed', 'Speed vs time');
    this.speed = new LinePlot(this.plotHost(speedCard, 'aw-plot--tracks2'), {
      xTitle: 'Time [s]',
      xLabel: 't',
      xUnit: 's',
      group: this.group,
      ariaLabel: 'Airspeeds and Mach number versus time',
    });
    speedCard.plots.push(this.speed);
    this.finishCard(speedCard);

    // Altitude
    const altCard = this.card('alt', 'Altitude vs time');
    this.altitude = new LinePlot(this.plotHost(altCard, 'aw-plot--tracks2'), {
      xTitle: 'Time [s]',
      xLabel: 't',
      xUnit: 's',
      group: this.group,
      ariaLabel: 'Altitude and vertical speed versus time',
    });
    altCard.plots.push(this.altitude);
    this.finishCard(altCard);

    // Angle of attack
    const aoaCard = this.card('aoa', 'Angle of attack vs time');
    this.aoa = new LinePlot(this.plotHost(aoaCard, 'aw-plot--tracks2'), {
      xTitle: 'Time [s]',
      xLabel: 't',
      xUnit: 's',
      group: this.group,
      ariaLabel: 'Angle of attack and sideslip versus time',
    });
    aoaCard.plots.push(this.aoa);
    this.finishCard(aoaCard);

    // Lift / drag vs speed
    this.liftCard = this.card('lift', 'Lift vs speed');
    this.lift = new ScatterPlot(this.plotHost(this.liftCard, 'aw-plot--scatter'), {
      xTitle: 'True airspeed [m/s]',
      yTitle: 'Lift [kN]',
      cTitle: 'Time [s]',
      ariaLabel: 'Lift versus true airspeed, coloured by time',
    });
    this.liftCard.plots.push(this.lift);
    this.finishCard(this.liftCard);

    this.dragCard = this.card('drag', 'Drag vs speed');
    this.drag = new ScatterPlot(this.plotHost(this.dragCard, 'aw-plot--scatter'), {
      xTitle: 'True airspeed [m/s]',
      yTitle: 'Drag [kN]',
      cTitle: 'Time [s]',
      ariaLabel: 'Drag versus true airspeed, coloured by time',
    });
    this.dragCard.plots.push(this.drag);
    this.finishCard(this.dragCard);

    // Engines (small multiples sharing time)
    const engCard = this.card('engines', 'Engine performance', { wide: true });
    this.engineCard = engCard;
    this.engines = new LinePlot(this.plotHost(engCard, 'aw-plot--tracks4'), {
      xTitle: 'Time [s]',
      xLabel: 't',
      xUnit: 's',
      group: this.group,
      sharedLegend: true,
      ariaLabel: 'Engine thrust, spool speed, exhaust gas temperature and fuel flow versus time, left and right engines',
    });
    engCard.plots.push(this.engines);
    this.finishCard(engCard);

    // Custom
    this.customCard = this.card('custom', 'Custom plot');
    const pick = document.createElement('div');
    pick.className = 'aw-pick';
    this.customXSel = this.channelSelect('X axis', this.customX);
    this.customYSel = this.channelSelect('Y axis', this.customY);
    pick.append(this.customXSel.parentElement!, this.customYSel.parentElement!);
    this.customCard.section.appendChild(pick);
    const onPick = () => {
      this.customX = this.customXSel.value;
      this.customY = this.customYSel.value;
      this.buildCustomPlot();
      this.updateCustom();
      this.applyRange();
    };
    this.customXSel.addEventListener('change', onPick);
    this.customYSel.addEventListener('change', onPick);
    this.buildCustomPlot();
    this.finishCard(this.customCard);

    // Order so two-column rows pair up without holes; the wide engine strip closes the page.
    const order = [this.summaryCard, this.trackCard, speedCard, altCard, this.liftCard, this.dragCard, aoaCard, this.customCard, engCard];
    for (const c of order) this.refs.grid.appendChild(c.section);
  }

  private channelSelect(label: string, value: string): HTMLSelectElement {
    const wrap = document.createElement('label');
    wrap.className = 'aw-field';
    const span = document.createElement('span');
    span.textContent = label;
    const sel = document.createElement('select');
    const groups = new Map<string, ChannelDef[]>();
    for (const c of this.rec.channels) {
      if (!groups.has(c.group)) groups.set(c.group, []);
      groups.get(c.group)!.push(c);
    }
    for (const [g, list] of groups) {
      const og = document.createElement('optgroup');
      og.label = g;
      for (const c of list) {
        const o = document.createElement('option');
        o.value = c.key;
        o.textContent = c.unit ? `${c.label} [${c.unit}]` : c.label;
        og.appendChild(o);
      }
      sel.appendChild(og);
    }
    sel.value = value;
    wrap.append(span, sel);
    return sel;
  }

  private buildCustomPlot(): void {
    const c = this.customCard;
    for (const p of c.plots) p.dispose();
    this.customHost?.remove();
    c.plots = [];
    const xd = this.def(this.customX);
    const yd = this.def(this.customY);
    const host = this.plotHost(c, 'aw-plot--custom');
    this.customHost = host;
    if (this.customX === 't') {
      this.custom = new LinePlot(host, {
        xTitle: 'Time [s]',
        xLabel: 't',
        xUnit: 's',
        group: this.group,
        ariaLabel: `${yd.label} versus time`,
      });
    } else {
      this.custom = new ScatterPlot(host, {
        xTitle: axisTitle(xd),
        yTitle: axisTitle(yd),
        cTitle: 'Time [s]',
        ariaLabel: `${yd.label} versus ${xd.label}, coloured by time`,
      });
    }
    c.plots.push(this.custom);
    // keep the table host last
    c.section.appendChild(c.tableHost);
  }

  private buildSubsetPicker(): void {
    const host = this.refs.groups;
    host.replaceChildren();
    const groups = new Map<string, ChannelDef[]>();
    for (const c of this.rec.channels) {
      if (c.key === 't') continue;
      if (!groups.has(c.group)) groups.set(c.group, []);
      groups.get(c.group)!.push(c);
    }
    for (const [g, list] of groups) {
      const fs = document.createElement('fieldset');
      const lg = document.createElement('legend');
      lg.textContent = g;
      fs.appendChild(lg);
      for (const c of list) {
        const lab = document.createElement('label');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = c.key;
        cb.checked = this.selected.has(c.key);
        cb.addEventListener('change', () => {
          if (cb.checked) this.selected.add(c.key);
          else this.selected.delete(c.key);
          this.updateSubsetLabel();
        });
        const txt = document.createElement('span');
        txt.textContent = c.unit ? `${c.label} [${c.unit}]` : c.label;
        lab.title = c.description;
        lab.append(cb, txt);
        fs.appendChild(lab);
      }
      host.appendChild(fs);
    }
    this.updateSubsetLabel();
  }

  private updateSubsetLabel(): void {
    const n = [...this.selected].filter((k) => k !== 't').length;
    this.refs.subsetLabel.textContent = `Channels… (${n})`;
  }

  private setSelection(keys: Iterable<string>): void {
    this.selected.clear();
    for (const k of keys) this.selected.add(k);
    for (const cb of Array.from(this.refs.groups.querySelectorAll<HTMLInputElement>('input[type=checkbox]'))) cb.checked = this.selected.has(cb.value);
    this.updateSubsetLabel();
  }

  private bindBar(): void {
    this.refs.reset.addEventListener('click', () => this.group.setRange(null));
    this.refs.dl.addEventListener('click', () => void this.exportCsv('download', undefined));
    this.refs.copy.addEventListener('click', () => void this.exportCsv('copy', undefined));
    this.refs.dlSel.addEventListener('click', () => void this.exportCsv('download', [...this.selected]));
    this.refs.copySel.addEventListener('click', () => void this.exportCsv('copy', [...this.selected]));
    this.refs.selAll.addEventListener('click', () => this.setSelection(this.rec.channels.map((c) => c.key)));
    this.refs.selNone.addEventListener('click', () => this.setSelection([]));
    this.refs.selDefault.addEventListener('click', () =>
      this.setSelection(DEFAULT_SUBSET.filter((k) => this.rec.channels.some((c) => c.key === k))),
    );
    // close the channel popover on Escape / outside click
    const det = this.refs.subset as HTMLDetailsElement;
    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && det.open) {
        det.open = false;
        (this.refs.subsetLabel as HTMLElement).focus();
      }
    });
    document.addEventListener('pointerdown', this.onDocPointer, true);
  }

  private readonly onDocPointer = (e: PointerEvent): void => {
    const det = this.refs.subset as HTMLDetailsElement | undefined;
    if (det?.open && !det.contains(e.target as Node)) det.open = false;
  };

  private async exportCsv(mode: 'download' | 'copy', channels: string[] | undefined): Promise<void> {
    const status = this.refs.status;
    if (this.rec.length === 0) {
      status.textContent = 'Nothing to export yet.';
      return;
    }
    if (channels && !channels.some((k) => k !== 't')) {
      status.textContent = 'Select at least one channel to export.';
      return;
    }
    const stride = Math.max(1, Number((this.refs.stride as HTMLSelectElement).value) || 1);
    const keys = exportKeys(this.rec, channels);
    const text = toCsv(this.rec, { channels: keys, decimate: stride });
    const rows = Math.floor((this.rec.length - 1) / stride) + 1;
    const size = formatBytes(new Blob([text]).size);
    const shape = `${rows.toLocaleString('en-US')} rows × ${keys.length} columns, ${size}`;
    if (mode === 'copy') {
      const ok = await copyText(text);
      status.textContent = ok ? `Copied ${shape} to the clipboard.` : 'Clipboard access was blocked here. Try Download CSV.';
      return;
    }
    const name = csvFileName(this.rec, channels ? 'selection' : '');
    status.textContent = 'Preparing file…';
    const res = await saveTextFile(name, text);
    status.textContent =
      res === 'saved'
        ? `Saved ${name} (${shape}).`
        : res === 'downloaded'
          ? `Download started: ${name} (${shape}). If no file appears, use Copy CSV.`
          : 'The file could not be saved here. Use Copy CSV instead.';
  }

  // ───────────────────────────── data → plots ─────────────────────────────

  private def(key: string): ChannelDef {
    const d = this.rec.channels.find((c) => c.key === key);
    if (!d) throw new Error(`Unknown channel ${key}`);
    return d;
  }

  private col(key: string): Float64Array {
    return this.rec.series(key);
  }

  private updatePlots(): void {
    const t = this.col('t');
    const tas = this.col('tas');
    const cas = this.col('cas');
    const gs = this.col('gs');
    const mach = this.col('mach');
    const alt = this.col('alt');
    const vs = this.col('vs');
    const alpha = this.col('alpha');
    const beta = this.col('beta');

    // Trajectory
    this.dist = scaleArr(cumulativeDistance(this.col('pos_e'), this.col('pos_n')), 1e-3);
    this.profile.setTracks([{ title: 'Altitude [m]', series: [{ label: 'Altitude', x: this.dist, y: alt, slot: 0 }] }]);

    // Speed: three airspeeds on one axis (same unit), Mach on its own track below
    this.speed.setTracks([
      {
        title: 'Speed [m/s]',
        weight: 1.6,
        series: [
          { label: 'TAS', x: t, y: tas, slot: 0 },
          { label: 'CAS', x: t, y: cas, slot: 1 },
          { label: 'Ground speed', x: t, y: gs, slot: 2 },
        ],
      },
      { title: 'Mach number', series: [{ label: 'Mach', x: t, y: mach, slot: 0, unit: '' }] },
    ]);

    this.altitude.setTracks([
      { title: 'Altitude [m]', weight: 1.6, series: [{ label: 'Altitude', x: t, y: alt, slot: 0 }] },
      {
        title: 'Vertical speed [m/s]',
        includeZero: true,
        series: [{ label: 'Vertical speed', x: t, y: vs, slot: 0 }],
      },
    ]);

    this.aoa.setTracks([
      { title: 'Angle of attack [deg]', weight: 1.6, series: [{ label: 'α', x: t, y: alpha, slot: 0 }] },
      { title: 'Sideslip [deg]', includeZero: true, series: [{ label: 'β', x: t, y: beta, slot: 0 }] },
    ]);

    const L = (label: string) => ({ label, slot: 0 });
    const R = (label: string) => ({ label, slot: 1 });
    this.engines.setTracks([
      {
        title: 'Thrust [kN]',
        includeZero: true,
        series: [
          { ...L('Left engine'), x: t, y: this.col('thrust_l'), scale: 1e-3 },
          { ...R('Right engine'), x: t, y: this.col('thrust_r'), scale: 1e-3 },
        ],
      },
      {
        title: 'Spool speed N2 [%]',
        series: [
          { ...L('Left engine'), x: t, y: this.col('n2_l') },
          { ...R('Right engine'), x: t, y: this.col('n2_r') },
        ],
      },
      {
        title: 'EGT [°C]',
        series: [
          { ...L('Left engine'), x: t, y: this.col('egt_l') },
          { ...R('Right engine'), x: t, y: this.col('egt_r') },
        ],
      },
      {
        title: 'Fuel flow [kg/s]',
        includeZero: true,
        series: [
          { ...L('Left engine'), x: t, y: this.col('ff_l') },
          { ...R('Right engine'), x: t, y: this.col('ff_r') },
        ],
      },
    ]);

    this.updateCustom();
  }

  private updateCustom(): void {
    const t = this.col('t');
    const yd = this.def(this.customY);
    if (this.custom instanceof LinePlot) {
      this.custom.setTracks([{ title: axisTitle(yd), series: [{ label: yd.label, x: t, y: this.col(yd.key), slot: 0 }] }]);
    }
    // Scatter data is set in applyRange (it depends on the time range)
  }

  /** Apply the shared time range to everything that is scoped by it. */
  private applyRange(): void {
    const n = this.rec.length;
    const reset = this.refs.reset as HTMLButtonElement;
    const range = this.group.getRange();
    reset.disabled = !range;
    if (n < 2) return;
    const t = this.col('t');
    const tr = range ?? [t[0], t[n - 1]];
    const ir = indexRange(t, tr[0], tr[1]) ?? [0, n - 1];
    const [i0, i1] = ir;
    this.refs.range.textContent = `${formatValue(t[i0])} – ${formatValue(t[i1])} s`;
    this.refs.rangeNote.textContent = range ? '' : 'full recording';

    // Ground track highlight + time-scoped scatters
    this.groundTrack.setData({
      x: this.col('pos_e'),
      y: this.col('pos_n'),
      c: this.col('alt'),
      t,
      scale: 1e-3,
      highlight: range ? [i0, i1] : null,
    });
    const tas = this.col('tas');
    this.lift.setData({ x: tas, y: this.col('lift'), c: t, t, yScale: 1e-3, i0, i1 });
    this.drag.setData({ x: tas, y: this.col('drag'), c: t, t, yScale: 1e-3, i0, i1 });
    if (this.custom instanceof ScatterPlot) {
      this.custom.setData({ x: this.col(this.customX), y: this.col(this.customY), c: t, t, i0, i1 });
    }
    // Subtitles: say what is drawn
    requestAnimationFrame(() => {
      this.liftCard.sub.textContent = sampleNote(this.lift);
      this.dragCard.sub.textContent = sampleNote(this.drag);
      this.customCard.sub.textContent = this.custom instanceof ScatterPlot ? sampleNote(this.custom) : '';
    });
    this.trackCard.sub.textContent = range ? 'Selected time range in colour; rest of the flight dimmed' : '';
    const d = this.dist;
    if (range && d.length === n && d[i1] > d[i0]) this.profileGroup.setRange([d[i0], d[i1]]);
    else this.profileGroup.setRange(null);
    this.engineCard.sub.textContent = this.enginesCoincide(i0, i1) ? 'Left and right traces coincide over this range' : '';
    this.renderSummary(i0, i1);
    this.updateAria(i0, i1);
    for (const c of this.cards) if (c.showTable) this.renderTables(c);
  }

  /** True when the left/right engine channels are indistinguishable at plot resolution. */
  private enginesCoincide(i0: number, i1: number): boolean {
    for (const [a, b] of [['thrust_l', 'thrust_r'], ['n2_l', 'n2_r'], ['egt_l', 'egt_r'], ['ff_l', 'ff_r']]) {
      const A = this.col(a);
      const B = this.col(b);
      const span = Math.max(finiteMax(A, i0, i1), finiteMax(B, i0, i1)) - Math.min(finiteMin(A, i0, i1), finiteMin(B, i0, i1));
      const tol = Math.max(1e-9, Math.abs(span) * 0.003);
      for (let i = i0; i <= i1; i++) if (Math.abs(A[i] - B[i]) > tol) return false;
    }
    return true;
  }

  // ───────────────────────────── summary, meta, tables ─────────────────────────────

  private renderSummary(i0: number, i1: number): void {
    const s = (k: string) => this.col(k);
    const t = s('t');
    const nz = s('nz');
    const vs = s('vs');
    const agl = s('alt_agl');
    const roll = s('roll');
    const cruise = (i: number) => Math.abs(nz[i] - 1) < 0.15 && Math.abs(vs[i]) < 2.5 && agl[i] > 100 && Math.abs(roll[i]) < 10;
    const ld = meanWhere(s('l_over_d'), cruise, i0, i1);
    const cruiseTime = timeWhere(t, cruise, i0, i1);
    const airborne = timeWhere(t, (i) => agl[i] > 5, i0, i1);
    const ffMean = finiteMean(s('ff_l'), i0, i1) + finiteMean(s('ff_r'), i0, i1);
    const fuelUsed = firstFinite(s('fuel'), i0, i1) - lastFinite(s('fuel'), i0, i1);

    type Row = [string, number, string];
    const groups: [string, Row[]][] = [
      [
        'Flight',
        [
          ['Duration', t[i1] - t[i0], 's'],
          ['Time airborne', airborne, 's'],
          ['Ground distance', trapz(s('gs'), t, i0, i1) / 1000, 'km'],
          ['Air distance', trapz(s('tas'), t, i0, i1) / 1000, 'km'],
          ['Max altitude', finiteMax(s('alt'), i0, i1), 'm'],
          ['Min altitude', finiteMin(s('alt'), i0, i1), 'm'],
          ['Max TAS', finiteMax(s('tas'), i0, i1), 'm/s'],
          ['Max Mach', finiteMax(s('mach'), i0, i1), ''],
        ],
      ],
      [
        'Loads and aerodynamics',
        [
          ['Max load factor', finiteMax(nz, i0, i1), 'g'],
          ['Min load factor', finiteMin(nz, i0, i1), 'g'],
          ['Max angle of attack', finiteMax(s('alpha'), i0, i1), 'deg'],
          ['Max |sideslip|', finiteMaxAbs(s('beta'), i0, i1), 'deg'],
          ['Max dynamic pressure', finiteMax(s('qbar'), i0, i1) / 1000, 'kPa'],
          ['Mean L/D in cruise', ld.mean, ''],
          ['Time in cruise', cruiseTime, 's'],
        ],
      ],
      [
        'Propulsion and fuel',
        [
          ['Fuel used', fuelUsed, 'kg'],
          ['Mean fuel flow (both)', ffMean, 'kg/s'],
          ['Max total thrust', finiteMax(s('thrust_total'), i0, i1) / 1000, 'kN'],
          ['Max EGT left', finiteMax(s('egt_l'), i0, i1), '°C'],
          ['Max EGT right', finiteMax(s('egt_r'), i0, i1), '°C'],
          ['Mass at end', lastFinite(s('mass'), i0, i1), 'kg'],
        ],
      ],
    ];
    const host = this.refs.stats;
    host.replaceChildren();
    for (const [title, rows] of groups) {
      const table = document.createElement('table');
      table.className = 'aw-stats';
      const cap = document.createElement('caption');
      cap.textContent = title;
      table.appendChild(cap);
      const body = document.createElement('tbody');
      for (const [label, value, unit] of rows) {
        const tr = document.createElement('tr');
        const th = document.createElement('th');
        th.scope = 'row';
        th.textContent = label;
        const td = document.createElement('td');
        td.textContent = formatValue(value);
        const tu = document.createElement('td');
        tu.className = 'aw-unit';
        tu.textContent = unit;
        tr.append(th, td, tu);
        body.appendChild(tr);
      }
      table.appendChild(body);
      host.appendChild(table);
    }
    const note = document.createElement('p');
    note.className = 'aw-note';
    note.textContent =
      `Statistics for t = ${formatValue(t[i0])}–${formatValue(t[i1])} s. ` +
      'Cruise = |nz − 1| < 0.15 g, |vertical speed| < 2.5 m/s, bank < 10°, height > 100 m.';
    host.appendChild(note);
    this.summaryCard.sub.textContent = '';
  }

  private renderMeta(): void {
    const m = this.rec.meta;
    const host = this.refs.meta;
    host.replaceChildren();
    const add = (k: string, v: string) => {
      const d = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      d.append(dt, dd);
      host.appendChild(d);
    };
    add('Scenario', m.scenario || '—');
    if (m.startedAtLocal) add('Started', m.startedAtLocal);
    add('Seed', String(m.seed));
    add('Physics step', m.dtPhysics > 0 ? `${(m.dtPhysics * 1000).toFixed(3)} ms (${Math.round(1 / m.dtPhysics)} Hz)` : '—');
    add('Sample rate', `${formatValue(m.sampleRate)} Hz`);
    add('Model', m.modelVersion || '—');
    add('Samples', this.rec.length.toLocaleString('en-US'));
    for (const note of m.notes) add('Note', note);
  }

  private renderTables(c: Card): void {
    const host = c.tableHost;
    host.replaceChildren();
    for (const p of c.plots) host.appendChild(buildTable(p.tableData(80)));
  }

  private updateAria(i0: number, i1: number): void {
    const t = this.col('t');
    const span = `from ${formatValue(t[i0])} to ${formatValue(t[i1])} seconds`;
    const rng = (k: string, unit: string, scale = 1) =>
      `${formatValue(finiteMin(this.col(k), i0, i1) * scale)} to ${formatValue(finiteMax(this.col(k), i0, i1) * scale)} ${unit}`;
    this.speed.setAriaLabel(`Speed versus time ${span}. True airspeed ${rng('tas', 'm/s')}; Mach ${rng('mach', '')}.`);
    this.altitude.setAriaLabel(`Altitude versus time ${span}. Altitude ${rng('alt', 'm')}; vertical speed ${rng('vs', 'm/s')}.`);
    this.aoa.setAriaLabel(`Angle of attack versus time ${span}. Alpha ${rng('alpha', 'degrees')}; sideslip ${rng('beta', 'degrees')}.`);
    this.engines.setAriaLabel(`Engine parameters versus time ${span}. Left thrust ${rng('thrust_l', 'kN', 1e-3)}; right thrust ${rng('thrust_r', 'kN', 1e-3)}.`);
    this.lift.setAriaLabel(`Lift versus true airspeed ${span}. Lift ${rng('lift', 'kN', 1e-3)}.`);
    this.drag.setAriaLabel(`Drag versus true airspeed ${span}. Drag ${rng('drag', 'kN', 1e-3)}.`);
  }
}

// ───────────────────────────── helpers ─────────────────────────────

function axisTitle(d: ChannelDef): string {
  return d.unit ? `${d.label} [${d.unit}]` : d.label;
}

function scaleArr(a: Float64Array, k: number): Float64Array {
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] * k;
  return out;
}

function sampleNote(p: ScatterPlot): string {
  if (!p.lastCount) return '';
  return p.lastStride > 1
    ? `${p.lastCount.toLocaleString('en-US')} points, every ${p.lastStride}${ordinalSuffix(p.lastStride)} sample`
    : `${p.lastCount.toLocaleString('en-US')} points`;
}

function ordinalSuffix(n: number): string {
  const m100 = n % 100;
  if (m100 >= 11 && m100 <= 13) return 'th';
  return ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
}

function buildTable(d: TableData): HTMLTableElement {
  const table = document.createElement('table');
  table.className = 'aw-table';
  const cap = document.createElement('caption');
  cap.textContent = d.caption;
  table.appendChild(cap);
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const h of d.headers) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = h;
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  table.appendChild(thead);
  const tb = document.createElement('tbody');
  for (const r of d.rows) {
    const tr = document.createElement('tr');
    for (const v of r) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.appendChild(td);
    }
    tb.appendChild(tr);
  }
  table.appendChild(tb);
  return table;
}
