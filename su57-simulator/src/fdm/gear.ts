/**
 * MODULE 3 — FLIGHT DYNAMICS: landing-gear / ground-contact model.
 *
 * Each leg is a spring–damper strut acting along the body z axis with a stiff bump-stop beyond
 * its stroke, and a tyre with saturating friction:
 *   strut   F_s = k·δ + c·δ̇   (δ ≥ 0, no tension)
 *   rolling F_x = −(μ_roll + μ_brake·b)·N·tanh(v_x / v_ref)
 *   lateral F_y = −μ_side·N·tanh(v_y / v_ref)
 * The tanh regularisation (v_ref = 0.05 m/s) replaces the stick–slip discontinuity with a very
 * stiff viscous region (parked creep < 1 cm/s under idle thrust) that is stable for the RK4 step.
 * Nose-wheel steering follows the pedals, scheduled with ground speed. With the gear retracted,
 * belly/wing contact points produce sliding friction and a crash is flagged.
 * Friction coefficients are GENERIC (dry concrete).
 */
import { GEAR, KEY_POINTS, PLANFORMS, designToBody, type GearLegDef } from '../aircraft/geometry';
import { clamp, qRotate, qRotateInv, vCross, type Quat, type Vec3 } from '../core/math';
import type { RigidState } from './rigidBody';

const D2R = Math.PI / 180;
export const MU_ROLL = 0.02;
export const MU_BRAKE = 0.55;
export const MU_SIDE = 0.65;
export const V_REF = 0.05;

export interface GearCommand {
  position: number; // 0 up .. 1 down (actual, from the gear actuator)
  brakeL: number; // 0..1
  brakeR: number; // 0..1
  steering: number; // nose-wheel angle, rad (+ = nose right)
}

export interface WheelState {
  id: GearLegDef['id'];
  compression: number;
  load: number;
  onGround: boolean;
}

export interface GearResult {
  force: Vec3; // body axes
  moment: Vec3;
  wheels: WheelState[];
  anyContact: boolean;
  bellyContact: boolean;
  maxSinkRate: number; // m/s, largest downward contact-point velocity among touching points
}

/** Hard points that touch the ground if the gear is up or the aircraft is in an unusual attitude. */
export const STRUCTURE_POINTS: { id: string; p: Vec3 }[] = [
  { id: 'nose', p: designToBody(1.0, 0, -0.55) },
  { id: 'belly_fwd', p: designToBody(7.5, 0, -1.0) },
  { id: 'nacelle_L', p: designToBody(13.0, -1.55, -1.15) },
  { id: 'nacelle_R', p: designToBody(13.0, 1.55, -1.15) },
  { id: 'nozzle_L', p: { ...KEY_POINTS.nozzleL, z: KEY_POINTS.nozzleL.z + 0.45 } },
  { id: 'nozzle_R', p: { ...KEY_POINTS.nozzleR, z: KEY_POINTS.nozzleR.z + 0.45 } },
  { id: 'tail', p: KEY_POINTS.tailStingTip },
  ...PLANFORMS.filter((s) => s.id.startsWith('wing') || s.id.startsWith('stab') || s.id.startsWith('fin')).flatMap((s) => [
    { id: `${s.id}_tipLE`, p: s.tipLE },
    { id: `${s.id}_tipTE`, p: s.tipTE },
  ]),
];

/** Height of a body-frame point above the ground plane (terrain elevation hT, m MSL). */
export function pointHeight(s: RigidState, p: Vec3, hT = 0): number {
  const r = qRotate(s.q, p);
  return -(s.pos.z + r.z) - hT;
}

/** Velocity of a body-fixed point in NED. */
function pointVelocityNED(s: RigidState, p: Vec3): Vec3 {
  const vb = vCross(s.w, p);
  return qRotate(s.q, { x: s.vel.x + vb.x, y: s.vel.y + vb.y, z: s.vel.z + vb.z });
}

function addFM(acc: { force: Vec3; moment: Vec3 }, q: Quat, pBody: Vec3, fNED: Vec3): void {
  const fb = qRotateInv(q, fNED);
  const m = vCross(pBody, fb);
  acc.force.x += fb.x; acc.force.y += fb.y; acc.force.z += fb.z;
  acc.moment.x += m.x; acc.moment.y += m.y; acc.moment.z += m.z;
}

