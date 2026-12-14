// Parametric construction of the Su-57 outer mould line as separate, closed,
// consistently oriented components. Every movable surface is its own solid with a
// hinge axis; hinge junctions are sealed by matching semicircular "hinge cylinders"
// on both sides, so any deflection still yields a watertight union.

import { MeshBuilder, mirrorY, concatMeshes } from './mesh.js';
import { modifiedNaca4, sectionPiece, pieceRing } from './airfoil.js';
import { DEG, keyframes, lerp, clamp, smoothstep, resampleByArc, v3 } from './math.js';
import { defaultParams, FUSELAGE, CANOPY, NACELLE, DUCT, BOOM, NOZZLE } from './su57.js';

// ------------------------------------------------------------------------------------
// Planform layout (shared by geometry, VLM lattice and drawings)
// ------------------------------------------------------------------------------------
export function makeLayout(p = defaultParams()) {
  const semi = p.span / 2;
  const tLE = Math.tan(p.wingSweepLE * DEG);
  const tTE = Math.tan(-p.wingSweepTE * DEG); // forward-swept TE: x decreases outboard
  const xKink = p.wingTipLEx - (semi - p.wingKinkY) * tLE;
  const lerxSlope = (p.wingKinkY - p.lerxApexY) / (xKink - p.lerxApexX); // dy/dx
  const xTEtip = p.wingTipLEx + p.wingTipChord;
  const xLEouter = (y) => xKink + (y - p.wingKinkY) * tLE;
  const xLE = (y) => (y <= p.wingKinkY ? p.lerxApexX + (y - p.lerxApexY) / lerxSlope : xLEouter(y));
  const xTE = (y) => xTEtip + (semi - y) * tTE;
  const chord = (y) => xTE(y) - xLE(y);
  const tc = (y) =>
    y <= p.wingKinkY
      ? lerp(p.tcRoot, p.tcKink, clamp((y - p.wingRootY) / (p.wingKinkY - p.wingRootY), 0, 1))
      : lerp(p.tcKink, p.tcTip, clamp((y - p.wingKinkY) / (semi - p.wingKinkY), 0, 1));
  const leIndex = (y) => p.leIndexOuter * smoothstep(p.wingKinkY, p.wingKinkY + 0.4, y);
  const thick = (y) => modifiedNaca4(tc(y), p.tMaxPos, leIndex(y), (0.5 * p.teThick) / chord(y));

  // Straight hinge line through two end stations at a fraction of the outer-wing chord.
  const hingeLine = (y0, y1, frac) => {
    const xa = xLEouter(y0) + frac * (xTE(y0) - xLEouter(y0));
    const xb = xLEouter(y1) + frac * (xTE(y1) - xLEouter(y1));
    return (y) => xa + ((xb - xa) * (y - y0)) / (y1 - y0);
  };
  const flapHinge = hingeLine(p.flaperonY0, p.flaperonY1, p.flaperonHinge);
  const ailHinge = hingeLine(p.aileronY0, p.aileronY1, p.aileronHinge);
  const leHinge = (y) => xLE(y) + p.leFlapHinge * chord(y);

  // Reference trapezoid: outer-wing LE and TE lines extended to the centreline.
  const c0 = xTE(0) - xLEouter(0);
  const lam = p.wingTipChord / c0;
  const trapArea = (c0 + p.wingTipChord) * semi;
  const mac = (2 / 3) * c0 * ((1 + lam + lam * lam) / (1 + lam));
  const yMac = (p.span / 6) * ((1 + 2 * lam) / (1 + lam));
  const xMacLE = xLEouter(yMac);

  // Stabilator & fin planforms.
  const sTLE = Math.tan(p.stabSweepLE * DEG);
  const sTTE = Math.tan(-p.stabSweepTE * DEG);
  const stabRootChord = p.stabTipChord + (p.stabTipY - p.stabRootY) * (sTLE + sTTE);
  const stab = {
    y0: p.stabRootY,
    y1: p.stabTipY,
    xLE: (y) => p.stabRootLEx + (y - p.stabRootY) * sTLE,
    chord: (y) => stabRootChord - (y - p.stabRootY) * (sTLE + sTTE),
    rootChord: stabRootChord,
    z: p.stabZ,
    pivotX: p.stabRootLEx + p.stabPivot * stabRootChord,
  };
  const cant = p.finCant * DEG;
  const fin = {
    root: [p.finRootLEx, p.finRootY, p.finRootZ],
    eSpan: [0, Math.sin(cant), Math.cos(cant)],
    eNorm: [0, -Math.cos(cant), Math.sin(cant)],
    span: p.finSpan,
    xLE: (s) => p.finRootLEx + s * Math.tan(p.finSweepLE * DEG),
    chord: (s) => lerp(p.finRootChord, p.finTipChord, s / p.finSpan),
    pivotX: p.finRootLEx + p.finPivot * p.finRootChord,
  };

  return {
    p,
    semi,
    xKink,
    xLE,
    xTE,
    xLEouter,
    chord,
    tc,
    leIndex,
    thick,
    flapHinge,
    ailHinge,
    leHinge,
    ref: { S: p.Sref, b: p.span, c: mac, trapArea, c0, lambda: lam, yMac, xMacLE, AR: (p.span * p.span) / p.Sref },
    stab,
    fin,
    lerxSweep: Math.atan(1 / lerxSlope) / DEG,
  };
}

