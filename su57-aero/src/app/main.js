// Su-57 aero lab: application wiring (viewer, analysis worker, overlay layers,
// panels, charts, exports).
import * as THREE from 'three';
import { Viewer } from './viewer.js';
import { buildAircraft } from '../geometry/aircraft.js';
import { createEngineClient } from './rpc.js';
import * as Ly from './layers.js';
import { LineChart } from './charts.js';
import { colorize, cssGradient } from './colormap.js';
import { flightState } from '../aero/atmosphere.js';
import { meshReport } from '../mesh/quality.js';
import { $, $$, esc, num, sig, h, slider, check, select, segmented, button, heading, note, kvGrid, table, debounce, clamp } from './ui.js';
import { downloadMode, saveFile, copyText, parsePointCSV, makePointIndex, base64ToBytes } from './io.js';
import WORKER_SRC from 'virtual:worker';
import WASM_B64 from 'virtual:wasm';

const CONTROL_IDS = ['levcon_R', 'levcon_L', 'leflap_R', 'leflap_L', 'flaperon_R', 'flaperon_L', 'aileron_R', 'aileron_L', 'stab_R', 'stab_L', 'fin_R', 'fin_L'];

// ------------------------------------------------------------------ theme
const root = document.documentElement;
const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : { matches: false, addEventListener() {} };
const isDark = () => root.dataset.theme === 'dark' || (root.dataset.theme !== 'light' && mq.matches);
const palette = () => {
  const d = isDark();
  return {
    dark: d,
    bg: d ? '#121312' : '#e4e4e0',
    ink: d ? '#e8e8e4' : '#20201e',
    muted: d ? '#8d8d86' : '#77776f',
    s1: d ? '#338ced' : '#257de0',
    s2: d ? '#e76624' : '#f47230',
    s3: d ? '#00a888' : '#00b894',
    warn: d ? '#e0544f' : '#dc3c3d',
    sliceScale: d ? 'divergingDark' : 'diverging',
    streamScale: d ? 'streamDark' : 'streamLight',
  };
};
let TH = palette();

// ------------------------------------------------------------------ viewer
const vp = $('#vp');
const viewer = new Viewer(vp, { background: TH.bg });
const ac = buildAircraft(undefined, { res: 1 });
viewer.setAircraft(ac);
const comps = ac.components;
const byId = new Map(comps.map((c) => [c.id, c]));
const LAY = ac.layout;
const G = {};
for (const k of ['vort', 'shock', 'forces', 'bl', 'lattice', 'panels', 'ref', 'sym', 'dims', 'hinges', 'section', 'pick']) {
  G[k] = new THREE.Group();
  G[k].name = k;
  viewer.overlays.add(G[k]);
}
const streams = new Ly.StreamlineLayer(viewer.overlays);
const sliceLayer = new Ly.SliceLayer(viewer.overlays);

// ------------------------------------------------------------------ engine
let engineMode = 'worker';
const eng = createEngineClient(WORKER_SRC, (m) => (engineMode = m));
let info = null; // model description from the worker
let last = null; // latest evaluation
let deriv = null; // latest derivatives
let sweeps = { alpha: null, mach: null, keyA: '', keyM: '' };

// ------------------------------------------------------------------ state
const zeroDefl = () => Object.fromEntries(CONTROL_IDS.map((id) => [id, 0]));
const DEFAULT = {
  alpha: 12, beta: 0, mach: 0.6, altitude: 6000, dT: 0, rhoOn: false, rho: 0.66,
  pHat: 0, qHat: 0, rHat: 0, xrefX: null, mfr: 0.8, jet: true,
  defl: zeroDefl(), mix: { pitch: 0, roll: 0, yaw: 0, flap: 0, levcon: 0, leflap: 0 },
};
const LDEF = {
  surface: 'cp', auto: true, lo: -2, hi: 1,
  stream: { on: true, rake: 'lerx', n: 8, z: 0, y: 2, pulse: true },
  slice: { on: false, axis: 'x', pos: 13, q: 'vortx', vec: true },
  vort: true, shock: true, bl: false, blx: 60, forces: false, lattice: false, panels: false,
};
const VDEF = { proj: 'persp', mode: 'shaded', triad: true, sym: false, dims: false, hinges: false, section: { on: false, axis: 'x', pos: 10, keep: 'pos', outline: true }, tool: 'probe' };

function merge(base, over) {
  if (!over || typeof over !== 'object') return base;
  for (const k of Object.keys(base)) {
    const v = over[k];
    if (v === undefined) continue;
    if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) merge(base[k], v);
    else if (typeof v === typeof base[k] || (base[k] === null && typeof v === 'number')) base[k] = v;
  }
  return base;
}
const KEY = 'su57-aero-lab:v1';
let saved = null;
try {
  saved = JSON.parse(localStorage.getItem(KEY) || 'null');
} catch (e) {
  saved = null;
}
const st = merge(structuredClone(DEFAULT), saved && saved.st);
const L = merge(structuredClone(LDEF), saved && saved.L);
const V = merge(structuredClone(VDEF), saved && saved.V);
if (!Number.isFinite(st.xrefX)) st.xrefX = null;
st.alpha = clamp(+st.alpha || 0, -20, 80);
st.beta = clamp(+st.beta || 0, -20, 20);
st.mach = clamp(+st.mach || 0.6, 0.1, 2.2);
if (L.surface === 'import') L.surface = 'cp';
let currentTab = (saved && saved.tab) || 'flight';

const persist = debounce(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ st, L, V, tab: currentTab }));
  } catch (e) {
    /* storage unavailable */
  }
}, 400);

const snap = () => JSON.stringify({ alpha: st.alpha, beta: st.beta, mach: st.mach, altitude: st.altitude, dT: st.dT, rhoOn: st.rhoOn, rho: st.rho, pHat: st.pHat, qHat: st.qHat, rHat: st.rHat, xrefX: st.xrefX, mfr: st.mfr, jet: st.jet, defl: st.defl, mix: st.mix });
const hist = { past: [], future: [], cur: snap() };
function commit() {
  const s = snap();
  if (s === hist.cur) return;
  hist.past.push(hist.cur);
  if (hist.past.length > 80) hist.past.shift();
  hist.future.length = 0;
  hist.cur = s;
  updUndo();
  persist();
}
function restore(s) {
  const o = JSON.parse(s);
  Object.assign(st, o);
  st.defl = { ...zeroDefl(), ...o.defl };
  st.mix = { ...DEFAULT.mix, ...o.mix };
  hist.cur = s;
  syncInputs();
  stateChanged(true, false);
  updUndo();
}
const undo = () => hist.past.length && (hist.future.push(hist.cur), restore(hist.past.pop()));
const redo = () => hist.future.length && (hist.past.push(hist.cur), restore(hist.future.pop()));

const xref = () => (st.xrefX != null ? st.xrefX : info ? info.xref[0] : 10.18);
const atm = () => flightState({ altitude: st.altitude, dT: st.dT, rho: st.rhoOn ? st.rho : null, mach: st.mach });
function aeroState() {
  return { alpha: st.alpha, beta: st.beta, mach: st.mach, altitude: st.altitude, dT: st.dT, rho: st.rhoOn ? st.rho : null, pHat: st.pHat, qHat: st.qHat, rHat: st.rHat, xref: [xref(), 0, 0], mfr: st.mfr, jet: st.jet ? 1 : 0, defl: { ...st.defl } };
}

// ------------------------------------------------------------------ helpers
const cpStar = (M) => (M > 0.05 ? (2 / (1.4 * M * M)) * (((2 + 0.4 * M * M) / 2.4) ** 3.5 - 1) : -Infinity);
function localMach(cp, M) {
  const out = new Float32Array(cp.length);
  const k = 0.7 * M * M;
  const p0 = (1 + 0.2 * M * M) ** 3.5;
  for (let i = 0; i < cp.length; i++) {
    const pr = 1 + k * cp[i];
    out[i] = pr > 1e-4 ? Math.sqrt(Math.max(0, 5 * ((p0 / pr) ** (2 / 7) - 1))) : NaN;
  }
  return out;
}
function percentile(arrs, p) {
  const all = [];
  for (const a of arrs) for (let i = 0; i < a.length; i += 3) if (Number.isFinite(a[i])) all.push(a[i]);
  if (!all.length) return 0;
  all.sort((x, y) => x - y);
  return all[Math.min(all.length - 1, Math.max(0, Math.floor(p * (all.length - 1))))];
}
const busy = new Map();
function setBusy(k, text) {
  if (text) busy.set(k, text);
  else busy.delete(k);
  const el = $('#busy');
  const t = [...busy.values()].pop();
  el.hidden = !t;
  el.textContent = t || '';
}
function toast(text, bad = false) {
  const el = $('#hudNote');
  el.textContent = text;
  el.style.color = bad ? TH.warn : '';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => {
    el.textContent = 'Coefficients are model estimates; flow pictures are illustrative. Not validated CFD.';
    el.style.color = '';
  }, 5200);
}

// ------------------------------------------------------------------ tabs
const TABS = $$('#tabs button');
function setTab(id) {
  currentTab = id;
  for (const b of TABS) b.setAttribute('aria-selected', String(b.dataset.tab === id));
  for (const p of $$('section.pane')) p.classList.toggle('on', p.id === 'pane-' + id);
  persist();
  if (id === 'data') refreshData();
  if (id === 'inspect') refreshQuality();
}
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) setTab(b.dataset.tab);
});
$('#tabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const i = TABS.findIndex((b) => b.dataset.tab === currentTab);
  const n = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
  setTab(n.dataset.tab);
  n.focus();
});

// ------------------------------------------------------------------ inputs registry
const inputs = {};
function syncInputs() {
  const set = (k, v) => inputs[k] && inputs[k].set(v);
  set('alpha', st.alpha);
  set('beta', st.beta);
  set('mach', st.mach);
  set('altitude', st.altitude);
  set('dT', st.dT);
  set('rho', st.rho);
  if (inputs.rhoOn) inputs.rhoOn.set(st.rhoOn);
  if (inputs.rho) inputs.rho.disable(!st.rhoOn);
  set('pHat', st.pHat);
  set('qHat', st.qHat);
  set('rHat', st.rHat);
  set('xref', xref());
  set('mfr', st.mfr);
  if (inputs.jet) inputs.jet.set(st.jet);
  for (const k of Object.keys(st.mix)) set('mix_' + k, st.mix[k]);
  for (const id of CONTROL_IDS) set('d_' + id, st.defl[id]);
  syncTAS();
}
function syncTAS() {
  if (inputs.tas) inputs.tas.set(Math.round(st.mach * atm().a));
}

// ------------------------------------------------------------------ Flight pane
const PRESETS = [
  ['approach', 'Approach: α 14°, M 0.22, sea level', { alpha: 14, beta: 0, mach: 0.22, altitude: 0, mix: { flap: 15, leflap: 15, levcon: 0 } }],
  ['cruise', 'Subsonic cruise: α 3°, M 0.85, 10 km', { alpha: 3, beta: 0, mach: 0.85, altitude: 10000, mix: { flap: 0, leflap: 0, levcon: 0 } }],
  ['turn', 'Sustained turn: α 12°, M 0.6, 6 km', { alpha: 12, beta: 0, mach: 0.6, altitude: 6000, mix: { flap: 0, leflap: 8, levcon: 0 } }],
  ['transonic', 'Transonic: α 8°, M 0.95, 8 km', { alpha: 8, beta: 0, mach: 0.95, altitude: 8000, mix: { flap: 0, leflap: 0, levcon: 0 } }],
  ['highalpha', 'High α: α 30°, M 0.3, 3 km', { alpha: 30, beta: 0, mach: 0.3, altitude: 3000, mix: { flap: 0, leflap: 20, levcon: -10 } }],
  ['poststall', 'Post-stall: α 60°, M 0.2, 3 km', { alpha: 60, beta: 0, mach: 0.2, altitude: 3000, mix: { flap: 0, leflap: 25, levcon: -20 } }],
  ['supersonic', 'Supersonic: α 2°, M 1.6, 12 km', { alpha: 2, beta: 0, mach: 1.6, altitude: 12000, mix: { flap: 0, leflap: 0, levcon: 0 } }],
  ['dash', 'High Mach: α 1.5°, M 2.0, 15 km', { alpha: 1.5, beta: 0, mach: 2.0, altitude: 15000, mix: { flap: 0, leflap: 0, levcon: 0 } }],
];
let atmGrid;
let resGrid;
let resNotes;
let stabGrid;
let undoBtn;
let redoBtn;
function updUndo() {
  if (undoBtn) undoBtn.disabled = !hist.past.length;
  if (redoBtn) redoBtn.disabled = !hist.future.length;
}

