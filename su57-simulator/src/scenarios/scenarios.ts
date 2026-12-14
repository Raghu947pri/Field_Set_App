/**
 * Repeatable flight-test scenarios.
 *
 * Each scenario defines an initial condition, environment, FCS configuration and (optionally)
 * an automated "test pilot" script. Scripts only produce pilot-type inputs (stick, pedals,
 * throttle, gear, brakes, autopilot selections) from the observed state — all motion is still
 * computed by the flight-dynamics model. Fixed physics step + seeded turbulence ⇒ every
 * automated run of a scenario is bit-for-bit repeatable.
 */
import { clamp, wrapPi } from '../core/math';
import type { EnvironmentConfig } from '../environment/environment';
import type { FcsConfig, PilotInput } from '../fcs/types';
import { DEFAULT_IC, type InitialCondition, type Simulation } from '../fdm/simulation';
import type { SimSnapshot } from '../fdm/snapshot';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const KMH = 1 / 3.6;

/** Runway 09/27: threshold of runway 09 at the origin, 3500 m long, centre line along +East. */
export const RUNWAY = { heading: 90, length: 3500, width: 45, thresholdE: 0, elevation: 0 };

export interface ScriptContext {
  t: number;
  s: SimSnapshot;
  sim: Simulation;
  mem: Record<string, number>;
  base: PilotInput;
}

export type ScenarioScript = (ctx: ScriptContext) => Partial<PilotInput> & { phase?: string };

export interface Scenario {
  id: string;
  name: string;
  category: 'Ground operations' | 'Performance & handling' | 'High-α research' | 'Environment' | 'Free flight';
  description: string;
  objectives: string[];
  /** Telemetry channels most relevant to the test (for the analysis view). */
  measured: string[];
  ic: InitialCondition;
  environment: Partial<EnvironmentConfig>;
  fcs: Partial<FcsConfig>;
  autopilot?: { altHold?: boolean; hdgHold?: boolean; spdHold?: boolean; altTarget?: number; hdgTarget?: number; spdTarget?: number };
  /** Suggested duration of the automated run, s. */
  duration: number;
  seed: number;
  script?: ScenarioScript;
}

// ───────────────────────────── Test-pilot helpers ─────────────────────────────

/** Stick command to reach a pitch attitude (CAS rate-command law underneath). */
function pitchToAttitude(s: SimSnapshot, thetaDeg: number): number {
  return clamp(0.08 * (thetaDeg - s.pitch * R2D) - 0.02 * s.qRate * R2D, -1, 1);
}
/** Stick command to track a flight-path angle. */
function pitchToGamma(s: SimSnapshot, gammaDeg: number): number {
  return clamp(0.12 * (gammaDeg - s.flightPath * R2D) - 0.03 * s.qRate * R2D, -1, 1);
}
/** Roll stick to reach a bank angle. */
function rollToBank(s: SimSnapshot, phiDeg: number): number {
  return clamp(0.035 * (phiDeg - s.roll * R2D) - 0.004 * s.p * R2D, -1, 1);
}
/** Bank command to fly a heading. */
function bankForHeading(s: SimSnapshot, hdgDeg: number, maxBank = 30): number {
  return clamp(2.0 * wrapPi(hdgDeg * D2R - s.heading) * R2D, -maxBank, maxBank);
}

// ───────────────────────────── Scenarios ─────────────────────────────

const ground = (o: Partial<InitialCondition> = {}): InitialCondition => ({
  ...DEFAULT_IC,
  onGround: true,
  posN: 0,
  posE: 120,
  headingDeg: RUNWAY.heading,
  gearDown: true,
  throttle: 0,
  fuelFraction: 0.6,
  ...o,
});

const air = (o: Partial<InitialCondition>): InitialCondition => ({ ...DEFAULT_IC, ...o });

