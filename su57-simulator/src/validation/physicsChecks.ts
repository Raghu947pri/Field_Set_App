/**
 * Validation checks for the flight-dynamics model. Each check returns a structured result used
 * both by the Vitest suite (tests/*.test.ts assert `passed`) and by the in-app Validation panel.
 */
import { atmosphere, geometric } from '../environment/isa';
import { computeAero, longitudinalStatic, NEUTRAL_CONTROLS, clMax } from '../aero/aeroModel';
import { clAlpha, datcomLiftSlope, inducedK } from '../aero/compressibility';
import { S_REF } from '../aircraft/geometry';
import { MASS, PROPULSION } from '../aircraft/su57Data';
import { G0 } from '../core/constants';
import { qFromEuler, qNorm, vLen, type Vec3 } from '../core/math';
import { DrydenTurbulence } from '../environment/turbulence';
import { Engine, thrustLapse } from '../propulsion/engine';
import {
  angularMomentumNED,
  derivative,
  eulerStep,
  makeMassProps,
  rk4Step,
  rotationalEnergy,
  type RigidState,
} from '../fdm/rigidBody';
import { DEFAULT_IC, Simulation } from '../fdm/simulation';
import { NEUTRAL_INPUT, type PilotInput } from '../fcs/types';
import { applyScenario, scenarioById } from '../scenarios/scenarios';

export interface CheckResult {
  id: string;
  title: string;
  method: string;
  reference: string;
  rows: Record<string, number | string>[];
  passed: boolean;
  summary: string;
}

const D2R = Math.PI / 180;
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-30);

// ───────────────────────────── Atmosphere ─────────────────────────────

/** U.S. Standard Atmosphere 1976 tabulated values (geopotential altitude). */
const ISA_TABLE = [
  { H: 0, T: 288.15, P: 101325, rho: 1.225 },
  { H: 1000, T: 281.65, P: 89874.6, rho: 1.11164 },
  { H: 5000, T: 255.65, P: 54019.9, rho: 0.736116 },
  { H: 11000, T: 216.65, P: 22632.1, rho: 0.363918 },
  { H: 20000, T: 216.65, P: 5474.89, rho: 0.0880349 },
  { H: 32000, T: 228.65, P: 868.019, rho: 0.013225 },
  { H: 47000, T: 270.65, P: 110.906, rho: 0.00142753 },
];

export function checkIsa(): CheckResult {
  let maxErr = 0;
  const rows = ISA_TABLE.map((r) => {
    const a = atmosphere(geometric(r.H));
    const eT = rel(a.T, r.T), eP = rel(a.P, r.P), eR = rel(a.rho, r.rho);
    maxErr = Math.max(maxErr, eT, eP, eR);
    return {
      'H (geopot.) m': r.H,
      'T model K': +a.T.toFixed(3),
      'T table K': r.T,
      'P model Pa': +a.P.toPrecision(7),
      'P table Pa': r.P,
      'ρ model': +a.rho.toPrecision(6),
      'ρ table': r.rho,
      'max rel. err': Math.max(eT, eP, eR).toExponential(2),
    };
  });
  const sl = atmosphere(0);
  const extra = rel(sl.a, 340.294) < 1e-4 && rel(sl.mu, 1.7894e-5) < 2e-3;
  const passed = maxErr < 5e-4 && extra;
  return {
    id: 'isa',
    title: 'International Standard Atmosphere',
    method: 'Layered hydrostatic ISA (US Std Atm 1976), geopotential altitude, Sutherland viscosity',
    reference: 'U.S. Standard Atmosphere 1976 tables; a0 = 340.294 m/s, μ0 = 1.7894e-5 Pa·s',
    rows,
    passed,
    summary: `Max relative error ${maxErr.toExponential(2)} (limit 5e-4); sea level a = ${sl.a.toFixed(3)} m/s, μ = ${sl.mu.toExponential(4)} Pa·s`,
  };
}

// ───────────────────────────── Aerodynamics ─────────────────────────────

