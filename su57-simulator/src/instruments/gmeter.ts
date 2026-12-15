/**
 * Accelerometer (normal load factor), round dial −4…+10 g, design box 200×200.
 * Current pointer, peak +/− memory markers, red limit radials from the active g limits.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import { fmt } from '../core/units';
import { CanvasInstrument, D2R, arcBand, dialBezel, font, needle, palette, polar, readoutBox, signed, text, tick } from './common';

const CX = 100;
const CY = 100;
const GMIN = -4;
const GMAX = 10;

const ang = (g: number): number => (-135 + ((Math.max(GMIN - 0.3, Math.min(GMAX + 0.3, g)) - GMIN) * 270) / (GMAX - GMIN)) * D2R;

function faceG(ctx: CanvasRenderingContext2D, limPos: number, limNeg: number): void {
  const p = palette();
  dialBezel(ctx, CX, CY);
  arcBand(ctx, CX, CY, 88.5, 4, ang(limPos), ang(GMAX), p.warning);
  arcBand(ctx, CX, CY, 88.5, 4, ang(GMIN), ang(limNeg), p.warning);
  arcBand(ctx, CX, CY, 88.5, 4, ang(Math.max(0, limPos - 1.5)), ang(limPos), p.caution);
  for (let g = GMIN; g <= GMAX + 1e-9; g += 0.5) {
    const major = Math.abs(g % 2) < 1e-9;
    const mid = !major && Math.abs(g % 1) < 1e-9;
    tick(ctx, CX, CY, major ? 72 : mid ? 77 : 80, 85, ang(g), major ? 2.2 : 1.2, major ? p.text : p.muted);
  }
  ctx.font = font(600, 14, true);
  ctx.fillStyle = p.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let g = GMIN; g <= GMAX; g += 2) {
    const [x, y] = polar(CX, CY, 60, ang(g));
    ctx.fillText(g < 0 ? '−' + Math.abs(g) : String(g), x, y);
  }
  tick(ctx, CX, CY, 70, 93, ang(limPos), 3, p.warning);
  tick(ctx, CX, CY, 70, 93, ang(limNeg), 3, p.warning);
  text(ctx, 'G', CX, 64, font(700, 13), p.muted);
  text(ctx, 'LOAD FACTOR nz', CX, 186, font(500, 7.5), p.faint);
}

function peakMarker(ctx: CanvasRenderingContext2D, g: number, color: string): void {
  const a = ang(g);
  const [x, y] = polar(CX, CY, 74, a);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(0, -9);
  ctx.lineTo(5, 3);
  ctx.lineTo(-5, 3);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

function dynamicG(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  const p = palette();
  peakMarker(ctx, s.gPeakPos, p.accent);
  peakMarker(ctx, s.gPeakNeg, p.accent2);
  const over = s.nz > s.gLimitPos || s.nz < s.gLimitNeg;
  readoutBox(ctx, CX, 134, 56, 21, fmt(s.nz, 1), { size: 15, color: over ? p.warning : p.text, border: over ? p.warning : undefined });
  text(ctx, `${signed(s.gPeakPos, 1)} / ${signed(s.gPeakNeg, 1)}`, CX, 156, font(500, 9.5, true), p.muted);
  needle(ctx, CX, CY, ang(s.nz), 80, 14, 6.5, over ? p.warning : p.pointer);
}

export class GMeter extends CanvasInstrument {
  private limPos = 9;
  private limNeg = -3;

  constructor(host: HTMLElement) {
    super(host, 200, 200, 'G meter');
  }

  override update(s: SimSnapshot): void {
    if (s.gLimitPos !== this.limPos || s.gLimitNeg !== this.limNeg) {
      this.limPos = s.gLimitPos;
      this.limNeg = s.gLimitNeg;
      this.snapshot = s;
      this.invalidate();
    }
    super.update(s);
  }

  protected override drawFace(ctx: CanvasRenderingContext2D): void {
    faceG(ctx, this.limPos ?? 9, this.limNeg ?? -3);
  }

  protected drawDynamic(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    dynamicG(ctx, s);
  }

  protected override describe(s: SimSnapshot): string {
    return `Load factor ${fmt(s.nz, 1)} g, peaks ${fmt(s.gPeakPos, 1)} and ${fmt(s.gPeakNeg, 1)}`;
  }
}

export function paintGMeter(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  faceG(ctx, s.gLimitPos, s.gLimitNeg);
  dynamicG(ctx, s);
}
