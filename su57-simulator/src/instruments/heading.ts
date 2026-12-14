/**
 * Horizontal situation / compass indicator, design box 200×200. Heading-up rotating compass
 * card (cached image), lubber line, digital heading, track diamond, heading bug (autopilot
 * heading-hold target), wind arrow with from-direction/speed, ground speed and track.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import { speedIn, speedLabel, type SpeedUnit } from '../core/units';
import { CanvasInstrument, D2R, R2D, font, grouped, hdg3, palette, polar, readoutBox, text, tick } from './common';

const CX = 100;
const CY = 108;
const R = 80;

/** Compass card centred at (0,0) in design units. */
function drawRose(ctx: CanvasRenderingContext2D): void {
  const p = palette();
  ctx.fillStyle = '#070a0d';
  ctx.beginPath();
  ctx.arc(0, 0, R + 1, 0, Math.PI * 2);
  ctx.fill();
  for (let d = 0; d < 360; d += 5) {
    const major = d % 10 === 0;
    tick(ctx, 0, 0, major ? R - 10 : R - 6, R, d * D2R, major ? 1.8 : 1.1, major ? p.text : p.muted);
  }
  const labels: Record<number, string> = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
  for (let d = 0; d < 360; d += 30) {
    const label = labels[d] ?? String(d / 10);
    ctx.save();
    ctx.rotate(d * D2R);
    text(ctx, label, 0, -(R - 21), font(d % 90 === 0 ? 700 : 600, d % 90 === 0 ? 14 : 12.5, true), d === 0 ? p.accent : p.text);
    ctx.restore();
  }
  ctx.strokeStyle = p.line2;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, R + 1, 0, Math.PI * 2);
  ctx.stroke();
}

