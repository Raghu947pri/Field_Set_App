/**
 * MODULE 4b — VORTEX-LATTICE METHOD (VLM)
 *
 * Classical horseshoe-vortex lattice (Katz & Plotkin, "Low-Speed Aerodynamics", 2nd ed., §12.3;
 * Bertin & Cummings, "Aerodynamics for Engineers", §7.4):
 *
 *  • Each lifting surface (planform from src/aircraft/geometry.ts) is divided into nSpan × nChord
 *    panels. Every panel carries one horseshoe vortex: a bound segment on the panel's 1/4-chord
 *    line and two trailing legs that run to infinity along the body −x axis.
 *  • The flow-tangency condition is enforced at each panel's 3/4-chord collocation point
 *    ("1/4–3/4 rule").
 *  • WAKE MODEL: planar, fixed, parallel to the body x axis (it does not follow the free stream
 *    or roll up). This is the standard small-perturbation assumption: results are linear in
 *    α, β, rates and deflections and are meaningful for small angles only.
 *  • Compressibility: Prandtl–Glauert/Göthert transformation — x is stretched by 1/β
 *    (β = √(1−M²)) and the incompressible problem is solved on the stretched lattice; the
 *    resulting circulations are the compressible ones. Valid for subcritical flow; Mach is
 *    clamped to 0.85 and the result flagged above that.
 *  • Linear superposition: for each Mach bucket (0.05 wide) the influence matrix is LU-factored
 *    once and solved for unit right-hand sides (u, v, w free-stream components, p, q, r body
 *    rates and one case per control surface). Any flight state is then a linear combination,
 *    cheap enough to evaluate every frame.
 *  • Loads: Kutta–Joukowski on each bound segment using the free stream plus rotational velocity
 *    (no induced velocity): gives lift, side force and moments. Induced drag is computed
 *    separately by a Trefftz-plane analysis of the trailing vortex system (far-field), which is
 *    more accurate than near-field Kutta–Joukowski for a horseshoe lattice.
 *  • Control deflections are modelled by rotating panel normals about the hinge axis
 *    (linearised boundary condition, geometry not moved), applied to panels whose centroid lies
 *    on the control surface.
 *  • Not modelled: thickness, viscosity, fuselage volume (an optional flat "carry-through" lifting
 *    surface represents the Su-57's wide lifting centre body), vortex lift, separation.
 *
 * Conventions: body axes (x fwd, y right, z down), origin = CG reference = moment reference.
 * The aircraft moves through the air with velocity V_air = V·(cosα cosβ, sinβ, sinα cosβ);
 * the air therefore passes the aircraft at −V_air. All velocities are normalised by V (so Γ is
 * returned as Γ/V, in metres).
 */
import type { Vec3 } from '../core/math';
import {
  CONTROL_SURFACES,
  B_REF,
  C_REF,
  S_REF,
  planform,
  planformPoint,
  type SurfacePlanform,
} from '../aircraft/geometry';
import { LUDecomposition, luFactorAsync } from './linalg';

const FOUR_PI = 4 * Math.PI;
const TWO_PI = 2 * Math.PI;
const DEG = Math.PI / 180;

export type Spacing = 'uniform' | 'cosine';
export type SurfaceFamily = 'wing' | 'levcon' | 'stab' | 'fin' | 'bodyIn' | 'bodyMid' | 'bodyOut';

export interface ReferenceValues {
  S: number; // reference area, m²
  b: number; // reference span, m
  c: number; // reference chord (MAC), m
}

export const SU57_REFS: ReferenceValues = { S: S_REF, b: B_REF, c: C_REF };

export interface LatticeSurfaceInput {
  planform: SurfacePlanform;
  nSpan: number;
  nChord: number;
  /** Spanwise panel spacing (default 'cosine': clustered at both root and tip). */
  spanSpacing?: Spacing;
  /** Chordwise panel spacing (default 'uniform'). */
  chordSpacing?: Spacing;
  family?: string;
}

/** One lattice panel (body axes, metres). */
export interface Panel {
  index: number;
  surfaceId: string;
  family: string;
  side: 'L' | 'R' | 'C';
  /** Chordwise index (0 at the leading edge). */
  i: number;
  /** Spanwise index within its surface (0 at the root). */
  j: number;
  /** Global strip index. */
  strip: number;
  /** Corners in order (η0,ξ0), (η1,ξ0), (η1,ξ1), (η0,ξ1) — η spanwise, ξ chordwise fraction. */
  corners: [Vec3, Vec3, Vec3, Vec3];
  /** Bound-vortex end points; A→B is oriented so that positive Γ produces force along `normal`. */
  boundA: Vec3;
  boundB: Vec3;
  collocation: Vec3;
  /** Unit normal ("upper" side for horizontal surfaces, inboard side for fins). */
  normal: Vec3;
  area: number;
  /** Spanwise (0 root … 1 tip) and chordwise (0 LE … 1 TE) fractions of the panel centre. */
  eta: number;
  xi: number;
  /** Local chord of the strip at the panel's spanwise station, m. */
  chord: number;
}

/** A spanwise strip (one column of chordwise panels). */
export interface Strip {
  index: number;
  surfaceId: string;
  family: string;
  side: 'L' | 'R' | 'C';
  j: number;
  panels: number[];
  /** Trailing-leg positions (shared by all panels of the strip). */
  edgeA: Vec3;
  edgeB: Vec3;
  /** Lumped bound vortex at the strip's 1/4 chord (A→B oriented like the panels). */
  quarterA: Vec3;
  quarterB: Vec3;
  /** Strip centre on the 1/4-chord line. */
  mid: Vec3;
  normal: Vec3;
  eta: number;
  chord: number;
  /** Width of the strip's wake trace in the Trefftz (y–z) plane, m. */
  traceWidth: number;
  /** Distance along the span from the surface root to the strip centre, m. */
  spanPos: number;
}

export interface Lattice {
  panels: Panel[];
  strips: Strip[];
  surfaces: LatticeSurfaceInput[];
  refs: ReferenceValues;
  /** Packed geometry for the solver (body axes). */
  geom: LatticeGeometry;
}

