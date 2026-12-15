/**
 * MODULE 10 — TELEMETRY: dependency-free canvas plotting for engineering data.
 *
 *  - LinePlot    : time histories as vertically stacked *tracks* sharing one x-axis (strip
 *                  chart). Each track has its own y-axis, so related quantities of different
 *                  scale (e.g. TAS and Mach) sit one above the other instead of on a misleading
 *                  dual y-axis. M4 min/max decimation per pixel column keeps 100k+ samples fast.
 *  - ScatterPlot : y vs x, points coloured by a third variable (sequential one-hue ramp + bar).
 *  - XYPathPlot  : planar trajectory with equal aspect (ground track), optionally coloured.
 *
 * Interaction: hover crosshair / nearest-point readout (also by keyboard: arrows, +/−, Esc),
 * drag to zoom (x for LinePlot, box for the others), double-click to reset. LinePlots can share
 * an XLinkGroup so zoom range and crosshair stay linked across plots.
 *
 * Colour roles come from CSS custom properties (--plot-*) on the host, with validated defaults
 * (categorical slots and the sequential ramp pass the dataviz palette checks on #131a21).
 */
import { lowerBound, nearestIndex, upperBound } from './stats';

export type Num = ArrayLike<number>;

// ───────────────────────────── Theme ─────────────────────────────

export interface PlotTheme {
  surface: string;
  grid: string;
  axis: string;
  ink: string;
  ink2: string;
  series: string[];
  seq: string[];
  font: string;
  mono: string;
}

const DEFAULT_THEME: PlotTheme = {
  surface: '#131a21',
  grid: '#222c36',
  axis: '#3a4652',
  ink: '#e3e9ef',
  ink2: '#8d9aa7',
  series: ['#338ced', '#e76624', '#00a888'],
  seq: ['#1757ac', '#2370cd', '#338ced', '#6aabf1', '#9dc8f7', '#cce3fd'],
  font: 'system-ui, sans-serif',
  mono: 'ui-monospace, monospace',
};

export function readPlotTheme(el: Element): PlotTheme {
  const cs = getComputedStyle(el);
  const v = (name: string, fb: string): string => cs.getPropertyValue(name).trim() || fb;
  return {
    surface: v('--plot-surface', DEFAULT_THEME.surface),
    grid: v('--plot-grid', DEFAULT_THEME.grid),
    axis: v('--plot-axis', DEFAULT_THEME.axis),
    ink: v('--plot-ink', DEFAULT_THEME.ink),
    ink2: v('--plot-ink-2', DEFAULT_THEME.ink2),
    series: DEFAULT_THEME.series.map((c, i) => v(`--plot-s${i + 1}`, c)),
    seq: DEFAULT_THEME.seq.map((c, i) => v(`--plot-seq-${i}`, c)),
    font: v('--font-ui', DEFAULT_THEME.font),
    mono: v('--font-mono', DEFAULT_THEME.mono),
  };
}

// ───────────────────────────── Ticks & number formatting ─────────────────────────────

const MINUS = '−';

function withMinus(s: string): string {
  return s.startsWith('-') ? MINUS + s.slice(1) : s;
}

function groupThousands(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** "Nice" tick step (1, 2 or 5 × 10^k) giving at most ~maxTicks intervals. */
export function niceStep(range: number, maxTicks: number): number {
  if (!(range > 0) || !Number.isFinite(range)) return 1;
  const raw = range / Math.max(1, maxTicks);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * p;
}

/** The next coarser nice step: 1 → 2 → 5 → 10 (× 10^k). */
export function nextNiceStep(step: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(step)));
  const f = step / p;
  return (f < 1.5 ? 2 : f < 3.5 ? 5 : 10) * p;
}

export function niceTicks(lo: number, hi: number, maxTicks: number, step = niceStep(hi - lo, maxTicks)): number[] {
  const out: number[] = [];
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(step > 0)) return out;
  const start = Math.ceil(lo / step - 1e-9) * step;
  for (let v = start, k = 0; v <= hi + step * 1e-9 && k < 200; k++, v = start + k * step) {
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return out;
}

/** Decimals needed to show multiples of `step` exactly. */
function decimalsFor(step: number): number {
  if (!(step > 0)) return 0;
  return Math.max(0, Math.min(6, -Math.floor(Math.log10(step) + 1e-9)));
}

/**
 * Axis tick label. Values are in full (with thousands separators) when the axis stays under
 * 10,000, otherwise compact (10K, 2.5M) — one style per axis via `axisMaxAbs`.
 */
export function formatTick(v: number, step: number, axisMaxAbs: number): string {
  if (!Number.isFinite(v)) return '';
  if (Math.abs(v) < step * 1e-9) v = 0;
  if (axisMaxAbs >= 1e4) {
    const [div, suf] = axisMaxAbs >= 1e9 ? [1e9, 'G'] : axisMaxAbs >= 1e6 ? [1e6, 'M'] : [1e3, 'K'];
    const s = (v / div).toFixed(decimalsFor(step / div));
    return withMinus(s) + (v === 0 ? '' : suf);
  }
  const s = v.toFixed(decimalsFor(step));
  const [ip, fp] = s.split('.');
  const neg = ip.startsWith('-');
  const body = groupThousands(neg ? ip.slice(1) : ip) + (fp ? '.' + fp : '');
  return (neg && Number(s) !== 0 ? MINUS : '') + body;
}

/** Readout formatting with ~4 significant digits. */
export function formatValue(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  let s: string;
  if (a === 0) s = '0';
  else if (a >= 1000) s = (v < 0 ? '-' : '') + groupThousands(Math.round(a).toString());
  else if (a >= 100) s = v.toFixed(1);
  else if (a >= 10) s = v.toFixed(2);
  else if (a >= 1) s = v.toFixed(3);
  else if (a >= 1e-3) s = v.toPrecision(3);
  else s = v.toExponential(2);
  return withMinus(s);
}

// ───────────────────────────── Colour ramp ─────────────────────────────

function parseColor(c: string): [number, number, number] {
  const m = c.trim().match(/^#([0-9a-f]{6})$/i);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const r = c.match(/rgba?\(([^)]+)\)/i);
  if (r) {
    const p = r[1].split(',').map((x) => parseFloat(x));
    return [p[0] || 0, p[1] || 0, p[2] || 0];
  }
  return [128, 128, 128];
}

/** Colour at t∈[0,1] along a sequential ramp (linear interpolation between stops). */
export function rampColor(stops: string[], t: number): string {
  const tt = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  const f = tt * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(f));
  const u = f - i;
  const a = parseColor(stops[i]);
  const b = parseColor(stops[i + 1]);
  const ch = (k: number) => Math.round(a[k] + (b[k] - a[k]) * u);
  return `rgb(${ch(0)}, ${ch(1)}, ${ch(2)})`;
}

