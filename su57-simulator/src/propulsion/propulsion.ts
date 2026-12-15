/**
 * MODULE 5 — PROPULSION: twin-engine installation, fuel system and thrust vectoring.
 *
 * Two independent engines (individual levers, master switches and failures) fed from a single
 * internal fuel quantity with cross-feed. Each engine's thrust acts at its nozzle exit point and
 * along the nozzle axis, which can be vectored in pitch and yaw (rate- and position-limited).
 * The resulting force and moment about the CG follow from F = Σ T·d and M = Σ r × T·d.
 * The thrust-vectoring limits are ASSUMED (configurable) — real Su-57 TVC data is not public.
 */
import { KEY_POINTS } from '../aircraft/geometry';
import { MASS, PROPULSION } from '../aircraft/su57Data';
import { clamp, rateLimit, vCross, type Vec3 } from '../core/math';
import { Engine, type FlightCondition } from './engine';

const D2R = Math.PI / 180;
export const UNUSABLE_FUEL = 40; // kg [GENERIC]

export interface PropulsionCommand {
  leverL: number;
  leverR: number;
  masterL: boolean;
  masterR: boolean;
  tvcPitch: number; // commanded deflection, rad (+ nose-up)
  tvcYaw: number; // rad (+ nose-right)
}

export interface ForceMoment {
  force: Vec3;
  moment: Vec3;
}

export class PropulsionSystem {
  readonly engines: [Engine, Engine] = [new Engine('L'), new Engine('R')];
  fuelMass: number;
  readonly fuelCapacity = MASS.fuelMax.value;
  tvcEnabled = true;
  tvcMax = PROPULSION.tvcMax.value * D2R;
  tvcPitch = 0;
  tvcYaw = 0;
  /** Nozzle exit positions in body axes. */
  readonly nozzlePos: [Vec3, Vec3] = [KEY_POINTS.nozzleL, KEY_POINTS.nozzleR];

  constructor(fuelMass = MASS.fuelMax.value * 0.6) {
    this.fuelMass = clamp(fuelMass, 0, this.fuelCapacity);
  }

  get fuelAvailable(): boolean {
    return this.fuelMass > UNUSABLE_FUEL;
  }

  get totalFuelFlow(): number {
    return this.engines[0].fuelFlow + this.engines[1].fuelFlow;
  }

  get totalThrust(): number {
    return this.engines[0].thrust + this.engines[1].thrust;
  }

  setSteady(lever: number, fc: FlightCondition): void {
    for (const e of this.engines) e.setSteady(lever, fc);
    this.tvcPitch = 0;
    this.tvcYaw = 0;
  }

  step(dt: number, cmd: PropulsionCommand, fc: FlightCondition): void {
    const fuelOk = this.fuelAvailable;
    this.engines[0].step(dt, { lever: cmd.leverL, master: cmd.masterL }, fc, fuelOk);
    this.engines[1].step(dt, { lever: cmd.leverR, master: cmd.masterR }, fc, fuelOk);
    // Fuel burn (flow held constant over the step).
    this.fuelMass = Math.max(0, this.fuelMass - this.totalFuelFlow * dt);
    // Thrust-vector actuators.
    const lim = this.tvcEnabled ? this.tvcMax : 0;
    const rate = PROPULSION.tvcRate.value * D2R;
    this.tvcPitch = rateLimit(this.tvcPitch, clamp(cmd.tvcPitch, -lim, lim), rate, dt);
    this.tvcYaw = rateLimit(this.tvcYaw, clamp(cmd.tvcYaw, -lim, lim), rate, dt);
  }

  /** Unit thrust direction for the current nozzle deflection (body axes). */
  thrustDirection(): Vec3 {
    const cp = Math.cos(this.tvcPitch), sp = Math.sin(this.tvcPitch);
    const cy = Math.cos(this.tvcYaw), sy = Math.sin(this.tvcYaw);
    // Pitch + (nose-up): force on the tail points down (+z). Yaw + (nose-right): force points left (−y).
    return { x: cp * cy, y: -sy, z: sp * cy };
  }

  forceMoment(): ForceMoment {
    const d = this.thrustDirection();
    const force: Vec3 = { x: 0, y: 0, z: 0 };
    const moment: Vec3 = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 2; i++) {
      const T = this.engines[i].thrust;
      // Windmill drag acts along −x (not vectored).
      const f = T >= 0 ? { x: d.x * T, y: d.y * T, z: d.z * T } : { x: T, y: 0, z: 0 };
      const m = vCross(this.nozzlePos[i], f);
      force.x += f.x; force.y += f.y; force.z += f.z;
      moment.x += m.x; moment.y += m.y; moment.z += m.z;
    }
    return { force, moment };
  }
}