interface LatticeGeometry {
  n: number;
  ax: Float64Array; ay: Float64Array; az: Float64Array;
  bx: Float64Array; by: Float64Array; bz: Float64Array;
  cx: Float64Array; cy: Float64Array; cz: Float64Array;
  nx: Float64Array; ny: Float64Array; nz: Float64Array;
  lx: Float64Array; ly: Float64Array; lz: Float64Array; // bound vector B − A
  mx: Float64Array; my: Float64Array; mz: Float64Array; // bound midpoint
  area: Float64Array;
  strip: Int32Array;
}

// ───────────────────────────── Lattice construction ─────────────────────────────

function spacingArray(n: number, kind: Spacing): number[] {
  const a: number[] = [];
  for (let k = 0; k <= n; k++) {
    a.push(kind === 'cosine' ? 0.5 * (1 - Math.cos((Math.PI * k) / n)) : k / n);
  }
  a[0] = 0;
  a[n] = 1;
  return a;
}

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const len = (a: Vec3): number => Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
const normalize = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 1e-15 ? { x: a.x / l, y: a.y / l, z: a.z / l } : { x: 0, y: 0, z: -1 };
};
const mid = (a: Vec3, b: Vec3): Vec3 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });

/** Build a lattice from arbitrary planforms. */
export function buildLattice(inputs: LatticeSurfaceInput[], refs: ReferenceValues = SU57_REFS): Lattice {
  const panels: Panel[] = [];
  const strips: Strip[] = [];
  for (const inp of inputs) {
    const p = inp.planform;
    const family = inp.family ?? familyOf(p.id);
    const etas = spacingArray(Math.max(1, Math.round(inp.nSpan)), inp.spanSpacing ?? 'cosine');
    const xis = spacingArray(Math.max(1, Math.round(inp.nChord)), inp.chordSpacing ?? 'uniform');
    const left = p.side === 'L';
    const nSpan = etas.length - 1;
    const nChord = xis.length - 1;
    const rootQ = planformPoint(p, 0, 0.25);
    for (let j = 0; j < nSpan; j++) {
      const e0 = etas[j], e1 = etas[j + 1], em = 0.5 * (e0 + e1);
      const q0 = planformPoint(p, e0, 0.25), q1 = planformPoint(p, e1, 0.25);
      const sLE = planformPoint(p, em, 0), sTE = planformPoint(p, em, 1);
      const quarterA = left ? q1 : q0;
      const quarterB = left ? q0 : q1;
      const stripNormal = normalize(cross(sub(sTE, sLE), sub(quarterB, quarterA)));
      const stripMid = mid(q0, q1);
      const strip: Strip = {
        index: strips.length,
        surfaceId: p.id,
        family,
        side: p.side,
        j,
        panels: [],
        edgeA: quarterA,
        edgeB: quarterB,
        quarterA,
        quarterB,
        mid: stripMid,
        normal: stripNormal,
        eta: em,
        chord: len(sub(sTE, sLE)),
        traceWidth: Math.hypot(quarterB.y - quarterA.y, quarterB.z - quarterA.z),
        spanPos: Math.hypot(stripMid.y - rootQ.y, stripMid.z - rootQ.z),
      };
      for (let i = 0; i < nChord; i++) {
        const x0 = xis[i], x1 = xis[i + 1];
        const xq = x0 + 0.25 * (x1 - x0);
        const x3 = x0 + 0.75 * (x1 - x0);
        const c00 = planformPoint(p, e0, x0);
        const c10 = planformPoint(p, e1, x0);
        const c11 = planformPoint(p, e1, x1);
        const c01 = planformPoint(p, e0, x1);
        const a0 = planformPoint(p, e0, xq);
        const a1 = planformPoint(p, e1, xq);
        const A = left ? a1 : a0;
        const B = left ? a0 : a1;
        const col = planformPoint(p, em, x3);
        const chordDir = sub(planformPoint(p, em, x1), planformPoint(p, em, x0));
        const normal = normalize(cross(chordDir, sub(B, A)));
        const area = 0.5 * len(cross(sub(c11, c00), sub(c10, c01)));
        const panel: Panel = {
          index: panels.length,
          surfaceId: p.id,
          family,
          side: p.side,
          i,
          j,
          strip: strip.index,
          corners: [c00, c10, c11, c01],
          boundA: A,
          boundB: B,
          collocation: col,
          normal,
          area,
          eta: em,
          xi: 0.5 * (x0 + x1),
          chord: strip.chord,
        };
        strip.panels.push(panel.index);
        panels.push(panel);
        if (i === 0) {
          // Trailing legs of all panels in the strip share y and z with the first panel's.
          strip.edgeA = A;
          strip.edgeB = B;
        }
      }
      strips.push(strip);
    }
  }
  return { panels, strips, surfaces: inputs, refs, geom: packGeometry(panels) };
}

function packGeometry(panels: Panel[]): LatticeGeometry {
  const n = panels.length;
  const f = (): Float64Array => new Float64Array(n);
  const g: LatticeGeometry = {
    n,
    ax: f(), ay: f(), az: f(), bx: f(), by: f(), bz: f(),
    cx: f(), cy: f(), cz: f(), nx: f(), ny: f(), nz: f(),
    lx: f(), ly: f(), lz: f(), mx: f(), my: f(), mz: f(),
    area: f(),
    strip: new Int32Array(n),
  };
  panels.forEach((p, k) => {
    g.ax[k] = p.boundA.x; g.ay[k] = p.boundA.y; g.az[k] = p.boundA.z;
    g.bx[k] = p.boundB.x; g.by[k] = p.boundB.y; g.bz[k] = p.boundB.z;
    g.cx[k] = p.collocation.x; g.cy[k] = p.collocation.y; g.cz[k] = p.collocation.z;
    g.nx[k] = p.normal.x; g.ny[k] = p.normal.y; g.nz[k] = p.normal.z;
    g.lx[k] = p.boundB.x - p.boundA.x; g.ly[k] = p.boundB.y - p.boundA.y; g.lz[k] = p.boundB.z - p.boundA.z;
    g.mx[k] = 0.5 * (p.boundA.x + p.boundB.x);
    g.my[k] = 0.5 * (p.boundA.y + p.boundB.y);
    g.mz[k] = 0.5 * (p.boundA.z + p.boundB.z);
    g.area[k] = p.area;
    g.strip[k] = p.strip;
  });
  return g;
}