function buildFlight(p) {
  heading(p, 'Flight condition');
  const pr = select(p, {
    id: 'preset', label: 'Preset', value: '', options: [['', 'Choose a condition…'], ...PRESETS.map(([k, t]) => [k, t])],
    onChange: (k) => {
      const ps = PRESETS.find((x) => x[0] === k);
      if (!ps) return;
      const o = ps[2];
      Object.assign(st, { alpha: o.alpha, beta: o.beta, mach: o.mach, altitude: o.altitude, pHat: 0, qHat: 0, rHat: 0 });
      Object.assign(st.mix, { pitch: 0, roll: 0, yaw: 0 }, o.mix);
      for (const m of Object.keys(st.mix)) applyMixer(m);
      syncInputs();
      stateChanged(true);
      pr.set('');
    },
  });
  const fin = (fn) => (v, f) => {
    fn(v);
    stateChanged(f);
  };
  inputs.alpha = slider(p, { id: 'alpha', label: 'Angle of attack α', sub: 'deg', min: -10, max: 70, step: 0.5, numMin: -20, numMax: 80, value: st.alpha, unit: 'deg', onInput: fin((v) => (st.alpha = v)) });
  inputs.beta = slider(p, { id: 'beta', label: 'Sideslip β', sub: 'deg', min: -20, max: 20, step: 0.5, value: st.beta, unit: 'deg', onInput: fin((v) => (st.beta = v)) });
  inputs.mach = slider(p, {
    id: 'mach', label: 'Mach number', sub: 'M∞', min: 0.1, max: 2.2, step: 0.01, value: st.mach, onInput: fin((v) => {
      st.mach = v;
      syncTAS();
    }),
  });
  inputs.tas = slider(p, {
    id: 'tas', label: 'True airspeed', sub: 'm/s', min: 30, max: 750, step: 1, value: 200, unit: 'm/s', onInput: fin((v) => {
      st.mach = clamp(v / atm().a, 0.1, 2.2);
      inputs.mach.set(st.mach);
    }),
  });
  inputs.altitude = slider(p, {
    id: 'alt', label: 'Altitude', sub: 'm, geometric', min: 0, max: 20000, step: 100, value: st.altitude, unit: 'm', onInput: fin((v) => {
      st.altitude = v;
      syncTAS();
    }),
  });
  inputs.dT = slider(p, {
    id: 'dT', label: 'Temperature', sub: 'K offset from ISA', min: -40, max: 40, step: 1, value: st.dT, unit: 'K', onInput: fin((v) => {
      st.dT = v;
      syncTAS();
    }),
  });
  inputs.rhoOn = check(p, {
    id: 'rhoOn', label: 'Set air density directly', value: st.rhoOn, onChange: (v) => {
      st.rhoOn = v;
      inputs.rho.disable(!v);
      syncTAS();
      stateChanged(true);
    },
  });
  inputs.rho = slider(p, {
    id: 'rho', label: 'Air density ρ', sub: 'kg/m³', min: 0.05, max: 1.4, step: 0.005, value: st.rho, unit: 'kg/m³', onInput: fin((v) => {
      st.rho = v;
      syncTAS();
    }),
  });
  inputs.rho.disable(!st.rhoOn);
  atmGrid = kvGrid(p);
  note(p, 'International Standard Atmosphere (US 1976 / ISO 2533) with the temperature offset. Setting the density keeps the temperature and takes the pressure from p = ρRT.');

  heading(p, 'Results', 'h2', ['Model estimate', 'model']);
  resGrid = kvGrid(p, 'big');
  resNotes = h('div');
  p.appendChild(resNotes);
  heading(p, 'Static stability about the reference point', 'h3');
  stabGrid = kvGrid(p);

  const adv = h('details');
  adv.innerHTML = '<summary>Rates, reference point and engine flow</summary>';
  p.appendChild(adv);
  inputs.pHat = slider(adv, { id: 'pHat', label: 'Roll rate', sub: 'p̂ = pb/2V', min: -0.2, max: 0.2, step: 0.005, value: st.pHat, onInput: fin((v) => (st.pHat = v)) });
  inputs.qHat = slider(adv, { id: 'qHat', label: 'Pitch rate', sub: 'q̂ = qc̄/2V', min: -0.05, max: 0.05, step: 0.001, value: st.qHat, onInput: fin((v) => (st.qHat = v)) });
  inputs.rHat = slider(adv, { id: 'rHat', label: 'Yaw rate', sub: 'r̂ = rb/2V', min: -0.2, max: 0.2, step: 0.005, value: st.rHat, onInput: fin((v) => (st.rHat = v)) });
  inputs.xref = slider(adv, { id: 'xref', label: 'Moment reference', sub: 'x from nose, m', min: 8, max: 12.5, step: 0.01, value: xref(), unit: 'm', onInput: fin((v) => (st.xrefX = v)) });
  note(adv, 'Mass and centre of gravity are not public. The default reference is the quarter-chord of the mean aerodynamic chord; move it to study static margin.');
  inputs.mfr = slider(adv, { id: 'mfr', label: 'Intake flow', sub: 'mass-flow ratio', min: 0, max: 1.2, step: 0.05, value: st.mfr, onInput: fin((v) => (st.mfr = v)) });
  inputs.jet = check(adv, {
    id: 'jet', label: 'Engine exhaust (jet) on', value: st.jet, onChange: (v) => {
      st.jet = v;
      stateChanged(true);
    },
  });
  const row = h('div', { class: 'row2' });
  p.appendChild(row);
  undoBtn = button(row, 'Undo', undo, 'ghost', { title: 'Undo (Ctrl+Z)' });
  redoBtn = button(row, 'Redo', redo, 'ghost', { title: 'Redo (Ctrl+Shift+Z)' });
  button(row, 'Reset all', () => {
    Object.assign(st, structuredClone(DEFAULT));
    st.xrefX = info ? info.xref[0] : null;
    syncInputs();
    stateChanged(true);
  });
  updUndo();
}

function renderAtmosphere() {
  if (!atmGrid) return;
  const a = atm();
  const c = info ? info.refs.c : 5.4;
  atmGrid.set([
    ['Temperature', `${num(a.T, 1)} K`],
    ['Pressure', `${num(a.p / 1000, 2)} kPa`],
    ['Density', `${num(a.rho, 3)} kg/m³`],
    ['Speed of sound', `${num(a.a, 1)} m/s`],
    ['Dynamic pressure', `${num(a.q / 1000, 1)} kPa`],
    ['True airspeed', `${num(a.V * 3.6, 0)} km/h`],
    ['Equivalent airspeed', `${num(a.eas, 0)} m/s`],
    ['Calibrated airspeed', `${num(a.cas, 0)} m/s`],
    ['Reynolds, MAC', `${num((a.rePerM * c) / 1e6, 1)} × 10⁶`],
  ]);
}

function regimeText(c, s) {
  let t = c.regime === 'subsonic' ? 'Subsonic' : c.regime === 'transonic' ? 'Transonic' : 'Supersonic';
  if (c.regime === 'supersonic' && c.leadingEdge) t += `, ${c.leadingEdge} wing leading edge`;
  return `${t} · M ${num(s.mach, 2)} · α ${num(s.alpha, 1)}° · β ${num(s.beta, 1)}°`;
}

function renderResults() {
  if (!last || !resGrid) return;
  const c = last.coef;
  const s = last.st;
  resGrid.set([
    ['Lift CL', num(c.CL, 3)], ['Drag CD', num(c.CD, 4)], ['Lift / drag', num(c.LD, 2)],
    ['Pitch Cm', num(c.Cm, 4)], ['Roll Cl', num(c.Cl, 4)], ['Yaw Cn', num(c.Cn, 4)],
    ['Side force CY', num(c.CY, 4)], ['Zero-lift CD0', num(c.CD0, 4)], ['Wave CDw', num(c.CDw, 4)],
  ]);
  const w = [];
  const lx = last.vort && last.vort.lerx && last.vort.lerx.find((v) => v.side === 'R');
  if (lx && lx.strength > 0.01) {
    const xte = LAY.xTE(LAY.p.wingKinkY);
    const bd = Number.isFinite(lx.xBreakdown) && lx.xBreakdown < xte + 1.9 ? `breakdown estimated at x ≈ ${num(lx.xBreakdown, 1)} m${lx.xBreakdown < xte ? ', over the wing' : ', behind the trailing edge'}` : 'no breakdown over the aircraft';
    w.push(['LERX vortex', `Γ/V∞ ≈ ${num(lx.strength, 2)} m, ${bd}. Vortex normal-force share CN ≈ ${num(c.CNvLerx, 3)}.`]);
  }
  if (Math.abs(s.alpha) > 30) w.push(['High α', 'Beyond about 30° the model blends empirical vortex-breakdown and flat-plate post-stall terms. Read the results as trends.']);
  if (c.postStall > 0.05) w.push(['Post-stall', `${Math.round(c.postStall * 100)}% blended toward the flat-plate normal-force model.`]);
  if (c.regime === 'transonic') w.push(['Transonic', 'Lift slope and aerodynamic centre are faired between subsonic and supersonic theory. Shock–boundary-layer interaction is not modelled.']);
  else if (s.mach > c.Mcrit && s.mach < 1) w.push(['Compressibility', `Above the estimated critical Mach number ${num(c.Mcrit, 2)}: local supersonic flow, drag rising (drag-divergence M ≈ ${num(c.Mdd, 2)}).`]);
  if (s.mach > 1) w.push(['Supersonic', 'Linear theory for lift and wave drag. Shock pictures are schematic.']);
  if (Math.abs(s.beta) > 10) w.push(['Sideslip', 'Large sideslip: lateral coefficients are linear extrapolations.']);
  resNotes.innerHTML = `<p class="note" style="color:var(--ink)"><b>${esc(regimeText(c, s))}</b></p>` + w.map(([k, t]) => `<p class="note"><b style="color:var(--ink)">${esc(k)}.</b> ${esc(t)}</p>`).join('');
  $('#hudRegime').textContent = regimeText(c, s);
  $('#hudCoef').innerHTML = `CL <b>${num(c.CL, 3)}</b> · CD <b>${num(c.CD, 4)}</b> · L/D <b>${num(c.LD, 1)}</b> · Cm <b>${num(c.Cm, 3)}</b>`;
}

function renderStability() {
  if (!stabGrid || !deriv) return;
  const d = deriv;
  const sm = d.staticMargin * 100;
  stabGrid.set([
    ['Static margin', `${num(sm, 1)}% MAC ${sm > 0 ? '(stable)' : '(unstable)'}`],
    ['Neutral point', `x ${num(d.xnp, 2)} m`],
    ['Lift slope CLα', `${num(d.CLa, 2)} /rad`],
    ['Cmα', `${num(d.Cma, 3)} /rad`],
    ['Cnβ', `${num(d.Cnb, 3)} /rad ${d.Cnb > 0 ? '(stable)' : '(unstable)'}`],
    ['Clβ', `${num(d.Clb, 3)} /rad ${d.Clb < 0 ? '(stable)' : '(unstable)'}`],
  ]);
}

