/**
 * Entry point: builds the workstation UI and starts the simulation loop.
 */
import './styles/app.css';
import './styles/instruments.css';
import { App } from './ui/app';
import { $, h } from './ui/dom';
import { Sidebar } from './ui/sidebar';
import { TelemetryPanel } from './ui/telemetryPanel';
import { Overlays } from './ui/overlays';
import { ControlsDialog } from './ui/controlsDialog';
import { AeroWorkspace } from './ui/aeroWorkspace';
import { ValidationWorkspace } from './ui/validationWorkspace';
import { DocsWorkspace } from './ui/docsWorkspace';
import { AnalysisWorkspace } from './ui/analysisWorkspace';
import { primeDownloads } from './telemetry/export';
import { scenarioById } from './scenarios/scenarios';
import { formatFlightTime } from './instruments/index';

function boot(msg: string): void {
  const el = document.getElementById('boot-msg');
  if (el) el.textContent = msg;
}

async function main(): Promise<void> {
  const appEl = $('app');
  appEl.hidden = false; // layout must exist before WebGL/ResizeObserver set-up
  boot('Building the 3-D aircraft model…');
  await new Promise((r) => requestAnimationFrame(r));

  const app = new App({
    gl: $('gl') as HTMLCanvasElement,
    hud: $('hud') as HTMLCanvasElement,
    viewport: $('viewport'),
    instruments: $('instruments'),
  });
  app.loadModel();
  boot('Initialising the flight model…');
  new Sidebar($('sidebar'), app);
  new TelemetryPanel($('telemetry'), app);
  new Overlays(app, {
    cam: $('cam-seg'),
    viz: $('viz-seg'),
    render: $('render-seg'),
    legend: $('viz-legend'),
    phase: $('vp-phase'),
    banner: $('vp-banner'),
    inspector: $('inspector'),
    section: $('section-chart'),
    hint: $('vp-hint'),
    gl: $('gl') as HTMLCanvasElement,
  });
  const controls = new ControlsDialog($('controls-dialog') as HTMLDialogElement, app);
  const aero = new AeroWorkspace($('ws-aero'), app);
  const validation = new ValidationWorkspace($('ws-validation'));
  void validation;
  new DocsWorkspace($('ws-docs'));
  const dataHost = $('ws-data');
  const analysis = new AnalysisWorkspace(dataHost, app.recorder);
  analysis.setVisible(false);
  primeDownloads();

  // Workspace tabs (selection follows click; arrow keys move between tabs).
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('.ws-tabs [role="tab"]')];
  const selectWs = (ws: string) => {
    for (const t of tabs) {
      const on = t.dataset.ws === ws;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $(`ws-${t.dataset.ws}`).hidden = !on;
    }
    analysis.setVisible(ws === 'data');
    if (ws === 'data') analysis.refresh(true);
    aero.setVisible(ws === 'aero');
    try {
      history.replaceState(null, '', ws === 'flight' ? location.pathname + location.search : `#${ws}`);
    } catch {
      /* sandboxed frames may refuse history changes */
    }
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => selectWs(t.dataset.ws!));
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      n.focus();
      selectWs(n.dataset.ws!);
    });
  });
  const fromHash = location.hash.replace('#', '');
  if (['aero', 'data', 'validation', 'docs'].includes(fromHash)) selectWs(fromHash);
  window.addEventListener('hashchange', () => {
    const w = location.hash.replace('#', '') || 'flight';
    if (['flight', 'aero', 'data', 'validation', 'docs'].includes(w)) selectWs(w);
  });
  setInterval(() => analysis.refresh(), 500);

  // Top-bar controls.
  const runBtn = $('btn-run') as HTMLButtonElement;
  const recBtn = $('btn-rec') as HTMLButtonElement;
  runBtn.addEventListener('click', () => app.toggleRun());
  $('btn-reset').addEventListener('click', () => app.reset());
  recBtn.addEventListener('click', () => app.toggleRecording());
  $('btn-controls').addEventListener('click', () => controls.open());
  const stTime = $('st-time'), stMode = $('st-mode');
  const syncTop = () => {
    runBtn.textContent = app.sim.halted ? 'Reset' : app.running ? 'Pause' : 'Start';
    recBtn.setAttribute('aria-pressed', String(app.recorder.recording));
  };
  app.on(syncTop);
  app.onFrame((s) => {
    stTime.textContent = `t ${formatFlightTime(s.t)}${app.timeScale !== 1 ? `  ×${app.timeScale}` : ''}`;
    const ap = [s.autopilot.altHold && 'ALT', s.autopilot.hdgHold && 'HDG', s.autopilot.spdHold && 'SPD'].filter(Boolean).join(' ');
    stMode.textContent = `${s.fcsMode}${s.tvcEnabled ? ' · TVC' : ''}${ap ? ' · AP ' + ap : ''}`;
    syncTop();
  });

  // Initial scenario: on the runway, paused, chase view.
  app.startScenario(scenarioById('free-ground'), 'manual');
  app.running = false;
  app.setCamera('chase');
  document.getElementById('boot')?.remove();
  app.start();
  app.emit();
  (window as unknown as { su57: App }).su57 = app; // console access for engineering use
  void h;
}

main().catch((err) => {
  console.error(err);
  boot(`Start-up failed: ${err instanceof Error ? err.message : String(err)}. WebGL is required.`);
  const appEl = document.getElementById('app');
  if (appEl) appEl.hidden = true;
});