function withAlpha(c: string, alpha: number): string {
  const [r, g, b] = parseColor(c);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ───────────────────────────── Linked x-range / crosshair ─────────────────────────────

export type LinkEvent = 'range' | 'hover';

/** Shared x-range (zoom) and crosshair position for a group of plots. */
export class XLinkGroup {
  private range: [number, number] | null = null;
  private hover: number | null = null;
  private hoverSrc: object | null = null;
  private readonly subs = new Set<(e: LinkEvent) => void>();

  getRange(): [number, number] | null {
    return this.range;
  }

  setRange(r: [number, number] | null): void {
    let next: [number, number] | null = null;
    if (r && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[0] !== r[1]) {
      next = r[0] < r[1] ? [r[0], r[1]] : [r[1], r[0]];
    }
    const cur = this.range;
    if (cur === next || (cur && next && cur[0] === next[0] && cur[1] === next[1])) return;
    this.range = next;
    this.emit('range');
  }

  getHover(): number | null {
    return this.hover;
  }

  getHoverSource(): object | null {
    return this.hoverSrc;
  }

  setHover(x: number | null, source: object | null): void {
    if (x === this.hover && source === this.hoverSrc) return;
    this.hover = x;
    this.hoverSrc = x === null ? null : source;
    this.emit('hover');
  }

  subscribe(fn: (e: LinkEvent) => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  private emit(e: LinkEvent): void {
    for (const fn of [...this.subs]) fn(e);
  }
}

// ───────────────────────────── Shared styles (injected once) ─────────────────────────────

const STYLE_ID = 'pl-plot-styles';
const PLOT_CSS = `
.pl-wrap{position:relative;width:100%;height:100%;outline:none;touch-action:pan-y;user-select:none;-webkit-user-select:none}
.pl-wrap canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.pl-wrap:focus-visible{box-shadow:0 0 0 2px var(--accent,#46c2e8);border-radius:4px}
.pl-tip{position:absolute;pointer-events:none;z-index:5;min-width:120px;max-width:280px;padding:6px 8px;
  background:var(--panel-2,#18212a);border:1px solid var(--line-2,#33424f);border-radius:6px;
  box-shadow:0 6px 18px rgba(0,0,0,.45);font:12px/1.35 var(--font-ui,system-ui,sans-serif);color:var(--text,#e3e9ef)}
.pl-tip[hidden]{display:none}
.pl-tip-head{color:var(--muted,#8d9aa7);margin-bottom:3px;font-variant-numeric:tabular-nums}
.pl-tip-row{display:grid;grid-template-columns:14px auto 1fr;align-items:center;gap:6px;white-space:nowrap}
.pl-tip-row strong{font:600 12.5px/1.35 var(--font-mono,ui-monospace,monospace);font-variant-numeric:tabular-nums;text-align:right}
.pl-tip-name{color:var(--muted,#8d9aa7);overflow:hidden;text-overflow:ellipsis}
.pl-key{display:block;width:14px;height:0;border-top:2px solid currentColor;border-radius:1px}
.pl-key.pl-dot{width:8px;height:8px;border:0;border-radius:50%;background:currentColor;margin-left:3px}
.pl-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
`;

function ensureStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = PLOT_CSS;
  document.head.appendChild(st);
}

// ───────────────────────────── Base class ─────────────────────────────

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TooltipRow {
  color?: string;
  key?: 'line' | 'dot';
  value: string;
  name: string;
}

export interface TableData {
  caption: string;
  headers: string[];
  rows: string[][];
}

abstract class PlotBase {
  protected readonly wrap: HTMLDivElement;
  protected readonly base: HTMLCanvasElement;
  protected readonly over: HTMLCanvasElement;
  protected readonly ctx: CanvasRenderingContext2D;
  protected readonly octx: CanvasRenderingContext2D;
  protected readonly tip: HTMLDivElement;
  protected readonly live: HTMLDivElement;
  protected theme: PlotTheme;
  protected w = 0;
  protected h = 0;
  private dpr = 1;
  private raf = 0;
  private rafOver = 0;
  private readonly ro: ResizeObserver;
  protected disposed = false;

  constructor(protected readonly host: HTMLElement, ariaLabel: string) {
    ensureStyles();
    this.wrap = document.createElement('div');
    this.wrap.className = 'pl-wrap';
    this.wrap.tabIndex = 0;
    this.wrap.setAttribute('role', 'img');
    this.wrap.setAttribute('aria-label', ariaLabel);
    this.base = document.createElement('canvas');
    this.over = document.createElement('canvas');
    this.base.setAttribute('aria-hidden', 'true');
    this.over.setAttribute('aria-hidden', 'true');
    this.tip = document.createElement('div');
    this.tip.className = 'pl-tip';
    this.tip.hidden = true;
    this.live = document.createElement('div');
    this.live.className = 'pl-sr';
    this.live.setAttribute('aria-live', 'polite');
    this.wrap.append(this.base, this.over, this.tip, this.live);
    host.appendChild(this.wrap);
    const c1 = this.base.getContext('2d');
    const c2 = this.over.getContext('2d');
    if (!c1 || !c2) throw new Error('Canvas 2D context unavailable');
    this.ctx = c1;
    this.octx = c2;
    this.theme = readPlotTheme(host);
    this.ro = new ResizeObserver(() => this.render());
    this.ro.observe(host);
  }

  setAriaLabel(text: string): void {
    this.wrap.setAttribute('aria-label', text);
  }

  /** Re-read colour roles from CSS (e.g. after a theme change). */
  refreshTheme(): void {
    this.theme = readPlotTheme(this.host);
    this.render();
  }

  /** Schedule a full redraw (coalesced to one per animation frame). */
  render(): void {
    if (this.disposed || this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.renderNow();
    });
  }

  /** Redraw immediately (synchronous). */
  renderNow(): void {
    if (this.disposed) return;
    if (!this.resize()) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.fillStyle = this.theme.surface;
    ctx.fillRect(0, 0, this.w, this.h);
    this.draw(ctx);
    ctx.restore();
    this.renderOverlayNow();
  }

  protected renderOverlay(): void {
    if (this.disposed || this.rafOver) return;
    this.rafOver = requestAnimationFrame(() => {
      this.rafOver = 0;
      this.renderOverlayNow();
    });
  }

  protected renderOverlayNow(): void {
    if (this.disposed || this.w === 0 || this.h === 0) return;
    const o = this.octx;
    o.save();
    o.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    o.clearRect(0, 0, this.w, this.h);
    this.drawOverlay(o);
    o.restore();
  }

  private resize(): boolean {
    const w = Math.max(0, Math.floor(this.host.clientWidth));
    const h = Math.max(0, Math.floor(this.host.clientHeight));
    if (w < 40 || h < 40) {
      this.w = 0;
      this.h = 0;
      return false;
    }
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (w !== this.w || h !== this.h || dpr !== this.dpr) {
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      for (const c of [this.base, this.over]) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
    }
    return true;
  }

  protected abstract draw(ctx: CanvasRenderingContext2D): void;
  protected abstract drawOverlay(ctx: CanvasRenderingContext2D): void;
  abstract tableData(maxRows?: number): TableData;

  /** Show the tooltip near (px, py) in wrap coordinates. */
  protected showTip(px: number, py: number, head: string, rows: TooltipRow[]): void {
    const tip = this.tip;
    tip.replaceChildren();
    const h = document.createElement('div');
    h.className = 'pl-tip-head';
    h.textContent = head;
    tip.appendChild(h);
    for (const r of rows) {
      const row = document.createElement('div');
      row.className = 'pl-tip-row';
      const key = document.createElement('span');
      key.className = r.key === 'dot' ? 'pl-key pl-dot' : 'pl-key';
      if (r.color) key.style.color = r.color;
      else key.style.visibility = 'hidden';
      const val = document.createElement('strong');
      val.textContent = r.value;
      const name = document.createElement('span');
      name.className = 'pl-tip-name';
      name.textContent = r.name;
      row.append(key, val, name);
      tip.appendChild(row);
    }
    tip.hidden = false;
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let x = px + 14;
    if (x + tw > this.w - 4) x = px - tw - 14;
    if (x < 4) x = 4;
    let y = py - th / 2;
    y = Math.max(4, Math.min(this.h - th - 4, y));
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  }

  protected hideTip(): void {
    this.tip.hidden = true;
  }

  protected announce(text: string): void {
    this.live.textContent = text;
  }

  protected setFont(ctx: CanvasRenderingContext2D, size: number, mono = false, weight = 400): void {
    ctx.font = `${weight} ${size}px ${mono ? this.theme.mono : this.theme.font}`;
  }

  /** Pointer position relative to the wrap. */
  protected localXY(e: PointerEvent | MouseEvent): { x: number; y: number } {
    const r = this.wrap.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  dispose(): void {
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.rafOver) cancelAnimationFrame(this.rafOver);
    this.ro.disconnect();
    this.wrap.remove();
  }

  /** Draws a filled circle with a surface-coloured ring (keeps overlapping marks legible). */
  protected dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, ring = 2): void {
    ctx.beginPath();
    ctx.arc(x, y, r + ring, 0, Math.PI * 2);
    ctx.fillStyle = this.theme.surface;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  /** Width needed right of the plot for a colour bar with tick labels. */
  protected colorBarWidth(ctx: CanvasRenderingContext2D, lo: number, hi: number, barH: number): number {
    this.setFont(ctx, 12, true);
    const ticks = niceTicks(lo, hi, Math.max(2, Math.floor(barH / 36)));
    const step = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
    const maxAbs = Math.max(Math.abs(lo), Math.abs(hi));
    let w = 0;
    for (const v of ticks) w = Math.max(w, ctx.measureText(formatTick(v, step, maxAbs)).width);
    return 16 + 10 + 6 + Math.ceil(w) + 8;
  }

  /** Vertical colour bar for a sequential encoding; its title sits top-right in the margin. */
  protected colorBar(ctx: CanvasRenderingContext2D, r: Rect, lo: number, hi: number, title: string): void {
    const t = this.theme;
    const g = ctx.createLinearGradient(0, r.y + r.h, 0, r.y);
    t.seq.forEach((c, i) => g.addColorStop(i / (t.seq.length - 1), c));
    ctx.fillStyle = g;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    this.setFont(ctx, 12, true);
    ctx.fillStyle = t.ink2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const ticks = niceTicks(lo, hi, Math.max(2, Math.floor(r.h / 36)));
    const maxAbs = Math.max(Math.abs(lo), Math.abs(hi));
    const step = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
    for (const v of ticks) {
      const y = r.y + r.h - ((v - lo) / (hi - lo || 1)) * r.h;
      ctx.fillRect(r.x + r.w, Math.round(y), 3, 1);
      ctx.fillText(formatTick(v, step, maxAbs), r.x + r.w + 6, y);
    }
    if (title) {
      this.setFont(ctx, 12.5);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, this.w - 4, 12);
    }
  }
}

// ───────────────────────────── LinePlot (stacked tracks) ─────────────────────────────

export interface SeriesSpec {
  label: string;
  x: Num;
  y: Num;
  /** Palette slot (0-based). Colour follows the entity: keep the slot fixed per quantity. */
  slot?: number;
  color?: string;
  /** Display multiplier for y (e.g. 1e-3 for N → kN). */
  scale?: number;
  /** Unit shown in readouts (after scaling). */
  unit?: string;
}

export interface RefLine {
  value: number;
  label: string;
}

export interface TrackSpec {
  /** Axis title including unit, e.g. 'Speed [m/s]'. */
  title: string;
  series: SeriesSpec[];
  weight?: number;
  includeZero?: boolean;
  min?: number;
  max?: number;
  refLines?: RefLine[];
}

