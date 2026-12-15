/**
 * MODULE 2 — AIRCRAFT GEOMETRY (pure data, no rendering).
 *
 * External geometry of the simulated Su-57, shared by the aerodynamic solvers (VLM), the
 * flight model (reference dimensions, gear/nozzle positions) and the 3-D model.
 *
 * Overall length (20.1 m), span (14.1 m), height (4.6 m) and wing reference area (78.8 m²) are
 * openly published figures [PUBLIC]. Everything else — planform break points, surface areas,
 * hinge lines, gear and engine positions — is an engineering estimate [EST] scaled from
 * published three-view drawings and photographs. It is NOT manufacturer data.
 *
 * Coordinates are authored in a "design frame" (X aft from the nose tip, Y right, Z up from the
 * fuselage reference line, metres) and converted to the body frame used everywhere else
 * (x forward, y right, z down, origin at the CG reference point).
 */
import type { Vec3 } from '../core/math';

/** CG reference point in the design frame [EST: ≈30 % of the mean aerodynamic chord]. */
export const CG_DESIGN = { X: 10.8, Y: 0, Z: 0 };

/** Convert a design-frame point (X aft, Y right, Z up) to body axes (x fwd, y right, z down). */
export function designToBody(X: number, Y: number, Z: number): Vec3 {
  return { x: CG_DESIGN.X - X, y: Y - CG_DESIGN.Y, z: -(Z - CG_DESIGN.Z) };
}

export type Provenance = 'PUBLIC' | 'EST' | 'ASSUMED' | 'GENERIC' | 'STD';

export interface RefValue {
  value: number;
  unit: string;
  tag: Provenance;
  note: string;
}

/** Reference dimensions. */
export const REFERENCE = {
  length: { value: 20.1, unit: 'm', tag: 'PUBLIC', note: 'Overall length (open sources, rounded)' } as RefValue,
  span: { value: 14.1, unit: 'm', tag: 'PUBLIC', note: 'Wing span (open sources, rounded)' } as RefValue,
  height: { value: 4.6, unit: 'm', tag: 'PUBLIC', note: 'Overall height on gear (open sources, rounded)' } as RefValue,
  wingArea: { value: 78.8, unit: 'm²', tag: 'PUBLIC', note: 'Wing reference area (open sources)' } as RefValue,
  mac: {
    value: 6.73,
    unit: 'm',
    tag: 'EST',
    note: 'Mean aerodynamic chord of the estimated theoretical trapezoid (root 9.85 m, tip 1.70 m)',
  } as RefValue,
  macLeX: { value: 8.765, unit: 'm', tag: 'EST', note: 'Design-frame X of the MAC leading edge' } as RefValue,
  leSweep: { value: 48.6, unit: 'deg', tag: 'EST', note: 'Wing leading-edge sweep, from drawings' } as RefValue,
  aspectRatio: { value: (14.1 * 14.1) / 78.8, unit: '–', tag: 'EST', note: 'b²/S from public b and S' } as RefValue,
} as const;

export const S_REF = REFERENCE.wingArea.value;
export const B_REF = REFERENCE.span.value;
export const C_REF = REFERENCE.mac.value;

/**
 * A lifting surface panel (one side), defined by four corner points in BODY axes:
 * root leading edge, tip leading edge, tip trailing edge, root trailing edge.
 * For canted surfaces (fins) the points are 3-D.
 */
export interface SurfacePlanform {
  id: string;
  name: string;
  side: 'L' | 'R' | 'C';
  rootLE: Vec3;
  tipLE: Vec3;
  tipTE: Vec3;
  rootTE: Vec3;
  /** Thickness-to-chord ratio of the (assumed) section. */
  thickness: number;
  /** True for an all-moving surface (whole planform rotates about `hinge`). */
  allMoving: boolean;
  /** Pivot / hinge axis (point + unit direction, body axes), if movable. */
  hinge?: { point: Vec3; axis: Vec3 };
}

