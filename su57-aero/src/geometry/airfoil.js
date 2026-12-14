// Airfoil thickness distributions and section "pieces" for lifting surfaces.
//
// The actual Su-57 aerofoil sections are not public. Sections here use the NACA
// modified four-digit thickness family (Abbott & von Doenhoff, Theory of Wing
// Sections, §6.4), which lets the leading-edge radius index I (0 = sharp) and the
// chordwise position of maximum thickness m be chosen independently. This is a
// modelling assumption typical of supersonic-fighter conceptual design, not data.

import { clamp, cosSpace } from './math.js';

const TE_SLOPE = [
  [0.2, 0.2],
  [0.3, 0.234],
  [0.4, 0.315],
  [0.5, 0.465],
  [0.6, 0.7],
];

function teSlope(m) {
  m = clamp(m, 0.2, 0.6);
  for (let i = 1; i < TE_SLOPE.length; i++) {
    if (m <= TE_SLOPE[i][0]) {
      const [x0, y0] = TE_SLOPE[i - 1];
      const [x1, y1] = TE_SLOPE[i];
      return y0 + ((y1 - y0) * (m - x0)) / (x1 - x0);
    }
  }
  return 0.7;
}

function solve3(A, b) {
  // Cramer's rule for a well-conditioned 3x3 system.
  const det = (M) =>
    M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) -
    M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) +
    M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  const D = det(A);
  const out = [];
  for (let c = 0; c < 3; c++) {
    const M = A.map((row, r) => row.map((v, k) => (k === c ? b[r] : v)));
    out.push(det(M) / D);
  }
  return out;
}

/**
 * Half-thickness function y_t(s) (in chord units) of a NACA modified 4-digit section.
 * @param t   max thickness / chord
 * @param m   chordwise station of max thickness (0.2–0.6)
 * @param I   leading-edge radius index (0 sharp … 6 standard NACA 00xx; 9 = 3x standard)
 * @param teHalf trailing-edge half thickness in chord units (blunt TE for meshing)
 */
export function modifiedNaca4(t, m = 0.4, I = 6, teHalf = 0.001) {
  const k = t / 0.2;
  const d0 = Math.min(teHalf / k, 0.05);
  const d1 = teSlope(m);
  const u = 1 - m;
  const R = 0.1 - d0 - d1 * u;
  const d3 = (-d1 * u - 2 * R) / (u * u * u);
  const d2 = (R - d3 * u * u * u) / (u * u);
  const a0 = 0.2969 * (I / 6);
  const K = 2 * d2 + 6 * d3 * u; // aft curvature at x = m
  const sm = Math.sqrt(m);
  const [a1, a2, a3] = solve3(
    [
      [m, m * m, m * m * m],
      [1, 2 * m, 3 * m * m],
      [0, 2, 6 * m],
    ],
    [0.1 - a0 * sm, -a0 / (2 * sm), K + a0 / (4 * m * sm)],
  );
  const f = (s) => {
    s = clamp(s, 0, 1);
    if (s <= m) return k * (a0 * Math.sqrt(s) + a1 * s + a2 * s * s + a3 * s * s * s);
    const r = 1 - s;
    return k * (d0 + d1 * r + d2 * r * r + d3 * r * r * r);
  };
  f.meta = { t, m, I, teHalf, leRadius: 1.1019 * ((t * I) / 6) ** 2 };
  return f;
}

/**
 * Generate one closed 2-D section "piece" of an aerofoil in local chord coordinates
 * (x from the aerodynamic leading edge, z normal to the chord), between chord fractions
 * sa and sb.  End types:
 *   front: 'le'   natural leading edge (s = 0, shared point)
 *          'round' semicircular nose centred on the chord line at sa (hinge cylinder)
 *   aft:   'te'   natural blunt trailing edge at s = 1 (two points)
 *          'round' semicircular tail centred on the chord line at sb (hinge cylinder)
 * Returns { upper, lower } point chains (front → aft); upper[0] === lower[0] (shared front).
 * When aft === 'round', the final points of both chains coincide (shared aft point).
 * Point counts depend only on (nc, nArc, front, aft) so pieces can be lofted together.
 */
export function sectionPiece({ chord, thick, sa = 0, sb = 1, front = 'le', aft = 'te', nc = 24, nArc = 5 }) {
  const upper = [];
  const lower = [];
  const h = (s) => thick(s) * chord;
  if (front === 'le') {
    upper.push([0, 0]);
    lower.push([0, 0]);
  } else {
    const r = Math.max(h(sa), 1e-4);
    const xc = sa * chord;
    upper.push([xc - r, 0]);
    lower.push([xc - r, 0]);
    for (let k = 1; k < nArc; k++) {
      const a = Math.PI - (Math.PI / 2) * (k / nArc);
      upper.push([xc + r * Math.cos(a), r * Math.sin(a)]);
      lower.push([xc + r * Math.cos(a), -r * Math.sin(a)]);
    }
  }
  // Aerofoil body between sa and sb with cosine clustering at both ends.
  const sp = cosSpace(nc);
  const k0 = front === 'le' ? 1 : 0;
  for (let k = k0; k <= nc; k++) {
    const s = sa + (sb - sa) * sp[k];
    const x = s * chord;
    const z = h(s);
    upper.push([x, z]);
    lower.push([x, -z]);
  }
  if (aft === 'round') {
    const r = Math.max(h(sb), 1e-4);
    const xc = sb * chord;
    for (let k = 1; k < nArc; k++) {
      const a = (Math.PI / 2) * (1 - k / nArc);
      upper.push([xc + r * Math.cos(a), r * Math.sin(a)]);
      lower.push([xc + r * Math.cos(a), -r * Math.sin(a)]);
    }
    upper.push([xc + r, 0]);
    lower.push([xc + r, 0]);
  }
  return { upper, lower };
}

/**
 * Convert a section piece into a closed ring (array of [x, z]) using the global ring
 * convention: index 0 is the front apex, the ring runs along the lower chain to the aft
 * end and returns along the upper chain. Ladder pairs (k, M-k) join lower[k]/upper[k].
 */
export function pieceRing(piece) {
  const { upper, lower } = piece;
  const ring = [lower[0]];
  for (let k = 1; k < lower.length; k++) ring.push(lower[k]);
  const sharedAft = upper[upper.length - 1][0] === lower[lower.length - 1][0] &&
    upper[upper.length - 1][1] === lower[lower.length - 1][1];
  const start = sharedAft ? upper.length - 2 : upper.length - 1;
  for (let k = start; k >= 1; k--) ring.push(upper[k]);
  return ring;
}
