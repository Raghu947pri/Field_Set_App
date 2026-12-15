/**
 * MODULE 8 — COCKPIT INSTRUMENTATION: shared canvas infrastructure.
 *
 * Every instrument draws in a fixed "design" coordinate box (e.g. 200×200 for round dials)
 * that is uniformly scaled to fit its host element. Static artwork (dial faces, scales) is
 * rendered once into an offscreen canvas at device resolution and blitted each frame; only
 * needles, tapes and readouts are drawn per frame.
 *
 * Instruments read exclusively from `SimSnapshot`.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import { fmt } from '../core/units';

// ───────────────────────────── Palette ─────────────────────────────

export interface Palette {
  bg: string;
  panel: string;
  face: string;
  line: string;
  line2: string;
  text: string;
  muted: string;
  faint: string;
  accent: string;
  accent2: string;
  ok: string;
  caution: string;
  warning: string;
  hud: string;
  bug: string;
  pointer: string;
  skyTop: string;
  skyHorizon: string;
  groundHorizon: string;
  groundBottom: string;
  fontUi: string;
  fontMono: string;
}

const FALLBACK: Palette = {
  bg: '#0a0d11',
  panel: '#131a21',
  face: '#080b0e',
  line: '#24303b',
  line2: '#33424f',
  text: '#e3e9ef',
  muted: '#8d9aa7',
  faint: '#5d6a76',
  accent: '#46c2e8',
  accent2: '#7d8cf0',
  ok: '#4fbf7a',
  caution: '#e8b33f',
  warning: '#ec5b4f',
  hud: '#6fe39a',
  bug: '#f08bb8',
  pointer: '#f4f7fa',
  skyTop: '#123a63',
  skyHorizon: '#2f78b4',
  groundHorizon: '#7a5531',
  groundBottom: '#3e2a17',
  fontUi: '"IBM Plex Sans", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  fontMono: '"IBM Plex Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace',
};

let cachedPalette: Palette | null = null;

/** Resolve the theme tokens (src/styles/theme.css) once; falls back to built-in defaults. */
export function palette(): Palette {
  if (cachedPalette) return cachedPalette;
  let cs: CSSStyleDeclaration | null = null;
  try {
    cs = typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  } catch {
    cs = null;
  }
  const v = (name: string, fb: string): string => {
    const x = cs ? cs.getPropertyValue(name).trim() : '';
    return x || fb;
  };
  cachedPalette = {
    ...FALLBACK,
    bg: v('--bg-0', FALLBACK.bg),
    panel: v('--panel', FALLBACK.panel),
    line: v('--line', FALLBACK.line),
    line2: v('--line-2', FALLBACK.line2),
    text: v('--text', FALLBACK.text),
    muted: v('--muted', FALLBACK.muted),
    faint: v('--faint', FALLBACK.faint),
    accent: v('--accent', FALLBACK.accent),
    accent2: v('--accent-2', FALLBACK.accent2),
    ok: v('--ok', FALLBACK.ok),
    caution: v('--caution', FALLBACK.caution),
    warning: v('--warning', FALLBACK.warning),
    hud: v('--hud', FALLBACK.hud),
    bug: v('--series-6', FALLBACK.bug),
    fontUi: v('--font-ui', FALLBACK.fontUi),
    fontMono: v('--font-mono', FALLBACK.fontMono),
  };
  return cachedPalette;
}

/** Forget resolved tokens (call after the theme stylesheet changes). */
export function resetPalette(): void {
  cachedPalette = null;
}

export function font(weight: number, sizePx: number, mono = false): string {
  const p = palette();
  return `${weight} ${sizePx}px ${mono ? p.fontMono : p.fontUi}`;
}

/** `#rrggbb` → `rgba(r,g,b,a)`; other colour syntaxes are returned unchanged. */
export function withAlpha(color: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// ───────────────────────────── Formatting ─────────────────────────────

export const R2D = 180 / Math.PI;
export const D2R = Math.PI / 180;

/** Fixed decimals with a leading + for positive values and a true minus sign for negatives. */
export function signed(x: number, decimals = 0): string {
  const s = fmt(x, decimals);
  if (s === '—') return s;
  return Number(x.toFixed(decimals)) > 0 ? '+' + s : s;
}

/** Integer with space-grouped thousands (monospace friendly) and a true minus sign. */
export function grouped(x: number): string {
  if (!Number.isFinite(x)) return '—';
  const n = Math.round(x);
  const body = Math.abs(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return n < 0 ? '−' + body : body;
}

/** Three-digit heading 000–359. */
export function hdg3(rad: number): string {
  let d = Math.round(rad * R2D) % 360;
  if (d < 0) d += 360;
  return d.toString().padStart(3, '0');
}

export function wrapDeg180(d: number): number {
  let x = d % 360;
  if (x > 180) x -= 360;
  else if (x <= -180) x += 360;
  return x;
}

// ───────────────────────────── Geometry helpers ─────────────────────────────

/** Point at radius r and angle a (rad, clockwise from 12 o'clock) around (cx, cy). */
export function polar(cx: number, cy: number, r: number, a: number): [number, number] {
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)];
}

