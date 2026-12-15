/**
 * MODULE 3 — FLIGHT DYNAMICS: six-degree-of-freedom rigid-body equations of motion.
 *
 * Flat, non-rotating Earth (NED) — adequate for the local flight-test area; Earth rotation,
 * curvature and the transport rate are neglected [ASSUMED]. Body axes at the CG.
 *
 *   ṗ_NED = C_nb(q) · V_b                                  (navigation)
 *   V̇_b   = F_b / m − ω × V_b + C_bn · g_NED               (Newton's 2nd law in a rotating frame)
 *   q̇     = ½ q ⊗ (0, ω)                                    (quaternion kinematics)
 *   ω̇     = I⁻¹ (M_b − ω × (I ω))                           (Euler's rotational equations)
 *
 * F_b and M_b are the sum of aerodynamic, propulsive and landing-gear forces/moments about the
 * CG. Mass and inertia are held constant within a step (fuel burn is applied between steps; the
 * ṁ terms and İω are neglected — standard for aircraft simulation).
 */
import {
  inertiaTensor,
  m3Inverse,
  m3MulV,
  qDerivative,
  qNormalize,
  qRotate,
  qRotateInv,
  vCross,
  type Mat3,
  type Quat,
  type Vec3,
} from '../core/math';

export interface RigidState {
  pos: Vec3; // NED position, m
  vel: Vec3; // body-axis inertial velocity (u, v, w), m/s
  q: Quat; // body→NED attitude
  w: Vec3; // body angular rate (p, q, r), rad/s
}

export interface StateDerivative {
  dPos: Vec3;
  dVel: Vec3;
  dQ: Quat;
  dW: Vec3;
}

export interface MassProps {
  mass: number;
  I: Mat3;
  Iinv: Mat3;
}

export function makeMassProps(mass: number, Ixx: number, Iyy: number, Izz: number, Ixz: number): MassProps {
  const I = inertiaTensor(Ixx, Iyy, Izz, Ixz);
  return { mass, I, Iinv: m3Inverse(I) };
}

export interface ForcesAndMoments {
  force: Vec3; // body axes, N (excluding gravity)
  moment: Vec3; // body axes, N·m about CG
}

/** Equations of motion. `fm` must already include every non-gravitational force and moment. */
export function derivative(s: RigidState, fm: ForcesAndMoments, mp: MassProps, g: number): StateDerivative {
  const { vel, w } = s;
  const gBody = qRotateInv(s.q, { x: 0, y: 0, z: g });
  const wxv = vCross(w, vel);
  const dVel: Vec3 = {
    x: fm.force.x / mp.mass - wxv.x + gBody.x,
    y: fm.force.y / mp.mass - wxv.y + gBody.y,
    z: fm.force.z / mp.mass - wxv.z + gBody.z,
  };
  const Iw = m3MulV(mp.I, w);
  const gyro = vCross(w, Iw);
  const dW = m3MulV(mp.Iinv, {
    x: fm.moment.x - gyro.x,
    y: fm.moment.y - gyro.y,
    z: fm.moment.z - gyro.z,
  });
  return {
    dPos: qRotate(s.q, vel),
    dVel,
    dQ: qDerivative(s.q, w),
    dW,
  };
}

function addScaledState(s: RigidState, d: StateDerivative, h: number): RigidState {
  return {
    pos: { x: s.pos.x + d.dPos.x * h, y: s.pos.y + d.dPos.y * h, z: s.pos.z + d.dPos.z * h },
    vel: { x: s.vel.x + d.dVel.x * h, y: s.vel.y + d.dVel.y * h, z: s.vel.z + d.dVel.z * h },
    q: { w: s.q.w + d.dQ.w * h, x: s.q.x + d.dQ.x * h, y: s.q.y + d.dQ.y * h, z: s.q.z + d.dQ.z * h },
    w: { x: s.w.x + d.dW.x * h, y: s.w.y + d.dW.y * h, z: s.w.z + d.dW.z * h },
  };
}

export type DerivativeFn = (s: RigidState) => StateDerivative;

/**
 * Classical 4th-order Runge–Kutta step. The quaternion is re-normalised after the step
 * (the drift being O(h⁵) per step, this is a projection back onto the unit sphere).
 */
export function rk4Step(s: RigidState, f: DerivativeFn, h: number): { next: RigidState; k1: StateDerivative } {
  const k1 = f(s);
  const k2 = f(addScaledState(s, k1, h / 2));
  const k3 = f(addScaledState(s, k2, h / 2));
  const k4 = f(addScaledState(s, k3, h));
  const c = h / 6;
  const comb = (a: number, b: number, cc: number, d: number) => (a + 2 * b + 2 * cc + d) * c;
  const next: RigidState = {
    pos: {
      x: s.pos.x + comb(k1.dPos.x, k2.dPos.x, k3.dPos.x, k4.dPos.x),
      y: s.pos.y + comb(k1.dPos.y, k2.dPos.y, k3.dPos.y, k4.dPos.y),
      z: s.pos.z + comb(k1.dPos.z, k2.dPos.z, k3.dPos.z, k4.dPos.z),
    },
    vel: {
      x: s.vel.x + comb(k1.dVel.x, k2.dVel.x, k3.dVel.x, k4.dVel.x),
      y: s.vel.y + comb(k1.dVel.y, k2.dVel.y, k3.dVel.y, k4.dVel.y),
      z: s.vel.z + comb(k1.dVel.z, k2.dVel.z, k3.dVel.z, k4.dVel.z),
    },
    q: qNormalize({
      w: s.q.w + comb(k1.dQ.w, k2.dQ.w, k3.dQ.w, k4.dQ.w),
      x: s.q.x + comb(k1.dQ.x, k2.dQ.x, k3.dQ.x, k4.dQ.x),
      y: s.q.y + comb(k1.dQ.y, k2.dQ.y, k3.dQ.y, k4.dQ.y),
      z: s.q.z + comb(k1.dQ.z, k2.dQ.z, k3.dQ.z, k4.dQ.z),
    }),
    w: {
      x: s.w.x + comb(k1.dW.x, k2.dW.x, k3.dW.x, k4.dW.x),
      y: s.w.y + comb(k1.dW.y, k2.dW.y, k3.dW.y, k4.dW.y),
      z: s.w.z + comb(k1.dW.z, k2.dW.z, k3.dW.z, k4.dW.z),
    },
  };
  return { next, k1 };
}

/** Explicit Euler step (used only by the integrator-comparison validation). */
export function eulerStep(s: RigidState, f: DerivativeFn, h: number): RigidState {
  const d = f(s);
  const n = addScaledState(s, d, h);
  return { ...n, q: qNormalize(n.q) };
}

export function cloneState(s: RigidState): RigidState {
  return { pos: { ...s.pos }, vel: { ...s.vel }, q: { ...s.q }, w: { ...s.w } };
}

export function stateIsFinite(s: RigidState): boolean {
  const v = [s.pos.x, s.pos.y, s.pos.z, s.vel.x, s.vel.y, s.vel.z, s.q.w, s.q.x, s.q.y, s.q.z, s.w.x, s.w.y, s.w.z];
  return v.every(Number.isFinite);
}

/** Angular momentum in NED (for conservation checks): H = C_nb · (I ω). */
export function angularMomentumNED(s: RigidState, mp: MassProps): Vec3 {
  return qRotate(s.q, m3MulV(mp.I, s.w));
}

export function rotationalEnergy(s: RigidState, mp: MassProps): number {
  const Iw = m3MulV(mp.I, s.w);
  return 0.5 * (s.w.x * Iw.x + s.w.y * Iw.y + s.w.z * Iw.z);
}