// ------------------------------------------------------------------ Controls pane
const MIXERS = [
  ['pitch', 'Pitch', 'stabilators, + TE down', -25, 15],
  ['roll', 'Roll', 'ailerons, flaperons, stab; + right', -20, 20],
  ['yaw', 'Yaw', 'both fins, + TE left', -25, 25],
  ['flap', 'Flaperons', 'symmetric, + TE down', -20, 30],
  ['levcon', 'LEVCON', 'symmetric, + LE up', -30, 15],
  ['leflap', 'LE flaps', 'symmetric, + LE down', 0, 30],
];
const DRIVES = {
  pitch: ['stab_R', 'stab_L'],
  roll: ['aileron_R', 'aileron_L', 'flaperon_R', 'flaperon_L', 'stab_R', 'stab_L'],
  yaw: ['fin_R', 'fin_L'],
  flap: ['flaperon_R', 'flaperon_L'],
  levcon: ['levcon_R', 'levcon_L'],
  leflap: ['leflap_R', 'leflap_L'],
};
const MIXLAW = {
  stab_R: (m) => m.pitch - 0.3 * m.roll,
  stab_L: (m) => m.pitch + 0.3 * m.roll,
  aileron_R: (m) => -m.roll,
  aileron_L: (m) => m.roll,
  flaperon_R: (m) => m.flap - 0.5 * m.roll,
  flaperon_L: (m) => m.flap + 0.5 * m.roll,
  fin_R: (m) => m.yaw,
  fin_L: (m) => m.yaw,
  levcon_R: (m) => m.levcon,
  levcon_L: (m) => m.levcon,
  leflap_R: (m) => m.leflap,
  leflap_L: (m) => m.leflap,
};
function applyMixer(k) {
  for (const id of DRIVES[k]) {
    const hg = byId.get(id).hinge;
    st.defl[id] = Math.round(clamp(MIXLAW[id](st.mix), hg.min, hg.max) * 10) / 10;
    if (inputs['d_' + id]) inputs['d_' + id].set(st.defl[id]);
  }
}
let trimNote;
let ctlPowerHost;
function buildControls(p) {
  heading(p, 'Pilot controls');
  note(p, 'Each control moves the surfaces it drives through a simple mixer. Fine-tune single surfaces below. Positive pitch (trailing edge down) pitches the nose down; positive yaw (fin trailing edges left) yaws the nose left.');
  for (const [k, label, sub, min, max] of MIXERS) {
    inputs['mix_' + k] = slider(p, {
      id: 'mix-' + k, label, sub, min, max, step: 0.5, value: st.mix[k], unit: 'deg', onInput: (v, f) => {
        st.mix[k] = v;
        applyMixer(k);
        stateChanged(f);
      },
    });
  }
  const row = h('div', { class: 'row2' });
  p.appendChild(row);
  button(row, 'Trim in pitch', doTrim, 'btn', { title: 'Set the stabilators for Cm = 0 about the reference point' });
  button(row, 'All surfaces neutral', () => {
    for (const k of Object.keys(st.mix)) st.mix[k] = 0;
    st.defl = zeroDefl();
    syncInputs();
    stateChanged(true);
  });
  trimNote = note(p, '');
  heading(p, 'Individual surfaces', 'h2', ['Reconstruction', 'geo']);
  note(p, 'Hinge lines and travel limits are reconstructed from imagery. The real limits and control laws are not public.');
  const bases = [['levcon', 'LEVCON (movable LERX)'], ['leflap', 'Leading-edge flaps'], ['flaperon', 'Flaperons'], ['aileron', 'Ailerons'], ['stab', 'All-moving stabilators'], ['fin', 'All-moving fins']];
  for (const [b, name] of bases) {
    heading(p, name, 'h3');
    for (const side of ['R', 'L']) {
      const id = `${b}_${side}`;
      const hg = byId.get(id).hinge;
      inputs['d_' + id] = slider(p, {
        id: 'd-' + id, label: side === 'R' ? 'Right' : 'Left', sub: `+ ${hg.positive}`, min: hg.min, max: hg.max, step: 0.5, value: st.defl[id], unit: 'deg', onInput: (v, f) => {
          st.defl[id] = v;
          stateChanged(f);
        },
      });
    }
  }
  check(p, {
    id: 'hinges', label: 'Show hinge axes in the view', value: V.hinges, onChange: (v) => {
      V.hinges = v;
      rebuildHinges();
      persist();
    },
  });
  heading(p, 'Control power', 'h2', ['Model estimate', 'model']);
  ctlPowerHost = h('div');
  p.appendChild(ctlPowerHost);
  note(p, 'Increments per degree of deflection (× 10⁻³), linearised at the current condition. Differential entries are for positive roll (right roll) input.');
}

async function doTrim() {
  if (!info) return;
  try {
    const r = await eng.call('trim', { st: aeroState() });
    st.mix.pitch = Math.round(clamp(r.stab, -25, 15) * 10) / 10;
    applyMixer('pitch');
    inputs.mix_pitch.set(st.mix.pitch);
    const lim = r.stab <= -24.9 || r.stab >= 14.9;
    trimNote.textContent = lim
      ? `The stabilators reach their travel limit (${num(r.stab, 1)}°). Pitch trim is not possible at this condition with this reference point.`
      : `Trimmed with stabilators at ${num(r.stab, 2)}°: CL ${num(r.CL, 3)}, CD ${num(r.CD, 4)}, L/D ${num(r.LD, 2)}.`;
    stateChanged(true);
  } catch (e) {
    toast('Trim failed: ' + e.message, true);
  }
}

function renderControlPower() {
  if (!ctlPowerHost || !deriv) return;
  const GROUPS = [['stab', 'Stabilators, symmetric'], ['stabDiff', 'Stabilators, differential'], ['flaperon', 'Flaperons, symmetric'], ['aileron', 'Ailerons, differential'], ['levcon', 'LEVCON, symmetric'], ['leflap', 'LE flaps, symmetric'], ['rudder', 'Fins (rudder)']];
  const k = (Math.PI / 180) * 1000;
  table(ctlPowerHost, ['Surface', 'ΔCL', 'ΔCm', 'ΔCl', 'ΔCn'], GROUPS.map(([g, n]) => {
    const c = deriv.controls[g];
    return [n, num(c.CL * k, 2), num(c.Cm * k, 2), num(c.Cl * k, 2), num(c.Cn * k, 2)];
  }));
}

// ------------------------------------------------------------------ Layers pane
const SURF = {
  none: { t: 'Material (no field)' },
  cp: { t: 'Pressure coefficient Cp', scale: 'diverging', mid: 0, tag: 'Model estimate', tc: 'model' },
  speed: { t: 'Surface speed V/V∞', scale: 'diverging', mid: 1, tag: 'Model estimate', tc: 'model' },
  mach: { t: 'Local Mach number (isentropic)', scale: 'diverging', mid: 1, tag: 'Model estimate', tc: 'model' },
  bl: { t: 'Boundary-layer thickness δ (mm)', scale: 'sequential', mid: null, tag: 'Model estimate', tc: 'model' },
  risk: { t: 'Separation risk index', scale: 'risk', mid: null, tag: 'Illustrative', tc: 'ill' },
  quality: { t: 'Mesh quality: triangle distortion', scale: 'risk', mid: null, tag: 'Geometry', tc: 'geo' },
  import: { t: 'Imported CFD Cp (user data)', scale: 'diverging', mid: 0, tag: 'User data', tc: 'geo' },
};
const RAKES = [['lerx', 'LERX vortex (upper surface)'], ['span', 'Across the span, above the wing'], ['lower', 'Across the span, below the wing'], ['intake', 'Into the intakes'], ['fuselage', 'Ring around the forebody'], ['vertical', 'Vertical rake at a buttline'], ['fin', 'Along the fins'], ['grid', 'Upstream grid']];
let surfSel;
let loIn;
let hiIn;
let layerNotes = {};
function buildLayers(p) {
  heading(p, 'Surface field');
  surfSel = select(p, {
    id: 'surf', label: 'Colour by', value: L.surface, options: Object.entries(SURF).map(([k, o]) => [k, o.t]), onChange: (v) => {
      L.surface = v;
      L.auto = true;
      autoChk.set(true);
      loIn.disabled = hiIn.disabled = true;
      persist();
      applySurface();
    },
  });
  const rr = h('div', { class: 'row2' });
  p.appendChild(rr);
  const autoChk = check(rr, {
    id: 'auto', label: 'Auto range', value: L.auto, onChange: (v) => {
      L.auto = v;
      loIn.disabled = hiIn.disabled = v;
      persist();
      applySurface();
    },
  });
  const mk = (lab, key) => {
    const w = h('label', { class: 'check' });
    w.innerHTML = `<span>${lab}</span><input type="number" step="0.1" value="${L[key]}" style="width:4.8em;padding:5px 6px;border:1px solid var(--line);border-radius:6px;background:var(--bg);text-align:right" aria-label="${lab} of the colour range">`;
    rr.appendChild(w);
    const i = w.querySelector('input');
    i.disabled = L.auto;
    i.addEventListener('change', () => {
      L[key] = +i.value;
      persist();
      applySurface();
    });
    return i;
  };
  loIn = mk('min', 'lo');
  hiIn = mk('max', 'hi');
  layerNotes.surface = note(p, '');

  heading(p, 'Streamlines', 'h2', ['Illustrative', 'ill']);
  check(p, {
    id: 'st-on', label: 'Show streamlines', value: L.stream.on, onChange: (v) => {
      L.stream.on = v;
      persist();
      heavyNow();
    },
  });
  select(p, {
    id: 'st-rake', label: 'Seed rake', value: L.stream.rake, options: RAKES, onChange: (v) => {
      L.stream.rake = v;
      persist();
      heavyNow();
    },
  });
  inputs.stN = slider(p, { id: 'st-n', label: 'Seeds', sub: 'per side or row', min: 3, max: 24, step: 1, value: L.stream.n, onInput: (v, f) => f && ((L.stream.n = v), persist(), heavyNow()) });
  inputs.stZ = slider(p, { id: 'st-z', label: 'Rake height', sub: 'offset, m', min: -1, max: 1, step: 0.05, value: L.stream.z, onInput: (v, f) => f && ((L.stream.z = v), persist(), heavyNow()) });
  inputs.stY = slider(p, { id: 'st-y', label: 'Buttline', sub: 'vertical rake y, m', min: 0, max: 7, step: 0.1, value: L.stream.y, onInput: (v, f) => f && ((L.stream.y = v), persist(), heavyNow()) });
  check(p, {
    id: 'st-pulse', label: 'Animate travel time', value: L.stream.pulse, onChange: (v) => {
      L.stream.pulse = v;
      streams.material.uniforms.pulse.value = v ? 1 : 0;
      persist();
    },
  });
  note(p, 'Integrated through the model velocity field (source panels, vortex lattice, prescribed vortex filaments). Pulses travel at the local speed. Colour is speed relative to the freestream.');

  heading(p, 'Field slice', 'h2', ['Illustrative', 'ill']);
  check(p, {
    id: 'sl-on', label: 'Show a slice through the flow', value: L.slice.on, onChange: (v) => {
      L.slice.on = v;
      persist();
      heavyNow();
    },
  });
  const sg = h('div', { class: 'row2' });
  p.appendChild(sg);
  const sliceRange = () => (L.slice.axis === 'x' ? [-1, 24, 13] : L.slice.axis === 'y' ? [0, 7, 0] : [-2, 3, 0.2]);
  segmented(sg, {
    label: 'Slice orientation', value: L.slice.axis, items: [['x', 'Cross-flow x', 'Plane normal to the fuselage axis'], ['y', 'Buttline y', 'Vertical plane parallel to the symmetry plane'], ['z', 'Waterline z', 'Horizontal plane']], onChange: (v) => {
      L.slice.axis = v;
      const [a, b, d] = sliceRange();
      inputs.slPos.setRange(a, b);
      L.slice.pos = d;
      inputs.slPos.set(d);
      persist();
      heavyNow();
    },
  });
  const [ra, rb] = sliceRange();
  inputs.slPos = slider(p, { id: 'sl-pos', label: 'Position', sub: 'm', min: ra, max: rb, step: 0.1, numMin: -5, numMax: 30, value: L.slice.pos, unit: 'm', onInput: (v, f) => f && ((L.slice.pos = v), persist(), heavyNow()) });
  select(p, {
    id: 'sl-q', label: 'Quantity', value: L.slice.q, options: [['cp', 'Pressure coefficient Cp'], ['speed', 'Speed V/V∞'], ['vortx', 'Axial vorticity ωx']], onChange: (v) => {
      L.slice.q = v;
      persist();
      heavyNow();
    },
  });
  check(p, {
    id: 'sl-vec', label: 'In-plane velocity vectors', value: L.slice.vec, onChange: (v) => {
      L.slice.vec = v;
      persist();
      heavyNow();
    },
  });
  layerNotes.slice = note(p, 'On cross-flow planes the vectors show the velocity minus the freestream, so vortices appear as swirls. Above Mach 1 the slice shows the equivalent-body linear-theory pressure field.');

  heading(p, 'Vortices and shocks', 'h2', ['Illustrative', 'ill']);
  check(p, {
    id: 'vort', label: 'LERX, wing and tip vortex cores', value: L.vort, onChange: (v) => {
      L.vort = v;
      persist();
      rebuildVort();
    },
  });
  check(p, {
    id: 'shock', label: 'Shock and Mach-wave system (M∞ > 1)', value: L.shock, onChange: (v) => {
      L.shock = v;
      persist();
      rebuildShock();
    },
  });
  layerNotes.shock = note(p, '');
  note(p, 'Vortex paths and breakdown use the suction-analogy strength with an empirical breakdown position. The dashed red spiral marks burst flow. Shock angles come from conical-flow theory on the equivalent body and are drawn as cones.');

  heading(p, 'Boundary layer and forces');
  check(p, {
    id: 'bl', label: 'Boundary-layer thickness shell', value: L.bl, badge: 'Illustrative', badgeClass: 'ill', onChange: (v) => {
      L.bl = v;
      persist();
      rebuildBL();
    },
  });
  inputs.blx = slider(p, { id: 'blx', label: 'Exaggeration', sub: 'thickness × factor', min: 5, max: 200, step: 5, value: L.blx, onInput: (v, f) => f && ((L.blx = v), persist(), rebuildBL()) });
  check(p, {
    id: 'forces', label: 'Lift, drag and side-force vectors', value: L.forces, badge: 'Model estimate', badgeClass: 'model', onChange: (v) => {
      L.forces = v;
      persist();
      rebuildForces();
    },
  });
  note(p, 'Arrows act at the centre of pressure. Drag is drawn five times longer than lift so it stays visible. Markers show the reference point, the neutral point (NP) and the centre of pressure (CP).');

  heading(p, 'Analysis model');
  check(p, {
    id: 'lat', label: 'Vortex lattice with loading ΔCp', value: L.lattice, onChange: (v) => {
      L.lattice = v;
      if (v && V.mode === 'shaded') setRenderMode('xray');
      persist();
      rebuildLattice();
    },
  });
  check(p, {
    id: 'pan', label: 'Body source panels with Cp', value: L.panels, onChange: (v) => {
      L.panels = v;
      persist();
      rebuildPanels();
    },
  });
  note(p, 'The lattice lies on the mean surfaces inside the wing and tail, so it shows best in X-ray. The body panels cover the fuselage, canopy, nacelles, nozzles and booms.');
}