/** Canvas arc angle from a clockwise-from-12-o'clock angle. */
export const arcAngle = (a: number): number => a - Math.PI / 2;

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

export function tick(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r1: number,
  r2: number,
  a: number,
  width: number,
  color: string,
): void {
  const [x1, y1] = polar(cx, cy, r1, a);
  const [x2, y2] = polar(cx, cy, r2, a);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

/** Coloured band along a circle between angles a0 → a1 (clockwise-from-12 convention). */
export function arcBand(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  width: number,
  a0: number,
  a1: number,
  color: string,
): void {
  if (a1 <= a0) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.arc(cx, cy, r, arcAngle(a0), arcAngle(a1));
  ctx.stroke();
}

/** Tapered needle with hub. */
export function needle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  a: number,
  len: number,
  tail: number,
  baseW: number,
  color: string,
  hubR = 6,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(a);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.moveTo(1.2, -len + 1.5);
  ctx.lineTo(baseW / 2 + 1.2, 1.5);
  ctx.lineTo(baseW / 3 + 1.2, tail + 1.5);
  ctx.lineTo(-baseW / 3 + 1.2, tail + 1.5);
  ctx.lineTo(-baseW / 2 + 1.2, 1.5);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -len);
  ctx.lineTo(baseW / 2, 0);
  ctx.lineTo(baseW / 3, tail);
  ctx.lineTo(-baseW / 3, tail);
  ctx.lineTo(-baseW / 2, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#20282f';
  ctx.beginPath();
  ctx.arc(cx, cy, hubR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = palette().line2;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** Standard round bezel used by all dial instruments (design 200×200). */
export function dialBezel(ctx: CanvasRenderingContext2D, cx = 100, cy = 100, r = 96): void {
  const p = palette();
  const g = ctx.createRadialGradient(cx, cy - r * 0.4, r * 0.1, cx, cy, r);
  g.addColorStop(0, '#11171d');
  g.addColorStop(1, p.face);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = p.line2;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = withAlpha(p.text, 0.06);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 3, 0, Math.PI * 2);
  ctx.stroke();
}

export function text(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  f: string,
  color: string,
  align: CanvasTextAlign = 'center',
  baseline: CanvasTextBaseline = 'middle',
): void {
  ctx.font = f;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(s, x, y);
}

/** Boxed digital readout. */
export function readoutBox(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  value: string,
  opts: { color?: string; border?: string; size?: number; align?: CanvasTextAlign; fill?: string } = {},
): void {
  const p = palette();
  roundRectPath(ctx, cx - w / 2, cy - h / 2, w, h, 3);
  ctx.fillStyle = opts.fill ?? '#030506';
  ctx.fill();
  ctx.strokeStyle = opts.border ?? p.line2;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  const align = opts.align ?? 'center';
  const tx = align === 'right' ? cx + w / 2 - 5 : align === 'left' ? cx - w / 2 + 5 : cx;
  text(ctx, value, tx, cy + 0.5, font(600, opts.size ?? 16, true), opts.color ?? p.text, align);
}

/** Piecewise-linear value→angle map (angles in degrees, clockwise from 12 o'clock). */
export function piecewise(points: readonly (readonly [number, number])[]): (v: number) => number {
  return (v: number) => {
    const n = points.length;
    if (v <= points[0][0]) return points[0][1] * D2R;
    if (v >= points[n - 1][0]) return points[n - 1][1] * D2R;
    for (let i = 1; i < n; i++) {
      if (v <= points[i][0]) {
        const [x0, a0] = points[i - 1];
        const [x1, a1] = points[i];
        return (a0 + ((v - x0) / (x1 - x0)) * (a1 - a0)) * D2R;
      }
    }
    return points[n - 1][1] * D2R;
  };
}

/** Blink phase helper (UI-only timing, not simulation time). */
export function blinkOn(periodMs = 500): boolean {
  const t = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return Math.floor(t / periodMs) % 2 === 0;
}

// ───────────────────────────── Base class ─────────────────────────────

type Painter = (ctx: CanvasRenderingContext2D) => void;

/**
 * Base class: owns a canvas inside a host element, keeps it DPR-crisp and sized to the host,
 * caches the static face/overlay, and repaints the dynamic layer on `update()`.
 */
export abstract class CanvasInstrument {
  readonly host: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  protected readonly ctx: CanvasRenderingContext2D;
  protected dpr = 1;
  protected cssW = 0;
  protected cssH = 0;
  /** design → CSS px scale and offsets of the letterboxed design box. */
  protected scale = 1;
  protected offX = 0;
  protected offY = 0;
  protected snapshot: SimSnapshot | null = null;
  private faceCache: HTMLCanvasElement | null = null;
  private overlayCache: HTMLCanvasElement | null = null;
  private ro: ResizeObserver | null = null;
  private lastAria = 0;
  private static readonly live = new Set<CanvasInstrument>();
  private static fontHook = false;

  protected constructor(
    host: HTMLElement,
    readonly designW: number,
    readonly designH: number,
    readonly title: string,
  ) {
    this.host = host;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'inst-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', title);
    host.appendChild(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(host);
    }
    CanvasInstrument.live.add(this);
    CanvasInstrument.installFontHook();
    // NOTE: no resize()/render() here — subclass fields are not initialised yet. The
    // ResizeObserver's initial callback (or an explicit resize() from the subclass) sizes it.
  }

  private static installFontHook(): void {
    if (CanvasInstrument.fontHook || typeof document === 'undefined' || !document.fonts) return;
    CanvasInstrument.fontHook = true;
    const refresh = (): void => {
      resetPalette();
      CanvasInstrument.live.forEach((i) => i.invalidate());
    };
    document.fonts.addEventListener('loadingdone', refresh);
    document.fonts.ready.then(refresh).catch(() => undefined);
  }

  /** Static artwork in design coordinates (cached). */
  protected drawFace(_ctx: CanvasRenderingContext2D): void {}
  /** Per-frame artwork in design coordinates, painted above the face. */
  protected abstract drawDynamic(ctx: CanvasRenderingContext2D, s: SimSnapshot): void;
  /** Optional static overlay (cached), painted above the dynamic layer. */
  protected hasOverlay = false;
  protected drawOverlay(_ctx: CanvasRenderingContext2D): void {}
  /** Optional per-frame artwork painted above the overlay. */
  protected drawPost(_ctx: CanvasRenderingContext2D, _s: SimSnapshot): void {}
  /** Short text summary for assistive technology (refreshed ≤ 1 Hz). */
  protected describe(_s: SimSnapshot): string {
    return this.title;
  }

  /** Paint the complete instrument (no caching) into any context, in design coordinates. */
  paint(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    this.drawFace(ctx);
    this.drawDynamic(ctx, s);
    if (this.hasOverlay) this.drawOverlay(ctx);
    this.drawPost(ctx, s);
  }

  resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    if (w === this.cssW && h === this.cssH && dpr === this.dpr && this.canvas.width > 0) return;
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.scale = Math.min(w / this.designW, h / this.designH);
    this.offX = (w - this.designW * this.scale) / 2;
    this.offY = (h - this.designH * this.scale) / 2;
    this.invalidate();
  }

  /** Drop cached artwork and repaint. */
  invalidate(): void {
    this.faceCache = null;
    this.overlayCache = null;
    this.render();
  }

  update(s: SimSnapshot): void {
    this.snapshot = s;
    this.render();
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (now - this.lastAria > 1000) {
      this.lastAria = now;
      this.canvas.setAttribute('aria-label', this.describe(s));
    }
  }

  protected render(): void {
    if (this.cssW < 2 || this.cssH < 2) return;
    const ctx = this.ctx;
    const k = this.scale * this.dpr;
    const ox = Math.round(this.offX * this.dpr);
    const oy = Math.round(this.offY * this.dpr);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.faceCache) this.faceCache = this.buildCache((c) => this.drawFace(c));
    ctx.drawImage(this.faceCache, ox, oy);
    if (this.snapshot) {
      ctx.setTransform(k, 0, 0, k, ox, oy);
      ctx.save();
      this.drawDynamic(ctx, this.snapshot);
      ctx.restore();
    }
    if (this.hasOverlay) {
      if (!this.overlayCache) this.overlayCache = this.buildCache((c) => this.drawOverlay(c));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.overlayCache, ox, oy);
    }
    if (this.snapshot) {
      ctx.setTransform(k, 0, 0, k, ox, oy);
      ctx.save();
      this.drawPost(ctx, this.snapshot);
      ctx.restore();
    }
  }

  private buildCache(painter: Painter): HTMLCanvasElement {
    const k = this.scale * this.dpr;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(this.designW * k));
    c.height = Math.max(1, Math.ceil(this.designH * k));
    const cx = c.getContext('2d');
    if (cx) {
      cx.setTransform(k, 0, 0, k, 0, 0);
      painter(cx);
    }
    return c;
  }

  dispose(): void {
    this.ro?.disconnect();
    this.ro = null;
    this.canvas.remove();
    CanvasInstrument.live.delete(this);
  }
}
