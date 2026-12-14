/**
 * Validation checks for the aerodynamic analysis solvers (VLM, 2-D panel method, boundary layer).
 * Shared by the Vitest suite and the in-app validation panel. Each check returns a structured,
 * display-ready result; none of them mutates global state.
 */
import {
  CONVERGENCE_BASE_COUNTS,
  VlmSolver,
  buildLattice,
  buildSu57Lattice,
  mirrorPlanformLR,
  type Lattice,
  type LatticeSurfaceInput,
  type SurfaceFamily,
} from '../aero/vlm';
import { REFERENCE_TRAPEZOID, B_REF, type SurfacePlanform } from '../aircraft/geometry';
import { naca4 } from '../aero/airfoils';
import { netSource, solveAirfoil } from '../aero/panel2d';
import { blasiusFlatPlate, marchBoundaryLayer, schlichtingCf, flatPlateProfile } from '../aero/boundaryLayer';

const DEG = Math.PI / 180;

export interface CheckResult {
  id: string;
  title: string;
  method: string;
  reference: string;
  rows: Record<string, number | string>[];
  passed: boolean;
  summary: string;
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const r4 = (x: number): number => Math.round(x * 1e4) / 1e4;
const r6 = (x: number): number => Math.round(x * 1e6) / 1e6;
const pct = (x: number): number => Math.round(x * 1e4) / 1e2; // fraction → % with 2 decimals

// ───────────────────────────── Grid convergence (Celik et al. 2008) ─────────────────────────────

export interface GciResult {
  r21: number;
  r32: number;
  /** Observed order of accuracy. */
  p: number;
  /** Richardson-extrapolated value. */
  phiExt: number;
  /** Approximate relative error between the two finest solutions. */
  ea21: number;
  /** Extrapolated relative error of the finest solution. */
  eext21: number;
  /** Fine-grid convergence index (fraction, safety factor 1.25). */
  gciFine: number;
  oscillatory: boolean;
}

/**
 * Grid Convergence Index for three solutions on grids with representative sizes h1 < h2 < h3
 * (fine → coarse), following Celik, Ghia, Roache et al., J. Fluids Eng. 130 (2008) 078001 —
 * handles non-constant refinement ratios by fixed-point iteration on the observed order.
 */
export function gci3(h: [number, number, number], phi: [number, number, number], Fs = 1.25): GciResult {
  const [h1, h2, h3] = h;
  const [f1, f2, f3] = phi;
  const r21 = h2 / h1, r32 = h3 / h2;
  const e21 = f2 - f1, e32 = f3 - f2;
  const oscillatory = e21 * e32 < 0;
  if (e21 === 0 || e32 === 0) {
    return { r21, r32, p: NaN, phiExt: f1, ea21: 0, eext21: 0, gciFine: 0, oscillatory };
  }
  const s = Math.sign(e32 / e21);
  let p = Math.abs(Math.log(Math.abs(e32 / e21))) / Math.log(r21);
  for (let it = 0; it < 100; it++) {
    const q = Math.log((Math.pow(r21, p) - s) / (Math.pow(r32, p) - s));
    const pn = Math.abs(Math.log(Math.abs(e32 / e21)) + q) / Math.log(r21);
    if (!Number.isFinite(pn)) break;
    if (Math.abs(pn - p) < 1e-10) {
      p = pn;
      break;
    }
    p = pn;
  }
  const rp = Math.pow(r21, p);
  const phiExt = (rp * f1 - f2) / (rp - 1);
  const ea21 = Math.abs((f1 - f2) / f1);
  const eext21 = Math.abs((phiExt - f1) / phiExt);
  const gciFine = (Fs * ea21) / (rp - 1);
  return { r21, r32, p, phiExt, ea21, eext21, gciFine, oscillatory };
}

// ───────────────────────────── VLM checks ─────────────────────────────

export const CONVERGENCE_SCALES = [1, 1.5, 2.25, 3.375, 5.0625];

function scaledCounts(scale: number): Partial<Record<SurfaceFamily, [number, number]>> {
  const out: Partial<Record<SurfaceFamily, [number, number]>> = {};
  for (const [fam, [ns, nc]] of Object.entries(CONVERGENCE_BASE_COUNTS) as [SurfaceFamily, [number, number]][]) {
    out[fam] = fam === 'bodyOut' ? [1, Math.max(1, Math.round(nc * scale))] : [Math.max(1, Math.round(ns * scale)), Math.max(1, Math.round(nc * scale))];
  }
  return out;
}

interface ConvergenceLevel {
  scale: number;
  panels: number;
  h: number;
  CLa: number;
  Cma: number;
  K: number;
  ms: number;
}

function convergenceResult(levels: ConvergenceLevel[], mach: number): CheckResult {
  const n = levels.length;
  const fine = levels.slice(n - 3).reverse(); // finest first
  const h = fine.map((l) => l.h) as [number, number, number];
  const gCLa = gci3(h, fine.map((l) => l.CLa) as [number, number, number]);
  const gCma = gci3(h, fine.map((l) => l.Cma) as [number, number, number]);
  const gK = gci3(h, fine.map((l) => l.K) as [number, number, number]);
  const rows: Record<string, number | string>[] = levels.map((l, i) => ({
    level: i + 1,
    panels: l.panels,
    h_rel: r4(l.h / levels[0].h),
    CLa_per_rad: r4(l.CLa),
    Cma_per_rad: r4(l.Cma),
    K_CDi_over_CL2: r4(l.K),
    prepare_ms: Math.round(l.ms),
  }));
  rows.push({
    level: 'extrapolated',
    panels: '∞',
    h_rel: 0,
    CLa_per_rad: r4(gCLa.phiExt),
    Cma_per_rad: r4(gCma.phiExt),
    K_CDi_over_CL2: r4(gK.phiExt),
    prepare_ms: '',
  });
  rows.push({
    level: 'observed order p',
    panels: '',
    h_rel: '',
    CLa_per_rad: r4(gCLa.p),
    Cma_per_rad: r4(gCma.p),
    K_CDi_over_CL2: r4(gK.p),
    prepare_ms: '',
  });
  rows.push({
    level: 'GCI fine (%)',
    panels: '',
    h_rel: '',
    CLa_per_rad: pct(gCLa.gciFine),
    Cma_per_rad: pct(gCma.gciFine),
    K_CDi_over_CL2: pct(gK.gciFine),
    prepare_ms: '',
  });
  const passed = gCLa.gciFine < 0.02 && gCma.gciFine < 0.05 && Number.isFinite(gCLa.p);
  return {
    id: 'vlm-mesh-convergence',
    title: 'VLM mesh convergence — full Su-57 lattice',
    method: `Vortex lattice (wings, LEVCONs, stabilators, fins, centre-body carry-through), M = ${mach}, five systematically refined lattices (scale ×1 … ×${CONVERGENCE_SCALES[CONVERGENCE_SCALES.length - 1]}); h = N^−1/2.`,
    reference: 'Celik et al. (2008) GCI procedure, Fs = 1.25, finest three lattices. Pass: GCI(CLα) < 2 %, GCI(Cmα) < 5 %.',
    rows,
    passed,
    summary: `CLα = ${gCLa.phiExt.toFixed(3)} /rad extrapolated (finest ${levels[n - 1].CLa.toFixed(3)}), observed order ${gCLa.p.toFixed(2)}, GCI ${pct(gCLa.gciFine)} %; Cmα GCI ${pct(gCma.gciFine)} %.`,
  };
}

function convergenceLevel(scale: number, mach: number): { lat: Lattice; solver: VlmSolver } {
  const lat = buildSu57Lattice({ counts: scaledCounts(scale) });
  return { lat, solver: new VlmSolver(lat) };
}

export function vlmMeshConvergence(opts: { mach?: number; scales?: number[] } = {}): CheckResult {
  const mach = opts.mach ?? 0.3;
  const levels: ConvergenceLevel[] = [];
  for (const scale of opts.scales ?? CONVERGENCE_SCALES) {
    const { lat, solver } = convergenceLevel(scale, mach);
    const t0 = now();
    solver.prepare(mach);
    const ms = now() - t0;
    const d = solver.derivatives(mach, 0);
    levels.push({ scale, panels: lat.panels.length, h: 1 / Math.sqrt(lat.panels.length), CLa: d.CLa, Cma: d.Cma, K: d.K, ms });
  }
  return convergenceResult(levels, mach);
}

/** Non-blocking variant for the UI (yields inside the LU factorisations). */
export async function vlmMeshConvergenceAsync(
  yieldFn: () => Promise<void>,
  opts: { mach?: number; scales?: number[] } = {},
): Promise<CheckResult> {
  const mach = opts.mach ?? 0.3;
  const levels: ConvergenceLevel[] = [];
  for (const scale of opts.scales ?? CONVERGENCE_SCALES) {
    const { lat, solver } = convergenceLevel(scale, mach);
    const t0 = now();
    await solver.prepareAsync(mach, yieldFn);
    const ms = now() - t0;
    const d = solver.derivatives(mach, 0);
    levels.push({ scale, panels: lat.panels.length, h: 1 / Math.sqrt(lat.panels.length), CLa: d.CLa, Cma: d.Cma, K: d.K, ms });
    await yieldFn();
  }
  return convergenceResult(levels, mach);
}

/** Rectangular flat wing of unit chord and span = AR, quarter chord on the y axis. */
export function rectangularWing(AR: number, nSpan = 20, nChord = 6): Lattice {
  const b = AR;
  const R: SurfacePlanform = {
    id: 'rect_R', name: 'Rectangular wing (right)', side: 'R',
    rootLE: { x: 0.25, y: 0, z: 0 }, tipLE: { x: 0.25, y: b / 2, z: 0 },
    tipTE: { x: -0.75, y: b / 2, z: 0 }, rootTE: { x: -0.75, y: 0, z: 0 },
    thickness: 0, allMoving: false,
  };
  const L = mirrorPlanformLR(R, 'rect_L', 'Rectangular wing (left)');
  return buildLattice(
    [
      { planform: R, nSpan, nChord, spanSpacing: 'cosine' },
      { planform: L, nSpan, nChord, spanSpacing: 'cosine' },
    ],
    { S: b, b, c: 1 },
  );
}

export const helmbold = (A: number): number => (2 * Math.PI * A) / (2 + Math.sqrt(A * A + 4));
/** Lifting line with Jones' edge-velocity correction, E = semi-perimeter / span. */
export const jonesLiftingLine = (A: number, E: number): number => (2 * Math.PI * A) / (A * E + 2);

export function vlmVsHelmbold(): CheckResult {
  const rows: Record<string, number | string>[] = [];
  let maxHelm = 0, maxJones = 0;
  for (const A of [2, 4, 6, 8, 10]) {
    const s = new VlmSolver(rectangularWing(A));
    const CLa = s.derivatives(0, 0).CLa;
    const hb = helmbold(A);
    const jo = jonesLiftingLine(A, 1 + 1 / A); // rectangle: (b + c)/b
    const eH = CLa / hb - 1, eJ = CLa / jo - 1;
    maxHelm = Math.max(maxHelm, Math.abs(eH));
    maxJones = Math.max(maxJones, Math.abs(eJ));
    rows.push({ AR: A, CLa_VLM: r4(CLa), Helmbold: r4(hb), err_vs_Helmbold_pct: pct(eH), Jones_LL: r4(jo), err_vs_Jones_pct: pct(eJ) });
  }
  const passed = maxHelm <= 0.07 && maxJones <= 0.03;
  return {
    id: 'vlm-helmbold',
    title: 'VLM lift slope vs Helmbold — rectangular flat wings',
    method: 'Rectangular flat-plate wings AR 2–10, 20 cosine-spaced spanwise × 6 chordwise panels per side, M = 0.',
    reference:
      'Helmbold (1942) CLα = 2πA/(2 + √(A²+4)); Jones edge-corrected lifting line 2πA/(A·E + 2), E = 1 + 1/A. ' +
      'Helmbold is a closed-form approximation; converged lifting-surface solutions for rectangular planforms lie a few per cent below it. Pass: within 7 % of Helmbold and 3 % of Jones.',
    rows,
    passed,
    summary: `Max deviation ${pct(maxHelm)} % from Helmbold (VLM systematically lower), ${pct(maxJones)} % from the Jones edge-corrected lifting line.`,
  };
}

/** Elliptic planform (unswept quarter-chord line) built from N trapezoidal strips per side. */
export function ellipticWing(AR: number, N: number, nChord = 2, span = 8): Lattice {
  const b = span;
  const S = (b * b) / AR;
  const c0 = (4 * S) / (Math.PI * b);
  const chord = (y: number): number => c0 * Math.sqrt(Math.max(0, 1 - (2 * y / b) ** 2));
  const inputs: LatticeSurfaceInput[] = [];
  for (let k = 0; k < N; k++) {
    // Half-cosine spacing: clustered toward the tip.
    const y0 = (b / 2) * Math.sin((Math.PI * k) / (2 * N));
    const y1 = (b / 2) * Math.sin((Math.PI * (k + 1)) / (2 * N));
    const ca = chord(y0), cb = chord(y1);
    const R: SurfacePlanform = {
      id: `ell${k}_R`, name: 'Elliptic wing strip', side: 'R',
      rootLE: { x: ca / 4, y: y0, z: 0 }, tipLE: { x: cb / 4, y: y1, z: 0 },
      tipTE: { x: (-3 * cb) / 4, y: y1, z: 0 }, rootTE: { x: (-3 * ca) / 4, y: y0, z: 0 },
      thickness: 0, allMoving: false,
    };
    inputs.push({ planform: R, nSpan: 1, nChord, family: 'ellipse' });
    inputs.push({ planform: mirrorPlanformLR(R, `ell${k}_L`, 'Elliptic wing strip'), nSpan: 1, nChord, family: 'ellipse' });
  }
  return buildLattice(inputs, { S, b, c: S / b });
}

/** Ramanujan's perimeter of an ellipse with semi-axes a, b. */
function ellipsePerimeter(a: number, b: number): number {
  return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
}

export function vlmEllipticWing(): CheckResult {
  const A = 8;
  const Ns = [16, 32, 64];
  const rows: Record<string, number | string>[] = [];
  const res: { N: number; panels: number; CLa: number; e: number }[] = [];
  for (const N of Ns) {
    const lat = ellipticWing(A, N);
    const d = new VlmSolver(lat).derivatives(0, 0);
    res.push({ N, panels: lat.panels.length, CLa: d.CLa, e: d.e });
  }
  const span = 8, S = (span * span) / A, c0 = (4 * S) / (Math.PI * span);
  const E = ellipsePerimeter(span / 2, c0 / 2) / 2 / span;
  const LL = (2 * Math.PI * A) / (A + 2);
  const jo = jonesLiftingLine(A, E);
  const fine = [...res].reverse();
  const h = fine.map((r) => 1 / Math.sqrt(r.panels)) as [number, number, number];
  const gE = gci3(h, fine.map((r) => r.e) as [number, number, number]);
  const gC = gci3(h, fine.map((r) => r.CLa) as [number, number, number]);
  for (const r of res) {
    rows.push({ strips_per_side: r.N, panels: r.panels, CLa_VLM: r4(r.CLa), e_Trefftz: r4(r.e), CLa_lifting_line: r4(LL), CLa_Jones: r4(jo) });
  }
  rows.push({ strips_per_side: 'extrapolated', panels: '∞', CLa_VLM: r4(gC.phiExt), e_Trefftz: r4(gE.phiExt), CLa_lifting_line: r4(LL), CLa_Jones: r4(jo) });
  const last = res[res.length - 1];
  const passed =
    Math.abs(gE.phiExt - 1) < 0.01 &&
    Math.abs(last.e - 1) < 0.015 &&
    Math.abs(last.CLa / LL - 1) < 0.06 &&
    Math.abs(last.CLa / jo - 1) < 0.03;
  return {
    id: 'vlm-elliptic',
    title: 'VLM elliptic wing — span efficiency and lift slope',
    method: `Elliptic planform AR ${A}, unswept quarter-chord line, N = ${Ns.join('/')} tip-clustered strips per side × 2 chordwise panels; Trefftz-plane induced drag.`,
    reference:
      'Prandtl lifting line: e = 1, CLα = 2πA/(A+2); Jones edge correction lowers CLα by the semi-perimeter ratio. ' +
      'The midpoint Trefftz rule over-estimates e by O(1/N) on coarse lattices. Pass: extrapolated e within 1 % of 1, finest e within 1.5 %, CLα within 6 % of lifting line and 3 % of Jones.',
    rows,
    passed,
    summary: `e → ${gE.phiExt.toFixed(4)} (Richardson), finest ${last.e.toFixed(4)}; CLα ${last.CLa.toFixed(3)} vs lifting line ${LL.toFixed(3)} (${pct(last.CLa / LL - 1)} %) and Jones ${jo.toFixed(3)} (${pct(last.CLa / jo - 1)} %).`,
  };
}

/** DATCOM (Helmbold–Diederich) lift-curve slope with mid-chord sweep, κ = 1. */
export function datcomLiftSlope(A: number, mach: number, tanSweepHalfChord: number, kappa = 1): number {
  const b2 = 1 - mach * mach;
  return (2 * Math.PI * A) / (2 + Math.sqrt(((A * A * b2) / (kappa * kappa)) * (1 + (tanSweepHalfChord * tanSweepHalfChord) / b2) + 4));
}

export function referenceTrapezoidLattice(nSpan = 20, nChord = 8): Lattice {
  const T = REFERENCE_TRAPEZOID;
  const R: SurfacePlanform = {
    id: 'trap_R', name: 'Reference trapezoid (right)', side: 'R',
    rootLE: T.rootLE, tipLE: T.tipLE, tipTE: T.tipTE, rootTE: T.rootTE, thickness: 0, allMoving: false,
  };
  const L = mirrorPlanformLR(R, 'trap_L', 'Reference trapezoid (left)');
  const lam = T.taper;
  const mac = ((2 / 3) * T.rootChord * (1 + lam + lam * lam)) / (1 + lam);
  return buildLattice(
    [
      { planform: R, nSpan, nChord },
      { planform: L, nSpan, nChord },
    ],
    { S: T.area, b: B_REF, c: mac },
  );
}

export function vlmVsDatcom(): CheckResult {
  const T = REFERENCE_TRAPEZOID;
  const lat = referenceTrapezoidLattice();
  const solver = new VlmSolver(lat);
  const A = (B_REF * B_REF) / T.area;
  const xr = 0.5 * (T.rootLE.x + T.rootTE.x);
  const xt = 0.5 * (T.tipLE.x + T.tipTE.x);
  const tanHalf = (xr - xt) / (B_REF / 2);
  const rows: Record<string, number | string>[] = [];
  let worst = 0;
  for (const M of [0, 0.3, 0.6, 0.8]) {
    const CLa = solver.derivatives(M, 0).CLa;
    const dat = datcomLiftSlope(A, M, tanHalf);
    const err = CLa / dat - 1;
    worst = Math.max(worst, Math.abs(err));
    rows.push({ Mach: M, CLa_VLM: r4(CLa), CLa_DATCOM: r4(dat), err_pct: pct(err) });
  }
  return {
    id: 'vlm-datcom',
    title: 'VLM vs DATCOM — reference trapezoid lift slope',
    method: `Estimated Su-57 gross wing trapezoid (root ${T.rootChord.toFixed(2)} m, tip ${T.tipChord.toFixed(2)} m, A = ${A.toFixed(2)}, Λc/2 = ${(Math.atan(tanHalf) / DEG).toFixed(1)}°), 20×8 panels per side, Prandtl–Glauert.`,
    reference: 'USAF DATCOM §4.1.3.2 (Helmbold–Diederich): CLα = 2πA / (2 + √(A²β²(1 + tan²Λc/2/β²) + 4)), κ = 1. Pass: within 5 %.',
    rows,
    passed: worst < 0.05,
    summary: `Worst deviation ${pct(worst)} % over M = 0–0.8.`,
  };
}

// ───────────────────────────── Panel-method checks ─────────────────────────────

export function panelConvergence(): CheckResult {
  const Ns = [20, 40, 80, 160, 320];
  const rows: Record<string, number | string>[] = [];
  const cls: number[] = [];
  let cd320 = 0;
  for (const N of Ns) {
    const s = solveAirfoil(naca4('0012', N), 5 * DEG);
    cls.push(s.clCirculation);
    if (N === 320) cd320 = s.cdPressure;
    rows.push({ panels: N, Cl_circulation: r6(s.clCirculation), Cl_pressure: r6(s.clPressure), Cd_pressure: r6(s.cdPressure), net_source: r6(netSource(s)) });
  }
  const g = gci3([1 / 320, 1 / 160, 1 / 80], [cls[4], cls[3], cls[2]]);
  rows.push({ panels: 'extrapolated', Cl_circulation: r6(g.phiExt), Cl_pressure: '', Cd_pressure: 0, net_source: 0 });
  rows.push({ panels: 'order p / GCI %', Cl_circulation: `${g.p.toFixed(2)} / ${pct(g.gciFine)}`, Cl_pressure: '', Cd_pressure: '', net_source: '' });
  const passed = g.gciFine < 0.01 && Math.abs(cd320) < 1e-3;
  return {
    id: 'panel-convergence',
    title: 'Panel-method convergence — NACA 0012, α = 5°',
    method: 'Hess–Smith source + vortex panels, cosine spacing, N = 20…320; pressure drag should vanish (d’Alembert) and net source → 0 (closed body).',
    reference: 'Celik et al. (2008) GCI on N = 80/160/320. Pass: GCI < 1 %, |Cd_p| < 10⁻³ at N = 320.',
    rows,
    passed,
    summary: `Cl → ${g.phiExt.toFixed(4)} (order ${g.p.toFixed(2)}, GCI ${pct(g.gciFine)} %); Cd_p(320) = ${cd320.toExponential(2)}.`,
  };
}

export function panelVsThinAirfoil(): CheckResult {
  const rows: Record<string, number | string>[] = [];
  const foil = naca4('0012', 200);
  let worst = 0;
  for (const a of [-4, -2, 2, 4, 6, 8]) {
    const s = solveAirfoil(foil, a * DEG);
    const ref = 2 * Math.PI * Math.sin(a * DEG) * (1 + 0.77 * 0.12);
    const err = s.clCirculation / ref - 1;
    worst = Math.max(worst, Math.abs(err));
    rows.push({ case: `NACA 0012 α=${a}°`, panel: r4(s.clCirculation), reference: r4(ref), err_pct: pct(err) });
  }
  const s0 = solveAirfoil(foil, 0);
  const maxCp = Math.max(...Array.from(solveAirfoil(foil, 4 * DEG).cp));
  rows.push({ case: 'NACA 0012 Cl(α=0)', panel: r6(s0.clCirculation), reference: 0, err_pct: '' });
  rows.push({ case: 'NACA 0012 max Cp (α=4°)', panel: r4(maxCp), reference: 1, err_pct: pct(maxCp - 1) });
  const f2412 = naca4('2412', 200);
  const c0 = solveAirfoil(f2412, 0), c4 = solveAirfoil(f2412, 4 * DEG);
  const slope = (c4.clCirculation - c0.clCirculation) / (4 * DEG);
  const aL0 = -c0.clCirculation / slope / DEG;
  rows.push({ case: 'NACA 2412 zero-lift α (deg)', panel: r4(aL0), reference: -2.077, err_pct: '' });
  rows.push({ case: 'NACA 2412 Cm c/4 (α=0)', panel: r4(c0.cm), reference: -0.053, err_pct: '' });
  const passed =
    worst < 0.03 && Math.abs(s0.clCirculation) < 1e-9 && maxCp > 0.98 && Math.abs(aL0 + 2.077) < 0.3 && Math.abs(c0.cm + 0.053) < 0.01;
  return {
    id: 'panel-thin-airfoil',
    title: 'Panel method vs thin-airfoil theory',
    method: 'Hess–Smith panel method, 200 panels.',
    reference:
      'Thin-airfoil theory Cl = 2πα, with the thickness correction factor (1 + 0.77 t/c) for symmetric sections; NACA 2412 thin-airfoil α_L0 = −2.08°, Cm,c/4 = −0.053; stagnation Cp = 1. Pass: Cl within 3 %, α_L0 within 0.3°, Cm within 0.01.',
    rows,
    passed,
    summary: `Max Cl deviation ${pct(worst)} %; NACA 2412 α_L0 = ${aL0.toFixed(2)}°, Cm,c/4 = ${c0.cm.toFixed(4)}.`,
  };
}

// ───────────────────────────── Boundary-layer check ─────────────────────────────

export function blasiusCheck(): CheckResult {
  const nu = 1e-7; // unit length & velocity → Re_L = 10⁷
  const st = Array.from({ length: 801 }, (_, i) => ({ s: i / 800, ue: 1 }));
  const m = marchBoundaryLayer(st, nu);
  const rows: Record<string, number | string>[] = [];
  let worstLam = 0, worstTurb = 0;
  for (const x of [0.02, 0.05, 0.1]) {
    const i = Math.round(x * 800);
    const b = blasiusFlatPlate(x, 1, nu);
    const ratio = m.theta[i] / b.theta;
    worstLam = Math.max(worstLam, Math.abs(ratio - 1));
    rows.push({ quantity: `θ laminar, x=${x}`, integral_method: m.theta[i].toExponential(4), correlation: b.theta.toExponential(4), err_pct: pct(ratio - 1), state: m.state[i] });
  }
  for (const x of [0.5, 0.75, 1.0]) {
    const i = Math.round(x * 800);
    const cfS = schlichtingCf(x / nu);
    const ratio = m.cf[i] / cfS;
    worstTurb = Math.max(worstTurb, Math.abs(ratio - 1));
    rows.push({ quantity: `c_f turbulent, x=${x}`, integral_method: m.cf[i].toExponential(4), correlation: cfS.toExponential(4), err_pct: pct(ratio - 1), state: m.state[i] });
  }
  rows.push({ quantity: 'Michel transition Re_x', integral_method: ((m.transitionS ?? NaN) / nu).toExponential(3), correlation: '≈2×10⁶ on a flat plate', err_pct: '', state: m.transitionReason ?? '' });
  const last = m.H[m.H.length - 1];
  rows.push({ quantity: 'H at x = 1 (turbulent)', integral_method: r4(last), correlation: '1.3–1.4', err_pct: '', state: '' });
  // θ continuity of the correlation profile at transition (virtual origin).
  const xt = (5e5 * nu) / 1;
  const prof = flatPlateProfile([xt * 0.999999, xt * 1.000001], 1, nu);
  const jump = prof[1].theta / prof[0].theta - 1;
  rows.push({ quantity: 'Correlation θ jump at Re_x = 5×10⁵', integral_method: pct(jump) + ' %', correlation: '0 (virtual origin)', err_pct: '', state: '' });
  const passed = worstLam < 0.02 && worstTurb < 0.12 && last > 1.25 && last < 1.5 && Math.abs(jump) < 1e-3;
  return {
    id: 'bl-flat-plate',
    title: 'Integral boundary layer vs flat-plate theory',
    method: 'Thwaites (laminar) + Michel transition + Head (turbulent) on a zero-pressure-gradient plate, Re_L = 10⁷.',
    reference: 'Blasius θ = 0.664x/√Re_x; Schlichting c_f = (2 log10 Re_x − 0.65)^−2.3. Pass: laminar θ within 2 %, turbulent c_f within 12 %.',
    rows,
    passed,
    summary: `Laminar θ within ${pct(worstLam)} % of Blasius; turbulent c_f within ${pct(worstTurb)} % of Schlichting; transition at Re_x = ${((m.transitionS ?? NaN) / nu).toExponential(2)}.`,
  };
}

// ───────────────────────────── Registry ─────────────────────────────

export interface SolverCheckDef {
  id: string;
  title: string;
  /** Rough cost class for UI scheduling. */
  cost: 'fast' | 'slow';
  run: () => CheckResult;
}

export const SOLVER_CHECKS: SolverCheckDef[] = [
  { id: 'vlm-mesh-convergence', title: 'VLM mesh convergence (Su-57)', cost: 'slow', run: () => vlmMeshConvergence() },
  { id: 'vlm-helmbold', title: 'VLM vs Helmbold', cost: 'fast', run: vlmVsHelmbold },
  { id: 'vlm-elliptic', title: 'VLM elliptic wing', cost: 'fast', run: vlmEllipticWing },
  { id: 'vlm-datcom', title: 'VLM vs DATCOM', cost: 'fast', run: vlmVsDatcom },
  { id: 'panel-convergence', title: 'Panel convergence', cost: 'fast', run: panelConvergence },
  { id: 'panel-thin-airfoil', title: 'Panel vs thin-airfoil theory', cost: 'fast', run: panelVsThinAirfoil },
  { id: 'bl-flat-plate', title: 'Boundary layer vs flat plate', cost: 'fast', run: blasiusCheck },
];

export function runSolverChecks(): CheckResult[] {
  return SOLVER_CHECKS.map((c) => c.run());
}