export function checkLiftDragEquation(): CheckResult {
  const cases = [
    { h: 0, V: 80, a: 6 },
    { h: 5000, V: 220, a: 3 },
    { h: 11000, V: 500, a: 1.5 },
    { h: 3000, V: 120, a: 25 },
  ];
  let maxErr = 0;
  const rows = cases.map((c) => {
    const atm = atmosphere(c.h);
    const al = c.a * D2R;
    const o = computeAero({
      uA: c.V * Math.cos(al), vA: 0, wA: c.V * Math.sin(al), p: 0, q: 0, r: 0, alphaDot: 0,
      rho: atm.rho, a: atm.a, mu: atm.mu, hAGL: 10000, controls: NEUTRAL_CONTROLS,
    });
    const L = 0.5 * atm.rho * c.V * c.V * S_REF * o.CL;
    const D = 0.5 * atm.rho * c.V * c.V * S_REF * o.CD;
    // Drag must equal the force component opposite to the velocity.
    const vhat = { x: Math.cos(al), y: 0, z: Math.sin(al) };
    const Dproj = -(o.force.x * vhat.x + o.force.z * vhat.z);
    const e = Math.max(rel(o.lift, L), rel(o.drag, D), rel(Dproj, D));
    maxErr = Math.max(maxErr, e);
    return { 'h m': c.h, 'V m/s': c.V, 'α deg': c.a, CL: +o.CL.toFixed(4), CD: +o.CD.toFixed(4), 'L kN': +(o.lift / 1000).toFixed(2), '½ρV²S·CL kN': +(L / 1000).toFixed(2), 'D kN': +(o.drag / 1000).toFixed(2), 'rel. err': +e.toExponential(1) };
  });
  return {
    id: 'lift-drag',
    title: 'Lift and drag equations',
    method: 'Body-axis aerodynamic force projected onto wind axes and compared with ½ρV²S·C',
    reference: 'L = ½ρV²S·CL, D = ½ρV²S·CD (definition)',
    rows,
    passed: maxErr < 1e-10,
    summary: `Max relative discrepancy ${maxErr.toExponential(1)}`,
  };
}

export function checkAeroConsistency(): CheckResult {
  let maxJumpCL = 0, maxJumpCD = 0, maxJumpCm = 0, minCD = Infinity, nonFinite = 0;
  let prev: ReturnType<typeof longitudinalStatic> | null = null;
  for (let a = -180; a <= 180; a += 0.25) {
    const s = longitudinalStatic(a * D2R, 0.3);
    if (![s.CL, s.CD, s.Cm].every(Number.isFinite)) nonFinite++;
    minCD = Math.min(minCD, s.CD);
    if (prev) {
      maxJumpCL = Math.max(maxJumpCL, Math.abs(s.CL - prev.CL));
      maxJumpCD = Math.max(maxJumpCD, Math.abs(s.CD - prev.CD));
      maxJumpCm = Math.max(maxJumpCm, Math.abs(s.Cm - prev.Cm));
    }
    prev = s;
  }
  // Lift-curve slope at small α vs the DATCOM formula used to build the model.
  const h = 0.5 * D2R;
  const cla = (longitudinalStatic(h, 0.3).CL - longitudinalStatic(-h, 0.3).CL) / (2 * h);
  const claRef = clAlpha(0.3);
  // L/D max (clean, M 0.6).
  let ldMax = 0, ldAlpha = 0;
  for (let a = 0; a <= 20; a += 0.1) {
    const s = longitudinalStatic(a * D2R, 0.6);
    if (s.CL / s.CD > ldMax) { ldMax = s.CL / s.CD; ldAlpha = a; }
  }
  const cm = clMax(0.2);
  const cd90 = longitudinalStatic(90 * D2R, 0.3).CD;
  const passed = nonFinite === 0 && minCD > 0 && maxJumpCL < 0.03 && maxJumpCD < 0.03 && maxJumpCm < 0.01 && rel(cla, claRef) < 0.02 && ldMax > 7 && ldMax < 14;
  return {
    id: 'aero-consistency',
    title: 'Aerodynamic model consistency (±180° α sweep)',
    method: '0.25° sweep of the static coefficients at M 0.3; finite-difference lift slope; polar search',
    reference: 'Continuity, positive drag, DATCOM lift slope, typical fighter L/D and CLmax',
    rows: [
      { quantity: 'Non-finite samples', value: nonFinite, criterion: '0' },
      { quantity: 'Min CD over ±180°', value: +minCD.toFixed(4), criterion: '> 0' },
      { quantity: 'Max |ΔCL| per 0.25°', value: +maxJumpCL.toFixed(4), criterion: '< 0.03 (continuous)' },
      { quantity: 'Max |ΔCD| per 0.25°', value: +maxJumpCD.toFixed(4), criterion: '< 0.03' },
      { quantity: 'Max |ΔCm| per 0.25°', value: +maxJumpCm.toFixed(5), criterion: '< 0.01' },
      { quantity: 'CLα model (1/rad)', value: +cla.toFixed(4), criterion: `DATCOM×kWB = ${claRef.toFixed(4)} ± 2 %` },
      { quantity: 'CLα wing alone, DATCOM (1/rad)', value: +datcomLiftSlope(0.3).toFixed(4), criterion: 'reference' },
      { quantity: 'CLmax (M 0.2)', value: `${cm.clMax.toFixed(3)} @ ${(cm.alpha / D2R).toFixed(1)}°`, criterion: 'fighter class 1.5–2.0' },
      { quantity: '(L/D)max (M 0.6)', value: `${ldMax.toFixed(2)} @ ${ldAlpha.toFixed(1)}°`, criterion: '7–14' },
      { quantity: 'CD at α = 90°', value: +cd90.toFixed(3), criterion: '≈ CD90 = 1.8' },
      { quantity: 'Induced-drag factor K (M 0.6)', value: +inducedK(0.6).toFixed(4), criterion: '1/(π e A)' },
    ],
    passed,
    summary: passed ? 'All consistency criteria met' : 'One or more consistency criteria failed',
  };
}