function familyOf(id: string): string {
  return id.replace(/_[LRC]$/, '');
}

function mirrorPoint(p: Vec3): Vec3 {
  return { x: p.x, y: -p.y, z: p.z };
}

/** Mirror a right-side planform to the left side (y → −y). */
export function mirrorPlanformLR(src: SurfacePlanform, id: string, name: string): SurfacePlanform {
  return {
    ...src,
    id,
    name,
    side: 'L',
    rootLE: mirrorPoint(src.rootLE),
    tipLE: mirrorPoint(src.tipLE),
    tipTE: mirrorPoint(src.tipTE),
    rootTE: mirrorPoint(src.rootTE),
    hinge: src.hinge
      ? { point: mirrorPoint(src.hinge.point), axis: { x: src.hinge.axis.x, y: -src.hinge.axis.y, z: src.hinge.axis.z } }
      : undefined,
  };
}

// ───────────────────────────── Su-57 lattice ─────────────────────────────

export const DEFAULT_SURFACES = [
  'wing_L', 'wing_R', 'levcon_L', 'levcon_R', 'stab_L', 'stab_R', 'fin_L', 'fin_R',
] as const;

/** Default panel counts per surface (one side): [nSpan, nChord]. */
export const DEFAULT_COUNTS: Record<SurfaceFamily, [number, number]> = {
  wing: [14, 6],
  levcon: [5, 4],
  stab: [8, 4],
  fin: [6, 4],
  bodyIn: [4, 6],
  bodyMid: [5, 6], // spanwise count is forced equal to the LEVCON's (aligned wakes)
  bodyOut: [1, 6],
};

/** Coarsest counts of the mesh-convergence study (multiplied by the refinement scale). */
export const CONVERGENCE_BASE_COUNTS: Record<SurfaceFamily, [number, number]> = {
  wing: [4, 2],
  levcon: [2, 1],
  stab: [2, 1],
  fin: [2, 1],
  bodyIn: [2, 2],
  bodyMid: [2, 2],
  bodyOut: [1, 2],
};

export interface Su57LatticeOptions {
  /** Planform ids from geometry.PLANFORMS (default: wings, LEVCONs, stabilators, fins). */
  surfaces?: readonly string[];
  /**
   * Add a flat lifting "carry-through" surface across the fuselage between the wing roots
   * (default true). It represents the lift carried by the Su-57's wide, flat centre body; its
   * strips in the LEVCON's shadow are aligned with the LEVCON strips so that LEVCON trailing legs
   * never pass close to a collocation point.
   */
  carryThrough?: boolean;
  /** Override panel counts per family. */
  counts?: Partial<Record<SurfaceFamily, [number, number]>>;
  /** Multiply every count (rounded, min 1). The carry-through outer filler strip keeps nSpan = 1. */
  refinement?: number;
  spanSpacing?: Spacing;
}

/**
 * Carry-through planforms (right side), in body axes. Leading edge 5 cm behind the LEVCON
 * trailing edge (no overlap), trailing edge on the wing-root trailing edge, at the wing height.
 * Split at the LEVCON root (y = 1.45 m) and tip (y = 2.50 m); the wing root is at y = 2.55 m.
 * [ASSUMED] modelling surface — not part of the published geometry.
 */
export function carryThroughPlanforms(): SurfacePlanform[] {
  const wing = planform('wing_R');
  const lev = planform('levcon_R');
  const z = wing.rootLE.z;
  const xLE = lev.rootTE.x - 0.05;
  const xTE = wing.rootTE.x;
  const yLevRoot = lev.rootLE.y;
  const yLevTip = lev.tipLE.y;
  const yWing = wing.rootLE.y;
  const mk = (id: string, name: string, y0: number, y1: number): SurfacePlanform => ({
    id,
    name,
    side: 'R',
    rootLE: { x: xLE, y: y0, z },
    tipLE: { x: xLE, y: y1, z },
    tipTE: { x: xTE, y: y1, z },
    rootTE: { x: xTE, y: y0, z },
    thickness: 0,
    allMoving: false,
  });
  return [
    mk('bodyIn_R', 'Centre-body carry-through (inner)', 0, yLevRoot),
    mk('bodyMid_R', 'Centre-body carry-through (LEVCON shadow)', yLevRoot, yLevTip),
    mk('bodyOut_R', 'Centre-body carry-through (filler)', yLevTip, yWing),
  ];
}

export function su57LatticeInputs(opts: Su57LatticeOptions = {}): LatticeSurfaceInput[] {
  const surfaces = opts.surfaces ?? DEFAULT_SURFACES;
  const scale = opts.refinement ?? 1;
  const counts = { ...DEFAULT_COUNTS, ...(opts.counts ?? {}) };
  const sc = (n: number): number => Math.max(1, Math.round(n * scale));
  const spanSpacing = opts.spanSpacing ?? 'cosine';
  const inputs: LatticeSurfaceInput[] = [];
  for (const id of surfaces) {
    const p = planform(id);
    const fam = familyOf(id) as SurfaceFamily;
    const c = counts[fam] ?? [8, 4];
    inputs.push({ planform: p, nSpan: sc(c[0]), nChord: sc(c[1]), spanSpacing, family: fam });
  }
  if (opts.carryThrough ?? true) {
    const levSpan = sc(counts.levcon[0]);
    for (const right of carryThroughPlanforms()) {
      const fam = familyOf(right.id) as SurfaceFamily;
      const c = counts[fam];
      const nSpan = fam === 'bodyMid' ? levSpan : fam === 'bodyOut' ? c[0] : sc(c[0]);
      const nChord = sc(c[1]);
      const left = mirrorPlanformLR(right, right.id.replace('_R', '_L'), right.name + ' (left)');
      inputs.push({ planform: right, nSpan, nChord, spanSpacing, family: fam });
      inputs.push({ planform: left, nSpan, nChord, spanSpacing, family: fam });
    }
  }
  return inputs;
}

