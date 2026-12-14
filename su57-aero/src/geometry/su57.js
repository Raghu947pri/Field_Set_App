// Su-57 external-configuration parameter set with data provenance.
//
// Frame: origin at the nose tip, +x aft along the fuselage reference line (FRL),
// +y to starboard, +z up. Lengths in metres, angles in degrees.
//
// Provenance codes (shown in the UI and docs):
//   PUB  publicly reported figure from secondary sources (e.g. P. Butowski's estimates
//        repeated by most references). Not manufacturer-certified.
//   EST  estimated by this model from public photographs / three-view proportions.
//        Typical uncertainty ±5–10 % on lengths, ±3–5° on angles.
//   ASM  modelling assumption where no public information exists (e.g. aerofoils).
//   MOD  modelling convenience (e.g. buried roots that guarantee watertight unions).

export const PROVENANCE = {
  PUB: 'Publicly reported (secondary sources; not manufacturer-certified)',
  EST: 'Estimated from public imagery / three-view proportions',
  ASM: 'Modelling assumption — no public data',
  MOD: 'Modelling convenience (watertight assembly)',
};

const P = (key, value, unit, src, label, note = '', group = 'misc') => ({ key, value, unit, src, label, note, group });

export const PARAMS = [
  // ---- Published overall figures -------------------------------------------------
  P('length', 20.1, 'm', 'PUB', 'Overall length', 'Production airframe with longer tail stinger; T-50 prototypes ≈19.8 m', 'overall'),
  P('span', 14.1, 'm', 'PUB', 'Wing span', 'Production wingtips; prototypes ≈13.95 m', 'overall'),
  P('Sref', 78.8, 'm²', 'PUB', 'Reference wing area', 'Definition of the reference area is not published', 'overall'),
  P('heightGear', 4.6, 'm', 'PUB', 'Height (on gear)', 'Sources range 4.6–4.8 m', 'overall'),
  P('massNormalTO', 25000, 'kg', 'PUB', 'Normal take-off mass', 'Widely quoted; listed for context, not used by the analysis', 'overall'),
  P('massMTO', 35000, 'kg', 'PUB', 'Maximum take-off mass', 'Listed for context', 'overall'),
  P('machMax', 2.0, '-', 'PUB', 'Maximum Mach number', 'Sets the upper end of the Mach slider range (2.2)', 'overall'),
  P('ceiling', 20000, 'm', 'PUB', 'Service ceiling', 'Sets the altitude slider range', 'overall'),

  // ---- Wing planform ---------------------------------------------------------------
  P('wingSweepLE', 48, '°', 'EST', 'Wing leading-edge sweep', 'Secondary analyses quote ≈48°; consistent with plan-view imagery', 'wing'),
  P('wingSweepTE', -14, '°', 'EST', 'Wing trailing-edge sweep (−: forward)', 'Secondary analyses quote ≈14°; sign estimated from imagery', 'wing'),
  P('wingTipChord', 0.9, 'm', 'EST', 'Wing tip chord', '', 'wing'),
  P('wingTipLEx', 13.23, 'm', 'EST', 'Wing tip leading-edge station x', '', 'wing'),
  P('wingKinkY', 2.8, 'm', 'EST', 'LERX / wing leading-edge kink, y', '', 'wing'),
  P('wingZ', 0.1, 'm', 'EST', 'Wing chord-plane height z', '', 'wing'),
  P('wingRootY', 0.62, 'm', 'MOD', 'Buried wing-root station y', 'Inside fuselage so the union is watertight', 'wing'),
  P('wingDihedral', 0, '°', 'ASM', 'Wing dihedral', '', 'wing'),
  P('wingTwistTip', 0, '°', 'ASM', 'Tip twist (+ nose-up)', 'Linear from root', 'wing'),
  P('tcRoot', 0.055, '-', 'ASM', 'Thickness/chord at root', 'NACA modified 4-digit family', 'wing'),
  P('tcKink', 0.048, '-', 'ASM', 'Thickness/chord at kink', '', 'wing'),
  P('tcTip', 0.035, '-', 'ASM', 'Thickness/chord at tip', '', 'wing'),
  P('tMaxPos', 0.4, '-', 'ASM', 'Chordwise position of max thickness', '', 'wing'),
  P('leIndexOuter', 3, '-', 'ASM', 'Outer-wing LE radius index (0 sharp, 6 NACA std)', 'LERX/LEVCON edges are sharp (index 0)', 'wing'),
  P('teThick', 0.004, 'm', 'MOD', 'Blunt trailing-edge thickness', 'Finite TE for robust meshing', 'wing'),

  // ---- LERX / LEVCON ---------------------------------------------------------------
  P('lerxApexX', 4.3, 'm', 'EST', 'LEVCON apex station x', '', 'lerx'),
  P('lerxApexY', 0.72, 'm', 'EST', 'LEVCON apex y (forebody chine)', '', 'lerx'),
  P('levconHingeX', 7.2, 'm', 'EST', 'LEVCON hinge line x', 'Hinge location not published', 'lerx'),
  P('levconTipY', 2.12, 'm', 'EST', 'LEVCON outer extent y', '', 'lerx'),

  // ---- Control surfaces -----------------------------------------------------------
  P('leFlapY0', 2.85, 'm', 'EST', 'LE flap inboard edge y', '', 'controls'),
  P('leFlapY1', 6.8, 'm', 'EST', 'LE flap outboard edge y', '', 'controls'),
  P('leFlapHinge', 0.15, 'c', 'EST', 'LE flap hinge (fraction of local chord)', '', 'controls'),
  P('flaperonY0', 2.7, 'm', 'EST', 'Flaperon inboard edge y', '', 'controls'),
  P('flaperonY1', 4.78, 'm', 'EST', 'Flaperon outboard edge y', '', 'controls'),
  P('flaperonHinge', 0.75, 'c', 'EST', 'Flaperon hinge (fraction of outer-wing chord)', '', 'controls'),
  P('aileronY0', 4.78, 'm', 'EST', 'Aileron inboard edge y', '', 'controls'),
  P('aileronY1', 6.7, 'm', 'EST', 'Aileron outboard edge y', '', 'controls'),
  P('aileronHinge', 0.73, 'c', 'EST', 'Aileron hinge (fraction of local chord)', '', 'controls'),

  // ---- All-moving horizontal tail (stabilator) ---------------------------------------
  P('stabRootY', 2.52, 'm', 'MOD', 'Stabilator root y (sealed into boom)', '', 'tail'),
  P('stabTipY', 4.8, 'm', 'EST', 'Stabilator tip y', '', 'tail'),
  P('stabRootLEx', 15.7, 'm', 'EST', 'Stabilator root LE x', '', 'tail'),
  P('stabSweepLE', 48, '°', 'EST', 'Stabilator LE sweep', 'Planform-aligned with wing LE', 'tail'),
  P('stabSweepTE', -14, '°', 'EST', 'Stabilator TE sweep', 'Planform-aligned with wing TE', 'tail'),
  P('stabTipChord', 0.66, 'm', 'EST', 'Stabilator tip chord', '', 'tail'),
  P('stabZ', 0.02, 'm', 'EST', 'Stabilator chord-plane z', '', 'tail'),
  P('stabPivot', 0.4, 'c', 'ASM', 'Stabilator pivot (fraction of root chord)', '', 'tail'),
  P('stabTcRoot', 0.045, '-', 'ASM', 'Stabilator t/c root', '', 'tail'),
  P('stabTcTip', 0.035, '-', 'ASM', 'Stabilator t/c tip', '', 'tail'),

  // ---- All-moving vertical tails ---------------------------------------------------
  P('finRootLEx', 13.9, 'm', 'EST', 'Fin root LE x', '', 'tail'),
  P('finRootY', 2.36, 'm', 'EST', 'Fin root y (on tail boom)', '', 'tail'),
  P('finRootZ', 0.15, 'm', 'MOD', 'Fin root z (sealed into boom)', '', 'tail'),
  P('finRootChord', 3.5, 'm', 'EST', 'Fin root chord', '', 'tail'),
  P('finTipChord', 1.2, 'm', 'EST', 'Fin tip chord', '', 'tail'),
  P('finSpan', 2.65, 'm', 'EST', 'Fin span along cant axis', 'Set so the fin tip suits the published 4.6 m height', 'tail'),
  P('finSweepLE', 47, '°', 'EST', 'Fin LE sweep', '', 'tail'),
  P('finCant', 26, '°', 'EST', 'Fin outward cant from vertical', 'Not published; estimated from frontal imagery', 'tail'),
  P('finPivot', 0.45, 'c', 'ASM', 'Fin pivot (fraction of root chord)', '', 'tail'),
  P('finTcRoot', 0.045, '-', 'ASM', 'Fin t/c root', '', 'tail'),
  P('finTcTip', 0.035, '-', 'ASM', 'Fin t/c tip', '', 'tail'),

  // ---- Propulsion integration ------------------------------------------------------
  P('nacY', 1.55, 'm', 'EST', 'Engine axis y', '', 'propulsion'),
  P('nacZ', -0.42, 'm', 'EST', 'Engine axis z', '', 'propulsion'),
  P('nacR', 0.6, 'm', 'EST', 'Aft nacelle radius', '', 'propulsion'),
  P('lipX', 6.45, 'm', 'EST', 'Intake lip x (inner-top corner)', '', 'propulsion'),
  P('lipRakeY', 0.4, '-', 'EST', 'Intake lip sweep dx/dy (plan view)', '', 'propulsion'),
  P('lipRakeZ', 0.316, '-', 'EST', 'Intake lip rake dx/dz (side view; lower lip forward)', '', 'propulsion'),
  P('intakeInnerY', 0.95, 'm', 'EST', 'Intake inner wall y (diverter side)', '', 'propulsion'),
  P('lipThick', 0.035, 'm', 'ASM', 'Intake lip thickness', '', 'propulsion'),
  P('engineFaceX', 9.3, 'm', 'MOD', 'Engine-face boundary station x', 'Placed at a convenient duct depth for CFD', 'propulsion'),
  P('engineFaceR', 0.44, 'm', 'EST', 'Engine-face radius', '', 'propulsion'),
  P('nozzleExitX', 19.05, 'm', 'EST', 'Nozzle exit x', '', 'propulsion'),
  P('nozzleExitR', 0.525, 'm', 'EST', 'Nozzle exit outer radius', 'Nozzle area varies in flight (not modelled)', 'propulsion'),
  P('boomY', 2.36, 'm', 'EST', 'Tail-boom axis y', '', 'propulsion'),
];

