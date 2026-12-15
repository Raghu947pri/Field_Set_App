/**
 * Aero analysis workspace: characteristics of the flight model's aerodynamic database across
 * α and Mach, and the computed (VLM / panel / boundary-layer) analysis at the current flight
 * condition. Every chart states where its numbers come from.
 */
import type { App } from './app';
import { LinePlot, XYPathPlot, type TrackSpec } from '../telemetry/plot';
import { longitudinalStatic } from '../aero/aeroModel';
import { cd0, clAlpha, inducedK, staticMargin } from '../aero/compressibility';
import { clear, h } from './dom';
import { fmt } from '../core/units';
import '../styles/analysis.css';

const D2R = Math.PI / 180;

function card(title: string, sub: string): { el: HTMLElement; host: HTMLElement } {
  const host = h('div', { class: 'chart-host' });
  const el = h('div', { class: 'chart-card' }, h('h3', { text: title }), h('p', { class: 'sub', text: sub }), host);
  return { el, host };
}

export class AeroWorkspace {
  private app: App;
  private root: HTMLElement;
  private visible = false;
  private lastT = -10;
  private plots: { cl: LinePlot; cd: LinePlot; cm: LinePlot; mach: LinePlot; span: LinePlot; cp: LinePlot; bl: LinePlot; polar: XYPathPlot } | null = null;
  private derivHost = h('div', { class: 'scroll' });
  private condHost = h('p', { class: 'lede' });

  constructor(host: HTMLElement, app: App) {
    this.app = app;
    this.root = h('div', { class: 'ws-inner' });
    host.append(this.root);
    app.onFrame(() => this.refresh(false));
  }

  setVisible(v: boolean): void {
    this.visible = v;
    if (v) {
      if (!this.plots) this.build();
      this.refresh(true);
    }
  }

  private build(): void {
    const c = (t: string, s: string) => card(t, s);
    const cl = c('Lift coefficient vs angle of attack', 'Flight-model static database (Polhamus attached flow blended to flat-plate separated flow) · EST');
    const cd = c('Drag coefficient vs angle of attack', 'Flight-model static database · EST');
    const cm = c('Pitching moment about the CG vs angle of attack', 'Positive slope near 0° = relaxed static stability (ASSUMED); nose-down moment at very high α · EST');
    const polar = c('Drag polar at the current Mach number', 'CL vs CD for α = −10° … 40°, colour = α · flight model');
    const mach = c('Compressibility: lift slope, zero-lift drag and drag-due-to-lift factor', 'DATCOM/Helmbold (subsonic), linear supersonic theory, Raymer K · EST');
    mach.host.classList.add('chart-host--tall');
    const span = c('Spanwise load distribution (current condition)', 'COMPUTED · vortex-lattice method, lifting surfaces only');
    const cp = c('Section pressure distribution, wing mid-span', 'COMPUTED · 2-D panel method, 4.5 % symmetric section at the VLM effective α, Kármán–Tsien');
    const bl = c('Boundary layer along the section', 'COMPUTED · Thwaites (laminar) + Michel transition + Head (turbulent), uncoupled');
    this.plots = {
      cl: new LinePlot(cl.host, { xTitle: 'Angle of attack [deg]', xLabel: 'α', xUnit: '°', ariaLabel: 'Lift coefficient versus angle of attack' }),
      cd: new LinePlot(cd.host, { xTitle: 'Angle of attack [deg]', xLabel: 'α', xUnit: '°', ariaLabel: 'Drag coefficient versus angle of attack' }),
      cm: new LinePlot(cm.host, { xTitle: 'Angle of attack [deg]', xLabel: 'α', xUnit: '°', ariaLabel: 'Pitching moment versus angle of attack' }),
      polar: new XYPathPlot(polar.host, { xTitle: 'CD', yTitle: 'CL', cTitle: 'α [deg]', ariaLabel: 'Drag polar' }),
      mach: new LinePlot(mach.host, { xTitle: 'Mach number', xLabel: 'M', ariaLabel: 'Compressibility characteristics' }),
      span: new LinePlot(span.host, { xTitle: 'Spanwise station y [m]', xLabel: 'y', xUnit: 'm', ariaLabel: 'Spanwise load distribution' }),
      cp: new LinePlot(cp.host, { xTitle: 'Chordwise station x/c', xLabel: 'x/c', ariaLabel: 'Section pressure distribution' }),
      bl: new LinePlot(bl.host, { xTitle: 'Chordwise station x/c', xLabel: 'x/c', ariaLabel: 'Boundary layer development' }),
    };
    clear(this.root);
    this.root.append(
      h('h2', { text: 'Aerodynamic analysis' }),
      this.condHost,
      h('div', { class: 'chart-grid' }, cl.el, cd.el, cm.el, polar.el, mach.el, span.el, cp.el, bl.el),
      h('div', { class: 'chart-card', style: 'margin-top:14px' }, h('h3', { text: 'Static stability: vortex-lattice result vs flight-model assumption' }), h('p', { class: 'sub', text: 'The VLM models lifting surfaces only; the fuselage’s destabilising contribution (not computed) explains most of the difference in static margin.' }), this.derivHost),
    );
    this.buildStatic();
  }