export function buildSu57Lattice(opts: Su57LatticeOptions = {}): Lattice {
  return buildLattice(su57LatticeInputs(opts), SU57_REFS);
}

// ───────────────────────────── Vortex kernels ─────────────────────────────

let KU = 0, KV = 0, KW = 0;

/**
 * Velocity induced at P by a unit-strength horseshoe vortex (bound A→B, trailing legs from A and
 * B to x = −∞), accumulated into KU/KV/KW. Vatistas (n = 2) core with radius rc on all segments.
 */
function horseshoe(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  rc2: number,
): void {
  // Bound segment A→B (Katz & Plotkin eq. 10.115 / VORTXL).
  const r1x = px - ax, r1y = py - ay, r1z = pz - az;
  const r2x = px - bx, r2y = py - by, r2z = pz - bz;
  const r0x = bx - ax, r0y = by - ay, r0z = bz - az;
  const cx = r1y * r2z - r1z * r2y;
  const cy = r1z * r2x - r1x * r2z;
  const cz = r1x * r2y - r1y * r2x;
  const c2 = cx * cx + cy * cy + cz * cz;
  const r0sq = r0x * r0x + r0y * r0y + r0z * r0z;
  const r1n = Math.sqrt(r1x * r1x + r1y * r1y + r1z * r1z);
  const r2n = Math.sqrt(r2x * r2x + r2y * r2y + r2z * r2z);
  let u = 0, v = 0, w = 0;
  const coreB = rc2 * r0sq;
  const denB = Math.sqrt(c2 * c2 + coreB * coreB);
  if (denB > 1e-30 && r1n > 1e-12 && r2n > 1e-12) {
    const k = ((r0x * r1x + r0y * r1y + r0z * r1z) / r1n - (r0x * r2x + r0y * r2y + r0z * r2z) / r2n) / (FOUR_PI * denB);
    u += k * cx;
    v += k * cy;
    w += k * cz;
  }
  // Trailing leg from B to −∞ along e = (−1, 0, 0), strength +1:
  //   v = (1/4π) (e×r)/h² (1 + e·r/|r|),  e×r = (0, r_z, −r_y).
  {
    const h2 = r2y * r2y + r2z * r2z;
    const den = Math.sqrt(h2 * h2 + rc2 * rc2);
    if (den > 1e-30 && r2n > 1e-12) {
      const k = (1 - r2x / r2n) / (FOUR_PI * den);
      v += k * r2z;
      w -= k * r2y;
    }
  }
  // Trailing leg from −∞ to A ≡ leg from A along e with strength −1.
  {
    const h2 = r1y * r1y + r1z * r1z;
    const den = Math.sqrt(h2 * h2 + rc2 * rc2);
    if (den > 1e-30 && r1n > 1e-12) {
      const k = -(1 - r1x / r1n) / (FOUR_PI * den);
      v += k * r1z;
      w -= k * r1y;
    }
  }
  KU = u;
  KV = v;
  KW = w;
}

// ───────────────────────────── Unit cases & deflections ─────────────────────────────

export const DEFLECTION_KEYS = [
  'levconL', 'levconR', 'stabL', 'stabR', 'finL', 'finR',
  'aileronL', 'aileronR', 'flaperonL', 'flaperonR', 'lefL', 'lefR',
] as const;
export type DeflectionKey = (typeof DEFLECTION_KEYS)[number];

/**
 * Deflection inputs (rad). Sign convention per surface:
 *  • levcon*   + = leading edge up
 *  • stab*     + = trailing edge down
 *  • fin*      + = trailing edge left
 *  • aileron*, flaperon*  + = trailing edge down (each surface individually; a right-roll
 *    aileron command is aileronL > 0, aileronR < 0)
 *  • lef*      + = leading edge down
 */
export type Deflections = Partial<Record<DeflectionKey, number>>;

const BASE_CASES = ['u', 'v', 'w', 'p', 'q', 'r'] as const;
export const UNIT_CASES: readonly string[] = [...BASE_CASES, ...DEFLECTION_KEYS];

interface DeflectionDef {
  key: DeflectionKey;
  /** Returns the panel's rotation axis (unit) and sign, or null if the panel is not part of it. */
  member: (p: Panel) => { axis: Vec3; sign: number } | null;
}

const Y_AXIS: Vec3 = { x: 0, y: 1, z: 0 };

function deflectionDefs(): DeflectionDef[] {
  const defs: DeflectionDef[] = [];
  for (const side of ['L', 'R'] as const) {
    defs.push({
      key: `levcon${side}` as DeflectionKey,
      member: (p) => (p.surfaceId === `levcon_${side}` ? { axis: Y_AXIS, sign: 1 } : null),
    });
    defs.push({
      key: `stab${side}` as DeflectionKey,
      member: (p) => (p.surfaceId === `stab_${side}` ? { axis: Y_AXIS, sign: 1 } : null),
    });
    const finAxis = planform(`fin_${side}`).hinge?.axis ?? { x: 0, y: 0, z: -1 };
    defs.push({
      key: `fin${side}` as DeflectionKey,
      member: (p) => (p.surfaceId === `fin_${side}` ? { axis: finAxis, sign: -1 } : null),
    });
    for (const kind of ['aileron', 'flaperon', 'lef'] as const) {
      const cs = CONTROL_SURFACES.find((c) => c.id === `${kind}_${side}`);
      if (!cs) continue;
      defs.push({
        key: `${kind}${side}` as DeflectionKey,
        member: (p) => {
          if (p.surfaceId !== cs.parent) return null;
          if (p.eta < cs.eta0 || p.eta > cs.eta1) return null;
          const onSurface = cs.edge === 'TE' ? p.xi > 1 - cs.chordFraction : p.xi < cs.chordFraction;
          if (!onSurface) return null;
          return { axis: Y_AXIS, sign: kind === 'lef' ? -1 : 1 };
        },
      });
    }
  }
  return defs;
}

