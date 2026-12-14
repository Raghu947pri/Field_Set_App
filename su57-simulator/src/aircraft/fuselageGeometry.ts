/**
 * MODULE 2 — AIRCRAFT GEOMETRY: fuselage, nacelle, canopy, tail and detail loft definitions.
 *
 * Pure data + pure functions (no rendering imports). Consumed by the 3-D model builder
 * (`src/render/aircraftModel.ts`). Lifting surfaces, hinge lines, gear and nozzle positions
 * live in `geometry.ts`; this file only adds the body shapes that the flight model does not need.
 *
 * Coordinates: design frame — X aft from the nose tip, Y right, Z up from the fuselage
 * reference line, metres. Convert with `designToBody` from geometry.ts.
 *
 * Every number here is an engineering estimate [EST] scaled from published three-view drawings
 * and photographs (overall length/span/height are the public figures in geometry.ts). They define
 * a recognisable external shape for visualisation; they are not manufacturer lofts.
 */
import { Pchip } from '../core/interp';

export type Curve = (x: number) => number;

/** Monotone C¹ curve through (x, y) key points; flat extrapolation outside the range. */
export function curve(points: readonly (readonly [number, number])[]): Curve {
  const p = new Pchip(
    points.map((q) => q[0]),
    points.map((q) => q[1]),
  );
  return (x: number) => p.eval(x);
}

// ───────────────────────────── Fuselage ─────────────────────────────
/**
 * Cross-section model (one side, mirrored about Y = 0):
 *  upper surface  z = zc + ht·(1 − (|y|/wt)^mt)^(1/nt) + spine bump  for |y| < wt, z = zc out to w
 *  lower surface  z = zc − hb·(1 − (|y|/wb)^mb)^(1/nb)   for |y| < wb, and z = zc out to w
 * `w` is the chine / wing-blend half-width, `zc` its height. With nt > 1 the upper and lower
 * surfaces meet at the chine with a finite angle (a crisp chine line, as on the Su-57 forebody).
 * Where wb < w (or wt < w) the lower (upper) body is narrower than the chine and a thin "chine
 * shelf" is formed — the forebody shelf that flows into the LEVCONs above the intakes and widens
 * into the wing glove behind the LEVCON hinge line.
 */
export interface FuselageSection {
  X: number;
  w: number;
  wt: number; // upper-body half-width (outboard of it: flat chine shelf / LEVCON root)
  wb: number;
  zc: number;
  ht: number;
  hb: number;
  mt: number;
  nt: number;
  mb: number;
  nb: number;
  hs: number; // dorsal spine bump height
  ws: number; // dorsal spine half-width
  wOpen: number; // cockpit-opening / canopy-base half-width (grid line used everywhere)
}

