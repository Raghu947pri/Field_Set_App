/**
 * Multi-function display pages painted into an arbitrary 2-D context (e.g. an offscreen
 * canvas used as a cockpit MFD texture). Pages: 'pfd' (tape primary flight display),
 * 'engine' (engine monitoring display), 'nav' (compass + navigation data).
 */
import type { SimSnapshot } from '../fdm/snapshot';
import { altIn, altLabel, fmt, speedIn, speedLabel, type AltUnit, type SpeedUnit } from '../core/units';
import { D2R, R2D, font, grouped, hdg3, palette, roundRectPath, signed, text, wrapDeg180 } from './common';
import { paintHorizon } from './adi';
import { EMD_DESIGN, paintEngineDisplay } from './engineDisplay';
import { paintHsi } from './heading';

export type MfdPage = 'pfd' | 'engine' | 'nav';

export interface MfdOptions {
  speedUnit?: SpeedUnit;
  altUnit?: AltUnit;
}

const PAGES: { id: MfdPage; label: string }[] = [
  { id: 'pfd', label: 'PFD' },
  { id: 'engine', label: 'ENG' },
  { id: 'nav', label: 'NAV' },
];

/** Paint a full MFD page. `ctx` should map 1 unit = 1 pixel of a w×h surface. */
export function renderMfdPage(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  s: SimSnapshot,
  page: MfdPage,
  opts: MfdOptions = {},
): void {
  const p = palette();
  const su = opts.speedUnit ?? 'kmh';
  const au = opts.altUnit ?? 'm';
  ctx.save();
  ctx.fillStyle = '#03060a';
  ctx.fillRect(0, 0, w, h);
  // Header with page selector labels.
  const hh = Math.max(16, Math.round(h * 0.075));
  ctx.fillStyle = '#0a1016';
  ctx.fillRect(0, 0, w, hh);
  const fs = hh * 0.55;
  PAGES.forEach((pg, i) => {
    const x = w * (0.2 + i * 0.3);
    const on = pg.id === page;
    text(ctx, pg.label, x, hh / 2 + 0.5, font(on ? 700 : 500, fs, true), on ? p.accent : p.muted);
    if (on) {
      ctx.fillStyle = p.accent;
      ctx.fillRect(x - fs * 1.2, hh - 2, fs * 2.4, 2);
    }
  });
  const area = { x: 4, y: hh + 4, w: w - 8, h: h - hh - 8 };
  if (page === 'pfd') pfdPage(ctx, area, s, su, au);
  else if (page === 'engine') enginePage(ctx, area, s);
  else navPage(ctx, area, s, su, au);
  ctx.strokeStyle = p.line2;
  ctx.lineWidth = Math.max(1, w / 300);
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  ctx.restore();
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Vertical tape centred on `value`. */
function vtape(
  ctx: CanvasRenderingContext2D,
  r: Rect,
  value: number,
  pxPerUnit: number,
  minor: number,
  major: number,
  side: 'left' | 'right',
  boxText: string,
): void {
  const p = palette();
  ctx.save();
  ctx.fillStyle = 'rgba(20,28,36,0.85)';
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  const cy = r.y + r.h / 2;
  const span = r.h / 2 / pxPerUnit;
  // Fit labels to the tape width (monospace advance ≈ 0.62 em).
  const maxChars = Math.max(grouped(value + span).length, grouped(value - span).length, 3);
  const fsz = Math.min(r.w * 0.2, (r.w * 0.68) / (maxChars * 0.62));
  const tickX = side === 'left' ? r.x + r.w : r.x;
  const dir = side === 'left' ? -1 : 1;
  for (let v = Math.ceil((value - span) / minor) * minor; v <= value + span; v += minor) {
    const y = cy - (v - value) * pxPerUnit;
    const isMajor = Math.abs(v % major) < minor * 0.01 || Math.abs((v % major) - major) < minor * 0.01;
    ctx.strokeStyle = isMajor ? p.text : p.muted;
    ctx.lineWidth = isMajor ? 1.4 : 1;
    ctx.beginPath();
    ctx.moveTo(tickX, y);
    ctx.lineTo(tickX + dir * (isMajor ? r.w * 0.22 : r.w * 0.12), y);
    ctx.stroke();
    if (isMajor) text(ctx, grouped(v), tickX + dir * r.w * 0.3, y, font(600, fsz, true), p.text, side === 'left' ? 'right' : 'left');
  }
  ctx.restore();
  // Value box pointing toward the horizon.
  const bh = fsz * 1.9;
  const bw = r.w * 0.96;
  const bx = side === 'left' ? r.x + r.w - bw : r.x;
  ctx.beginPath();
  if (side === 'left') {
    ctx.moveTo(bx, cy - bh / 2);
    ctx.lineTo(bx + bw - 6, cy - bh / 2);
    ctx.lineTo(bx + bw + 2, cy);
    ctx.lineTo(bx + bw - 6, cy + bh / 2);
    ctx.lineTo(bx, cy + bh / 2);
  } else {
    ctx.moveTo(bx + bw, cy - bh / 2);
    ctx.lineTo(bx + 6, cy - bh / 2);
    ctx.lineTo(bx - 2, cy);
    ctx.lineTo(bx + 6, cy + bh / 2);
    ctx.lineTo(bx + bw, cy + bh / 2);
  }
  ctx.closePath();
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.strokeStyle = p.text;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  const boxFs = Math.min(fsz * 1.15, (bw - 10) / (Math.max(3, boxText.length) * 0.62));
  text(ctx, boxText, side === 'left' ? bx + bw - 8 : bx + bw - 4, cy + 0.5, font(700, boxFs, true), p.text, 'right');
}

function pfdPage(ctx: CanvasRenderingContext2D, a: Rect, s: SimSnapshot, su: SpeedUnit, au: AltUnit): void {
  const p = palette();
  const hz: Rect = { x: a.x + a.w * 0.19, y: a.y + a.h * 0.02, w: a.w * 0.62, h: a.h * 0.76 };
  const ppd = hz.h / 50;
  ctx.save();
  roundRectPath(ctx, hz.x, hz.y, hz.w, hz.h, 6);
  ctx.clip();
  ctx.translate(hz.x + hz.w / 2, hz.y + hz.h / 2);
  paintHorizon(ctx, s.pitch * R2D, s.roll, ppd, hz.h, [hz.w * 0.07, hz.w * 0.15], Math.max(8, hz.h * 0.045));
  // Bank pointer + scale.
  ctx.save();
  const br = hz.h * 0.42;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, 0, br, (-90 - 45) * D2R, (-90 + 45) * D2R);
  ctx.stroke();
  for (const d of [-45, -30, -20, -10, 0, 10, 20, 30, 45]) {
    const an = d * D2R;
    const l = d % 30 === 0 ? 9 : 5;
    ctx.beginPath();
    ctx.moveTo(Math.sin(an) * br, -Math.cos(an) * br);
    ctx.lineTo(Math.sin(an) * (br + l), -Math.cos(an) * (br + l));
    ctx.stroke();
  }
  ctx.rotate(-s.roll);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(0, -br + 1);
  ctx.lineTo(-5, -br + 10);
  ctx.lineTo(5, -br + 10);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  // Flight-path marker.
  if (s.groundSpeed > 10 || s.tas > 15) {
    ctx.save();
    ctx.rotate(-s.roll);
    const drift = wrapDeg180((s.track - s.heading) * R2D);
    const x = Math.max(-hz.w * 0.4, Math.min(hz.w * 0.4, drift * ppd));
    const y = Math.max(-hz.h * 0.4, Math.min(hz.h * 0.4, (s.pitch * R2D - s.flightPath * R2D) * ppd));
    ctx.strokeStyle = p.hud;
    ctx.lineWidth = 1.6;
    const r = Math.max(3, hz.h * 0.022);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.moveTo(x - r, y);
    ctx.lineTo(x - r * 2.5, y);
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + r * 2.5, y);
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y - r * 2);
    ctx.stroke();
    ctx.restore();
  }
  // Aircraft symbol.
  ctx.fillStyle = p.caution;
  const sw = hz.w * 0.13;
  ctx.fillRect(-sw - hz.w * 0.03, -2, sw, 4);
  ctx.fillRect(hz.w * 0.03, -2, sw, 4);
  ctx.fillRect(-2.5, -2.5, 5, 5);
  ctx.restore();

  const tapeW = a.w * 0.16;
  vtape(ctx, { x: a.x, y: hz.y, w: tapeW, h: hz.h }, speedIn(s.cas, su), hz.h / (su === 'kt' ? 120 : 240), su === 'kt' ? 10 : 20, su === 'kt' ? 50 : 100, 'left', grouped(speedIn(s.cas, su)));
  vtape(ctx, { x: a.x + a.w - tapeW, y: hz.y, w: tapeW, h: hz.h }, altIn(s.alt, au), hz.h / (au === 'ft' ? 1000 : 300), au === 'ft' ? 100 : 20, au === 'ft' ? 500 : 100, 'right', grouped(altIn(s.alt, au)));
  const fsz = Math.max(8, a.h * 0.04);
  text(ctx, speedLabel(su), a.x + tapeW / 2, hz.y + hz.h + fsz, font(500, fsz * 0.9), p.muted);
  text(ctx, altLabel(au), a.x + a.w - tapeW / 2, hz.y + hz.h + fsz, font(500, fsz * 0.9), p.muted);

  // Heading strip.
  const hs: Rect = { x: hz.x, y: hz.y + hz.h + a.h * 0.02, w: hz.w, h: a.h * 0.1 };
  ctx.save();
  ctx.fillStyle = 'rgba(20,28,36,0.85)';
  ctx.fillRect(hs.x, hs.y, hs.w, hs.h);
  ctx.beginPath();
  ctx.rect(hs.x, hs.y, hs.w, hs.h);
  ctx.clip();
  const hd = s.heading * R2D;
  const pph = hs.w / 60;
  for (let d = Math.ceil((hd - 30) / 5) * 5; d <= hd + 30; d += 5) {
    const x = hs.x + hs.w / 2 + (d - hd) * pph;
    const major = ((d % 10) + 10) % 10 === 0;
    ctx.strokeStyle = major ? p.text : p.muted;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, hs.y);
    ctx.lineTo(x, hs.y + (major ? hs.h * 0.35 : hs.h * 0.2));
    ctx.stroke();
    if (((d % 30) + 30) % 30 === 0) {
      let dd = ((d % 360) + 360) % 360;
      if (dd === 0) dd = 360;
      text(ctx, String(dd / 10).padStart(2, '0'), x, hs.y + hs.h * 0.68, font(600, hs.h * 0.42, true), p.text);
    }
  }
  ctx.restore();
  roundRectPath(ctx, hs.x + hs.w / 2 - hs.h * 0.9, hs.y - hs.h * 0.15, hs.h * 1.8, hs.h * 0.62, 2);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.strokeStyle = p.caution;
  ctx.stroke();
  text(ctx, hdg3(s.heading), hs.x + hs.w / 2, hs.y + hs.h * 0.16, font(700, hs.h * 0.42, true), p.text);

  // Bottom data line.
  const y = a.y + a.h - fsz * 0.7;
  const items = [`M ${fmt(s.mach, 2)}`, `G ${fmt(s.nz, 1)}`, `α ${fmt(s.alpha * R2D, 1)}°`, `VS ${signed(s.verticalSpeed, 0)}`];
  items.forEach((t, i) => text(ctx, t, a.x + a.w * (0.13 + i * 0.25), y, font(600, fsz, true), i === 0 ? p.accent : p.text));
}

