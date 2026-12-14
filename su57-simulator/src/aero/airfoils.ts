/**
 * Airfoil coordinate generators for the 2-D panel method.
 *
 * Output convention (required by panel2d.solveAirfoil): closed contour, unit chord, points ordered
 * trailing edge → lower surface → leading edge → upper surface → trailing edge (clockwise),
 * first point == last point, cosine (full) spacing clustered at LE and TE.
 */

export interface AirfoilCoords {
  name: string;
  /** Maximum thickness / chord. */
  tc: number;
  x: number[];
  y: number[];
}

/** NACA 4-digit thickness distribution with closed trailing edge (a4 = −0.1036). */
export function naca4Thickness(x: number, t: number): number {
  return 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1036 * x ** 4);
}

/**
 * NACA 4-digit section, e.g. naca4('0012', 160) or naca4('2412', 160).
 * @param nPanels total number of panels (rounded up to an even number)
 */
export function naca4(code: string, nPanels = 160): AirfoilCoords {
  if (!/^\d{4}$/.test(code)) throw new Error(`naca4: invalid code ${code}`);
  const m = Number(code[0]) / 100;
  const p = Number(code[1]) / 10;
  const t = Number(code.slice(2)) / 100;
  const nHalf = Math.max(4, Math.ceil(nPanels / 2));
  const camber = (x: number): { yc: number; dyc: number } => {
    if (m === 0 || p === 0) return { yc: 0, dyc: 0 };
    if (x < p) return { yc: (m / (p * p)) * (2 * p * x - x * x), dyc: ((2 * m) / (p * p)) * (p - x) };
    return {
      yc: (m / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * x - x * x),
      dyc: ((2 * m) / ((1 - p) * (1 - p))) * (p - x),
    };
  };
  return buildContour(`NACA ${code}`, t, nHalf, (x) => naca4Thickness(x, t), camber);
}

/**
 * "64A-like" symmetric thin section: a smooth thickness polynomial
 * y = (t/0.2)(a0√x + a1x + a2x² + a3x³ + a4x⁴) fitted so that maximum thickness is at 40 % chord,
 * the leading-edge radius is ≈ 0.687 t² (the NACA 64A-series value) and the trailing edge is
 * closed with a wedge similar to the 4-digit series. An approximation of the tabulated NACA 64A
 * thickness form — adequate for illustrative pressure distributions, not a reproduction of the
 * official ordinates.
 */
export function naca64ALike(tc = 0.045, nPanels = 160): AirfoilCoords {
  const coef = SIXTY_FOUR_A_COEFFS;
  const thickness = (x: number): number =>
    (tc / 0.2) * (coef[0] * Math.sqrt(x) + coef[1] * x + coef[2] * x * x + coef[3] * x ** 3 + coef[4] * x ** 4);
  const nHalf = Math.max(4, Math.ceil(nPanels / 2));
  return buildContour(`64A-like ${(tc * 100).toFixed(1)}%`, tc, nHalf, thickness, () => ({ yc: 0, dyc: 0 }));
}

/** Fit the 64A-like coefficients (solved once at module load). */
const SIXTY_FOUR_A_COEFFS: number[] = (() => {
  // a0 from the leading-edge radius: ρ = ½·(a0·t/0.2)² = 0.687 t²  →  a0 = 0.2·√(2·0.687)
  const a0 = 0.2 * Math.sqrt(2 * 0.687);
  const xm = 0.4;
  // Unknowns a1..a4. Conditions (normalised y with t = 0.2, i.e. y(xm) = 0.1):
  //  y(1) = 0, y(xm) = 0.1, y'(xm) = 0, y'(1) = −0.2423 (4-digit-like TE wedge)
  const rows = [
    [1, 1, 1, 1],
    [xm, xm * xm, xm ** 3, xm ** 4],
    [1, 2 * xm, 3 * xm * xm, 4 * xm ** 3],
    [1, 2, 3, 4],
  ];
  const rhs = [-a0, 0.1 - a0 * Math.sqrt(xm), -a0 / (2 * Math.sqrt(xm)), -0.2423 - a0 / 2];
  const sol = gauss4(rows, rhs);
  return [a0, ...sol];
})();

function gauss4(A: number[][], b: number[]): number[] {
  const n = 4;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[p][k])) p = i;
    [M[k], M[p]] = [M[p], M[k]];
    for (let i = k + 1; i < n; i++) {
      const f = M[i][k] / M[k][k];
      for (let j = k; j <= n; j++) M[i][j] -= f * M[k][j];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
    x[i] = s / M[i][i];
  }
  return x;
}

function buildContour(
  name: string,
  tc: number,
  nHalf: number,
  thickness: (x: number) => number,
  camber: (x: number) => { yc: number; dyc: number },
): AirfoilCoords {
  const xs: number[] = [];
  for (let k = 0; k <= nHalf; k++) xs.push(0.5 * (1 + Math.cos((Math.PI * k) / nHalf))); // 1 → 0
  const px: number[] = [];
  const py: number[] = [];
  const surf = (x: number, upper: boolean): [number, number] => {
    const yt = thickness(x);
    const { yc, dyc } = camber(x);
    const th = Math.atan(dyc);
    return upper ? [x - yt * Math.sin(th), yc + yt * Math.cos(th)] : [x + yt * Math.sin(th), yc - yt * Math.cos(th)];
  };
  // Lower surface: TE → LE
  for (let k = 0; k <= nHalf; k++) {
    const [x, y] = surf(xs[k], false);
    px.push(x);
    py.push(y);
  }
  // Upper surface: LE → TE (skip the LE point already added)
  for (let k = nHalf - 1; k >= 0; k--) {
    const [x, y] = surf(xs[k], true);
    px.push(x);
    py.push(y);
  }
  // Exact closure at the trailing edge.
  px[0] = px[px.length - 1] = 1;
  py[0] = py[py.length - 1] = 0.5 * (py[0] + py[py.length - 1]);
  return { name, tc, x: px, y: py };
}

/** Maximum thickness and its chordwise position, measured from the coordinates. */
export function measureThickness(a: AirfoilCoords): { tc: number; xAtMax: number } {
  const n = a.x.length;
  const half = (n - 1) / 2;
  let best = 0, xb = 0;
  for (let k = 0; k <= half; k++) {
    const lower = a.y[k];
    const upper = a.y[n - 1 - k];
    const t = upper - lower;
    if (t > best) {
      best = t;
      xb = a.x[k];
    }
  }
  return { tc: best, xAtMax: xb };
}