// ───────────────────────────── Rigid body / integrator ─────────────────────────────

const mp0 = () => makeMassProps(MASS.refMass.value, MASS.Ixx.value, MASS.Iyy.value, MASS.Izz.value, MASS.Ixz.value);
const zeroFM = { force: { x: 0, y: 0, z: 0 }, moment: { x: 0, y: 0, z: 0 } };

export function checkConservation(): CheckResult {
  const mp = mp0();
  // (a) Free fall: z = ½ g t² (RK4 integrates polynomials of degree ≤ 4 exactly).
  let s: RigidState = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, q: qFromEuler(0, 0, 0), w: { x: 0, y: 0, z: 0 } };
  const dt = 1 / 240;
  const fFall = (st: RigidState) => derivative(st, zeroFM, mp, G0);
  for (let i = 0; i < 2400; i++) s = rk4Step(s, fFall, dt).next;
  const zErr = Math.abs(s.pos.z - 0.5 * G0 * 100);

  // (b) Projectile with rotation: mechanical energy (½mV² + mgh) constant.
  s = { pos: { x: 0, y: 0, z: -1000 }, vel: { x: 200, y: 10, z: -50 }, q: qFromEuler(0.3, 0.2, 0.1), w: { x: 0.4, y: 0.2, z: -0.1 } };
  const energy = (st: RigidState) => 0.5 * mp.mass * (st.vel.x ** 2 + st.vel.y ** 2 + st.vel.z ** 2) + mp.mass * G0 * -st.pos.z;
  const E0 = energy(s);
  for (let i = 0; i < 240 * 60; i++) s = rk4Step(s, fFall, dt).next;
  const eErr = rel(energy(s), E0);

  // (c) Torque-free asymmetric body: angular momentum (inertial) and rotational energy constant.
  const run = (h: number) => {
    let st: RigidState = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, q: qFromEuler(0, 0, 0), w: { x: 1.0, y: 0.3, z: 0.2 } };
    const H0 = angularMomentumNED(st, mp);
    const T0 = rotationalEnergy(st, mp);
    const f = (x: RigidState) => derivative(x, zeroFM, mp, 0);
    let maxQ = 0;
    for (let i = 0; i < Math.round(60 / h); i++) {
      st = rk4Step(st, f, h).next;
      maxQ = Math.max(maxQ, Math.abs(qNorm(st.q) - 1));
    }
    const H = angularMomentumNED(st, mp);
    const dH = vLen({ x: H.x - H0.x, y: H.y - H0.y, z: H.z - H0.z }) / vLen(H0);
    return { dH, dT: rel(rotationalEnergy(st, mp), T0), maxQ };
  };
  const r240 = run(1 / 240), r60 = run(1 / 60);
  // (d) Newton's 2nd law: constant body force, no rotation → Δv = F t / m.
  s = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, q: qFromEuler(0, 0, 0), w: { x: 0, y: 0, z: 0 } };
  const F = 50000;
  const fN = (st: RigidState) => derivative(st, { force: { x: F, y: 0, z: 0 }, moment: { x: 0, y: 0, z: 0 } }, mp, 0);
  for (let i = 0; i < 2400; i++) s = rk4Step(s, fN, dt).next;
  const vErr = rel(s.vel.x, (F * 10) / mp.mass);
  // (e) Integrator order: Euler vs RK4 energy drift for the torque-free case.
  let se: RigidState = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, q: qFromEuler(0, 0, 0), w: { x: 1.0, y: 0.3, z: 0.2 } };
  const T0e = rotationalEnergy(se, mp);
  const fe = (x: RigidState) => derivative(x, zeroFM, mp, 0);
  for (let i = 0; i < 240 * 60; i++) se = eulerStep(se, fe, 1 / 240);
  const eulerDrift = rel(rotationalEnergy(se, mp), T0e);

  const passed = zErr < 1e-6 && eErr < 1e-9 && r240.dH < 1e-7 && r240.dT < 1e-7 && r240.maxQ < 1e-12 && vErr < 1e-12 && r60.dT > r240.dT;
  return {
    id: 'conservation',
    title: 'Conservation laws and Newton’s second law',
    method: '6-DOF equations with RK4 (dt = 1/240 s) in force-free / gravity-only configurations',
    reference: 'Analytic free fall, energy and angular-momentum conservation, Δv = F·t/m',
    rows: [
      { test: 'Free fall 10 s: |z − ½gt²|', value: zErr.toExponential(2) + ' m', criterion: '< 1e-6 m' },
      { test: 'Projectile 60 s: relative energy drift', value: eErr.toExponential(2), criterion: '< 1e-9' },
      { test: 'Torque-free 60 s: |ΔH|/|H| (dt 1/240)', value: r240.dH.toExponential(2), criterion: '< 1e-7' },
      { test: 'Torque-free 60 s: ΔT/T (dt 1/240)', value: r240.dT.toExponential(2), criterion: '< 1e-7' },
      { test: 'Torque-free 60 s: ΔT/T (dt 1/60)', value: r60.dT.toExponential(2), criterion: 'larger than at 1/240 (convergence)' },
      { test: 'Explicit Euler 60 s: ΔT/T (dt 1/240)', value: eulerDrift.toExponential(2), criterion: 'for comparison (1st order)' },
      { test: 'Quaternion norm error (max)', value: r240.maxQ.toExponential(2), criterion: '< 1e-12' },
      { test: 'Constant force 10 s: Δv vs F·t/m', value: vErr.toExponential(2), criterion: '< 1e-12' },
    ],
    passed,
    summary: passed ? 'Energy, momentum and Newton’s law satisfied to integrator precision' : 'Conservation check failed',
  };
}

