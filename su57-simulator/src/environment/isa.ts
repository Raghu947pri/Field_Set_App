/**
 * MODULE 6 — ENVIRONMENT: International Standard Atmosphere.
 *
 * ISA / U.S. Standard Atmosphere 1976 (identical to ICAO ISA below 32 km), layers to 84.852 km
 * geopotential. Inputs are geometric altitude; it is converted to geopotential altitude
 * H = r0·h / (r0 + h).
 *
 * Non-standard days use the common "ISA + ΔT" convention: the pressure–altitude relation is kept
 * standard (P = P_ISA(H)) and the temperature is offset by ΔT; density follows from the ideal gas
 * law ρ = P / (R T). A sea-level pressure other than 101 325 Pa scales the pressure profile.
 * Viscosity from Sutherland's law.
 */
import {
  GAMMA_AIR,
  G0,
  P0_ISA,
  R_AIR,
  R_EARTH,
  RHO0_ISA,
  SUTHERLAND_BETA,
  SUTHERLAND_S,
  T0_ISA,
} from '../core/constants';

export interface AtmosphereState {
  h: number; // geometric altitude, m
  H: number; // geopotential altitude, m
  T: number; // static temperature, K
  P: number; // static pressure, Pa
  rho: number; // density, kg/m³
  a: number; // speed of sound, m/s
  mu: number; // dynamic viscosity, Pa·s
  nu: number; // kinematic viscosity, m²/s
  sigma: number; // density ratio ρ/ρ0
  delta: number; // pressure ratio P/P0
  theta: number; // temperature ratio T/T0
}

/** Layer table: base geopotential altitude [m], base temperature [K], lapse rate [K/m], base pressure [Pa]. */
export const ISA_LAYERS: ReadonlyArray<{ H: number; T: number; L: number; P: number }> = (() => {
  const defs = [
    { H: 0, L: -0.0065 },
    { H: 11000, L: 0.0 },
    { H: 20000, L: 0.001 },
    { H: 32000, L: 0.0028 },
    { H: 47000, L: 0.0 },
    { H: 51000, L: -0.0028 },
    { H: 71000, L: -0.002 },
    { H: 84852, L: 0 },
  ];
  const out: { H: number; T: number; L: number; P: number }[] = [];
  let T = T0_ISA;
  let P = P0_ISA;
  for (let i = 0; i < defs.length; i++) {
    out.push({ H: defs[i].H, T, L: defs[i].L, P });
    if (i + 1 < defs.length) {
      const dH = defs[i + 1].H - defs[i].H;
      const L = defs[i].L;
      if (L === 0) {
        P = P * Math.exp((-G0 * dH) / (R_AIR * T));
      } else {
        const T1 = T + L * dH;
        P = P * Math.pow(T / T1, G0 / (R_AIR * L));
        T = T1;
      }
    }
  }
  return out;
})();

export const geopotential = (h: number): number => (R_EARTH * h) / (R_EARTH + h);
export const geometric = (H: number): number => (R_EARTH * H) / (R_EARTH - H);

/** Standard temperature and pressure at geopotential altitude H. */
export function isaTP(H: number): { T: number; P: number } {
  const Hc = Math.max(-5000, Math.min(H, 84852));
  let i = ISA_LAYERS.length - 2;
  while (i > 0 && Hc < ISA_LAYERS[i].H) i--;
  const lay = ISA_LAYERS[i];
  const dH = Hc - lay.H;
  if (lay.L === 0) {
    return { T: lay.T, P: lay.P * Math.exp((-G0 * dH) / (R_AIR * lay.T)) };
  }
  const T = lay.T + lay.L * dH;
  return { T, P: lay.P * Math.pow(lay.T / T, G0 / (R_AIR * lay.L)) };
}

export function sutherlandViscosity(T: number): number {
  return (SUTHERLAND_BETA * Math.pow(T, 1.5)) / (T + SUTHERLAND_S);
}

export function speedOfSound(T: number): number {
  return Math.sqrt(GAMMA_AIR * R_AIR * T);
}

export interface AtmosphereOptions {
  deltaISA?: number; // K
  seaLevelPressure?: number; // Pa
}

export function atmosphere(h: number, opts: AtmosphereOptions = {}): AtmosphereState {
  const dT = opts.deltaISA ?? 0;
  const pScale = (opts.seaLevelPressure ?? P0_ISA) / P0_ISA;
  const H = geopotential(h);
  const std = isaTP(H);
  const T = Math.max(150, std.T + dT);
  const P = std.P * pScale;
  const rho = P / (R_AIR * T);
  const mu = sutherlandViscosity(T);
  return {
    h,
    H,
    T,
    P,
    rho,
    a: speedOfSound(T),
    mu,
    nu: mu / rho,
    sigma: rho / RHO0_ISA,
    delta: P / P0_ISA,
    theta: T / T0_ISA,
  };
}

/** Gravity vs geometric altitude (inverse-square law). */
export function gravity(h: number): number {
  const r = R_EARTH / (R_EARTH + h);
  return G0 * r * r;
}