  /** Charts that depend only on the database (built once). */
  private buildStatic(): void {
    const p = this.plots!;
    const alphas: number[] = [];
    for (let a = -20; a <= 90; a += 0.5) alphas.push(a);
    const ax = Float64Array.from(alphas);
    const machs = [0.3, 0.8, 1.5];
    const series = (f: (a: number, m: number) => number) => machs.map((m, i) => ({ label: `M ${m}`, x: ax, y: Float64Array.from(alphas.map((a) => f(a * D2R, m))), slot: i }));
    p.cl.setTracks([{ title: 'CL', series: series((a, m) => longitudinalStatic(a, m).CL), includeZero: true }]);
    p.cd.setTracks([{ title: 'CD', series: series((a, m) => longitudinalStatic(a, m).CD), includeZero: true }]);
    p.cm.setTracks([{ title: 'Cm (about CG)', series: series((a, m) => longitudinalStatic(a, m).Cm), includeZero: true, refLines: [{ value: 0, label: '' }] }]);
    const ms: number[] = [];
    for (let m = 0; m <= 2.5; m += 0.02) ms.push(m);
    const mx = Float64Array.from(ms);
    const tracks: TrackSpec[] = [
      { title: 'CLα [1/rad]', series: [{ label: 'CLα', x: mx, y: Float64Array.from(ms.map(clAlpha)), slot: 0 }] },
      { title: 'CD0', series: [{ label: 'CD0', x: mx, y: Float64Array.from(ms.map(cd0)), slot: 1 }] },
      { title: 'K', series: [{ label: 'K', x: mx, y: Float64Array.from(ms.map(inducedK)), slot: 2 }] },
      { title: 'Static margin [c̄]', series: [{ label: 'SM', x: mx, y: Float64Array.from(ms.map(staticMargin)), slot: 0 }], includeZero: true },
    ];
    p.mach.setTracks(tracks);
  }