// ------------------------------------------------------------------ Inspect pane
let projSeg;
let projSeg2;
let modeSeg;
let viewSeg;
let measureOut;
let sectionOut;
let compInfo;
let qualityHost;
const compChecks = new Map();
function setRenderMode(m) {
  V.mode = m;
  viewer.setRenderMode(m);
  if (modeSeg) modeSeg.set(m);
  persist();
}
function setProj(pj) {
  V.proj = pj;
  viewer.setProjection(pj);
  if (projSeg) projSeg.set(pj);
  if (projSeg2) projSeg2.set(pj);
  persist();
}
function buildInspect(p) {
  heading(p, 'View');
  const r1 = h('div', { class: 'row2' });
  p.appendChild(r1);
  modeSeg = segmented(r1, { label: 'Render mode', value: V.mode, items: [['shaded', 'Solid'], ['hidden', 'Hidden line'], ['wireframe', 'Wireframe'], ['mesh', 'Mesh'], ['xray', 'X-ray']], onChange: setRenderMode });
  const r1b = h('div', { class: 'row2' });
  p.appendChild(r1b);
  projSeg2 = segmented(r1b, { label: 'Projection', value: V.proj, items: [['persp', 'Perspective'], ['ortho', 'Orthographic']], onChange: setProj });
  note(p, 'View buttons sit in the corner of the viewport. Principal views switch to orthographic projection. Drag to rotate, scroll or pinch to zoom, right-drag or two-finger drag to pan.');

  heading(p, 'Reference geometry');
  check(p, {
    id: 'triad', label: 'Axes and fuselage stations', value: V.triad, onChange: (v) => {
      V.triad = v;
      rebuildStatic();
      persist();
    },
  });
  check(p, {
    id: 'sym', label: 'Symmetry plane y = 0', value: V.sym, onChange: (v) => {
      V.sym = v;
      rebuildStatic();
      persist();
    },
  });
  check(p, {
    id: 'dims', label: 'Overall dimensions', value: V.dims, onChange: (v) => {
      V.dims = v;
      rebuildStatic();
      persist();
    },
  });
  note(p, 'Geometry axes: origin at the nose tip, x aft, y to starboard (right), z up, in metres. Aerodynamic moments are reported in the usual body sense: positive roll right wing down, positive pitch nose up, positive yaw nose right.');

  heading(p, 'Section cut');
  check(p, {
    id: 'sec-on', label: 'Cut the model with a plane', value: V.section.on, onChange: (v) => {
      V.section.on = v;
      applySection();
      persist();
    },
  });
  const r2 = h('div', { class: 'row2' });
  p.appendChild(r2);
  const secRange = (a) => (a === 'x' ? [0, 20.1] : a === 'y' ? [-7.1, 7.1] : [-1.5, 2.6]);
  segmented(r2, {
    label: 'Cut plane', value: V.section.axis, items: [['x', 'Station x'], ['y', 'Buttline y'], ['z', 'Waterline z']], onChange: (v) => {
      V.section.axis = v;
      const [a, b] = secRange(v);
      inputs.secPos.setRange(a, b);
      V.section.pos = clamp(V.section.pos, a, b);
      if (v === 'y') V.section.pos = 2.5;
      if (v === 'z') V.section.pos = 0;
      inputs.secPos.set(V.section.pos);
      applySection();
      persist();
    },
  });
  segmented(r2, {
    label: 'Side kept', value: V.section.keep, items: [['pos', 'Keep +'], ['neg', 'Keep −']], onChange: (v) => {
      V.section.keep = v;
      applySection();
      persist();
    },
  });
  const [sa, sb] = secRange(V.section.axis);
  inputs.secPos = slider(p, {
    id: 'sec-pos', label: 'Position', sub: 'm', min: sa, max: sb, step: 0.05, value: V.section.pos, unit: 'm', onInput: (v) => {
      V.section.pos = v;
      applySection();
      persist();
    },
  });
  sectionOut = note(p, '');

  heading(p, 'Measure and probe');
  const r3 = h('div', { class: 'row2' });
  p.appendChild(r3);
  segmented(r3, {
    label: 'Click action', value: V.tool, items: [['probe', 'Probe values'], ['measure', 'Measure distance'], ['off', 'Off']], onChange: (v) => {
      V.tool = v;
      clearPick();
      persist();
    },
  });
  measureOut = note(p, 'Probe: click the surface to read its coordinates and the local estimates. Measure: click two points.');
  button(p, 'Clear markers', clearPick, 'ghost small');

  heading(p, 'Components');
  const groups = [['fuselage', 'Fuselage, canopy and booms'], ['wing', 'Wing and LERX'], ['control', 'Wing control surfaces'], ['tail', 'Tail surfaces'], ['propulsion', 'Intakes, nacelles and nozzles']];
  const list = h('div', { class: 'complist' });
  p.appendChild(list);
  for (const [g, gname] of groups) {
    const hh = h('h3');
    hh.textContent = gname;
    list.appendChild(hh);
    for (const c of comps.filter((x) => x.group === g)) {
      const row = h('div', { class: 'check' });
      row.innerHTML = `<input type="checkbox" id="vis-${c.id}" checked aria-label="Show ${esc(c.label)}"><button type="button" class="ghost small" style="border:0;padding-left:2px;text-align:left;flex:1" data-sel="${c.id}">${esc(c.label)}</button><button type="button" class="ghost small" data-iso="${c.id}">Isolate</button>`;
      list.appendChild(row);
      const cb = row.querySelector('input');
      compChecks.set(c.id, cb);
      cb.addEventListener('change', () => setVisible(c.id, cb.checked));
    }
  }
  list.addEventListener('click', (e) => {
    const s = e.target.closest('[data-sel]');
    if (s) selectComp(s.dataset.sel);
    const iso = e.target.closest('[data-iso]');
    if (iso) {
      for (const c of comps) setVisible(c.id, c.id === iso.dataset.iso, true);
      selectComp(iso.dataset.iso);
      afterVisibility();
    }
  });
  const r4 = h('div', { class: 'row2' });
  p.appendChild(r4);
  button(r4, 'Show all', () => {
    for (const c of comps) setVisible(c.id, true, true);
    afterVisibility();
  });
  button(r4, 'Clear selection', () => selectComp(null));
  compInfo = h('div');
  p.appendChild(compInfo);

  heading(p, 'Mesh quality', 'h2', ['Geometry', 'geo']);
  qualityHost = h('div');
  p.appendChild(qualityHost);
  note(p, 'Each component is a closed, consistently oriented triangle shell. Colour the surface by mesh quality in Flow layers to see where triangles are stretched. The exported CFD shell is checked again when you export.');
}

function setVisible(id, v, quiet = false) {
  viewer.setVisible(id, v);
  const cb = compChecks.get(id);
  if (cb) cb.checked = v;
  if (!quiet) afterVisibility();
}
function afterVisibility() {
  rebuildBL();
  applySection();
}
let selected = null;
function selectComp(id) {
  selected = id;
  viewer.highlight(id);
  if (!compInfo) return;
  if (!id) {
    compInfo.innerHTML = '';
    return;
  }
  const c = byId.get(id);
  const r = reportOf(id);
  const hg = c.hinge;
  compInfo.innerHTML = `<div class="kv">${[
    ['Component', c.label],
    ['Triangles', r.triangles.toLocaleString('en-US')],
    ['Closed shell', r.watertight ? 'yes, watertight' : `no (${r.boundaryEdges} open edges)`],
    ['Wetted area', `${num(r.area, 2)} m²`],
    ['Volume', `${num(r.volume, 3)} m³`],
    ['Min angle', `${num(r.minAngle.min, 1)}° (median ${num(r.minAngle.p50, 0)}°)`],
  ].map(([k, v]) => `<div><span>${esc(k)}</span><b style="font-size:14px">${esc(v)}</b></div>`).join('')}</div>${hg ? `<p class="note">Hinge from (${hg.origin.map((v) => num(v, 2)).join(', ')}) to (${hg.end.map((v) => num(v, 2)).join(', ')}) m; travel ${hg.min}° to ${hg.max}°, positive ${esc(hg.positive)}; role: ${esc(hg.role)}.</p>` : ''}`;
}
const reports = new Map();
function reportOf(id) {
  if (!reports.has(id)) reports.set(id, meshReport(byId.get(id).mesh));
  return reports.get(id);
}
let qualityDone = false;
function refreshQuality() {
  if (qualityDone || !qualityHost) return;
  qualityDone = true;
  const rows = [];
  let tri = 0;
  for (const c of comps) {
    if (c.side === 'L') continue;
    const r = reportOf(c.id);
    tri += r.triangles * (c.side === 'R' ? 2 : 1);
    rows.push([c.label.replace(' — right', ' (each side)'), r.triangles.toLocaleString('en-US'), r.watertight ? 'yes' : 'no', num(r.minAngle.min, 1), num(r.minAngle.p50, 0), num(r.aspect.p95, 2)]);
  }
  table(qualityHost, ['Component', 'Triangles', 'Watertight', 'Min angle °', 'Median min angle °', 'Aspect p95'], rows);
  const n = h('p', { class: 'note' });
  n.textContent = `${tri.toLocaleString('en-US')} triangles in ${comps.length} components at the display resolution.`;
  qualityHost.appendChild(n);
}

// ------------------------------------------------------------------ Data pane
const charts = {};
let chordStation = 3.0;
let derivHost;
let dragHost;
function buildData(p) {
  heading(p, 'Aerodynamic characteristics', 'h2', ['Model estimate', 'model']);
  note(p, 'Sweeps at the current Mach number, altitude and control settings. The dot marks the current state. Each chart has a table view.');
  const mk = (k) => {
    const d = h('div');
    p.appendChild(d);
    return d;
  };
  charts.cl = new LineChart(mk(), { title: 'Lift and vortex normal force against α', xLabel: 'α (deg)', yLabel: 'coefficient', fmtX: (v) => num(v, 1), fmtY: (v) => num(v, 3), height: 220 });
  charts.polar = new LineChart(mk(), { title: 'Drag polar', xLabel: 'CD', yLabel: 'CL', fmtX: (v) => num(v, 4), fmtY: (v) => num(v, 3), rightPad: 20 });
  charts.cm = new LineChart(mk(), { title: 'Pitching moment against α', xLabel: 'α (deg)', yLabel: 'Cm', fmtX: (v) => num(v, 1), fmtY: (v) => num(v, 4), rightPad: 30 });
  charts.ld = new LineChart(mk(), { title: 'Lift-to-drag ratio against α', xLabel: 'α (deg)', yLabel: 'L/D', fmtX: (v) => num(v, 1), fmtY: (v) => num(v, 2), rightPad: 20 });
  heading(p, 'Mach number effects', 'h2', ['Model estimate', 'model']);
  charts.cdm = new LineChart(mk(), { title: 'Drag against Mach number', xLabel: 'M∞', yLabel: 'CD', fmtX: (v) => num(v, 2), fmtY: (v) => num(v, 4) });
  charts.cla = new LineChart(mk(), { title: 'Lift-curve slope against Mach number', xLabel: 'M∞', yLabel: 'CLα (/rad)', fmtX: (v) => num(v, 2), fmtY: (v) => num(v, 3), rightPad: 20 });
  charts.xac = new LineChart(mk(), { title: 'Aerodynamic centre against Mach number', xLabel: 'M∞', yLabel: 'x_ac (% MAC)', fmtX: (v) => num(v, 2), fmtY: (v) => num(v, 1), rightPad: 20 });
  heading(p, 'Load distributions', 'h2', ['Model estimate', 'model']);
  charts.span = new LineChart(mk(), { title: 'Spanwise load', xLabel: 'y (m)', yLabel: 'c·cl / c̄', fmtX: (v) => num(v, 2), fmtY: (v) => num(v, 3) });
  inputs.chordY = slider(p, {
    id: 'chord-y', label: 'Wing station', sub: 'y, m', min: 0.4, max: 6.8, step: 0.05, value: chordStation, unit: 'm', onInput: (v, f) => {
      chordStation = v;
      if (f) requestEval();
    },
  });
  charts.chord = new LineChart(mk(), { title: 'Chordwise pressure at the station', xLabel: 'x/c', yLabel: 'Cp (negative up)', invertY: true, fmtX: (v) => num(v, 3), fmtY: (v) => num(v, 3) });
  heading(p, 'Area ruling', 'h2', ['Reconstruction', 'geo']);
  charts.area = new LineChart(mk(), { title: 'Cross-sectional area against fuselage station', xLabel: 'x (m)', yLabel: 'S (m²)', fmtX: (v) => num(v, 2), fmtY: (v) => num(v, 3), rightPad: 96 });
  heading(p, 'Stability derivatives', 'h2', ['Model estimate', 'model']);
  derivHost = h('div');
  p.appendChild(derivHost);
  note(p, 'Central differences of the full model. Rates are non-dimensional: p̂ = pb/2V, q̂ = qc̄/2V, r̂ = rb/2V. Per radian.');
  heading(p, 'Drag build-up', 'h2', ['Model estimate', 'model']);
  dragHost = h('div');
  p.appendChild(dragHost);
  note(p, 'Skin friction from flat-plate correlations at the flight Reynolds number with a roughness cut-off, form factors and interference factors (Raymer), 15% for leakage and protuberances, nozzle base drag, wave drag from the area-ruling analysis, and lift-dependent drag from the lattice with partial leading-edge suction. One drag count is 0.0001.');
}

