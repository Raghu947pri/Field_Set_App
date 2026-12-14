/**
 * Engine monitoring display (EMD), design box 460×200. Per engine: N2 and EGT arc gauges,
 * fuel flow, thrust, nozzle position, afterburner level, thrust-vector angles and status
 * (RUN / OFF / FAIL / LIMIT / AB). Fuel block: quantity, %, total flow, endurance, thrust, mass.
 * The N2 red line (102 %) is a GENERIC value; the EGT limit comes from the engine model.
 */
import type { EngineSnapshot, SimSnapshot } from '../fdm/snapshot';
import { fmt } from '../core/units';
import { CanvasInstrument, D2R, R2D, arcBand, font, grouped, palette, roundRectPath, signed, text, tick, withAlpha } from './common';

const W = 460;
const H = 200;
const N2_REDLINE = 102; // % — generic
const A0 = -130 * D2R;
const A1 = 130 * D2R;

function faceEmd(ctx: CanvasRenderingContext2D): void {
  const p = palette();
  roundRectPath(ctx, 1, 1, W - 2, H - 2, 8);
  ctx.fillStyle = p.face;
  ctx.fill();
  ctx.strokeStyle = p.line2;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  for (let i = 0; i < 2; i++) {
    const x0 = 6 + i * 166;
    roundRectPath(ctx, x0, 6, 160, H - 12, 5);
    ctx.fillStyle = '#0b0f13';
    ctx.fill();
    ctx.strokeStyle = p.line;
    ctx.lineWidth = 1;
    ctx.stroke();
    text(ctx, i === 0 ? 'ENG L' : 'ENG R', x0 + 8, 17, font(600, 10.5), p.text, 'left');
    const rows = ['FF', 'THR', 'NOZ', 'AB', 'TVC P', 'TVC Y'];
    const units = ['kg/h', 'kN', '%', '', '°', '°'];
    rows.forEach((r, j) => {
      const y = 44 + j * 24;
      text(ctx, r, x0 + 76, y - (units[j] ? 4 : 0), font(500, 9.5), p.muted, 'left');
      if (units[j]) text(ctx, units[j], x0 + 76, y + 7, font(500, 7.5), p.faint, 'left');
    });
    text(ctx, 'N2 %', x0 + 40, 93, font(500, 9), p.muted);
    text(ctx, 'EGT °C', x0 + 40, 175, font(500, 9), p.muted);
  }
  // Fuel block frame.
  const fx = 338;
  roundRectPath(ctx, fx, 6, W - fx - 6, H - 12, 5);
  ctx.fillStyle = '#0b0f13';
  ctx.fill();
  ctx.strokeStyle = p.line;
  ctx.lineWidth = 1;
  ctx.stroke();
  text(ctx, 'FUEL', fx + 8, 17, font(600, 10.5), p.text, 'left');
  const labels = ['QTY kg', 'QTY %', 'FLOW kg/h', 'ENDURANCE', 'THRUST kN', 'MASS kg'];
  labels.forEach((l, j) => text(ctx, l, fx + 36, 31 + j * 27, font(500, 9), p.muted, 'left'));
}

function arcGauge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  v: number,
  max: number,
  limit: number,
  valueText: string,
  dim: boolean,
): void {
  const p = palette();
  const ang = (x: number): number => A0 + (Math.max(0, Math.min(max, x)) / max) * (A1 - A0);
  arcBand(ctx, cx, cy, r, 6, A0, A1, '#1b232b');
  const col = dim ? p.faint : v > limit ? p.warning : v > limit * 0.97 ? p.caution : p.ok;
  arcBand(ctx, cx, cy, r, 6, A0, ang(v), col);
  tick(ctx, cx, cy, r - 7, r + 7, ang(limit), 2.4, p.warning);
  tick(ctx, cx, cy, r - 9, r + 4, ang(v), 2, dim ? p.faint : p.pointer);
  text(ctx, valueText, cx, cy + 1, font(600, 13.5, true), dim ? p.faint : col === p.ok ? p.text : col);
}

function statusTag(e: EngineSnapshot): { label: string; color: string } {
  const p = palette();
  if (e.failed) return { label: 'FAIL', color: p.warning };
  if (!e.running) return { label: 'OFF', color: p.muted };
  if (e.limiting || e.egtC > e.egtLimitC) return { label: 'LIMIT', color: p.caution };
  return { label: 'RUN', color: p.ok };
}

