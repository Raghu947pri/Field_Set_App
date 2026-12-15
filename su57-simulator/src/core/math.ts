/**
 * Minimal vector / quaternion / 3x3 matrix library used by the physics modules.
 * Conventions: see docs/ARCHITECTURE.md (body x-fwd y-right z-down, NED earth frame,
 * quaternion rotates body vectors into NED).
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Hamilton quaternion (w scalar part). Used as body→NED rotation. */
export interface Quat {
  w: number;
  x: number;
  y: number;
  z: number;
}

/** Row-major 3x3 matrix [m00 m01 m02 m10 m11 m12 m20 m21 m22]. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const vClone = (a: Vec3): Vec3 => ({ x: a.x, y: a.y, z: a.z });
export const vAdd = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const vSub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const vScale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const vAddScaled = (a: Vec3, b: Vec3, s: number): Vec3 => ({
  x: a.x + b.x * s,
  y: a.y + b.y * s,
  z: a.z + b.z * s,
});
export const vDot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const vCross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const vLen = (a: Vec3): number => Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
export const vNorm = (a: Vec3): Vec3 => {
  const l = vLen(a);
  return l > 1e-12 ? vScale(a, 1 / l) : { x: 0, y: 0, z: 0 };
};
export const vNeg = (a: Vec3): Vec3 => ({ x: -a.x, y: -a.y, z: -a.z });
export const vIsFinite = (a: Vec3): boolean =>
  Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z);

// ───────────────────────────── Quaternions ─────────────────────────────

export const quatIdentity = (): Quat => ({ w: 1, x: 0, y: 0, z: 0 });

export function qMul(a: Quat, b: Quat): Quat {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

export const qConj = (q: Quat): Quat => ({ w: q.w, x: -q.x, y: -q.y, z: -q.z });
export const qNorm = (q: Quat): number => Math.sqrt(q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z);

export function qNormalize(q: Quat): Quat {
  const n = qNorm(q);
  if (!(n > 1e-12)) return quatIdentity();
  const s = q.w < 0 ? -1 / n : 1 / n; // keep w >= 0 (same rotation, canonical sign)
  return { w: q.w * s, x: q.x * s, y: q.y * s, z: q.z * s };
}

/** Rotate a body-frame vector into NED: v_ned = q ⊗ v ⊗ q*. */
export function qRotate(q: Quat, v: Vec3): Vec3 {
  // Optimised form of q v q*.
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

/** Rotate an NED vector into the body frame: v_body = q* ⊗ v ⊗ q. */
export const qRotateInv = (q: Quat, v: Vec3): Vec3 => qRotate(qConj(q), v);

/** Quaternion from ZYX Euler angles (yaw ψ, pitch θ, roll φ) [rad]. */
export function qFromEuler(psi: number, theta: number, phi: number): Quat {
  const cy = Math.cos(psi / 2), sy = Math.sin(psi / 2);
  const cp = Math.cos(theta / 2), sp = Math.sin(theta / 2);
  const cr = Math.cos(phi / 2), sr = Math.sin(phi / 2);
  return qNormalize({
    w: cr * cp * cy + sr * sp * sy,
    x: sr * cp * cy - cr * sp * sy,
    y: cr * sp * cy + sr * cp * sy,
    z: cr * cp * sy - sr * sp * cy,
  });
}

export interface Euler {
  psi: number; // heading/yaw [rad], wrapped to [0, 2π)
  theta: number; // pitch [rad]
  phi: number; // roll [rad]
}

/** ZYX Euler angles from a body→NED quaternion. */
export function qToEuler(q: Quat): Euler {
  const phi = Math.atan2(2 * (q.w * q.x + q.y * q.z), 1 - 2 * (q.x * q.x + q.y * q.y));
  const s = 2 * (q.w * q.y - q.z * q.x);
  const theta = Math.asin(Math.max(-1, Math.min(1, s)));
  let psi = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
  if (psi < 0) psi += 2 * Math.PI;
  return { psi, theta, phi };
}

/** Quaternion kinematics q̇ = ½ q ⊗ (0, ω) with ω the body angular rate. */
export function qDerivative(q: Quat, w: Vec3): Quat {
  return {
    w: -0.5 * (q.x * w.x + q.y * w.y + q.z * w.z),
    x: 0.5 * (q.w * w.x + q.y * w.z - q.z * w.y),
    y: 0.5 * (q.w * w.y + q.z * w.x - q.x * w.z),
    z: 0.5 * (q.w * w.z + q.x * w.y - q.y * w.x),
  };
}

/** Direction cosine matrix body→NED from a quaternion. */
export function qToMat3(q: Quat): Mat3 {
  const { w, x, y, z } = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  ];
}