function renderDerivTable() {
  if (!derivHost || !deriv) return;
  const d = deriv;
  const rows = [
    ['CLα', d.CLa, 'lift slope', null],
    ['Cmα', d.Cma, 'pitch stiffness', d.Cma < 0],
    ['CYβ', d.CYb, 'side force', null],
    ['Clβ', d.Clb, 'dihedral effect', d.Clb < 0],
    ['Cnβ', d.Cnb, 'weathercock', d.Cnb > 0],
    ['CLq', d.CLq, 'pitch rate', null],
    ['Cmq', d.Cmq, 'pitch damping', d.Cmq < 0],
    ['Clp', d.Clp, 'roll damping', d.Clp < 0],
    ['Cnp', d.Cnp, 'yaw due to roll', null],
    ['CYr', d.CYr, 'side force due to yaw', null],
    ['Clr', d.Clr, 'roll due to yaw', null],
    ['Cnr', d.Cnr, 'yaw damping', d.Cnr < 0],
  ];
  table(derivHost, ['Derivative', 'Value', 'Meaning', 'Stable sense'], rows.map(([n, v, m, s]) => [n, num(v, 4), m, s === null ? '–' : s ? 'yes' : 'no']));
}

function renderDragTable() {
  if (!dragHost || !last || !last.coef.parasite) return;
  const c = last.coef;
  const P = c.parasite;
  const cnt = (v) => num(v * 1e4, 1);
  const rows = P.rows.map((r) => [r.name, num(r.Swet, 1), num(r.Re / 1e6, 1) + (r.roughLimited ? ' *' : ''), num(r.Cf * 1e3, 3), num(r.FF, 3), num(r.Q, 2), cnt(r.CD)]);
  rows.push(['Leakage and protuberances', '', '', '', '', '', cnt(P.leak)]);
  rows.push(['Nozzle base', '', '', '', '', '', cnt(P.CDbase)]);
  rows.push(['Zero-lift total CD0', '', '', '', '', '', cnt(c.CD0)]);
  rows.push(['Wave drag', '', '', '', '', '', cnt(c.CDw)]);
  rows.push(['Lift-dependent', '', '', '', '', '', cnt(c.CDp)]);
  rows.push(['Total CD', '', '', '', '', '', cnt(c.CD)]);
  table(dragHost, ['Item', 'S_wet m²', 'Re × 10⁶', 'Cf × 10³', 'FF', 'Q', 'Counts'], rows);
  if (P.rows.some((r) => r.roughLimited)) {
    const n = h('p', { class: 'note' });
    n.textContent = '* Reynolds number limited by the surface-roughness cut-off (smooth paint, k ≈ 6 µm).';
    dragHost.appendChild(n);
  }
}

function renderCharts() {
  if (currentTab !== 'data' || !last) return;
  const s = last.st;
  const c = last.coef;
  const A = sweeps.alpha;
  if (A) {
    const pts = (k) => A.rows.map((r) => [r.x, r[k]]);
    charts.cl.update({ series: [{ name: 'CL', color: 'var(--s1)', points: pts('CL') }, { name: 'CN, LERX vortex', color: 'var(--s2)', points: pts('CNvLerx') }, { name: 'CN, wing vortex', color: 'var(--s3)', points: pts('CNvOuter') }], marker: { x: s.alpha, y: c.CL, label: 'now' } });
    charts.polar.update({ series: [{ name: 'Polar', color: 'var(--s1)', points: A.rows.map((r) => [r.CD, r.CL]) }], marker: { x: c.CD, y: c.CL, label: 'now' } });
    charts.cm.update({ series: [{ name: 'Cm', color: 'var(--s1)', points: pts('Cm') }], marker: { x: s.alpha, y: c.Cm, label: 'now' }, refY: [{ y: 0, label: 'trim' }] });
    charts.ld.update({ series: [{ name: 'L/D', color: 'var(--s1)', points: pts('LD') }], marker: { x: s.alpha, y: c.LD, label: 'now' } });
  }
  const M = sweeps.mach;
  if (M) {
    const pts = (k) => M.rows.map((r) => [r.x, r[k]]);
    charts.cdm.update({ series: [{ name: 'CD', color: 'var(--s1)', points: pts('CD') }, { name: 'CD0', color: 'var(--s2)', points: pts('CD0') }, { name: 'CDw wave', color: 'var(--s3)', points: pts('CDw') }], marker: { x: s.mach, y: c.CD, label: 'now' }, refX: [{ x: c.Mdd, label: 'M_DD' }] });
    charts.cla.update({ series: [{ name: 'CLα', color: 'var(--s1)', points: pts('CLa') }], marker: { x: s.mach, y: c.CLa, label: 'now' } });
    const cbar = info.refs.c;
    const xm = info.layout.xMacLE;
    charts.xac.update({ series: [{ name: 'x_ac', color: 'var(--s1)', points: M.rows.map((r) => [r.x, ((r.xac - xm) / cbar) * 100]) }], marker: { x: s.mach, y: ((c.xac - xm) / cbar) * 100, label: 'now' } });
  }
  if (last.span) {
    const cbar = info.refs.c;
    const wing = last.span.filter((r) => r.surf === 'wing').map((r) => [(r.y0 + r.y1) / 2, r.ccl / cbar]).sort((a, b) => a[0] - b[0]);
    const tail = last.span.filter((r) => r.surf === 'stab').map((r) => [(r.y0 + r.y1) / 2, r.ccl / cbar]).sort((a, b) => a[0] - b[0]);
    // elliptic load with the same total lift (wing + LERX lattice)
    const semi = info.layout.semi;
    let tot = 0;
    for (const r of last.span) if (r.surf === 'wing') tot += r.ccl * Math.abs(r.y1 - r.y0);
    const g0 = (2 * tot) / (Math.PI * semi);
    const ell = [];
    for (let i = 0; i <= 60; i++) {
      const y = -semi + (2 * semi * i) / 60;
      ell.push([y, (g0 * Math.sqrt(Math.max(0, 1 - (y / semi) ** 2))) / (2 * cbar)]);
    }
    charts.span.update({ series: [{ name: 'Wing and LERX', color: 'var(--s1)', points: wing }, { name: 'Stabilators', color: 'var(--s2)', points: tail }, { name: 'Elliptic, same lift', color: 'var(--muted)', points: ell, dash: true }], note: 'Vortex-lattice strip loads, including the carry-through strips inside the fuselage.' });
  }
  if (last.chord) {
    const ch = last.chord;
    charts.chord.update({ series: [{ name: 'Upper', color: 'var(--s1)', points: ch.xi.map((x, i) => [x, ch.upper[i]]) }, { name: 'Lower', color: 'var(--s2)', points: ch.xi.map((x, i) => [x, ch.lower[i]]) }], refY: [{ y: cpStar(s.mach), label: 'Cp*' }].filter((r) => Number.isFinite(r.y) && r.y > -4), note: `Lattice strip at y ${num(ch.y0, 2)} to ${num(ch.y1, 2)} m, local chord ${num(ch.chord, 2)} m. ${ch.subsonicOnly ? 'Above M 0.95 these lattice values are subsonic-theory loadings; the surface colours use local-inclination theory instead.' : 'Upper-surface values include the LERX vortex suction band and the separation blend.'}` });
  }
  if (info && !charts.area.done) {
    const a = info.aero.areaNormal;
    const x0 = a.x.find((x, i) => a.raw[i] > 1e-4) ?? 0;
    const Lb = a.length;
    const Smax = (16 * a.volume) / (3 * Math.PI * Lb);
    const sh = a.x.map((x) => {
      const t = (x - x0) / Lb;
      return [x, t > 0 && t < 1 ? Smax * (4 * t * (1 - t)) ** 1.5 : 0];
    });
    charts.area.update({ series: [{ name: 'Normal-plane area', color: 'var(--s1)', points: a.x.map((x, i) => [x, a.raw[i]]) }, { name: 'Less intake capture', color: 'var(--s2)', points: a.x.map((x, i) => [x, a.S[i]]) }, { name: 'Sears–Haack, same volume', color: 'var(--muted)', points: sh, dash: true }], note: `Maximum ${num(a.Smax, 2)} m² at x ${num(a.xmax, 1)} m. Wave drag at M 1: D/q ≈ ${num(a.DqM1, 2)} m² against ${num(a.searsHaackDq, 2)} m² for the Sears–Haack body.` });
    charts.area.done = true;
  }
  renderDerivTable();
  renderDragTable();
}

async function refreshData() {
  if (currentTab !== 'data' || !info) return;
  if (!last || last.chord === undefined) requestEval();
  const base = aeroState();
  const keyA = JSON.stringify({ ...base, alpha: 0 });
  const keyM = JSON.stringify({ ...base, mach: 0 });
  try {
    if (keyA !== sweeps.keyA) {
      const vals = [];
      for (let a = -6; a <= 60.001; a += 2) vals.push(a);
      const r = await eng.channel('sweepA', 'sweep', { st: base, variable: 'alpha', values: vals });
      if (!r.superseded) {
        sweeps.alpha = r;
        sweeps.keyA = keyA;
      }
    }
    if (keyM !== sweeps.keyM) {
      setBusy('sweepM', 'Mach sweep…');
      const vals = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.88, 0.91, 0.94, 0.97, 1.0, 1.03, 1.06, 1.1, 1.15, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.0, 2.1, 2.2];
      const r = await eng.channel('sweepM', 'sweep', { st: base, variable: 'mach', values: vals });
      setBusy('sweepM', null);
      if (!r.superseded) {
        sweeps.mach = r;
        sweeps.keyM = keyM;
      }
    }
  } catch (e) {
    setBusy('sweepM', null);
    toast('Sweep failed: ' + e.message, true);
  }
  renderCharts();
}
const refreshDataSoon = debounce(refreshData, 250);