// ───────────────────────────── Full-model checks ─────────────────────────────

function runManoeuvre(dt: number, seconds: number): { pos: Vec3; theta: number; phi: number; tas: number } {
  const sim = new Simulation({ dt, fcs: { mode: 'CAS' } });
  const rep = sim.reset({ ...DEFAULT_IC, alt: 5000, tas: 220 })!;
  const inp: PilotInput = { ...NEUTRAL_INPUT, throttleL: rep.lever, throttleR: rep.lever, gearDown: false };
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) {
    const t = i * dt;
    // Smooth inputs (no discontinuities) so that the observed order reflects the integrator.
    inp.stickPitch = 0.3 * Math.sin(2 * Math.PI * 0.25 * t) * Math.min(1, t / 2);
    inp.stickRoll = 0.4 * Math.sin(2 * Math.PI * 0.15 * t) * Math.min(1, t / 2);
    sim.step(inp);
  }
  const s = sim.snapshot();
  return { pos: { x: s.posN, y: s.posE, z: -s.alt }, theta: s.pitch, phi: s.roll, tas: s.tas };
}

export function checkTimeStep(): CheckResult {
  const T = 10;
  const ref = runManoeuvre(1 / 1920, T);
  const dts = [1 / 60, 1 / 120, 1 / 240, 1 / 480];
  const errs: number[] = [];
  const rows: Record<string, number | string>[] = dts.map((dt) => {
    const r = runManoeuvre(dt, T);
    const e = vLen({ x: r.pos.x - ref.pos.x, y: r.pos.y - ref.pos.y, z: r.pos.z - ref.pos.z });
    errs.push(e);
    return {
      'dt s': `1/${Math.round(1 / dt)}`,
      'position error m': +e.toExponential(3),
      'pitch error deg': +(Math.abs(r.theta - ref.theta) / D2R).toExponential(2),
      'TAS error m/s': +Math.abs(r.tas - ref.tas).toExponential(2),
      'observed order': '',
    };
  });
  for (let i = 1; i < errs.length; i++) rows[i]['observed order'] = +(Math.log2(errs[i - 1] / errs[i])).toFixed(2);
  const monotone = errs.every((e, i) => i === 0 || e < errs[i - 1]);
  const passed = monotone && errs[2] < 0.5;
  return {
    id: 'timestep',
    title: 'Time-step independence',
    method: '10 s CAS manoeuvre (smooth pitch/roll inputs) at 5000 m; errors vs a dt = 1/1920 s reference',
    reference: 'Successive halving of dt must reduce the error (control laws are sampled at dt, so ≈1st order is expected overall)',
    rows,
    passed,
    summary: `Position error at 1/240 s: ${errs[2].toFixed(4)} m (limit 0.5 m); monotonic convergence: ${monotone ? 'yes' : 'no'}`,
  };
}

