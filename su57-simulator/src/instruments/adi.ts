/**
 * Attitude director indicator (artificial horizon). Design box 200×200.
 * Fixed bank scale with a sky pointer, slip/skid brick driven by β, earth-referenced
 * flight-path marker (γ, track − heading), pitch and roll readouts.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import {
  CanvasInstrument,
  D2R,
  R2D,
  font,
  palette,
  polar,
  roundRectPath,
  signed,
  text,
  tick,
  withAlpha,
  wrapDeg180,
} from './common';

const CX = 100;
const CY = 100;
/** Design pixels per degree of pitch. */
const PPD = 3.2;
const CLIP = { x: 8, y: 8, w: 184, h: 184, r: 14 };

/** Sky/ground, ladder and horizon in the roll-rotated frame (caller has translated to centre). */
export function paintHorizon(
  ctx: CanvasRenderingContext2D,
  pitchDeg: number,
  rollRad: number,
  ppd: number,
  extent: number,
  ladderHalf: [number, number],
  labelSize: number,
): void {
  const p = palette();
  ctx.save();
  ctx.rotate(-rollRad);
  const yH = pitchDeg * ppd;
  const big = extent * 4;
  const sky = ctx.createLinearGradient(0, yH - extent * 0.9, 0, yH);
  sky.addColorStop(0, p.skyTop);
  sky.addColorStop(1, p.skyHorizon);
  ctx.fillStyle = sky;
  ctx.fillRect(-big, yH - big, big * 2, big);
  const gnd = ctx.createLinearGradient(0, yH, 0, yH + extent * 0.9);
  gnd.addColorStop(0, p.groundHorizon);
  gnd.addColorStop(1, p.groundBottom);
  ctx.fillStyle = gnd;
  ctx.fillRect(-big, yH, big * 2, big);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(-big, yH);
  ctx.lineTo(big, yH);
  ctx.stroke();

  ctx.lineWidth = 1.3;
  ctx.font = font(600, labelSize, true);
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  for (let P = -90; P <= 90; P += 5) {
    if (P === 0) continue;
    const y = yH - P * ppd;
    if (Math.abs(y) > extent) continue;
    const major = P % 10 === 0;
    const hw = major ? ladderHalf[1] : ladderHalf[0];
    ctx.beginPath();
    ctx.moveTo(-hw, y);
    ctx.lineTo(hw, y);
    ctx.stroke();
    if (major) {
      const label = String(Math.abs(P));
      ctx.textAlign = 'right';
      ctx.fillText(label, -hw - 4, y);
      ctx.textAlign = 'left';
      ctx.fillText(label, hw + 4, y);
    }
  }
  ctx.restore();
}

function drawFpm(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.lineWidth = 3.2;
  ctx.strokeStyle = 'rgba(0,0,0,0.65)';
  const path = (): void => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.moveTo(x - r, y);
    ctx.lineTo(x - r * 2.4, y);
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + r * 2.4, y);
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y - r * 2);
  };
  path();
  ctx.stroke();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = color;
  path();
  ctx.stroke();
}

function faceAdi(ctx: CanvasRenderingContext2D): void {
  const p = palette();
  roundRectPath(ctx, 1, 1, 198, 198, 18);
  ctx.fillStyle = p.face;
  ctx.fill();
}