// ------------------------------------------------------------------ Export pane
let exportStatus;
let exportReport;
let importStatus;
let dlMode = null;
const EXP = { source: 'clean', res: '1', inlets: 'closed' };
let wasmSent = false;
function buildExport(p) {
  heading(p, 'Geometry for CFD and CAD', 'h2', ['Reconstruction', 'geo']);
  select(p, { id: 'ex-src', label: 'Surface', value: EXP.source, options: [['clean', 'Clean watertight shell'], ['union', 'Union with deflections'], ['components', 'Separate components (CAD)']], onChange: (v) => (EXP.source = v) });
  select(p, { id: 'ex-res', label: 'Resolution', value: EXP.res, options: [['0.6', 'Coarse'], ['1', 'Standard'], ['1.6', 'Fine']], onChange: (v) => (EXP.res = v) });
  select(p, { id: 'ex-in', label: 'Intakes', value: EXP.inlets, options: [['closed', 'Faired at the lip, nozzles closed'], ['open', 'Open ducts to the engine face']], onChange: (v) => (EXP.inlets = v) });
  const r = h('div', { class: 'row2 dl' });
  p.appendChild(r);
  button(r, 'STL', () => doExport('stl'), 'btn', { title: 'Binary STL, metres' });
  button(r, 'STEP', () => doExport('step'), 'btn', { title: 'ISO 10303 AP214 faceted B-rep' });
  button(r, 'CFD package (.zip)', () => doExport('package'), 'btn', { title: 'STL, patch STL, OBJ, PLY, VTK, Gmsh .geo and an OpenFOAM snappyHexMesh case' });
  exportStatus = note(p, '');
  exportReport = h('div');
  p.appendChild(exportReport);
  note(p, 'The CFD package holds a binary STL, an ASCII STL with one solid per boundary patch, OBJ with patch groups, PLY and VTK with the current surface estimates as point data (component surface only), a Gmsh far-field template and an OpenFOAM snappyHexMesh case at the current flight condition. STEP is a faceted B-rep (each triangle a planar face), readable by CAD systems; it is not a NURBS surface model. STEP files are large: about 9 MB at Coarse, 24 MB at Standard and 58 MB at Fine resolution, so use Coarse for CAD import. Units are metres, axes x aft, y right, z up.');
  note(p, 'The union and the clean shell are made with the Manifold boolean kernel (WebAssembly). A clean-up pass then collapses edges shorter than 3 mm and flips needle triangles on flat pairs. Re-mesh the triangulation in your CFD pre-processor; a few slivers remain along intersection curves.');

  heading(p, 'Data');
  const items = [
    ['results', 'Current results (JSON)', 'Coefficients, derivatives, flight state and atmosphere'],
    ['polar', 'α sweep (CSV)', 'CL, CD, Cm, L/D and vortex normal force at the current Mach number'],
    ['machsweep', 'Mach sweep (CSV)', 'CD, CD0, wave drag, CLα, aerodynamic centre'],
    ['surface', 'Surface estimates (CSV)', 'x, y, z, component, Cp, V/V∞, δ (mm), risk at every vertex'],
    ['area', 'Area distribution (CSV)', 'Normal-plane cross-sectional area S(x)'],
    ['lattice', 'Vortex lattice (CSV)', 'Panel corners, circulation and ΔCp'],
    ['params', 'Geometry parameters (JSON)', 'Every parameter of the parametric model'],
  ];
  const lst = h('div');
  p.appendChild(lst);
  for (const [k, t, d] of items) {
    const row = h('div', { class: 'datarow' });
    row.innerHTML = `<div><b>${esc(t)}</b><span class="note" style="display:block;margin:0">${esc(d)}</span></div>`;
    const bx = h('div', { class: 'row2', style: 'margin:0;flex:none' });
    button(bx, 'Save', () => exportData(k, 'save'), 'ghost small dlbtn');
    button(bx, 'Copy', () => exportData(k, 'copy'), 'ghost small');
    row.appendChild(bx);
    lst.appendChild(row);
  }
  const dn = note(p, '');
  dn.id = 'dlNote';

  heading(p, 'Compare with your own CFD', 'h2', ['User data', 'geo']);
  note(p, 'Load surface pressure from your own solver as text with columns x, y, z, Cp (comma or space separated, metres, this page’s axes; a header row is optional). Each model vertex takes the nearest point. The page does not check your data.');
  const fi = h('input', { type: 'file', id: 'cfd-file', accept: '.csv,.txt,.dat,.xyz', 'aria-label': 'CFD surface data file' });
  fi.style.fontSize = '14px';
  p.appendChild(fi);
  fi.addEventListener('change', async () => {
    const f = fi.files && fi.files[0];
    if (f) importCFD(await f.text(), f.name);
  });
  importStatus = note(p, 'No data loaded.');
  button(p, 'Clear imported data', () => {
    imported = null;
    $('#cfdPill').textContent = 'Validated CFD: none';
    importStatus.textContent = 'No data loaded.';
    if (L.surface === 'import') {
      L.surface = 'cp';
      surfSel.set('cp');
    }
    applySurface();
  }, 'ghost small');
}

async function ensureWasm() {
  if (wasmSent) return;
  if (!WASM_B64) throw new Error('The boolean kernel is not bundled in this build.');
  const bytes = base64ToBytes(WASM_B64);
  await eng.call('setWasm', { binary: bytes.buffer }, { transfer: [bytes.buffer] });
  wasmSent = true;
}

const MIME = { stl: 'model/stl', step: 'model/step', zip: 'application/zip', csv: 'text/csv', json: 'application/json' };
async function doExport(format) {
  const opts = { format, st: aeroState(), withFields: true, source: EXP.source, res: +EXP.res, closedInlets: EXP.inlets === 'closed', defl: { ...st.defl } };
  exportStatus.textContent = 'Building the surface…';
  setBusy('export', 'Building export…');
  try {
    if (EXP.source !== 'components') await ensureWasm();
    const r = await eng.call('export', opts);
    const rep = r.report;
    exportReport.innerHTML = `<div class="kv">${[
      ['Triangles', rep.triangles.toLocaleString('en-US')],
      ['Watertight', rep.watertight ? 'yes' : 'no'],
      ['Shells / genus', `${rep.shells} / ${rep.genus}`],
      ['Open / non-manifold edges', `${rep.boundaryEdges} / ${rep.nonManifoldEdges}`],
      ['Min angle', `median ${num(rep.minAngle.p50, 0)}°; ${rep.minAngle.under1.toLocaleString('en-US')} under 1° (${num((100 * rep.minAngle.under1) / rep.triangles, 1)}%)`],
      ['Area / volume', `${num(rep.area, 1)} m² / ${num(rep.volume, 2)} m³`],
    ].map(([k, v]) => `<div><span>${esc(k)}</span><b style="font-size:14px">${esc(v)}</b></div>`).join('')}</div><p class="note">${esc(r.note)}</p>`;
    for (const f of r.files) {
      const ext = f.name.split('.').pop();
      const size = f.data.byteLength ?? f.data.length;
      const res = await saveFile(f.name, f.data, MIME[ext]);
      exportStatus.textContent = res.ok ? `${res.message} (${(size / 1048576).toFixed(1)} MB).` : res.message;
    }
  } catch (e) {
    exportStatus.textContent = /WebAssembly|wasm|kernel/i.test(String(e.message)) ? `The boolean kernel could not start here (${e.message}). The separate-components export works without it.` : 'Export failed: ' + e.message;
  } finally {
    setBusy('export', null);
  }
}

async function dataPayload(kind) {
  const stamp = new Date();
  const head = { generator: 'Su-57 aero lab', created: `${stamp.getFullYear()}-${String(stamp.getMonth() + 1).padStart(2, '0')}-${String(stamp.getDate()).padStart(2, '0')}`, provenance: 'Geometry reconstructed from public dimensions and imagery. All aerodynamic values are low-order model estimates, not Su-57 performance data and not validated CFD.' };
  const csvRows = (header, rows) => [header.join(','), ...rows.map((r) => r.map((v) => (typeof v === 'number' ? (Number.isFinite(v) ? +v.toPrecision(7) : '') : `"${String(v).replace(/"/g, '""')}"`)).join(','))].join('\n');
  if (kind === 'results') {
    if (!last) throw new Error('No results yet.');
    const { Vhat, parasite, ...coef } = last.coef;
    return { name: 'su57_results.json', data: JSON.stringify({ ...head, state: last.st, atmosphere: atm(), reference: info.refs, coefficients: coef, dragBuildUp: parasite, derivatives_per_rad: deriv }, null, 2) };
  }
  if (kind === 'polar' || kind === 'machsweep') {
    if (kind === 'polar' ? !sweeps.alpha : !sweeps.mach) {
      const prev = currentTab;
      currentTab = 'data';
      await refreshData();
      currentTab = prev;
    }
    const S = kind === 'polar' ? sweeps.alpha : sweeps.mach;
    if (!S) throw new Error('Sweep not available.');
    const cols = kind === 'polar' ? ['x', 'CL', 'CD', 'Cm', 'LD', 'CNvLerx', 'CNvOuter', 'postStall'] : ['x', 'CD', 'CD0', 'CDw', 'CL', 'CLa', 'xac', 'Cm'];
    return { name: kind === 'polar' ? 'su57_alpha_sweep.csv' : 'su57_mach_sweep.csv', data: `# ${head.provenance}\n` + csvRows([kind === 'polar' ? 'alpha_deg' : 'mach', ...cols.slice(1)], S.rows.map((r) => cols.map((c) => r[c]))) };
  }
  if (kind === 'surface') {
    if (!last || !last.surface) throw new Error('No surface results yet.');
    const lines = ['x,y,z,component,Cp,V_over_Vinf,bl_mm,risk'];
    for (const c of comps) {
      const s = last.surface[c.id];
      if (!s) continue;
      const P = c.mesh.positions;
      for (let i = 0; i < P.length / 3; i++) lines.push(`${P[3 * i].toFixed(4)},${P[3 * i + 1].toFixed(4)},${P[3 * i + 2].toFixed(4)},${c.id},${s.cp[i].toFixed(4)},${s.speed[i].toFixed(4)},${s.bl[i].toFixed(2)},${s.risk[i].toFixed(3)}`);
    }
    return { name: 'su57_surface_estimates.csv', data: `# ${head.provenance} Undeflected surface positions.\n` + lines.join('\n') };
  }
  const r = await eng.call('dataExport', { kind, st: aeroState() });
  return r;
}
async function exportData(kind, how) {
  try {
    const f = await dataPayload(kind);
    const ext = f.name.split('.').pop();
    const res = how === 'copy' ? await copyText(f.data) : await saveFile(f.name, f.data, MIME[ext]);
    $('#dlNote').textContent = res.message;
  } catch (e) {
    $('#dlNote').textContent = 'Could not prepare the data: ' + e.message;
  }
}

// ------------------------------------------------------------------ CFD import
let imported = null; // { byId: {id: Float32Array}, n, name }
function importCFD(text, name) {
  try {
    const d = parsePointCSV(text);
    const idx = makePointIndex(d.P, 0.25);
    const out = {};
    const dist = [];
    let sq = 0;
    let nc = 0;
    for (const c of comps) {
      const P = c.mesh.positions;
      const nv = P.length / 3;
      const a = new Float32Array(nv);
      for (let i = 0; i < nv; i++) {
        const q = idx.nearest(P[3 * i], P[3 * i + 1], P[3 * i + 2]);
        a[i] = q.index >= 0 && q.dist < 0.6 ? d.V[q.index] : NaN;
        if (q.index >= 0) dist.push(q.dist);
        if (last && last.surface && last.surface[c.id] && q.index >= 0 && q.dist < 0.15) {
          const e = d.V[q.index] - last.surface[c.id].cp[i];
          sq += e * e;
          nc++;
        }
      }
      out[c.id] = a;
    }
    dist.sort((x, y) => x - y);
    imported = { byId: out, n: d.n, name };
    $('#cfdPill').textContent = 'Imported CFD: your data';
    const med = dist[dist.length >> 1] || 0;
    importStatus.textContent = `${d.n.toLocaleString('en-US')} points from ${name}. Median vertex-to-point distance ${num(med * 1000, 0)} mm${med > 0.1 ? ' (large: check units and axes)' : ''}.${nc ? ` RMS difference from the model Cp at the current state: ${num(Math.sqrt(sq / nc), 3)} over ${nc.toLocaleString('en-US')} vertices.` : ''}`;
    L.surface = 'import';
    surfSel.set('import');
    applySurface();
  } catch (e) {
    importStatus.textContent = 'Could not read the file: ' + e.message;
  }
}