/** A hinged control surface occupying part of a parent surface's chord and span. */
export interface ControlSurfaceDef {
  id: string;
  name: string;
  parent: string; // planform id
  side: 'L' | 'R';
  /** Spanwise extent as fractions of the parent's root→tip span (0 = root, 1 = tip). */
  eta0: number;
  eta1: number;
  /** Chord fraction occupied, measured from the leading edge (LE device) or trailing edge (TE device). */
  chordFraction: number;
  edge: 'LE' | 'TE';
  /** Deflection limits [rad] (positive per sign conventions in ARCHITECTURE.md). */
  min: number;
  max: number;
  function: string;
}

const d = designToBody;
const deg = Math.PI / 180;

function mirror(p: Vec3): Vec3 {
  return { x: p.x, y: -p.y, z: p.z };
}

function mirrorPlanform(src: SurfacePlanform, id: string, name: string): SurfacePlanform {
  return {
    ...src,
    id,
    name,
    side: 'L',
    rootLE: mirror(src.rootLE),
    tipLE: mirror(src.tipLE),
    tipTE: mirror(src.tipTE),
    rootTE: mirror(src.rootTE),
    hinge: src.hinge
      ? { point: mirror(src.hinge.point), axis: { x: src.hinge.axis.x, y: -src.hinge.axis.y, z: src.hinge.axis.z } }
      : undefined,
  };
}

// ── Main wing (exposed panel; fixed). Wing plane at Z = +0.05 (slightly above reference line).
const WING_Z = 0.05;
const wingR: SurfacePlanform = {
  id: 'wing_R',
  name: 'Right wing',
  side: 'R',
  rootLE: d(8.6, 2.55, WING_Z),
  tipLE: d(13.7, 7.05, WING_Z - 0.05),
  tipTE: d(15.4, 7.05, WING_Z - 0.05),
  rootTE: d(15.5, 2.55, WING_Z),
  thickness: 0.045,
  allMoving: false,
};

// ── LEVCON (leading-edge vortex controller): the Su-57's movable wing-root extensions, which
// play the role usually played by canards. Hinged along their trailing edge [ASSUMED].
const levconR: SurfacePlanform = {
  id: 'levcon_R',
  name: 'Right LEVCON',
  side: 'R',
  rootLE: d(5.6, 1.45, 0.1),
  tipLE: d(8.3, 2.5, 0.07),
  tipTE: d(8.75, 2.5, 0.07),
  rootTE: d(8.75, 1.45, 0.1),
  thickness: 0.03,
  allMoving: true,
  hinge: { point: d(8.75, 1.45, 0.1), axis: { x: 0, y: 1, z: 0 } },
};

// ── All-moving horizontal stabilators, beside the engine nacelles.
const STAB_Z = -0.25;
const stabR: SurfacePlanform = {
  id: 'stab_R',
  name: 'Right stabilator',
  side: 'R',
  rootLE: d(16.1, 2.35, STAB_Z),
  tipLE: d(18.4, 4.75, STAB_Z),
  tipTE: d(19.5, 4.75, STAB_Z),
  rootTE: d(19.6, 2.35, STAB_Z),
  thickness: 0.04,
  allMoving: true,
  hinge: { point: d(17.6, 2.35, STAB_Z), axis: { x: 0, y: 1, z: 0 } },
};

// ── All-moving vertical tails, canted outboard by 26° [EST].
export const FIN_CANT = 26 * deg;
const FIN_ROOT = { X: 14.7, Y: 2.05, Z: 0.55 };
const FIN_SPAN = 2.25; // along the cant line
const finTip = {
  Y: FIN_ROOT.Y + FIN_SPAN * Math.sin(FIN_CANT),
  Z: FIN_ROOT.Z + FIN_SPAN * Math.cos(FIN_CANT),
};
const finR: SurfacePlanform = {
  id: 'fin_R',
  name: 'Right vertical tail',
  side: 'R',
  rootLE: d(FIN_ROOT.X, FIN_ROOT.Y, FIN_ROOT.Z),
  tipLE: d(FIN_ROOT.X + 2.25, finTip.Y, finTip.Z),
  tipTE: d(FIN_ROOT.X + 2.25 + 1.35, finTip.Y, finTip.Z),
  rootTE: d(FIN_ROOT.X + 3.7, FIN_ROOT.Y, FIN_ROOT.Z),
  thickness: 0.04,
  allMoving: true,
  hinge: {
    point: d(16.4, FIN_ROOT.Y, FIN_ROOT.Z),
    // Spanwise along the cant line, in body axes (y right, z down).
    axis: { x: 0, y: Math.sin(FIN_CANT), z: -Math.cos(FIN_CANT) },
  },
};

