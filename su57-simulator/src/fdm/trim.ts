/**
 * MODULE 3 — FLIGHT DYNAMICS: trim solver for steady, straight, wings-level flight.
 *
 * Unknowns x = [α, δe, lever]; residuals r = [u̇, ẇ, q̇] evaluated with the full nonlinear
 * model (same aerodynamic, propulsion and gear functions as the simulation, with the FCS
 * schedules applied for the current mode). Solved by damped Newton–Raphson with a central-
 * difference Jacobian and bounds on the unknowns. θ = α + γ, β = φ = p = q = r = 0, no wind.
 */
import { clamp, qFromEuler, type Vec3 } from '../core/math';
import { computeSchedules, levconFor, mixSurfaces } from '../fcs/controlLaws';
import { Engine } from '../propulsion/engine';
import { calibratedAirspeed } from './airData';
import { derivative, type RigidState } from './rigidBody';
import type { Simulation, TrimReport } from './simulation';
import { KEY_POINTS } from '../aircraft/geometry';

const D2R = Math.PI / 180;

export interface TrimTarget {
  alt: number;
  tas: number;
  gamma: number; // rad
  gearDown: boolean;
}

/** Residuals [u̇, ẇ, q̇] for a candidate trim vector. */
export function trimResiduals(sim: Simulation, t: TrimTarget, x: [number, number, number]): [number, number, number] {
  const [alpha, de, lever] = x;
  const atm = sim.env.atmosphereAt(t.alt);
  const mach = t.tas / atm.a;
  const cas = calibratedAirspeed(t.tas, atm.a, atm.P);
  const mode = sim.fcs.config.mode;
  const sch = computeSchedules(alpha, mach, cas, t.gearDown, false);
  sim.act.setImmediate(
    mixSurfaces({
      de,
      da: 0,
      dr: 0,
      levcon: levconFor(mode, sch.levconSched, de),
      lef: sch.lef,
      flap: sch.flap,
      ailDroop: sch.ailDroop,
      airbrake: 0,
      gearDown: t.gearDown,
      tvp: 0,
      tvy: 0,
      tvMax: 0,
    }),
  );
  sim.act.pos.gear = t.gearDown ? 1 : 0;
  const s: RigidState = {
    pos: { x: 0, y: 0, z: -t.alt },
    vel: { x: t.tas * Math.cos(alpha), y: 0, z: t.tas * Math.sin(alpha) },
    q: qFromEuler(0, alpha + t.gamma, 0),
    w: { x: 0, y: 0, z: 0 },
  };
  // Steady thrust for the lever (both engines, no vectoring), acting at the nozzles.
  const fc = { T: atm.T, P: atm.P, mach, qbar: 0.5 * atm.rho * t.tas * t.tas, cas, alt: t.alt, onGround: false };
  const T1 = Engine.steadyThrust(lever, fc);
  const thrust = thrustFM(T1);
  // Turbulence/wind excluded from the trim: temporarily sample a calm environment.
  const savedWind = sim.env.config.windSpeed;
  const savedTurb = sim.env.turbulence.vel;
  const savedRates = sim.env.turbulence.rates;
  sim.env.config.windSpeed = 0;
  sim.env.turbulence.vel = { x: 0, y: 0, z: 0 };
  sim.env.turbulence.rates = { x: 0, y: 0, z: 0 };
  const fm = sim.forcesAt(s, thrust, 0, 0);
  sim.env.config.windSpeed = savedWind;
  sim.env.turbulence.vel = savedTurb;
  sim.env.turbulence.rates = savedRates;
  const d = derivative(s, fm, sim.mp, fm.env.g);
  return [d.dVel.x, d.dVel.z, d.dW.y];
}

function thrustFM(Teach: number): { force: Vec3; moment: Vec3 } {
  const force: Vec3 = { x: 2 * Teach, y: 0, z: 0 };
  // M = Σ r × F with F = (T, 0, 0): My = rz·T, Mz = −ry·T (cancels for symmetric engines).
  const rz = KEY_POINTS.nozzleL.z;
  return { force, moment: { x: 0, y: 2 * rz * Teach, z: 0 } };
}

const BOUNDS: [number, number][] = [
  [-10 * D2R, 40 * D2R],
  [-30 * D2R, 15 * D2R],
  [0, 1],
];

export function trimLevelFlight(sim: Simulation, t: TrimTarget, maxIter = 60): TrimReport {
  sim.mp = sim.massProps();
  // Initial guess from the lift equation.
  const atm = sim.env.atmosphereAt(t.alt);
  const qbar = 0.5 * atm.rho * t.tas * t.tas;
  const W = sim.mp.mass * 9.80665;
  const clReq = (W * Math.cos(t.gamma)) / (qbar * 78.8);
  let x: [number, number, number] = [clamp(clReq / 3.2, -0.1, 0.5), 0, 0.5];
  const scale = [1, 1, 1];
  let r = trimResiduals(sim, t, x);
  let norm = residualNorm(r, sim);
  let it = 0;
  for (; it < maxIter && norm > 1e-7; it++) {
    // Central-difference Jacobian.
    const J: number[][] = [[], [], []];
    const h = [1e-5, 1e-5, 1e-5];
    for (let j = 0; j < 3; j++) {
      const xp = [...x] as [number, number, number];
      const xm = [...x] as [number, number, number];
      xp[j] += h[j];
      xm[j] -= h[j];
      const rp = trimResiduals(sim, t, xp);
      const rm = trimResiduals(sim, t, xm);
      for (let i = 0; i < 3; i++) J[i][j] = (rp[i] - rm[i]) / (2 * h[j]);
    }
    const dx = solve3(J, r.map((v) => -v) as [number, number, number]);
    if (!dx) break;
    // Damped update with backtracking line search.
    let lambda = 1;
    let accepted = false;
    for (let ls = 0; ls < 12; ls++) {
      const xn = x.map((v, i) => clamp(v + lambda * dx[i] * scale[i], BOUNDS[i][0], BOUNDS[i][1])) as [number, number, number];
      const rn = trimResiduals(sim, t, xn);
      const nn = residualNorm(rn, sim);
      if (nn < norm || ls === 11) {
        x = xn;
        r = rn;
        norm = nn;
        accepted = true;
        break;
      }
      lambda *= 0.5;
    }
    if (!accepted) break;
  }
  const converged = norm < 1e-5;
  const atLever = x[2] >= 0.999 && converged === false;
  return {
    converged,
    alpha: x[0],
    de: x[1],
    lever: x[2],
    iterations: it,
    residual: norm,
    message: converged
      ? `Trimmed in ${it} iterations (residual ${norm.toExponential(2)})`
      : atLever
        ? 'Trim failed: insufficient thrust for this condition'
        : `Trim did not converge (residual ${norm.toExponential(2)}) — condition may be outside the envelope`,
  };
}

function residualNorm(r: [number, number, number], _sim: Simulation): number {
  // Translational accelerations in m/s², angular in rad/s² (weighted ×10).
  return Math.sqrt(r[0] * r[0] + r[1] * r[1] + 100 * r[2] * r[2]);
}

function solve3(A: number[][], b: [number, number, number]): [number, number, number] | null {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r2 = c + 1; r2 < 3; r2++) if (Math.abs(M[r2][c]) > Math.abs(M[p][c])) p = r2;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r2 = 0; r2 < 3; r2++) {
      if (r2 === c) continue;
      const f = M[r2][c] / M[c][c];
      for (let k = c; k < 4; k++) M[r2][k] -= f * M[c][k];
    }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}