/**
 * Ground forces for the current state. Pure function of state and command (no hidden memory),
 * so it can be evaluated at every RK4 stage.
 */
export function gearForces(s: RigidState, cmd: GearCommand, hT = 0): GearResult {
  const acc = { force: { x: 0, y: 0, z: 0 }, moment: { x: 0, y: 0, z: 0 } };
  const wheels: WheelState[] = [];
  let anyContact = false;
  let bellyContact = false;
  let maxSink = 0;
  const strutAxisNED = qRotate(s.q, { x: 0, y: 0, z: 1 });
  const cosAxis = strutAxisNED.z; // alignment of the strut with the vertical
  const gearDown = cmd.position > 0.98;
  // Heading of the body x axis projected on the ground.
  const xb = qRotate(s.q, { x: 1, y: 0, z: 0 });
  const hdg = Math.atan2(xb.y, xb.x);

  for (const leg of GEAR) {
    const ext = gearDown ? 1 : 0;
    // A retracted (or moving) gear provides no support.
    const contact = leg.contact;
    const h = pointHeight(s, contact, hT);
    let compression = 0;
    let load = 0;
    let onGround = false;
    if (ext > 0 && h < 0 && cosAxis > 0.3) {
      compression = -h / cosAxis;
      const vC = pointVelocityNED(s, contact);
      const compRate = vC.z / cosAxis; // positive when compressing
      const k = leg.stiffness;
      const c = leg.damping;
      let Fs = k * compression + c * compRate;
      if (compression > leg.strokeMax) Fs += 12 * k * (compression - leg.strokeMax);
      Fs = Math.max(0, Fs);
      onGround = true;
      anyContact = true;
      if (vC.z > maxSink) maxSink = vC.z;
      const N = Fs * cosAxis; // vertical support force
      load = N;
      // Wheel rolling direction on the ground.
      const steer = leg.steerable ? cmd.steering : 0;
      const wh = hdg + steer;
      const t = { x: Math.cos(wh), y: Math.sin(wh), z: 0 };
      const n = { x: -Math.sin(wh), y: Math.cos(wh), z: 0 };
      const vt = vC.x * t.x + vC.y * t.y;
      const vn = vC.x * n.x + vC.y * n.y;
      const brake = leg.braked ? (leg.id === 'mainL' ? cmd.brakeL : cmd.brakeR) : 0;
      const mu = MU_ROLL + MU_BRAKE * clamp(brake, 0, 1);
      const Ft = -mu * N * Math.tanh(vt / V_REF);
      const Fn = -MU_SIDE * N * Math.tanh(vn / V_REF);
      // Strut force along the strut axis (compressing pushes the aircraft up = −axis).
      const fNED = {
        x: -Fs * strutAxisNED.x + Ft * t.x + Fn * n.x,
        y: -Fs * strutAxisNED.y + Ft * t.y + Fn * n.y,
        z: -Fs * strutAxisNED.z,
      };
      addFM(acc, s.q, contact, fNED);
    }
    wheels.push({ id: leg.id, compression, load, onGround });
  }

  // Structural hard points (belly, nacelles, wing tips, tail).
  for (const sp of STRUCTURE_POINTS) {
    const h = pointHeight(s, sp.p, hT);
    if (h < 0) {
      bellyContact = true;
      anyContact = true;
      const vC = pointVelocityNED(s, sp.p);
      if (vC.z > maxSink) maxSink = vC.z;
      const pen = -h;
      const N = Math.max(0, 4e6 * pen + 3e5 * vC.z);
      const vh = Math.hypot(vC.x, vC.y);
      const fr = vh > 1e-6 ? (0.5 * N * Math.tanh(vh / 0.2)) / vh : 0;
      addFM(acc, s.q, sp.p, { x: -fr * vC.x, y: -fr * vC.y, z: -N });
    }
  }

  return { force: acc.force, moment: acc.moment, wheels, anyContact, bellyContact, maxSinkRate: maxSink };
}

/** Nose-wheel steering schedule: ±30° at taxi speed, reducing to ±4° above 60 m/s [GENERIC]. */
export function steeringAngle(pedals: number, groundSpeed: number): number {
  const maxDeg = 30 - 26 * clamp((groundSpeed - 10) / 50, 0, 1);
  return clamp(pedals, -1, 1) * maxDeg * D2R;
}