// ------------------------------------------------------------------------------------
// Fuselage
// ------------------------------------------------------------------------------------
let FUSE_KF = null;
function fuseSectionFn() {
  if (!FUSE_KF) FUSE_KF = keyframes(FUSELAGE);
  return FUSE_KF;
}

export function fuselageHalfCurve(s, nU, nL) {
  // Dense sampling of both lobes then arc-length resampling with clustering at the chine.
  const up = [];
  const K = 240;
  for (let k = 0; k <= K; k++) {
    const t = Math.sin((Math.PI / 2) * (k / K));
    const y = s.yc * t;
    const z = s.zc + (s.zt - s.zc) * Math.pow(Math.max(0, 1 - Math.pow(t, s.pu)), 1 / s.qu);
    up.push([y, z]);
  }
  const lo = [];
  for (let k = 0; k <= K; k++) {
    const t = 1 - Math.cos((Math.PI / 2) * (k / K)); // dense near chine
    const y = s.yc * (1 - t);
    const z = s.zc - (s.zc - s.zb) * Math.pow(Math.max(0, 1 - Math.pow(1 - t, s.pl)), 1 / s.ql);
    lo.push([y, z]);
  }
  const U = resampleByArc(up, nU, (t) => 0.55 * t + 0.45 * Math.sin((Math.PI / 2) * t));
  const L = resampleByArc(lo, nL, (t) => 0.55 * t + 0.45 * (1 - Math.cos((Math.PI / 2) * t)));
  return U.concat(L.slice(1)); // top → chine → bottom
}

// Height of the fuselage upper surface at (x, y) — used to seat the canopy.
export function fuselageUpperZ(x, y) {
  const s = fuseSectionFn()(x);
  const t = clamp(Math.abs(y) / s.yc, 0, 1);
  return s.zc + (s.zt - s.zc) * Math.pow(Math.max(0, 1 - Math.pow(t, s.pu)), 1 / s.qu);
}

function symmetricRing(half, x, yOff = 0) {
  // half: [[y, z]] from top (y=0) round to bottom (y=0). Ring index 0 = top.
  const ring = half.map(([y, z]) => [x, yOff + y, z]);
  for (let k = half.length - 2; k >= 1; k--) ring.push([x, yOff - half[k][0], half[k][1]]);
  return ring;
}

