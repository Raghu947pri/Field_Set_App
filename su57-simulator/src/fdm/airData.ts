/**
 * MODULE 3 — FLIGHT DYNAMICS: air-data computations.
 * Calibrated airspeed from the compressible-flow pitot relations (subsonic isentropic and
 * Rayleigh supersonic pitot formula). No pitot-static position error is modelled, so IAS = CAS.
 */
import { A0_ISA, P0_ISA, RHO0_ISA } from '../core/constants';

/** Impact pressure q_c = P_t − P for free-stream Mach M and static pressure P (γ = 1.4). */
export function impactPressure(mach: number, P: number): number {
  if (mach < 1) return P * (Math.pow(1 + 0.2 * mach * mach, 3.5) - 1);
  // Rayleigh pitot formula (normal shock ahead of the probe).
  const m2 = mach * mach;
  return P * ((166.9216 * Math.pow(mach, 7)) / Math.pow(7 * m2 - 1, 2.5) - 1);
}

/** Calibrated airspeed (m/s) from impact pressure (standard sea-level reference). */
export function casFromImpactPressure(qc: number): number {
  const r = qc / P0_ISA + 1;
  if (r <= Math.pow(1.2, 3.5)) {
    return A0_ISA * Math.sqrt(5 * (Math.pow(r, 2 / 7) - 1));
  }
  // Supersonic CAS: solve r = 166.9216·m⁷ / (7m² − 1)^2.5 for m = CAS/a0 (Newton).
  let m = 1.2;
  for (let i = 0; i < 30; i++) {
    const g = (166.9216 * Math.pow(m, 7)) / Math.pow(7 * m * m - 1, 2.5) - r;
    const dg = 166.9216 * ((7 * Math.pow(m, 6)) / Math.pow(7 * m * m - 1, 2.5) - (35 * Math.pow(m, 8)) / Math.pow(7 * m * m - 1, 3.5));
    const step = g / dg;
    m -= step;
    if (Math.abs(step) < 1e-10) break;
  }
  return m * A0_ISA;
}

export function calibratedAirspeed(tas: number, a: number, P: number): number {
  if (tas <= 0) return 0;
  return casFromImpactPressure(impactPressure(tas / a, P));
}

export function equivalentAirspeed(tas: number, rho: number): number {
  return tas * Math.sqrt(rho / RHO0_ISA);
}

/** Inverse: TAS for a given CAS at (a, P) (Newton on the forward relation). */
export function tasFromCas(cas: number, a: number, P: number): number {
  let tas = cas;
  for (let i = 0; i < 40; i++) {
    const f = calibratedAirspeed(tas, a, P) - cas;
    const df = (calibratedAirspeed(tas + 0.01, a, P) - calibratedAirspeed(tas - 0.01, a, P)) / 0.02;
    const step = f / df;
    tas -= step;
    if (Math.abs(step) < 1e-6) break;
  }
  return tas;
}
