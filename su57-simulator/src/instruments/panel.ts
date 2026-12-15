/**
 * InstrumentPanel — lays out the full instrument set as a horizontal strip (one row on a
 * 1440–1920 px workstation), wrapping into 2–5 rows on narrower containers. Redraws are
 * throttled to ≤ 30 Hz regardless of how often update() is called.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import type { AltUnit, SpeedUnit } from '../core/units';
import type { CanvasInstrument } from './common';
import { ADI } from './adi';
import { AirspeedIndicator } from './airspeed';
import { Altimeter } from './altimeter';
import { VerticalSpeedIndicator } from './vsi';
import { HeadingIndicator } from './heading';
import { AoaIndicator } from './aoa';
import { GMeter } from './gmeter';
import { EngineDisplay } from './engineDisplay';
import { Annunciator, FlightClock } from './annunciator';

export interface InstrumentPanelOptions {
  speedUnit?: SpeedUnit;
  altUnit?: AltUnit;
  /** Largest instrument height in CSS px (default 210). */
  maxUnit?: number;
  /** Smallest instrument height before wrapping to another row (default 140). */
  minUnit?: number;
  /** Gap between instruments in CSS px (default 6). */
  gap?: number;
  /** Minimum interval between redraws, ms (default 33 ≈ 30 Hz). */
  minIntervalMs?: number;
}

type CellId = 'asi' | 'adi' | 'alt' | 'vsi' | 'hsi' | 'aoa' | 'g' | 'emd' | 'sys';

const UNITS: Record<CellId, number> = {
  asi: 1,
  adi: 1,
  alt: 1,
  vsi: 1,
  hsi: 1,
  aoa: 0.35,
  g: 1,
  emd: 2.3,
  sys: 1.1,
};

/** Candidate row groupings, fewest rows first. */
const GROUPINGS: CellId[][][] = [
  [['asi', 'adi', 'alt', 'vsi', 'hsi', 'aoa', 'g', 'emd', 'sys']],
  [
    ['asi', 'adi', 'alt', 'vsi', 'hsi'],
    ['aoa', 'g', 'emd', 'sys'],
  ],
  [
    ['asi', 'adi', 'alt'],
    ['vsi', 'hsi', 'g'],
    ['aoa', 'emd', 'sys'],
  ],
  [['asi', 'adi'], ['alt', 'vsi'], ['hsi', 'g'], ['aoa', 'emd'], ['sys']],
];

export class InstrumentPanel {
  readonly root: HTMLElement;
  readonly asi: AirspeedIndicator;
  readonly adi: ADI;
  readonly altimeter: Altimeter;
  readonly vsi: VerticalSpeedIndicator;
  readonly hsi: HeadingIndicator;
  readonly aoa: AoaIndicator;
  readonly gMeter: GMeter;
  readonly engines: EngineDisplay;
  readonly clock: FlightClock;
  readonly annunciator: Annunciator;

  private readonly container: HTMLElement;
  private readonly cells = new Map<CellId, HTMLElement>();
  private readonly sysParts: { clock: HTMLElement; ann: HTMLElement };
  private readonly all: CanvasInstrument[];
  private readonly ro: ResizeObserver | null;
  private readonly opts: Required<Omit<InstrumentPanelOptions, 'speedUnit' | 'altUnit'>>;
  private pending: SimSnapshot | null = null;
  private lastDraw = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private layoutKey = '';

