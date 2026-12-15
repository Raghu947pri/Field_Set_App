/**
 * MODULE 7 — FLIGHT CONTROL SYSTEM: actuator models.
 * Each surface: position limits, rate limit and a first-order servo lag (GENERIC values),
 * discretised exactly for the lag and then rate-limited. Gear and air-brake are slow
 * rate-limited deployments.
 */
import { ALL_MOVING_LIMITS, CONTROL_SURFACES } from '../aircraft/geometry';
import { ACTUATORS } from '../aircraft/su57Data';
import { clamp, lagExact, rateLimit } from '../core/math';
import type { AeroControls } from '../aero/aeroModel';
import type { SurfaceCommands } from './types';

const D2R = Math.PI / 180;

interface ServoSpec {
  min: number;
  max: number;
  rate: number; // rad/s
  tau: number; // s
}

const lim = (id: string) => CONTROL_SURFACES.find((c) => c.id === id)!;

export const SERVO: Record<keyof Omit<AeroControls, 'airbrake' | 'gear'>, ServoSpec> = {
  stabL: { min: ALL_MOVING_LIMITS.stab.min, max: ALL_MOVING_LIMITS.stab.max, rate: ACTUATORS.stabRate.value * D2R, tau: ACTUATORS.servoTau.value },
  stabR: { min: ALL_MOVING_LIMITS.stab.min, max: ALL_MOVING_LIMITS.stab.max, rate: ACTUATORS.stabRate.value * D2R, tau: ACTUATORS.servoTau.value },
  aileronL: { min: lim('aileron_L').min, max: lim('aileron_L').max, rate: ACTUATORS.ailRate.value * D2R, tau: ACTUATORS.servoTau.value },
  aileronR: { min: lim('aileron_R').min, max: lim('aileron_R').max, rate: ACTUATORS.ailRate.value * D2R, tau: ACTUATORS.servoTau.value },
  flaperonL: { min: lim('flaperon_L').min, max: lim('flaperon_L').max, rate: ACTUATORS.ailRate.value * D2R, tau: ACTUATORS.servoTau.value },
  flaperonR: { min: lim('flaperon_R').min, max: lim('flaperon_R').max, rate: ACTUATORS.ailRate.value * D2R, tau: ACTUATORS.servoTau.value },
  finL: { min: ALL_MOVING_LIMITS.fin.min, max: ALL_MOVING_LIMITS.fin.max, rate: ACTUATORS.finRate.value * D2R, tau: ACTUATORS.servoTau.value },
  finR: { min: ALL_MOVING_LIMITS.fin.min, max: ALL_MOVING_LIMITS.fin.max, rate: ACTUATORS.finRate.value * D2R, tau: ACTUATORS.servoTau.value },
  levconL: { min: ALL_MOVING_LIMITS.levcon.min, max: ALL_MOVING_LIMITS.levcon.max, rate: ACTUATORS.levconRate.value * D2R, tau: 0.06 },
  levconR: { min: ALL_MOVING_LIMITS.levcon.min, max: ALL_MOVING_LIMITS.levcon.max, rate: ACTUATORS.levconRate.value * D2R, tau: 0.06 },
  lefL: { min: lim('lef_L').min, max: lim('lef_L').max, rate: ACTUATORS.lefRate.value * D2R, tau: 0.06 },
  lefR: { min: lim('lef_R').min, max: lim('lef_R').max, rate: ACTUATORS.lefRate.value * D2R, tau: 0.06 },
};

export type SurfaceKey = keyof typeof SERVO;
export const SURFACE_KEYS = Object.keys(SERVO) as SurfaceKey[];

export class ActuatorSet {
  /** Actual positions (rad / fractions), i.e. what the aerodynamics sees. */
  pos: AeroControls;

  constructor(initial?: Partial<AeroControls>) {
    this.pos = {
      stabL: 0,
      stabR: 0,
      aileronL: 0,
      aileronR: 0,
      flaperonL: 0,
      flaperonR: 0,
      finL: 0,
      finR: 0,
      levconL: 0,
      levconR: 0,
      lefL: 0,
      lefR: 0,
      airbrake: 0,
      gear: 1,
      ...initial,
    };
  }

  /** Jump directly to the (limited) commanded positions — used when initialising a trimmed state. */
  setImmediate(cmd: SurfaceCommands): void {
    for (const k of SURFACE_KEYS) {
      const s = SERVO[k];
      this.pos[k] = clamp(cmd[k], s.min, s.max);
    }
    this.pos.airbrake = clamp(cmd.airbrake, 0, 1);
    this.pos.gear = cmd.gear >= 0.5 ? 1 : 0;
  }

  step(dt: number, cmd: SurfaceCommands): void {
    for (const k of SURFACE_KEYS) {
      const s = SERVO[k];
      const target = clamp(cmd[k], s.min, s.max);
      const lagged = lagExact(this.pos[k], target, s.tau, dt);
      this.pos[k] = clamp(rateLimit(this.pos[k], lagged, s.rate, dt), s.min, s.max);
    }
    this.pos.airbrake = rateLimit(this.pos.airbrake, clamp(cmd.airbrake, 0, 1), 1 / ACTUATORS.airbrakeTime.value, dt);
    this.pos.gear = rateLimit(this.pos.gear, cmd.gear >= 0.5 ? 1 : 0, 1 / ACTUATORS.gearTime.value, dt);
  }
}