/** Right-hand sides (per unit input) for all unit cases. */
function unitRhs(lat: Lattice): Float64Array[] {
  const g = lat.geom;
  const n = g.n;
  const rhs: Float64Array[] = [];
  const mk = (fn: (k: number) => number): Float64Array => {
    const a = new Float64Array(n);
    for (let k = 0; k < n; k++) a[k] = fn(k);
    return a;
  };
  // Boundary condition: Σ a_ij Γ_j = (V_air + ω × r_i) · n_i
  rhs.push(mk((k) => g.nx[k])); // u
  rhs.push(mk((k) => g.ny[k])); // v
  rhs.push(mk((k) => g.nz[k])); // w
  rhs.push(mk((k) => -g.cz[k] * g.ny[k] + g.cy[k] * g.nz[k])); // p: ω×r = (0, −r_z, r_y)
  rhs.push(mk((k) => g.cz[k] * g.nx[k] - g.cx[k] * g.nz[k])); // q: ω×r = (r_z, 0, −r_x)
  rhs.push(mk((k) => -g.cy[k] * g.nx[k] + g.cx[k] * g.ny[k])); // r: ω×r = (−r_y, r_x, 0)
  // Deflections: Δn = sign·(â × n) per radian, evaluated with V_air = (1, 0, 0).
  // Order must follow DEFLECTION_KEYS (same order as UNIT_CASES).
  const defs = deflectionDefs();
  for (const key of DEFLECTION_KEYS) {
    const def = defs.find((d) => d.key === key);
    if (!def) {
      rhs.push(new Float64Array(n));
      continue;
    }
    rhs.push(
      mk((k) => {
        const m = def.member(lat.panels[k]);
        if (!m) return 0;
        const n0 = lat.panels[k].normal;
        const dn = cross(m.axis, n0);
        return m.sign * dn.x;
      }),
    );
  }
  return rhs;
}

// ───────────────────────────── Solver ─────────────────────────────

interface Prepared {
  machBucket: number;
  pg: number;
  lu: LUDecomposition;
  /** Γ/V solutions per unit case (same order as UNIT_CASES). */
  unit: Float64Array[];
  prepareMs: number;
}

export interface VlmState {
  alpha: number; // rad
  beta: number; // rad
  /** Mach number (selects the compressibility bucket; default 0). */
  mach?: number;
  /** Dimensional body rates (rad/s); used only when V > 0. */
  p?: number;
  q?: number;
  r?: number;
  V?: number; // true airspeed, m/s
  /** Non-dimensional rates p̂ = pb/2V, q̂ = qc̄/2V, r̂ = rb/2V (added to the dimensional ones). */
  pHat?: number;
  qHat?: number;
  rHat?: number;
  deflections?: Deflections;
}

export interface SpanLoad {
  surfaceId: string;
  family: string;
  side: 'L' | 'R' | 'C';
  eta: number[];
  /** Strip centre coordinates (body axes). */
  y: number[];
  z: number[];
  /** Distance along the span from the surface root, m. */
  s: number[];
  chord: number[];
  /** Section lift coefficient cl = 2Γ/(V c). */
  cl: number[];
  /** Span loading c·cl / c̄. */
  ccl: number[];
}

export interface VlmResult {
  lattice: Lattice;
  mach: number;
  machBucket: number;
  /** Prandtl–Glauert factor √(1−M²) of the bucket. */
  pgFactor: number;
  machClamped: boolean;
  alpha: number;
  beta: number;
  /** Rotation rate normalised by V (rad/m), body axes. */
  omegaHat: Vec3;
  /** Γ/V per panel (m). */
  gamma: Float64Array;
  /** Lifting pressure difference ΔCp = Cp(opposite side) − Cp(normal side) per panel. */
  dCp: Float64Array;
  /** Γ/V summed over each strip (m). */
  stripGamma: Float64Array;
  /** Wind-axis coefficients. CDi from the Trefftz plane. */
  CL: number;
  CDi: number;
  CY: number;
  /** Moment coefficients about the CG reference (body axes; Cl, Cn on b, Cm on c̄). */
  Cl: number;
  Cm: number;
  Cn: number;
  /** Body-axis force coefficients from Kutta–Joukowski (no induced drag). */
  CX: number;
  CYb: number;
  CZ: number;
  spanLoad: SpanLoad[];
}

export interface StabilityDerivatives {
  mach: number;
  alpha0: number;
  CLa: number; // 1/rad
  Cma: number; // 1/rad
  /** Induced-drag factor CDi/CL² at α0 + 4°. */
  K: number;
  /** Span efficiency e = 1/(π A K) with A = b²/S. */
  e: number;
  CYb: number; // wind-axis CY per rad of β
  Clb: number;
  Cnb: number;
  CLq: number; // per q̂ = q c̄ / 2V
  Cmq: number;
  CYp: number; // per p̂ = p b / 2V
  Clp: number;
  Cnp: number;
  CYr: number; // per r̂ = r b / 2V
  Clr: number;
  Cnr: number;
  CL_stab: number; // symmetric stabilator (TE down +), per rad
  Cm_stab: number;
  Cl_aileron: number; // ailerons, right roll command (left TE down, right TE up), per rad
  Cn_aileron: number;
  CY_fin: number; // both fins TE left, per rad
  Cl_fin: number;
  Cn_fin: number;
  CL_levcon: number; // both LEVCONs LE up, per rad
  Cm_levcon: number;
  /** Body-x of the neutral point (m, + forward of the CG). */
  neutralPointX: number;
  /** Static margin (x_cg − x_np)/c̄, positive = statically stable. */
  staticMargin: number;
}

export interface VlmSolverOptions {
  /**
   * Vatistas core radius used in the influence matrix (m). Default 1e-6·b: effectively a
   * point-vortex model; it only guards exact singularities. (A larger core corrupts the
   * self-influence of narrow strips — it must stay far below the smallest half strip width.)
   */
  coreRadius?: number;
  /** Max number of Mach buckets kept in memory (default 4). */
  maxCache?: number;
}

export const MACH_BUCKET = 0.05;
export const MACH_MAX_PG = 0.85;

export class VlmSolver {
  readonly lattice: Lattice;
  readonly coreRadius: number;
  private readonly maxCache: number;
  private readonly cache = new Map<number, Prepared>();
  private rhs: Float64Array[] | null = null;

