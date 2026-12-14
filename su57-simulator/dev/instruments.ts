/**
 * Dev harness for MODULE 8 (instruments). Drives every instrument from the synthetic
 * makeDemoSnapshot(t). URL params: t=<s>, freeze=1, hud=cockpit|chase|none, su=kmh|kt|ms,
 * au=m|ft, fov=<deg>, flags=stall,crash,ovg,gear,fuel,egt,aoalim,glim,brake,airbrake,wow,fail,warn,ap
 */
import '../src/styles/theme.css';
import '../src/styles/instruments.css';
import { makeDemoSnapshot } from '../src/fdm/demoSnapshot';
import type { SimSnapshot } from '../src/fdm/snapshot';
import type { AltUnit, SpeedUnit } from '../src/core/units';
import { Hud, InstrumentPanel, renderMfdPage, type MfdPage } from '../src/instruments';

const q = new URLSearchParams(location.search);
let t = Number(q.get('t') ?? '30');
let playing = q.get('freeze') !== '1';
let hudMode = (q.get('hud') ?? 'cockpit') as 'cockpit' | 'chase' | 'none';
let su = (q.get('su') ?? 'kmh') as SpeedUnit;
let au = (q.get('au') ?? 'm') as AltUnit;
const fov = Number(q.get('fov') ?? '55');
const flags = new Set((q.get('flags') ?? '').split(',').filter(Boolean));
const mfdSize = Number(q.get('mfd') ?? '220');

const style = document.createElement('style');
style.textContent = `
  html, body { margin: 0; height: 100%; background: var(--bg-0); color: var(--text); font-family: var(--font-ui); }
  #app { display: flex; flex-direction: column; min-height: 100vh; }
  .bar { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; padding: 8px 12px; border-bottom: 1px solid var(--line); font-size: 13px; }
  .bar label { display: inline-flex; gap: 6px; align-items: center; color: var(--muted); }
  .bar select, .bar button { font: inherit; color: var(--text); background: var(--panel-2); border: 1px solid var(--line-2); border-radius: 4px; padding: 3px 8px; }
  .main { flex: 1; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; padding: 10px; min-height: 0; }
  .viewport { position: relative; min-height: 360px; border: 1px solid var(--line); border-radius: 6px; overflow: hidden;
    background: linear-gradient(#20425f 0%, #4f7ea6 48%, #6a8a5a 50%, #2f3d25 100%); }
  .mfds { display: flex; flex-direction: column; gap: 8px; }
  .mfds canvas { width: ${mfdSize}px; height: ${mfdSize}px; display: block; border-radius: 4px; }
  .t { font-family: var(--font-mono); color: var(--accent); min-width: 70px; }
`;
document.head.appendChild(style);

const app = document.getElementById('app') as HTMLElement;
app.innerHTML = `
  <div class="bar">
    <button id="play" type="button"></button>
    <label>t <input id="time" type="range" min="0" max="600" step="0.1" /></label><span class="t" id="tv"></span>
    <label>Speed <select id="su"><option value="kmh">km/h</option><option value="kt">kt</option><option value="ms">m/s</option></select></label>
    <label>Alt <select id="au"><option value="m">m</option><option value="ft">ft</option></select></label>
    <label>HUD <select id="hud"><option value="cockpit">cockpit</option><option value="chase">chase</option><option value="none">none</option></select></label>
    <label><input type="checkbox" data-f="stall" /> stall</label>
    <label><input type="checkbox" data-f="crash" /> crash</label>
    <label><input type="checkbox" data-f="fail" /> eng fail</label>
    <label><input type="checkbox" data-f="aoalim" /> AoA lim</label>
    <label><input type="checkbox" data-f="gear" /> gear unsafe</label>
    <label><input type="checkbox" data-f="warn" /> messages</label>
    <label><input type="checkbox" data-f="ap" /> autopilot</label>
  </div>
  <div class="main">
    <div class="viewport" id="vp"><canvas class="hud-canvas" id="hud-canvas"></canvas></div>
    <div class="mfds"><canvas id="mfd-pfd"></canvas><canvas id="mfd-engine"></canvas><canvas id="mfd-nav"></canvas></div>
  </div>
  <div id="panel"></div>
`;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const panel = new InstrumentPanel($('panel'), { speedUnit: su, altUnit: au });
const hud = new Hud($<HTMLCanvasElement>('hud-canvas'));
const mfds: [HTMLCanvasElement, MfdPage][] = [
  [$('mfd-pfd'), 'pfd'],
  [$('mfd-engine'), 'engine'],
  [$('mfd-nav'), 'nav'],
];