export function defaultParams() {
  const o = {};
  for (const p of PARAMS) o[p.key] = p.value;
  return o;
}

// Fuselage cross-section keyframes (all EST). Section family: upper lobe
// z = zc + (zt-zc)(1-|y/yc|^pu)^(1/qu), lower lobe z = zc - (zc-zb)(1-|y/yc|^pl)^(1/ql).
// q≈1 gives a crisp chine, q≈2 a rounded side.
export const FUSELAGE = [
  { x: 0.25, zt: 0.06, zc: -0.004, yc: 0.072, zb: -0.055, pu: 2.0, qu: 1.25, pl: 2.0, ql: 1.15 },
  { x: 0.6, zt: 0.135, zc: -0.01, yc: 0.16, zb: -0.12, pu: 2.0, qu: 1.25, pl: 2.0, ql: 1.15 },
  { x: 1.2, zt: 0.24, zc: -0.018, yc: 0.285, zb: -0.215, pu: 2.0, qu: 1.25, pl: 2.1, ql: 1.2 },
  { x: 2.0, zt: 0.35, zc: -0.028, yc: 0.415, zb: -0.315, pu: 2.0, qu: 1.25, pl: 2.2, ql: 1.25 },
  { x: 3.0, zt: 0.465, zc: -0.03, yc: 0.545, zb: -0.42, pu: 2.0, qu: 1.25, pl: 2.4, ql: 1.3 },
  { x: 3.9, zt: 0.545, zc: 0.0, yc: 0.645, zb: -0.5, pu: 2.05, qu: 1.25, pl: 2.6, ql: 1.35 },
  { x: 4.6, zt: 0.59, zc: 0.05, yc: 0.725, zb: -0.55, pu: 2.1, qu: 1.25, pl: 2.8, ql: 1.4 },
  { x: 5.5, zt: 0.625, zc: 0.09, yc: 0.775, zb: -0.6, pu: 2.25, qu: 1.28, pl: 3.0, ql: 1.45 },
  { x: 6.4, zt: 0.67, zc: 0.1, yc: 0.81, zb: -0.65, pu: 2.4, qu: 1.3, pl: 3.1, ql: 1.5 },
  { x: 7.2, zt: 0.715, zc: 0.1, yc: 0.84, zb: -0.69, pu: 2.6, qu: 1.35, pl: 3.2, ql: 1.55 },
  { x: 8.2, zt: 0.65, zc: 0.1, yc: 0.92, zb: -0.725, pu: 2.3, qu: 1.5, pl: 3.2, ql: 1.6 },
  { x: 9.5, zt: 0.555, zc: 0.1, yc: 1.0, zb: -0.745, pu: 2.1, qu: 1.6, pl: 3.2, ql: 1.6 },
  { x: 11.0, zt: 0.49, zc: 0.1, yc: 1.05, zb: -0.755, pu: 2.0, qu: 1.6, pl: 3.2, ql: 1.6 },
  { x: 13.0, zt: 0.425, zc: 0.1, yc: 1.07, zb: -0.75, pu: 2.0, qu: 1.6, pl: 3.2, ql: 1.6 },
  { x: 15.0, zt: 0.335, zc: 0.08, yc: 1.03, zb: -0.68, pu: 2.0, qu: 1.6, pl: 3.0, ql: 1.6 },
  { x: 16.5, zt: 0.265, zc: 0.05, yc: 0.92, zb: -0.52, pu: 2.1, qu: 1.65, pl: 2.6, ql: 1.6 },
  { x: 17.6, zt: 0.205, zc: 0.0, yc: 0.58, zb: -0.3, pu: 2.3, qu: 1.7, pl: 2.4, ql: 1.7 },
  { x: 18.6, zt: 0.155, zc: -0.01, yc: 0.44, zb: -0.2, pu: 2.3, qu: 1.8, pl: 2.3, ql: 1.8 },
  { x: 19.5, zt: 0.1, zc: -0.01, yc: 0.26, zb: -0.12, pu: 2.1, qu: 1.9, pl: 2.1, ql: 1.9 },
  { x: 19.95, zt: 0.04, zc: -0.01, yc: 0.09, zb: -0.05, pu: 2.0, qu: 2.0, pl: 2.0, ql: 2.0 },
];

