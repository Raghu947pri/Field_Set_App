/**
 * Flight-test scenario verification: every automated scenario is flown headlessly exactly as the
 * app flies it (same scripts, same autopilot hand-overs, fixed step, fixed seed) and checked
 * against its objectives. This guards the "repeatable test scenarios" requirement end to end.
 */
import { describe, expect, test } from 'vitest';
import { Simulation } from '../src/fdm/simulation';
import { NEUTRAL_INPUT, type PilotInput } from '../src/fcs/types';
import { SCENARIOS, RUNWAY, applyScenario, scenarioById } from '../src/scenarios/scenarios';
import type { SimSnapshot } from '../src/fdm/snapshot';

const R2D = 180 / Math.PI;

interface RunResult {
  sim: Simulation;
  final: SimSnapshot;
  maxAlt: number;
  minAlt: number;
  maxNz: number;
  minNz: number;
  maxAlpha: number;
  maxMach: number;
  maxBank: number;
  touchdownSink: number;
  stalled: boolean;
  phases: string[];
}

/** Fly a scenario in automated mode, reproducing App.pilotInput() for auto runs. */
function fly(id: string): RunResult {
  const sc = scenarioById(id);
  const sim = new Simulation();
  applyScenario(sim, sc);
  const s0 = sim.snapshot();
  const base: PilotInput = { ...NEUTRAL_INPUT, throttleL: s0.input.throttle, throttleR: s0.input.throttle, gearDown: sc.ic.gearDown || sc.ic.onGround, wheelBrake: 0 };
  const mem: Record<string, number> = {};
  const r: Omit<RunResult, 'final'> = {
    sim, maxAlt: -Infinity, minAlt: Infinity, maxNz: -Infinity, minNz: Infinity, maxAlpha: -Infinity, maxMach: 0, maxBank: 0, touchdownSink: NaN, stalled: false, phases: [],
  };
  const n = Math.round(sc.duration / sim.dt);
  for (let i = 0; i < n && !sim.halted; i++) {
    const s = sim.snapshot();
    let inp: PilotInput;
    if (sc.script) {
      const { phase, ...rest } = sc.script({ t: s.t, s, sim, mem, base });
      if (phase && r.phases[r.phases.length - 1] !== phase) r.phases.push(phase);
      inp = { ...base, ...rest };
    } else {
      inp = { ...base, throttleL: s.input.throttleL, throttleR: s.input.throttleR };
    }
    sim.step(inp);
    const s2 = sim.snapshot();
    if (!s.weightOnWheels && s2.weightOnWheels && Number.isNaN(r.touchdownSink)) r.touchdownSink = -s.verticalSpeed;
    r.maxAlt = Math.max(r.maxAlt, s2.alt);
    r.minAlt = Math.min(r.minAlt, s2.alt);
    if (!s2.weightOnWheels) {
      r.maxNz = Math.max(r.maxNz, s2.nz);
      r.minNz = Math.min(r.minNz, s2.nz);
    }
    r.maxAlpha = Math.max(r.maxAlpha, s2.alpha * R2D);
    r.maxMach = Math.max(r.maxMach, s2.mach);
    if (Math.abs(s2.pitch * R2D) < 60) r.maxBank = Math.max(r.maxBank, Math.abs(s2.roll * R2D));
    if (s2.flags.stall) r.stalled = true;
  }
  return { ...r, final: sim.snapshot() };
}

