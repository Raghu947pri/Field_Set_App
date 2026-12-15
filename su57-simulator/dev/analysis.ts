/** Dev harness for the Data Analysis workspace. Synthetic data from makeDemoSnapshot (not physics). */
import '../src/styles/theme.css';
import { FlightRecorder } from '../src/telemetry/recorder';
import { makeDemoSnapshot } from '../src/fdm/demoSnapshot';
import { AnalysisWorkspace } from '../src/ui/analysisWorkspace';

const params = new URLSearchParams(location.search);
const rate = Number(params.get('rate') || 20);
const duration = Number(params.get('dur') || 600);
const dt = 1 / 240;

const rec = new FlightRecorder(rate);
function start(): void {
  rec.start({
    scenario: 'Demo: synthetic manoeuvre sequence',
    scenarioId: 'demo-synthetic',
    startedAtLocal: new Date().toLocaleString(),
    seed: 42,
    dtPhysics: dt,
    modelVersion: 'dev-harness',
    notes: ['Synthetic snapshot generator, not physics'],
  });
}
let simT = 0;
function append(seconds: number): void {
  const end = simT + seconds;
  for (; simT <= end; simT += dt) rec.offer(makeDemoSnapshot(simT));
}

start();
if (!params.has('empty')) {
  const t0 = performance.now();
  append(duration);
  (window as unknown as Record<string, unknown>).__fillMs = performance.now() - t0;
}

const ws = new AnalysisWorkspace(document.getElementById('ws')!, rec);
const info = document.getElementById('h-info')!;
const tick = () => {
  ws.refresh();
  info.textContent = `${rec.length} samples @ ${rate} Hz`;
};
setInterval(tick, 500);
tick();

let live: ReturnType<typeof setInterval> | null = null;
document.getElementById('h-append')!.addEventListener('click', () => append(30));
document.getElementById('h-live')!.addEventListener('click', () => {
  if (live) {
    clearInterval(live);
    live = null;
  } else live = setInterval(() => append(0.5), 100);
});
document.getElementById('h-clear')!.addEventListener('click', () => {
  simT = 0;
  start();
});

Object.assign(window as unknown as Record<string, unknown>, { __ws: ws, __rec: rec, __append: append });