// Canopy keyframes (EST): top height and half-width; the sill is computed from the
// fuselage surface so the bubble always seats into the fuselage.
export const CANOPY = [
  { x: 4.0, zt: 0.6, w: 0.2 },
  { x: 4.25, zt: 0.78, w: 0.33 },
  { x: 4.6, zt: 0.97, w: 0.42 },
  { x: 5.1, zt: 1.12, w: 0.47 },
  { x: 5.7, zt: 1.19, w: 0.485 },
  { x: 6.4, zt: 1.15, w: 0.465 },
  { x: 7.05, zt: 1.04, w: 0.4 },
  { x: 7.6, zt: 0.9, w: 0.28 },
  { x: 7.95, zt: 0.8, w: 0.14 },
];

// Nacelle outer-section keyframes (EST). Section: superellipse of exponent n, centre
// height zc, half-height b, inner wall at yIn, width varying linearly from Wb (bottom)
// to Wt (top) so the inboard wall stays plumb and the outboard wall is raked.
export const NACELLE = [
  { x: 6.45, yIn: 0.95, Wt: 0.7, Wb: 0.94, zc: -0.575, b: 0.475, n: 9 },
  { x: 7.3, yIn: 0.8, Wt: 0.99, Wb: 1.19, zc: -0.52, b: 0.53, n: 6 },
  { x: 8.5, yIn: 0.78, Wt: 1.18, Wb: 1.4, zc: -0.47, b: 0.57, n: 4.2 },
  { x: 10.5, yIn: 0.78, Wt: 1.27, Wb: 1.45, zc: -0.46, b: 0.56, n: 3.4 },
  { x: 13.5, yIn: 0.78, Wt: 1.29, Wb: 1.43, zc: -0.44, b: 0.55, n: 3.0 },
  { x: 15.8, yIn: 0.82, Wt: 1.3, Wb: 1.36, zc: -0.43, b: 0.57, n: 2.5 },
  { x: 17.0, yIn: 0.9, Wt: 1.25, Wb: 1.25, zc: -0.42, b: 0.6, n: 2.1 },
  { x: 17.7, yIn: 0.95, Wt: 1.2, Wb: 1.2, zc: -0.42, b: 0.6, n: 2.0 },
];

