/**
 * Altimeter, round dial, design box 200×200: hundreds pointer (1 rev = 1000 units),
 * short thousands pointer (1 rev = 10 000 units), rolling-drum digital readout and an
 * AGL readout below 1000 m.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import { altIn, altLabel, fmt, type AltUnit } from '../core/units';
import { CanvasInstrument, D2R, dialBezel, font, grouped, needle, palette, polar, roundRectPath, text, tick } from './common';

const CX = 100;
const CY = 100;

function faceAlt(ctx: CanvasRenderingContext2D, unit: AltUnit): void {
  const p = palette();
  dialBezel(ctx, CX, CY);
  for (let i = 0; i < 50; i++) {
    const major = i % 5 === 0;
    tick(ctx, CX, CY, major ? 73 : 80, 86, i * 7.2 * D2R, major ? 2.2 : 1.2, major ? p.text : p.muted);
  }
  ctx.font = font(600, 16, true);
  ctx.fillStyle = p.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let d = 0; d < 10; d++) {
    const [x, y] = polar(CX, CY, 61, d * 36 * D2R);
    ctx.fillText(String(d), x, y);
  }
  text(ctx, `ALT ${altLabel(unit)}`, CX, 62, font(500, 9.5), p.muted);
  text(ctx, `×100 ${altLabel(unit)}`, CX, 78, font(500, 8), p.faint);
}

/** Drum window: thousands + hundreds static, last two digits rolling in 20-unit steps. */
function drum(ctx: CanvasRenderingContext2D, value: number, cx: number, cy: number): void {
  const p = palette();
  const w = 96;
  const h = 26;
  roundRectPath(ctx, cx - w / 2, cy - h / 2, w, h, 3);
  ctx.fillStyle = '#030506';
  ctx.fill();
  ctx.strokeStyle = p.line2;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  const neg = value < 0;
  const v = Math.abs(value);
  const main = Math.floor(v / 100); // thousands + hundreds digits
  const thou = Math.floor(main / 10);
  const hund = main % 10;
  const mainStr = (neg ? '−' : '') + (thou > 0 ? `${grouped(thou)} ${hund}` : `${hund}`);
  const xSplit = cx + w / 2 - 30;
  text(ctx, mainStr, xSplit - 2, cy + 0.5, font(600, 17, true), p.text, 'right');
  // Rolling pair.
  const r20 = (v % 100) / 20;
  const base = Math.floor(r20);
  const frac = r20 - base;
  const cur = ((base * 20) % 100).toString().padStart(2, '0');
  const nxt = (((base + 1) * 20) % 100).toString().padStart(2, '0');
  ctx.save();
  ctx.beginPath();
  ctx.rect(xSplit, cy - h / 2 + 2, 28, h - 4);
  ctx.clip();
  ctx.fillStyle = '#0d1216';
  ctx.fillRect(xSplit, cy - h / 2 + 2, 28, h - 4);
  const step = 15;
  text(ctx, cur, xSplit + 14, cy + 0.5 - frac * step, font(600, 13, true), p.text);
  text(ctx, nxt, xSplit + 14, cy + 0.5 + (1 - frac) * step, font(600, 13, true), p.text);
  ctx.restore();
}

function dynamicAlt(ctx: CanvasRenderingContext2D, s: SimSnapshot, unit: AltUnit): void {
  const p = palette();
  const a = altIn(s.alt, unit);
  drum(ctx, a, CX, 128);
  if (s.altAGL < 1000) {
    text(ctx, `AGL ${grouped(altIn(Math.max(0, s.altAGL), unit))} ${altLabel(unit)}`, CX, 152, font(600, 10.5, true), p.accent);
  }
  const thouA = (((a % 10000) + 10000) % 10000) / 10000 * Math.PI * 2;
  needle(ctx, CX, CY, thouA, 46, 10, 9, '#aeb8c2', 5);
  const hundA = (((a % 1000) + 1000) % 1000) / 1000 * Math.PI * 2;
  needle(ctx, CX, CY, hundA, 82, 14, 6.5, p.pointer, 6);
}

export class Altimeter extends CanvasInstrument {
  private unit: AltUnit;

  constructor(host: HTMLElement, unit: AltUnit = 'm') {
    super(host, 200, 200, 'Altimeter');
    this.unit = unit;
  }

  setUnit(unit: AltUnit): void {
    if (unit === this.unit) return;
    this.unit = unit;
    this.invalidate();
  }

  protected override drawFace(ctx: CanvasRenderingContext2D): void {
    faceAlt(ctx, this.unit ?? 'm');
  }

  protected drawDynamic(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    dynamicAlt(ctx, s, this.unit);
  }

  protected override describe(s: SimSnapshot): string {
    return `Altitude ${fmt(altIn(s.alt, this.unit), 0)} ${altLabel(this.unit)}`;
  }
}

export function paintAltimeter(ctx: CanvasRenderingContext2D, s: SimSnapshot, unit: AltUnit = 'm'): void {
  faceAlt(ctx, unit);
  dynamicAlt(ctx, s, unit);
}