export const PLANFORMS: SurfacePlanform[] = [
  wingR,
  mirrorPlanform(wingR, 'wing_L', 'Left wing'),
  levconR,
  mirrorPlanform(levconR, 'levcon_L', 'Left LEVCON'),
  stabR,
  mirrorPlanform(stabR, 'stab_L', 'Left stabilator'),
  finR,
  mirrorPlanform(finR, 'fin_L', 'Left vertical tail'),
];

export function planform(id: string): SurfacePlanform {
  const p = PLANFORMS.find((s) => s.id === id);
  if (!p) throw new Error(`Unknown planform ${id}`);
  return p;
}

/** Control surfaces hinged on the wing (deflection limits [ASSUMED], typical of the class). */
export const CONTROL_SURFACES: ControlSurfaceDef[] = (['R', 'L'] as const).flatMap((side) => [
  {
    id: `lef_${side}`,
    name: `${side === 'R' ? 'Right' : 'Left'} leading-edge flap`,
    parent: `wing_${side}`,
    side,
    eta0: 0.08,
    eta1: 0.97,
    chordFraction: 0.15,
    edge: 'LE' as const,
    min: 0,
    max: 30 * deg,
    function: 'Scheduled with angle of attack and Mach number; delays leading-edge separation.',
  },
  {
    id: `flaperon_${side}`,
    name: `${side === 'R' ? 'Right' : 'Left'} flaperon`,
    parent: `wing_${side}`,
    side,
    eta0: 0.06,
    eta1: 0.54,
    chordFraction: 0.22,
    edge: 'TE' as const,
    min: -20 * deg,
    max: 20 * deg,
    function: 'Inboard trailing-edge surface: high-lift (flap) and roll control.',
  },
  {
    id: `aileron_${side}`,
    name: `${side === 'R' ? 'Right' : 'Left'} aileron`,
    parent: `wing_${side}`,
    side,
    eta0: 0.55,
    eta1: 0.96,
    chordFraction: 0.25,
    edge: 'TE' as const,
    min: -20 * deg,
    max: 20 * deg,
    function: 'Outboard trailing-edge surface: roll control.',
  },
]);

/** Movable all-moving surfaces' deflection limits [ASSUMED]. */
export const ALL_MOVING_LIMITS = {
  stab: { min: -30 * deg, max: 15 * deg, note: 'Stabilator: 30° TE-up / 15° TE-down' },
  fin: { min: -25 * deg, max: 25 * deg, note: 'All-moving vertical tails ±25°' },
  levcon: { min: -20 * deg, max: 20 * deg, note: 'LEVCON ±20° (leading edge up positive)' },
};

/** Key points (body axes). */
export const KEY_POINTS = {
  noseTip: d(0, 0, -0.1),
  pilotEye: d(5.25, 0, 1.0),
  hudCombiner: d(4.65, 0, 0.95),
  /** Engine nozzle exit centres (TVC moment arm about the CG ≈ 8.2 m). */
  nozzleL: d(19.0, -1.55, -0.55),
  nozzleR: d(19.0, 1.55, -0.55),
  intakeL: d(7.2, -1.75, -0.65),
  intakeR: d(7.2, 1.75, -0.65),
  tailStingTip: d(20.1, 0, -0.2),
  pitotTip: d(-0.0, 0, -0.1),
};

export interface GearLegDef {
  id: 'nose' | 'mainL' | 'mainR';
  name: string;
  /** Wheel contact point with the strut fully extended (body axes). */
  contact: Vec3;
  /** Strut attachment (pivot) point (body axes), for drawing/retraction. */
  pivot: Vec3;
  strokeMax: number; // m
  stiffness: number; // N/m
  damping: number; // N·s/m
  steerable: boolean;
  braked: boolean;
  wheelRadius: number;
  twinWheel: boolean;
}