  refresh(force: boolean): void {
    if (!this.visible || !this.plots) return;
    const now = performance.now() / 1000;
    if (!force && now - this.lastT < 1.0) return;
    this.lastT = now;
    const s = this.app.snapshot;
    const p = this.plots;
    this.condHost.textContent = `Current condition: M ${fmt(s.mach, 3)}, α ${fmt(s.alpha / D2R, 2)}°, β ${fmt(s.beta / D2R, 2)}°, altitude ${fmt(s.alt)} m, q̄ ${fmt(s.qbar / 1000, 2)} kPa, Re ${fmt(s.reynolds / 1e6, 1)}×10⁶. Charts on the left/top show the flight model’s database; the vortex-lattice, panel-method and boundary-layer charts are recomputed for this condition about once a second.`;
    // Polar at current Mach.
    const as: number[] = [], cls: number[] = [], cds: number[] = [];
    for (let a = -10; a <= 40; a += 0.5) {
      const st = longitudinalStatic(a * D2R, s.mach);
      as.push(a); cls.push(st.CL); cds.push(st.CD);
    }
    p.polar.setData({ x: Float64Array.from(cds), y: Float64Array.from(cls), c: Float64Array.from(as) });
    // VLM-based charts.
    const flow = this.app.viz.flow;
    const res = flow.solve(s);
    if (!res) return;
    const loads = res.spanLoad.filter((l) => l.family === 'wing' || l.family === 'stab');
    p.span.setTracks([
      {
        title: 'c·cl / c̄',
        series: loads.map((l, i) => {
          const idx = l.y.map((_, k) => k).sort((a, b) => l.y[a] - l.y[b]);
          return { label: l.surfaceId.replace('_', ' '), x: Float64Array.from(idx.map((k) => l.y[k])), y: Float64Array.from(idx.map((k) => l.ccl[k])), slot: l.family === 'wing' ? 0 : 1 };
        }),
        includeZero: true,
      },
    ]);
    const sec = flow.section(res, s, 0.5);
    if (sec) {
      const af = sec.airfoil;
      const n = af.xc.length;
      const upX: number[] = [], upY: number[] = [], loX: number[] = [], loY: number[] = [];
      for (let i = 0; i < n; i++) {
        const onUpper = i >= af.stagnationIndex;
        (onUpper ? upX : loX).push(af.xc[i]);
        (onUpper ? upY : loY).push(-af.cpc[i]);
      }
      const sortXY = (x: number[], y: number[]) => {
        const idx = x.map((_, k) => k).sort((a, b) => x[a] - x[b]);
        return { x: Float64Array.from(idx.map((k) => x[k])), y: Float64Array.from(idx.map((k) => y[k])) };
      };
      const U = sortXY(upX, upY), L = sortXY(loX, loY);
      p.cp.setTracks([{ title: '−Cp', series: [{ label: 'upper', x: U.x, y: U.y, slot: 0 }, { label: 'lower', x: L.x, y: L.y, slot: 1 }], includeZero: true }]);
      const up = sec.bl.upper, lo = sec.bl.lower;
      const f = (arr: number[]) => Float64Array.from(arr);
      p.bl.setTracks([
        { title: 'δ* [mm]', series: [{ label: 'upper', x: f(up.xc), y: f(up.deltaStar.map((v) => v * 1000)), slot: 0 }, { label: 'lower', x: f(lo.xc), y: f(lo.deltaStar.map((v) => v * 1000)), slot: 1 }], includeZero: true },
        { title: 'cf × 1000', series: [{ label: 'upper', x: f(up.xc), y: f(up.cf.map((v) => v * 1000)), slot: 0 }, { label: 'lower', x: f(lo.xc), y: f(lo.cf.map((v) => v * 1000)), slot: 1 }], includeZero: true },
      ]);
    }
    // Stability derivatives.
    try {
      const d = flow.solver.derivatives(Math.min(s.mach, 0.85), 0);
      const lon = longitudinalStatic(0.5 * D2R, s.mach), lon0 = longitudinalStatic(-0.5 * D2R, s.mach);
      const claModel = (lon.CL - lon0.CL) / D2R;
      const cmaModel = (lon.Cm - lon0.Cm) / D2R;
      const rows: [string, string, string, string][] = [
        ['CLα [1/rad]', fmt(d.CLa, 3), fmt(claModel, 3), 'VLM: wing + LEVCON + tails + body carry-through panels'],
        ['Cmα [1/rad]', fmt(d.Cma, 3), fmt(cmaModel, 3), 'Flight model includes the (assumed) fuselage destabilising moment'],
        ['Static margin [% c̄]', fmt(d.staticMargin * 100, 1), fmt((-cmaModel / claModel) * 100, 1), 'Positive = statically stable'],
        ['Span efficiency e', fmt(d.e, 3), fmt(0.874, 3), 'Flight model: Raymer swept-wing estimate'],
        ['Cmq (per q̂)', fmt(d.Cmq, 2), fmt(-5.0, 2), 'Pitch damping (VLM: lifting surfaces only)'],
        ['Clp (per p̂)', fmt(d.Clp, 3), fmt(-0.3, 3), 'Roll damping'],
        ['Clβ [1/rad]', fmt(d.Clb, 4), fmt(-0.07, 4), 'Dihedral effect at α = 0'],
        ['Cnβ [1/rad]', fmt(d.Cnb, 4), fmt(0.11, 4), 'VLM: fins only (fuselage not modelled)'],
        ['Cm per stabilator rad', fmt(d.Cm_stab, 3), fmt(-0.85, 3), 'Symmetric all-moving tail'],
      ];
      clear(this.derivHost);
      const t = h('table', { class: 'data-table' });
      t.append(h('tr', {}, h('th', { text: 'Derivative' }), h('th', { text: 'VLM (computed)' }), h('th', { text: 'Flight model' }), h('th', { text: 'Note' })));
      for (const r of rows) t.append(h('tr', {}, h('td', { text: r[0] }), h('td', { class: 'n', text: r[1] }), h('td', { class: 'n', text: r[2] }), h('td', { text: r[3] })));
      this.derivHost.append(t);
    } catch {
      /* derivatives unavailable while factorising */
    }
  }
}
