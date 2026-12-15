/**
 * Left sidebar: scenario selection, environment configuration, aircraft / FCS settings.
 */
import type { App } from './app';
import { SCENARIOS, type Scenario } from '../scenarios/scenarios';
import { WEATHER_PRESETS, type WeatherPreset } from '../environment/environment';
import { checkbox, clear, h, segmented, select, slider } from './dom';
import { fmt } from '../core/units';
import type { FcsMode } from '../fdm/snapshot';

const D2R = Math.PI / 180;

export class Sidebar {
  private app: App;
  private host: HTMLElement;
  private panels: Record<string, HTMLElement> = {};
  private refreshers: (() => void)[] = [];
  private tab = 'scenario';

  constructor(host: HTMLElement, app: App) {
    this.host = host;
    this.app = app;
    const tabs = h('div', { class: 'side-tabs', role: 'tablist', 'aria-label': 'Set-up' });
    const defs: [string, string][] = [['scenario', 'Scenario'], ['env', 'Environment'], ['aircraft', 'Aircraft & FCS']];
    for (const [id, label] of defs) {
      const b = h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === this.tab), text: label });
      b.addEventListener('click', () => this.select(id));
      b.dataset.tab = id;
      tabs.append(b);
      this.panels[id] = h('div', { class: 'side-panel', role: 'tabpanel', 'aria-label': label });
    }
    host.append(tabs, ...Object.values(this.panels));
    this.buildScenario();
    this.buildEnvironment();
    this.buildAircraft();
    this.select(this.tab);
    app.on(() => this.refresh());
  }

  private select(id: string): void {
    this.tab = id;
    for (const [k, p] of Object.entries(this.panels)) p.hidden = k !== id;
    this.host.querySelectorAll<HTMLButtonElement>('.side-tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === id)));
  }

  refresh(): void {
    for (const r of this.refreshers) r();
  }

  // ───────────────────────────── Scenario ─────────────────────────────

  private buildScenario(): void {
    const p = this.panels.scenario;
    const list = h('div', { class: 'scen-list' });
    const desc = h('div', { class: 'scen-desc' });
    const buttons: { sc: Scenario; b: HTMLButtonElement }[] = [];
    let picked: Scenario = this.app.scenario;
    const showDesc = (sc: Scenario) => {
      clear(desc);
      desc.append(h('p', { text: sc.description }));
      if (sc.objectives.length) {
        const ul = h('ul');
        for (const o of sc.objectives) ul.append(h('li', { text: o }));
        desc.append(h('div', { class: 'note', text: 'Measured:' }), ul);
      }
      const meta = sc.script ? `Automated test: ${sc.duration} s, seed ${sc.seed}` : sc.autopilot ? `Autopilot test: ${sc.duration} s, seed ${sc.seed}` : 'Manual flight';
      desc.append(h('p', { class: 'note', text: meta }));
    };
    let lastCat = '';
    for (const sc of SCENARIOS) {
      if (sc.category !== lastCat) {
        lastCat = sc.category;
        list.append(h('div', { class: 'note', text: sc.category }));
      }
      const b = h('button', { type: 'button', 'aria-pressed': String(sc.id === picked.id) }, sc.name);
      b.addEventListener('click', () => {
        picked = sc;
        buttons.forEach((x) => x.b.setAttribute('aria-pressed', String(x.sc.id === sc.id)));
        showDesc(sc);
        autoBtn.disabled = !(sc.script || sc.autopilot);
      });
      buttons.push({ sc, b });
      list.append(b);
    }
    const autoBtn = h('button', { type: 'button', class: 'btn btn--primary', text: 'Run automated test' });
    const manBtn = h('button', { type: 'button', class: 'btn', text: 'Fly manually' });
    autoBtn.addEventListener('click', () => this.app.startScenario(picked, 'auto'));
    manBtn.addEventListener('click', () => {
      this.app.startScenario(picked, 'manual');
      this.app.running = true;
      this.app.emit();
    });
    autoBtn.disabled = !(picked.script || picked.autopilot);
    showDesc(picked);

    const ts = select(
      'Time scale',
      [
        { value: '0.25', label: '¼×' },
        { value: '0.5', label: '½×' },
        { value: '1', label: '1× real time' },
        { value: '2', label: '2×' },
        { value: '4', label: '4×' },
      ],
      String(this.app.timeScale),
      (v) => (this.app.timeScale = Number(v)),
    );
    const dtSel = select(
      'Physics step',
      [
        { value: '120', label: '1/120 s (RK4)' },
        { value: '240', label: '1/240 s (RK4)' },
        { value: '480', label: '1/480 s (RK4)' },
      ],
      '240',
      (v) => {
        this.app.sim.dt = 1 / Number(v);
        this.app.reset();
      },
    );
    const rec = checkbox('Record automatically from scenario start', this.app.autoRecord, (v) => (this.app.autoRecord = v));
    const status = h('div', { class: 'kv' });
    const updateStatus = () => {
      clear(status);
      const a = this.app;
      const pairs: [string, string][] = [
        ['Active scenario', a.scenario.name],
        ['Mode', a.runMode === 'auto' ? 'Automated test' : 'Manual'],
        ['Recorder', a.recorder.recording ? `recording (${a.recorder.length} samples)` : `${a.recorder.length} samples`],
        ['Trim', a.sim.lastTrim ? (a.sim.lastTrim.converged ? `α ${fmt(a.sim.lastTrim.alpha / D2R, 2)}°, δe ${fmt(a.sim.lastTrim.de / D2R, 2)}°` : 'not converged') : '— (ground start)'],
      ];
      for (const [k, v] of pairs) status.append(h('span', { text: k }), h('span', { text: v }));
    };
    this.refreshers.push(updateStatus);
    // Live while the scenario tab is visible (recorder sample count, run mode changes).
    this.app.onFrame(() => {
      if (this.tab === 'scenario') updateStatus();
    });
    p.append(
      h('div', { class: 'group' }, h('h4', { text: 'Flight-test scenarios' }), list),
      h('div', { class: 'group' }, desc, h('div', { class: 'row' }, autoBtn, manBtn)),
      h('div', { class: 'group' }, h('h4', { text: 'Simulation' }), ts.el, dtSel.el, rec.el,
        h('p', { class: 'note', text: 'Fixed-step RK4 integration; the frame rate does not affect results. Automated runs are bit-for-bit repeatable for a given seed. Moving the stick during an automated run hands control to you.' })),
      h('div', { class: 'group' }, h('h4', { text: 'Status' }), status),
    );
  }

  // ───────────────────────────── Environment ─────────────────────────────

  private buildEnvironment(): void {
    const p = this.panels.env;
    const app = this.app;
    const env = () => app.sim.env.config;
    const presetHost = h('div', { class: 'seg' });
    const setPreset = segmented<Exclude<WeatherPreset, 'custom'>>(
      presetHost,
      (Object.keys(WEATHER_PRESETS) as Exclude<WeatherPreset, 'custom'>[]).map((k) => ({ id: k, label: WEATHER_PRESETS[k].label, title: WEATHER_PRESETS[k].description })),
      (id) => {
        app.sim.env.applyPreset(id);
        app.applyEnvironment({});
        syncAll();
      },
    );
    const sliders = {
      dT: slider({ label: 'ISA temperature deviation ΔT', min: -30, max: 30, step: 1, value: env().deltaISA, format: (v) => `${fmt(v)} K`, onInput: (v) => app.applyEnvironment({ deltaISA: v, weather: 'custom' }) }),
      qnh: slider({ label: 'Sea-level pressure', min: 950, max: 1050, step: 1, value: env().seaLevelPressure / 100, format: (v) => `${fmt(v)} hPa`, onInput: (v) => app.applyEnvironment({ seaLevelPressure: v * 100, weather: 'custom' }) }),
      ws: slider({ label: 'Wind speed (10 m AGL)', min: 0, max: 30, step: 0.5, value: env().windSpeed, format: (v) => `${fmt(v, 1)} m/s`, onInput: (v) => app.applyEnvironment({ windSpeed: v, weather: 'custom' }) }),
      wd: slider({ label: 'Wind direction (from)', min: 0, max: 360, step: 5, value: env().windFromDeg, format: (v) => `${fmt(v)}°`, onInput: (v) => app.applyEnvironment({ windFromDeg: v, weather: 'custom' }) }),
      turb: slider({ label: 'Turbulence intensity σw', min: 0, max: 7, step: 0.1, value: env().turbulenceSigma, format: (v) => `${fmt(v, 1)} m/s`, onInput: (v) => app.applyEnvironment({ turbulenceSigma: v, weather: 'custom' }) }),
      vis: slider({ label: 'Visibility', min: 1, max: 60, step: 1, value: env().visibility / 1000, format: (v) => `${fmt(v)} km`, onInput: (v) => app.applyEnvironment({ visibility: v * 1000, weather: 'custom' }) }),
      cc: slider({ label: 'Cloud cover', min: 0, max: 1, step: 0.05, value: env().cloudCover, format: (v) => `${fmt(v * 100)} %`, onInput: (v) => app.applyEnvironment({ cloudCover: v, weather: 'custom' }) }),
      cb: slider({ label: 'Cloud base', min: 300, max: 8000, step: 100, value: env().cloudBase, format: (v) => `${fmt(v)} m`, onInput: (v) => app.applyEnvironment({ cloudBase: v, cloudTop: Math.max(v + 300, env().cloudTop), weather: 'custom' }) }),
      rain: slider({ label: 'Rain (visual only)', min: 0, max: 1, step: 0.05, value: env().rain, format: (v) => `${fmt(v * 100)} %`, onInput: (v) => app.applyEnvironment({ rain: v, weather: 'custom' }) }),
    };
    const seedIn = h('input', { type: 'number', value: env().turbulenceSeed, min: 1, step: 1 });
    seedIn.addEventListener('change', () => app.applyEnvironment({ turbulenceSeed: Math.max(1, Math.round(Number(seedIn.value))) }));
    const syncAll = () => {
      const c = env();
      sliders.dT.set(c.deltaISA);
      sliders.qnh.set(c.seaLevelPressure / 100);
      sliders.ws.set(c.windSpeed);
      sliders.wd.set(c.windFromDeg);
      sliders.turb.set(c.turbulenceSigma);
      sliders.vis.set(c.visibility / 1000);
      sliders.cc.set(c.cloudCover);
      sliders.cb.set(c.cloudBase);
      sliders.rain.set(c.rain);
      seedIn.value = String(c.turbulenceSeed);
      if (c.weather !== 'custom') setPreset(c.weather);
      else setPreset('' as never);
    };
    const atm = h('div', { class: 'kv' });
    this.refreshers.push(() => {
      syncAll();
    });
    app.onFrame((s) => {
      if (this.tab !== 'env') return;
      clear(atm);
      const rows: [string, string][] = [
        ['Altitude', `${fmt(s.alt)} m`],
        ['Static temperature', `${fmt(s.atmos.T, 2)} K (${fmt(s.atmos.T - 273.15, 1)} °C)`],
        ['Static pressure', `${fmt(s.atmos.P)} Pa`],
        ['Density ρ', `${s.atmos.rho.toFixed(4)} kg/m³`],
        ['Density ratio σ', s.atmos.sigma.toFixed(4)],
        ['Speed of sound', `${fmt(s.atmos.a, 1)} m/s`],
        ['Dynamic viscosity', `${s.atmos.mu.toExponential(3)} Pa·s`],
        ['Mean wind (N, E)', `${fmt(s.windNED.x, 1)}, ${fmt(s.windNED.y, 1)} m/s`],
        ['Gust (u, v, w)', `${fmt(s.gustBody.x, 2)}, ${fmt(s.gustBody.y, 2)}, ${fmt(s.gustBody.z, 2)}`],
      ];
      for (const [k, v] of rows) atm.append(h('span', { text: k }), h('span', { text: v }));
    });
    p.append(
      h('div', { class: 'group' }, h('h4', { text: 'Weather presets' }), presetHost),
      h('div', { class: 'group' }, h('h4', { text: 'Atmosphere (ISA + ΔT)' }), sliders.dT.el, sliders.qnh.el),
      h('div', { class: 'group' }, h('h4', { text: 'Wind and turbulence (Dryden, MIL-F-8785C)' }), sliders.ws.el, sliders.wd.el, sliders.turb.el,
        h('div', { class: 'field' }, h('label', { text: 'Turbulence seed' }), seedIn),
        h('p', { class: 'note', text: 'Log-law wind profile to 300 m AGL. σw ≈ 1 light, 2.5–3 moderate, 5+ severe.' })),
      h('div', { class: 'group' }, h('h4', { text: 'Visibility, clouds, rain' }), sliders.vis.el, sliders.cc.el, sliders.cb.el, sliders.rain.el,
        h('p', { class: 'note', text: 'Clouds, rain and visibility are visual; they are not modelled aerodynamically.' })),
      h('div', { class: 'group' }, h('h4', { text: 'Atmosphere at the aircraft (ISA model)' }), atm),
    );
    syncAll();
  }

  // ───────────────────────────── Aircraft & FCS ─────────────────────────────

  private buildAircraft(): void {
    const p = this.panels.aircraft;
    const app = this.app;
    const fcs = () => app.sim.fcs.config;
    const modeHost = h('div', { class: 'seg' });
    const setMode = segmented<FcsMode>(modeHost, [
      { id: 'DIRECT', label: 'DIRECT', title: 'No augmentation (airframe is unstable in pitch)' },
      { id: 'SAS', label: 'SAS', title: 'Stability augmentation (rate + α feedback)' },
      { id: 'CAS', label: 'CAS', title: 'Command augmentation (NDI rate command, envelope limiters)' },
    ], (m) => {
      app.sim.fcs.setMode(m);
      app.emit();
    });
    const aoa = slider({ label: 'AoA limit (normal mode)', min: 15, max: 35, step: 1, value: fcs().aoaLimit / D2R, format: (v) => `${fmt(v)}°`, onInput: (v) => (fcs().aoaLimit = v * D2R) });
    const gmax = slider({ label: 'Load-factor limit', min: 4, max: 9, step: 0.5, value: fcs().gMax, format: (v) => `${fmt(v, 1)} g`, onInput: (v) => (fcs().gMax = v) });
    const hiA = checkbox('High-α research mode (AoA limit 70° with full aft stick)', fcs().highAlphaMode, (v) => { fcs().highAlphaMode = v; app.emit(); });
    const tvc = checkbox('Thrust vectoring (±15°, assumed)', fcs().tvcEnabled, (v) => { fcs().tvcEnabled = v; app.emit(); });
    const sens = slider({ label: 'Stick sensitivity (all axes)', min: 0.3, max: 1.5, step: 0.05, value: app.input.config.sensitivity.pitch, format: (v) => `${fmt(v * 100)} %`, onInput: (v) => {
      const c = app.input.config;
      c.sensitivity = { pitch: v, roll: v, yaw: v };
      app.input.setConfig(c);
    } });
    const apHost = h('div', { class: 'row' });
    const apBtn = (label: string, which: 'alt' | 'hdg' | 'spd') => {
      const b = h('button', { type: 'button', class: 'btn btn--small', 'aria-pressed': 'false', text: label });
      b.addEventListener('click', () => app.toggleAp(which));
      apHost.append(b);
      return b;
    };
    const bAlt = apBtn('ALT hold', 'alt'), bHdg = apBtn('HDG hold', 'hdg'), bSpd = apBtn('SPD hold', 'spd');
    const apInfo = h('div', { class: 'note' });
    const engHost = h('div', { class: 'row' });
    const engBtn = (id: 0 | 1) => {
      const b = h('button', { type: 'button', class: 'btn btn--small', 'aria-pressed': 'false', text: `Fail engine ${id === 0 ? 'L' : 'R'}` });
      b.addEventListener('click', () => {
        const e = app.sim.prop.engines[id];
        e.failed = !e.failed;
        app.emit();
      });
      engHost.append(b);
      return b;
    };
    const bEL = engBtn(0), bER = engBtn(1);
    const fuel = slider({ label: 'Fuel at next reset', min: 5, max: 100, step: 5, value: 60, format: (v) => `${fmt(v)} % (${fmt(v * 103)} kg)`, onInput: (v) => {
      for (const sc of [app.scenario]) sc.ic = { ...sc.ic, fuelFraction: v / 100 };
    } });
    const renderHost = h('div', { class: 'seg' });
    const setRender = segmented(renderHost, [
      { id: 'solid', label: 'Solid' },
      { id: 'wireframe', label: 'Wireframe' },
      { id: 'xray', label: 'X-ray' },
    ] as const, (m) => app.setRenderMode(m));
    const explode = slider({ label: 'Exploded view (inspection)', min: 0, max: 1, step: 0.05, value: 0, format: (v) => `${fmt(v * 100)} %`, onInput: (v) => app.model?.setExploded(v) });
    const hud = checkbox('HUD (cockpit and chase views)', app.showHud, (v) => { app.showHud = v; });
    const trail = checkbox('Trajectory trail', app.showTrail, (v) => { app.showTrail = v; });
    const units = select('Units', [
      { value: 'kmh-m', label: 'km/h, m (metric)' },
      { value: 'kt-ft', label: 'kt, ft (imperial)' },
      { value: 'ms-m', label: 'm/s, m (SI)' },
    ], 'kmh-m', (v) => {
      const [sp, al] = v.split('-') as ['kmh' | 'kt' | 'ms', 'm' | 'ft'];
      app.setUnits(sp, al);
    });
    const mouseBtn = h('button', { type: 'button', class: 'btn btn--small', text: 'Engage mouse flight' });
    mouseBtn.addEventListener('click', async () => {
      const c = app.input.config;
      c.mouseFlight = true;
      app.input.setConfig(c);
      const ok = await app.input.requestMouseFlight();
      if (!ok) mouseBtn.textContent = 'Pointer lock refused by the browser';
    });
    this.refreshers.push(() => {
      setMode(fcs().mode);
      aoa.set(fcs().aoaLimit / D2R);
      gmax.set(fcs().gMax);
      hiA.set(fcs().highAlphaMode);
      tvc.set(fcs().tvcEnabled);
      const ap = app.sim.fcs.ap;
      bAlt.setAttribute('aria-pressed', String(ap.altHold));
      bHdg.setAttribute('aria-pressed', String(ap.hdgHold));
      bSpd.setAttribute('aria-pressed', String(ap.spdHold));
      apInfo.textContent = `Targets: ${fmt(ap.altTarget)} m · ${fmt(((ap.hdgTarget / D2R) + 360) % 360)}° · ${fmt(ap.spdTarget * 3.6)} km/h CAS (CAS mode only)`;
      bEL.setAttribute('aria-pressed', String(app.sim.prop.engines[0].failed));
      bER.setAttribute('aria-pressed', String(app.sim.prop.engines[1].failed));
      setRender(app.renderMode);
    });
    p.append(
      h('div', { class: 'group' }, h('h4', { text: 'Flight-control system' }), modeHost,
        h('p', { class: 'note note--fcs', text: 'Generic research control laws written for this simulator (DIRECT / SAS / CAS with nonlinear dynamic inversion). They are NOT the Su-57’s flight-control system, whose laws and gains are not public.' }),
        aoa.el, gmax.el, hiA.el, tvc.el, sens.el),
      h('div', { class: 'group' }, h('h4', { text: 'Autopilot (CAS)' }), apHost, apInfo),
      h('div', { class: 'group' }, h('h4', { text: 'Engines and fuel' }), engHost,
        h('p', { class: 'note', text: 'Failed engines windmill; asymmetric thrust yaws the aircraft. Fuel load applies at the next reset.' }), fuel.el),
      h('div', { class: 'group' }, h('h4', { text: 'Display' }), renderHost, explode.el, hud.el, trail.el, units.el),
      h('div', { class: 'group' }, h('h4', { text: 'Mouse flight' }), mouseBtn,
        h('p', { class: 'note', text: 'Locks the pointer to the 3-D view: mouse = stick, wheel = throttle, Esc releases. Full device set-up under Controls.' })),
    );
  }
}