export const SCENARIOS: Scenario[] = [
  {
    id: 'takeoff',
    name: 'Take-off and climb-out',
    category: 'Ground operations',
    description:
      'Afterburner take-off from runway 09: brake release at full afterburner, rotation at 270 km/h, lift-off, gear retraction above 30 m and a 15° climb to 1500 m, then MIL power.',
    objectives: ['Ground roll distance and lift-off speed', 'Rotation and lift-off attitude', 'Initial climb gradient and acceleration'],
    measured: ['cas', 'alt', 'pitch', 'alpha', 'nz', 'thrust_total'],
    ic: ground(),
    environment: { weather: 'clear', windSpeed: 0, turbulenceSigma: 0 },
    fcs: { mode: 'CAS', highAlphaMode: false, tvcEnabled: true },
    duration: 60,
    seed: 101,
    script: ({ t, s, mem }) => {
      const out: Partial<PilotInput> & { phase?: string } = { throttleL: 1, throttleR: 1, gearDown: true };
      if (t < 2.5) return { ...out, wheelBrake: 1, phase: 'Spool-up on brakes' };
      out.wheelBrake = 0;
      if (s.weightOnWheels && s.cas < 270 * KMH && !mem.rotated) return { ...out, stickPitch: 0, phase: 'Ground roll' };
      mem.rotated = 1;
      if (s.altAGL > 30 || mem.gearUp) {
        mem.gearUp = 1;
        out.gearDown = false;
      }
      if (s.weightOnWheels) {
        // Rotation: firm aft stick, eased off as the pitch attitude approaches 9°.
        return { ...out, stickPitch: clamp(0.7 + 0.12 * (9 - s.pitch * R2D) - 0.06 * s.qRate * R2D, -1, 1), phase: 'Rotation' };
      }
      const targetPitch = s.altAGL < 60 ? 12 : 15;
      if (s.alt > 1500 || mem.level) {
        mem.level = 1;
        return { ...out, gearDown: false, throttleL: 0.8, throttleR: 0.8, stickPitch: pitchToGamma(s, 0), stickRoll: rollToBank(s, 0), phase: 'Level-off, MIL power' };
      }
      return { ...out, stickPitch: pitchToAttitude(s, targetPitch), stickRoll: rollToBank(s, 0), phase: s.weightOnWheels ? 'Rotation' : 'Climb-out' };
    },
  },
  {
    id: 'landing',
    name: 'Approach and landing',
    category: 'Ground operations',
    description:
      'Straight-in approach to runway 09 from 10 km on a 3° glide path at 290 km/h with gear and flaps down, auto-throttle speed hold, flare from 12 m, touchdown, braking to a stop.',
    objectives: ['Glide-path tracking', 'Touchdown sink rate and attitude', 'Landing roll distance'],
    measured: ['alt', 'vs', 'cas', 'alpha', 'pitch', 'nz'],
    ic: air({ posN: 0, posE: -10000, alt: 10300 * Math.tan(3 * D2R) + 15, headingDeg: 90, tas: 290 * KMH, gammaDeg: -3, gearDown: true, fuelFraction: 0.3 }),
    environment: { weather: 'clear', windSpeed: 0, turbulenceSigma: 0 },
    fcs: { mode: 'CAS', highAlphaMode: false, tvcEnabled: true },
    autopilot: { spdHold: true, spdTarget: 285 * KMH },
    duration: 150,
    seed: 102,
    script: ({ s, sim, mem }) => {
      const aimE = 300;
      const out: Partial<PilotInput> & { phase?: string } = { gearDown: true };
      const lateral = rollToBank(s, clamp(bankForHeading(s, 90 - clamp(0.01 * s.posN, -8, 8), 10), -10, 10));
      if (s.weightOnWheels || mem.touchdown) {
        if (!mem.touchdown) mem.touchdown = s.t;
        sim.fcs.ap.spdHold = false;
        const nose = s.wheels.find((w) => w.id === 'nose')?.onGround;
        return { ...out, throttleL: 0, throttleR: 0, stickPitch: nose ? 0 : -0.15, stickRoll: 0, pedals: clamp(-0.02 * s.posN, -0.3, 0.3), wheelBrake: nose && s.t - mem.touchdown > 1.5 ? 1 : 0, airbrake: true, phase: 'Landing roll' };
      }
      if (s.altAGL < 12 || mem.flare) {
        mem.flare = 1;
        const vsCmd = -(0.1 * s.altAGL + 0.4);
        const lever = s.altAGL < 5 ? 0 : sim.snapshot().input.throttle;
        if (s.altAGL < 5) sim.fcs.ap.spdHold = false;
        return { ...out, throttleL: lever, throttleR: lever, stickPitch: clamp(0.25 * (vsCmd - s.verticalSpeed) - 0.03 * s.qRate * R2D, -1, 1), stickRoll: lateral, phase: 'Flare' };
      }
      const hGp = Math.max(0, (aimE - s.posE) * Math.tan(3 * D2R));
      const gammaCmd = -3 + clamp(0.25 * (hGp - s.altAGL), -2, 2);
      return { ...out, stickPitch: pitchToGamma(s, gammaCmd), stickRoll: lateral, phase: 'Glide path' };
    },
  },
  {
    id: 'cruise',
    name: 'Straight-and-level flight',
    category: 'Performance & handling',
    description: 'Trimmed level flight at 5000 m and Mach 0.8 with altitude, heading and speed hold engaged. Verifies trim, stability and cruise fuel flow.',
    objectives: ['Trim angle of attack and stabilator', 'Altitude and speed hold accuracy', 'Cruise L/D and fuel flow'],
    measured: ['alt', 'tas', 'alpha', 'l_over_d', 'ff_l', 'ff_r'],
    ic: air({ posE: -20000, alt: 5000, tas: 0.8 * 320.5, headingDeg: 90 }),
    environment: { weather: 'clear', windSpeed: 0, turbulenceSigma: 0 },
    fcs: { mode: 'CAS', highAlphaMode: false },
    autopilot: { altHold: true, hdgHold: true, spdHold: true, altTarget: 5000, hdgTarget: 90 * D2R, spdTarget: 0 },
    duration: 90,
    seed: 103,
  },
  {
    id: 'climb-descent',
    name: 'Climb and descent',
    category: 'Performance & handling',
    description: 'MIL-power climb from 2000 m to 9000 m at constant 600 km/h CAS (speed held with pitch), then an idle-power descent at the same speed back to 4000 m.',
    objectives: ['Rate of climb at MIL vs altitude', 'Descent gradient at idle', 'Energy-height rate'],
    measured: ['alt', 'vs', 'cas', 'mach', 'thrust_total', 'gamma'],
    ic: air({ posE: -30000, alt: 2000, tas: 640 * KMH, headingDeg: 90 }),
    environment: { weather: 'clear' },
    fcs: { mode: 'CAS' },
    duration: 240,
    seed: 104,
    script: ({ s, mem }) => {
      const climbing = !mem.descend && s.alt < 9000;
      if (!climbing) mem.descend = 1;
      if (mem.descend && s.alt < 4000) mem.done = 1;
      const casT = 600 * KMH;
      // Speed-on-pitch: too fast → pitch up.
      const gammaCmd = mem.done ? 0 : clamp((s.flightPath * R2D) + 0.25 * (s.cas - casT), -25, 35);
      const lever = mem.done ? 0.45 : climbing ? 0.8 : 0;
      return {
        throttleL: lever,
        throttleR: lever,
        gearDown: false,
        stickPitch: pitchToGamma(s, gammaCmd),
        stickRoll: rollToBank(s, bankForHeading(s, 90)),
        phase: mem.done ? 'Level-off' : climbing ? 'MIL climb at 600 km/h' : 'Idle descent at 600 km/h',
      };
    },
  },
  {
    id: 'turns',
    name: 'Turning manoeuvres',
    category: 'Performance & handling',
    description: 'Level turns at 5000 m and 750 km/h: 60° bank (2 g) right, reversal, then 75° bank (≈4 g) left, with auto-throttle holding speed.',
    objectives: ['Load factor vs bank angle (n = 1/cosφ)', 'Turn rate and radius', 'Altitude loss and speed bleed'],
    measured: ['roll', 'nz', 'alt', 'cas', 'heading', 'alpha'],
    ic: air({ posE: -20000, alt: 5000, tas: 750 * KMH * 1.3, headingDeg: 90 }),
    environment: { weather: 'clear' },
    fcs: { mode: 'CAS' },
    autopilot: { spdHold: true, spdTarget: 750 * KMH },
    duration: 75,
    seed: 105,
    script: ({ t, s, mem }) => {
      if (mem.h0 === undefined) mem.h0 = s.alt;
      const bank = t < 5 ? 0 : t < 30 ? 60 : t < 37 ? 0 : t < 65 ? -75 : 0;
      const phase = t < 5 ? 'Wings level' : t < 30 ? '60° right turn' : t < 37 ? 'Reversal' : t < 65 ? '75° left turn' : 'Roll-out';
      // Altitude correction through a small flight-path command.
      const gammaCmd = clamp(0.02 * (mem.h0 - s.alt), -3, 3);
      return { gearDown: false, stickRoll: rollToBank(s, bank), stickPitch: pitchToGamma(s, gammaCmd), phase };
    },
  },
  {
    id: 'acceleration',
    name: 'Speed changes (transonic acceleration)',
    category: 'Performance & handling',
    description: 'Level acceleration at 11 000 m from Mach 0.9 with full afterburner through the transonic drag rise to Mach 1.7, then deceleration at MIL (supercruise check) and idle.',
    objectives: ['Transonic drag rise (CD vs Mach)', 'Supersonic acceleration time', 'Whether MIL power sustains supersonic flight in this model'],
    measured: ['mach', 'cd', 'drag', 'thrust_total', 'egt_l', 'alt'],
    ic: air({ posE: -60000, alt: 11000, tas: 0.9 * 295.1, headingDeg: 90, fuelFraction: 0.8 }),
    environment: { weather: 'clear' },
    fcs: { mode: 'CAS' },
    autopilot: { altHold: true, hdgHold: true, altTarget: 11000, hdgTarget: 90 * D2R },
    duration: 240,
    seed: 106,
    script: ({ s, mem }) => {
      if (s.mach >= 1.7) mem.decel = 1;
      if (mem.decel && !mem.idle && s.mach < 1.15) mem.idle = 1;
      const lever = mem.idle ? 0.15 : mem.decel ? 0.8 : 1;
      return { gearDown: false, throttleL: lever, throttleR: lever, phase: mem.idle ? 'Idle deceleration' : mem.decel ? 'MIL (supercruise check)' : 'Max AB acceleration' };
    },
  },
  {
    id: 'high-alpha',
    name: 'High-angle-of-attack demonstration',
    category: 'High-α research',
    description:
      'High-α research mode (AoA limit 70°, thrust vectoring on). From 400 km/h at 4000 m the stick is pulled fully aft and held: the aircraft pitches through the vortex-lift and separated-flow regimes to the 70° limit, then the stick is released and the FCS recovers to normal AoA.',
    objectives: ['Lift and drag coefficient vs α across separation', 'Pitch-control power from TVC at low dynamic pressure', 'Automatic recovery when the stick is released'],
    measured: ['alpha', 'cl', 'cd', 'q', 'tvc_pitch', 'cas'],
    ic: air({ posE: -10000, alt: 4000, tas: 400 * KMH * 1.22, headingDeg: 90 }),
    environment: { weather: 'clear' },
    fcs: { mode: 'CAS', highAlphaMode: true, tvcEnabled: true },
    duration: 40,
    seed: 107,
    script: ({ t }) => {
      const pull = t > 3 && t < 12;
      return { gearDown: false, throttleL: t > 2 ? 0.8 : 0.5, throttleR: t > 2 ? 0.8 : 0.5, stickPitch: pull ? 1 : 0, stickRoll: 0, phase: t < 3 ? 'Stabilise' : pull ? 'Full aft stick (α → 70°)' : 'Stick released — recovery' };
    },
  },
  {
    id: 'stall',
    name: 'Stall and recovery',
    category: 'High-α research',
    description:
      'SAS mode (no AoA limiter), idle power: altitude is held by progressively increasing back stick while the speed bleeds off until the flow separates (stall). Recovery: stick forward, MIL power, then level-off.',
    objectives: ['Stall angle of attack and CL max', 'Stall warning margin', 'Altitude lost in the recovery'],
    measured: ['alpha', 'cl', 'stall_blend', 'cas', 'alt', 'nz'],
    ic: air({ posE: -10000, alt: 4000, tas: 380 * KMH * 1.2, headingDeg: 90 }),
    environment: { weather: 'clear' },
    fcs: { mode: 'SAS', highAlphaMode: false, tvcEnabled: false },
    duration: 60,
    seed: 108,
    script: ({ t, s, mem }) => {
      if (mem.h0 === undefined) mem.h0 = s.alt;
      if (!mem.stalled && (s.stallBlend > 0.4 || s.alpha * R2D > 40)) mem.stalled = t;
      if (!mem.stalled) {
        mem.pull = clamp((mem.pull ?? 0) + 0.004 + 0.002 * (mem.h0 - s.alt), 0, 1);
        return { gearDown: false, throttleL: 0, throttleR: 0, stickPitch: mem.pull, stickRoll: rollToBank(s, 0) * 0.5, phase: 'Approach to stall (idle, holding altitude)' };
      }
      const dt = t - mem.stalled;
      if (dt < 3 || s.alpha * R2D > 12) return { gearDown: false, throttleL: 0.8, throttleR: 0.8, stickPitch: -0.6, stickRoll: 0, phase: 'Recovery: unload, MIL power' };
      return { gearDown: false, throttleL: 0.8, throttleR: 0.8, stickPitch: clamp(0.04 * (5 - s.flightPath * R2D) - 0.05 * s.qRate * R2D, -0.5, 0.5), stickRoll: rollToBank(s, 0) * 0.5, phase: 'Level-off' };
    },
  },
  {
    id: 'turbulence',
    name: 'Controlled turbulence test',
    category: 'Environment',
    description: 'Moderate Dryden turbulence (σw = 3 m/s, fixed seed) at 1500 m and 550 km/h with altitude, heading and speed hold. Measures gust response and hold accuracy; repeatable for a given seed.',
    objectives: ['Gust-induced load factor statistics', 'Altitude / heading hold deviation', 'Effect of turbulence intensity (re-run with other σ)'],
    measured: ['nz', 'gust_w', 'alt', 'alpha', 'heading'],
    ic: air({ posE: -20000, alt: 1500, tas: 550 * KMH * 1.08, headingDeg: 90 }),
    environment: { weather: 'turbulent', turbulenceSigma: 3, windSpeed: 8, windFromDeg: 250 },
    fcs: { mode: 'CAS' },
    autopilot: { altHold: true, hdgHold: true, spdHold: true, altTarget: 1500, hdgTarget: 90 * D2R, spdTarget: 550 * KMH },
    duration: 120,
    seed: 109,
  },
  {
    id: 'free-air',
    name: 'Free flight (airborne)',
    category: 'Free flight',
    description: 'Trimmed at 3000 m, 600 km/h, heading 090. No automated inputs — fly it yourself.',
    objectives: ['Manual handling evaluation'],
    measured: ['alt', 'cas', 'alpha', 'nz'],
    ic: air({ posE: -12000, alt: 3000, tas: 650 * KMH, headingDeg: 90 }),
    environment: { weather: 'clear' },
    fcs: { mode: 'CAS' },
    duration: 0,
    seed: 110,
  },
  {
    id: 'free-ground',
    name: 'Free flight (runway start)',
    category: 'Free flight',
    description: 'On runway 09, engines at idle, brakes released. Throttle up (R / F, T = MIL, Y = max AB), rotate at ≈270 km/h with ↓ / S.',
    objectives: ['Manual take-off and circuit'],
    measured: ['cas', 'alt', 'pitch', 'nz'],
    ic: ground(),
    environment: { weather: 'clear' },
    fcs: { mode: 'CAS' },
    duration: 0,
    seed: 111,
  },
];