function dynamicAdi(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  const p = palette();
  ctx.save();
  roundRectPath(ctx, CLIP.x, CLIP.y, CLIP.w, CLIP.h, CLIP.r);
  ctx.clip();
  ctx.translate(CX, CY);
  paintHorizon(ctx, s.pitch * R2D, s.roll, PPD, 130, [11, 24], 10);

  // Sky pointer + slip/skid brick (rotate with the horizon).
  ctx.rotate(-s.roll);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, -79);
  ctx.lineTo(6.5, -69);
  ctx.lineTo(-6.5, -69);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  const slip = Math.max(-14, Math.min(14, s.beta * R2D * 2.2));
  ctx.beginPath();
  ctx.moveTo(-7 + slip, -67);
  ctx.lineTo(7 + slip, -67);
  ctx.lineTo(8.5 + slip, -62.5);
  ctx.lineTo(-8.5 + slip, -62.5);
  ctx.closePath();
  ctx.fillStyle = Math.abs(s.beta * R2D) > 5 ? p.caution : '#ffffff';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function overlayAdi(ctx: CanvasRenderingContext2D): void {
  const p = palette();
  // Frame.
  roundRectPath(ctx, CLIP.x, CLIP.y, CLIP.w, CLIP.h, CLIP.r);
  ctx.strokeStyle = p.line2;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Fixed bank scale.
  ctx.strokeStyle = withAlpha('#ffffff', 0.85);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(CX, CY, 81, (-90 - 60) * D2R, (-90 + 60) * D2R);
  ctx.stroke();
  for (const a of [10, 20, 30, 45, 60]) {
    for (const sgn of [-1, 1]) {
      const long = a === 30 || a === 60;
      tick(ctx, CX, CY, 81, long ? 91 : 87, sgn * a * D2R, long ? 2 : 1.5, '#ffffff');
    }
  }
  // Zero index (hollow triangle).
  const [tx, ty] = polar(CX, CY, 82, 0);
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(tx - 6, ty - 9);
  ctx.lineTo(tx + 6, ty - 9);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  // Aircraft reference symbol.
  const sym = p.caution;
  ctx.lineJoin = 'miter';
  const bar = (sgn: number): void => {
    ctx.beginPath();
    ctx.moveTo(CX + sgn * 52, CY - 2);
    ctx.lineTo(CX + sgn * 20, CY - 2);
    ctx.lineTo(CX + sgn * 20, CY + 9);
    ctx.lineTo(CX + sgn * 15, CY + 9);
    ctx.lineTo(CX + sgn * 15, CY + 2);
    ctx.lineTo(CX + sgn * 52, CY + 2);
    ctx.closePath();
  };
  for (const sgn of [-1, 1]) {
    bar(sgn);
    ctx.fillStyle = sym;
    ctx.fill();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.fillStyle = sym;
  ctx.fillRect(CX - 3, CY - 3, 6, 6);
  ctx.strokeRect(CX - 3, CY - 3, 6, 6);
}

function postAdi(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  const p = palette();
  // Flight-path marker: earth-referenced (elevation γ, azimuth = track − heading).
  if (s.groundSpeed > 10 || s.tas > 15) {
    const drift = wrapDeg180((s.track - s.heading) * R2D);
    const gam = s.flightPath * R2D;
    const yH = s.pitch * R2D * PPD;
    let x = drift * PPD;
    let y = yH - gam * PPD;
    const lim = 70;
    const clipped = Math.abs(x) > lim || Math.abs(y) > lim;
    x = Math.max(-lim, Math.min(lim, x));
    y = Math.max(-lim, Math.min(lim, y));
    ctx.save();
    roundRectPath(ctx, CLIP.x, CLIP.y, CLIP.w, CLIP.h, CLIP.r);
    ctx.clip();
    ctx.translate(CX, CY);
    ctx.rotate(-s.roll);
    drawFpm(ctx, x, y, 5, clipped ? withAlpha(p.hud, 0.55) : p.hud);
    ctx.restore();
  }
  // Readouts.
  const box = (x: number, label: string, value: string): void => {
    roundRectPath(ctx, x - 31, 172, 62, 17, 3);
    ctx.fillStyle = 'rgba(3,5,6,0.82)';
    ctx.fill();
    text(ctx, label, x - 26, 181, font(500, 9.5), p.muted, 'left');
    text(ctx, value, x + 27, 181, font(600, 11, true), p.text, 'right');
  };
  box(44, 'θ', signed(s.pitch * R2D, 1) + '°');
  box(156, 'φ', signed(s.roll * R2D, 0) + '°');
}

export class ADI extends CanvasInstrument {
  protected override hasOverlay = true;

  constructor(host: HTMLElement) {
    super(host, 200, 200, 'Attitude director indicator');
  }

  protected override drawFace(ctx: CanvasRenderingContext2D): void {
    faceAdi(ctx);
  }

  protected drawDynamic(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    dynamicAdi(ctx, s);
  }

  protected override drawOverlay(ctx: CanvasRenderingContext2D): void {
    overlayAdi(ctx);
  }

  protected override drawPost(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    postAdi(ctx, s);
  }

  protected override describe(s: SimSnapshot): string {
    return `Attitude: pitch ${signed(s.pitch * R2D, 1)} degrees, bank ${signed(s.roll * R2D, 0)} degrees`;
  }
}

/** Uncached full ADI paint in design coordinates (200×200). */
export function paintAdi(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
  faceAdi(ctx);
  ctx.save();
  dynamicAdi(ctx, s);
  ctx.restore();
  overlayAdi(ctx);
  ctx.save();
  postAdi(ctx, s);
  ctx.restore();
}
