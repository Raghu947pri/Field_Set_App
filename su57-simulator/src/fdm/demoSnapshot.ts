/**
 * Synthetic SimSnapshot generator for developing/visually testing consumers (instruments,
 * plots, HUD) in isolation. NOT physics — values are smooth functions of time chosen to
 * exercise display ranges. Never used by the simulation itself.
 */
import type { EngineSnapshot, SimSnapshot } from './snapshot';
import { qFromEuler } from '../core/math';

const D2R = Math.PI / 180;

function engine(id: 'L' | 'R', t: number): EngineSnapshot {
  const thr = 0.55 + 0.45 * Math.sin(t * 0.21 + (id === 'L' ? 0 : 0.15));
  const ab = Math.max(0, (thr - 0.85) / 0.15);
  const n2 = 68 + 32 * Math.min(1, thr / 0.85);
  const dry = 88000 * Math.pow(n2 / 100, 7);
  return {
    id,
    running: true,
    failed: false,
    throttle: thr,
    n2,
    egtC: 380 + 400 * Math.pow(n2 / 100, 3),
    egtLimitC: 850,
    fuelFlow: 0.1 + 1.6 * thr + 3 * ab,
    thrust: dry + ab * 54000,
    thrustDry: dry,
    afterburner: ab,
    abLit: ab > 0,
    nozzle: 0.25 + 0.75 * ab,
    tvcPitch: 5 * D2R * Math.sin(t * 0.8),
    tvcYaw: 2 * D2R * Math.sin(t * 0.5),
    limiting: false,
    warnings: [],
  };
}

