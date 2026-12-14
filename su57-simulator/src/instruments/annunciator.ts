/**
 * Flight clock (design 220×40) and annunciator panel (design 220×156).
 * Annunciator conventions: red = warning, amber = caution, green = advisory/status.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import { CanvasInstrument, blinkOn, font, palette, roundRectPath, text, withAlpha } from './common';

// ───────────────────────────── Flight clock ─────────────────────────────

export function formatFlightTime(t: number): string {
  const tt = Math.max(0, t);
  const h = Math.floor(tt / 3600);
  const m = Math.floor((tt % 3600) / 60);
  const sec = tt % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${sec.toFixed(1).padStart(4, '0')}`;
}

function faceClock(ctx: CanvasRenderingContext2D): void {
  const p = palette();
  roundRectPath(ctx, 1, 1, 218, 38, 6);
  ctx.fillStyle = p.face;
  ctx.fill();
  ctx.strokeStyle = p.line2;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  text(ctx, 'FLIGHT TIME', 9, 11, font(500, 8.5), p.muted, 'left');
  text(ctx, 'FRAME', 211, 11, font(500, 8.5), p.muted, 'right');
}

function dynamicClock(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  const p = palette();
  text(ctx, formatFlightTime(s.t), 9, 27, font(600, 17, true), p.text, 'left');
  text(ctx, String(s.frame), 211, 27, font(500, 11, true), p.muted, 'right');
}

export class FlightClock extends CanvasInstrument {
  constructor(host: HTMLElement) {
    super(host, 220, 40, 'Flight clock');
  }

  protected override drawFace(ctx: CanvasRenderingContext2D): void {
    faceClock(ctx);
  }

  protected drawDynamic(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    dynamicClock(ctx, s);
  }

  protected override describe(s: SimSnapshot): string {
    return `Flight time ${formatFlightTime(s.t)}`;
  }
}

// ───────────────────────────── Annunciator ─────────────────────────────

type Level = 'warning' | 'caution' | 'advisory';

interface Light {
  label: string;
  level: Level;
  blink?: boolean;
  on: (s: SimSnapshot) => boolean;
}

export const ANNUNCIATOR_LIGHTS: Light[] = [
  { label: 'STALL', level: 'warning', blink: true, on: (s) => s.flags.stall },
  { label: 'OVER-G', level: 'warning', on: (s) => s.flags.overG },
  { label: 'CRASH', level: 'warning', blink: true, on: (s) => s.flags.crashed },
  { label: 'GEAR', level: 'caution', blink: true, on: (s) => s.flags.gearUnsafe },
  { label: 'LOW FUEL', level: 'caution', on: (s) => s.flags.lowFuel },
  {
    label: 'EGT',
    level: 'caution',
    on: (s) => s.engines.some((e) => e.egtC > e.egtLimitC || e.limiting || e.warnings.some((w) => /TEMP|EGT/i.test(w))),
  },
  { label: 'AOA LIM', level: 'caution', on: (s) => s.limiter.aoa },
  { label: 'G LIM', level: 'caution', on: (s) => s.limiter.g },
  { label: 'AB', level: 'advisory', on: (s) => s.engines.some((e) => e.abLit) },
  { label: 'BRAKE', level: 'advisory', on: (s) => s.input.wheelBrake > 0.05 },
  { label: 'SPD BRK', level: 'advisory', on: (s) => s.surfaces.airbrake > 0.05 },
  { label: 'WOW', level: 'advisory', on: (s) => s.weightOnWheels },
];

const COLS = 4;
const CELL_W = 50;
const CELL_H = 24;
const GAP = 4;

function faceAnn(ctx: CanvasRenderingContext2D): void {
  const p = palette();
  roundRectPath(ctx, 1, 1, 218, 154, 6);
  ctx.fillStyle = p.face;
  ctx.fill();
  ctx.strokeStyle = p.line2;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  roundRectPath(ctx, 6, 94, 208, 56, 4);
  ctx.fillStyle = '#05070a';
  ctx.fill();
  ctx.strokeStyle = p.line;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function dynamicAnn(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  const p = palette();
  const blink = blinkOn(350);
  ANNUNCIATOR_LIGHTS.forEach((l, i) => {
    const x = 6 + (i % COLS) * (CELL_W + GAP);
    const y = 6 + Math.floor(i / COLS) * (CELL_H + GAP);
    const on = l.on(s);
    const lit = on && (!l.blink || blink);
    const c = l.level === 'warning' ? p.warning : l.level === 'caution' ? p.caution : p.ok;
    roundRectPath(ctx, x, y, CELL_W, CELL_H, 3);
    if (lit) {
      ctx.fillStyle = c;
      ctx.fill();
    } else {
      ctx.fillStyle = on ? withAlpha(c, 0.25) : '#10161c';
      ctx.fill();
      ctx.strokeStyle = on ? c : p.line;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    const tc = lit ? (l.level === 'warning' ? '#ffffff' : '#0b0d0f') : on ? c : p.faint;
    text(ctx, l.label, x + CELL_W / 2, y + CELL_H / 2 + 0.5, font(700, 9), tc);
  });

  // Message list (most recent three).
  const msgs = s.warnings;
  if (!msgs.length) {
    text(ctx, 'NO MESSAGES', 110, 122, font(500, 9), p.faint);
    return;
  }
  const shown = msgs.slice(-3);
  shown.forEach((m, i) => {
    const severe = /CRASH|WARN|STALL|FIRE|FAIL|OVER-?G/i.test(m);
    const str = m.length > 38 ? m.slice(0, 37) + '…' : m;
    text(ctx, str, 12, 104 + i * 15, font(600, 9.5), severe ? p.warning : p.caution, 'left');
  });
  if (msgs.length > 3) text(ctx, `+${msgs.length - 3} more`, 208, 104 + 2 * 15, font(500, 8.5), p.muted, 'right');
}

export class Annunciator extends CanvasInstrument {
  constructor(host: HTMLElement) {
    super(host, 220, 156, 'Annunciator panel');
  }

  protected override drawFace(ctx: CanvasRenderingContext2D): void {
    faceAnn(ctx);
  }

  protected drawDynamic(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    dynamicAnn(ctx, s);
  }

  protected override describe(s: SimSnapshot): string {
    const on = ANNUNCIATOR_LIGHTS.filter((l) => l.on(s)).map((l) => l.label);
    const msgs = s.warnings.length ? ` Messages: ${s.warnings.join('; ')}` : '';
    return `Annunciators: ${on.length ? on.join(', ') : 'none lit'}.${msgs}`;
  }
}

export function paintAnnunciator(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  faceAnn(ctx);
  dynamicAnn(ctx, s);
}

export function paintClock(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  faceClock(ctx);
  dynamicClock(ctx, s);
}
