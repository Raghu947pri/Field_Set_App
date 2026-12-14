// Colour scales for surface / field data. Diverging = blue (low) - neutral grey -
// red (high), never a rainbow. Sequential = one hue light->dark.

const hex = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

// OKLab interpolation for perceptually even steps
function oklab([r, g, b]) {
  const R = toLin(r), G = toLin(g), B = toLin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const R = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const G = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const B = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return [R, G, B].map((c) => Math.min(1, Math.max(0, toSrgb(Math.max(0, c)))));
}

export function makeLUT(stops, n = 256) {
  const labs = stops.map((s) => oklab(hex(s)));
  const lut = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t));
    const f = t - k;
    const c = fromOklab(labs[k].map((v, j) => v + (labs[k + 1][j] - v) * f));
    // the WebGL pipeline expects linear colour attributes
    lut[3 * i] = toLin(c[0]);
    lut[3 * i + 1] = toLin(c[1]);
    lut[3 * i + 2] = toLin(c[2]);
  }
  return lut;
}

export const SCALES = {
  diverging: ['#0e3d7e', '#2370cd', '#6aabf1', '#c9ccd0', '#f09a93', '#dc3c3d', '#8e1b1d'],
  divergingDark: ['#6aabf1', '#2f7ad8', '#1c4f9a', '#5a5d61', '#a8312f', '#e0544f', '#f6a39b'],
  sequential: ['#d4e7fc', '#9dc8f7', '#519ced', '#2370cd', '#1757ac', '#0e3d7e'],
  risk: ['#c9ccd0', '#e9c7a4', '#f18a59', '#dc3c3d', '#8e1b1d'],
  // streamlines: saturated ends and a mid grey that stays visible on the viewport ground
  streamLight: ['#0e3d7e', '#2370cd', '#55575b', '#dc3c3d', '#8e1b1d'],
  streamDark: ['#9dc8f7', '#519ced', '#c9ccd0', '#e0544f', '#f6a39b'],
};

const cache = new Map();
export function lut(name) {
  if (!cache.has(name)) cache.set(name, makeLUT(SCALES[name]));
  return cache.get(name);
}

// Map values to linear RGB. Diverging maps split at `mid` so each arm uses its own range.
export function colorize(values, { scale = 'diverging', lo, hi, mid = null }, out) {
  const L = lut(scale);
  const n = values.length;
  const o = out || new Float32Array(3 * n);
  const N = L.length / 3 - 1;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    let t;
    if (!Number.isFinite(v)) t = 0.5;
    else if (mid !== null) t = v < mid ? 0.5 - 0.5 * Math.min(1, (mid - v) / Math.max(mid - lo, 1e-9)) : 0.5 + 0.5 * Math.min(1, (v - mid) / Math.max(hi - mid, 1e-9));
    else t = Math.min(1, Math.max(0, (v - lo) / Math.max(hi - lo, 1e-9)));
    const k = Math.round(t * N);
    o[3 * i] = L[3 * k];
    o[3 * i + 1] = L[3 * k + 1];
    o[3 * i + 2] = L[3 * k + 2];
  }
  return o;
}

// CSS gradient for the legend (sRGB stops)
export function cssGradient(scale, dir = 'to right') {
  const s = SCALES[scale];
  return `linear-gradient(${dir}, ${s.map((c, i) => `${c} ${((100 * i) / (s.length - 1)).toFixed(1)}%`).join(', ')})`;
}

export function rgba8(values, opts, alphaNaN = 0) {
  const lin = colorize(values, opts);
  const n = values.length;
  const o = new Uint8Array(4 * n);
  for (let i = 0; i < n; i++) {
    o[4 * i] = Math.round(255 * toSrgb(lin[3 * i]));
    o[4 * i + 1] = Math.round(255 * toSrgb(lin[3 * i + 1]));
    o[4 * i + 2] = Math.round(255 * toSrgb(lin[3 * i + 2]));
    o[4 * i + 3] = Number.isFinite(values[i]) ? 235 : alphaNaN;
  }
  return o;
}