function buildFuselage(p, res) {
  const sec = fuseSectionFn();
  const L = p.length;
  const n = Math.max(24, Math.round(150 * res));
  const nU = Math.max(6, Math.round(24 * res));
  const nL = Math.max(5, Math.round(20 * res));
  const mb = new MeshBuilder();
  const rings = [];
  const xs = [];
  for (let i = 1; i < n; i++) {
    const t = i / n;
    xs.push(L * (t - (0.86 * Math.sin(2 * Math.PI * t)) / (2 * Math.PI)));
  }
  for (const x of xs) {
    const s = sec(clamp(x, FUSELAGE[0].x * 0.0, L));
    // Shrink smoothly to the poles inside the first / last keyframe.
    let f = 1;
    if (x < FUSELAGE[0].x) f = x / FUSELAGE[0].x; // conical radome tip
    const last = FUSELAGE[FUSELAGE.length - 1].x;
    if (x > last) f = Math.sqrt(Math.max(0, (L - x) / (L - last)));
    const ss = { ...s, zt: s.zc + (s.zt - s.zc) * f, zb: s.zc + (s.zb - s.zc) * f, yc: s.yc * f };
    ss.yc = Math.max(ss.yc, 1e-4);
    rings.push(mb.ring(symmetricRing(fuselageHalfCurve(ss, nU, nL), x)));
  }
  mb.loft(rings);
  const s0 = sec(0);
  mb.pole(mb.v([0, 0, s0.zc]), rings[0], true);
  const sl = sec(L);
  mb.pole(mb.v([L, 0, sl.zc]), rings[rings.length - 1], false);
  return mb.build();
}

// ------------------------------------------------------------------------------------
// Canopy
// ------------------------------------------------------------------------------------
function buildCanopy(p, res) {
  const kf = keyframes(CANOPY);
  const x0 = CANOPY[0].x - 0.08;
  const x1 = CANOPY[CANOPY.length - 1].x + 0.12;
  const n = Math.max(10, Math.round(44 * res));
  const nU = Math.max(6, Math.round(16 * res));
  const nL = Math.max(3, Math.round(6 * res));
  const mb = new MeshBuilder();
  mb.patch('canopy');
  const rings = [];
  for (let i = 1; i < n; i++) {
    const x = lerp(x0, x1, 0.5 * (1 - Math.cos((Math.PI * i) / n)));
    const c = kf(clamp(x, CANOPY[0].x, CANOPY[CANOPY.length - 1].x));
    let f = 1;
    if (x < CANOPY[0].x) f = Math.sqrt((x - x0) / (CANOPY[0].x - x0));
    if (x > CANOPY[CANOPY.length - 1].x) f = Math.sqrt((x1 - x) / (x1 - CANOPY[CANOPY.length - 1].x));
    const w = Math.max(c.w * f, 1e-3);
    const zs = fuselageUpperZ(x, w) - 0.07; // seat below the fuselage skin
    const zt = zs + Math.max(c.zt - zs, 0.01) * f;
    const half = [];
    const K = 120;
    const ex = 2.4;
    for (let k = 0; k <= K; k++) {
      const a = (Math.PI / 2) * (k / K);
      const y = w * Math.pow(Math.sin(a), 2 / ex);
      const z = zs + (zt - zs) * Math.pow(Math.cos(a), 2 / ex);
      half.push([y, z]);
    }
    const lower = [];
    for (let k = 1; k <= 24; k++) {
      const a = (Math.PI / 2) * (k / 24);
      lower.push([w * Math.cos(a), zs - 0.25 * Math.sin(a)]);
    }
    const U = resampleByArc(half, nU);
    const Lr = resampleByArc([[w, zs], ...lower], nL);
    rings.push(mb.ring(symmetricRing(U.concat(Lr.slice(1)), x)));
  }
  mb.loft(rings);
  mb.pole(mb.v([x0, 0, fuselageUpperZ(x0, 0) - 0.1]), rings[0], true);
  mb.pole(mb.v([x1, 0, fuselageUpperZ(x1, 0) - 0.1]), rings[rings.length - 1], false);
  return mb.build();
}

// ------------------------------------------------------------------------------------
// Lifting surfaces
// ------------------------------------------------------------------------------------
// Loft a spanwise segment. `sectionAt(y)` returns { xLE, chord, z, thick, sa, sb };
// front/aft types are fixed for the segment.
// ext = [e0, e1]: the end rings are pushed outward by e0 / e1 (sections evaluated at
// the nominal end stations) so neighbouring pieces overlap slightly and a boolean
// union fuses them into one sealed shell instead of leaving zero-width slots.
function loftSegment(mb, ys, sectionAt, front, aft, nc, nArc, place, caps = ['wall', 'wall'], ext = [0, 0]) {
  const rings = [];
  ys.forEach((y, k) => {
    const s = sectionAt(y);
    const piece = sectionPiece({ chord: s.chord, thick: s.thick, sa: s.sa, sb: s.sb, front, aft, nc, nArc });
    const ring2 = pieceRing(piece);
    const yp = k === 0 ? y - ext[0] : k === ys.length - 1 ? y + ext[1] : y;
    rings.push(mb.ring(ring2.map(([xl, zl]) => place(yp, s, xl, zl))));
  });
  const cur = mb.patchNames[mb.cur];
  mb.loft(rings);
  mb.patch(caps[0]);
  mb.ladder(rings[0], true);
  mb.patch(caps[1]);
  mb.ladder(rings[rings.length - 1], false);
  mb.patch(cur);
}

