/**
 * Vertical speed indicator, round dial, design box 200×200. Logarithmic (non-linear) scale:
 * angle = ±165° · ln(1 + |v|/v0) / ln(1 + vmax/v0), zero at 9 o'clock, climb clockwise.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import { MS_TO_FPM, fmt } from '../core/units';
import { CanvasInstrument, D2R, dialBezel, font, needle, palette, polar, readoutBox, signed, text, tick } from './common';

export type VsiUnit = 'ms' | 'fpm';

const CX = 100;
const CY = 100;
const SWEEP = 165;

interface VsiScale {
  v0: number;
  vmax: number;
  labels: number[];
  minors: number[];
  labelText: (v: number) => string;
  unitText: string;
}

const SCALES: Record<VsiUnit, VsiScale> = {
  ms: {
    v0: 5,
    vmax: 300,
    labels: [0, 5, 10, 20, 50, 100, 200],
    minors: [1, 2, 3, 4, 7.5, 15, 30, 40, 75, 150, 250, 300],
    labelText: (v) => String(v),
    unitText: 'm/s',
  },
  fpm: {
    v0: 1000,
    vmax: 60000,
    labels: [0, 1000, 2000, 4000, 10000, 20000, 40000],
    minors: [250, 500, 750, 1500, 3000, 6000, 8000, 15000, 30000, 50000, 60000],
    labelText: (v) => String(v / 1000),
    unitText: 'ft/min ×1000',
  },
};

function angleFor(v: number, sc: VsiScale): number {
  const f = Math.log(1 + Math.min(Math.abs(v), sc.vmax) / sc.v0) / Math.log(1 + sc.vmax / sc.v0);
  return (-90 + Math.sign(v) * SWEEP * f) * D2R;
}

function faceVsi(ctx: CanvasRenderingContext2D, unit: VsiUnit): void {
  const p = palette();
  const sc = SCALES[unit];
  dialBezel(ctx, CX, CY);
  for (const v of sc.minors) for (const sg of [-1, 1]) tick(ctx, CX, CY, 79, 85, angleFor(sg * v, sc), 1.2, p.muted);
  ctx.font = font(600, 13, true);
  ctx.fillStyle = p.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const v of sc.labels) {
    for (const sg of v === 0 ? [1] : [-1, 1]) {
      const a = angleFor(sg * v, sc);
      tick(ctx, CX, CY, 72, 85, a, 2.2, p.text);
      const [x, y] = polar(CX, CY, 60, a);
      ctx.fillText(sc.labelText(v), x, y);
    }
  }
  text(ctx, 'UP', 62, 70, font(600, 9), p.faint);
  text(ctx, 'DN', 62, 131, font(600, 9), p.faint);
  text(ctx, 'VS', 140, 81, font(500, 9.5), p.muted);
  text(ctx, sc.unitText, 140, 120, font(500, unit === 'fpm' ? 7.5 : 9), p.muted);
}

function dynamicVsi(ctx: CanvasRenderingContext2D, s: SimSnapshot, unit: VsiUnit): void {
  const p = palette();
  const sc = SCALES[unit];
  const v = unit === 'fpm' ? s.verticalSpeed * MS_TO_FPM : s.verticalSpeed;
  const txt = unit === 'fpm' ? signed(Math.round(v / 10) * 10, 0) : Math.abs(v) < 100 ? signed(v, 1) : signed(v, 0);
  readoutBox(ctx, 140, 100, 52, 19, txt, { size: 12 });
  needle(ctx, CX, CY, angleFor(v, sc), 80, 14, 6.5, p.pointer);
}

export class VerticalSpeedIndicator extends CanvasInstrument {
  private unit: VsiUnit;

  constructor(host: HTMLElement, unit: VsiUnit = 'ms') {
    super(host, 200, 200, 'Vertical speed indicator');
    this.unit = unit;
  }

  setUnit(unit: VsiUnit): void {
    if (unit === this.unit) return;
    this.unit = unit;
    this.invalidate();
  }

  protected override drawFace(ctx: CanvasRenderingContext2D): void {
    faceVsi(ctx, this.unit ?? 'ms');
  }

  protected drawDynamic(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    dynamicVsi(ctx, s, this.unit);
  }

  protected override describe(s: SimSnapshot): string {
    return this.unit === 'fpm'
      ? `Vertical speed ${fmt(s.verticalSpeed * MS_TO_FPM, 0)} feet per minute`
      : `Vertical speed ${fmt(s.verticalSpeed, 1)} metres per second`;
  }
}

export function paintVsi(ctx: CanvasRenderingContext2D, s: SimSnapshot, unit: VsiUnit = 'ms'): void {
  faceVsi(ctx, unit);
  dynamicVsi(ctx, s, unit);
}
