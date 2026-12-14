// Small numeric helpers shared by the geometry and aero modules.
export const DEG = Math.PI / 180;

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Monotone piecewise-cubic Hermite interpolation (Fritsch–Carlson).
// Returns f(x); clamps outside the data range.
export function pchip(xs, ys) {
  const n = xs.length;
  if (n === 1) return () => ys[0];
  const h = new Float64Array(n - 1);
  const d = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = xs[i + 1] - xs[i];
    d[i] = (ys[i + 1] - ys[i]) / h[i];
  }
  const m = new Float64Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] > x) hi = mid;
      else lo = mid;
    }
    const t = (x - xs[lo]) / h[lo];
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[lo] +
      (t3 - 2 * t2 + t) * h[lo] * m[lo] +
      (-2 * t3 + 3 * t2) * ys[lo + 1] +
      (t3 - t2) * h[lo] * m[lo + 1]
    );
  };
}

// Build interpolators for every numeric field of a keyframe table [{x, a, b, ...}].
export function keyframes(table, key = 'x') {
  const xs = table.map((r) => r[key]);
  const fields = Object.keys(table[0]).filter((k) => k !== key);
  const f = {};
  for (const k of fields) f[k] = pchip(xs, table.map((r) => r[k]));
  return (x) => {
    const o = {};
    for (const k of fields) o[k] = f[k](x);
    return o;
  };
}

// Piecewise-linear interpolation through sorted (xs, ys).
export function plin(xs, ys) {
  return (x) => {
    if (x <= xs[0]) return ys[0];
    const n = xs.length;
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 1;
    while (xs[i] < x) i++;
    const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
    return ys[i - 1] + (ys[i] - ys[i - 1]) * t;
  };
}

// Resample a 2-D polyline (array of [u, v]) to n+1 points by arc length.
// `dist` maps a uniform parameter t in [0,1] to the arc-length fraction (for clustering).
export function resampleByArc(pts, n, dist = (t) => t) {
  const L = [0];
  for (let i = 1; i < pts.length; i++) {
    L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const total = L[L.length - 1];
  const out = [];
  let j = 1;
  for (let k = 0; k <= n; k++) {
    const s = dist(k / n) * total;
    while (j < L.length - 1 && L[j] < s) j++;
    const seg = L[j] - L[j - 1] || 1;
    const t = clamp((s - L[j - 1]) / seg, 0, 1);
    out.push([lerp(pts[j - 1][0], pts[j][0], t), lerp(pts[j - 1][1], pts[j][1], t)]);
  }
  return out;
}

export const cosSpace = (n) => Array.from({ length: n + 1 }, (_, k) => 0.5 * (1 - Math.cos((Math.PI * k) / n)));

// 3-vector helpers on plain arrays.
export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
};

// Rodrigues rotation of point p about the axis through `o` with unit direction `k` by angle `a` (rad).
export function rotateAbout(p, o, k, a) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const x = p[0] - o[0];
  const y = p[1] - o[1];
  const z = p[2] - o[2];
  const kd = k[0] * x + k[1] * y + k[2] * z;
  const cx = k[1] * z - k[2] * y;
  const cy = k[2] * x - k[0] * z;
  const cz = k[0] * y - k[1] * x;
  return [
    o[0] + x * c + cx * s + k[0] * kd * (1 - c),
    o[1] + y * c + cy * s + k[1] * kd * (1 - c),
    o[2] + z * c + cz * s + k[2] * kd * (1 - c),
  ];
}
