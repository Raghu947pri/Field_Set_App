/**
 * Airspeed indicator (calibrated airspeed), round dial, design box 200×200.
 * Two-segment scale (expanded low-speed range), Mach window, TAS readout, stall flag.
 * Coloured arcs use GENERIC limits typical of the aircraft class — not Su-57 data.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import { fmt, speedIn, speedLabel, type SpeedUnit } from '../core/units';
import {
  CanvasInstrument,
  arcBand,
  blinkOn,
  dialBezel,
  font,
  grouped,
  needle,
  palette,
  piecewise,
  polar,
  readoutBox,
  roundRectPath,
  text,
  tick,
} from './common';

const CX = 100;
const CY = 100;
const START = -160;
const BREAK = 15;
const END = 160;

interface AsiScale {
  brk: number;
  max: number;
  minorLo: number;
  majorLo: number;
  minorHi: number;
  majorHi: number;
}

const SCALES: Record<SpeedUnit, AsiScale> = {
  kmh: { brk: 600, max: 1600, minorLo: 20, majorLo: 100, minorHi: 50, majorHi: 200 },
  kt: { brk: 300, max: 900, minorLo: 10, majorLo: 50, minorHi: 25, majorHi: 100 },
  ms: { brk: 150, max: 450, minorLo: 5, majorLo: 25, minorHi: 10, majorHi: 50 },
};

/** GENERIC class limits in km/h CAS (illustrative; not manufacturer data). */
export const ASI_GENERIC_LIMITS_KMH = {
  gearArc: [230, 500] as const, // white arc: gear/flap operating range
  normal: [300, 1150] as const, // green arc
  caution: [1150, 1400] as const, // amber arc
  vmax: 1400, // red radial
};

function scaleFor(unit: SpeedUnit): { s: AsiScale; ang: (v: number) => number } {
  const s = SCALES[unit];
  return {
    s,
    ang: piecewise([
      [0, START],
      [s.brk, BREAK],
      [s.max, END],
    ]),
  };
}

function faceAsi(ctx: CanvasRenderingContext2D, unit: SpeedUnit): void {
  const p = palette();
  dialBezel(ctx, CX, CY);
  const { s, ang } = scaleFor(unit);
  const k = (kmh: number): number => speedIn(kmh / 3.6, unit);
  const L = ASI_GENERIC_LIMITS_KMH;
  arcBand(ctx, CX, CY, 91, 4, ang(k(L.gearArc[0])), ang(k(L.gearArc[1])), '#d9dee3');
  arcBand(ctx, CX, CY, 86.5, 4, ang(k(L.normal[0])), ang(k(L.normal[1])), p.ok);
  arcBand(ctx, CX, CY, 86.5, 4, ang(k(L.caution[0])), ang(k(L.caution[1])), p.caution);
  tick(ctx, CX, CY, 76, 94, ang(k(L.vmax)), 3, p.warning);

  for (let v = 0; v <= s.max + 1e-9; ) {
    const lo = v < s.brk - 1e-9;
    const major = lo ? v % s.majorLo === 0 : v % s.majorHi === 0;
    const mid = !major && (lo ? v % (s.majorLo / 2) === 0 : v % (s.majorHi / 2) === 0);
    tick(ctx, CX, CY, major ? 74 : mid ? 78 : 80, 84, ang(v), major ? 2 : 1.2, major ? p.text : p.muted);
    v += lo ? s.minorLo : s.minorHi;
  }
  ctx.font = font(600, 11.5, true);
  ctx.fillStyle = p.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let v = 0; v <= s.brk; v += s.majorLo) {
    const [x, y] = polar(CX, CY, 63, ang(v));
    ctx.fillText(String(v), x, y);
  }
  for (let v = s.brk + s.majorHi; v <= s.max; v += s.majorHi) {
    const [x, y] = polar(CX, CY, 63, ang(v));
    ctx.fillText(String(v), x, y);
  }
  text(ctx, `${speedLabel(unit)} CAS`, CX, 85, font(500, 9), p.muted);
  text(ctx, 'GENERIC LIMITS', CX, 186, font(500, 7.5), p.faint);
}

function dynamicAsi(ctx: CanvasRenderingContext2D, s: SimSnapshot, unit: SpeedUnit): void {
  const p = palette();
  const { ang, s: sc } = scaleFor(unit);
  const cas = speedIn(s.cas, unit);
  readoutBox(ctx, CX, 66, 62, 22, grouped(cas), { size: 16 });
  readoutBox(ctx, CX, 119, 60, 19, 'M ' + fmt(s.mach, 2), { size: 12.5, color: p.accent });
  text(ctx, `TAS ${grouped(speedIn(s.tas, unit))}`, CX, 137, font(500, 10, true), p.muted);
  const a = ang(Math.max(0, Math.min(sc.max * 1.02, cas)));
  needle(ctx, CX, CY, a, 82, 14, 7, p.pointer);
  if (s.flags.stall && blinkOn(400)) {
    roundRectPath(ctx, CX - 30, CY - 26, 60, 18, 3);
    ctx.fillStyle = p.warning;
    ctx.fill();
    text(ctx, 'STALL', CX, CY - 16.5, font(700, 12), '#ffffff');
  }
}

export class AirspeedIndicator extends CanvasInstrument {
  private unit: SpeedUnit;

  constructor(host: HTMLElement, unit: SpeedUnit = 'kmh') {
    super(host, 200, 200, 'Airspeed indicator');
    this.unit = unit;
  }

  setUnit(unit: SpeedUnit): void {
    if (unit === this.unit) return;
    this.unit = unit;
    this.invalidate();
  }

  protected override drawFace(ctx: CanvasRenderingContext2D): void {
    faceAsi(ctx, this.unit ?? 'kmh');
  }

  protected drawDynamic(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    dynamicAsi(ctx, s, this.unit);
  }

  protected override describe(s: SimSnapshot): string {
    return `Airspeed ${grouped(speedIn(s.cas, this.unit))} ${speedLabel(this.unit)} calibrated, Mach ${fmt(s.mach, 2)}`;
  }
}

/** Uncached full paint (design 200×200). */
export function paintAsi(ctx: CanvasRenderingContext2D, s: SimSnapshot, unit: SpeedUnit = 'kmh'): void {
  faceAsi(ctx, unit);
  dynamicAsi(ctx, s, unit);
}