/** Landing gear [EST]. CG height above ground ≈ 2.1 m at static compression. */
export const GEAR: GearLegDef[] = [
  {
    id: 'nose',
    name: 'Nose landing gear (twin wheel)',
    contact: d(4.8, 0, -2.25),
    pivot: d(4.4, 0, -0.75),
    strokeMax: 0.35,
    stiffness: 4.0e5,
    damping: 4.0e4,
    steerable: true,
    braked: false,
    wheelRadius: 0.33,
    twinWheel: true,
  },
  {
    id: 'mainL',
    name: 'Left main landing gear',
    contact: d(12.3, -2.05, -2.25),
    pivot: d(11.4, -1.95, -0.8),
    strokeMax: 0.4,
    stiffness: 1.1e6,
    damping: 1.2e5,
    steerable: false,
    braked: true,
    wheelRadius: 0.48,
    twinWheel: false,
  },
  {
    id: 'mainR',
    name: 'Right main landing gear',
    contact: d(12.3, 2.05, -2.25),
    pivot: d(11.4, 1.95, -0.8),
    strokeMax: 0.4,
    stiffness: 1.1e6,
    damping: 1.2e5,
    steerable: false,
    braked: true,
    wheelRadius: 0.48,
    twinWheel: false,
  },
];

// ───────────────────────────── Helpers ─────────────────────────────

/** Area of a (possibly 3-D, planar) quadrilateral planform. */
export function planformArea(p: SurfacePlanform): number {
  const a = { x: p.tipLE.x - p.rootTE.x, y: p.tipLE.y - p.rootTE.y, z: p.tipLE.z - p.rootTE.z };
  const b = { x: p.tipTE.x - p.rootLE.x, y: p.tipTE.y - p.rootLE.y, z: p.tipTE.z - p.rootLE.z };
  const c = { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
  return 0.5 * Math.sqrt(c.x * c.x + c.y * c.y + c.z * c.z);
}

/** Point on the planform at spanwise fraction eta (0 root → 1 tip) and chord fraction xi (0 LE → 1 TE). */
export function planformPoint(p: SurfacePlanform, eta: number, xi: number): Vec3 {
  const le = {
    x: p.rootLE.x + (p.tipLE.x - p.rootLE.x) * eta,
    y: p.rootLE.y + (p.tipLE.y - p.rootLE.y) * eta,
    z: p.rootLE.z + (p.tipLE.z - p.rootLE.z) * eta,
  };
  const te = {
    x: p.rootTE.x + (p.tipTE.x - p.rootTE.x) * eta,
    y: p.rootTE.y + (p.tipTE.y - p.rootTE.y) * eta,
    z: p.rootTE.z + (p.tipTE.z - p.rootTE.z) * eta,
  };
  return { x: le.x + (te.x - le.x) * xi, y: le.y + (te.y - le.y) * xi, z: le.z + (te.z - le.z) * xi };
}

/**
 * The theoretical (gross) wing trapezoid used for reference quantities: the exposed-wing leading
 * and trailing edges extended to the aircraft centre line. Used by the VLM validation case.
 */
export const REFERENCE_TRAPEZOID = (() => {
  const le = (Y: number) => 8.6 + (Y - 2.55) * ((13.7 - 8.6) / (7.05 - 2.55));
  const te = (Y: number) => 15.5 + (Y - 2.55) * ((15.4 - 15.5) / (7.05 - 2.55));
  const rootChord = te(0) - le(0);
  const tipChord = te(7.05) - le(7.05);
  return {
    rootLE: d(le(0), 0, WING_Z),
    rootTE: d(te(0), 0, WING_Z),
    tipLE: d(le(7.05), 7.05, WING_Z),
    tipTE: d(te(7.05), 7.05, WING_Z),
    rootChord,
    tipChord,
    taper: tipChord / rootChord,
    area: ((rootChord + tipChord) / 2) * B_REF,
  };
})();