// Intake duct keyframes (EST/MOD): from the lip (outer section inset by the lip
// thickness) to a circular engine-face boundary.
export const DUCT = [
  { x: 6.45, yIn: 0.985, Wt: 0.63, Wb: 0.87, zc: -0.575, b: 0.44, n: 9 },
  { x: 7.1, yIn: 0.99, Wt: 0.68, Wb: 0.86, zc: -0.56, b: 0.43, n: 5 },
  { x: 8.2, yIn: 1.03, Wt: 0.82, Wb: 0.87, zc: -0.5, b: 0.43, n: 3 },
  { x: 9.3, yIn: 1.06, Wt: 0.88, Wb: 0.88, zc: -0.47, b: 0.44, n: 2 },
];

// Tail boom keyframes (EST): superellipse sections about (boomY, zc).
export const BOOM = [
  { x: 13.4, w: 0.02, h: 0.02, zc: 0.02 },
  { x: 13.8, w: 0.16, h: 0.13, zc: 0.02 },
  { x: 14.4, w: 0.25, h: 0.22, zc: 0.02 },
  { x: 15.2, w: 0.28, h: 0.25, zc: 0.02 },
  { x: 17.6, w: 0.28, h: 0.24, zc: 0.02 },
  { x: 18.5, w: 0.23, h: 0.18, zc: 0.02 },
  { x: 19.1, w: 0.13, h: 0.1, zc: 0.02 },
  { x: 19.4, w: 0.02, h: 0.02, zc: 0.02 },
];

// Nozzle meridian (x, r) about the engine axis (EST). Outer skin → lip → inner wall.
export const NOZZLE = {
  outer: [
    [17.45, 0.6],
    [17.8, 0.6],
    [18.2, 0.588],
    [18.6, 0.56],
    [19.0, 0.53],
    [19.05, 0.525],
  ],
  inner: [
    [19.05, 0.485],
    [18.95, 0.482],
    [18.8, 0.476],
    [18.65, 0.472],
  ],
};