export interface LinePlotOptions {
  xTitle: string;
  /** Readout label for x, e.g. 't'. */
  xLabel?: string;
  xUnit?: string;
  tracks?: TrackSpec[];
  /** Share zoom range and crosshair with other plots. */
  group?: XLinkGroup;
  /** One legend for the whole plot (tracks repeat the same series names, e.g. L/R engine). */
  sharedLegend?: boolean;
  ariaLabel: string;
}

interface TrackLayout {
  rect: Rect;
  lo: number;
  hi: number;
  ticks: number[];
  step: number;
}

export class LinePlot extends PlotBase {
  private tracks: TrackSpec[];
  private readonly group: XLinkGroup;
  private readonly unsub: () => void;
  private layout: TrackLayout[] = [];
  private plotX = 0;
  private plotW = 0;
  private xr: [number, number] = [0, 1];
  private drag: { a: number; b: number } | null = null;
  private pointerInside = false;
  private kbHover = false;

  constructor(host: HTMLElement, private readonly opts: LinePlotOptions) {
    super(host, opts.ariaLabel);
    this.tracks = opts.tracks ?? [];
    this.group = opts.group ?? new XLinkGroup();
    this.unsub = this.group.subscribe((e) => (e === 'range' ? this.render() : this.renderOverlay()));
    this.bind();
  }

  setTracks(tracks: TrackSpec[]): void {
    this.tracks = tracks;
    this.render();
  }

  get linkGroup(): XLinkGroup {
    return this.group;
  }

  /** Full x-extent of the data. */
  dataExtent(): [number, number] | null {
    let lo = Infinity;
    let hi = -Infinity;
    for (const tr of this.tracks)
      for (const s of tr.series) {
        const n = s.x.length;
        if (!n) continue;
        // x is non-decreasing: ends are the extremes (skip NaN ends defensively)
        for (let i = 0; i < n; i++) if (Number.isFinite(s.x[i])) { lo = Math.min(lo, s.x[i]); break; }
        for (let i = n - 1; i >= 0; i--) if (Number.isFinite(s.x[i])) { hi = Math.max(hi, s.x[i]); break; }
      }
    return lo <= hi ? [lo, hi === lo ? lo + 1 : hi] : null;
  }

  private currentRange(): [number, number] | null {
    const g = this.group.getRange();
    const ext = this.dataExtent();
    if (!ext) return null;
    return g ?? ext;
  }