export function checkTrimAndStability(): CheckResult {
  const conds = [
    { alt: 300, tas: 95, gear: true },
    { alt: 3000, tas: 200, gear: false },
    { alt: 9000, tas: 260, gear: false },
    { alt: 11000, tas: 450, gear: false },
  ];
  let ok = true;
  const rows = conds.map((c) => {
    const sim = new Simulation({ fcs: { mode: 'CAS' } });
    const rep = sim.reset({ ...DEFAULT_IC, alt: c.alt, tas: c.tas, gearDown: c.gear })!;
    const inp: PilotInput = { ...NEUTRAL_INPUT, throttleL: rep.lever, throttleR: rep.lever, gearDown: c.gear };
    let maxDh = 0;
    for (let i = 0; i < 240 * 60; i++) {
      sim.step(inp);
      maxDh = Math.max(maxDh, Math.abs(-sim.state.pos.z - c.alt));
    }
    const s = sim.snapshot();
    const good = rep.converged && rep.residual < 1e-6 && maxDh < 15 && !sim.halted;
    ok &&= good;
    return {
      'alt m': c.alt, 'TAS m/s': c.tas, gear: c.gear ? 'down' : 'up',
      'trim α deg': +(rep.alpha / D2R).toFixed(2), 'trim δe deg': +(rep.de / D2R).toFixed(2), lever: +rep.lever.toFixed(3),
      residual: +rep.residual.toExponential(1), 'max |Δh| 60 s (m)': +maxDh.toFixed(2), 'final TAS': +s.tas.toFixed(1),
    };
  });
  return {
    id: 'trim',
    title: 'Trim solution and closed-loop stability',
    method: 'Newton–Raphson trim on the full nonlinear model, then 60 s hands-off flight in CAS mode',
    reference: 'Steady-state residual ≈ 0; trimmed flight must remain steady',
    rows,
    passed: ok,
    summary: ok ? 'All conditions trimmed (residual < 1e-6) and held altitude within 15 m for 60 s' : 'A trim or stability case failed',
  };
}

