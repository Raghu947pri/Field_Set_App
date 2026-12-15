/**
 * Viewport overlays: camera / view-mode / render-mode selectors, visualisation legend with
 * provenance badges and colour bar, scenario phase, crash / test-complete banners, component
 * inspector (360° inspection) and the 2-D section chart for the pressure view.
 */
import * as THREE from 'three';
import type { App } from './app';
import { CAMERA_MODES, type CameraMode } from '../render/cameras';
import { VIZ_MODES, colorMapCss, type VizMode } from '../cfdviz/vizManager';
import { clear, h, segmented } from './dom';
import { fmt } from '../core/units';

export class Overlays {
  private app: App;
  private setCam: (m: CameraMode) => void;
  private setViz: (m: VizMode) => void;
  private setRender: (m: 'solid' | 'wireframe' | 'xray') => void;
  private legend: HTMLElement;
  private phase: HTMLElement;
  private banner: HTMLElement;
  private inspector: HTMLElement;
  private section: HTMLElement;
  private sectionCanvas: HTMLCanvasElement;
  private hint: HTMLElement;
  private selected: string | null = null;
  private legendKey = '';

  constructor(app: App, els: { cam: HTMLElement; viz: HTMLElement; render: HTMLElement; legend: HTMLElement; phase: HTMLElement; banner: HTMLElement; inspector: HTMLElement; section: HTMLElement; hint: HTMLElement; gl: HTMLCanvasElement }) {
    this.app = app;
    this.legend = els.legend;
    this.phase = els.phase;
    this.banner = els.banner;
    this.inspector = els.inspector;
    this.section = els.section;
    this.hint = els.hint;
    this.setCam = segmented(els.cam, CAMERA_MODES.map((c, i) => ({ id: c.id, label: c.label, title: `${c.label} (${i + 1})` })), (m) => app.setCamera(m));
    this.setViz = segmented(els.viz, VIZ_MODES.map((v) => ({ id: v.id, label: v.label })), (m) => app.setViz(m));
    this.setRender = segmented(els.render, [
      { id: 'solid', label: 'Solid' },
      { id: 'wireframe', label: 'Wireframe' },
      { id: 'xray', label: 'X-ray' },
    ] as const, (m) => app.setRenderMode(m));
    this.sectionCanvas = h('canvas');
    // Picking in the inspection view: click (without dragging) selects a component.
    let down: { x: number; y: number } | null = null;
    els.gl.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
    els.gl.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      down = null;
      if (app.render.cameras.mode !== 'inspect' || !app.model) return;
      const r = els.gl.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, app.render.camera);
      this.select(app.model.pick(ray));
    });
    app.on(() => this.refresh());
    app.onFrame(() => this.frame());
    this.refresh();
  }

  select(id: string | null): void {
    this.selected = id;
    this.app.model?.setHighlight(id);
    this.renderInspector();
  }

  private refresh(): void {
    const a = this.app;
    this.setCam(a.render.cameras.mode);
    this.setViz(a.viz.mode);
    this.setRender(a.renderMode);
    this.inspector.hidden = a.render.cameras.mode !== 'inspect';
    if (!this.inspector.hidden) this.renderInspector();
    else a.model?.setHighlight(null);
    this.section.hidden = a.viz.mode !== 'pressure' || a.render.cameras.mode === 'inspect';
    const hints: Record<CameraMode, string> = {
      inspect: 'Drag to orbit · right-drag to pan · wheel to zoom · click a part to identify it',
      cockpit: 'Drag to look around · wheel = field of view · double-click to centre',
      chase: 'Drag to orbit the chase camera · wheel = distance',
      tower: 'Fixed observation point with automatic zoom',
      free: 'Drag to look · right-drag to pan · wheel to move · double-click to return',
    };
    this.hint.textContent = `${hints[a.render.cameras.mode]}  ·  Keys: W/S pitch, A/D roll, Q/E yaw, R/F throttle, G gear, P pause`;
  }

  private frame(): void {
    const a = this.app;
    const s = a.snapshot;
    // Scenario phase / automated-test indicator.
    const phaseText = a.runMode === 'auto' && a.phase ? `Automated test · ${a.scenario.name} · ${a.phase}` : a.running ? '' : a.sim.halted ? '' : 'Paused — press Start or P';
    this.phase.hidden = !phaseText;
    this.phase.textContent = phaseText;
    // Banners.
    if (a.sim.halted && a.sim.crashReason) {
      this.showBanner('Simulation stopped', a.sim.crashReason, false);
    } else if (a.testComplete) {
      this.showBanner('Test complete', `${a.scenario.name}: ${fmt(s.t, 1)} s recorded (${a.recorder.length} samples). Open Data analysis to review or export.`, true);
    } else this.banner.hidden = true;
    // Legend.
    const lg = a.viz.legend;
    const key = a.viz.mode + JSON.stringify(lg);
    if (a.viz.mode === 'normal') this.legend.hidden = true;
    else if (key !== this.legendKey) {
      this.legendKey = key;
      this.legend.hidden = false;
      clear(this.legend);
      this.legend.append(h('h3', { text: lg.title }));
      for (const it of lg.items) this.legend.append(h('div', { class: 'legend-item' }, h('span', { class: `badge badge--${it.kind}`, text: it.label }), h('span', { text: it.text })));
      if (a.viz.mode === 'velocity') {
        const segHost = h('div', { class: 'seg', role: 'group', 'aria-label': 'Slice plane' });
        const set = segmented(segHost, [
          { id: 'xz', label: 'Vertical slice (y = 4 m)' },
          { id: 'xy', label: 'Horizontal slice (below wing)' },
        ] as const, (o) => {
          a.viz.setSliceOrientation(o);
          set(o);
        });
        set(a.viz.sliceOrientation);
        this.legend.append(segHost);
      }
      if (lg.colorbar) {
        const cb = lg.colorbar;
        const stops = Array.from({ length: 11 }, (_, i) => `${colorMapCss(i / 10, cb.scheme)} ${i * 10}%`).join(',');
        this.legend.append(
          h('div', { class: 'colorbar' }, h('div', { class: 'note', text: cb.label }), h('div', { class: 'colorbar__bar', style: `background: linear-gradient(90deg, ${stops})` }),
            h('div', { class: 'colorbar__ticks' }, h('span', { text: fmt(cb.min, 1) }), h('span', { text: fmt((cb.min + cb.max) / 2, 2) }), h('span', { text: fmt(cb.max, 1) }))),
        );
      }
    }
    if (!this.section.hidden) this.drawSection();
  }

  private showBanner(title: string, text: string, info: boolean): void {
    if (!this.banner.hidden && this.banner.dataset.t === title + text) return;
    this.banner.dataset.t = title + text;
    clear(this.banner);
    this.banner.className = `vp-banner${info ? ' is-info' : ''}`;
    const reset = h('button', { type: 'button', class: 'btn btn--primary', text: info ? 'Run again' : 'Reset scenario' });
    reset.addEventListener('click', () => this.app.reset());
    this.banner.append(h('strong', { text: title }), h('div', { text }), h('div', { class: 'row', style: 'justify-content:center;margin-top:10px' }, reset));
    this.banner.hidden = false;
  }

  private renderInspector(): void {
    const m = this.app.model;
    if (!m) return;
    clear(this.inspector);
    const info = m.components.find((c) => c.id === this.selected);
    if (info) {
      this.inspector.append(h('div', { class: 'cat', text: info.category }), h('h3', { text: info.name }), h('p', { text: info.description }), h('p', { text: `Aerodynamic role: ${info.aeroRole}` }));
      const t = h('table');
      for (const sp of info.specs) t.append(h('tr', {}, h('td', {}, sp.label, ' ', h('span', { class: `tag tag--${sp.tag}`, text: sp.tag })), h('td', { text: sp.value })));
      this.inspector.append(t);
    } else {
      this.inspector.append(h('h3', { text: 'Component inspector' }), h('p', { class: 'note', text: 'Click a part of the aircraft, or pick one below. Use the exploded view (Aircraft & FCS tab) to separate components.' }));
    }
    const list = h('div', { class: 'comp-list' });
    for (const c of m.components) {
      const b = h('button', { type: 'button', 'aria-pressed': String(c.id === this.selected), text: c.name });
      b.addEventListener('click', () => this.select(c.id));
      list.append(b);
    }
    this.inspector.append(list);
  }

  private drawSection(): void {
    const sec = this.app.viz.section;
    if (!this.section.firstChild) {
      this.section.append(h('h3', { text: 'Wing section at mid-span · COMPUTED (panel method + integral BL)' }), this.sectionCanvas, h('div', { class: 'meta' }));
    }
    const meta = this.section.querySelector('.meta') as HTMLElement;
    const c = this.sectionCanvas;
    const w = c.clientWidth, hgt = c.clientHeight;
    const pr = Math.min(devicePixelRatio, 2);
    if (c.width !== Math.round(w * pr)) { c.width = Math.round(w * pr); c.height = Math.round(hgt * pr); }
    const g = c.getContext('2d')!;
    g.setTransform(pr, 0, 0, pr, 0, 0);
    g.clearRect(0, 0, w, hgt);
    if (!sec) { meta.textContent = 'Computing…'; return; }
    const af = sec.airfoil;
    const padL = 30, padR = 8, top = 8, cpH = hgt * 0.62;
    const X = (xc: number) => padL + xc * (w - padL - padR);
    let cpMin = -1, cpMax = 1;
    for (let i = 0; i < af.cpc.length; i++) { cpMin = Math.min(cpMin, af.cpc[i]); cpMax = Math.max(cpMax, af.cpc[i]); }
    cpMin = Math.max(cpMin, -6);
    const Y = (cp: number) => top + ((cp - cpMin) / (cpMax - cpMin)) * cpH; // −Cp up
    g.strokeStyle = '#33424f';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(padL, Y(0)); g.lineTo(w - padR, Y(0)); g.stroke();
    g.fillStyle = '#8d9aa7';
    g.font = '10px IBM Plex Mono, monospace';
    g.fillText('−Cp', 2, top + 8);
    g.fillText(fmt(-cpMin, 1), 2, Y(cpMin) + 10);
    const draw = (upper: boolean, color: string) => {
      g.strokeStyle = color;
      g.lineWidth = 1.6;
      g.beginPath();
      let first = true;
      for (let i = 0; i < af.xc.length; i++) {
        if ((i >= af.stagnationIndex) !== upper) continue;
        const x = X(af.xc[i]), y = Y(af.cpc[i]);
        if (first) { g.moveTo(x, y); first = false; } else g.lineTo(x, y);
      }
      g.stroke();
    };
    draw(true, '#338ced');
    draw(false, '#e76624');
    // Section shape with exaggerated boundary layer (δ* ×60).
    const base = top + cpH + 26, sc = (w - padL - padR);
    g.strokeStyle = '#c9d3dc';
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 0; i < af.xc.length; i++) { const x = X(af.xc[i]), y = base - af.yc[i] * sc * 1.6; if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); }
    g.closePath(); g.stroke();
    const up = sec.bl.upper;
    g.strokeStyle = '#7cfcb0';
    g.beginPath();
    let st = false;
    for (let i = 0; i < up.xc.length; i++) {
      if (!Number.isFinite(up.deltaStar[i])) continue;
      const x = X(up.xc[i]), y = base - (up.y[i] * 1.6 + up.deltaStar[i] * 60 / 6.73) * sc;
      if (!st) { g.moveTo(x, y); st = true; } else g.lineTo(x, y);
    }
    g.stroke();
    const mark = (xc: number | null, color: string, text: string) => {
      if (xc === null) return;
      g.fillStyle = color;
      g.beginPath(); g.arc(X(xc), base - 12, 3, 0, Math.PI * 2); g.fill();
      g.fillText(text, Math.min(X(xc) + 4, w - 70), base - 16);
    };
    mark(up.transitionXc, '#e8b33f', 'transition');
    mark(up.separationXc, '#ec5b4f', 'separation');
    meta.textContent = `η ${fmt(sec.eta, 2)} · α_eff ${fmt(sec.alphaEff * 57.2958, 2)}° · cl ${fmt(sec.cl, 3)} · Re ${fmt(sec.reynolds / 1e6, 1)}×10⁶ · blue upper, orange lower, green δ* ×60`;
  }
}