describe('automated flight-test scenarios', () => {
  test('every automated scenario completes without a crash or numerical failure', () => {
    for (const sc of SCENARIOS.filter((x) => x.script || x.autopilot)) {
      const r = fly(sc.id);
      expect(r.sim.halted, `${sc.id}: ${r.sim.crashReason}`).toBe(false);
      expect(r.final.t).toBeGreaterThanOrEqual(sc.duration - 0.01);
    }
  });

  test('take-off: lift-off, climb-out and autopilot level-off at 3000 m', () => {
    const r = fly('takeoff');
    expect(r.phases).toContain('Rotation');
    expect(r.phases[r.phases.length - 1]).toMatch(/Level at 3000 m/);
    expect(Math.abs(r.final.alt - 3000)).toBeLessThan(30);
    expect(r.maxAlt).toBeLessThan(3100);
    expect(r.final.weightOnWheels).toBe(false);
    expect(r.final.surfaces.gear).toBeLessThan(0.01); // gear retracted
    expect(r.maxNz).toBeLessThan(3.5);
    expect(r.minNz).toBeGreaterThan(-1.5);
    expect(r.maxMach).toBeLessThan(0.9);
  });

  test('landing: glide path, soft touchdown and stop on the runway', () => {
    const r = fly('landing');
    expect(r.touchdownSink).toBeGreaterThan(0);
    expect(r.touchdownSink).toBeLessThan(3);
    expect(r.final.weightOnWheels).toBe(true);
    expect(r.final.groundSpeed).toBeLessThan(1);
    expect(r.final.posE).toBeGreaterThan(RUNWAY.thresholdE);
    expect(r.final.posE).toBeLessThan(RUNWAY.thresholdE + RUNWAY.length);
    expect(Math.abs(r.final.posN)).toBeLessThan(RUNWAY.width / 2);
  });

  test('straight-and-level: autopilot holds 5000 m and Mach 0.8', () => {
    const r = fly('cruise');
    expect(r.maxAlt - 5000).toBeLessThan(10);
    expect(5000 - r.minAlt).toBeLessThan(10);
    expect(Math.abs(r.final.mach - 0.8)).toBeLessThan(0.02);
  });

  test('climb and descent: captures 9000 m, descends and levels at 5000 m', () => {
    const r = fly('climb-descent');
    expect(r.maxAlt).toBeGreaterThan(8950);
    expect(r.maxAlt).toBeLessThan(9150);
    expect(Math.abs(r.final.alt - 5000)).toBeLessThan(100);
    expect(r.phases).toEqual(expect.arrayContaining(['MIL climb at 600 km/h', 'Idle descent at 600 km/h']));
    expect(r.minNz).toBeGreaterThan(-0.5);
    expect(r.maxNz).toBeLessThan(3);
  });

  test('turns: 60° and 75° banked level turns reach n ≈ 1/cosφ', () => {
    const r = fly('turns');
    expect(r.maxBank).toBeGreaterThan(70);
    expect(r.maxBank).toBeLessThan(85);
    expect(r.maxNz).toBeGreaterThan(3.4); // 1/cos 75° = 3.86
    expect(r.maxNz).toBeLessThan(4.6);
    expect(Math.abs(r.final.alt - 5000)).toBeLessThan(150);
  });

  test('speed changes: accelerates through the transonic range to Mach 1.7 and decelerates at idle', () => {
    const r = fly('acceleration');
    expect(r.maxMach).toBeGreaterThan(1.7);
    expect(r.final.mach).toBeLessThan(r.maxMach - 0.5);
    expect(Math.abs(r.final.alt - 11000)).toBeLessThan(30);
    expect(r.phases).toEqual(expect.arrayContaining(['Max AB acceleration', 'Idle deceleration']));
  });

  test('high-α demonstration: reaches the 70° research limit and recovers to level flight', () => {
    const r = fly('high-alpha');
    expect(r.maxAlpha).toBeGreaterThan(65);
    expect(r.maxAlpha).toBeLessThan(80);
    expect(r.final.alpha * R2D).toBeLessThan(15);
    expect(Math.abs(r.final.roll * R2D)).toBeLessThan(10);
    expect(r.phases[r.phases.length - 1]).toMatch(/level flight/);
  });

  test('stall and recovery: separated flow is reached and recovered', () => {
    const r = fly('stall');
    expect(r.stalled).toBe(true);
    expect(r.maxAlpha).toBeGreaterThan(30);
    expect(r.final.alpha * R2D).toBeLessThan(12);
    expect(r.final.stallBlend).toBeLessThan(0.1);
    expect(4000 - r.minAlt).toBeLessThan(2000); // altitude lost in the stall and recovery
  });

  test('turbulence: gusts are felt but the autopilot holds altitude and heading', () => {
    const r = fly('turbulence');
    expect(r.maxNz - r.minNz).toBeGreaterThan(0.3);
    expect(r.maxAlt - 1500).toBeLessThan(25);
    expect(1500 - r.minAlt).toBeLessThan(25);
    expect(Math.abs(r.final.heading * R2D - 90)).toBeLessThan(5);
  });

  test('automated runs are repeatable (bit-identical)', () => {
    const a = fly('high-alpha').final, b = fly('high-alpha').final;
    for (const k of ['posN', 'posE', 'alt', 'tas', 'alpha', 'pitch', 'roll', 'heading'] as const) expect(Object.is(a[k], b[k])).toBe(true);
  });
});