/** Axis-angle quaternion (axis need not be normalised). */
export function qFromAxisAngle(axis: Vec3, angle: number): Quat {
  const n = vNorm(axis);
  const s = Math.sin(angle / 2);
  return { w: Math.cos(angle / 2), x: n.x * s, y: n.y * s, z: n.z * s };
}

// ───────────────────────────── 3x3 matrices ─────────────────────────────

export function m3MulV(m: Mat3, v: Vec3): Vec3 {
  return {
    x: m[0] * v.x + m[1] * v.y + m[2] * v.z,
    y: m[3] * v.x + m[4] * v.y + m[5] * v.z,
    z: m[6] * v.x + m[7] * v.y + m[8] * v.z,
  };
}

export function m3Transpose(m: Mat3): Mat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

export function m3Mul(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}

export function m3Det(m: Mat3): number {
  return (
    m[0] * (m[4] * m[8] - m[5] * m[7]) -
    m[1] * (m[3] * m[8] - m[5] * m[6]) +
    m[2] * (m[3] * m[7] - m[4] * m[6])
  );
}

export function m3Inverse(m: Mat3): Mat3 {
  const d = m3Det(m);
  if (Math.abs(d) < 1e-300) throw new Error('Singular 3x3 matrix');
  const i = 1 / d;
  return [
    (m[4] * m[8] - m[5] * m[7]) * i,
    (m[2] * m[7] - m[1] * m[8]) * i,
    (m[1] * m[5] - m[2] * m[4]) * i,
    (m[5] * m[6] - m[3] * m[8]) * i,
    (m[0] * m[8] - m[2] * m[6]) * i,
    (m[2] * m[3] - m[0] * m[5]) * i,
    (m[3] * m[7] - m[4] * m[6]) * i,
    (m[1] * m[6] - m[0] * m[7]) * i,
    (m[0] * m[4] - m[1] * m[3]) * i,
  ];
}

/** Inertia tensor (body axes, symmetric aircraft: Ixy = Iyz = 0). */
export function inertiaTensor(Ixx: number, Iyy: number, Izz: number, Ixz: number): Mat3 {
  // Note the sign convention: products of inertia enter the tensor with a minus sign.
  return [Ixx, 0, -Ixz, 0, Iyy, 0, -Ixz, 0, Izz];
}

// ───────────────────────────── Scalars ─────────────────────────────

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const sign = (x: number): number => (x > 0 ? 1 : x < 0 ? -1 : 0);
export const sq = (x: number): number => x * x;

/** Wrap an angle to (-π, π]. */
export function wrapPi(a: number): number {
  let x = a % (2 * Math.PI);
  if (x <= -Math.PI) x += 2 * Math.PI;
  else if (x > Math.PI) x -= 2 * Math.PI;
  return x;
}

/** Wrap an angle to [0, 2π). */
export function wrap2Pi(a: number): number {
  let x = a % (2 * Math.PI);
  if (x < 0) x += 2 * Math.PI;
  return x;
}

/** C¹ smoothstep from 0 (x<=e0) to 1 (x>=e1). */
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** First-order lag, discretised exactly: y(t+dt) for input u held over dt. */
export function lagExact(y: number, u: number, tau: number, dt: number): number {
  if (tau <= 1e-9) return u;
  return u + (y - u) * Math.exp(-dt / tau);
}

/** Move y toward target with a maximum rate (units/s). */
export function rateLimit(y: number, target: number, maxRate: number, dt: number): number {
  const d = target - y;
  const m = maxRate * dt;
  return y + (d > m ? m : d < -m ? -m : d);
}