function spanStations(y0, y1, dy) {
  const n = Math.max(1, Math.ceil((y1 - y0) / dy));
  return Array.from({ length: n + 1 }, (_, k) => y0 + ((y1 - y0) * k) / n);
}

function wingPlacer(L) {
  const p = L.p;
  const semi = L.semi;
  return (y, s, xl, zl) => {
    const tw = p.wingTwistTip * DEG * clamp((y - p.wingRootY) / (semi - p.wingRootY), 0, 1);
    const dx = xl - 0.25 * s.chord;
    const xr = 0.25 * s.chord + dx * Math.cos(tw) + zl * Math.sin(tw);
    const zr = zl * Math.cos(tw) - dx * Math.sin(tw);
    const g = p.wingDihedral * DEG;
    const span = y - p.wingRootY;
    return [s.xLE + xr, p.wingRootY + span * Math.cos(g) - zr * Math.sin(g), p.wingZ + span * Math.sin(g) + zr * Math.cos(g)];
  };
}

function wingSection(L, y, sa = 0, sb = 1) {
  return { xLE: L.xLE(y), chord: L.chord(y), thick: L.thick(y), sa, sb };
}

const OVERLAP = 0.004; // m, spanwise overlap of adjoining wing pieces (see loftSegment)

function buildWingParts(L, res, clean = false) {
  const p = L.p;
  const nc = Math.max(8, Math.round(30 * res));
  const ncCs = Math.max(5, Math.round(12 * res));
  const nArc = Math.max(3, Math.round(5 * res));
  const dy = 0.16 / res;
  const place = wingPlacer(L);
  const frac = (y, x) => (x - L.xLE(y)) / L.chord(y);

  const breaks = [
    p.wingRootY,
    p.levconTipY,
    p.flaperonY0,
    p.wingKinkY,
    p.leFlapY0,
    p.flaperonY1,
    p.aileronY1,
    p.leFlapY1,
    L.semi,
  ]
    .filter((v, i, a) => a.indexOf(v) === i)
    .sort((a, b) => a - b);

  const wing = new MeshBuilder();
  for (let i = 0; i + 1 < breaks.length; i++) {
    const ya = breaks[i];
    const yb = breaks[i + 1];
    const ym = 0.5 * (ya + yb);
    let front = 'le';
    let saFn = () => 0;
    if (ym < p.levconTipY) {
      front = 'round';
      saFn = (y) => frac(y, p.levconHingeX);
    } else if (ym > p.leFlapY0 && ym < p.leFlapY1) {
      front = 'round';
      saFn = (y) => frac(y, L.leHinge(y));
    }
    let aft = 'te';
    let sbFn = () => 1;
    if (ym > p.flaperonY0 && ym < p.flaperonY1) {
      aft = 'round';
      sbFn = (y) => frac(y, L.flapHinge(y));
    } else if (ym > p.aileronY0 && ym < p.aileronY1) {
      aft = 'round';
      sbFn = (y) => frac(y, L.ailHinge(y));
    }
    const ys = spanStations(ya, yb, dy);
    // Internal segment caps are tagged 'seam': required for closed solids, never wetted.
    const caps = ['seam', i + 2 === breaks.length ? 'wall' : 'seam'];
    const ext = [i > 0 ? OVERLAP : 0, i + 2 < breaks.length ? OVERLAP : 0];
    if (!clean) loftSegment(wing, ys, (y) => wingSection(L, y, saFn(y), sbFn(y)), front, aft, nc, nArc, place, caps, ext);
  }
  if (clean) {
    // Clean outer mould line: one continuous loft, devices faired (neutral), no seams.
    const ys = [];
    for (let i = 0; i + 1 < breaks.length; i++) {
      const st = spanStations(breaks[i], breaks[i + 1], dy);
      for (let k = i ? 1 : 0; k < st.length; k++) ys.push(st[k]);
    }
    loftSegment(wing, ys, (y) => wingSection(L, y, 0, 1), 'le', 'te', nc, nArc, place, ['seam', 'wall']);
  }

  const part = (y0, y1, front, aft, saFn, sbFn, ncp, caps) => {
    const mb = new MeshBuilder();
    loftSegment(mb, spanStations(y0, y1, dy), (y) => wingSection(L, y, saFn(y), sbFn(y)), front, aft, ncp, nArc, place, caps, [OVERLAP, OVERLAP]);
    return mb.build();
  };
  const levcon = part(p.wingRootY, p.levconTipY, 'le', 'round', () => 0, (y) => frac(y, p.levconHingeX), Math.max(8, Math.round(20 * res)), ['seam', 'wall']);
  const leflap = part(p.leFlapY0, p.leFlapY1, 'le', 'round', () => 0, () => p.leFlapHinge, ncCs);
  const flaperon = part(p.flaperonY0, p.flaperonY1, 'round', 'te', (y) => frac(y, L.flapHinge(y)), () => 1, ncCs);
  const aileron = part(p.aileronY0, p.aileronY1, 'round', 'te', (y) => frac(y, L.ailHinge(y)), () => 1, ncCs);

  const lineAxis = (fn, y0, y1, sign) => {
    const a = [fn(y0), y0, p.wingZ];
    const b = [fn(y1), y1, p.wingZ];
    const d = v3.norm(v3.sub(b, a));
    return { origin: a, axis: v3.scale(d, sign), end: b };
  };
  return {
    wing: wing.build(),
    levcon: { mesh: levcon, hinge: { origin: [p.levconHingeX, p.wingRootY, p.wingZ], axis: [0, 1, 0], end: [p.levconHingeX, p.levconTipY, p.wingZ] } },
    leflap: { mesh: leflap, hinge: lineAxis(L.leHinge, p.leFlapY0, p.leFlapY1, -1) },
    flaperon: { mesh: flaperon, hinge: lineAxis(L.flapHinge, p.flaperonY0, p.flaperonY1, 1) },
    aileron: { mesh: aileron, hinge: lineAxis(L.ailHinge, p.aileronY0, p.aileronY1, 1) },
  };
}

