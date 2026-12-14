// Sanity and sign-convention checks for the low-order aerodynamic model.
// These guard the implementation against regressions; they do not validate
// the numbers against Su-57 data (none is public).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/worker/engine.js';
import { isa, flightState } from '../src/aero/atmosphere.js';

const e = new Engine();
e.init();
const m = e.model;
const base = { alpha: 6, beta: 0, mach: 0.5, altitude: 3000, dT: 0, defl: {} };
const C = (mod = {}) => m.coefficients({ ...base, ...mod, defl: { ...(mod.defl || {}) } });
const c0 = C();
const sweep = (variable, values, st = base) => e.sweep({ st, variable, values }).rows;

test('ISA 1976: sea level, tropopause and lower stratosphere', () => {
  const s0 = isa(0);
  assert.ok(Math.abs(s0.T - 288.15) < 1e-9);
  assert.ok(Math.abs(s0.p - 101325) < 1e-6);
  assert.ok(Math.abs(s0.rho - 1.225) < 1e-4);
  const s11 = isa(11019.1); // 11 000 m geopotential
  assert.ok(Math.abs(s11.T - 216.65) < 0.01, `T11 ${s11.T}`);
  assert.ok(Math.abs(s11.p - 22632) < 5, `p11 ${s11.p}`);
  const fs = flightState({ altitude: 6000, mach: 0.6 });
  assert.ok(Math.abs(fs.V - 0.6 * fs.a) < 1e-9);
  assert.ok(Math.abs(fs.q - 0.5 * fs.rho * fs.V * fs.V) < 1e-6);
});

test('planform area from the surface mesh exceeds the reference wing area', () => {
  assert.ok(m.planform.area > 100 && m.planform.area < 135, `planform ${m.planform.area}`);
  assert.ok(m.planform.area > m.refs.S);
  assert.ok(Math.abs(m.refs.S - 78.8) < 1e-9, 'reference area is the published 78.8 m2');
});

test('symmetric flight gives no lateral force or moments', () => {
  for (const k of ['CY', 'Cl', 'Cn']) assert.ok(Math.abs(c0[k]) < 1e-9, `${k} = ${c0[k]}`);
});

test('lift rises monotonically through the linear and vortex-lift range', () => {
  const rows = sweep('alpha', Array.from({ length: 19 }, (_, i) => -6 + 2 * i), { ...base, mach: 0.3 });
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].CL > rows[i - 1].CL, `CL falls between ${rows[i - 1].x} and ${rows[i].x} deg`);
});

test('high-alpha normal force plateaus instead of collapsing', () => {
  const rows = sweep('alpha', [30, 36, 42, 48, 54, 60, 70, 80, 90], { ...base, mach: 0.3 });
  for (const r of rows) {
    const a = (r.x * Math.PI) / 180;
    const CN = r.CL * Math.cos(a) + r.CD * Math.sin(a);
    assert.ok(CN > 1.3 && CN < 2.6, `CN ${CN.toFixed(2)} at ${r.x} deg`);
  }
  const at = (x) => rows.find((r) => r.x === x).CD;
  assert.ok(at(90) > at(60) && at(60) > at(48) && at(48) > at(30), 'drag grows toward 90 deg');
});

test('subsonic lift-curve slope follows Prandtl-Glauert and stays plausible', () => {
  const rows = sweep('mach', [0.2, 0.4, 0.6, 0.8, 0.85], { ...base, alpha: 4 });
  assert.ok(rows[0].CLa > 2.5 && rows[0].CLa < 4.5, `CLa ${rows[0].CLa}`);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].CLa > rows[i - 1].CLa, `CLa does not rise at M ${rows[i].x}`);
});

test('transonic drag rise and aft aerodynamic-centre shift', () => {
  const rows = sweep('mach', [0.6, 0.8, 1.0, 1.6], { ...base, alpha: 2 });
  const [m06, m08, m10, m16] = rows;
  assert.ok(m10.CD > 1.3 * m08.CD, 'drag rise through M 1');
  assert.ok(m16.CD > m06.CD, 'supersonic drag above subsonic');
  assert.ok(m16.xac > m06.xac + 0.5, `AC shift ${m06.xac} -> ${m16.xac}`);
  assert.equal(m16.regime, 'supersonic');
});

test('static stability derivative signs (alpha 6, M 0.5)', () => {
  const d = m.derivatives(base);
  assert.ok(d.CLa > 0);
  assert.ok(d.CYb < 0, `CYb ${d.CYb}`);
  assert.ok(d.Clb < 0, `Clb ${d.Clb} (dihedral effect)`);
  assert.ok(d.Cnb > 0, `Cnb ${d.Cnb} (weathercock)`);
  assert.ok(d.Clp < 0 && d.Cmq < 0 && d.Cnr < 0, 'rate damping');
  assert.ok(d.Clr > 0 && d.CYr > 0);
});

test('control surface sign conventions', () => {
  const stab = C({ defl: { stab_L: 5, stab_R: 5 } }); // TE down
  assert.ok(stab.Cm < c0.Cm && stab.CL > c0.CL);
  const fin = C({ defl: { fin_L: 5, fin_R: 5 } }); // TE left
  assert.ok(fin.CY > 0 && fin.Cn < 0, 'TE-left rudder: side force right, nose left');
  const ail = C({ defl: { aileron_R: -10, aileron_L: 10 } });
  assert.ok(ail.Cl > 1e-3, 'right aileron up, left down: roll right');
  const flap = C({ defl: { flaperon_L: 10, flaperon_R: 10 } });
  assert.ok(flap.CL > c0.CL && flap.Cm < c0.Cm);
  const levcon = C({ defl: { levcon_L: 10, levcon_R: 10 } }); // LE up
  assert.ok(levcon.Cm > c0.Cm, 'LEVCON LE up is nose-up');
});

test('pitch trim converges with the stabilator inside its travel', () => {
  const t = e.trim({ st: base });
  assert.ok(Math.abs(t.Cm) < 1e-6, `Cm ${t.Cm}`);
  assert.ok(t.stab > -25 && t.stab < 15, `stab ${t.stab}`);
});
