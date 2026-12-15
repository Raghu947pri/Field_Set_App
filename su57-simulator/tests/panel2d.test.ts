import { describe, expect, it } from 'vitest';
import { measureThickness, naca4, naca64ALike } from '../src/aero/airfoils';
import { karmanTsien, netSource, solveAirfoil } from '../src/aero/panel2d';
import { panelConvergence, panelVsThinAirfoil } from '../src/validation/solverChecks';

const DEG = Math.PI / 180;

describe('Airfoil coordinates', () => {
  it('NACA 0012 has 12 % thickness near 30 % chord and a closed trailing edge', () => {
    const f = naca4('0012', 160);
    expect(f.x.length).toBe(161);
    expect(f.x[0]).toBe(1);
    expect(f.x[f.x.length - 1]).toBe(1);
    expect(f.y[0]).toBeCloseTo(f.y[f.y.length - 1], 12);
    const m = measureThickness(f);
    expect(m.tc).toBeCloseTo(0.12, 3);
    expect(m.xAtMax).toBeGreaterThan(0.27);
    expect(m.xAtMax).toBeLessThan(0.33);
  });

  it('64A-like section has its maximum thickness at ≈ 40 % chord', () => {
    const m = measureThickness(naca64ALike(0.045, 200));
    expect(m.tc).toBeCloseTo(0.045, 4);
    expect(m.xAtMax).toBeGreaterThan(0.37);
    expect(m.xAtMax).toBeLessThan(0.43);
  });
});

describe('Hess–Smith panel method', () => {
  const foil = naca4('0012', 160);

  it('symmetric section at zero incidence: no lift, no moment', () => {
    const s = solveAirfoil(foil, 0);
    expect(Math.abs(s.clCirculation)).toBeLessThan(1e-9);
    expect(Math.abs(s.clPressure)).toBeLessThan(1e-9);
    expect(Math.abs(s.cm)).toBeLessThan(1e-9);
  });

  it('NACA 0012 at 5°: lift consistent between circulation and pressure integration', () => {
    const s = solveAirfoil(foil, 5 * DEG);
    const ref = 2 * Math.PI * Math.sin(5 * DEG) * (1 + 0.77 * 0.12);
    expect(Math.abs(s.clCirculation / ref - 1)).toBeLessThan(0.03);
    expect(Math.abs(s.clPressure / s.clCirculation - 1)).toBeLessThan(0.015);
    expect(Math.abs(s.cdPressure)).toBeLessThan(1e-3); // d'Alembert
    expect(Math.abs(netSource(s))).toBeLessThan(2e-3); // closed body: Σ q l → 0
  });

  it('stagnation point: Cp → 1, moves onto the lower surface at positive α', () => {
    const s = solveAirfoil(foil, 6 * DEG);
    expect(s.cp[s.stagnationIndex]).toBeGreaterThan(0.98);
    expect(s.yc[s.stagnationIndex]).toBeLessThan(0);
    expect(s.xc[s.stagnationIndex]).toBeLessThan(0.03);
  });

  it('lift slope matches thin-airfoil theory with thickness correction', () => {
    const a = solveAirfoil(foil, -2 * DEG).clCirculation;
    const b = solveAirfoil(foil, 2 * DEG).clCirculation;
    const slope = (b - a) / (4 * DEG);
    expect(slope / (2 * Math.PI * (1 + 0.77 * 0.12))).toBeCloseTo(1, 1);
  });

  it('cambered NACA 2412: zero-lift angle and quarter-chord moment', () => {
    const f = naca4('2412', 200);
    const c0 = solveAirfoil(f, 0), c4 = solveAirfoil(f, 4 * DEG);
    const aL0 = -c0.clCirculation / ((c4.clCirculation - c0.clCirculation) / (4 * DEG)) / DEG;
    expect(aL0).toBeGreaterThan(-2.4);
    expect(aL0).toBeLessThan(-1.8);
    expect(c0.cm).toBeLessThan(-0.04);
    expect(c0.cm).toBeGreaterThan(-0.07);
  });

  it('Kármán–Tsien correction raises lift by about the Prandtl–Glauert factor', () => {
    const s = solveAirfoil(foil, 2 * DEG, { mach: 0.5 });
    const ratio = s.clPressure / s.clCirculation;
    const pg = 1 / Math.sqrt(1 - 0.25);
    expect(ratio).toBeGreaterThan(pg * 0.99);
    expect(ratio / pg).toBeLessThan(1.06);
    expect(karmanTsien(-0.5, 0)).toBe(-0.5);
    expect(karmanTsien(-0.5, 0.6)).toBeLessThan(-0.5 / Math.sqrt(1 - 0.36));
  });
});

describe('Panel-method validation checks', () => {
  it('converges with panel count (GCI)', () => {
    expect(panelConvergence().passed).toBe(true);
  });
  it('agrees with thin-airfoil theory', () => {
    expect(panelVsThinAirfoil().passed).toBe(true);
  });
});
