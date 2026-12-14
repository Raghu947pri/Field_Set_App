// International Standard Atmosphere (ISO 2533 / US Standard Atmosphere 1976,
// 0-86 km), with optional temperature deviation and density override.

export const R_AIR = 287.05287; // J/(kg K)
export const GAMMA = 1.4;
export const G0 = 9.80665;
export const R_EARTH = 6356766; // m, for geopotential altitude
export const SEA_LEVEL = { T: 288.15, p: 101325, rho: 1.225, a: 340.294 };

// Base geopotential altitude (m), lapse rate (K/m)
const LAYERS = [
  [0, -0.0065],
  [11000, 0],
  [20000, 0.001],
  [32000, 0.0028],
  [47000, 0],
  [51000, -0.0028],
  [71000, -0.002],
  [84852, 0],
];
const BASE = (() => {
  const out = [];
  let T = 288.15;
  let p = 101325;
  for (let i = 0; i < LAYERS.length; i++) {
    const [h, L] = LAYERS[i];
    out.push({ h, L, T, p });
    if (i + 1 < LAYERS.length) {
      const dh = LAYERS[i + 1][0] - h;
      if (L === 0) p *= Math.exp((-G0 * dh) / (R_AIR * T));
      else p *= Math.pow((T + L * dh) / T, -G0 / (R_AIR * L));
      T += L * dh;
    }
  }
  return out;
})();

export function geopotential(z) {
  return (R_EARTH * z) / (R_EARTH + z);
}

export function sutherland(T) {
  return (1.458e-6 * Math.pow(T, 1.5)) / (T + 110.4);
}

// Standard atmosphere at geometric altitude z (m).
export function isa(z) {
  const h = Math.min(Math.max(geopotential(z), -1000), 86000);
  let b = BASE[0];
  for (const l of BASE) if (h >= l.h) b = l;
  const dh = h - b.h;
  const T = b.T + b.L * dh;
  const p = b.L === 0 ? b.p * Math.exp((-G0 * dh) / (R_AIR * b.T)) : b.p * Math.pow(T / b.T, -G0 / (R_AIR * b.L));
  return { T, p, rho: p / (R_AIR * T) };
}

// Full flight state. Inputs: altitude (m), dT (K, ISA deviation),
// rho (kg/m^3, optional override), and either mach or tas (m/s).
export function flightState({ altitude = 0, dT = 0, rho: rhoOverride = null, mach = null, tas = null }) {
  const s = isa(altitude);
  const T = s.T + dT;
  let p = s.p;
  let rho = p / (R_AIR * T);
  if (rhoOverride && rhoOverride > 0) {
    rho = rhoOverride;
    p = rho * R_AIR * T;
  }
  const a = Math.sqrt(GAMMA * R_AIR * T);
  let M = mach;
  let V = tas;
  if (M == null && V == null) M = 0.6;
  if (M == null) M = V / a;
  else V = M * a;
  const mu = sutherland(T);
  const q = 0.5 * rho * V * V;
  const eas = V * Math.sqrt(rho / SEA_LEVEL.rho);
  // Calibrated airspeed from impact pressure (subsonic and Rayleigh pitot).
  let qc;
  if (M < 1) qc = p * (Math.pow(1 + 0.2 * M * M, 3.5) - 1);
  else qc = p * ((166.92158 * Math.pow(M, 7)) / Math.pow(7 * M * M - 1, 2.5) - 1);
  const p0 = SEA_LEVEL.p;
  const a0 = SEA_LEVEL.a;
  let cas = a0 * Math.sqrt(5 * (Math.pow(qc / p0 + 1, 2 / 7) - 1));
  if (cas > a0) {
    // supersonic CAS: iterate Rayleigh relation
    let Mc = cas / a0;
    for (let i = 0; i < 30; i++) Mc = 0.881285 * Math.sqrt((qc / p0 + 1) * Math.pow(1 - 1 / (7 * Mc * Mc), 2.5));
    cas = Mc * a0;
  }
  return {
    altitude,
    T,
    p,
    rho,
    a,
    mach: M,
    V,
    mu,
    nu: mu / rho,
    q,
    eas,
    cas,
    rePerM: (rho * V) / mu,
    isa: s,
    sigma: rho / SEA_LEVEL.rho,
  };
}