  constructor(container: HTMLElement, opts: InstrumentPanelOptions = {}) {
    this.container = container;
    this.opts = {
      maxUnit: opts.maxUnit ?? 210,
      minUnit: opts.minUnit ?? 140,
      gap: opts.gap ?? 6,
      minIntervalMs: opts.minIntervalMs ?? 33,
    };
    this.root = document.createElement('div');
    this.root.className = 'inst-panel';
    this.root.setAttribute('role', 'group');
    this.root.setAttribute('aria-label', 'Flight instruments');
    this.root.style.gap = `${this.opts.gap}px`;
    container.appendChild(this.root);

    const cell = (id: CellId): HTMLElement => {
      const el = document.createElement('div');
      el.className = `inst-cell inst-${id}`;
      this.cells.set(id, el);
      return el;
    };
    const speedUnit = opts.speedUnit ?? 'kmh';
    const altUnit = opts.altUnit ?? 'm';
    this.asi = new AirspeedIndicator(cell('asi'), speedUnit);
    this.adi = new ADI(cell('adi'));
    this.altimeter = new Altimeter(cell('alt'), altUnit);
    this.vsi = new VerticalSpeedIndicator(cell('vsi'), altUnit === 'ft' ? 'fpm' : 'ms');
    this.hsi = new HeadingIndicator(cell('hsi'), speedUnit);
    this.aoa = new AoaIndicator(cell('aoa'));
    this.gMeter = new GMeter(cell('g'));
    this.engines = new EngineDisplay(cell('emd'));
    const sys = cell('sys');
    sys.classList.add('inst-stack');
    const clockHost = document.createElement('div');
    clockHost.className = 'inst-sub';
    const annHost = document.createElement('div');
    annHost.className = 'inst-sub';
    sys.append(clockHost, annHost);
    this.sysParts = { clock: clockHost, ann: annHost };
    this.clock = new FlightClock(clockHost);
    this.annunciator = new Annunciator(annHost);
    this.all = [
      this.asi,
      this.adi,
      this.altimeter,
      this.vsi,
      this.hsi,
      this.aoa,
      this.gMeter,
      this.engines,
      this.clock,
      this.annunciator,
    ];

    this.ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.layout()) : null;
    this.ro?.observe(container);
    this.layout();
  }

  /** Recompute instrument size and row grouping from the container width. */
  layout(): void {
    const { gap, maxUnit, minUnit } = this.opts;
    const cs = getComputedStyle(this.root);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const W = Math.max(120, this.container.clientWidth - padX);
    let chosen = GROUPINGS[GROUPINGS.length - 1];
    let u = 0;
    for (const g of GROUPINGS) {
      const uu = Math.min(
        maxUnit,
        ...g.map((row) => (W - gap * (row.length - 1)) / row.reduce((a, id) => a + UNITS[id], 0)),
      );
      chosen = g;
      u = uu;
      if (uu >= minUnit) break;
    }
    u = Math.floor(Math.max(60, u));
    const key = `${u}|${chosen.length}`;
    if (key === this.layoutKey) return;
    this.layoutKey = key;

    this.root.replaceChildren();
    for (const row of chosen) {
      const r = document.createElement('div');
      r.className = 'inst-row';
      r.style.gap = `${gap}px`;
      for (const id of row) {
        const el = this.cells.get(id);
        if (!el) continue;
        el.style.width = `${Math.floor(UNITS[id] * u)}px`;
        el.style.height = `${u}px`;
        r.appendChild(el);
      }
      this.root.appendChild(r);
    }
    const clockH = Math.round(u * 0.2);
    const sub = 4;
    this.sysParts.clock.style.height = `${clockH}px`;
    this.sysParts.ann.style.height = `${u - clockH - sub}px`;
    (this.cells.get('sys') as HTMLElement).style.gap = `${sub}px`;
    for (const i of this.all) i.resize();
    if (this.pending) this.drawNow();
  }

  setUnits(speed: SpeedUnit, alt: AltUnit): void {
    this.asi.setUnit(speed);
    this.hsi.setUnit(speed);
    this.altimeter.setUnit(alt);
    this.vsi.setUnit(alt === 'ft' ? 'fpm' : 'ms');
  }

  update(s: SimSnapshot): void {
    this.pending = s;
    const now = performance.now();
    const due = this.lastDraw + this.opts.minIntervalMs;
    if (now >= due) {
      this.drawNow();
    } else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.drawNow();
      }, due - now);
    }
  }

  private drawNow(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const s = this.pending;
    if (!s) return;
    this.lastDraw = performance.now();
    for (const i of this.all) i.update(s);
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.ro?.disconnect();
    for (const i of this.all) i.dispose();
    this.root.remove();
  }
}