function engineBlock(ctx: CanvasRenderingContext2D, e: EngineSnapshot, x0: number): void {
  const p = palette();
  const dim = !e.running || e.failed;
  const tag = statusTag(e);
  // Status tags (header right).
  ctx.font = font(700, 9);
  const tw = ctx.measureText(tag.label).width + 10;
  roundRectPath(ctx, x0 + 154 - tw, 9, tw, 15, 3);
  ctx.fillStyle = withAlpha(tag.color, 0.18);
  ctx.fill();
  ctx.strokeStyle = tag.color;
  ctx.lineWidth = 1;
  ctx.stroke();
  text(ctx, tag.label, x0 + 154 - tw / 2, 17, font(700, 9), tag.color);
  if (e.abLit) {
    roundRectPath(ctx, x0 + 150 - tw - 26, 9, 22, 15, 3);
    ctx.fillStyle = withAlpha(p.caution, 0.22);
    ctx.fill();
    ctx.strokeStyle = p.caution;
    ctx.stroke();
    text(ctx, 'AB', x0 + 150 - tw - 15, 17, font(700, 9), p.caution);
  }

  arcGauge(ctx, x0 + 40, 60, 25, e.n2, 110, N2_REDLINE, fmt(e.n2, e.n2 >= 99.95 ? 0 : 1), dim);
  arcGauge(ctx, x0 + 40, 142, 25, Math.max(0, e.egtC), 1000, e.egtLimitC, fmt(e.egtC, 0), dim);

  const vx = x0 + 156;
  const col = dim ? p.faint : p.text;
  const val = (j: number, s: string, c = col): void => text(ctx, s, vx, 44 + j * 24 + 0.5, font(600, 13, true), c, 'right');
  val(0, grouped(e.fuelFlow * 3600));
  val(1, fmt(e.thrust / 1000, 1));
  val(2, fmt(e.nozzle * 100, 0));
  // Afterburner bar.
  const bx = x0 + 100;
  const by = 44 + 3 * 24 - 4.5;
  roundRectPath(ctx, bx, by, 54, 9, 2);
  ctx.fillStyle = '#1b232b';
  ctx.fill();
  if (e.afterburner > 0.001) {
    ctx.fillStyle = e.abLit ? p.caution : p.faint;
    ctx.fillRect(bx + 1, by + 1, 52 * Math.min(1, e.afterburner), 7);
  }
  text(ctx, e.afterburner > 0.001 ? fmt(e.afterburner * 100, 0) + '%' : 'OFF', bx + 27, by + 4.8, font(600, 7.5, true), e.afterburner > 0.5 ? '#111' : p.muted);
  val(4, signed(e.tvcPitch * R2D, 1));
  val(5, signed(e.tvcYaw * R2D, 1));
  if (e.failed) {
    roundRectPath(ctx, x0 + 12, 51, 56, 18, 3);
    ctx.fillStyle = p.warning;
    ctx.fill();
    text(ctx, 'FAIL', x0 + 40, 60.5, font(700, 11), '#ffffff');
  }
  if (e.warnings.length && !e.failed) {
    text(ctx, e.warnings[0], x0 + 117, 185, font(600, 8), p.caution, 'center');
  }
}

function fuelBlock(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  const p = palette();
  const fx = 338;
  const frac = s.fuelCapacity > 0 ? Math.max(0, Math.min(1, s.fuelMass / s.fuelCapacity)) : 0;
  const col = frac < 0.08 ? p.warning : frac < 0.2 || s.flags.lowFuel ? p.caution : p.ok;
  // Vertical quantity bar.
  const bx = fx + 10;
  const by = 30;
  const bh = 156;
  roundRectPath(ctx, bx, by, 18, bh, 3);
  ctx.fillStyle = '#1b232b';
  ctx.fill();
  ctx.fillStyle = col;
  ctx.fillRect(bx + 2, by + 2 + (bh - 4) * (1 - frac), 14, (bh - 4) * frac);
  ctx.strokeStyle = withAlpha('#000000', 0.6);
  ctx.lineWidth = 1;
  for (const q of [0.25, 0.5, 0.75]) {
    const y = by + bh * (1 - q);
    ctx.beginPath();
    ctx.moveTo(bx, y);
    ctx.lineTo(bx + 18, y);
    ctx.stroke();
  }
  const rx = W - 12;
  const v = (j: number, str: string, c: string = p.text): void => text(ctx, str, rx, 44 + j * 27, font(600, 13, true), c, 'right');
  v(0, grouped(s.fuelMass), col === p.ok ? p.text : col);
  v(1, fmt(frac * 100, 1));
  v(2, grouped(s.fuelFlowTotal * 3600));
  if (s.fuelFlowTotal > 1e-4) {
    const sec = s.fuelMass / s.fuelFlowTotal;
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    v(3, `${h}:${String(m).padStart(2, '0')}`, sec < 600 ? p.caution : p.text);
  } else v(3, '—');
  v(4, fmt(s.thrustTotal / 1000, 1));
  v(5, grouped(s.mass));
}

function dynamicEmd(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  engineBlock(ctx, s.engines[0], 6);
  engineBlock(ctx, s.engines[1], 172);
  fuelBlock(ctx, s);
}

export class EngineDisplay extends CanvasInstrument {
  constructor(host: HTMLElement) {
    super(host, W, H, 'Engine monitoring display');
  }

  protected override drawFace(ctx: CanvasRenderingContext2D): void {
    faceEmd(ctx);
  }

  protected drawDynamic(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    dynamicEmd(ctx, s);
  }

  protected override describe(s: SimSnapshot): string {
    const [l, r] = s.engines;
    return (
      `Engines: left N2 ${fmt(l.n2, 0)} percent, EGT ${fmt(l.egtC, 0)} °C, thrust ${fmt(l.thrust / 1000, 0)} kN; ` +
      `right N2 ${fmt(r.n2, 0)} percent, EGT ${fmt(r.egtC, 0)} °C, thrust ${fmt(r.thrust / 1000, 0)} kN; fuel ${fmt(s.fuelMass, 0)} kg`
    );
  }
}

export const EMD_DESIGN = { width: W, height: H };

export function paintEngineDisplay(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  faceEmd(ctx);
  dynamicEmd(ctx, s);
}