function enginePage(ctx: CanvasRenderingContext2D, a: Rect, s: SimSnapshot): void {
  const p = palette();
  const k = Math.min(a.w / EMD_DESIGN.width, a.h / EMD_DESIGN.height);
  const emdH = EMD_DESIGN.height * k;
  // Square-ish pages: EMD at the top, large-type summary underneath.
  const spare = a.h - emdH;
  const top = spare > a.h * 0.3 ? a.y : a.y + spare / 2;
  ctx.save();
  ctx.translate(a.x + (a.w - EMD_DESIGN.width * k) / 2, top);
  ctx.scale(k, k);
  paintEngineDisplay(ctx, s);
  ctx.restore();
  if (spare <= a.h * 0.3) return;
  const [l, r] = s.engines;
  const end = s.fuelFlowTotal > 1e-4 ? s.fuelMass / s.fuelFlowTotal : NaN;
  const endStr = Number.isFinite(end) ? `${Math.floor(end / 3600)}:${String(Math.floor((end % 3600) / 60)).padStart(2, '0')}` : '—';
  const rows: [string, string, string?][] = [
    ['THRUST', `${fmt(s.thrustTotal / 1000, 1)} kN`],
    ['N2 L / R', `${fmt(l.n2, 1)} / ${fmt(r.n2, 1)} %`],
    ['EGT L / R', `${fmt(l.egtC, 0)} / ${fmt(r.egtC, 0)} °C`, l.egtC > l.egtLimitC || r.egtC > r.egtLimitC ? p.caution : undefined],
    ['FUEL', `${grouped(s.fuelMass)} kg · ${fmt((100 * s.fuelMass) / Math.max(1, s.fuelCapacity), 0)} %`, s.flags.lowFuel ? p.caution : undefined],
    ['ENDURANCE', endStr],
  ];
  const y0 = top + emdH + a.h * 0.03;
  const lh = (a.y + a.h - y0) / rows.length;
  const fsz = Math.min(lh * 0.55, a.w * 0.05);
  rows.forEach(([lab, v, c], i) => {
    const y = y0 + lh * (i + 0.5);
    text(ctx, lab, a.x + a.w * 0.05, y, font(500, fsz), p.muted, 'left');
    text(ctx, v, a.x + a.w * 0.95, y, font(600, fsz, true), c ?? p.text, 'right');
  });
}