// ------------------------------------------------------------------ surface colours and legend
const quality = new Map();
function qualityOf(c) {
  if (quality.has(c.id)) return quality.get(c.id);
  const P = c.mesh.positions;
  const I = c.mesh.indices;
  const q = new Float32Array(P.length / 3).fill(60);
  const ang = (a, b, cc) => {
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[cc] - P[a], vy = P[cc + 1] - P[a + 1], vz = P[cc + 2] - P[a + 2];
    const d = (ux * vx + uy * vy + uz * vz) / (Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz) || 1);
    return (Math.acos(clamp(d, -1, 1)) * 180) / Math.PI;
  };
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], cc = 3 * I[t + 2];
    const m = Math.min(ang(a, b, cc), ang(b, cc, a), ang(cc, a, b));
    for (const v of [I[t], I[t + 1], I[t + 2]]) if (m < q[v]) q[v] = m;
  }
  const out = Float32Array.from(q, (a) => 1 - a / 60);
  quality.set(c.id, out);
  return out;
}
function surfaceValues(c, mode) {
  if (mode === 'quality') return qualityOf(c);
  if (mode === 'import') return imported ? imported.byId[c.id] : null;
  const s = last && last.surface && last.surface[c.id];
  if (!s) return null;
  if (mode === 'mach') return localMach(s.cp, last.st.mach);
  return s[mode];
}
let surfSpec = null;
function applySurface() {
  const mode = L.surface;
  const o = SURF[mode];
  if (mode === 'none' || !o || (mode !== 'quality' && !last && mode !== 'import')) {
    for (const c of comps) viewer.setScalarColors(c.id, null);
    surfSpec = null;
    renderLegend();
    if (layerNotes.surface) layerNotes.surface.textContent = mode === 'none' ? '' : 'Waiting for the first solution…';
    return;
  }
  const vals = comps.map((c) => surfaceValues(c, mode));
  let lo;
  let hi;
  const mid = o.mid;
  if (L.auto) {
    const arrs = vals.filter(Boolean);
    if (mode === 'cp' || mode === 'import') {
      lo = Math.min(-0.5, percentile(arrs, 0.01));
      hi = Math.max(0.5, Math.min(1.2, percentile(arrs, 0.999)));
    } else if (mode === 'speed') {
      const a = percentile(arrs, 0.005);
      const b = percentile(arrs, 0.995);
      const d = Math.max(0.3, 1 - a, b - 1);
      lo = Math.max(0, 1 - d);
      hi = 1 + d;
    } else if (mode === 'mach') {
      const b = percentile(arrs, 0.995);
      hi = Math.max(1.3, b);
      lo = 0;
    } else if (mode === 'bl') {
      lo = 0;
      hi = Math.max(5, percentile(arrs, 0.98));
    } else {
      lo = 0;
      hi = 1;
    }
  } else {
    lo = L.lo;
    hi = L.hi;
  }
  if (loIn && L.auto) {
    loIn.value = +lo.toFixed(2);
    hiIn.value = +hi.toFixed(2);
  }
  comps.forEach((c, i) => {
    const v = vals[i];
    viewer.setScalarColors(c.id, v ? colorize(v, { scale: o.scale, lo, hi, mid }) : null);
  });
  const M = last ? last.st.mach : st.mach;
  let extra = '';
  if (mode === 'cp' || mode === 'import') extra = `Blue is suction (pressure below ambient), red is compression.${M > 0.3 && M < 1.3 ? ` Sonic value Cp* = ${num(cpStar(M), 2)}.` : ''}`;
  else if (mode === 'mach') extra = 'Red where the flow is locally supersonic (isentropic estimate from Cp; ignores shock losses).';
  else if (mode === 'risk') extra = 'Combines the model’s leading-edge separation, vortex breakdown and forebody cross-flow indicators. Not a flow solution.';
  else if (mode === 'bl') extra = 'Flat-plate laminar or turbulent thickness from the run length; no pressure-gradient effects.';
  else if (mode === 'quality') extra = '0 is an equilateral triangle; 1 is degenerate. Long thin triangles follow the lofting lines.';
  else if (mode === 'speed') extra = 'Surface speed relative to the freestream from the same pressure estimate.';
  else if (mode === 'import') extra += ' Grey where no imported point lies within 0.6 m.';
  const fmt = mode === 'bl' ? (v) => num(v, 0) + ' mm' : (v) => num(v, 2);
  surfSpec = { title: o.t, scale: o.scale, lo, hi, mid, fmt, tag: o.tag, tc: o.tc, extra };
  if (layerNotes.surface) layerNotes.surface.textContent = extra;
  renderLegend();
}
let sliceSpec = null;
function renderLegend() {
  const items = [];
  if (surfSpec) items.push(surfSpec);
  if (L.slice.on && sliceSpec) items.push(sliceSpec);
  if (L.stream.on && streams.lines.length) items.push({ title: 'Streamline speed V/V∞', scale: TH.streamScale, lo: 0.4, hi: 1.6, mid: 1, fmt: (v) => num(v, 1), tag: 'Illustrative', tc: 'ill' });
  const el = $('#legend');
  if (!items.length) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.innerHTML = items.map((s) => {
    const ticks = s.mid !== null && s.mid !== undefined ? [s.lo, s.mid, s.hi] : [s.lo, (s.lo + s.hi) / 2, s.hi];
    return `<div class="entry"><div class="t">${esc(s.title)} <span class="badge ${s.tc}">${esc(s.tag)}</span></div><div class="bar" style="background:${cssGradient(s.scale)}"></div><div class="ticks">${ticks.map((v) => `<span>${esc(s.fmt(v))}</span>`).join('')}</div></div>`;
  }).join('');
}

// ------------------------------------------------------------------ overlays
function rebuildVort() {
  Ly.disposeGroup(G.vort);
  if (L.vort && last && last.vort) G.vort.add(Ly.buildVortexLayer(last.vort, { color: TH.s1, outerColor: TH.s3, tipColor: TH.muted, burstColor: TH.warn }));
}
function rebuildShock() {
  Ly.disposeGroup(G.shock);
  const sup = last && last.st.mach > 1 && last.shock;
  if (layerNotes.shock) layerNotes.shock.textContent = !last ? '' : sup ? last.shock.notes.join(' ') + ` Nose shock ${num((last.shock.nose.shockAngle * 180) / Math.PI, 1)}° (${last.shock.nose.attached ? 'attached' : 'detached'}); Mach angle ${num((last.shock.mu * 180) / Math.PI, 1)}°.` : 'Shocks are drawn above Mach 1. Below it, colour the surface by local Mach number to see supersonic pockets.';
  if (L.shock && sup) G.shock.add(Ly.buildShockLayer(last.shock, { bow: TH.warn, tail: TH.s2, intakes: info.aero.tubes.lips }));
}
function rebuildForces() {
  Ly.disposeGroup(G.forces);
  if (!L.forces || !last) return;
  const c = last.coef;
  G.forces.add(Ly.buildForceLayer({ Vhat: c.Vhat, CL: c.CL, CD: c.CD, CY: c.CY, xcp: last.xcp, ref: [xref(), 0, 0], scale: 5, dragScale: 5, colors: { lift: TH.s1, drag: TH.s2, side: TH.s3, wind: TH.muted, ref: TH.ink, np: TH.s3, cp: TH.s2 } }, { xnp: deriv ? deriv.xnp : null }));
}
function rebuildBL() {
  Ly.disposeGroup(G.bl);
  if (!L.bl || !last || !last.surface) return;
  let mx = 0;
  for (const id in last.surface) for (const v of last.surface[id].bl) if (v > mx) mx = v;
  G.bl.add(Ly.buildBLShell(comps, last.surface, L.blx, (v) => colorize(v, { scale: 'sequential', lo: 0, hi: Math.max(5, mx * 0.9) }), { skip: (c) => !viewer.objects.get(c.id).visible || c.glass, pivotOf: (id) => viewer.objects.get(id).pivot }));
}
function rebuildLattice() {
  Ly.disposeGroup(G.lattice);
  if (!L.lattice || !info) return;
  let hi = 1;
  if (last && last.dCp) {
    const a = Array.from(last.dCp).filter(Number.isFinite).sort((x, y) => x - y);
    hi = Math.max(0.5, a[Math.floor(a.length * 0.95)] || 1);
  }
  G.lattice.add(Ly.buildLatticeLayer(info.lattice, last && last.dCp, { hi, ink: TH.ink }));
}
let inflatedPanels = null;
function rebuildPanels() {
  Ly.disposeGroup(G.panels);
  if (!L.panels || !info || !info.bodyPanels) return;
  if (!inflatedPanels) {
    const bp = info.bodyPanels;
    const P = bp.positions;
    const I = bp.indices;
    const N = new Float32Array(P.length);
    for (let t = 0; t < I.length; t += 3) {
      const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const k of [a, b, c]) {
        N[k] += nx;
        N[k + 1] += ny;
        N[k + 2] += nz;
      }
    }
    const Q = new Float32Array(P.length);
    for (let i = 0; i < P.length; i += 3) {
      const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
      Q[i] = P[i] + (0.012 * N[i]) / l;
      Q[i + 1] = P[i + 1] + (0.012 * N[i + 1]) / l;
      Q[i + 2] = P[i + 2] + (0.012 * N[i + 2]) / l;
    }
    inflatedPanels = { ...bp, positions: Q };
  }
  G.panels.add(Ly.buildPanelLayer(inflatedPanels, last && last.bodyCp, { lo: -1.5, hi: 1, ink: TH.ink }));
}
function rebuildHinges() {
  Ly.disposeGroup(G.hinges);
  if (!V.hinges) return;
  const pts = [];
  for (const c of comps) {
    if (!c.hinge) continue;
    const { origin: o, end: e } = c.hinge;
    const d = [e[0] - o[0], e[1] - o[1], e[2] - o[2]];
    pts.push(new THREE.Vector3(o[0] - 0.15 * d[0], o[1] - 0.15 * d[1], o[2] - 0.15 * d[2]), new THREE.Vector3(e[0] + 0.15 * d[0], e[1] + 0.15 * d[1], e[2] + 0.15 * d[2]));
    if (c.side === 'R') {
      const lb = Ly.label(`${c.label.replace(' — right', '')} hinge`, 'tag small');
      lb.position.set((o[0] + e[0]) / 2, (o[1] + e[1]) / 2 + 0.25, (o[2] + e[2]) / 2 + 0.25);
      G.hinges.add(lb);
    }
  }
  const ls = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: TH.ink, dashSize: 0.18, gapSize: 0.1, depthTest: false, transparent: true, opacity: 0.85 }));
  ls.computeLineDistances();
  ls.renderOrder = 5;
  G.hinges.add(ls);
}
function rebuildStatic() {
  Ly.disposeGroup(G.ref);
  Ly.disposeGroup(G.sym);
  Ly.disposeGroup(G.dims);
  if (V.triad) G.ref.add(Ly.buildReference({ ink: TH.ink, muted: TH.muted, bounds: viewer.bounds }));
  if (V.sym) G.sym.add(Ly.buildSymmetryPlane(viewer.bounds, TH.s1));
  if (V.dims) G.dims.add(Ly.buildDimensions(viewer.bounds, TH.ink));
}
function rebuildOverlays() {
  rebuildVort();
  rebuildShock();
  rebuildForces();
  rebuildBL();
  rebuildLattice();
  rebuildPanels();
  rebuildHinges();
}

// ------------------------------------------------------------------ section cut
const AXI = { x: 0, y: 1, z: 2 };
function applySection() {
  viewer.clipPlanes.length = 0;
  Ly.disposeGroup(G.section);
  if (sectionOut) sectionOut.textContent = '';
  if (!V.section.on) return;
  const a = AXI[V.section.axis];
  const sgn = V.section.keep === 'pos' ? 1 : -1;
  const n = new THREE.Vector3();
  n.setComponent(a, sgn);
  viewer.clipPlanes.push(new THREE.Plane(n, -sgn * V.section.pos));
  // outline of the visible components at the cut, in world space (deflections included)
  const segs = [];
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let ext = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (const o of viewer.objects.values()) {
    if (!o.visible) continue;
    o.mesh.updateWorldMatrix(true, false);
    const mw = o.mesh.matrixWorld;
    const P = o.comp.mesh.positions;
    const I = o.comp.mesh.indices;
    for (let t = 0; t < I.length; t += 3) {
      for (let k = 0; k < 3; k++) v[k].set(P[3 * I[t + k]], P[3 * I[t + k] + 1], P[3 * I[t + k] + 2]).applyMatrix4(mw);
      const d = v.map((q) => q.getComponent(a) - V.section.pos);
      if ((d[0] > 0 && d[1] > 0 && d[2] > 0) || (d[0] < 0 && d[1] < 0 && d[2] < 0)) continue;
      const pts = [];
      for (let e = 0; e < 3; e++) {
        const i1 = e;
        const i2 = (e + 1) % 3;
        if (d[i1] > 0 !== d[i2] > 0) pts.push(v[i1].clone().lerp(v[i2], d[i1] / (d[i1] - d[i2])));
      }
      if (pts.length === 2) {
        segs.push(pts[0], pts[1]);
        for (const q of pts) {
          ext = [Math.min(ext[0], q.x), Math.max(ext[1], q.x), Math.min(ext[2], q.y), Math.max(ext[3], q.y), Math.min(ext[4], q.z), Math.max(ext[5], q.z)];
        }
      }
    }
  }
  if (segs.length) {
    const g = new THREE.BufferGeometry().setFromPoints(segs);
    const ls = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: TH.ink, depthTest: false, transparent: true, opacity: 0.95 }));
    ls.renderOrder = 6;
    G.section.add(ls);
  }
  if (sectionOut) {
    const w = V.section.axis === 'x' ? `width ${num(ext[3] - ext[2], 2)} m, height ${num(ext[5] - ext[4], 2)} m` : V.section.axis === 'y' ? `length ${num(ext[1] - ext[0], 2)} m, height ${num(ext[5] - ext[4], 2)} m` : `length ${num(ext[1] - ext[0], 2)} m, width ${num(ext[3] - ext[2], 2)} m`;
    let s = segs.length ? `Cut outline: ${w}.` : 'The plane does not cut the visible components.';
    if (V.section.axis === 'x' && info) {
      const A = info.aero.areaNormal;
      const x = V.section.pos;
      let i = A.x.findIndex((q) => q >= x);
      if (i > 0) {
        const t = (x - A.x[i - 1]) / (A.x[i] - A.x[i - 1]);
        const S = A.raw[i - 1] + t * (A.raw[i] - A.raw[i - 1]);
        s += ` Enclosed cross-section of the clean shell ≈ ${num(S, 3)} m².`;
      }
    }
    sectionOut.textContent = s;
  }
}