  constructor(lattice: Lattice, opts: VlmSolverOptions = {}) {
    this.lattice = lattice;
    this.coreRadius = opts.coreRadius ?? 1e-6 * lattice.refs.b;
    this.maxCache = opts.maxCache ?? 4;
  }

  get panelCount(): number {
    return this.lattice.geom.n;
  }

  static machBucket(mach: number): { bucket: number; clamped: boolean } {
    const m = Math.max(0, Number.isFinite(mach) ? mach : 0);
    const clamped = m > MACH_MAX_PG;
    const mm = Math.min(m, MACH_MAX_PG);
    const bucket = Math.min(MACH_MAX_PG, Math.round(mm / MACH_BUCKET) * MACH_BUCKET);
    return { bucket: Math.round(bucket * 1000) / 1000, clamped };
  }

  /** Assemble the influence matrix on the Prandtl–Glauert-stretched lattice. */
  private assemble(pg: number): Float64Array {
    const g = this.lattice.geom;
    const n = g.n;
    const inv = 1 / pg;
    const ax = new Float64Array(n), bx = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      ax[j] = g.ax[j] * inv;
      bx[j] = g.bx[j] * inv;
    }
    const rc2 = this.coreRadius * this.coreRadius;
    const A = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      const px = g.cx[i] * inv, py = g.cy[i], pz = g.cz[i];
      const nx = g.nx[i] * inv, ny = g.ny[i], nz = g.nz[i]; // u_phys = u'/β
      const row = i * n;
      for (let j = 0; j < n; j++) {
        horseshoe(px, py, pz, ax[j], g.ay[j], g.az[j], bx[j], g.by[j], g.bz[j], rc2);
        A[row + j] = KU * nx + KV * ny + KW * nz;
      }
    }
    return A;
  }

  private finish(bucket: number, pg: number, lu: LUDecomposition, t0: number): Prepared {
    if (!this.rhs) this.rhs = unitRhs(this.lattice);
    const n = this.lattice.geom.n;
    const unit = this.rhs.map((b) => {
      let any = false;
      for (let k = 0; k < n; k++) if (b[k] !== 0) { any = true; break; }
      return any ? lu.solve(b) : new Float64Array(n);
    });
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prep: Prepared = { machBucket: bucket, pg, lu, unit, prepareMs: now - t0 };
    this.cache.set(bucket, prep);
    while (this.cache.size > this.maxCache) {
      const first = this.cache.keys().next().value as number;
      this.cache.delete(first);
    }
    return prep;
  }

  /** Factor the influence matrix for the Mach bucket containing `mach` (cached). */
  prepare(mach = 0): Prepared {
    const { bucket } = VlmSolver.machBucket(mach);
    const hit = this.cache.get(bucket);
    if (hit) return hit;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const pg = Math.sqrt(1 - bucket * bucket);
    const A = this.assemble(pg);
    const lu = new LUDecomposition(A, this.lattice.geom.n, true);
    return this.finish(bucket, pg, lu, t0);
  }

  /** Non-blocking variant of prepare() for UI use. */
  async prepareAsync(mach: number, yieldFn: () => Promise<void>, budgetMs = 25): Promise<Prepared> {
    const { bucket } = VlmSolver.machBucket(mach);
    const hit = this.cache.get(bucket);
    if (hit) return hit;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const pg = Math.sqrt(1 - bucket * bucket);
    const A = this.assemble(pg);
    await yieldFn();
    const lu = await luFactorAsync(A, this.lattice.geom.n, yieldFn, budgetMs, true);
    return this.finish(bucket, pg, lu, t0);
  }

  isPrepared(mach: number): boolean {
    return this.cache.has(VlmSolver.machBucket(mach).bucket);
  }

  /** Solve for a flight state (linear combination of the unit solutions). */
  solve(state: VlmState): VlmResult {
    const mach = state.mach ?? 0;
    const { clamped } = VlmSolver.machBucket(mach);
    const prep = this.prepare(mach);
    const lat = this.lattice;
    const g = lat.geom;
    const n = g.n;
    const { S, b, c } = lat.refs;
    const { alpha, beta } = state;
    const ca = Math.cos(alpha), sa = Math.sin(alpha), cb = Math.cos(beta), sb = Math.sin(beta);
    const u = ca * cb, v = sb, w = sa * cb;
    const V = state.V ?? 0;
    const wx = (V > 0 ? (state.p ?? 0) / V : 0) + (2 * (state.pHat ?? 0)) / b;
    const wy = (V > 0 ? (state.q ?? 0) / V : 0) + (2 * (state.qHat ?? 0)) / c;
    const wz = (V > 0 ? (state.r ?? 0) / V : 0) + (2 * (state.rHat ?? 0)) / b;

    const coef: number[] = [u, v, w, wx, wy, wz];
    const defl = state.deflections ?? {};
    for (const key of DEFLECTION_KEYS) coef.push((defl[key] ?? 0) * u);

    const gamma = new Float64Array(n);
    for (let k = 0; k < coef.length; k++) {
      const ck = coef[k];
      if (ck === 0) continue;
      const sol = prep.unit[k];
      for (let i = 0; i < n; i++) gamma[i] += ck * sol[i];
    }

    // Kutta–Joukowski loads with the local free-stream + rotational velocity.
    const ex = -u, ey = -v, ez = -w; // air velocity relative to the aircraft (normalised)
    let Fx = 0, Fy = 0, Fz = 0, Mx = 0, My = 0, Mz = 0;
    const dCp = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const mx = g.mx[i], my = g.my[i], mz = g.mz[i];
      // V_loc = e∞ − ω̂ × r
      const vx = ex - (wy * mz - wz * my);
      const vy = ey - (wz * mx - wx * mz);
      const vz = ez - (wx * my - wy * mx);
      const lx = g.lx[i], ly = g.ly[i], lz = g.lz[i];
      const fx = vy * lz - vz * ly;
      const fy = vz * lx - vx * lz;
      const fz = vx * ly - vy * lx;
      const gi = gamma[i];
      const s = (2 / S) * gi;
      const dfx = s * fx, dfy = s * fy, dfz = s * fz;
      Fx += dfx; Fy += dfy; Fz += dfz;
      Mx += my * dfz - mz * dfy;
      My += mz * dfx - mx * dfz;
      Mz += mx * dfy - my * dfx;
      dCp[i] = (2 * gi * (fx * g.nx[i] + fy * g.ny[i] + fz * g.nz[i])) / g.area[i];
    }
    // Wind axes: lift along (sinα, 0, −cosα); side along (−cosα sinβ, cosβ, −sinα sinβ).
    const CL = Fx * sa - Fz * ca;
    const CY = -Fx * ca * sb + Fy * cb - Fz * sa * sb;

    // Strip circulation, span loads, Trefftz-plane induced drag.
    const strips = lat.strips;
    const ns = strips.length;
    const sg = new Float64Array(ns);
    for (let i = 0; i < n; i++) sg[g.strip[i]] += gamma[i];
    const CDi = trefftzDrag(strips, sg, S, this.coreRadius);

    const spanLoad = spanLoads(lat, sg);

    return {
      lattice: lat,
      mach,
      machBucket: prep.machBucket,
      pgFactor: prep.pg,
      machClamped: clamped,
      alpha,
      beta,
      omegaHat: { x: wx, y: wy, z: wz },
      gamma,
      dCp,
      stripGamma: sg,
      CL,
      CDi,
      CY,
      Cl: Mx / b,
      Cm: My / c,
      Cn: Mz / b,
      CX: Fx,
      CYb: Fy,
      CZ: Fz,
      spanLoad,
    };
  }

  /** Perturbation velocity (normalised by V, body axes) induced at a point. */
  inducedVelocity(point: Vec3, res: VlmResult, opts: InducedVelocityOptions = {}): Vec3 {
    return inducedVelocity(point, res, opts);
  }

  /** Stability & control derivatives by central differences of the linear solution. */
  derivatives(mach = 0, alpha0 = 0): StabilityDerivatives {
    const refs = this.lattice.refs;
    const base: VlmState = { alpha: alpha0, beta: 0, mach };
    const d = 0.5 * DEG;
    const s = (st: Partial<VlmState>): VlmResult => this.solve({ ...base, ...st });
    const cd = (f: (r: VlmResult) => number, plus: Partial<VlmState>, minus: Partial<VlmState>, h: number): number =>
      (f(s(plus)) - f(s(minus))) / (2 * h);
    const CLa = cd((r) => r.CL, { alpha: alpha0 + d }, { alpha: alpha0 - d }, d);
    const Cma = cd((r) => r.Cm, { alpha: alpha0 + d }, { alpha: alpha0 - d }, d);
    const r4 = s({ alpha: alpha0 + 4 * DEG });
    const K = r4.CL !== 0 ? r4.CDi / (r4.CL * r4.CL) : NaN;
    const A = (refs.b * refs.b) / refs.S;
    const hb = 0.5 * DEG;
    const CYb = cd((r) => r.CY, { beta: hb }, { beta: -hb }, hb);
    const Clb = cd((r) => r.Cl, { beta: hb }, { beta: -hb }, hb);
    const Cnb = cd((r) => r.Cn, { beta: hb }, { beta: -hb }, hb);
    const hr = 0.01;
    const CLq = cd((r) => r.CL, { qHat: hr }, { qHat: -hr }, hr);
    const Cmq = cd((r) => r.Cm, { qHat: hr }, { qHat: -hr }, hr);
    const CYp = cd((r) => r.CY, { pHat: hr }, { pHat: -hr }, hr);
    const Clp = cd((r) => r.Cl, { pHat: hr }, { pHat: -hr }, hr);
    const Cnp = cd((r) => r.Cn, { pHat: hr }, { pHat: -hr }, hr);
    const CYr = cd((r) => r.CY, { rHat: hr }, { rHat: -hr }, hr);
    const Clr = cd((r) => r.Cl, { rHat: hr }, { rHat: -hr }, hr);
    const Cnr = cd((r) => r.Cn, { rHat: hr }, { rHat: -hr }, hr);
    const hd = 1 * DEG;
    const sym = (k1: DeflectionKey, k2: DeflectionKey, x: number): Partial<VlmState> => ({
      deflections: { [k1]: x, [k2]: x } as Deflections,
    });
    const CL_stab = cd((r) => r.CL, sym('stabL', 'stabR', hd), sym('stabL', 'stabR', -hd), hd);
    const Cm_stab = cd((r) => r.Cm, sym('stabL', 'stabR', hd), sym('stabL', 'stabR', -hd), hd);
    const ail = (x: number): Partial<VlmState> => ({ deflections: { aileronL: x, aileronR: -x } });
    const Cl_aileron = cd((r) => r.Cl, ail(hd), ail(-hd), hd);
    const Cn_aileron = cd((r) => r.Cn, ail(hd), ail(-hd), hd);
    const CY_fin = cd((r) => r.CY, sym('finL', 'finR', hd), sym('finL', 'finR', -hd), hd);
    const Cl_fin = cd((r) => r.Cl, sym('finL', 'finR', hd), sym('finL', 'finR', -hd), hd);
    const Cn_fin = cd((r) => r.Cn, sym('finL', 'finR', hd), sym('finL', 'finR', -hd), hd);
    const CL_levcon = cd((r) => r.CL, sym('levconL', 'levconR', hd), sym('levconL', 'levconR', -hd), hd);
    const Cm_levcon = cd((r) => r.Cm, sym('levconL', 'levconR', hd), sym('levconL', 'levconR', -hd), hd);
    // Cm = CL·(x_np − x_ref)/c̄ for small α  ⇒  x_np = c̄·Cmα/CLα (x_ref = 0)
    const neutralPointX = (refs.c * Cma) / CLa;
    return {
      mach,
      alpha0,
      CLa,
      Cma,
      K,
      e: 1 / (Math.PI * A * K),
      CYb,
      Clb,
      Cnb,
      CLq,
      Cmq,
      CYp,
      Clp,
      Cnp,
      CYr,
      Clr,
      Cnr,
      CL_stab,
      Cm_stab,
      Cl_aileron,
      Cn_aileron,
      CY_fin,
      Cl_fin,
      Cn_fin,
      CL_levcon,
      Cm_levcon,
      neutralPointX,
      staticMargin: -Cma / CLa,
    };
  }
}