function buildStabilator(L, res) {
  const p = L.p;
  const S = L.stab;
  const mb = new MeshBuilder();
  const nc = Math.max(8, Math.round(22 * res));
  const ys = spanStations(S.y0, S.y1, 0.16 / res);
  const sectionAt = (y) => ({
    xLE: S.xLE(y),
    chord: S.chord(y),
    thick: modifiedNaca4(lerp(p.stabTcRoot, p.stabTcTip, (y - S.y0) / (S.y1 - S.y0)), 0.4, 3, (0.5 * p.teThick) / S.chord(y)),
    sa: 0,
    sb: 1,
  });
  loftSegment(mb, ys, sectionAt, 'le', 'te', nc, 4, (y, s, xl, zl) => [s.xLE + xl, y, S.z + zl], ['seam', 'wall']);
  return {
    mesh: mb.build(),
    hinge: { origin: [S.pivotX, S.y0, S.z], axis: [0, 1, 0], end: [S.pivotX, S.y1, S.z] },
  };
}

function buildFin(L, res) {
  const p = L.p;
  const F = L.fin;
  const mb = new MeshBuilder();
  const nc = Math.max(8, Math.round(22 * res));
  const ss = spanStations(0, F.span, 0.16 / res);
  const sectionAt = (s) => ({
    xLE: F.xLE(s),
    chord: F.chord(s),
    thick: modifiedNaca4(lerp(p.finTcRoot, p.finTcTip, s / F.span), 0.4, 3, (0.5 * p.teThick) / F.chord(s)),
    sa: 0,
    sb: 1,
  });
  const place = (s, sec, xl, zl) => [
    sec.xLE + xl,
    F.root[1] + F.eSpan[1] * s + F.eNorm[1] * zl,
    F.root[2] + F.eSpan[2] * s + F.eNorm[2] * zl,
  ];
  loftSegment(mb, ss, sectionAt, 'le', 'te', nc, 4, place, ['seam', 'wall']);
  const origin = [F.pivotX, F.root[1], F.root[2]];
  return {
    mesh: mb.build(),
    hinge: { origin, axis: v3.scale(F.eSpan, -1), end: v3.add(origin, v3.scale(F.eSpan, F.span)) },
  };
}