export const FUSELAGE = {
  xStart: 0,
  xEnd: 17.8,
  /** Radome joint: the nose radome is a separate component forward of this station. */
  radomeJoint: 2.6,
  w: curve([
    [0, 0], [0.06, 0.07], [0.3, 0.17], [0.8, 0.3], [1.5, 0.45], [2.5, 0.63], [3.5, 0.83],
    [4.5, 1.05], [5.2, 1.27], [5.6, 1.42], [6.5, 1.47], [7.5, 1.49], [8.45, 1.52],
    [8.85, 2.3], [9.3, 2.4], [15.0, 2.42], [16.2, 2.38], [17.8, 2.3],
  ]),
  wt: curve([
    [0, 0], [0.06, 0.07], [0.3, 0.17], [0.8, 0.3], [1.5, 0.45], [2.5, 0.63], [3.5, 0.83],
    [4.5, 1.04], [5.2, 1.22], [5.6, 1.36], [6.5, 1.42], [8.75, 1.45], [9.2, 1.78], [9.7, 2.2],
    [10.3, 2.4], [15.0, 2.42], [16.2, 2.38], [17.8, 2.3],
  ]),
  wb: curve([
    [0, 0], [0.06, 0.07], [0.3, 0.17], [0.8, 0.3], [1.5, 0.45], [2.5, 0.63], [3.5, 0.8],
    [4.5, 0.95], [5.6, 1.03], [7.2, 1.07], [8.6, 1.1], [9.6, 2.1], [10.5, 2.4], [15.0, 2.42],
    [16.2, 2.38], [17.8, 2.3],
  ]),
  zc: curve([[0, -0.1], [2, -0.08], [4, -0.05], [5.6, 0.0], [8.6, 0.05], [15.5, 0.05], [17.8, 0.02]]),
  ht: curve([
    [0, 0], [0.06, 0.05], [0.3, 0.13], [0.8, 0.22], [1.5, 0.32], [2.5, 0.43], [3.5, 0.53],
    [4.5, 0.6], [5.5, 0.63], [7.2, 0.64], [8.3, 0.55], [9.0, 0.4], [10, 0.42], [12, 0.38],
    [14, 0.33], [15.5, 0.28], [17, 0.18], [17.8, 0.12],
  ]),
  hb: curve([
    [0, 0], [0.06, 0.05], [0.3, 0.13], [0.8, 0.24], [1.5, 0.36], [2.5, 0.5], [3.5, 0.62],
    [4.5, 0.74], [5.6, 0.8], [7.0, 0.74], [8.6, 0.55], [10, 0.42], [12, 0.36], [15, 0.32],
    [17, 0.22], [17.8, 0.15],
  ]),
  mt: curve([[0, 2], [5, 2], [8.2, 2], [9.5, 1.5], [17.8, 1.5]]),
  nt: curve([[0, 1.25], [5, 1.35], [8.2, 1.4], [9.5, 1.25], [17.8, 1.25]]),
  mb: curve([[0, 2], [17.8, 2]]),
  nb: curve([[0, 1.5], [6, 1.7], [9, 1.8], [17.8, 1.8]]),
  hs: curve([[0, 0], [6.8, 0], [7.4, 0.26], [8.5, 0.33], [9.2, 0.42], [10, 0.36], [12, 0.24], [13.5, 0.1], [15, 0], [17.8, 0]]),
  ws: curve([[0, 0.42], [6.8, 0.42], [9, 0.5], [13.5, 0.55], [17.8, 0.55]]),
  wOpen: curve([
    [0, 0], [1.0, 0.08], [3.0, 0.18], [3.95, 0.2], [4.3, 0.33], [4.7, 0.41], [5.3, 0.46],
    [6.1, 0.47], [6.8, 0.44], [7.35, 0.38], [8.0, 0.36], [9.0, 0.3], [17.8, 0.3],
  ]),
};

export function fuselageSection(X: number): FuselageSection {
  const f = FUSELAGE;
  const w = Math.max(0, f.w(X));
  return {
    X,
    w,
    wt: Math.min(w, Math.max(0, f.wt(X))),
    wb: Math.min(w, Math.max(0, f.wb(X))),
    zc: f.zc(X),
    ht: Math.max(0, f.ht(X)),
    hb: Math.max(0, f.hb(X)),
    mt: f.mt(X),
    nt: f.nt(X),
    mb: f.mb(X),
    nb: f.nb(X),
    hs: Math.max(0, f.hs(X)),
    ws: Math.max(0.05, f.ws(X)),
    wOpen: Math.min(Math.min(w, Math.max(0, f.wt(X))) * 0.95, Math.max(0, f.wOpen(X))),
  };
}

/** Upper-surface height at lateral offset y (design frame). */
export function fuselageUpperZ(s: FuselageSection, y: number): number {
  const a = Math.abs(y);
  if (s.wt <= 1e-9) return s.zc;
  const r = Math.min(1, a / s.wt);
  let z = s.zc + s.ht * Math.pow(Math.max(0, 1 - Math.pow(r, s.mt)), 1 / s.nt);
  if (s.hs > 0 && a < s.ws) z += s.hs * Math.pow(1 - (a / s.ws) * (a / s.ws), 1.5);
  return z;
}

/** Lower-surface height at lateral offset y (design frame). */
export function fuselageLowerZ(s: FuselageSection, y: number): number {
  const a = Math.abs(y);
  if (s.wb <= 1e-9 || a >= s.wb) return s.zc;
  const r = a / s.wb;
  return s.zc - s.hb * Math.pow(Math.max(0, 1 - Math.pow(r, s.mb)), 1 / s.nb);
}