function navPage(ctx: CanvasRenderingContext2D, a: Rect, s: SimSnapshot, su: SpeedUnit, au: AltUnit): void {
  const p = palette();
  const size = Math.min(a.w, a.h * 0.72);
  const k = size / 200;
  ctx.save();
  ctx.translate(a.x + (a.w - size) / 2, a.y);
  ctx.scale(k, k);
  paintHsi(ctx, s, su);
  ctx.restore();
  const dN = -s.posN;
  const dE = -s.posE;
  let brg = Math.atan2(dE, dN);
  if (brg < 0) brg += 2 * Math.PI;
  const dist = Math.hypot(dN, dE) / 1000;
  const wsp = Math.hypot(s.windNED.x, s.windNED.y);
  let wfrom = Math.round(((Math.atan2(s.windNED.y, s.windNED.x) + Math.PI) * R2D) % 360);
  if (wfrom <= 0) wfrom += 360;
  const rows: [string, string][] = [
    ['POS N/E', `${fmt(s.posN / 1000, 2)} / ${fmt(s.posE / 1000, 2)} km`],
    ['RWY REF', `${hdg3(brg)}° · ${fmt(dist, 1)} km`],
    ['ALT', `${grouped(altIn(s.alt, au))} ${altLabel(au)}`],
    ['GS / TRK', `${grouped(speedIn(s.groundSpeed, su))} ${speedLabel(su)} · ${hdg3(s.track)}°`],
    ['WIND', wsp > 0.3 ? `${String(wfrom).padStart(3, '0')}° / ${grouped(speedIn(wsp, su))} ${speedLabel(su)}` : 'CALM'],
  ];
  const y0 = a.y + size + 4;
  const lh = Math.max(9, (a.y + a.h - y0) / rows.length);
  const fsz = Math.min(lh * 0.62, a.w * 0.045);
  rows.forEach(([l, v], i) => {
    const y = y0 + lh * (i + 0.5);
    text(ctx, l, a.x + a.w * 0.05, y, font(500, fsz), p.muted, 'left');
    text(ctx, v, a.x + a.w * 0.95, y, font(600, fsz, true), p.text, 'right');
  });
}
