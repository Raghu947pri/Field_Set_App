/**
 * MODULE 7 — FLIGHT CONTROL SYSTEM: shared types.
 */
import type { FcsMode } from '../fdm/snapshot';

/** Normalised pilot inputs, produced by the input manager (or by automated test inputs). */
export interface PilotInput {
  stickPitch: number; // -1..1, + aft (nose up)
  stickRoll: number; // -1..1, + right
  pedals: number; // -1..1, + right (nose right)
  throttleL: number; // 0..1
  throttleR: number; // 0..1
  wheelBrake: number; // 0..1
  airbrake: boolean;
  gearDown: boolean;
  pitchTrim: number; // trim rate command -1..1 (DIRECT/SAS)
  masterL: boolean;
  masterR: boolean;
}

export const NEUTRAL_INPUT: PilotInput = {
  stickPitch: 0,
  stickRoll: 0,
  pedals: 0,
  throttleL: 0,
  throttleR: 0,
  wheelBrake: 0,
  airbrake: false,
  gearDown: true,
  pitchTrim: 0,
  masterL: true,
  masterR: true,
};

export interface FcsConfig {
  mode: FcsMode;
  /** Normal-mode AoA limit, rad. */
  aoaLimit: number;
  /** High-α research mode: raises the AoA limit to `aoaLimitHigh`, reduces roll authority. */
  highAlphaMode: boolean;
  aoaLimitHigh: number;
  gMax: number;
  gMin: number;
  tvcEnabled: boolean;
  /** Maximum commanded roll rate, rad/s. */
  rollRateMax: number;
  /** Maximum commanded pitch rate, rad/s. */
  pitchRateMax: number;
  /** Gains of the NDI inner loops (desired-dynamics bandwidths). */
  gains: {
    kq: number; // 1/s
    kqi: number; // 1/s²
    kp: number;
    kpi: number;
    kr: number;
    kbeta: number;
    sasKq: number; // s (rad of δe per rad/s of q, at q̄_ref)
    sasKalpha: number; // rad/rad
    sasKp: number;
    sasKr: number;
  };
}

/** Values the FCS reads from the aircraft "sensors" (the true state; sensor errors not modelled). */
export interface FcsSensors {
  dt: number;
  t: number;
  alpha: number;
  beta: number;
  p: number;
  q: number;
  r: number;
  nz: number;
  ny: number;
  tas: number;
  cas: number;
  mach: number;
  qbar: number;
  theta: number;
  phi: number;
  psi: number;
  gamma: number;
  /** Unit gravity vector in body axes: (−sinθ, cosθ·sinφ, cosθ·cosφ) — singularity-free attitude info. */
  gravX: number;
  gravY: number;
  gravZ: number;
  alt: number;
  verticalSpeed: number;
  weightOnWheels: boolean;
  groundSpeed: number;
  thrustTotal: number;
  mass: number;
  Ixx: number;
  Iyy: number;
  Izz: number;
  Ixz: number;
}

/** Physical surface commands (rad) produced by the FCS mixer, before the actuators. */
export interface SurfaceCommands {
  stabL: number;
  stabR: number;
  aileronL: number;
  aileronR: number;
  flaperonL: number;
  flaperonR: number;
  finL: number;
  finR: number;
  levconL: number;
  levconR: number;
  lefL: number;
  lefR: number;
  airbrake: number; // 0..1 deployment command
  gear: number; // 0/1 command
  tvcPitch: number;
  tvcYaw: number;
}