// ------------------------------------------------------------------ picking
function clearPick() {
  Ly.disposeGroup(G.pick);
  measure.length = 0;
  $('#probe').hidden = true;
}
const measure = [];
function marker(p, color, r = 0.09) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshBasicMaterial({ color, depthTest: false }));
  m.renderOrder = 12;
  m.position.copy(p);
  G.pick.add(m);
}
function onPick(e) {
  if (V.tool === 'off') return;
  const hit = viewer.pick(e.clientX, e.clientY);
  if (!hit) {
    $('#probe').hidden = true;
    return;
  }
  if (V.tool === 'measure') {
    if (measure.length >= 2) clearPick();
    measure.push(hit.point.clone());
    marker(hit.point, TH.ink, 0.07);
    if (measure.length === 2) {
      const [a, b] = measure;
      const ls = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: TH.ink, depthTest: false }));
      ls.renderOrder = 12;
      G.pick.add(ls);
      const d = a.distanceTo(b);
      const lb = Ly.label(`${num(d, 3)} m`, 'tag dim');
      lb.position.copy(a).add(b).multiplyScalar(0.5);
      G.pick.add(lb);
      measureOut.textContent = `Distance ${num(d, 3)} m: Δx ${num(b.x - a.x, 3)}, Δy ${num(b.y - a.y, 3)}, Δz ${num(b.z - a.z, 3)} m. From (${[a.x, a.y, a.z].map((q) => num(q, 2)).join(', ')}) to (${[b.x, b.y, b.z].map((q) => num(q, 2)).join(', ')}).`;
    } else measureOut.textContent = `First point (${[hit.point.x, hit.point.y, hit.point.z].map((q) => num(q, 3)).join(', ')}) m. Click a second point.`;
    return;
  }
  Ly.disposeGroup(G.pick);
  marker(hit.point, '#ffe600');
  const c = byId.get(hit.id);
  const s = last && last.surface && last.surface[hit.id];
  const i = hit.srcVertex;
  let rows = `<div><b>${esc(c.label)}</b></div><div>x ${num(hit.point.x, 3)} · y ${num(hit.point.y, 3)} · z ${num(hit.point.z, 3)} m</div>`;
  if (s) {
    const lm = localMach(Float32Array.of(s.cp[i]), last.st.mach)[0];
    rows += `<div>Cp <b>${num(s.cp[i], 3)}</b> · V/V∞ <b>${num(s.speed[i], 3)}</b> · local M <b>${num(lm, 2)}</b></div><div>BL thickness <b>${num(s.bl[i], 1)} mm</b> · separation risk <b>${num(s.risk[i], 2)}</b></div>`;
  }
  if (imported && imported.byId[hit.id]) rows += `<div>Imported Cp <b>${num(imported.byId[hit.id][i], 3)}</b> (your data)</div>`;
  rows += `<div class="note" style="margin:2px 0 0">Model estimates at the nearest vertex</div>`;
  const pr = $('#probe');
  pr.innerHTML = rows;
  pr.hidden = false;
  const r = vp.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  const w = pr.offsetWidth;
  const hgt = pr.offsetHeight;
  pr.style.left = `${clamp(x + 14 + w > r.width ? x - w - 14 : x + 14, 4, r.width - w - 4)}px`;
  pr.style.top = `${clamp(y - hgt - 10 < 0 ? y + 14 : y - hgt - 10, 4, r.height - hgt - 4)}px`;
  measureOut.textContent = `Probe: ${c.label} at (${[hit.point.x, hit.point.y, hit.point.z].map((q) => num(q, 3)).join(', ')}) m.`;
}
{
  const cv = viewer.renderer.domElement;
  let down = null;
  cv.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY, t: performance.now() }));
  cv.addEventListener('pointerup', (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const dt = performance.now() - down.t;
    down = null;
    if (moved < 5 && dt < 600) onPick(e);
  });
}

// ------------------------------------------------------------------ evaluation pipeline
let evalQueued = false;
function requestEval() {
  if (evalQueued) return;
  evalQueued = true;
  requestAnimationFrame(() => {
    evalQueued = false;
    runEval();
  });
}
async function runEval() {
  if (!info) return;
  const s = aeroState();
  setBusy('eval', 'Solving…');
  let r;
  try {
    r = await eng.channel('eval', 'evaluate', { st: s, surface: true, chordY: currentTab === 'data' ? chordStation : null });
  } catch (e) {
    setBusy('eval', null);
    toast('Solver error: ' + e.message, true);
    return;
  }
  setBusy('eval', null);
  if (!r || r.superseded) return;
  r.st = s;
  last = r;
  renderResults();
  applySurface();
  rebuildVort();
  rebuildShock();
  rebuildForces();
  rebuildBL();
  if (L.lattice) rebuildLattice();
  if (L.panels) rebuildPanels();
  renderCharts();
  derivSoon();
  heavySoon();
  if (currentTab === 'data') refreshDataSoon();
}
async function runDeriv() {
  if (!info) return;
  try {
    const r = await eng.channel('deriv', 'derivatives', { st: aeroState() });
    if (r.superseded) return;
    deriv = r;
    renderStability();
    renderControlPower();
    renderDerivTable();
    if (L.forces) rebuildForces();
  } catch (e) {
    toast('Derivatives failed: ' + e.message, true);
  }
}
const derivSoon = debounce(runDeriv, 120);

let streamGen = 0;
let streamKey = '';
async function runStreams() {
  if (!L.stream.on || !info) {
    streams.clear();
    streamKey = '';
    renderLegend();
    return;
  }
  const s = aeroState();
  const key = JSON.stringify([s, L.stream.rake, L.stream.n, L.stream.z, L.stream.y]);
  if (key === streamKey) return;
  streamKey = key;
  const gen = ++streamGen;
  let first = true;
  setBusy('stream', 'Tracing streamlines…');
  try {
    await eng.channel('stream', 'streamlines', { st: s, rake: L.stream.rake, n: L.stream.n, zOffset: L.stream.z, y: L.stream.y }, {
      cancelRunning: true,
      onPartial: (p) => {
        if (gen !== streamGen) return;
        if (first) {
          streams.clear();
          first = false;
        }
        streams.add(p.lines, streamColor);
        setBusy('stream', `Tracing streamlines ${Math.round(p.progress * 100)}%`);
        renderLegend();
      },
    });
  } catch (e) {
    toast('Streamlines failed: ' + e.message, true);
  }
  if (gen === streamGen) setBusy('stream', null);
}
const streamColor = (vals) => colorize(vals, { scale: TH.streamScale, lo: 0.4, hi: 1.6, mid: 1 });

let sliceKey = '';
let lastSlice = null;
function slicePlane() {
  const a = L.slice.axis;
  const v = L.slice.pos;
  if (a === 'x') return { axis: 'x', value: v, nu: 112, nv: 52, u0: -8, u1: 8, v0: -3.2, v1: 4.2 };
  if (a === 'y') return { axis: 'y', value: v, nu: 132, nv: 46, u0: -3, u1: 25, v0: -4.2, v1: 5.2 };
  return { axis: 'z', value: v, nu: 120, nv: 70, u0: -3, u1: 25, v0: -8, v1: 8 };
}
function sliceScaleOf(r) {
  const vals = r.vals;
  const fin = [];
  for (let i = 0; i < vals.length; i++) if (Number.isFinite(vals[i])) fin.push(vals[i]);
  fin.sort((x, y) => x - y);
  const q = (p) => fin[Math.floor(p * (fin.length - 1))] || 0;
  if (r.quantity === 'vortx') {
    const m = Math.max(Math.abs(q(0.01)), Math.abs(q(0.99)), 0.05);
    return { scale: TH.sliceScale, lo: -m, hi: m, mid: 0, title: 'Axial vorticity ωx c̄/V∞', fmt: (v) => num(v, 1) };
  }
  if (r.quantity === 'speed') {
    const d = Math.max(0.2, 1 - q(0.01), q(0.99) - 1);
    return { scale: TH.sliceScale, lo: 1 - d, hi: 1 + d, mid: 1, title: 'Speed V/V∞ in the slice', fmt: (v) => num(v, 2) };
  }
  if (r.quantity === 'cpSup') {
    const m = Math.max(Math.abs(q(0.01)), Math.abs(q(0.99)), 0.02);
    return { scale: TH.sliceScale, lo: -m, hi: m, mid: 0, title: 'Cp, supersonic linear theory', fmt: (v) => num(v, 3) };
  }
  return { scale: TH.sliceScale, lo: Math.min(-0.3, q(0.01)), hi: Math.max(0.3, q(0.995)), mid: 0, title: 'Cp in the slice', fmt: (v) => num(v, 2) };
}
function showSlice() {
  if (!lastSlice || !L.slice.on) {
    sliceLayer.clear();
    sliceSpec = null;
    renderLegend();
    return;
  }
  const sc = sliceScaleOf(lastSlice);
  sliceLayer.show(lastSlice, sc, { opacity: 0.9, ink: TH.ink });
  sliceSpec = { ...sc, tag: 'Illustrative', tc: 'ill' };
  renderLegend();
}
async function runSlice() {
  if (!L.slice.on || !info) {
    sliceKey = '';
    lastSlice = null;
    showSlice();
    return;
  }
  const s = aeroState();
  const plane = slicePlane();
  const q = s.mach > 1 ? 'cp' : L.slice.q;
  const key = JSON.stringify([s, plane, q, L.slice.vec]);
  if (key === sliceKey) return;
  sliceKey = key;
  setBusy('slice', 'Sampling the slice…');
  try {
    const r = await eng.channel('slice', 'slice', { st: s, plane, quantity: q, vectors: L.slice.vec && (plane.axis === 'x' || s.mach <= 1) });
    if (!r.superseded) {
      lastSlice = r;
      showSlice();
    }
  } catch (e) {
    toast('Slice failed: ' + e.message, true);
  }
  setBusy('slice', null);
}
function heavyNow() {
  runStreams();
  runSlice();
}
const heavySoon = debounce(heavyNow, 220);

// state change from any input. final = committed (undo point)
function stateChanged(final, record = true) {
  for (const id of CONTROL_IDS) viewer.setDeflection(id, st.defl[id] || 0);
  renderAtmosphere();
  requestEval();
  if (V.section.on) applySectionSoon();
  if (final && record) commit();
  else persist();
}
const applySectionSoon = debounce(applySection, 120);

// ------------------------------------------------------------------ viewport tools
{
  const vs = $('#viewSeg');
  const views = [['iso', 'Iso'], ['front', 'Front'], ['left', 'Side'], ['top', 'Top'], ['bottom', 'Under'], ['rear', 'Rear']];
  viewSeg = segmented(vs, {
    label: 'View', value: '', items: views, onChange: (v) => {
      if (v !== 'iso') setProj('ortho');
      viewer.setView(v);
    },
  });
  vs.replaceWith(viewSeg.el);
  viewSeg.el.id = 'viewSeg';
  const ps = $('#projSeg');
  projSeg = segmented(ps, { label: 'Projection', value: V.proj, items: [['persp', 'Perspective'], ['ortho', 'Orthographic']], onChange: setProj });
  ps.replaceWith(projSeg.el);
  projSeg.el.id = 'projSeg';
}

// ------------------------------------------------------------------ theme changes
function onTheme() {
  TH = palette();
  viewer.setBackground(TH.bg);
  rebuildStatic();
  rebuildOverlays();
  if (streams.lines.length) streams.recolor(streamColor);
  showSlice();
  applySection();
  renderLegend();
}
mq.addEventListener && mq.addEventListener('change', onTheme);
new MutationObserver(onTheme).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox')) return;
  e.preventDefault();
  if (e.shiftKey) redo();
  else undo();
});
window.addEventListener('error', (e) => toast('Error: ' + (e.message || 'unknown'), true));
window.addEventListener('unhandledrejection', (e) => toast('Error: ' + ((e.reason && e.reason.message) || e.reason), true));

// ------------------------------------------------------------------ boot
async function boot() {
  buildFlight($('#pane-flight'));
  buildControls($('#pane-controls'));
  buildLayers($('#pane-layers'));
  buildInspect($('#pane-inspect'));
  buildData($('#pane-data'));
  buildExport($('#pane-export'));
  streams.material.uniforms.pulse.value = L.stream.pulse ? 1 : 0;
  viewer.setRenderMode(V.mode);
  if (V.proj === 'ortho') viewer.setProjection('ortho');
  viewer.setView('iso');
  syncInputs();
  for (const id of CONTROL_IDS) viewer.setDeflection(id, st.defl[id] || 0);
  renderAtmosphere();
  rebuildStatic();
  rebuildHinges();
  applySection();
  applySurface();
  setTab(['flight', 'controls', 'layers', 'inspect', 'data', 'export', 'notes'].includes(currentTab) ? currentTab : 'flight');
  downloadMode().then((m) => {
    dlMode = m;
    if (!m) {
      for (const b of $$('.dl button, .dlbtn')) b.hidden = true;
      const n = $('#dlNote');
      if (n) n.textContent = 'Saving files is not available in this view. Copy works for the text formats.';
      if (exportStatus) exportStatus.textContent = 'Saving files is not available in this view.';
    }
  });
  $('#hudRegime').textContent = 'Loading the aerodynamic model…';
  setBusy('init', 'Loading the aerodynamic model…');
  try {
    info = await eng.call('init');
  } catch (e) {
    setBusy('init', null);
    $('#hudRegime').textContent = 'The aerodynamic model could not start';
    toast(String(e.message || e), true);
    return;
  }
  setBusy('init', null);
  if (st.xrefX == null) st.xrefX = info.xref[0];
  inputs.xref.set(st.xrefX);
  renderAtmosphere();
  applySection();
  requestEval();
}
boot();
