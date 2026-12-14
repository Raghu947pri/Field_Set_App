/**
 * MODULE 10 — TELEMETRY: small numeric helpers for recorded series.
 * All functions ignore non-finite samples (NaN = gap) and operate on the inclusive index
 * range [i0, i1]. Empty ranges return NaN.
 */

export type Series = ArrayLike<number>;

/** First index with x[i] >= v (x non-decreasing). Returns x.length if none. */
export function lowerBound(x: Series, v: number): number {
  let lo = 0;
  let hi = x.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (x[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First index with x[i] > v (x non-decreasing). Returns x.length if none. */
export function upperBound(x: Series, v: number): number {
  let lo = 0;
  let hi = x.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (x[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Index of the sample nearest to v (x non-decreasing, length > 0). */
export function nearestIndex(x: Series, v: number): number {
  const n = x.length;
  if (n === 0) return -1;
  const i = lowerBound(x, v);
  if (i <= 0) return 0;
  if (i >= n) return n - 1;
  return v - x[i - 1] <= x[i] - v ? i - 1 : i;
}

/** Inclusive index range of samples whose time lies inside [t0, t1]; null if empty. */
export function indexRange(t: Series, t0: number, t1: number): [number, number] | null {
  const i0 = lowerBound(t, t0);
  const i1 = upperBound(t, t1) - 1;
  return i1 >= i0 ? [i0, i1] : null;
}

function clampRange(a: Series, i0 = 0, i1 = a.length - 1): [number, number] {
  return [Math.max(0, i0), Math.min(a.length - 1, i1)];
}

export function finiteMin(a: Series, i0?: number, i1?: number): number {
  const [s, e] = clampRange(a, i0, i1);
  let m = Infinity;
  for (let i = s; i <= e; i++) {
    const v = a[i];
    if (v < m) m = v; // NaN comparisons are false → skipped
  }
  return m === Infinity ? NaN : m;
}

export function finiteMax(a: Series, i0?: number, i1?: number): number {
  const [s, e] = clampRange(a, i0, i1);
  let m = -Infinity;
  for (let i = s; i <= e; i++) {
    const v = a[i];
    if (v > m) m = v;
  }
  return m === -Infinity ? NaN : m;
}

/** Max of |a|. */
export function finiteMaxAbs(a: Series, i0?: number, i1?: number): number {
  const [s, e] = clampRange(a, i0, i1);
  let m = -Infinity;
  for (let i = s; i <= e; i++) {
    const v = Math.abs(a[i]);
    if (v > m) m = v;
  }
  return m === -Infinity ? NaN : m;
}

export function finiteMean(a: Series, i0?: number, i1?: number): number {
  const [s, e] = clampRange(a, i0, i1);
  let sum = 0;
  let n = 0;
  for (let i = s; i <= e; i++) {
    const v = a[i];
    if (Number.isFinite(v)) {
      sum += v;
      n++;
    }
  }
  return n > 0 ? sum / n : NaN;
}

/** Mean of a over samples where mask(i) is true; returns { mean, count }. */
export function meanWhere(
  a: Series,
  mask: (i: number) => boolean,
  i0?: number,
  i1?: number,
): { mean: number; count: number } {
  const [s, e] = clampRange(a, i0, i1);
  let sum = 0;
  let n = 0;
  for (let i = s; i <= e; i++) {
    const v = a[i];
    if (Number.isFinite(v) && mask(i)) {
      sum += v;
      n++;
    }
  }
  return { mean: n > 0 ? sum / n : NaN, count: n };
}

/** Trapezoidal integral ∫ y dx over [i0, i1]; segments touching a NaN are skipped. */
export function trapz(y: Series, x: Series, i0?: number, i1?: number): number {
  const [s, e] = clampRange(y, i0, i1);
  let sum = 0;
  for (let i = s + 1; i <= e; i++) {
    const a = y[i - 1];
    const b = y[i];
    const dx = x[i] - x[i - 1];
    if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(dx)) sum += 0.5 * (a + b) * dx;
  }
  return sum;
}

/** Cumulative path length of a planar trajectory (x, y), same length as inputs. */
export function cumulativeDistance(x: Series, y: Series): Float64Array {
  const n = Math.min(x.length, y.length);
  const out = new Float64Array(n);
  let acc = 0;
  let px = NaN;
  let py = NaN;
  for (let i = 0; i < n; i++) {
    const cx = x[i];
    const cy = y[i];
    if (Number.isFinite(cx) && Number.isFinite(cy)) {
      if (Number.isFinite(px)) acc += Math.hypot(cx - px, cy - py);
      px = cx;
      py = cy;
    }
    out[i] = acc;
  }
  return out;
}

/** Element-wise sum of two series (NaN if either is NaN). */
export function addSeries(a: Series, b: Series): Float64Array {
  const n = Math.min(a.length, b.length);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = a[i] + b[i];
  return out;
}

/** Value at the first / last finite sample of the range. */
export function firstFinite(a: Series, i0 = 0, i1 = a.length - 1): number {
  for (let i = Math.max(0, i0); i <= Math.min(a.length - 1, i1); i++) if (Number.isFinite(a[i])) return a[i];
  return NaN;
}

export function lastFinite(a: Series, i0 = 0, i1 = a.length - 1): number {
  for (let i = Math.min(a.length - 1, i1); i >= Math.max(0, i0); i--) if (Number.isFinite(a[i])) return a[i];
  return NaN;
}

/** Total time (s) during which mask(i) holds, using sample intervals t[i]−t[i−1]. */
export function timeWhere(t: Series, mask: (i: number) => boolean, i0 = 0, i1 = t.length - 1): number {
  let sum = 0;
  for (let i = Math.max(1, i0 + 1); i <= Math.min(t.length - 1, i1); i++) {
    if (mask(i) && mask(i - 1)) sum += t[i] - t[i - 1];
  }
  return sum;
}
