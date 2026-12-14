import { describe, expect, it } from 'vitest';
import {
  VlmSolver,
  buildSu57Lattice,
  inducedVelocity,
  totalVelocity,
  type Lattice,
} from '../src/aero/vlm';
import { planform, planformArea } from '../src/aircraft/geometry';
import {
  ellipticWing,
  gci3,
  vlmEllipticWing,
  vlmMeshConvergence,
  vlmVsDatcom,
  vlmVsHelmbold,
} from '../src/validation/solverChecks';

const DEG = Math.PI / 180;
const lattice: Lattice = buildSu57Lattice();
const solver = new VlmSolver(lattice);

describe('VLM lattice geometry', () => {
  it('builds the default Su-57 lattice with consistent panels', () => {
    expect(lattice.panels.length).toBe(440);
    expect(lattice.strips.length).toBe(86);
    for (const p of lattice.panels) {
      const n = Math.hypot(p.normal.x, p.normal.y, p.normal.z);
      expect(n).toBeCloseTo(1, 12);
      expect(p.area).toBeGreaterThan(0);
    }
  });

  it('panel areas add up to the planform areas', () => {
    for (const id of ['wing_R', 'levcon_L', 'stab_R', 'fin_L']) {
      const sum = lattice.panels.filter((p) => p.surfaceId === id).reduce((s, p) => s + p.area, 0);
      expect(sum).toBeCloseTo(planformArea(planform(id)), 6);
    }
  });

  it('is mirror-symmetric (left collocation points mirror the right ones)', () => {
    const right = lattice.panels.filter((p) => p.side === 'R');
    const left = lattice.panels.filter((p) => p.side === 'L');
    expect(left.length).toBe(right.length);
    for (const r of right) {
      const m = left.find(
        (l) =>
          Math.abs(l.collocation.x - r.collocation.x) < 1e-9 &&
          Math.abs(l.collocation.y + r.collocation.y) < 1e-9 &&
          Math.abs(l.collocation.z - r.collocation.z) < 1e-9,
      );
      expect(m).toBeDefined();
      // Mirrored normals: (nx, −ny, nz)
      expect(m!.normal.y).toBeCloseTo(-r.normal.y, 12);
      expect(m!.normal.z).toBeCloseTo(r.normal.z, 12);
    }
  });
});

describe('VLM solution — symmetry, linearity, signs', () => {
  it('symmetric flight produces no lateral-directional loads', () => {
    const r = solver.solve({ alpha: 5 * DEG, beta: 0, mach: 0.3 });
    expect(Math.abs(r.CY)).toBeLessThan(1e-10);
    expect(Math.abs(r.Cl)).toBeLessThan(1e-10);
    expect(Math.abs(r.Cn)).toBeLessThan(1e-10);
    expect(r.CL).toBeGreaterThan(0);
  });

  it('is linear in sin α and CDi ∝ CL²', () => {
    const a = solver.solve({ alpha: 2 * DEG, beta: 0, mach: 0.3 });
    const b = solver.solve({ alpha: 4 * DEG, beta: 0, mach: 0.3 });
    expect(b.CL / a.CL).toBeCloseTo(Math.sin(4 * DEG) / Math.sin(2 * DEG), 3);
    expect(a.CDi).toBeGreaterThan(0);
    expect(b.CDi / a.CDi / ((b.CL / a.CL) ** 2)).toBeCloseTo(1, 2);
  });

  it('an antisymmetric aileron deflection changes no symmetric quantity', () => {
    const base = solver.solve({ alpha: 3 * DEG, beta: 0, mach: 0.3 });
    const r = solver.solve({ alpha: 3 * DEG, beta: 0, mach: 0.3, deflections: { aileronL: 5 * DEG, aileronR: -5 * DEG } });
    expect(r.CL - base.CL).toBeCloseTo(0, 10);
    expect(r.Cm - base.Cm).toBeCloseTo(0, 10);
    expect(r.Cl).toBeGreaterThan(0); // right roll
  });

  it('stability and control derivatives have physically correct signs', () => {
    const d = solver.derivatives(0.3, 0);
    expect(d.CLa).toBeGreaterThan(2.6);
    expect(d.CLa).toBeLessThan(3.4);
    expect(d.CYb).toBeLessThan(0);
    expect(d.Cnb).toBeGreaterThan(0); // weathercock stability from the fins
    expect(d.Cmq).toBeLessThan(0); // pitch damping
    expect(d.Clp).toBeLessThan(0); // roll damping
    expect(d.Cnr).toBeLessThan(0); // yaw damping
    expect(d.CL_stab).toBeGreaterThan(0);
    expect(d.Cm_stab).toBeLessThan(0); // TE-down stabilator pitches nose down
    expect(d.Cl_aileron).toBeGreaterThan(0);
    expect(d.CY_fin).toBeGreaterThan(0); // TE-left fins push the tail right
    expect(d.Cn_fin).toBeLessThan(0); // … and yaw the nose left
    expect(solver.derivatives(0.3, 5 * DEG).Clb).toBeLessThan(0); // dihedral effect
  });

  it('applies Prandtl–Glauert compressibility and clamps above M 0.85', () => {
    const a0 = solver.derivatives(0, 0).CLa;
    const a6 = solver.derivatives(0.6, 0).CLa;
    expect(a6 / a0).toBeGreaterThan(1);
    expect(a6 / a0).toBeLessThan(1 / Math.sqrt(1 - 0.36));
    const r = solver.solve({ alpha: 2 * DEG, beta: 0, mach: 0.95 });
    expect(r.machClamped).toBe(true);
    expect(r.machBucket).toBeCloseTo(0.85, 12);
  });
});

