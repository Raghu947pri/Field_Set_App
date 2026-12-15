/**
 * Conversions between the physics frames (NED earth, body axes) and the Three.js world
 * frame (x = East, y = Up, z = South). See docs/ARCHITECTURE.md.
 */
import * as THREE from 'three';
import type { Quat, Vec3 } from '../core/math';

/** Rotation taking NED vectors into Three.js world vectors: three = (E, −D, −N). */
const M_THREE_FROM_NED = new THREE.Matrix4().set(
  0, 1, 0, 0,
  0, 0, -1, 0,
  -1, 0, 0, 0,
  0, 0, 0, 1,
);
export const Q_THREE_FROM_NED = new THREE.Quaternion().setFromRotationMatrix(M_THREE_FROM_NED);

export function nedToThree(n: number, e: number, d: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(e, -d, -n);
}

export function vecNedToThree(v: Vec3, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(v.y, -v.z, -v.x);
}

/** Body-frame vector expressed as a Three.js vector in the aircraft's local (mesh) space. */
export function bodyToLocal(v: Vec3, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(v.x, v.y, v.z);
}

/** Three.js quaternion for an object authored in body axes with attitude q (body→NED). */
export function attitudeToThree(q: Quat, out = new THREE.Quaternion()): THREE.Quaternion {
  const qb = new THREE.Quaternion(q.x, q.y, q.z, q.w);
  return out.copy(Q_THREE_FROM_NED).multiply(qb);
}