export function scenarioById(id: string): Scenario {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0];
}

/** Apply a scenario to a simulation (environment, FCS, IC, autopilot). Returns the trim report. */
export function applyScenario(sim: Simulation, sc: Scenario, envOverride?: Partial<EnvironmentConfig>) {
  sim.env.setConfig({ ...sc.environment, ...(envOverride ?? {}), turbulenceSeed: sc.seed });
  Object.assign(sim.fcs.config, { mode: 'CAS', highAlphaMode: false, tvcEnabled: true }, sc.fcs);
  sim.fcs.ap = { altHold: false, hdgHold: false, spdHold: false, altTarget: sc.ic.alt, hdgTarget: sc.ic.headingDeg * D2R, spdTarget: 150 };
  const report = sim.reset(sc.ic, sc.seed);
  if (sc.autopilot) {
    const s = sim.snapshot();
    const ap = sc.autopilot;
    sim.fcs.ap.altHold = !!ap.altHold;
    sim.fcs.ap.hdgHold = !!ap.hdgHold;
    sim.fcs.ap.altTarget = ap.altTarget ?? s.alt;
    sim.fcs.ap.hdgTarget = ap.hdgTarget ?? s.heading;
    if (ap.spdHold) sim.fcs.engageAutothrottle(s.input.throttle, ap.spdTarget && ap.spdTarget > 0 ? ap.spdTarget : s.cas);
  }
  return report;
}