($('su') as HTMLSelectElement).value = su;
($('au') as HTMLSelectElement).value = au;
($('hud') as HTMLSelectElement).value = hudMode;
document.querySelectorAll<HTMLInputElement>('input[data-f]').forEach((el) => {
  el.checked = flags.has(el.dataset.f as string);
  el.addEventListener('change', () => {
    if (el.checked) flags.add(el.dataset.f as string);
    else flags.delete(el.dataset.f as string);
    if (!playing) frame();
  });
});
$('su').addEventListener('change', (e) => {
  su = (e.target as HTMLSelectElement).value as SpeedUnit;
  panel.setUnits(su, au);
  if (!playing) frame();
});
$('au').addEventListener('change', (e) => {
  au = (e.target as HTMLSelectElement).value as AltUnit;
  panel.setUnits(su, au);
  if (!playing) frame();
});
$('hud').addEventListener('change', (e) => {
  hudMode = (e.target as HTMLSelectElement).value as typeof hudMode;
  if (hudMode === 'none') hud.clear();
  if (!playing) frame();
});
const timeEl = $<HTMLInputElement>('time');
timeEl.value = String(t);
timeEl.addEventListener('input', () => {
  t = Number(timeEl.value);
  if (!playing) frame();
});
const playBtn = $<HTMLButtonElement>('play');
const syncPlay = (): void => {
  playBtn.textContent = playing ? 'Pause' : 'Play';
};
syncPlay();
playBtn.addEventListener('click', () => {
  playing = !playing;
  syncPlay();
});

const num = (k: string): number | null => (q.has(k) ? Number(q.get(k)) : null);
const OVR = { pitch: num('pitch'), roll: num('roll'), alpha: num('alpha'), hdg: num('hdg'), nz: num('nz'), vs: num('vs') };

function applyFlags(s: SimSnapshot): SimSnapshot {
  const d2r = Math.PI / 180;
  if (OVR.pitch !== null) {
    s.pitch = OVR.pitch * d2r;
    s.flightPath = s.pitch - 4 * d2r;
  }
  if (OVR.roll !== null) s.roll = OVR.roll * d2r;
  if (OVR.alpha !== null) {
    s.alpha = OVR.alpha * d2r;
    s.u = s.tas * Math.cos(s.alpha);
    s.w = s.tas * Math.sin(s.alpha);
  }
  if (OVR.hdg !== null) {
    s.heading = OVR.hdg * d2r;
    s.track = s.heading + 3 * d2r;
  }
  if (OVR.nz !== null) s.nz = OVR.nz;
  if (OVR.vs !== null) s.verticalSpeed = OVR.vs;
  if (flags.has('stall')) s.flags.stall = true;
  if (flags.has('crash')) {
    s.flags.crashed = true;
    s.crashReason = 'Ground impact';
  }
  if (flags.has('ovg')) s.flags.overG = true;
  if (flags.has('gear')) s.flags.gearUnsafe = true;
  if (flags.has('fuel')) s.flags.lowFuel = true;
  if (flags.has('aoalim')) {
    s.limiter.aoa = true;
    s.alpha = 27 * (Math.PI / 180);
  }
  if (flags.has('glim')) s.limiter.g = true;
  if (flags.has('brake')) s.input.wheelBrake = 1;
  if (flags.has('airbrake')) s.surfaces.airbrake = 1;
  if (flags.has('wow')) s.weightOnWheels = true;
  if (flags.has('egt')) {
    s.engines[1].egtC = 870;
    s.engines[1].limiting = true;
    s.engines[1].warnings = ['EGT LIMITER'];
  }
  if (flags.has('fail')) {
    const e = s.engines[0];
    e.failed = true;
    e.running = false;
    e.n2 = 14;
    e.thrust = 0;
    e.thrustDry = 0;
    e.fuelFlow = 0;
    e.egtC = 120;
    e.afterburner = 0;
    e.abLit = false;
  }
  if (flags.has('warn')) s.warnings = ['LEFT ENGINE FAIL', 'MASTER CAUTION: LOW FUEL', 'AOA LIMITER ACTIVE', 'GEAR UNSAFE'];
  if (flags.has('ap')) {
    s.autopilot.altHold = true;
    s.autopilot.hdgHold = true;
    s.autopilot.spdHold = true;
    s.autopilot.hdgTarget = s.heading + 0.35;
    s.autopilot.testInput = 'pitch doublet';
  }
  return s;
}

let lastMfd = 0;
function frame(): void {
  const s = applyFlags(makeDemoSnapshot(t));
  $('tv').textContent = `${t.toFixed(1)} s`;
  panel.update(s);
  if (hudMode !== 'none') hud.draw(s, { fovYDeg: fov, mode: hudMode, speedUnit: su, altUnit: au });
  const now = performance.now();
  if (now - lastMfd > 100) {
    lastMfd = now;
    for (const [c, page] of mfds) {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(c.clientWidth * dpr);
      const h = Math.round(c.clientHeight * dpr);
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const ctx = c.getContext('2d');
      if (ctx) renderMfdPage(ctx, w, h, s, page, { speedUnit: su, altUnit: au });
    }
  }
}

let prev = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.1, (now - prev) / 1000);
  prev = now;
  if (playing) {
    t = (t + dt) % 600;
    timeEl.value = String(t);
  }
  frame();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
