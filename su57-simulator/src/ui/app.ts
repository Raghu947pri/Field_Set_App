/**
 * Application controller: owns the simulation, recorder, input, renderer and UI panels and
 * runs the frame loop. Rendering, physics and UI stay separate: the physics advances in fixed
 * steps, the renderer and panels only read the resulting SimSnapshot.
 */
import * as THREE from 'three';
import { Simulation, MODEL_VERSION } from '../fdm/simulation';
import type { SimSnapshot } from '../fdm/snapshot';
import { FlightRecorder } from '../telemetry/recorder';
import { InputManager } from '../input/inputManager';
import type { ActionId } from '../input/bindings';
import { RenderEngine } from '../render/renderer';
import type { CameraMode } from '../render/cameras';
import { Su57Model, type RenderMode } from '../render/aircraftModel';
import { AeroVizManager, type VizMode } from '../cfdviz/vizManager';
import { InstrumentPanel, Hud, renderMfdPage } from '../instruments/index';
import { applyScenario, SCENARIOS, type Scenario } from '../scenarios/scenarios';
import type { PilotInput } from '../fcs/types';
import { NEUTRAL_INPUT } from '../fcs/types';
import type { SpeedUnit, AltUnit } from '../core/units';
import type { EnvironmentConfig } from '../environment/environment';

export type RunMode = 'auto' | 'manual';
type Listener = () => void;

export class App {
  readonly sim = new Simulation();
  readonly recorder = new FlightRecorder(20);
  readonly input: InputManager;
  readonly render: RenderEngine;
  readonly viz: AeroVizManager;
  readonly instruments: InstrumentPanel;
  readonly hud: Hud;
  model: Su57Model | null = null;
  scenario: Scenario = SCENARIOS[0];
  runMode: RunMode = 'manual';
  running = false;
  timeScale = 1;
  autoRecord = true;
  showHud = true;
  showTrail = true;
  renderMode: RenderMode = 'solid';
  units: { speed: SpeedUnit; alt: AltUnit } = { speed: 'kmh', alt: 'm' };
  phase: string | null = null;
  testComplete = false;
  snapshot: SimSnapshot;
  /** Environment overrides made by the user (kept across scenario resets). */
  envOverride: Partial<EnvironmentConfig> | null = null;
  private listeners = new Set<Listener>();
  private scriptMem: Record<string, number> = {};
  private baseInput: PilotInput = { ...NEUTRAL_INPUT };
  private last = performance.now();
  private mfdCanvases: HTMLCanvasElement[] = [];
  private mfdTextures: THREE.CanvasTexture[] = [];
  private mfdT = 0;
  private uiT = 0;
  private visible = true;
  private readonly viewport: HTMLElement;
  private readonly hudCanvas: HTMLCanvasElement;
  private onFrameHooks: ((s: SimSnapshot, dt: number) => void)[] = [];