describe('VLM performance', () => {
  it('prepares the default lattice in < 300 ms and solves a new state in < 2 ms', () => {
    const fresh = new VlmSolver(buildSu57Lattice());
    const t0 = performance.now();
    fresh.prepare(0.4);
    const prep = performance.now() - t0;
    expect(prep).toBeLessThan(300);
    const N = 200;
    const t1 = performance.now();
    for (let k = 0; k < N; k++) {
      fresh.solve({
        alpha: (1 + 0.01 * k) * DEG,
        beta: 0.3 * DEG,
        mach: 0.4,
        p: 0.2,
        q: 0.05,
        r: -0.03,
        V: 150,
        deflections: { stabL: 0.01, stabR: 0.02, finL: 0.01, finR: 0.01 },
      });
    }
    const per = (performance.now() - t1) / N;
    expect(per).toBeLessThan(2);
  });
});

describe('VLM induced velocity field', () => {
  const res = solver.solve({ alpha: 6 * DEG, beta: 0, mach: 0.3 });

  it('shows upwash ahead of and downwash behind the wing', () => {
    const ahead = inducedVelocity({ x: 6, y: 5, z: 0 }, res); // ahead of the wing LE
    const behind = inducedVelocity({ x: -9, y: 4, z: -0.5 }, res); // behind the TE, above the wake
    expect(ahead.z).toBeLessThan(0); // upwash (−z is up)
    expect(behind.z).toBeGreaterThan(0); // downwash
  });

  it('decays in the far field and is finite on a vortex line', () => {
    const far = inducedVelocity({ x: 2000, y: 0, z: 0 }, res);
    expect(Math.hypot(far.x, far.y, far.z)).toBeLessThan(1e-4);
    const p = lattice.panels[10];
    const on = inducedVelocity({ x: 0.5 * (p.boundA.x + p.boundB.x), y: 0.5 * (p.boundA.y + p.boundB.y), z: 0.5 * (p.boundA.z + p.boundB.z) }, res);
    expect(Number.isFinite(on.x) && Number.isFinite(on.y) && Number.isFinite(on.z)).toBe(true);
  });

  it('lumped and full evaluations agree away from the lattice', () => {
    const pt = { x: -25, y: 3, z: -2 };
    const full = inducedVelocity(pt, res);
    const lumped = inducedVelocity(pt, res, { lumped: true });
    expect(Math.abs(lumped.z - full.z)).toBeLessThan(0.1 * Math.abs(full.z));
  });

  it('total velocity tends to the free stream far upstream', () => {
    const v = totalVelocity({ x: 500, y: 0, z: 0 }, res);
    expect(v.x).toBeCloseTo(-Math.cos(6 * DEG), 3);
    expect(v.z).toBeCloseTo(-Math.sin(6 * DEG), 3);
  });
});

describe('VLM span loading', () => {
  it('an elliptic wing carries a nearly constant section cl', () => {
    const lat = ellipticWing(8, 32);
    const r = new VlmSolver(lat).solve({ alpha: 4 * DEG, beta: 0 });
    const cls: number[] = [];
    for (const sl of r.spanLoad) for (let i = 0; i < sl.cl.length; i++) if (Math.abs(sl.y[i]) < 0.8 * 4) cls.push(sl.cl[i]);
    const mean = cls.reduce((a, b) => a + b, 0) / cls.length;
    const sd = Math.sqrt(cls.reduce((a, b) => a + (b - mean) ** 2, 0) / cls.length);
    expect(sd / mean).toBeLessThan(0.05);
  });
});

describe('VLM validation against published theory', () => {
  it('Helmbold / Jones lift slopes (rectangular wings)', () => {
    const r = vlmVsHelmbold();
    expect(r.passed).toBe(true);
  });

  it('elliptic wing: Oswald e → 1, CLα vs lifting line', () => {
    const r = vlmElliptic();
    expect(r.passed).toBe(true);
  });

  it('reference trapezoid vs DATCOM (M = 0 … 0.8)', () => {
    expect(vlmVsDatcom().passed).toBe(true);
  });

  it('mesh convergence of the full lattice (GCI)', () => {
    const r = vlmMeshConvergence();
    expect(r.passed).toBe(true);
  });
});

function vlmElliptic() {
  return vlmEllipticWing();
}

describe('Grid convergence index', () => {
  it('recovers a known second-order sequence', () => {
    // φ(h) = 1 + h² sampled at h = 1, 2, 4 (fine → coarse)
    const g = gci3([1, 2, 4], [1 + 1, 1 + 4, 1 + 16]);
    expect(g.p).toBeCloseTo(2, 8);
    expect(g.phiExt).toBeCloseTo(1, 8);
  });
});
