/**
 * Head-up display overlay for the 3-D viewport (transparent canvas).
 *
 * 'cockpit' mode is conformal: the pitch ladder uses the camera projection
 * (y = f·tan(angle), f = (H/2)/tan(fovY/2)), rotated about the boresight by −roll, and the
 * flight-path marker is placed from the body-axis inertial velocity (u, v, w).
 * 'chase' mode is a compact, non-conformal data frame with a miniature attitude reference.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import { altIn, altLabel, fmt, speedIn, speedLabel, type AltUnit, type SpeedUnit } from '../core/units';
import { D2R, R2D, blinkOn, grouped, hdg3, palette, signed, wrapDeg180 } from './common';

export interface HudView {
  fovYDeg: number;
  mode: 'cockpit' | 'chase';
  /** Camera pitch relative to the body x-axis, deg (+ = camera looks up). */
  pitchOffsetDeg?: number;
  speedUnit?: SpeedUnit;
  altUnit?: AltUnit;
}

const SHADOW = 'rgba(0,0,0,0.55)';

export class Hud {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private sc = 1;
  private color = '#6fe39a';
  private speedUnit: SpeedUnit = 'kmh';
  private altUnit: AltUnit = 'm';

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
  }

  setUnits(speed: SpeedUnit, alt: AltUnit): void {
    this.speedUnit = speed;
    this.altUnit = alt;
  }

  private ensureSize(): boolean {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (w !== this.w || h !== this.h || dpr !== this.dpr) {
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.canvas.width = Math.max(1, Math.round(w * dpr));
      this.canvas.height = Math.max(1, Math.round(h * dpr));
    }
    return w > 10 && h > 10;
  }

  clear(): void {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  draw(s: SimSnapshot, view: HudView): void {
    if (!this.ensureSize()) return;
    if (view.speedUnit) this.speedUnit = view.speedUnit;
    if (view.altUnit) this.altUnit = view.altUnit;
    this.color = palette().hud;
    this.clear();
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.sc = Math.max(0.75, Math.min(1.45, Math.min(this.w, this.h) / 800));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (view.mode === 'cockpit') this.drawCockpit(s, view);
    else this.drawChase(s);
  }

  // ───────────────────────────── primitives ─────────────────────────────

  private stroke(path: () => void, lw = 1.6): void {
    const ctx = this.ctx;
    ctx.strokeStyle = SHADOW;
    ctx.lineWidth = (lw + 2) * this.sc;
    path();
    ctx.stroke();
    ctx.strokeStyle = this.color;
    ctx.lineWidth = lw * this.sc;
    path();
    ctx.stroke();
  }

  private text(str: string, x: number, y: number, size: number, align: CanvasTextAlign = 'center', weight = 600, color?: string): void {
    const ctx = this.ctx;
    ctx.font = `${weight} ${size * this.sc}px ${palette().fontMono}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3 * this.sc;
    ctx.strokeStyle = SHADOW;
    ctx.strokeText(str, x, y);
    ctx.fillStyle = color ?? this.color;
    ctx.fillText(str, x, y);
  }

  private box(x: number, y: number, w: number, h: number, str: string, size: number, align: CanvasTextAlign = 'center'): void {
    this.stroke(() => {
      this.ctx.beginPath();
      this.ctx.rect(x - w / 2, y - h / 2, w, h);
    }, 1.4);
    const tx = align === 'right' ? x + w / 2 - 6 * this.sc : align === 'left' ? x - w / 2 + 6 * this.sc : x;
    this.text(str, tx, y + 0.5, size, align);
  }

  private fpm(x: number, y: number, r: number, dashed = false): void {
    const ctx = this.ctx;
    if (dashed) ctx.setLineDash([3 * this.sc, 3 * this.sc]);
    this.stroke(() => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.moveTo(x - r, y);
      ctx.lineTo(x - r * 2.6, y);
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + r * 2.6, y);
      ctx.moveTo(x, y - r);
      ctx.lineTo(x, y - r * 2.1);
    }, 1.7);
    ctx.setLineDash([]);
  }

  /** Pitch ladder in the current transform (origin at the boresight, already rotated by −roll). */
  private ladder(
    s: SimSnapshot,
    yOf: (deg: number) => number | null,
    halfW: number,
    gapW: number,
    horizonHalf: number,
    labelSize: number,
    step = 5,
  ): void {
    const ctx = this.ctx;
    const th = s.pitch * R2D;
    const sc = this.sc;
    for (let P = -90; P <= 90; P += step) {
      const y = yOf(P - th);
      if (y === null) continue;
      if (P === 0) {
        this.stroke(() => {
          ctx.beginPath();
          ctx.moveTo(-horizonHalf, y);
          ctx.lineTo(-gapW, y);
          ctx.moveTo(gapW, y);
          ctx.lineTo(horizonHalf, y);
        }, 1.6);
        continue;
      }
      const tickLen = (P > 0 ? 8 : -8) * sc;
      if (P < 0) ctx.setLineDash([7 * sc, 5 * sc]);
      this.stroke(() => {
        ctx.beginPath();
        ctx.moveTo(-halfW, y + tickLen);
        ctx.lineTo(-halfW, y);
        ctx.lineTo(-gapW, y);
        ctx.moveTo(gapW, y);
        ctx.lineTo(halfW, y);
        ctx.lineTo(halfW, y + tickLen);
      }, 1.4);
      ctx.setLineDash([]);
      if (step > 5 || P % 10 === 0 || Math.abs(P) <= 10) {
        const lab = fmt(P, 0);
        this.text(lab, -halfW - 6 * sc, y, labelSize, 'right');
        this.text(lab, halfW + 6 * sc, y, labelSize, 'left');
      }
    }
  }

  private headingTape(s: SimSnapshot, cx: number, y: number, width: number, spanDeg: number): void {
    const ctx = this.ctx;
    const sc = this.sc;
    const hd = s.heading * R2D;
    const ppd = width / spanDeg;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - width / 2 - 20 * sc, y - 30 * sc, width + 40 * sc, 60 * sc);
    ctx.clip();
    const d0 = Math.ceil((hd - spanDeg / 2) / 5) * 5;
    for (let d = d0; d <= hd + spanDeg / 2; d += 5) {
      const x = cx + (d - hd) * ppd;
      const major = ((d % 10) + 10) % 10 === 0;
      this.stroke(() => {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y - (major ? 10 : 6) * sc);
      }, 1.3);
      if (major) {
        let dd = ((d % 360) + 360) % 360;
        if (dd === 0) dd = 360;
        this.text(String(dd / 10).padStart(2, '0'), x, y - 20 * sc, 12);
      }
    }
    ctx.restore();
    this.stroke(() => {
      ctx.beginPath();
      ctx.moveTo(cx, y + 2 * sc);
      ctx.lineTo(cx - 6 * sc, y + 11 * sc);
      ctx.moveTo(cx, y + 2 * sc);
      ctx.lineTo(cx + 6 * sc, y + 11 * sc);
    }, 1.5);
    this.box(cx, y + 24 * sc, 52 * sc, 20 * sc, hdg3(s.heading), 13);
    if (s.autopilot.hdgHold) {
      const off = wrapDeg180((s.autopilot.hdgTarget - s.heading) * R2D);
      const x = cx + Math.max(-spanDeg / 2, Math.min(spanDeg / 2, off)) * ppd;
      this.stroke(() => {
        ctx.beginPath();
        ctx.moveTo(x - 5 * sc, y + 1 * sc);
        ctx.lineTo(x, y + 7 * sc);
        ctx.lineTo(x + 5 * sc, y + 1 * sc);
        ctx.closePath();
      }, 1.3);
    }
  }

  private bankScale(s: SimSnapshot, cx: number, cy: number, r: number): void {
    const ctx = this.ctx;
    const sc = this.sc;
    // Ticks below the centre (angles measured from straight down).
    for (const a of [0, 10, 20, 30, 45, 60]) {
      for (const sg of a === 0 ? [1] : [-1, 1]) {
        const ang = sg * a * D2R;
        const long = a === 0 || a === 30 || a === 60;
        const r2 = r + (long ? 12 : 7) * sc;
        this.stroke(() => {
          ctx.beginPath();
          ctx.moveTo(cx + Math.sin(ang) * r, cy + Math.cos(ang) * r);
          ctx.lineTo(cx + Math.sin(ang) * r2, cy + Math.cos(ang) * r2);
        }, 1.4);
      }
    }
    const phi = Math.max(-70 * D2R, Math.min(70 * D2R, s.roll));
    const px = cx + Math.sin(phi) * (r - 2 * sc);
    const py = cy + Math.cos(phi) * (r - 2 * sc);
    this.stroke(() => {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(-phi);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-6 * sc, -11 * sc);
      ctx.lineTo(6 * sc, -11 * sc);
      ctx.closePath();
      ctx.restore();
    }, 1.5);
    this.text(`${signed(s.roll * R2D, 0)}°`, cx, cy + r + 26 * sc, 11, 'center', 500);
  }

  private cues(s: SimSnapshot, x: number, y: number): void {
    const items: [string, string | undefined][] = [];
    const p = palette();
    if (s.surfaces.gear > 0.995) items.push(['GEAR DN', undefined]);
    else if (s.surfaces.gear > 0.005) items.push(['GEAR TRANSIT', p.caution]);
    if (s.engines.some((e) => e.abLit)) items.push(['AB', undefined]);
    if (s.limiter.aoa) items.push(['AOA LIM', p.caution]);
    if (s.limiter.g) items.push(['G LIM', p.caution]);
    if (s.input.wheelBrake > 0.05) items.push(['BRAKE', undefined]);
    if (s.surfaces.airbrake > 0.05) items.push(['SPD BRK', undefined]);
    if (s.engines.some((e) => e.failed)) items.push(['ENG FAIL', p.warning]);
    items.forEach(([t, c], i) => this.text(t, x, y - i * 17 * this.sc, 12, 'left', 600, c));
  }

  private modeLine(s: SimSnapshot, x: number, y: number): void {
    const ap: string[] = [];
    if (s.autopilot.altHold) ap.push('ALT');
    if (s.autopilot.hdgHold) ap.push('HDG');
    if (s.autopilot.spdHold) ap.push('SPD');
    this.text(`${s.fcsMode}${s.tvcEnabled ? '  TVC' : ''}`, x, y, 12, 'left');
    if (ap.length) this.text(`AP ${ap.join(' ')}`, x, y + 17 * this.sc, 12, 'left');
    if (s.autopilot.testInput) this.text(`TEST ${s.autopilot.testInput}`, x, y + (ap.length ? 34 : 17) * this.sc, 11, 'left', 500);
  }

  private bigWarnings(s: SimSnapshot, cx: number, y: number): void {
    const p = palette();
    if (s.flags.crashed) this.text('CRASH', cx, y, 28, 'center', 700, p.warning);
    else if (s.flags.stall && blinkOn(350)) this.text('STALL', cx, y, 26, 'center', 700, p.warning);
    else if (s.flags.overG) this.text('OVER G', cx, y, 22, 'center', 700, p.warning);
  }

  // ───────────────────────────── cockpit (conformal) ─────────────────────────────

  private drawCockpit(s: SimSnapshot, view: HudView): void {
    const ctx = this.ctx;
    const { w, h, sc } = this;
    const f = h / 2 / Math.tan((view.fovYDeg * D2R) / 2);
    const k = (view.pitchOffsetDeg ?? 0) * D2R;
    const bx = w / 2;
    const by = h / 2 + f * Math.tan(k);
    const lim = Math.max(w, h);

    // Ladder (clipped to the central HUD field).
    ctx.save();
    ctx.beginPath();
    ctx.rect(w * 0.24, h * 0.17, w * 0.52, h * 0.66);
    ctx.clip();
    ctx.translate(bx, by);
    ctx.rotate(-s.roll);
    const yOf = (deg: number): number | null => {
      if (Math.abs(deg) >= 85) return null;
      const y = -f * Math.tan(deg * D2R);
      return Math.abs(y) > lim ? null : y;
    };
    this.ladder(s, yOf, 92 * sc, 30 * sc, 230 * sc, 12);
    ctx.restore();

    // Boresight / waterline symbol (body-fixed).
    this.stroke(() => {
      ctx.beginPath();
      ctx.moveTo(bx - 24 * sc, by);
      ctx.lineTo(bx - 12 * sc, by);
      ctx.lineTo(bx - 6 * sc, by + 7 * sc);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + 6 * sc, by + 7 * sc);
      ctx.lineTo(bx + 12 * sc, by);
      ctx.lineTo(bx + 24 * sc, by);
    }, 1.6);

    // Flight-path marker from body inertial velocity.
    if (s.u > 5 && Math.hypot(s.u, s.v, s.w) > 10) {
      const el = Math.atan2(-s.w, s.u);
      const az = Math.atan2(s.v, s.u);
      let x = bx + f * Math.tan(az);
      let y = by - f * Math.tan(el);
      const x0 = w * 0.26;
      const x1 = w * 0.74;
      const y0 = h * 0.19;
      const y1 = h * 0.81;
      const caged = x < x0 || x > x1 || y < y0 || y > y1;
      x = Math.max(x0, Math.min(x1, x));
      y = Math.max(y0, Math.min(y1, y));
      this.fpm(x, y, 7 * sc, caged);
    }

    // Heading tape.
    this.headingTape(s, w / 2, h * 0.075 + 22 * sc, Math.min(w * 0.34, 420 * sc), 30);

    // Speed (left) and altitude (right) boxes.
    const xs = w * 0.15;
    const xa = w * 0.85;
    const ym = h / 2;
    const bw = 92 * sc;
    const bh = 30 * sc;
    this.text(`CAS ${speedLabel(this.speedUnit)}`, xs, ym - 30 * sc, 11, 'center', 500);
    this.box(xs, ym, bw, bh, grouped(speedIn(s.cas, this.speedUnit)), 17, 'right');
    const lines = [
      `M ${fmt(s.mach, 2)}`,
      `G ${fmt(s.nz, 1)}`,
      `α ${fmt(s.alpha * R2D, 1)}`,
      `GS ${grouped(speedIn(s.groundSpeed, this.speedUnit))}`,
    ];
    lines.forEach((t, i) => this.text(t, xs - bw / 2, ym + (32 + i * 18) * sc, 12.5, 'left'));
    this.text(`VS ${signed(this.altUnit === 'ft' ? s.verticalSpeed * 196.850394 : s.verticalSpeed, this.altUnit === 'ft' ? 0 : 1)}`, xa, ym - 30 * sc, 12, 'center');
    this.box(xa, ym, bw + 8 * sc, bh, grouped(altIn(s.alt, this.altUnit)), 17, 'right');
    this.text(altLabel(this.altUnit), xa + (bw + 8 * sc) / 2 + 4 * sc, ym, 10, 'left', 500);
    if (s.altAGL < 1500) this.text(`R ${grouped(altIn(Math.max(0, s.altAGL), this.altUnit))}`, xa - bw / 2, ym + 32 * sc, 12.5, 'left');
    this.text(`max ${fmt(s.gPeakPos, 1)}`, xs - bw / 2, ym + (32 + 4 * 18) * sc, 11, 'left', 500);

    this.bankScale(s, w / 2, h * 0.8, 70 * sc);
    this.cues(s, w * 0.04, h * 0.9);
    this.modeLine(s, w * 0.04, h * 0.07);
    this.bigWarnings(s, w / 2, h * 0.3);
  }

  // ───────────────────────────── chase (compact, non-conformal) ─────────────────────────────

  private drawChase(s: SimSnapshot): void {
    const ctx = this.ctx;
    const { w, h, sc } = this;
    this.headingTape(s, w / 2, h * 0.06 + 22 * sc, Math.min(w * 0.26, 300 * sc), 40);

    const xs = w * 0.2;
    const xa = w * 0.8;
    const ym = h * 0.5;
    const bw = 84 * sc;
    const bh = 26 * sc;
    this.text(`CAS ${speedLabel(this.speedUnit)}`, xs, ym - 27 * sc, 10.5, 'center', 500);
    this.box(xs, ym, bw, bh, grouped(speedIn(s.cas, this.speedUnit)), 15, 'right');
    this.text(`M ${fmt(s.mach, 2)}  G ${fmt(s.nz, 1)}`, xs, ym + 27 * sc, 11.5, 'center');
    this.text(`α ${fmt(s.alpha * R2D, 1)}°`, xs, ym + 44 * sc, 11.5, 'center');
    this.text(`ALT ${altLabel(this.altUnit)}`, xa, ym - 27 * sc, 10.5, 'center', 500);
    this.box(xa, ym, bw, bh, grouped(altIn(s.alt, this.altUnit)), 15, 'right');
    this.text(`VS ${signed(this.altUnit === 'ft' ? s.verticalSpeed * 196.850394 : s.verticalSpeed, this.altUnit === 'ft' ? 0 : 1)}`, xa, ym + 27 * sc, 11.5, 'center');

    // Miniature attitude reference (non-conformal, 3 px/deg, 10° ladder) at the bottom centre.
    const cx = w / 2;
    const cy = h - 128 * sc;
    const R = 70 * sc;
    const ppd = 3 * sc;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(cx - R, cy - R, 2 * R, 2 * R);
    ctx.translate(cx, cy);
    ctx.rotate(-s.roll);
    const yOf = (deg: number): number | null => (Math.abs(deg) > 28 ? null : -deg * ppd);
    this.ladder(s, yOf, 30 * sc, 11 * sc, 2 * R, 9.5, 10);
    // Flight-path marker relative to the boresight (body axes), same scale.
    if (s.u > 5) {
      ctx.rotate(s.roll);
      const el = Math.atan2(-s.w, s.u) * R2D;
      const az = Math.atan2(s.v, s.u) * R2D;
      this.fpm(Math.max(-R, Math.min(R, az * ppd)), Math.max(-R, Math.min(R, -el * ppd)), 4.5 * sc);
    }
    ctx.restore();
    this.stroke(() => {
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
    }, 1.2);
    this.stroke(() => {
      ctx.beginPath();
      ctx.moveTo(cx - 20 * sc, cy);
      ctx.lineTo(cx - 8 * sc, cy);
      ctx.lineTo(cx - 4 * sc, cy + 5 * sc);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + 4 * sc, cy + 5 * sc);
      ctx.lineTo(cx + 8 * sc, cy);
      ctx.lineTo(cx + 20 * sc, cy);
    }, 1.5);
    this.bankScale(s, cx, cy, R + 4 * sc);

    this.cues(s, w * 0.04, h * 0.9);
    this.modeLine(s, w * 0.04, h * 0.07);
    this.bigWarnings(s, w / 2, h * 0.24);
  }
}
