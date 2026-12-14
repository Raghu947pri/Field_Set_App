/**
 * MODULE 6 — ENVIRONMENT: mean wind.
 *
 * The user specifies the surface wind (10 m above ground level) and its meteorological
 * direction (the direction it blows FROM, degrees true). Below 300 m AGL the speed follows the
 * neutral-stability logarithmic boundary-layer profile
 *     W(h) = W10 · ln(h / z0) / ln(10 / z0),   z0 = 0.05 m (short grass / runway)
 * and is held constant at W(300 m) above. Direction is constant with height (no Ekman veer).
 */
import type { Vec3 } from '../core/math';

export const WIND_Z0 = 0.05; // roughness length, m
export const WIND_REF_H = 10; // m
export const WIND_BL_TOP = 300; // m

export function windSpeedAt(w10: number, hAGL: number): number {
  if (w10 <= 0) return 0;
  const h = Math.min(Math.max(hAGL, 1), WIND_BL_TOP);
  return (w10 * Math.log(h / WIND_Z0)) / Math.log(WIND_REF_H / WIND_Z0);
}

/** Velocity of the air mass in NED (m/s) for a wind blowing FROM `fromDeg`. */
export function windVectorNED(w10: number, fromDeg: number, hAGL: number): Vec3 {
  const W = windSpeedAt(w10, hAGL);
  const dir = (fromDeg * Math.PI) / 180;
  return { x: -W * Math.cos(dir), y: -W * Math.sin(dir), z: 0 };
}