function faceHsi(ctx: CanvasRenderingContext2D): void {
  const p = palette();
  ctx.fillStyle = p.face;
  ctx.beginPath();
  ctx.arc(CX, CY, R + 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = p.line2;
  ctx.lineWidth = 2;
  ctx.stroke();
  // Fixed 45° bezel marks.
  for (let d = 45; d < 360; d += 45) tick(ctx, CX, CY, R + 2, R + 8, d * D2R, 2, p.muted);
}

function overlayHsi(ctx: CanvasRenderingContext2D): void {
  const p = palette();
  // Lubber line.
  ctx.fillStyle = p.caution;
  ctx.beginPath();
  ctx.moveTo(CX, CY - R + 2);
  ctx.lineTo(CX - 6, CY - R - 8);
  ctx.lineTo(CX + 6, CY - R - 8);
  ctx.closePath();
  ctx.fill();
  // Aircraft symbol.
  ctx.save();
  ctx.translate(CX, CY);
  ctx.fillStyle = p.caution;
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(0, -15);
  ctx.lineTo(2.2, -8);
  ctx.lineTo(2.2, -3);
  ctx.lineTo(14, 3);
  ctx.lineTo(14, 6);
  ctx.lineTo(2.2, 3);
  ctx.lineTo(2.2, 9);
  ctx.lineTo(6, 13);
  ctx.lineTo(6, 15);
  ctx.lineTo(0, 13.5);
  ctx.lineTo(-6, 15);
  ctx.lineTo(-6, 13);
  ctx.lineTo(-2.2, 9);
  ctx.lineTo(-2.2, 3);
  ctx.lineTo(-14, 6);
  ctx.lineTo(-14, 3);
  ctx.lineTo(-2.2, -3);
  ctx.lineTo(-2.2, -8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function dynamicMarks(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  const p = palette();
  // Track diamond.
  if (s.groundSpeed > 5) {
    const a = s.track - s.heading;
    const [x, y] = polar(CX, CY, R - 4, a);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = p.accent;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(0, -5);
    ctx.lineTo(3.5, 0);
    ctx.lineTo(0, 5);
    ctx.lineTo(-3.5, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  // Heading bug.
  if (s.autopilot.hdgHold) {
    const a = s.autopilot.hdgTarget - s.heading;
    ctx.save();
    ctx.translate(CX, CY);
    ctx.rotate(a);
    ctx.fillStyle = p.bug;
    ctx.beginPath();
    ctx.moveTo(-7, -R - 1);
    ctx.lineTo(7, -R - 1);
    ctx.lineTo(7, -R + 6);
    ctx.lineTo(3, -R + 6);
    ctx.lineTo(0, -R + 2);
    ctx.lineTo(-3, -R + 6);
    ctx.lineTo(-7, -R + 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function windAndGround(ctx: CanvasRenderingContext2D, s: SimSnapshot, unit: SpeedUnit): void {
  const p = palette();
  const ws = Math.hypot(s.windNED.x, s.windNED.y);
  // Wind (bottom-left corner).
  if (ws > 0.3) {
    const to = Math.atan2(s.windNED.y, s.windNED.x);
    let from = Math.round(((to + Math.PI) * R2D) % 360);
    if (from <= 0) from += 360;
    ctx.save();
    ctx.translate(16, 178);
    ctx.rotate(to - s.heading);
    ctx.strokeStyle = p.text;
    ctx.fillStyle = p.text;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, 9);
    ctx.lineTo(0, -6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(4, -4);
    ctx.lineTo(-4, -4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    text(ctx, `${String(from).padStart(3, '0')}°`, 4, 194, font(600, 9.5, true), p.text, 'left');
    text(ctx, `${grouped(speedIn(ws, unit))}`, 30, 172, font(600, 9.5, true), p.text, 'left');
  } else {
    text(ctx, 'CALM', 4, 194, font(600, 9.5, true), p.muted, 'left');
  }
  // Ground speed / track (bottom-right corner).
  text(ctx, `GS ${grouped(speedIn(s.groundSpeed, unit))}`, 197, 182, font(600, 9.5, true), p.text, 'right');
  text(ctx, `TRK ${hdg3(s.track)}°`, 197, 194, font(600, 9.5, true), p.accent, 'right');
  text(ctx, speedLabel(unit), 197, 170, font(500, 8), p.faint, 'right');
}

export class HeadingIndicator extends CanvasInstrument {
  protected override hasOverlay = true;
  private unit: SpeedUnit;
  private rose: HTMLCanvasElement | null = null;
  private roseK = 0;

  constructor(host: HTMLElement, unit: SpeedUnit = 'kmh') {
    super(host, 200, 200, 'Heading indicator');
    this.unit = unit;
  }

  setUnit(unit: SpeedUnit): void {
    if (unit === this.unit) return;
    this.unit = unit;
    this.invalidate();
  }

  override invalidate(): void {
    this.rose = null;
    super.invalidate();
  }

  private roseImage(): HTMLCanvasElement {
    const k = this.scale * this.dpr;
    if (!this.rose || this.roseK !== k) {
      const size = Math.ceil((R + 2) * 2 * k);
      const c = document.createElement('canvas');
      c.width = c.height = Math.max(1, size);
      const cx = c.getContext('2d');
      if (cx) {
        cx.setTransform(k, 0, 0, k, size / 2, size / 2);
        drawRose(cx);
      }
      this.rose = c;
      this.roseK = k;
    }
    return this.rose;
  }

  protected override drawFace(ctx: CanvasRenderingContext2D): void {
    faceHsi(ctx);
  }

  protected drawDynamic(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    const img = this.roseImage();
    ctx.save();
    ctx.translate(CX, CY);
    ctx.rotate(-s.heading);
    const d = (R + 2) * 2;
    ctx.drawImage(img, -d / 2, -d / 2, d, d);
    ctx.restore();
    dynamicMarks(ctx, s);
  }

  protected override drawOverlay(ctx: CanvasRenderingContext2D): void {
    overlayHsi(ctx);
  }

  protected override drawPost(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    readoutBox(ctx, CX, 11, 46, 19, hdg3(s.heading) + '°', { size: 13.5, border: palette().caution });
    windAndGround(ctx, s, this.unit);
  }

  protected override describe(s: SimSnapshot): string {
    return `Heading ${hdg3(s.heading)} degrees, track ${hdg3(s.track)}`;
  }
}

/** Uncached full HSI paint in design coordinates (200×200). */
export function paintHsi(ctx: CanvasRenderingContext2D, s: SimSnapshot, unit: SpeedUnit = 'kmh'): void {
  faceHsi(ctx);
  ctx.save();
  ctx.translate(CX, CY);
  ctx.rotate(-s.heading);
  drawRose(ctx);
  ctx.restore();
  dynamicMarks(ctx, s);
  overlayHsi(ctx);
  readoutBox(ctx, CX, 11, 46, 19, hdg3(s.heading) + '°', { size: 13.5, border: palette().caution });
  windAndGround(ctx, s, unit);
}

