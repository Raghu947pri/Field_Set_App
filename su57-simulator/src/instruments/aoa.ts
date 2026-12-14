/**
 * Angle-of-attack tape, design box 70×200. Range −10…+40° (auto-expands when exceeded),
 * colour bands relative to the active AoA limit, limit marker, limiter highlight and a
 * sideslip readout.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import { CanvasInstrument, R2D, blinkOn, font, palette, roundRectPath, signed, text, withAlpha } from './common';
import { fmt } from '../core/units';

const TOP = 26;
const BOT = 168;
const TAPE_X0 = 18;
const TAPE_X1 = 33;

function range(alphaDeg: number): [number, number] {
  const lo = Math.min(-10, Math.floor(alphaDeg / 5) * 5 - 5);
  const hi = Math.max(40, Math.ceil(alphaDeg / 5) * 5 + 5);
  return [lo, hi];
}

function faceAoa(ctx: CanvasRenderingContext2D): void {
  const p = palette();
  roundRectPath(ctx, 1, 1, 68, 198, 8);
  ctx.fillStyle = p.face;
  ctx.fill();
  ctx.strokeStyle = p.line2;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  text(ctx, 'α', 22, 13, font(700, 13), p.text);
  text(ctx, 'AoA °', 48, 13.5, font(500, 8.5), p.muted);
}

function dynamicAoa(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  const p = palette();
  const a = s.alpha * R2D;
  const lim = s.aoaLimit * R2D;
  const [lo, hi] = range(a);
  const ppd = (BOT - TOP) / (hi - lo);
  const y = (deg: number): number => BOT - (deg - lo) * ppd;

  // Tape background (amber tint when the limiter is active).
  roundRectPath(ctx, TAPE_X0 - 2, TOP - 4, TAPE_X1 - TAPE_X0 + 4, BOT - TOP + 8, 3);
  ctx.fillStyle = s.limiter.aoa ? withAlpha(p.caution, blinkOn(350) ? 0.32 : 0.16) : '#040608';
  ctx.fill();

  // Colour bands.
  const band = (d0: number, d1: number, c: string): void => {
    const a0 = Math.max(lo, d0);
    const a1 = Math.min(hi, d1);
    if (a1 <= a0) return;
    ctx.fillStyle = c;
    ctx.fillRect(TAPE_X1 - 4, y(a1), 4, y(a0) - y(a1));
  };
  band(0, lim - 5, withAlpha(p.ok, 0.75));
  band(lim - 5, lim, p.caution);
  band(lim, hi, p.warning);

  // Ticks and labels.
  const minor = ppd >= 2.2 ? 1 : 2.5;
  ctx.strokeStyle = p.text;
  for (let d = Math.ceil(lo / minor) * minor; d <= hi + 1e-9; d += minor) {
    const yy = y(d);
    const major = Math.abs(d % 5) < 1e-9;
    ctx.lineWidth = major ? 1.4 : 0.9;
    ctx.strokeStyle = major ? p.text : p.muted;
    ctx.beginPath();
    ctx.moveTo(major ? TAPE_X0 : TAPE_X0 + 4, yy);
    ctx.lineTo(TAPE_X1 - 5, yy);
    ctx.stroke();
    if (Math.abs(d % 10) < 1e-9) text(ctx, fmt(d, 0), TAPE_X0 - 3, yy, font(600, 9.5, true), p.text, 'right');
  }

  // Limit marker.
  if (lim >= lo && lim <= hi) {
    const yl = y(lim);
    ctx.strokeStyle = p.warning;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(TAPE_X0 - 2, yl);
    ctx.lineTo(TAPE_X1 + 2, yl);
    ctx.stroke();
  }

  // Pointer + value box.
  const yp = y(Math.max(lo, Math.min(hi, a)));
  const over = a > lim;
  const near = a > lim - 5;
  const col = over ? p.warning : near ? p.caution : p.pointer;
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(TAPE_X1 + 1, yp);
  ctx.lineTo(TAPE_X1 + 7, yp - 5);
  ctx.lineTo(TAPE_X1 + 7, yp + 5);
  ctx.closePath();
  ctx.fill();
  roundRectPath(ctx, TAPE_X1 + 7, yp - 8, 29, 16, 2.5);
  ctx.fillStyle = '#030506';
  ctx.fill();
  ctx.strokeStyle = col;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  text(ctx, fmt(a, Math.abs(a) < 100 ? 1 : 0), TAPE_X1 + 21.5, yp + 0.5, font(600, 9.5, true), col);

  // Limit and sideslip readouts.
  text(ctx, s.limiter.aoa ? 'LIMIT' : `LIM ${fmt(lim, 0)}`, 35, 179, font(600, 8.5, true), s.limiter.aoa ? p.caution : p.muted);
  text(ctx, `β ${signed(s.beta * R2D, 1)}°`, 35, 191, font(600, 9.5, true), Math.abs(s.beta * R2D) > 5 ? p.caution : p.text);
}

export class AoaIndicator extends CanvasInstrument {
  constructor(host: HTMLElement) {
    super(host, 70, 200, 'Angle of attack indicator');
  }

  protected override drawFace(ctx: CanvasRenderingContext2D): void {
    faceAoa(ctx);
  }

  protected drawDynamic(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    dynamicAoa(ctx, s);
  }

  protected override describe(s: SimSnapshot): string {
    return `Angle of attack ${fmt(s.alpha * R2D, 1)} degrees, limit ${fmt(s.aoaLimit * R2D, 0)}, sideslip ${fmt(s.beta * R2D, 1)}`;
  }
}

export function paintAoa(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  faceAoa(ctx);
  dynamicAoa(ctx, s);
}