export function checkNumericalStability(): CheckResult {
  const rows: Record<string, number | string>[] = [];
  let ok = true;
  // (1) 10 min cruise.
  {
    const sim = new Simulation({ fcs: { mode: 'CAS' } });
    const rep = sim.reset({ ...DEFAULT_IC, alt: 6000, tas: 230 })!;
    sim.fcs.ap.altHold = true;
    sim.fcs.ap.altTarget = 6000;
    sim.fcs.engageAutothrottle(rep.lever, sim.snapshot().cas);
    const inp = { ...NEUTRAL_INPUT, throttleL: rep.lever, throttleR: rep.lever, gearDown: false };
    let maxDh = 0;
    for (let i = 0; i < 240 * 600; i++) {
      sim.step(inp);
      maxDh = Math.max(maxDh, Math.abs(-sim.state.pos.z - 6000));
    }
    const s = sim.snapshot();
    const good = !sim.halted && maxDh < 10 && Number.isFinite(s.tas);
    ok &&= good;
    rows.push({ case: '600 s cruise, altitude + speed hold (CAS)', result: `max |Δh| = ${maxDh.toFixed(2)} m, fuel used ${(sim.prop.fuelCapacity * 0.6 - s.fuelMass).toFixed(0)} kg`, pass: good ? 'yes' : 'no' });
  }
  // (2) Random full-authority stick inputs (seeded) for 60 s.
  {
    const sim = new Simulation({ fcs: { mode: 'CAS' } });
    sim.reset({ ...DEFAULT_IC, alt: 12000, tas: 280 });
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
    const inp = { ...NEUTRAL_INPUT, throttleL: 0.9, throttleR: 0.9, gearDown: false };
    let maxQ = 0;
    let maxNz = 0;
    for (let i = 0; i < 240 * 40; i++) {
      if (i % 120 === 0) { inp.stickPitch = rnd(); inp.stickRoll = rnd(); inp.pedals = rnd() * 0.5; }
      maxNz = Math.max(maxNz, sim.snapshot().nz);
      sim.step(inp);
      maxQ = Math.max(maxQ, Math.abs(qNorm(sim.state.q) - 1));
    }
    const good = !sim.halted && maxQ < 1e-12 && maxNz < 10.5;
    ok &&= good;
    rows.push({ case: '40 s random full-stick inputs (CAS, 12 km)', result: `finite state, max nz ${maxNz.toFixed(2)} g, |q| error ${maxQ.toExponential(1)}${sim.halted ? ' (' + sim.crashReason + ')' : ''}`, pass: good ? 'yes' : 'no' });
  }
  // (3) Post-stall: DIRECT mode, full aft stick, no TVC (departure).
  {
    const sim = new Simulation({ fcs: { mode: 'DIRECT', tvcEnabled: false } });
    sim.reset({ ...DEFAULT_IC, alt: 8000, tas: 160 });
    const inp = { ...NEUTRAL_INPUT, throttleL: 0.5, throttleR: 0.5, gearDown: false, stickPitch: 1 };
    let maxA = 0;
    for (let i = 0; i < 240 * 30; i++) { sim.step(inp); maxA = Math.max(maxA, Math.abs(sim.snapshot().alpha)); }
    const good = !(sim.halted && sim.crashReason?.startsWith('Numerical'));
    ok &&= good;
    rows.push({ case: '30 s post-stall departure (DIRECT, no TVC)', result: `max |α| = ${(maxA / D2R).toFixed(0)}°, state finite`, pass: good ? 'yes' : 'no' });
  }
  // (4) Parked on the runway: static equilibrium of the gear.
  {
    const sim = new Simulation({ fcs: { mode: 'CAS' } });
    sim.reset({ ...DEFAULT_IC, onGround: true, posE: 100, throttle: 0 });
    const inp = { ...NEUTRAL_INPUT, throttleL: 0, throttleR: 0, wheelBrake: 1, gearDown: true };
    const e0 = sim.state.pos.y;
    for (let i = 0; i < 240 * 30; i++) sim.step(inp);
    const s = sim.snapshot();
    const load = s.wheels.reduce((a, w) => a + w.load, 0);
    const lerr = rel(load + s.forceAeroBody.z * 0, s.weight);
    const creep = Math.abs(sim.state.pos.y - e0) / 30;
    const good = lerr < 0.01 && creep < 0.01;
    ok &&= good;
    rows.push({ case: 'Parked 30 s (idle, brakes)', result: `Σ wheel loads / weight − 1 = ${lerr.toExponential(1)}, creep ${(creep * 100).toFixed(2)} cm/s`, pass: good ? 'yes' : 'no' });
  }
  return {
    id: 'stability',
    title: 'Numerical stability',
    method: 'Long-duration, aggressive, post-stall and ground-contact runs of the full model (dt = 1/240 s)',
    reference: 'No divergence, finite states, unit quaternion, static equilibrium on the gear',
    rows,
    passed: ok,
    summary: ok ? 'All stability cases passed' : 'A numerical-stability case failed',
  };
}