// ------------------------------------------------------------------------------------
// Nacelles, intakes, nozzles, booms
// ------------------------------------------------------------------------------------
function nacelleSection(s, M, xOf) {
  // Superellipse with linearly varying width; starts at the top centre, runs outboard.
  const dense = [];
  const K = 360;
  for (let k = 0; k <= K; k++) {
    const t = Math.PI / 2 - (2 * Math.PI * k) / K;
    const c = Math.cos(t);
    const sn = Math.sin(t);
    const U = Math.sign(c) * Math.pow(Math.abs(c), 2 / s.n);
    const V = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / s.n);
    const W = s.Wb + ((s.Wt - s.Wb) * (V + 1)) / 2;
    dense.push([s.yIn + ((U + 1) / 2) * W, s.zc + s.b * V]);
  }
  const pts = resampleByArc(dense, M);
  pts.pop(); // closed curve: drop duplicate end point
  return pts.map(([y, z]) => [xOf(y, z), y, z]);
}

function buildNacelle(L, res, closedInlet) {
  const p = L.p;
  const outer = keyframes(NACELLE);
  const duct = keyframes(DUCT);
  const M = Math.max(16, Math.round(64 * res));
  const mb = new MeshBuilder();
  // Oblique lip plane through the inner-top corner.
  const topZ = NACELLE[0].zc + NACELLE[0].b;
  const lipX = (y, z) => p.lipX + p.lipRakeY * (y - p.intakeInnerY) + p.lipRakeZ * (z - topZ);
  const lipC = lipX(NACELLE[0].yIn + NACELLE[0].Wb / 2, NACELLE[0].zc);
  const blendOuter = (x) => 1 - smoothstep(lipC, lipC + 1.6, x);
  const xEnd = 17.7;

  // Outer skin: aft → forward to the lip.
  const nOut = Math.max(10, Math.round(46 * res));
  const outerRings = [];
  for (let i = nOut; i >= 0; i--) {
    const t = i / nOut;
    const xc = lipC + (xEnd - lipC) * (t * t * (3 - 2 * t) * 0.5 + t * 0.5);
    const s = outer(xc);
    const b = blendOuter(xc);
    outerRings.push(mb.ring(nacelleSection(s, M, (y, z) => xc + b * (lipX(y, z) - lipC))));
  }
  const lipOuterPts = nacelleSection(outer(lipC), M, (y, z) => lipX(y, z));
  if (closedInlet) {
    mb.loft(outerRings);
    mb.fan(outerRings[0], [xEnd, p.nacY, p.nacZ], true);
    mb.patch('intake_face');
    const c = lipOuterPts.reduce((a, q) => v3.add(a, q), [0, 0, 0]).map((v) => v / lipOuterPts.length);
    mb.fan(outerRings[outerRings.length - 1], c, false);
    return mb.build();
  }
  // Lip wrap and internal duct.
  const lipInnerPts = nacelleSection(duct(lipC), M, (y, z) => lipX(y, z));
  const nn = v3.norm([1, -p.lipRakeY, -p.lipRakeZ]);
  const fwd = v3.scale(nn, -1);
  const nWrap = Math.max(3, Math.round(6 * res));
  const wrapRings = [];
  for (let k = 1; k < nWrap; k++) {
    const th = (Math.PI * k) / nWrap;
    const ring = lipOuterPts.map((po, j) => {
      const pi = lipInnerPts[j];
      const mid = v3.scale(v3.add(po, pi), 0.5);
      const r = 0.5 * v3.len(v3.sub(po, pi));
      return v3.add(v3.add(mid, v3.scale(v3.sub(po, mid), Math.cos(th))), v3.scale(fwd, r * Math.sin(th) * 0.9));
    });
    wrapRings.push(mb.ring(ring));
  }
  const nIn = Math.max(6, Math.round(22 * res));
  const efX = p.engineFaceX;
  const innerRings = [];
  for (let i = 0; i <= nIn; i++) {
    const t = i / nIn;
    const xc = lipC + (efX - lipC) * t;
    const b = 1 - smoothstep(0, 1, t);
    innerRings.push(mb.ring(nacelleSection(duct(xc), M, (y, z) => xc + b * (lipX(y, z) - lipC))));
  }
  mb.loft([...outerRings, ...wrapRings, ...innerRings]);
  mb.fan(outerRings[0], [xEnd, p.nacY, p.nacZ], true);
  mb.patch('engine_face');
  const ds = duct(efX);
  mb.fan(innerRings[innerRings.length - 1], [efX, ds.yIn + ds.Wt / 2, ds.zc], false);
  return mb.build();
}