// ───────────────────────────── Post-processing ─────────────────────────────

/**
 * Trefftz-plane induced drag: the trailing legs become 2-D point vortices at the strip edges
 * (strength +Γ at B, −Γ at A, along the downstream direction −x). The normal-wash at each strip's
 * trace midpoint gives D_i = −(ρ/2) Σ Γ_k (v_T·n̂_k) Δs_k, i.e.
 * CDi = −(1/S) Σ g_k (v̂_T·n̂_k) Δs_k with g = Γ/V.
 */
function trefftzDrag(strips: Strip[], sg: Float64Array, S: number, coreRadius: number): number {
  const ns = strips.length;
  const rc4 = coreRadius ** 4; // tiny core: guards coincident traces only
  let sum = 0;
  for (let k = 0; k < ns; k++) {
    const sk = strips[k];
    const yk = 0.5 * (sk.edgeA.y + sk.edgeB.y);
    const zk = 0.5 * (sk.edgeA.z + sk.edgeB.z);
    // Strip normal projected onto the y–z plane.
    let ny = sk.normal.y, nz = sk.normal.z;
    const nl = Math.hypot(ny, nz);
    if (nl < 1e-12) continue;
    ny /= nl;
    nz /= nl;
    let vy = 0, vz = 0;
    for (let m = 0; m < ns; m++) {
      const gm = sg[m];
      if (gm === 0) continue;
      const sm = strips[m];
      // +g at B, −g at A. Infinite line along −x: v = γ/(2π ρ²)·(0, ρz, −ρy).
      for (let e = 0; e < 2; e++) {
        const P = e === 0 ? sm.edgeB : sm.edgeA;
        const gam = e === 0 ? gm : -gm;
        const ry = yk - P.y, rz = zk - P.z;
        const r2 = ry * ry + rz * rz;
        const den = Math.sqrt(r2 * r2 + rc4);
        if (den < 1e-30) continue;
        const kk = gam / (TWO_PI * den);
        vy += kk * rz;
        vz -= kk * ry;
      }
    }
    sum += sg[k] * (vy * ny + vz * nz) * sk.traceWidth;
  }
  return -sum / S;
}