export function checkPropulsion(): CheckResult {
  const sl = atmosphere(0);
  const fc0 = { T: sl.T, P: sl.P, mach: 0, qbar: 0, cas: 0, alt: 0, onGround: true };
  const mil = Engine.steadyThrust(0.8, fc0);
  const max = Engine.steadyThrust(1.0, fc0);
  // Spool-up: idle → 95 % of MIL thrust.
  const e = new Engine('L');
  e.setSteady(0, fc0);
  let t = 0;
  while (e.thrust < 0.95 * mil && t < 20) { e.step(1 / 240, { lever: 0.8, master: true }, fc0, true); t += 1 / 240; }
  // Fuel-mass conservation over a run.
  const sim = new Simulation({ fcs: { mode: 'CAS' } });
  const rep = sim.reset({ ...DEFAULT_IC, alt: 9000, tas: 250 })!;
  const f0 = sim.prop.fuelMass;
  let burned = 0;
  const inp = { ...NEUTRAL_INPUT, throttleL: rep.lever, throttleR: rep.lever, gearDown: false };
  for (let i = 0; i < 240 * 60; i++) { sim.step(inp); burned += sim.prop.totalFuelFlow / 240; }
  const fuelErr = Math.abs(f0 - sim.prop.fuelMass - burned);
  // Lapse vs Mattingly equation at a supersonic point.
  const atm = atmosphere(11000);
  const lap = thrustLapse({ T: atm.T, P: atm.P, mach: 1.5, qbar: 0, cas: 0, alt: 11000, onGround: false });
  const k = 1 + 0.2 * 1.5 * 1.5;
  const th0 = (atm.T / 288.15) * k, de0 = (atm.P / 101325) * Math.pow(k, 3.5);
  const TR = PROPULSION.throttleRatio.value;
  const alphaWet = de0 * (th0 > TR ? 1 - (3.5 * (th0 - TR)) / th0 : 1);
  const passed = rel(mil, PROPULSION.thrustDrySLS.value) < 1e-6 && rel(max, PROPULSION.thrustWetSLS.value) < 1e-6 && t > 2.5 && t < 8 && fuelErr < 1e-6 && rel(lap.alphaWet, alphaWet) < 1e-12;
  return {
    id: 'propulsion',
    title: 'Propulsion model',
    method: 'Steady-state calibration, transient spool-up, fuel integration and thrust-lapse equation',
    reference: 'Open-source thrust figures (88 / 142 kN SLS per engine), Mattingly (2002) lapse, mass balance',
    rows: [
      { quantity: 'MIL thrust, SLS, per engine', value: `${(mil / 1000).toFixed(2)} kN`, criterion: '88 kN (input)' },
      { quantity: 'Max AB thrust, SLS, per engine', value: `${(max / 1000).toFixed(2)} kN`, criterion: '142 kN (input)' },
      { quantity: 'Spool-up idle → 95 % MIL thrust', value: `${t.toFixed(2)} s`, criterion: '2.5–8 s (generic class)' },
      { quantity: 'Fuel mass balance error (60 s)', value: `${fuelErr.toExponential(2)} kg`, criterion: '< 1e-6 kg' },
      { quantity: 'α_wet at M 1.5 / 11 km', value: lap.alphaWet.toFixed(4), criterion: `Mattingly: ${alphaWet.toFixed(4)}` },
      { quantity: 'Cruise fuel flow (9 km, 250 m/s)', value: `${(sim.prop.totalFuelFlow * 3600).toFixed(0)} kg/h`, criterion: 'consistent with ≈3500 km range (public)' },
    ],
    passed,
    summary: passed ? 'Calibration, transients and mass balance consistent' : 'A propulsion check failed',
  };
}

export function checkTurbulence(): CheckResult {
  const sigma = 2.5, V = 200, h = 3000;
  const rows: Record<string, number | string>[] = [];
  let ok = true;
  for (const dt of [1 / 60, 1 / 240]) {
    const turb = new DrydenTurbulence(777);
    const n = Math.round(4000 / dt);
    let su = 0, sv = 0, sw = 0;
    const lagSteps = Math.round(533.4 / V / dt);
    const buf: number[] = [];
    let ac = 0, acN = 0;
    for (let i = 0; i < n; i++) {
      turb.step(dt, V, h, sigma);
      const g = turb.vel;
      su += g.x * g.x; sv += g.y * g.y; sw += g.z * g.z;
      buf.push(g.x);
      if (buf.length > lagSteps) { ac += buf[0] * g.x; acN++; buf.shift(); }
    }
    const ru = Math.sqrt(su / n), rv = Math.sqrt(sv / n), rw = Math.sqrt(sw / n);
    const rho = ac / acN / (su / n);
    const good = rel(ru, sigma) < 0.08 && rel(rv, sigma) < 0.08 && rel(rw, sigma) < 0.08 && Math.abs(rho - Math.exp(-1)) < 0.08;
    ok &&= good;
    rows.push({ 'dt s': `1/${Math.round(1 / dt)}`, 'σu m/s': +ru.toFixed(3), 'σv m/s': +rv.toFixed(3), 'σw m/s': +rw.toFixed(3), 'target σ': sigma, 'R_uu(L/V)/σ²': +rho.toFixed(3), 'theory e⁻¹': +Math.exp(-1).toFixed(3) });
  }
  return {
    id: 'turbulence',
    title: 'Dryden turbulence statistics',
    method: '4000 s of simulated turbulence at V = 200 m/s, h = 3000 m (L = 533 m) for two time steps',
    reference: 'Dryden model: RMS = σ for each component; longitudinal autocorrelation e^(−Vτ/L)',
    rows,
    passed: ok,
    summary: ok ? 'Intensities and correlation match the Dryden model independently of dt' : 'Turbulence statistics out of tolerance',
  };
}