function buildNozzle(L, res, closedExit) {
  const p = L.p;
  const K = Math.max(16, Math.round(64 * res));
  const mb = new MeshBuilder();
  const prof = [];
  for (const q of NOZZLE.outer) prof.push({ x: q[0], r: q[1], outer: true });
  if (!closedExit) {
    const a = NOZZLE.outer[NOZZLE.outer.length - 1];
    const b = NOZZLE.inner[0];
    const rc = 0.5 * (a[1] + b[1]);
    const rr = 0.5 * (a[1] - b[1]);
    const nw = Math.max(2, Math.round(4 * res));
    for (let k = 1; k < nw; k++) {
      const th = (Math.PI * k) / nw;
      prof.push({ x: a[0] + 0.6 * rr * Math.sin(th), r: rc + rr * Math.cos(th) });
    }
    for (const q of NOZZLE.inner) prof.push({ x: q[0], r: q[1] });
  }
  const rings = prof.map((q) => {
    const pts = [];
    for (let j = 0; j < K; j++) {
      const phi = (2 * Math.PI * j) / K;
      let r = q.r;
      if (q.outer) r *= 1 - 0.008 * (1 - Math.cos(16 * phi)) * smoothstep(18.0, 18.9, q.x);
      pts.push([q.x, p.nacY + r * Math.sin(phi), p.nacZ + r * Math.cos(phi)]);
    }
    return mb.ring(pts);
  });
  mb.loft(rings);
  mb.fan(rings[0], [prof[0].x, p.nacY, p.nacZ], true);
  mb.patch('nozzle_exit');
  mb.fan(rings[rings.length - 1], [prof[prof.length - 1].x, p.nacY, p.nacZ], false);
  return mb.build();
}

function buildBoom(L, res) {
  const p = L.p;
  const kf = keyframes(BOOM);
  const x0 = BOOM[0].x;
  const x1 = BOOM[BOOM.length - 1].x;
  const n = Math.max(10, Math.round(46 * res));
  const half = Math.max(6, Math.round(14 * res));
  const mb = new MeshBuilder();
  const rings = [];
  for (let i = 1; i < n; i++) {
    const x = lerp(x0, x1, 0.5 * (1 - Math.cos((Math.PI * i) / n)));
    const s = kf(x);
    const pts = [];
    const ex = 2.6;
    for (let k = 0; k <= 2 * half; k++) {
      const a = (Math.PI * k) / (2 * half); // 0 top → π bottom
      const y = s.w * Math.pow(Math.sin(a), 2 / ex);
      const c = Math.cos(a);
      const z = s.zc + s.h * Math.sign(c) * Math.pow(Math.abs(c), 2 / ex);
      pts.push([y, z]);
    }
    rings.push(mb.ring(symmetricRing(pts, x, p.boomY)));
  }
  mb.loft(rings);
  mb.pole(mb.v([x0, p.boomY, BOOM[0].zc]), rings[0], true);
  mb.pole(mb.v([x1, p.boomY, BOOM[BOOM.length - 1].zc]), rings[rings.length - 1], false);
  return mb.build();
}

// ------------------------------------------------------------------------------------
// Assembly
// ------------------------------------------------------------------------------------
const COLORS = {
  fuselage: '#9aa3ad',
  canopy: '#2b3c4a',
  wing: '#a4acb5',
  lerx: '#a4acb5',
  control: '#8796ab',
  levcon: '#8f9db0',
  nacelle: '#8e979f',
  nozzle: '#5d5a55',
  boom: '#959ea7',
  tail: '#a9b1ba',
};