  private bind(): void {
    const wrap = this.wrap;
    wrap.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const { x } = this.localXY(e);
      if (x < this.plotX || x > this.plotX + this.plotW) return;
      this.drag = { a: x, b: x };
      wrap.setPointerCapture(e.pointerId);
    });
    wrap.addEventListener('pointermove', (e) => {
      const { x, y } = this.localXY(e);
      this.pointerInside = true;
      this.kbHover = false;
      if (this.drag) {
        this.drag.b = Math.max(this.plotX, Math.min(this.plotX + this.plotW, x));
        this.renderOverlay();
      }
      const inPlot = x >= this.plotX && x <= this.plotX + this.plotW && y >= 0 && y <= this.h;
      this.group.setHover(inPlot ? this.pxToX(x) : null, this);
      this.lastPointer = { x, y };
    });
    wrap.addEventListener('pointerup', (e) => {
      if (!this.drag) return;
      const d = this.drag;
      this.drag = null;
      if (wrap.hasPointerCapture(e.pointerId)) wrap.releasePointerCapture(e.pointerId);
      if (Math.abs(d.b - d.a) > 6) this.group.setRange([this.pxToX(d.a), this.pxToX(d.b)]);
      this.renderOverlay();
    });
    wrap.addEventListener('pointercancel', () => {
      this.drag = null;
      this.renderOverlay();
    });
    wrap.addEventListener('pointerleave', () => {
      this.pointerInside = false;
      if (!this.drag && this.group.getHoverSource() === this) this.group.setHover(null, null);
    });
    wrap.addEventListener('dblclick', () => this.group.setRange(null));
    wrap.addEventListener('keydown', (e) => this.onKey(e));
    wrap.addEventListener('blur', () => {
      if (this.kbHover && this.group.getHoverSource() === this) this.group.setHover(null, null);
      this.kbHover = false;
    });
  }

  private lastPointer: { x: number; y: number } | null = null;

  private onKey(e: KeyboardEvent): void {
    const r = this.currentRange();
    if (!r) return;
    const span = r[1] - r[0];
    let hx = this.group.getHover();
    if (hx === null || hx < r[0] || hx > r[1]) hx = (r[0] + r[1]) / 2;
    let handled = true;
    switch (e.key) {
      case 'ArrowLeft':
        hx -= span / (e.shiftKey ? 10 : 100);
        break;
      case 'ArrowRight':
        hx += span / (e.shiftKey ? 10 : 100);
        break;
      case 'Home':
        hx = r[0];
        break;
      case 'End':
        hx = r[1];
        break;
      case '+':
      case '=':
        this.zoomAround(hx, 0.5);
        break;
      case '-':
      case '_':
        this.zoomAround(hx, 2);
        break;
      case 'Escape':
      case '0':
        this.group.setRange(null);
        break;
      default:
        handled = false;
    }
    if (!handled) return;
    e.preventDefault();
    hx = Math.max(r[0], Math.min(r[1], hx));
    this.kbHover = true;
    this.group.setHover(hx, this);
  }

  private zoomAround(x: number, factor: number): void {
    const r = this.currentRange();
    const ext = this.dataExtent();
    if (!r || !ext) return;
    const half = ((r[1] - r[0]) * factor) / 2;
    let a = x - half;
    let b = x + half;
    if (b - a >= ext[1] - ext[0]) {
      this.group.setRange(null);
      return;
    }
    if (a < ext[0]) {
      b += ext[0] - a;
      a = ext[0];
    }
    if (b > ext[1]) {
      a -= b - ext[1];
      b = ext[1];
    }
    this.group.setRange([a, b]);
  }

  private pxToX(px: number): number {
    return this.xr[0] + ((px - this.plotX) / (this.plotW || 1)) * (this.xr[1] - this.xr[0]);
  }

  private xToPx(x: number): number {
    return this.plotX + ((x - this.xr[0]) / (this.xr[1] - this.xr[0] || 1)) * this.plotW;
  }

  private seriesColor(s: SeriesSpec, i: number): string {
    return s.color ?? this.theme.series[(s.slot ?? i) % this.theme.series.length];
  }

  private yRange(tr: TrackSpec, x0: number, x1: number): [number, number] {
    let lo = Infinity;
    let hi = -Infinity;
    const scan = (s: SeriesSpec, a: number, b: number) => {
      const k = s.scale ?? 1;
      for (let i = a; i <= b; i++) {
        const v = s.y[i] * k;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    };
    for (const s of tr.series) {
      const a = lowerBound(s.x, x0);
      const b = upperBound(s.x, x1) - 1;
      if (b >= a) scan(s, a, b);
    }
    if (lo > hi) {
      for (const s of tr.series) scan(s, 0, Math.min(s.x.length, s.y.length) - 1);
    }
    if (lo > hi) return [0, 1];
    if (tr.includeZero) {
      lo = Math.min(lo, 0);
      hi = Math.max(hi, 0);
    }
    for (const rl of tr.refLines ?? []) {
      lo = Math.min(lo, rl.value);
      hi = Math.max(hi, rl.value);
    }
    if (hi - lo < 1e-12) {
      const d = Math.abs(lo) > 1e-9 ? Math.abs(lo) * 0.1 : 1;
      lo -= d;
      hi += d;
    } else {
      const pad = (hi - lo) * 0.05;
      if (!(tr.includeZero && lo === 0)) lo -= pad;
      hi += pad;
    }
    if (tr.min !== undefined) lo = tr.min;
    if (tr.max !== undefined) hi = tr.max;
    return [lo, hi];
  }

  protected draw(ctx: CanvasRenderingContext2D): void {
    const t = this.theme;
    const W = this.w;
    const H = this.h;
    const range = this.currentRange();
    const tracks = this.tracks.filter((tr) => tr.series.length > 0);
    if (!range || tracks.length === 0) {
      this.layout = [];
      this.setFont(ctx, 13);
      ctx.fillStyle = t.ink2;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No data', W / 2, H / 2);
      return;
    }
    this.xr = range;
    const [x0, x1] = range;

    // Vertical layout
    const top = 4;
    const headerH = 20;
    const gap = 10;
    const bottom = 40;
    const avail = Math.max(20, H - top - bottom - tracks.length * headerH - (tracks.length - 1) * gap);
    const wsum = tracks.reduce((a, tr) => a + (tr.weight ?? 1), 0);

    // Pass 1: y ranges, ticks and label widths
    this.setFont(ctx, 12, true);
    let labelW = 0;
    const pre: { lo: number; hi: number; ticks: number[]; step: number; hgt: number }[] = [];
    for (const tr of tracks) {
      const hgt = (avail * (tr.weight ?? 1)) / wsum;
      let [lo, hi] = this.yRange(tr, x0, x1);
      const maxT = Math.max(2, Math.floor(hgt / 30));
      const step = niceStep(hi - lo, maxT);
      if (tr.min === undefined) lo = Math.floor(lo / step + 1e-9) * step;
      if (tr.max === undefined) hi = Math.ceil(hi / step - 1e-9) * step;
      const ticks = niceTicks(lo, hi, maxT, step);
      const maxAbs = Math.max(Math.abs(lo), Math.abs(hi));
      for (const v of ticks) labelW = Math.max(labelW, ctx.measureText(formatTick(v, step, maxAbs)).width);
      pre.push({ lo, hi, ticks, step, hgt });
    }
    const padL = Math.max(36, Math.ceil(labelW) + 14);
    const padR = 12;
    this.plotX = padL;
    this.plotW = Math.max(10, W - padL - padR);

    // Pass 2: draw tracks
    let y = top;
    this.layout = [];
    const legendForPlot = this.opts.sharedLegend ? tracks[0].series : null;
    tracks.forEach((tr, ti) => {
      const p = pre[ti];
      const headerY = y;
      const rect: Rect = { x: padL, y: y + headerH, w: this.plotW, h: p.hgt };
      this.layout.push({ rect, lo: p.lo, hi: p.hi, ticks: p.ticks, step: p.step });
      const Y = (v: number) => rect.y + rect.h - ((v - p.lo) / (p.hi - p.lo)) * rect.h;
      const maxAbs = Math.max(Math.abs(p.lo), Math.abs(p.hi));

      // Header: axis title (+ legend)
      this.setFont(ctx, 12.5);
      ctx.fillStyle = t.ink2;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const titleY = headerY + headerH / 2 + 1;
      ctx.fillText(tr.title, padL, titleY);
      const legendSeries = legendForPlot ? (ti === 0 ? legendForPlot : null) : tr.series.length >= 2 ? tr.series : null;
      if (legendSeries) this.drawLegend(ctx, legendSeries, padL + this.plotW, titleY, padL + ctx.measureText(tr.title).width + 18);

      // Grid
      ctx.fillStyle = t.grid;
      for (const v of p.ticks) ctx.fillRect(rect.x, Math.round(Y(v)), rect.w, 1);
      const xt = this.xTicks();
      for (const v of xt.ticks) ctx.fillRect(Math.round(this.xToPx(v)), rect.y, 1, rect.h);
      // Baseline
      ctx.fillStyle = t.axis;
      ctx.fillRect(rect.x, Math.round(rect.y + rect.h), rect.w, 1);
      // Y tick labels
      this.setFont(ctx, 12, true);
      ctx.fillStyle = t.ink2;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const v of p.ticks) {
        const yy = Y(v);
        if (yy < rect.y - 1 || yy > rect.y + rect.h + 1) continue;
        ctx.fillText(formatTick(v, p.step, maxAbs), padL - 8, yy);
      }

      // Reference lines (under data lines)
      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.w, rect.h);
      ctx.clip();
      for (const rl of tr.refLines ?? []) {
        const yy = Math.round(Y(rl.value)) + 0.5;
        ctx.strokeStyle = t.ink2;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(rect.x, yy);
        ctx.lineTo(rect.x + rect.w, yy);
        ctx.stroke();
        ctx.setLineDash([]);
        this.setFont(ctx, 12);
        ctx.fillStyle = t.ink2;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${rl.label} ${formatValue(rl.value)}`, rect.x + rect.w - 4, yy - 3);
      }
      // Series
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      tr.series.forEach((s, si) => {
        ctx.strokeStyle = this.seriesColor(s, si);
        this.strokeSeries(ctx, s, Y, x0, x1);
      });
      ctx.restore();
      y = rect.y + rect.h + gap;
    });

    // X axis (under the last track)
    const last = this.layout[this.layout.length - 1].rect;
    const xt = this.xTicks();
    const xMaxAbs = Math.max(Math.abs(x0), Math.abs(x1));
    this.setFont(ctx, 12, true);
    ctx.fillStyle = t.ink2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    let lastRight = -Infinity;
    for (const v of xt.ticks) {
      const px = this.xToPx(v);
      const label = formatTick(v, xt.step, xMaxAbs);
      const lw = ctx.measureText(label).width;
      if (px - lw / 2 < lastRight + 6) continue;
      ctx.fillText(label, Math.max(padL + lw / 2, Math.min(W - padR - lw / 2, px)), last.y + last.h + 5);
      lastRight = px + lw / 2;
    }
    this.setFont(ctx, 12.5);
    ctx.textBaseline = 'bottom';
    ctx.fillText(this.opts.xTitle, padL + this.plotW / 2, H - 2);
  }

  private xTicks(): { ticks: number[]; step: number } {
    const [x0, x1] = this.xr;
    const maxT = Math.max(2, Math.floor(this.plotW / 80));
    const step = niceStep(x1 - x0, maxT);
    return { ticks: niceTicks(x0, x1, maxT, step), step };
  }

  private drawLegend(ctx: CanvasRenderingContext2D, series: SeriesSpec[], right: number, cy: number, minLeft: number): void {
    this.setFont(ctx, 12.5);
    const items = series.map((s, i) => ({ s, i, w: ctx.measureText(s.label).width }));
    const total = items.reduce((a, it) => a + 16 + 6 + it.w + 14, 0) - 14;
    let x = Math.max(minLeft, right - total);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const it of items) {
      if (x + 22 + it.w > right + 1) break;
      ctx.fillStyle = this.seriesColor(it.s, it.i);
      ctx.fillRect(x, Math.round(cy) - 1, 16, 2);
      ctx.fillStyle = this.theme.ink;
      ctx.fillText(it.s.label, x + 22, cy);
      x += 22 + it.w + 14;
    }
  }

  /** M4 decimation: per pixel column draw first, min, max, last. NaN breaks the line. */
  private strokeSeries(ctx: CanvasRenderingContext2D, s: SeriesSpec, Y: (v: number) => number, x0: number, x1: number): void {
    const xs = s.x;
    const ys = s.y;
    const n = Math.min(xs.length, ys.length);
    if (!n) return;
    const k = s.scale ?? 1;
    const i0 = Math.max(0, lowerBound(xs, x0) - 1);
    const i1 = Math.min(n - 1, upperBound(xs, x1));
    ctx.beginPath();
    let pen = false;
    const plotW = this.plotW;
    if (i1 - i0 + 1 <= plotW * 2) {
      for (let i = i0; i <= i1; i++) {
        const xv = xs[i];
        const yv = ys[i] * k;
        if (!Number.isFinite(xv) || !Number.isFinite(yv)) {
          pen = false;
          continue;
        }
        const px = this.xToPx(xv);
        const py = Y(yv);
        if (pen) ctx.lineTo(px, py);
        else {
          ctx.moveTo(px, py);
          pen = true;
        }
      }
      ctx.stroke();
      return;
    }
    let col = Number.NaN;
    let fx = 0, fy = 0, lx = 0, ly = 0, mn = 0, mx = 0, mnI = 0, mxI = 0;
    let has = false;
    const flush = () => {
      if (!has) return;
      const cx = col + 0.5;
      if (pen) ctx.lineTo(fx, fy);
      else {
        ctx.moveTo(fx, fy);
        pen = true;
      }
      if (mnI < mxI) {
        ctx.lineTo(cx, mn);
        ctx.lineTo(cx, mx);
      } else if (mxI < mnI) {
        ctx.lineTo(cx, mx);
        ctx.lineTo(cx, mn);
      }
      ctx.lineTo(lx, ly);
      has = false;
    };
    for (let i = i0; i <= i1; i++) {
      const xv = xs[i];
      const yv = ys[i] * k;
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) {
        flush();
        pen = false;
        col = Number.NaN;
        continue;
      }
      const px = this.xToPx(xv);
      const py = Y(yv);
      const c = Math.floor(px);
      if (c !== col || !has) {
        flush();
        col = c;
        fx = lx = px;
        fy = ly = py;
        mn = mx = py;
        mnI = mxI = i;
        has = true;
      } else {
        if (py < mn) {
          mn = py;
          mnI = i;
        }
        if (py > mx) {
          mx = py;
          mxI = i;
        }
        lx = px;
        ly = py;
      }
    }
    flush();
    ctx.stroke();
  }

  protected drawOverlay(o: CanvasRenderingContext2D): void {
    const t = this.theme;
    if (!this.layout.length) {
      this.hideTip();
      return;
    }
    const first = this.layout[0].rect;
    const last = this.layout[this.layout.length - 1].rect;
    // Drag selection band
    if (this.drag && Math.abs(this.drag.b - this.drag.a) > 1) {
      const a = Math.min(this.drag.a, this.drag.b);
      const b = Math.max(this.drag.a, this.drag.b);
      o.fillStyle = withAlpha(t.ink, 0.08);
      for (const L of this.layout) o.fillRect(a, L.rect.y, b - a, L.rect.h);
      o.fillStyle = withAlpha(t.ink, 0.5);
      o.fillRect(Math.round(a), first.y, 1, last.y + last.h - first.y);
      o.fillRect(Math.round(b), first.y, 1, last.y + last.h - first.y);
    }
    const hx = this.group.getHover();
    const tracks = this.tracks.filter((tr) => tr.series.length > 0);
    const ref = tracks[0]?.series[0];
    if (hx === null || !ref || hx < this.xr[0] || hx > this.xr[1] || !ref.x.length) {
      this.hideTip();
      return;
    }
    const ri = nearestIndex(ref.x, hx);
    const sx = ref.x[ri];
    const px = Math.round(this.xToPx(sx)) + 0.5;
    if (px < this.plotX - 1 || px > this.plotX + this.plotW + 1) {
      this.hideTip();
      return;
    }
    o.strokeStyle = withAlpha(t.ink2, 0.8);
    o.lineWidth = 1;
    o.beginPath();
    o.moveTo(px, first.y);
    o.lineTo(px, last.y + last.h);
    o.stroke();
    const rows: TooltipRow[] = [];
    tracks.forEach((tr, ti) => {
      const L = this.layout[ti];
      if (!L) return;
      tr.series.forEach((s, si) => {
        if (!s.x.length) return;
        const i = nearestIndex(s.x, sx);
        const v = s.y[i] * (s.scale ?? 1);
        const color = this.seriesColor(s, si);
        if (Number.isFinite(v)) {
          const py = L.rect.y + L.rect.h - ((v - L.lo) / (L.hi - L.lo)) * L.rect.h;
          if (py >= L.rect.y - 2 && py <= L.rect.y + L.rect.h + 2) this.dot(o, this.xToPx(s.x[i]), py, 4, color);
        }
        const unit = s.unit ?? unitOf(tr.title);
        rows.push({ color, value: formatValue(v), name: unit ? `${s.label} [${unit}]` : s.label });
      });
    });
    const head = `${this.opts.xLabel ?? 'x'} = ${formatValue(sx)}${this.opts.xUnit ? ' ' + this.opts.xUnit : ''}`;
    const showHere = this.group.getHoverSource() === this && (this.pointerInside || this.kbHover);
    if (showHere) {
      const py = this.lastPointer && !this.kbHover ? this.lastPointer.y : first.y + 20;
      this.showTip(px, py, head, rows);
      if (this.kbHover) this.announce(`${head}. ${rows.map((r) => `${r.name} ${r.value}`).join('; ')}`);
    } else this.hideTip();
  }

  tableData(maxRows = 60): TableData {
    const tracks = this.tracks.filter((tr) => tr.series.length > 0);
    const ref = tracks[0]?.series[0];
    const headers = [`${this.opts.xTitle}`];
    const cols: SeriesSpec[] = [];
    for (const tr of tracks)
      for (const s of tr.series) {
        const unit = s.unit ?? unitOf(tr.title);
        headers.push(unit ? `${s.label} [${unit}]` : s.label);
        cols.push(s);
      }
    const rows: string[][] = [];
    const range = this.currentRange();
    if (ref && range && ref.x.length) {
      const a = lowerBound(ref.x, range[0]);
      const b = Math.min(ref.x.length - 1, upperBound(ref.x, range[1]) - 1);
      const n = b - a + 1;
      const step = Math.max(1, Math.ceil(n / maxRows));
      for (let i = a; i <= b; i += step) {
        const xv = ref.x[i];
        const row = [formatValue(xv)];
        for (const s of cols) {
          const j = nearestIndex(s.x, xv);
          row.push(formatValue(s.y[j] * (s.scale ?? 1)));
        }
        rows.push(row);
      }
    }
    const caption = `${tracks.map((t) => t.title).join(', ')} versus ${this.opts.xTitle}` + (rows.length ? ` (${rows.length} evenly spaced rows of the visible range)` : '');
    return { caption, headers, rows };
  }

  override dispose(): void {
    this.unsub();
    super.dispose();
  }
}

/** Extracts "unit" from a title like "Speed [m/s]". */
function unitOf(title: string): string {
  const m = title.match(/\[([^\]]+)\]\s*$/);
  return m ? m[1] : '';
}

// ───────────────────────────── ScatterPlot ─────────────────────────────

export interface ScatterData {
  x: Num;
  y: Num;
  /** Colour variable (e.g. time). */
  c?: Num;
  /** Optional time for readouts. */
  t?: Num;
  xScale?: number;
  yScale?: number;
  cScale?: number;
  /** Inclusive sample range to plot (time filter). */
  i0?: number;
  i1?: number;
  /** Cap on drawn points (uniform stride beyond it). Default 6000. */
  maxPoints?: number;
}

export interface ScatterOptions {
  xTitle: string;
  yTitle: string;
  cTitle?: string;
  ariaLabel: string;
}

interface View {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export class ScatterPlot extends PlotBase {
  private data: ScatterData | null = null;
  private view: View | null = null; // zoom
  private plot: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private cur: View = { x0: 0, x1: 1, y0: 0, y1: 1 };
  private pts: { px: Float32Array; py: Float32Array; idx: Int32Array; n: number } = {
    px: new Float32Array(0),
    py: new Float32Array(0),
    idx: new Int32Array(0),
    n: 0,
  };
  private hoverI = -1;
  private hoverAt: { x: number; y: number } | null = null;
  private box: { ax: number; ay: number; bx: number; by: number } | null = null;
  /** Stride used in the last draw (1 = every sample). */
  lastStride = 1;
  /** Number of points drawn in the last draw. */
  lastCount = 0;

  constructor(host: HTMLElement, private readonly opts: ScatterOptions) {
    super(host, opts.ariaLabel);
    this.bind();
  }

  setData(d: ScatterData | null): void {
    this.data = d;
    this.hoverI = -1;
    this.render();
  }

  resetZoom(): void {
    this.view = null;
    this.render();
  }

  private bind(): void {
    const wrap = this.wrap;
    wrap.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const { x, y } = this.localXY(e);
      if (!inRect(this.plot, x, y)) return;
      this.box = { ax: x, ay: y, bx: x, by: y };
      wrap.setPointerCapture(e.pointerId);
    });
    wrap.addEventListener('pointermove', (e) => {
      const { x, y } = this.localXY(e);
      if (this.box) {
        this.box.bx = clampN(x, this.plot.x, this.plot.x + this.plot.w);
        this.box.by = clampN(y, this.plot.y, this.plot.y + this.plot.h);
        this.renderOverlay();
        return;
      }
      this.hoverAt = { x, y };
      this.hoverI = this.nearest(x, y, 24);
      this.renderOverlay();
    });
    wrap.addEventListener('pointerup', (e) => {
      const b = this.box;
      this.box = null;
      if (wrap.hasPointerCapture(e.pointerId)) wrap.releasePointerCapture(e.pointerId);
      if (b && Math.abs(b.bx - b.ax) > 6 && Math.abs(b.by - b.ay) > 6) {
        const xa = this.pxToX(Math.min(b.ax, b.bx));
        const xb = this.pxToX(Math.max(b.ax, b.bx));
        const ya = this.pyToY(Math.max(b.ay, b.by));
        const yb = this.pyToY(Math.min(b.ay, b.by));
        this.view = { x0: xa, x1: xb, y0: ya, y1: yb };
        this.render();
      } else this.renderOverlay();
    });
    wrap.addEventListener('pointerleave', () => {
      this.hoverI = -1;
      this.hoverAt = null;
      this.renderOverlay();
    });
    wrap.addEventListener('dblclick', () => this.resetZoom());
    wrap.addEventListener('keydown', (e) => {
      const n = this.pts.n;
      if (!n) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const step = e.shiftKey ? Math.max(1, Math.round(n / 20)) : 1;
        const cur = this.hoverI < 0 ? 0 : this.hoverI;
        this.hoverI = (cur + (e.key === 'ArrowRight' ? step : -step) + n) % n;
        this.hoverAt = null;
        this.renderOverlay();
        e.preventDefault();
      } else if (e.key === 'Escape' || e.key === '0') {
        this.resetZoom();
        e.preventDefault();
      }
    });
    wrap.addEventListener('blur', () => {
      this.hoverI = -1;
      this.renderOverlay();
    });
  }

  private nearest(x: number, y: number, maxDist: number): number {
    const { px, py, n } = this.pts;
    let best = -1;
    let bd = maxDist * maxDist;
    for (let i = 0; i < n; i++) {
      const dx = px[i] - x;
      const dy = py[i] - y;
      const d = dx * dx + dy * dy;
      if (d <= bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  private pxToX(px: number): number {
    return this.cur.x0 + ((px - this.plot.x) / this.plot.w) * (this.cur.x1 - this.cur.x0);
  }

  private pyToY(py: number): number {
    return this.cur.y0 + ((this.plot.y + this.plot.h - py) / this.plot.h) * (this.cur.y1 - this.cur.y0);
  }

  /** Indices of samples to draw (time filter + stride). */
  private selection(): { idx: Int32Array; stride: number } {
    const d = this.data;
    if (!d) return { idx: new Int32Array(0), stride: 1 };
    const n = Math.min(d.x.length, d.y.length);
    const a = Math.max(0, d.i0 ?? 0);
    const b = Math.min(n - 1, d.i1 ?? n - 1);
    const count = b - a + 1;
    if (count <= 0) return { idx: new Int32Array(0), stride: 1 };
    const stride = Math.max(1, Math.ceil(count / (d.maxPoints ?? 6000)));
    const out: number[] = [];
    const xs = d.xScale ?? 1;
    const ys = d.yScale ?? 1;
    for (let i = a; i <= b; i += stride) {
      if (Number.isFinite(d.x[i] * xs) && Number.isFinite(d.y[i] * ys)) out.push(i);
    }
    return { idx: Int32Array.from(out), stride };
  }

  protected draw(ctx: CanvasRenderingContext2D): void {
    const t = this.theme;
    const d = this.data;
    const { idx, stride } = this.selection();
    this.lastStride = stride;
    this.lastCount = idx.length;
    const W = this.w;
    const H = this.h;
    if (!d || idx.length === 0) {
      this.pts.n = 0;
      this.setFont(ctx, 13);
      ctx.fillStyle = t.ink2;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No data in range', W / 2, H / 2);
      return;
    }
    const xsk = d.xScale ?? 1;
    const ysk = d.yScale ?? 1;
    const csk = d.cScale ?? 1;
    // Extents
    let v: View;
    if (this.view) v = { ...this.view };
    else {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const i of idx) {
        const xv = d.x[i] * xsk;
        const yv = d.y[i] * ysk;
        if (xv < x0) x0 = xv;
        if (xv > x1) x1 = xv;
        if (yv < y0) y0 = yv;
        if (yv > y1) y1 = yv;
      }
      const px = (x1 - x0) * 0.04 || Math.abs(x0) * 0.1 || 1;
      const py = (y1 - y0) * 0.06 || Math.abs(y0) * 0.1 || 1;
      v = { x0: x0 - px, x1: x1 + px, y0: y0 - py, y1: y1 + py };
    }
    // Colour extent
    let c0 = Infinity, c1 = -Infinity;
    if (d.c)
      for (const i of idx) {
        const cv = d.c[i] * csk;
        if (cv < c0) c0 = cv;
        if (cv > c1) c1 = cv;
      }
    const hasC = !!d.c && c0 <= c1;
    if (hasC && c1 === c0) c1 = c0 + 1;

    // Layout
    this.setFont(ctx, 12, true);
    const maxTy = Math.max(2, Math.floor((H - 70) / 34));
    const ystep = niceStep(v.y1 - v.y0, maxTy);
    if (!this.view) {
      v.y0 = Math.floor(v.y0 / ystep + 1e-9) * ystep;
      v.y1 = Math.ceil(v.y1 / ystep - 1e-9) * ystep;
    }
    const yticks = niceTicks(v.y0, v.y1, maxTy, ystep);
    const yMaxAbs = Math.max(Math.abs(v.y0), Math.abs(v.y1));
    let lw = 0;
    for (const tv of yticks) lw = Math.max(lw, ctx.measureText(formatTick(tv, ystep, yMaxAbs)).width);
    const padL = Math.max(36, Math.ceil(lw) + 14);
    const padR = hasC ? this.colorBarWidth(ctx, c0, c1, H - 68) : 14;
    const plot: Rect = { x: padL, y: 26, w: Math.max(10, W - padL - padR), h: Math.max(10, H - 26 - 42) };
    this.plot = plot;
    const maxTx = Math.max(2, Math.floor(plot.w / 80));
    const xstep = niceStep(v.x1 - v.x0, maxTx);
    if (!this.view) {
      v.x0 = Math.floor(v.x0 / xstep + 1e-9) * xstep;
      v.x1 = Math.ceil(v.x1 / xstep - 1e-9) * xstep;
    }
    const xticks = niceTicks(v.x0, v.x1, maxTx, xstep);
    const xMaxAbs = Math.max(Math.abs(v.x0), Math.abs(v.x1));
    this.cur = v;
    const X = (x: number) => plot.x + ((x - v.x0) / (v.x1 - v.x0)) * plot.w;
    const Y = (y: number) => plot.y + plot.h - ((y - v.y0) / (v.y1 - v.y0)) * plot.h;

    // Titles
    this.setFont(ctx, 12.5);
    ctx.fillStyle = t.ink2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.opts.yTitle, padL, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(this.opts.xTitle, plot.x + plot.w / 2, H - 2);
    // Grid + ticks
    ctx.fillStyle = t.grid;
    for (const tv of yticks) ctx.fillRect(plot.x, Math.round(Y(tv)), plot.w, 1);
    for (const tv of xticks) ctx.fillRect(Math.round(X(tv)), plot.y, 1, plot.h);
    ctx.fillStyle = t.axis;
    ctx.fillRect(plot.x, Math.round(plot.y + plot.h), plot.w, 1);
    this.setFont(ctx, 12, true);
    ctx.fillStyle = t.ink2;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const tv of yticks) ctx.fillText(formatTick(tv, ystep, yMaxAbs), padL - 8, Y(tv));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    let lastRight = -Infinity;
    for (const tv of xticks) {
      const label = formatTick(tv, xstep, xMaxAbs);
      const px = X(tv);
      const w2 = ctx.measureText(label).width / 2;
      if (px - w2 < lastRight + 6) continue;
      ctx.fillText(label, px, plot.y + plot.h + 5);
      lastRight = px + w2;
    }

    // Points: binned by colour; dense data gets smaller marks and a thinner ring.
    const dense = idx.length > 1500;
    const r = dense ? 2.5 : 4;
    const ring = dense ? 1 : 2;
    const bins = 24;
    const binPts: number[][] = Array.from({ length: bins }, () => []);
    const px = new Float32Array(idx.length);
    const py = new Float32Array(idx.length);
    let k = 0;
    for (const i of idx) {
      const sx = X(d.x[i] * xsk);
      const sy = Y(d.y[i] * ysk);
      px[k] = sx;
      py[k] = sy;
      const cb = hasC ? Math.min(bins - 1, Math.floor(((d.c![i] * csk - c0) / (c1 - c0)) * bins)) : bins - 1;
      binPts[Math.max(0, cb)].push(k);
      k++;
    }
    this.pts = { px, py, idx, n: idx.length };
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x - r - ring, plot.y - r - ring, plot.w + 2 * (r + ring), plot.h + 2 * (r + ring));
    ctx.clip();
    for (let b = 0; b < bins; b++) {
      const list = binPts[b];
      if (!list.length) continue;
      // ring pass
      ctx.fillStyle = t.surface;
      ctx.beginPath();
      for (const j of list) {
        ctx.moveTo(px[j] + r + ring, py[j]);
        ctx.arc(px[j], py[j], r + ring, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.fillStyle = hasC ? rampColor(t.seq, (b + 0.5) / bins) : t.series[0];
      ctx.beginPath();
      for (const j of list) {
        ctx.moveTo(px[j] + r, py[j]);
        ctx.arc(px[j], py[j], r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.restore();
    if (hasC) this.colorBar(ctx, { x: plot.x + plot.w + 16, y: plot.y, w: 10, h: plot.h }, c0, c1, this.opts.cTitle ?? '');
    this.colorRange = hasC ? [c0, c1] : null;
  }

  private colorRange: [number, number] | null = null;

  protected drawOverlay(o: CanvasRenderingContext2D): void {
    const t = this.theme;
    if (this.box) {
      const b = this.box;
      o.fillStyle = withAlpha(t.ink, 0.08);
      o.strokeStyle = withAlpha(t.ink, 0.5);
      o.lineWidth = 1;
      const x = Math.min(b.ax, b.bx), y = Math.min(b.ay, b.by);
      o.fillRect(x, y, Math.abs(b.bx - b.ax), Math.abs(b.by - b.ay));
      o.strokeRect(x + 0.5, y + 0.5, Math.abs(b.bx - b.ax), Math.abs(b.by - b.ay));
    }
    const d = this.data;
    const h = this.hoverI;
    if (!d || h < 0 || h >= this.pts.n) {
      this.hideTip();
      return;
    }
    const i = this.pts.idx[h];
    const sx = this.pts.px[h];
    const sy = this.pts.py[h];
    const cv = d.c ? d.c[i] * (d.cScale ?? 1) : NaN;
    const color = d.c && this.colorRange ? rampColor(t.seq, (cv - this.colorRange[0]) / (this.colorRange[1] - this.colorRange[0])) : t.series[0];
    o.strokeStyle = t.ink;
    o.lineWidth = 2;
    o.beginPath();
    o.arc(sx, sy, 7, 0, Math.PI * 2);
    o.stroke();
    this.dot(o, sx, sy, 4, color);
    const rows: TooltipRow[] = [
      { value: formatValue(d.x[i] * (d.xScale ?? 1)), name: this.opts.xTitle },
      { value: formatValue(d.y[i] * (d.yScale ?? 1)), name: this.opts.yTitle },
    ];
    if (d.c && this.opts.cTitle) rows.push({ color, key: 'dot', value: formatValue(cv), name: this.opts.cTitle });
    const head = d.t ? `t = ${formatValue(d.t[i])} s` : `sample ${i}`;
    const at = this.hoverAt ?? { x: sx, y: sy };
    this.showTip(at.x, at.y, head, rows);
    if (!this.hoverAt) this.announce(`${head}. ${rows.map((r) => `${r.name} ${r.value}`).join('; ')}`);
  }

  tableData(maxRows = 60): TableData {
    const d = this.data;
    const headers = [this.opts.xTitle, this.opts.yTitle];
    if (d?.c && this.opts.cTitle) headers.push(this.opts.cTitle);
    if (d?.t) headers.unshift('Time [s]');
    const rows: string[][] = [];
    if (d) {
      const { idx } = this.selection();
      const step = Math.max(1, Math.ceil(idx.length / maxRows));
      for (let k = 0; k < idx.length; k += step) {
        const i = idx[k];
        const row = [formatValue(d.x[i] * (d.xScale ?? 1)), formatValue(d.y[i] * (d.yScale ?? 1))];
        if (d.c && this.opts.cTitle) row.push(formatValue(d.c[i] * (d.cScale ?? 1)));
        if (d.t) row.unshift(formatValue(d.t[i]));
        rows.push(row);
      }
    }
    return { caption: `${this.opts.yTitle} versus ${this.opts.xTitle} (${rows.length} sampled points)`, headers, rows };
  }
}

// ───────────────────────────── XYPathPlot (equal aspect) ─────────────────────────────

export interface PathData {
  x: Num;
  y: Num;
  c?: Num;
  t?: Num;
  /** Multiplier for x and y (e.g. 1e-3 for m → km). */
  scale?: number;
  cScale?: number;
  /** Inclusive index range drawn in colour; the rest of the path is drawn as dim context. */
  highlight?: [number, number] | null;
}

export interface PathOptions {
  xTitle: string;
  yTitle: string;
  cTitle?: string;
  ariaLabel: string;
  startLabel?: string;
  endLabel?: string;
}

export class XYPathPlot extends PlotBase {
  private data: PathData | null = null;
  private view: View | null = null;
  private plot: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private map = { ox: 0, oy: 0, k: 1, x0: 0, y0: 0 };
  private verts: { px: Float32Array; py: Float32Array; idx: Int32Array; n: number } = {
    px: new Float32Array(0),
    py: new Float32Array(0),
    idx: new Int32Array(0),
    n: 0,
  };
  private hoverI = -1;
  private hoverAt: { x: number; y: number } | null = null;
  private box: { ax: number; ay: number; bx: number; by: number } | null = null;
  private colorRange: [number, number] | null = null;

  constructor(host: HTMLElement, private readonly opts: PathOptions) {
    super(host, opts.ariaLabel);
    this.bind();
  }

  setData(d: PathData | null): void {
    this.data = d;
    this.hoverI = -1;
    this.render();
  }

  resetZoom(): void {
    this.view = null;
    this.render();
  }

  private bind(): void {
    const wrap = this.wrap;
    wrap.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const { x, y } = this.localXY(e);
      if (!inRect(this.plot, x, y)) return;
      this.box = { ax: x, ay: y, bx: x, by: y };
      wrap.setPointerCapture(e.pointerId);
    });
    wrap.addEventListener('pointermove', (e) => {
      const { x, y } = this.localXY(e);
      if (this.box) {
        this.box.bx = clampN(x, this.plot.x, this.plot.x + this.plot.w);
        this.box.by = clampN(y, this.plot.y, this.plot.y + this.plot.h);
        this.renderOverlay();
        return;
      }
      this.hoverAt = { x, y };
      this.hoverI = this.nearest(x, y, 24);
      this.renderOverlay();
    });
    wrap.addEventListener('pointerup', (e) => {
      const b = this.box;
      this.box = null;
      if (wrap.hasPointerCapture(e.pointerId)) wrap.releasePointerCapture(e.pointerId);
      if (b && Math.abs(b.bx - b.ax) > 6 && Math.abs(b.by - b.ay) > 6) {
        const a = this.toData(Math.min(b.ax, b.bx), Math.max(b.ay, b.by));
        const c = this.toData(Math.max(b.ax, b.bx), Math.min(b.ay, b.by));
        this.view = { x0: a.x, x1: c.x, y0: a.y, y1: c.y };
        this.render();
      } else this.renderOverlay();
    });
    wrap.addEventListener('pointerleave', () => {
      this.hoverI = -1;
      this.hoverAt = null;
      this.renderOverlay();
    });
    wrap.addEventListener('dblclick', () => this.resetZoom());
    wrap.addEventListener('keydown', (e) => {
      const n = this.verts.n;
      if (!n) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const step = e.shiftKey ? Math.max(1, Math.round(n / 20)) : 1;
        const cur = this.hoverI < 0 ? 0 : this.hoverI;
        this.hoverI = Math.max(0, Math.min(n - 1, cur + (e.key === 'ArrowRight' ? step : -step)));
        this.hoverAt = null;
        this.renderOverlay();
        e.preventDefault();
      } else if (e.key === 'Escape' || e.key === '0') {
        this.resetZoom();
        e.preventDefault();
      }
    });
    wrap.addEventListener('blur', () => {
      this.hoverI = -1;
      this.renderOverlay();
    });
  }

  private toData(px: number, py: number): { x: number; y: number } {
    const m = this.map;
    return { x: m.x0 + (px - m.ox) / m.k, y: m.y0 + (m.oy - py) / m.k };
  }

  private nearest(x: number, y: number, maxDist: number): number {
    const { px, py, n } = this.verts;
    let best = -1;
    let bd = maxDist * maxDist;
    for (let i = 0; i < n; i++) {
      const dx = px[i] - x;
      const dy = py[i] - y;
      const dd = dx * dx + dy * dy;
      if (dd <= bd) {
        bd = dd;
        best = i;
      }
    }
    return best;
  }

  protected draw(ctx: CanvasRenderingContext2D): void {
    const t = this.theme;
    const d = this.data;
    const W = this.w;
    const H = this.h;
    const n = d ? Math.min(d.x.length, d.y.length) : 0;
    const s = d?.scale ?? 1;
    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    if (d)
      for (let i = 0; i < n; i++) {
        const xv = d.x[i] * s;
        const yv = d.y[i] * s;
        if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
        if (xv < bx0) bx0 = xv;
        if (xv > bx1) bx1 = xv;
        if (yv < by0) by0 = yv;
        if (yv > by1) by1 = yv;
      }
    if (!d || bx0 > bx1) {
      this.verts.n = 0;
      this.setFont(ctx, 13);
      ctx.fillStyle = t.ink2;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No data', W / 2, H / 2);
      return;
    }
    const hl = d.highlight ?? null;
    const ha = hl ? Math.max(0, hl[0]) : 0;
    const hb = hl ? Math.min(n - 1, hl[1]) : n - 1;
    // Colour range over the highlighted part
    let c0 = Infinity, c1 = -Infinity;
    const csk = d.cScale ?? 1;
    if (d.c)
      for (let i = ha; i <= hb; i++) {
        const cv = d.c[i] * csk;
        if (cv < c0) c0 = cv;
        if (cv > c1) c1 = cv;
      }
    const hasC = !!d.c && c0 <= c1;
    if (hasC && c1 === c0) c1 = c0 + 1;
    this.colorRange = hasC ? [c0, c1] : null;

    const padL = 52;
    const padR = hasC ? this.colorBarWidth(ctx, c0, c1, H - 68) : 14;
    const plot: Rect = { x: padL, y: 26, w: Math.max(10, W - padL - padR), h: Math.max(10, H - 26 - 42) };
    this.plot = plot;
    let v: View = this.view ?? { x0: bx0, x1: bx1, y0: by0, y1: by1 };
    // Pad and enforce a minimum span
    const span = Math.max(v.x1 - v.x0, v.y1 - v.y0, 1e-6);
    if (!this.view) {
      const pad = span * 0.06;
      v = { x0: v.x0 - pad, x1: v.x1 + pad, y0: v.y0 - pad, y1: v.y1 + pad };
    }
    const k = Math.min(plot.w / (v.x1 - v.x0 || 1), plot.h / (v.y1 - v.y0 || 1));
    const cx = (v.x0 + v.x1) / 2;
    const cy = (v.y0 + v.y1) / 2;
    const ox = plot.x + plot.w / 2;
    const oy = plot.y + plot.h / 2;
    this.map = { ox, oy, k, x0: cx, y0: cy };
    const X = (x: number) => ox + (x - cx) * k;
    const Y = (y: number) => oy - (y - cy) * k;
    // Visible data window
    const vx0 = cx - plot.w / 2 / k, vx1 = cx + plot.w / 2 / k;
    const vy0 = cy - plot.h / 2 / k, vy1 = cy + plot.h / 2 / k;
    // One step for both axes keeps grid cells square; take the finer of the two so the shorter
    // axis still gets several ticks (colliding x labels are skipped when drawn).
    let step = Math.min(
      niceStep(vx1 - vx0, Math.max(2, Math.floor(plot.w / 70))),
      niceStep(vy1 - vy0, Math.max(3, Math.floor(plot.h / 45))),
    );
    while ((vx1 - vx0) / step > plot.w / 28 || (vy1 - vy0) / step > plot.h / 18) step = nextNiceStep(step);
    const xt = niceTicks(vx0, vx1, 0, step);
    const yt = niceTicks(vy0, vy1, 0, step);
    const maxAbs = Math.max(Math.abs(vx0), Math.abs(vx1), Math.abs(vy0), Math.abs(vy1));

    // Titles, grid, ticks
    this.setFont(ctx, 12.5);
    ctx.fillStyle = t.ink2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.opts.yTitle, padL, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(this.opts.xTitle, plot.x + plot.w / 2, H - 2);
    ctx.fillStyle = t.grid;
    for (const tv of xt) ctx.fillRect(Math.round(X(tv)), plot.y, 1, plot.h);
    for (const tv of yt) ctx.fillRect(plot.x, Math.round(Y(tv)), plot.w, 1);
    ctx.fillStyle = t.axis;
    ctx.fillRect(plot.x, Math.round(plot.y + plot.h), plot.w, 1);
    this.setFont(ctx, 12, true);
    ctx.fillStyle = t.ink2;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const tv of yt) ctx.fillText(formatTick(tv, step, maxAbs), padL - 8, Y(tv));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    let lastRight = -Infinity;
    for (const tv of xt) {
      const label = formatTick(tv, step, maxAbs);
      const px = X(tv);
      const w2 = ctx.measureText(label).width / 2;
      if (px - w2 < lastRight + 6) continue;
      ctx.fillText(label, px, plot.y + plot.h + 5);
      lastRight = px + w2;
    }

    // Vertex decimation (uniform stride, ends kept)
    const maxV = 5000;
    const strideAll = Math.max(1, Math.ceil(n / maxV));
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x, plot.y, plot.w, plot.h);
    ctx.clip();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // Context: whole path, dim, when a sub-range is highlighted
    if (hl && (ha > 0 || hb < n - 1)) {
      ctx.strokeStyle = withAlpha(t.ink2, 0.35);
      ctx.lineWidth = 1.5;
      this.strokePlain(ctx, d, 0, n - 1, strideAll, X, Y);
    }
    // Highlighted part, coloured by c
    const cnt = hb - ha + 1;
    const stride = Math.max(1, Math.ceil(cnt / maxV));
    const idx: number[] = [];
    for (let i = ha; i <= hb; i += stride) idx.push(i);
    if (idx[idx.length - 1] !== hb) idx.push(hb);
    const px = new Float32Array(idx.length);
    const py = new Float32Array(idx.length);
    idx.forEach((i, j) => {
      px[j] = X(d.x[i] * s);
      py[j] = Y(d.y[i] * s);
    });
    this.verts = { px, py, idx: Int32Array.from(idx), n: idx.length };
    ctx.lineWidth = 2;
    if (!hasC) {
      ctx.strokeStyle = t.series[0];
      this.strokePlain(ctx, d, ha, hb, stride, X, Y);
    } else {
      const bins = 32;
      let curBin = -1;
      let pen = false;
      ctx.beginPath();
      for (let j = 1; j < idx.length; j++) {
        const i0 = idx[j - 1];
        const i1 = idx[j];
        const ok = Number.isFinite(px[j - 1]) && Number.isFinite(py[j - 1]) && Number.isFinite(px[j]) && Number.isFinite(py[j]);
        if (!ok) {
          pen = false;
          continue;
        }
        const cv = 0.5 * (d.c![i0] + d.c![i1]) * csk;
        const b = Math.max(0, Math.min(bins - 1, Math.floor(((cv - c0) / (c1 - c0)) * bins)));
        if (b !== curBin) {
          if (curBin >= 0) ctx.stroke();
          ctx.strokeStyle = rampColor(t.seq, (b + 0.5) / bins);
          ctx.beginPath();
          ctx.moveTo(px[j - 1], py[j - 1]);
          curBin = b;
          pen = true;
        } else if (!pen) {
          ctx.moveTo(px[j - 1], py[j - 1]);
          pen = true;
        }
        ctx.lineTo(px[j], py[j]);
      }
      if (curBin >= 0) ctx.stroke();
    }
    ctx.restore();
    // Start / end markers with labels
    const fi = idx.findIndex((_, j) => Number.isFinite(px[j]) && Number.isFinite(py[j]));
    let li = -1;
    for (let j = idx.length - 1; j >= 0; j--) if (Number.isFinite(px[j]) && Number.isFinite(py[j])) { li = j; break; }
    const colorAt = (j: number) => (hasC ? rampColor(t.seq, (d.c![idx[j]] * csk - c0) / (c1 - c0)) : t.series[0]);
    this.setFont(ctx, 12);
    ctx.textBaseline = 'middle';
    const mark = (j: number, label: string, square: boolean) => {
      if (j < 0 || !inRect(plot, px[j], py[j])) return;
      if (square) {
        ctx.fillStyle = t.surface;
        ctx.fillRect(px[j] - 6, py[j] - 6, 12, 12);
        ctx.fillStyle = colorAt(j);
        ctx.fillRect(px[j] - 4, py[j] - 4, 8, 8);
      } else this.dot(ctx, px[j], py[j], 4, colorAt(j));
      ctx.fillStyle = t.ink;
      const right = px[j] + 10 + ctx.measureText(label).width < plot.x + plot.w;
      ctx.textAlign = right ? 'left' : 'right';
      ctx.fillText(label, px[j] + (right ? 10 : -10), py[j]);
    };
    if (li >= 0) mark(li, this.opts.endLabel ?? 'End', true);
    if (fi >= 0 && fi !== li) mark(fi, this.opts.startLabel ?? 'Start', false);
    if (hasC) this.colorBar(ctx, { x: plot.x + plot.w + 16, y: plot.y, w: 10, h: plot.h }, c0, c1, this.opts.cTitle ?? '');
  }

  private strokePlain(
    ctx: CanvasRenderingContext2D,
    d: PathData,
    a: number,
    b: number,
    stride: number,
    X: (v: number) => number,
    Y: (v: number) => number,
  ): void {
    const s = d.scale ?? 1;
    ctx.beginPath();
    let pen = false;
    const visit = (i: number) => {
      const xv = d.x[i] * s;
      const yv = d.y[i] * s;
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) pen = false;
      else if (pen) ctx.lineTo(X(xv), Y(yv));
      else {
        ctx.moveTo(X(xv), Y(yv));
        pen = true;
      }
    };
    let last = -1;
    for (let i = a; i <= b; i += stride) {
      visit(i);
      last = i;
    }
    if (last !== b && b >= a) visit(b);
    ctx.stroke();
  }

  protected drawOverlay(o: CanvasRenderingContext2D): void {
    const t = this.theme;
    if (this.box) {
      const b = this.box;
      o.fillStyle = withAlpha(t.ink, 0.08);
      o.strokeStyle = withAlpha(t.ink, 0.5);
      o.lineWidth = 1;
      const x = Math.min(b.ax, b.bx), y = Math.min(b.ay, b.by);
      o.fillRect(x, y, Math.abs(b.bx - b.ax), Math.abs(b.by - b.ay));
      o.strokeRect(x + 0.5, y + 0.5, Math.abs(b.bx - b.ax), Math.abs(b.by - b.ay));
    }
    const d = this.data;
    const h = this.hoverI;
    if (!d || h < 0 || h >= this.verts.n) {
      this.hideTip();
      return;
    }
    const i = this.verts.idx[h];
    const sx = this.verts.px[h];
    const sy = this.verts.py[h];
    const s = d.scale ?? 1;
    const cv = d.c ? d.c[i] * (d.cScale ?? 1) : NaN;
    const color = this.colorRange ? rampColor(t.seq, (cv - this.colorRange[0]) / (this.colorRange[1] - this.colorRange[0])) : t.series[0];
    o.strokeStyle = t.ink;
    o.lineWidth = 2;
    o.beginPath();
    o.arc(sx, sy, 7, 0, Math.PI * 2);
    o.stroke();
    this.dot(o, sx, sy, 4, color);
    const rows: TooltipRow[] = [
      { value: formatValue(d.x[i] * s), name: this.opts.xTitle },
      { value: formatValue(d.y[i] * s), name: this.opts.yTitle },
    ];
    if (d.c && this.opts.cTitle) rows.push({ color, key: 'dot', value: formatValue(cv), name: this.opts.cTitle });
    const head = d.t ? `t = ${formatValue(d.t[i])} s` : `point ${i}`;
    const at = this.hoverAt ?? { x: sx, y: sy };
    this.showTip(at.x, at.y, head, rows);
    if (!this.hoverAt) this.announce(`${head}. ${rows.map((r) => `${r.name} ${r.value}`).join('; ')}`);
  }

  tableData(maxRows = 60): TableData {
    const d = this.data;
    const headers = [this.opts.xTitle, this.opts.yTitle];
    if (d?.c && this.opts.cTitle) headers.push(this.opts.cTitle);
    if (d?.t) headers.unshift('Time [s]');
    const rows: string[][] = [];
    if (d) {
      const n = Math.min(d.x.length, d.y.length);
      const a = d.highlight ? Math.max(0, d.highlight[0]) : 0;
      const b = d.highlight ? Math.min(n - 1, d.highlight[1]) : n - 1;
      const step = Math.max(1, Math.ceil((b - a + 1) / maxRows));
      const s = d.scale ?? 1;
      for (let i = a; i <= b; i += step) {
        const row = [formatValue(d.x[i] * s), formatValue(d.y[i] * s)];
        if (d.c && this.opts.cTitle) row.push(formatValue(d.c[i] * (d.cScale ?? 1)));
        if (d.t) row.unshift(formatValue(d.t[i]));
        rows.push(row);
      }
    }
    return { caption: `${this.opts.yTitle} versus ${this.opts.xTitle} (${rows.length} sampled points)`, headers, rows };
  }
}

// ───────────────────────────── small helpers ─────────────────────────────

function inRect(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

function clampN(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
