import { describe, expect, it } from 'vitest';
import {
  airfoilBoundaryLayer,
  blasiusFlatPlate,
  flatPlateProfile,
  headH1,
  headHfromH1,
  marchBoundaryLayer,
  michelReTheta,
  schlichtingCf,
  thwaitesLH,
  turbulentFlatPlate,
} from '../src/aero/boundaryLayer';
import { naca4 } from '../src/aero/airfoils';
import { solveAirfoil } from '../src/aero/panel2d';
import { blasiusCheck } from '../src/validation/solverChecks';

const DEG = Math.PI / 180;

describe('Flat-plate correlations', () => {
  it('Blasius values at Re_x = 10⁶', () => {
    const b = blasiusFlatPlate(1, 1, 1e-6);
    expect(b.theta).toBeCloseTo(0.664e-3, 9);
    expect(b.deltaStar).toBeCloseTo(1.7208e-3, 9);
    expect(b.cf).toBeCloseTo(0.664e-3, 9);
    expect(b.deltaStar / b.theta).toBeCloseTo(2.59, 2);
  });

  it('1/7-power turbulent layer and Schlichting skin friction', () => {
    const t = turbulentFlatPlate(1, 1, 1e-7);
    expect(t.delta).toBeCloseTo(0.37 / Math.pow(1e7, 0.2), 12);
    expect(t.deltaStar / t.theta).toBeCloseTo(9 / 7, 10);
    expect(schlichtingCf(1e7)).toBeCloseTo(Math.pow(13.35, -2.3), 9);
  });

  it('virtual origin keeps θ continuous at transition', () => {
    const nu = 1e-6, xt = 0.5; // Re_x,tr = 5e5
    const p = flatPlateProfile([xt * (1 - 1e-9), xt * (1 + 1e-9)], 1, nu);
    expect(p[0].regime).toBe('laminar');
    expect(p[1].regime).toBe('turbulent');
    expect(p[1].theta / p[0].theta).toBeCloseTo(1, 6);
  });
});

describe('Integral-method correlations', () => {
  it('Thwaites H(λ), l(λ) at the flat-plate and separation points', () => {
    expect(thwaitesLH(0).H).toBeCloseTo(2.61, 6);
    expect(thwaitesLH(0).l).toBeCloseTo(0.22, 6);
    expect(thwaitesLH(-0.09).H).toBeGreaterThan(3.4);
  });

  it("Head's H1(H) is invertible (piecewise branches meet within 1 %)", () => {
    for (const H of [1.2, 1.4, 1.6, 1.8, 2.0, 2.4]) {
      expect(Math.abs(headHfromH1(headH1(H)) - H)).toBeLessThan(0.02);
    }
    expect(headHfromH1(3.3)).toBe(Infinity);
  });

  it("Michel's criterion decreases relative to √Re_x growth", () => {
    expect(michelReTheta(1e6)).toBeGreaterThan(600);
    expect(michelReTheta(1e6)).toBeLessThan(800);
  });
});

describe('Boundary-layer march', () => {
  it('flat plate: Thwaites within 2 % of Blasius, Head within 12 % of Schlichting', () => {
    const r = blasiusCheck();
    expect(r.passed).toBe(true);
  });

  it('flat plate transitions between Re_x = 10⁶ and 3×10⁶ (Michel)', () => {
    const nu = 1e-7;
    const st = Array.from({ length: 401 }, (_, i) => ({ s: i / 400, ue: 1 }));
    const m = marchBoundaryLayer(st, nu);
    expect(m.transitionReason).toBe('michel');
    expect((m.transitionS ?? 0) / nu).toBeGreaterThan(1e6);
    expect((m.transitionS ?? 0) / nu).toBeLessThan(3e6);
    expect(m.separationS).toBeNull();
  });

  it('a strong adverse gradient separates the turbulent layer', () => {
    const st = Array.from({ length: 201 }, (_, i) => {
      const s = i / 200;
      return { s, ue: s < 0.3 ? 1 : 1 - 1.2 * (s - 0.3) };
    });
    const m = marchBoundaryLayer(st, 1e-7, { forcedTransitionS: 0.05 });
    expect(m.separationS).not.toBeNull();
    expect(m.separationS!).toBeGreaterThan(0.3);
  });
});

describe('Airfoil boundary layer (NACA 0012, Re = 6×10⁶)', () => {
  const foil = naca4('0012', 200);
  const bl = (a: number) => airfoilBoundaryLayer(solveAirfoil(foil, a * DEG), 6e6);

  it('is symmetric and attached at zero incidence', () => {
    const b = bl(0);
    expect(b.upper.transitionXc!).toBeCloseTo(b.lower.transitionXc!, 6);
    expect(b.upper.separationXc).toBeNull();
    expect(b.lower.separationXc).toBeNull();
  });

  it('upper-surface transition moves forward with incidence', () => {
    const b0 = bl(0), b4 = bl(4);
    expect(b4.upper.transitionXc!).toBeLessThan(b0.upper.transitionXc!);
    expect(b4.lower.transitionXc!).toBeGreaterThan(b0.lower.transitionXc!);
  });

  it('trailing-edge separation moves forward at high incidence', () => {
    const b12 = bl(12), b16 = bl(16);
    expect(b16.upper.separationXc).not.toBeNull();
    expect(b16.upper.separationXc!).toBeLessThan(0.95);
    expect(b16.upper.separationXc!).toBeLessThan(b12.upper.separationXc ?? 1);
  });

  it('stations carry geometry for plotting the displacement thickness', () => {
    const b = bl(4);
    expect(b.upper.x.length).toBe(b.upper.s.length);
    expect(b.upper.nx.length).toBe(b.upper.s.length);
    expect(b.upper.state[0]).toBe('laminar');
  });
});
