// Plan coordinates (metres; x east, y north, z up; origin at the site's south-west corner)
// map to three.js world space (Y up) with the campus centred on the origin:
//   X = x - cx,  Y = z,  Z = -(y - cy)
import * as THREE from 'three';

export const CENTER = { x: 750, y: 500 };

export function setCenter(x: number, y: number): void {
  CENTER.x = x;
  CENTER.y = y;
}

export function toWorld(x: number, y: number, z = 0): THREE.Vector3 {
  return new THREE.Vector3(x - CENTER.x, z, -(y - CENTER.y));
}

export function setWorld(v: THREE.Vector3, x: number, y: number, z = 0): THREE.Vector3 {
  return v.set(x - CENTER.x, z, -(y - CENTER.y));
}

/** Box centred on a plan rectangle, from z0 up to z0+h. */
export function boxFromRect(rect: [number, number, number, number], z0: number, h: number, material: THREE.Material): THREE.Mesh {
  const [x0, y0, x1, y1] = rect;
  const geo = new THREE.BoxGeometry(x1 - x0, h, y1 - y0);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(toWorld((x0 + x1) / 2, (y0 + y1) / 2, z0 + h / 2));
  return mesh;
}

/** Set (or clear) local clipping planes on every material below ``root`` (section views). */
export function applyClipping(root: THREE.Object3D, planes: THREE.Plane[] | null): void {
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!m) return;
    for (const mat of Array.isArray(m) ? m : [m]) {
      if (mat.clippingPlanes === planes) continue;
      mat.clippingPlanes = planes;
      mat.needsUpdate = true;
    }
  });
}