export function makeDemoSnapshot(t: number): SimSnapshot {
  const heading = ((t * 3) % 360) * D2R;
  const pitch = 8 * D2R * Math.sin(t * 0.3);
  const roll = 50 * D2R * Math.sin(t * 0.17);
  const tas = 220 + 80 * Math.sin(t * 0.05);
  const alt = 5000 + 2500 * Math.sin(t * 0.02);
  const a = 320.5;
  const engines: [EngineSnapshot, EngineSnapshot] = [engine('L', t), engine('R', t)];
  const alpha = (6 + 10 * Math.max(0, Math.sin(t * 0.25))) * D2R;
  const qbar = 0.5 * 0.736 * tas * tas;
  const CL = 0.25 + 1.0 * Math.max(0, Math.sin(t * 0.25));
  const CD = 0.02 + 0.15 * CL * CL;
  const mass = 25000 - t * 0.8;
  return {
    t,
    frame: Math.round(t * 240),
    posN: 3000 * Math.sin(t * 0.01),
    posE: 3000 * Math.cos(t * 0.01) - 3000,
    alt,
    altAGL: alt,
    q: qFromEuler(heading, pitch, roll),
    heading,
    pitch,
    roll,
    vN: tas * Math.cos(heading),
    vE: tas * Math.sin(heading),
    vD: -40 * Math.sin(t * 0.3),
    groundSpeed: tas,
    verticalSpeed: 40 * Math.sin(t * 0.3),
    track: heading,
    flightPath: Math.asin((40 * Math.sin(t * 0.3)) / tas),
    u: tas * Math.cos(alpha),
    v: 0,
    w: tas * Math.sin(alpha),
    tas,
    eas: tas * Math.sqrt(0.736 / 1.225),
    cas: tas * Math.sqrt(0.736 / 1.225) * 1.01,
    mach: tas / a,
    qbar,
    p: 20 * D2R * Math.cos(t * 0.17),
    qRate: 3 * D2R * Math.cos(t * 0.3),
    r: 2 * D2R * Math.sin(t * 0.1),
    alpha,
    beta: 1.5 * D2R * Math.sin(t * 0.4),
    alphaDot: 0,
    accelBody: { x: 1, y: 0, z: -9.81 },
    nx: 0.1,
    ny: 0.02,
    nz: 1 + 4 * Math.max(0, Math.sin(t * 0.25)),
    gPeakPos: 5,
    gPeakNeg: -0.5,
    CL,
    CD,
    CY: 0.01 * Math.sin(t * 0.4),
    Cl: 0.002 * Math.sin(t),
    Cm: 0.003 * Math.sin(t * 0.7),
    Cn: 0.001 * Math.sin(t * 0.9),
    lift: qbar * 78.8 * CL,
    drag: qbar * 78.8 * CD,
    sideForce: 0,
    liftToDrag: CL / CD,
    stallBlend: 0,
    forceAeroBody: { x: -qbar * 78.8 * CD, y: 0, z: -qbar * 78.8 * CL },
    forceThrustBody: { x: engines[0].thrust + engines[1].thrust, y: 0, z: 0 },
    forceGearBody: { x: 0, y: 0, z: 0 },
    forceGravityBody: { x: 0, y: 0, z: mass * 9.81 },
    momentBody: { x: 0, y: 0, z: 0 },
    reynolds: 0.736 * tas * 6.73 / 1.63e-5,
    engines,
    thrustTotal: engines[0].thrust + engines[1].thrust,
    fuelMass: Math.max(0, 7000 - t * 0.8),
    fuelCapacity: 10300,
    fuelFlowTotal: engines[0].fuelFlow + engines[1].fuelFlow,
    mass,
    weight: mass * 9.80665,
    atmos: { T: 255.7, P: 54020, rho: 0.736, a, mu: 1.63e-5, sigma: 0.601, deltaISA: 0, visibility: 30000 },
    windNED: { x: -5, y: 3, z: 0 },
    gustBody: { x: 0.5 * Math.sin(t * 1.3), y: 0.3 * Math.sin(t * 1.7), z: 0.6 * Math.sin(t * 2.1) },
    input: {
      stickPitch: 0.3 * Math.sin(t * 0.25),
      stickRoll: 0.4 * Math.sin(t * 0.17),
      pedals: 0.1 * Math.sin(t * 0.3),
      throttle: engines[0].throttle,
      throttleL: engines[0].throttle,
      throttleR: engines[1].throttle,
      wheelBrake: 0,
      airbrakeCmd: false,
      gearCmdDown: false,
      pitchTrim: 0,
    },
    surfaces: {
      stabL: -5 * D2R * Math.sin(t * 0.25) + 3 * D2R * Math.sin(t * 0.17),
      stabR: -5 * D2R * Math.sin(t * 0.25) - 3 * D2R * Math.sin(t * 0.17),
      aileronL: -10 * D2R * Math.sin(t * 0.17),
      aileronR: 10 * D2R * Math.sin(t * 0.17),
      flaperonL: -6 * D2R * Math.sin(t * 0.17),
      flaperonR: 6 * D2R * Math.sin(t * 0.17),
      finL: 4 * D2R * Math.sin(t * 0.3),
      finR: 4 * D2R * Math.sin(t * 0.3),
      levconL: 5 * D2R * Math.sin(t * 0.2),
      levconR: 5 * D2R * Math.sin(t * 0.2),
      lefL: 10 * D2R,
      lefR: 10 * D2R,
      airbrake: 0,
      gear: 0.5 + 0.5 * Math.sin(t * 0.1),
    },
    fcsMode: 'CAS',
    aoaLimit: 26 * D2R,
    gLimitPos: 9,
    gLimitNeg: -3,
    tvcEnabled: true,
    limiter: { aoa: false, g: false },
    autopilot: {
      altHold: false,
      hdgHold: false,
      spdHold: false,
      altTarget: 5000,
      hdgTarget: 0,
      spdTarget: 200,
      testInput: null,
    },
    wheels: [
      { id: 'nose', compression: 0, load: 0, onGround: false },
      { id: 'mainL', compression: 0, load: 0, onGround: false },
      { id: 'mainR', compression: 0, load: 0, onGround: false },
    ],
    weightOnWheels: false,
    flags: {
      onGround: false,
      stall: false,
      overspeed: false,
      overG: false,
      gearUnsafe: false,
      lowFuel: false,
      crashed: false,
    },
    warnings: [],
    crashReason: null,
  };
}
