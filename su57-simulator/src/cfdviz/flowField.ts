/**
 * MODULE 9 — CFD VISUALISATION: flow-field computations (no rendering).
 *
 * Wraps the vortex-lattice solver (src/aero/vlm.ts): converts a SimSnapshot into a VLM state,
 * integrates streamlines through the potential-flow field and samples velocity on slice planes.
 * Everything here is an inviscid, linear lifting-surface solution: valid for attached flow at
 * small-to-moderate α and subsonic Mach (Prandtl–Glauert ≤ M 0.85). It is not Navier–Stokes CFD.
 */
import { buildSu57Lattice, totalVelocity, VlmSolver, type Deflections, type VlmResult } from '../aero/vlm';
import { naca64ALike } from '../aero/airfoils';
import { solveAirfoil, type AirfoilSolution } from '../aero/panel2d';
import { airfoilBoundaryLayer, type AirfoilBL } from '../aero/boundaryLayer';
import type { SimSnapshot } from '../fdm/snapshot';
import type { Vec3 } from '../core/math';
import { C_REF } from '../aircraft/geometry';

export interface Streamline {
  pts: Float32Array; // xyz body axes
  speed: Float32Array; // |V|/V∞ per point
  n: number;
}

export interface SliceField {
  nx: number;
  ny: number;
  /** |V|/V∞ (row-major, nx × ny). */
  speed: Float32Array;
  /** Normalised downwash/upwash (−w/V∞ in body axes) for the alternate display. */
  w: Float32Array;
  x0: number;
  x1: number;
  c0: number;
  c1: number;
}

export interface SectionAnalysis {
  eta: number;
  alphaEff: number; // rad
  cl: number;
  reynolds: number;
  airfoil: AirfoilSolution;
  bl: AirfoilBL;
}

export class FlowField {
  readonly solver: VlmSolver;
  result: VlmResult | null = null;
  private preparing = false;

  constructor() {
    this.solver = new VlmSolver(buildSu57Lattice());
  }

  /** Make sure the AIC factorisation for this Mach bucket exists (non-blocking). */
  ensurePrepared(mach: number): boolean {
    if (this.solver.isPrepared(mach)) return true;
    if (!this.preparing) {
      this.preparing = true;
      const yieldFn = () =>
        new Promise<void>((r) => {
          const sch = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
          if (sch?.yield) sch.yield().then(r);
          else setTimeout(r, 0);
        });
      this.solver.prepareAsync(mach, yieldFn, 12).finally(() => (this.preparing = false));
    }
    return false;
  }

  /** Solve the lattice for the snapshot's flight condition. Returns null while factorising. */
  solve(s: SimSnapshot): VlmResult | null {
    const mach = Math.min(s.mach, 0.85);
    if (!this.ensurePrepared(mach)) return this.result;
    const sf = s.surfaces;
    const deflections: Deflections = {
      levconL: sf.levconL, levconR: sf.levconR, stabL: sf.stabL, stabR: sf.stabR, finL: sf.finL, finR: sf.finR,
      aileronL: sf.aileronL, aileronR: sf.aileronR, flaperonL: sf.flaperonL, flaperonR: sf.flaperonR, lefL: sf.lefL, lefR: sf.lefR,
    };
    const V = Math.max(s.tas, 1);
    this.result = this.solver.solve({ alpha: s.alpha, beta: s.beta, mach, p: s.p, q: s.qRate, r: s.r, V, deflections });
    return this.result;
  }

  /** Streamline through the relative-flow field, RK2 with a fixed arc-length step. */
  streamline(seed: Vec3, res: VlmResult, ds = 0.6, maxLen = 90, lumped = true): Streamline {
    const nMax = Math.ceil(maxLen / ds) + 1;
    const pts = new Float32Array(nMax * 3);
    const speed = new Float32Array(nMax);
    let p = { ...seed };
    let n = 0;
    for (; n < nMax; n++) {
      const v1 = totalVelocity(p, res, { lumped });
      const s1 = Math.hypot(v1.x, v1.y, v1.z);
      pts[n * 3] = p.x; pts[n * 3 + 1] = p.y; pts[n * 3 + 2] = p.z;
      speed[n] = s1;
      if (s1 < 1e-6 || p.x < -45 || Math.abs(p.y) > 30 || Math.abs(p.z) > 25) { n++; break; }
      const mid = { x: p.x + (v1.x / s1) * ds * 0.5, y: p.y + (v1.y / s1) * ds * 0.5, z: p.z + (v1.z / s1) * ds * 0.5 };
      const v2 = totalVelocity(mid, res, { lumped });
      const s2 = Math.hypot(v2.x, v2.y, v2.z) || 1;
      p = { x: p.x + (v2.x / s2) * ds, y: p.y + (v2.y / s2) * ds, z: p.z + (v2.z / s2) * ds };
    }
    return { pts, speed, n };
  }

  /**
   * Velocity magnitude on a plane. `plane` 'xz' = vertical plane at y = c (spanwise station),
   * 'xy' = horizontal plane at z = c. Coordinates in body axes.
   */
  slice(res: VlmResult, plane: 'xz' | 'xy', c: number, nx = 72, ny = 36, x0 = -16, x1 = 16, c0 = -6, c1 = 6): SliceField {
    const speed = new Float32Array(nx * ny);
    const w = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      const b = c0 + ((c1 - c0) * (j + 0.5)) / ny;
      for (let i = 0; i < nx; i++) {
        const a = x0 + ((x1 - x0) * (i + 0.5)) / nx;
        const p = plane === 'xz' ? { x: a, y: c, z: b } : { x: a, y: b, z: c };
        const v = totalVelocity(p, res, { lumped: true, coreRadius: 0.35 });
        speed[j * nx + i] = Math.hypot(v.x, v.y, v.z);
        w[j * nx + i] = -v.z;
      }
    }
    return { nx, ny, speed, w, x0, x1, c0, c1 };
  }

  /**
   * 2-D section analysis at a spanwise station of the right wing: effective angle of attack from
   * the VLM section lift (thin-airfoil relation α_eff = cl / 2π), then the panel method and the
   * integral boundary layer on an assumed 4.5 %-thick symmetric section.
   */
  section(res: VlmResult, s: SimSnapshot, eta = 0.5): SectionAnalysis | null {
    const load = res.spanLoad.find((l) => l.surfaceId === 'wing_R');
    if (!load || load.eta.length === 0) return null;
    let k = 0;
    for (let i = 0; i < load.eta.length; i++) if (Math.abs(load.eta[i] - eta) < Math.abs(load.eta[k] - eta)) k = i;
    const cl = load.cl[k];
    const alphaEff = Math.max(-0.35, Math.min(0.35, (cl * res.pgFactor) / (2 * Math.PI)));
    const chord = load.chord[k] || C_REF;
    const reynolds = (s.atmos.rho * Math.max(s.tas, 1) * chord) / s.atmos.mu;
    const airfoil = solveAirfoil(this.airfoil, alphaEff, { mach: Math.min(s.mach, 0.8) });
    const bl = airfoilBoundaryLayer(airfoil, Math.max(reynolds, 1e4));
    return { eta: load.eta[k], alphaEff, cl, reynolds, airfoil, bl };
  }

  private readonly airfoil = naca64ALike(0.045, 140);
}
