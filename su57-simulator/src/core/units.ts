/** Display-only unit conversions. Internal computations are SI. */
export const MS_TO_KT = 1 / 0.514444;
export const MS_TO_KMH = 3.6;
export const M_TO_FT = 1 / 0.3048;
export const MS_TO_FPM = 196.850394;
export const N_TO_KN = 1e-3;
export const N_TO_LBF = 0.224809;
export const K_TO_C = (k: number): number => k - 273.15;
export const RAD_TO_DEG = 180 / Math.PI;
export const DEG_TO_RAD = Math.PI / 180;

export type SpeedUnit = 'kmh' | 'kt' | 'ms';
export type AltUnit = 'm' | 'ft';

export function speedIn(v: number, u: SpeedUnit): number {
  return u === 'kmh' ? v * MS_TO_KMH : u === 'kt' ? v * MS_TO_KT : v;
}
export function altIn(h: number, u: AltUnit): number {
  return u === 'ft' ? h * M_TO_FT : h;
}
export const speedLabel = (u: SpeedUnit): string => (u === 'kmh' ? 'km/h' : u === 'kt' ? 'kt' : 'm/s');
export const altLabel = (u: AltUnit): string => (u === 'ft' ? 'ft' : 'm');

/** Format a number with fixed decimals, using a true minus sign. */
export function fmt(x: number, decimals = 0): string {
  if (!Number.isFinite(x)) return '—';
  const s = x.toFixed(decimals);
  return s.startsWith('-') && Number(s) !== 0 ? '−' + s.slice(1) : s.replace(/^-/, '');
}