/** Longitudinal stations used to loft the fuselage (refined near the nose and wing junction). */
export function fuselageStations(quality: 'high' | 'low'): number[] {
  const step = quality === 'high' ? 0.22 : 0.5;
  const xs = new Set<number>();
  const nose = quality === 'high'
    ? [0, 0.01, 0.03, 0.06, 0.1, 0.16, 0.24, 0.34, 0.46, 0.6, 0.78, 1.0, 1.25]
    : [0, 0.03, 0.1, 0.24, 0.46, 0.78, 1.25];
  nose.forEach((x) => xs.add(x));
  for (let x = 1.5; x < FUSELAGE.xEnd; x += step) xs.add(Math.round(x * 1000) / 1000);
  // Wing/LEVCON junction where the half-width grows quickly.
  for (let x = 8.4; x <= 9.6; x += quality === 'high' ? 0.06 : 0.15) xs.add(Math.round(x * 1000) / 1000);
  // Exact component boundaries.
  [FUSELAGE.radomeJoint, COCKPIT.xFront, COCKPIT.xRear, FUSELAGE.xEnd].forEach((x) => xs.add(x));
  return [...xs].filter((x) => x >= 0 && x <= FUSELAGE.xEnd).sort((a, b) => a - b);
}

// ───────────────────────────── Cockpit & canopy ─────────────────────────────

export const COCKPIT = {
  /** The fuselage skin is open between these stations for |y| < wOpen (covered by the canopy). */
  xFront: 3.95,
  xRear: 7.35,
  /** The canopy transparency continues aft over the dorsal spine and closes here. */
  canopyEnd: 7.95,
  /** Absolute canopy top height (design Z). */
  canopyTop: curve([
    [3.95, 0.5], [4.3, 0.8], [4.7, 0.98], [5.2, 1.13], [5.6, 1.2], [6.1, 1.22], [6.7, 1.16],
    [7.35, 1.02], [7.7, 0.96], [7.95, 0.93],
  ]),
  /** Canopy base half-width aft of the opening (over the spine). */
  canopyRearHalfWidth: curve([[7.35, 0.38], [7.6, 0.3], [7.8, 0.18], [7.95, 0.0]]),
  /** Windscreen frame station. */
  windscreenArchX: 4.32,
  floorZ: 0.12,
  panel: { X: 4.45, zBottom: 0.45, zTop: 0.83, halfWidth: 0.36, tiltDeg: 18 },
  coaming: { X: 4.4, depth: 0.16, z: 0.86, halfWidth: 0.34 },
  /** Three MFD planes: [Y centre, Z centre, width, height]. */
  mfds: [
    [-0.175, 0.62, 0.3, 0.24],
    [0.175, 0.62, 0.3, 0.24],
    [0.0, 0.79, 0.16, 0.07],
  ] as const,
  seat: { X: 6.0, zPan: 0.35, zTop: 1.17, halfWidth: 0.27 },
  stick: { X: 5.05, zBase: 0.28, zTop: 0.66 },
  throttle: { X: 5.35, Y: -0.33, z: 0.55 },
  hud: { X: 4.62, z0: 0.88, z1: 1.03, halfWidth: 0.1 },
};

// ───────────────────────────── Nacelles & intakes ─────────────────────────────

export interface NacelleSection {
  X: number;
  cy: number; // centre Y (right side; mirror for left)
  cz: number; // centre Z
  hw: number; // half-width
  hh: number; // half-height
  n: number; // superellipse exponent (2 = ellipse … large = rectangle)
  trap: number; // trapezoid skew: width multiplier 1 + trap·(z/hh) (wider at the top)
}

export const NACELLE = {
  /** Upper intake lip station (the intake face is raked: the lower lip is further aft). */
  xLip: 7.2,
  rake: 0.45,
  rakeFade: 1.6,
  xEnd: 17.9,
  cy: curve([[7.2, 1.75], [9, 1.69], [11, 1.59], [13, 1.55], [17.9, 1.55]]),
  cz: curve([[7.2, -0.63], [9, -0.61], [11, -0.57], [13, -0.55], [17.9, -0.55]]),
  hw: curve([[7.2, 0.48], [8.2, 0.52], [9.5, 0.57], [11, 0.6], [13, 0.61], [15.5, 0.62], [17.9, 0.6]]),
  hh: curve([[7.2, 0.5], [9, 0.52], [11, 0.55], [13, 0.58], [15.5, 0.61], [17.9, 0.6]]),
  n: curve([[7.2, 5], [10, 4], [13, 3], [15.5, 2.2], [17.9, 2]]),
  trap: curve([[7.2, 0.14], [10, 0.08], [13, 0], [17.9, 0]]),
  /** Intake duct (dark interior) runs from the lip to the compressor face. */
  ductEnd: 10.5,
  ductInset: 0.06,
};

export function nacelleSection(X: number): NacelleSection {
  return {
    X,
    cy: NACELLE.cy(X),
    cz: NACELLE.cz(X),
    hw: NACELLE.hw(X),
    hh: NACELLE.hh(X),
    n: NACELLE.n(X),
    trap: NACELLE.trap(X),
  };
}