export function checkDeterminism(): CheckResult {
  const run = () => {
    const sim = new Simulation();
    applyScenario(sim, scenarioById('turbulence'));
    const base = sim.snapshot();
    const inp = { ...NEUTRAL_INPUT, throttleL: base.input.throttle, throttleR: base.input.throttle, gearDown: false };
    for (let i = 0; i < 240 * 20; i++) sim.step(inp);
    const s = sim.snapshot();
    return [s.posN, s.posE, s.alt, s.pitch, s.roll, s.heading, s.tas, s.nz, s.fuelMass];
  };
  const a = run(), b = run();
  const identical = a.every((v, i) => Object.is(v, b[i]));
  return {
    id: 'determinism',
    title: 'Repeatability (determinism)',
    method: 'Same scenario (seeded turbulence) run twice for 20 s',
    reference: 'Bit-identical results',
    rows: [{ quantity: 'State vectors identical', value: identical ? 'yes' : 'no', criterion: 'yes' }, { quantity: 'Final altitude (run 1 / run 2)', value: `${a[2].toFixed(6)} / ${b[2].toFixed(6)} m`, criterion: 'equal' }],
    passed: identical,
    summary: identical ? 'Scenario runs are bit-for-bit repeatable' : 'Runs differ',
  };
}

export function checkPerformance(): CheckResult {
  // Take-off ground roll (automated scenario) and level-flight max Mach at 11 km.
  const sim = new Simulation();
  const sc = scenarioById('takeoff');
  applyScenario(sim, sc);
  let liftoffE = NaN, liftoffV = NaN;
  const e0 = sim.state.pos.y;
  const mem: Record<string, number> = {};
  for (let i = 0; i < 240 * 25 && Number.isNaN(liftoffE); i++) {
    const s = sim.snapshot();
    const cmd = sc.script!({ t: s.t, s, sim, mem, base: NEUTRAL_INPUT });
    sim.step({ ...NEUTRAL_INPUT, ...cmd });
    const s2 = sim.snapshot();
    if (!s2.weightOnWheels && s2.altAGL > 2.6 && s.t > 3) { liftoffE = sim.state.pos.y - e0; liftoffV = s2.cas; }
  }
  // Max level speed at 11 km: highest TAS that trims at full AB.
  let vmax = 0;
  for (let V = 450; V <= 650; V += 5) {
    const s2 = new Simulation();
    const rep = s2.reset({ ...DEFAULT_IC, alt: 11000, tas: V, fuelFraction: 0.5 })!;
    if (rep.converged && rep.lever < 1) vmax = V; else break;
  }
  const mmax = vmax / atmosphere(11000).a;
  const passed = liftoffE > 200 && liftoffE < 600 && mmax > 1.8 && mmax < 2.2;
  return {
    id: 'performance',
    title: 'Comparison with published performance figures',
    method: 'Automated take-off scenario; level-flight trim at full afterburner at 11 km',
    reference: 'Open sources: take-off run ≈ 350 m, maximum speed ≈ Mach 2 (consistency check, not validation data)',
    rows: [
      { quantity: 'Ground roll to lift-off', value: `${liftoffE.toFixed(0)} m at ${(liftoffV * 3.6).toFixed(0)} km/h CAS`, criterion: 'public ≈ 350 m (200–600 m accepted)' },
      { quantity: 'Max level Mach at 11 km (model)', value: mmax.toFixed(2), criterion: 'public ≈ 2.0 (1.8–2.2 accepted)' },
    ],
    passed,
    summary: `Take-off roll ${liftoffE.toFixed(0)} m, max Mach ${mmax.toFixed(2)}`,
  };
}

export const PHYSICS_CHECKS: { id: string; title: string; run: () => CheckResult; cost: 'fast' | 'slow' }[] = [
  { id: 'isa', title: 'International Standard Atmosphere', run: checkIsa, cost: 'fast' },
  { id: 'lift-drag', title: 'Lift and drag equations', run: checkLiftDragEquation, cost: 'fast' },
  { id: 'aero-consistency', title: 'Aerodynamic model consistency', run: checkAeroConsistency, cost: 'fast' },
  { id: 'conservation', title: 'Conservation laws', run: checkConservation, cost: 'fast' },
  { id: 'propulsion', title: 'Propulsion model', run: checkPropulsion, cost: 'fast' },
  { id: 'turbulence', title: 'Dryden turbulence statistics', run: checkTurbulence, cost: 'slow' },
  { id: 'trim', title: 'Trim and closed-loop stability', run: checkTrimAndStability, cost: 'slow' },
  { id: 'timestep', title: 'Time-step independence', run: checkTimeStep, cost: 'slow' },
  { id: 'stability', title: 'Numerical stability', run: checkNumericalStability, cost: 'slow' },
  { id: 'determinism', title: 'Repeatability', run: checkDeterminism, cost: 'fast' },
  { id: 'performance', title: 'Published performance comparison', run: checkPerformance, cost: 'slow' },
];