function spanLoads(lat: Lattice, sg: Float64Array): SpanLoad[] {
  const out = new Map<string, SpanLoad>();
  for (const st of lat.strips) {
    let sl = out.get(st.surfaceId);
    if (!sl) {
      sl = { surfaceId: st.surfaceId, family: st.family, side: st.side, eta: [], y: [], z: [], s: [], chord: [], cl: [], ccl: [] };
      out.set(st.surfaceId, sl);
    }
    const G = sg[st.index];
    sl.eta.push(st.eta);
    sl.y.push(st.mid.y);
    sl.z.push(st.mid.z);
    sl.s.push(st.spanPos);
    sl.chord.push(st.chord);
    sl.cl.push(st.chord > 1e-9 ? (2 * G) / st.chord : 0);
    sl.ccl.push((2 * G) / lat.refs.c);
  }
  return [...out.values()];
}

export interface InducedVelocityOptions {
  /** One horseshoe per strip (summed Γ at the strip 1/4 chord) — ~nChord× faster, for the far field. */
  lumped?: boolean;
  /** Vatistas core radius for field evaluation (m). Default 0.15 m. */
  coreRadius?: number;
}

/**
 * Perturbation (induced) velocity at `point` (body axes), normalised by V∞, for a solved state.
 * Evaluated on the Prandtl–Glauert-stretched lattice and mapped back (u = u′/β).
 */
export function inducedVelocity(point: Vec3, res: VlmResult, opts: InducedVelocityOptions = {}): Vec3 {
  const lat = res.lattice;
  const inv = 1 / res.pgFactor;
  const rc = opts.coreRadius ?? 0.15;
  const rc2 = rc * rc;
  const px = point.x * inv, py = point.y, pz = point.z;
  let u = 0, v = 0, w = 0;
  if (opts.lumped) {
    const strips = lat.strips;
    for (let k = 0; k < strips.length; k++) {
      const G = res.stripGamma[k];
      if (G === 0) continue;
      const s = strips[k];
      horseshoe(px, py, pz, s.quarterA.x * inv, s.quarterA.y, s.quarterA.z, s.quarterB.x * inv, s.quarterB.y, s.quarterB.z, rc2);
      u += G * KU;
      v += G * KV;
      w += G * KW;
    }
  } else {
    const g = lat.geom;
    const gam = res.gamma;
    for (let j = 0; j < g.n; j++) {
      const G = gam[j];
      if (G === 0) continue;
      horseshoe(px, py, pz, g.ax[j] * inv, g.ay[j], g.az[j], g.bx[j] * inv, g.by[j], g.bz[j], rc2);
      u += G * KU;
      v += G * KV;
      w += G * KW;
    }
  }
  return { x: u * inv, y: v, z: w };
}

/**
 * Total air velocity relative to the aircraft at `point` (body axes, normalised by V∞):
 * −V̂_air − ω̂ × r + v_induced. Useful for streamline integration.
 */
export function totalVelocity(point: Vec3, res: VlmResult, opts: InducedVelocityOptions = {}): Vec3 {
  const vi = inducedVelocity(point, res, opts);
  const ca = Math.cos(res.alpha), sa = Math.sin(res.alpha), cb = Math.cos(res.beta), sb = Math.sin(res.beta);
  const o = res.omegaHat;
  const rx = o.y * point.z - o.z * point.y;
  const ry = o.z * point.x - o.x * point.z;
  const rz = o.x * point.y - o.y * point.x;
  return { x: -ca * cb - rx + vi.x, y: -sb - ry + vi.y, z: -sa * cb - rz + vi.z };
}

/** Panels belonging to a planform (for pressure colouring). */
export function panelsOf(lat: Lattice, surfaceId: string): Panel[] {
  return lat.panels.filter((p) => p.surfaceId === surfaceId);
}