  constructor(els: { gl: HTMLCanvasElement; hud: HTMLCanvasElement; viewport: HTMLElement; instruments: HTMLElement }) {
    this.viewport = els.viewport;
    this.hudCanvas = els.hud;
    this.render = new RenderEngine(els.gl);
    this.viz = new AeroVizManager(this.render.aircraftRoot, els.viewport);
    this.input = new InputManager(els.gl);
    this.instruments = new InstrumentPanel(els.instruments, { speedUnit: 'kmh', altUnit: 'm' });
    this.hud = new Hud(els.hud);
    this.snapshot = this.sim.snapshot();
    this.input.onAction((a) => this.onAction(a));
    els.gl.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (this.input.mouseFlightActive) this.input.wheel(e.deltaY);
        else this.render.cameras.wheel(e.deltaY);
      },
      { passive: false },
    );
    document.addEventListener('pointerlockchange', () => {
      this.render.cameras.inputLocked = document.pointerLockElement === els.gl;
      this.emit();
    });
    document.addEventListener('visibilitychange', () => {
      this.visible = document.visibilityState === 'visible';
      this.last = performance.now();
    });
    new ResizeObserver(() => this.resize()).observe(els.viewport);
  }

  /** Build the 3-D aircraft (separate so the boot screen can report progress). */
  loadModel(): void {
    this.model = new Su57Model({ quality: 'high' });
    this.render.aircraftRoot.add(this.model.root);
    this.model.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    this.viz.setModel(this.model);
    for (let i = 0; i < 3; i++) {
      const c = document.createElement('canvas');
      c.width = c.height = 512;
      this.mfdCanvases.push(c);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      this.mfdTextures.push(t);
    }
    this.model.setMfdTextures(this.mfdTextures);
  }

  on(cb: Listener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  emit(): void {
    for (const l of this.listeners) l();
  }

  onFrame(cb: (s: SimSnapshot, dt: number) => void): void {
    this.onFrameHooks.push(cb);
  }

  // ───────────────────────────── Scenario control ─────────────────────────────

  startScenario(sc: Scenario, mode: RunMode): void {
    this.scenario = sc;
    this.runMode = mode;
    this.testComplete = false;
    this.phase = null;
    this.scriptMem = {};
    applyScenario(this.sim, sc, this.envOverride ?? undefined);
    this.render.setEnvironment(this.sim.env.config);
    this.render.trail.clear();
    const s = this.sim.snapshot();
    this.baseInput = { ...NEUTRAL_INPUT, throttleL: s.input.throttle, throttleR: s.input.throttle, gearDown: sc.ic.gearDown || sc.ic.onGround, wheelBrake: 0 };
    this.input.setState({ throttle: s.input.throttle, gearDown: this.baseInput.gearDown, airbrake: false });
    this.snapshot = s;
    if (this.autoRecord) this.startRecording();
    else this.recorder.stop();
    this.running = mode === 'auto' || this.running;
    this.emit();
  }

  reset(): void {
    this.startScenario(this.scenario, this.runMode);
  }

  startRecording(): void {
    const d = new Date();
    this.recorder.start({
      scenario: this.scenario.name,
      scenarioId: this.scenario.id,
      startedAtLocal: d.toLocaleString(),
      seed: this.sim.seed,
      dtPhysics: this.sim.dt,
      modelVersion: MODEL_VERSION,
      notes: [
        `Run mode: ${this.runMode === 'auto' ? 'automated test inputs' : 'manual piloting'}`,
        `FCS: ${this.sim.fcs.config.mode}${this.sim.fcs.config.highAlphaMode ? ' (high-α mode)' : ''}, TVC ${this.sim.fcs.config.tvcEnabled ? 'on' : 'off'}`,
        `Weather: ${this.sim.env.config.weather}, wind ${this.sim.env.config.windSpeed} m/s from ${this.sim.env.config.windFromDeg}°, turbulence σw ${this.sim.env.config.turbulenceSigma} m/s`,
      ],
    });
    this.recorder.offer(this.sim.snapshot());
    this.emit();
  }

  toggleRecording(): void {
    if (this.recorder.recording) this.recorder.stop();
    else this.startRecording();
    this.emit();
  }

  toggleRun(): void {
    if (this.sim.halted) {
      this.reset();
      return;
    }
    this.running = !this.running;
    this.last = performance.now();
    this.emit();
  }

  setCamera(m: CameraMode): void {
    this.render.setCameraMode(m);
    if (this.model) this.model.setHighlight(null);
    this.emit();
  }

  setViz(m: VizMode): void {
    this.viz.setMode(m);
    // The vertical velocity slice reads best from the side: swing the chase camera round.
    if (m === 'velocity' && this.render.cameras.mode === 'chase') this.render.cameras.setChaseAngles(1.25, 0.15);
    else if (this.render.cameras.mode === 'chase') this.render.cameras.setChaseAngles(0, 0.18);
    this.emit();
  }

  setRenderMode(m: RenderMode): void {
    this.renderMode = m;
    this.model?.setRenderMode(m);
    this.emit();
  }

  setUnits(speed: SpeedUnit, alt: AltUnit): void {
    this.units = { speed, alt };
    this.instruments.setUnits(speed, alt);
    this.hud.setUnits(speed, alt);
    this.emit();
  }

  applyEnvironment(patch: Partial<EnvironmentConfig>): void {
    this.sim.env.setConfig(patch);
    this.envOverride = { ...this.sim.env.config };
    this.render.setEnvironment(this.sim.env.config);
    this.emit();
  }

  private onAction(a: ActionId): void {
    const fcs = this.sim.fcs;
    const cams: CameraMode[] = ['inspect', 'cockpit', 'chase', 'tower', 'free'];
    switch (a) {
      case 'pause': this.toggleRun(); break;
      case 'reset': this.reset(); break;
      case 'record': this.toggleRecording(); break;
      case 'camInspect': this.setCamera('inspect'); break;
      case 'camCockpit': this.setCamera('cockpit'); break;
      case 'camChase': this.setCamera('chase'); break;
      case 'camTower': this.setCamera('tower'); break;
      case 'camFree': this.setCamera('free'); break;
      case 'camNext': this.setCamera(cams[(cams.indexOf(this.render.cameras.mode) + 1) % cams.length]); break;
      case 'vizNormal': this.setViz('normal'); break;
      case 'vizAirflow': this.setViz('airflow'); break;
      case 'vizPressure': this.setViz('pressure'); break;
      case 'vizVelocity': this.setViz('velocity'); break;
      case 'vizForces': this.setViz('forces'); break;
      case 'wireframe': this.setRenderMode(this.renderMode === 'wireframe' ? 'solid' : 'wireframe'); break;
      case 'hud': this.showHud = !this.showHud; this.emit(); break;
      case 'fcsMode': {
        const order = ['DIRECT', 'SAS', 'CAS'] as const;
        fcs.setMode(order[(order.indexOf(fcs.config.mode) + 1) % 3]);
        this.emit();
        break;
      }
      case 'tvc': fcs.config.tvcEnabled = !fcs.config.tvcEnabled; this.emit(); break;
      case 'highAlpha': fcs.config.highAlphaMode = !fcs.config.highAlphaMode; this.emit(); break;
      case 'apAlt': this.toggleAp('alt'); break;
      case 'apHdg': this.toggleAp('hdg'); break;
      case 'apSpd': this.toggleAp('spd'); break;
      default:
        this.emit();
    }
  }

  toggleAp(which: 'alt' | 'hdg' | 'spd'): void {
    const s = this.sim.snapshot();
    const ap = this.sim.fcs.ap;
    if (which === 'alt') {
      ap.altHold = !ap.altHold;
      if (ap.altHold) ap.altTarget = Math.round(s.alt / 10) * 10;
    } else if (which === 'hdg') {
      ap.hdgHold = !ap.hdgHold;
      if (ap.hdgHold) ap.hdgTarget = s.heading;
    } else {
      if (ap.spdHold) ap.spdHold = false;
      else this.sim.fcs.engageAutothrottle(s.input.throttle, s.cas);
    }
    if (this.sim.fcs.config.mode !== 'CAS' && (ap.altHold || ap.hdgHold || ap.spdHold)) this.sim.fcs.setMode('CAS');
    this.emit();
  }

  // ───────────────────────────── Frame loop ─────────────────────────────

  private resize(): void {
    this.render.resize();
    const r = this.viewport.getBoundingClientRect();
    this.viz.resize(r.width, r.height);
    const pr = Math.min(window.devicePixelRatio, 2);
    this.hudCanvas.width = Math.round(r.width * pr);
    this.hudCanvas.height = Math.round(r.height * pr);
  }

  private pilotInput = (): PilotInput => {
    if (this.runMode === 'auto' && this.scenario.script) {
      const s = this.sim.snapshot();
      const cmd = this.scenario.script({ t: s.t, s, sim: this.sim, mem: this.scriptMem, base: this.baseInput });
      if (cmd.phase) this.phase = cmd.phase;
      const { phase: _p, ...rest } = cmd;
      return { ...this.baseInput, ...rest };
    }
    if (this.runMode === 'auto') return { ...this.baseInput, throttleL: this.sim.snapshot().input.throttleL, throttleR: this.sim.snapshot().input.throttleR };
    return this.frameInput;
  };

  private frameInput: PilotInput = { ...NEUTRAL_INPUT };

  start(): void {
    const frame = (now: number) => {
      requestAnimationFrame(frame);
      if (!this.visible) return;
      const dt = Math.min((now - this.last) / 1000, 0.25);
      this.last = now;
      this.tick(dt, now / 1000);
    };
    requestAnimationFrame(frame);
  }

  private tick(dt: number, now: number): void {
    this.frameInput = this.input.poll(dt);
    // Any manual stick input during an automated run hands control back to the pilot.
    if (this.runMode === 'auto' && this.running && (Math.abs(this.frameInput.stickPitch) > 0.3 || Math.abs(this.frameInput.stickRoll) > 0.3)) {
      this.runMode = 'manual';
      this.phase = 'Pilot override — manual control';
      this.input.setState({ throttle: this.snapshot.input.throttle, gearDown: this.snapshot.input.gearCmdDown });
      this.emit();
    }
    if (this.running && !this.sim.halted) {
      const wasHalted = this.sim.halted;
      this.sim.advance(dt, this.pilotInput, this.timeScale, 240, () => {
        if (this.recorder.isDue(this.sim.t)) this.recorder.offer(this.sim.snapshot());
      });
      if (!wasHalted && this.sim.halted) {
        this.recorder.offer(this.sim.snapshot());
        this.recorder.stop();
        this.running = false;
        this.emit();
      }
      if (this.runMode === 'auto' && this.scenario.duration > 0 && this.sim.t >= this.scenario.duration && !this.testComplete) {
        this.testComplete = true;
        this.running = false;
        this.recorder.stop();
        this.emit();
      }
    }
    const s = (this.snapshot = this.sim.snapshot());
    s.autopilot.testInput = this.runMode === 'auto' ? this.phase : null;
    this.model?.update({ surfaces: s.surfaces, engines: s.engines }, dt);
    this.render.update(s, dt, this.showTrail);
    this.viz.update(s, now, dt);
    const camMode = this.render.cameras.mode;
    if (this.showHud && (camMode === 'cockpit' || camMode === 'chase')) {
      this.hud.draw(s, { fovYDeg: this.render.camera.fov, mode: camMode === 'cockpit' ? 'cockpit' : 'chase', speedUnit: this.units.speed, altUnit: this.units.alt });
    } else this.hud.clear();
    this.instruments.update(s);
    if (camMode === 'cockpit' && now - this.mfdT > 0.2) {
      this.mfdT = now;
      const pages = ['pfd', 'engine', 'nav'] as const;
      this.mfdCanvases.forEach((c, i) => {
        const ctx = c.getContext('2d')!;
        renderMfdPage(ctx, c.width, c.height, s, pages[i], { speedUnit: this.units.speed, altUnit: this.units.alt });
        this.mfdTextures[i].needsUpdate = true;
      });
    }
    this.render.render();
    this.viz.renderLabels(this.render.scene, this.render.camera);
    if (now - this.uiT > 0.1) {
      this.uiT = now;
      for (const h of this.onFrameHooks) h(s, dt);
    }
  }
}