/**
 * Point on a nacelle ring (right side) for parameter t ∈ [0, 2π): t = 0 outboard, π/2 top.
 * Returns design-frame (Y, Z) plus the normalised height zr ∈ [−1, 1] used for the lip rake.
 */
export function nacelleRingPoint(s: NacelleSection, t: number, inset = 0): { Y: number; Z: number; zr: number } {
  const c = Math.cos(t), sn = Math.sin(t);
  const e = 2 / s.n;
  const cy = Math.sign(c) * Math.pow(Math.abs(c), e);
  const sz = Math.sign(sn) * Math.pow(Math.abs(sn), e);
  const hh = Math.max(0.01, s.hh - inset);
  const hw = Math.max(0.01, s.hw - inset);
  const z = hh * sz;
  const widen = 1 + s.trap * (z / hh);
  return { Y: s.cy + hw * cy * widen, Z: s.cz + z, zr: sz };
}

/** X offset of a nacelle/duct ring vertex: the raked intake face fades out aft of the lip. */
export function nacelleRakeOffset(X: number, zr: number): number {
  const fade = Math.max(0, 1 - (X - NACELLE.xLip) / NACELLE.rakeFade);
  return NACELLE.rake * fade * fade * (1 - zr) * 0.5;
}

// ───────────────────────────── Tail sting, booms, engines, nozzles ─────────────────────────────

export interface BodyOfRevolution {
  x0: number;
  x1: number;
  cy: number;
  cz: number;
  r: Curve;
  /** Height-to-width ratio of the (elliptic) section. */
  squash: number;
}

/** Central tail sting between the engines (extends past the nozzles). */
export const TAIL_STING: BodyOfRevolution = {
  x0: 15.6,
  x1: 20.1,
  cy: 0,
  cz: -0.2,
  r: curve([[15.6, 0.5], [16.5, 0.44], [18, 0.38], [19.2, 0.31], [19.7, 0.22], [19.95, 0.11], [20.1, 0]]),
  squash: 0.85,
};

/** Tail booms outboard of the nacelles carrying the stabilator pivots (right side; mirrored). */
export const TAIL_BOOM: BodyOfRevolution = {
  x0: 14.2,
  x1: 19.7,
  cy: 2.3,
  cz: -0.22,
  r: curve([[14.2, 0.02], [14.6, 0.15], [15.5, 0.21], [17.4, 0.22], [18.7, 0.17], [19.4, 0.08], [19.7, 0.0]]),
  squash: 0.7,
};

/** Simplified engine core (visible in x-ray / exploded views). */
export const ENGINE_CORE = {
  x0: 10.55,
  x1: 17.95,
  cz: -0.55,
  cy: 1.55,
  r: curve([[10.55, 0.47], [11.5, 0.5], [13.5, 0.46], [15.0, 0.48], [17.95, 0.5]]),
};

export const NOZZLE = {
  /** Pivot / nozzle base station; the exit plane is KEY_POINTS.nozzle{L,R} (X = 19.0). */
  pivotX: 17.95,
  baseRadius: 0.6,
  exitRadiusMin: 0.47,
  exitRadiusMax: 0.58,
  petals: 18,
};

// ───────────────────────────── Sensors ─────────────────────────────

/** Infrared search-and-track ball ahead of the windscreen, offset to starboard. */
export const IRST = { X: 3.3, Y: 0.22, radius: 0.16, protrusion: 0.07 };

/** Air-data probes on the forward fuselage sides. */
export const PITOTS = [
  { X: 2.95, side: 1 as const, length: 0.42, radius: 0.016 },
  { X: 2.95, side: -1 as const, length: 0.42, radius: 0.016 },
];

// ───────────────────────────── Landing-gear bays (doors) ─────────────────────────────

export const GEAR_BAYS = {
  /** Nose bay under the forebody; two doors hinged along the outer edges. */
  nose: { x0: 4.25, x1: 5.95, halfWidth: 0.22 },
  /** Main bays on the underside of each nacelle (right side; mirrored). */
  main: { x0: 11.75, x1: 13.6, y0: 1.72, y1: 2.14, z: -1.13 },
  /** Retraction kinematics (body-axis rotations about the gear pivot, radians). */
  noseStowPitch: -90 * (Math.PI / 180),
  mainStowPitch: -60 * (Math.PI / 180),
  mainStowRoll: 10 * (Math.PI / 180),
};