/**
 * Build the aircraft. Options:
 *   res          resolution factor (1 = display mesh, ~0.35 = analysis mesh)
 *   closedInlets fair over intakes at the lip and nozzles at the exit plane (panel method)
 *   clean        wing as one continuous loft with all wing devices faired (neutral):
 *                the seam-free outer mould line used for CFD export and wetted areas
 */
export function buildAircraft(params = defaultParams(), opts = {}) {
  const res = opts.res ?? 1;
  const L = makeLayout(params);
  const clean = !!opts.clean;
  const parts = buildWingParts(L, res, clean);
  const stab = buildStabilator(L, res);
  const fin = buildFin(L, res);
  const list = [];
  const add = (id, label, group, side, mesh, extra = {}) => list.push({ id, label, group, side, mesh, ...extra });

  add('fuselage', 'Fuselage & forebody', 'fuselage', 'C', buildFuselage(params, res), { color: COLORS.fuselage });
  add('canopy', 'Canopy', 'fuselage', 'C', buildCanopy(params, res), { color: COLORS.canopy, glass: true });

  const sided = [
    ['wing', clean ? 'Wing & LERX (clean OML)' : 'Wing & LERX glove', 'wing', parts.wing, null, COLORS.wing],
    ['levcon', 'LEVCON (movable LERX)', 'control', parts.levcon.mesh, { ...parts.levcon.hinge, min: -30, max: 15, positive: 'LE up', sym: true, role: 'pitch / vortex control (canard-like)' }, COLORS.levcon],
    ['leflap', 'Leading-edge flap', 'control', parts.leflap.mesh, { ...parts.leflap.hinge, min: 0, max: 30, positive: 'LE down', sym: true, role: 'camber / high-AoA vortex management' }, COLORS.control],
    ['flaperon', 'Flaperon', 'control', parts.flaperon.mesh, { ...parts.flaperon.hinge, min: -20, max: 30, positive: 'TE down', sym: true, role: 'lift / roll' }, COLORS.control],
    ['aileron', 'Aileron', 'control', parts.aileron.mesh, { ...parts.aileron.hinge, min: -20, max: 20, positive: 'TE down', sym: true, role: 'roll' }, COLORS.control],
    ['stab', 'All-moving stabilator', 'tail', stab.mesh, { ...stab.hinge, min: -25, max: 15, positive: 'TE down', sym: true, role: 'pitch / roll (differential)' }, COLORS.tail],
    ['fin', 'All-moving fin (rudder)', 'tail', fin.mesh, { ...fin.hinge, min: -25, max: 25, positive: 'TE left', sym: false, role: 'yaw / directional stability' }, COLORS.tail],
    ['nacelle', 'Nacelle, intake & duct', 'propulsion', buildNacelle(L, res, !!opts.closedInlets), null, COLORS.nacelle],
    ['nozzle', 'Engine nozzle', 'propulsion', buildNozzle(L, res, !!opts.closedInlets), null, COLORS.nozzle],
    ['boom', 'Tail boom', 'fuselage', buildBoom(L, res), null, COLORS.boom],
  ];
  for (const [base, label, group, mesh, hinge, color] of sided) {
    if (clean && ['levcon', 'leflap', 'flaperon', 'aileron'].includes(base)) continue;
    add(`${base}_R`, `${label} — right`, group, 'R', mesh, { color, hinge: hinge ? { ...hinge } : null, base });
    let h = null;
    if (hinge) {
      const M = (v) => [v[0], -v[1], v[2]];
      const ax = M(hinge.axis);
      h = { ...hinge, origin: M(hinge.origin), end: M(hinge.end), axis: hinge.sym ? v3.scale(ax, -1) : ax };
    }
    add(`${base}_L`, `${label} — left`, group, 'L', mirrorY(mesh), { color, hinge: h, base });
  }
  for (const c of list) {
    c.movable = !!c.hinge;
    c.base = c.base || c.id;
  }
  return { components: list, layout: L, params };
}

export function mergeAll(components) {
  return concatMeshes(components.map((c) => c.mesh));
}
