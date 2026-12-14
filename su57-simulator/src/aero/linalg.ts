/**
 * Dense linear algebra for the aerodynamic solvers: LU decomposition with partial pivoting
 * (Doolittle, row-major Float64Array). Factor once, solve for many right-hand sides.
 */

export class LUDecomposition {
  readonly n: number;
  /** Packed L (unit diagonal, below) and U (on/above diagonal), row-major. */
  readonly lu: Float64Array;
  /** Row interchange performed at elimination step k. */
  readonly piv: Int32Array;
  /** Smallest |pivot| encountered (a cheap conditioning indicator). */
  minPivot = Infinity;
  private done = 0; // number of completed elimination steps

  /**
   * @param a      n×n matrix, row-major. Copied unless `inPlace` is true.
   * @param n      dimension
   * @param inPlace factor directly in `a` (saves memory for large systems)
   * @param defer  do not factor in the constructor (used by luFactorAsync)
   */
  constructor(a: Float64Array, n: number, inPlace = false, defer = false) {
    if (a.length < n * n) throw new Error('LUDecomposition: matrix too small');
    this.n = n;
    this.lu = inPlace ? a : a.slice(0, n * n);
    this.piv = new Int32Array(n);
    if (!defer) this.factorSteps(n);
  }

  get complete(): boolean {
    return this.done >= this.n;
  }

  /** Perform up to `count` elimination steps; returns true when the factorisation is complete. */
  factorSteps(count: number): boolean {
    const { n, lu, piv } = this;
    const end = Math.min(n, this.done + count);
    for (let k = this.done; k < end; k++) {
      // Partial pivoting: largest |a_ik| for i >= k.
      let p = k;
      let maxAbs = Math.abs(lu[k * n + k]);
      for (let i = k + 1; i < n; i++) {
        const v = Math.abs(lu[i * n + k]);
        if (v > maxAbs) {
          maxAbs = v;
          p = i;
        }
      }
      piv[k] = p;
      if (maxAbs === 0 || !Number.isFinite(maxAbs)) throw new Error(`LUDecomposition: singular matrix at column ${k}`);
      if (maxAbs < this.minPivot) this.minPivot = maxAbs;
      if (p !== k) {
        const rk = k * n, rp = p * n;
        for (let j = 0; j < n; j++) {
          const t = lu[rk + j];
          lu[rk + j] = lu[rp + j];
          lu[rp + j] = t;
        }
      }
      const rk = k * n;
      const inv = 1 / lu[rk + k];
      for (let i = k + 1; i < n; i++) {
        const ri = i * n;
        const l = lu[ri + k] * inv;
        if (l === 0) continue;
        lu[ri + k] = l;
        for (let j = k + 1; j < n; j++) lu[ri + j] -= l * lu[rk + j];
      }
    }
    this.done = end;
    return this.done >= n;
  }

  /** Solve A x = b. `b` is not modified. */
  solve(b: ArrayLike<number>, out: Float64Array = new Float64Array(this.n)): Float64Array {
    if (!this.complete) throw new Error('LUDecomposition: factorisation incomplete');
    const { n, lu, piv } = this;
    for (let i = 0; i < n; i++) out[i] = b[i];
    for (let k = 0; k < n; k++) {
      const p = piv[k];
      if (p !== k) {
        const t = out[k];
        out[k] = out[p];
        out[p] = t;
      }
    }
    // Forward substitution (unit lower triangle).
    for (let i = 1; i < n; i++) {
      const ri = i * n;
      let s = out[i];
      for (let j = 0; j < i; j++) s -= lu[ri + j] * out[j];
      out[i] = s;
    }
    // Back substitution.
    for (let i = n - 1; i >= 0; i--) {
      const ri = i * n;
      let s = out[i];
      for (let j = i + 1; j < n; j++) s -= lu[ri + j] * out[j];
      out[i] = s / lu[ri + i];
    }
    return out;
  }
}

export function luFactor(a: Float64Array, n: number, inPlace = false): LUDecomposition {
  return new LUDecomposition(a, n, inPlace);
}

/**
 * Factor without blocking the event loop for long: works in time slices of `budgetMs`
 * and awaits `yieldFn` between slices.
 */
export async function luFactorAsync(
  a: Float64Array,
  n: number,
  yieldFn: () => Promise<void>,
  budgetMs = 25,
  inPlace = false,
): Promise<LUDecomposition> {
  const lu = new LUDecomposition(a, n, inPlace, true);
  const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let deadline = now() + budgetMs;
  while (!lu.complete) {
    lu.factorSteps(8);
    if (now() >= deadline) {
      await yieldFn();
      deadline = now() + budgetMs;
    }
  }
  return lu;
}

/** One-shot dense solve A x = b. */
export function solveLinear(a: Float64Array, n: number, b: ArrayLike<number>): Float64Array {
  return new LUDecomposition(a, n).solve(b);
}

/** Matrix–vector product y = A x (row-major n×n). */
export function matVec(a: Float64Array, n: number, x: ArrayLike<number>, out = new Float64Array(n)): Float64Array {
  for (let i = 0; i < n; i++) {
    const ri = i * n;
    let s = 0;
    for (let j = 0; j < n; j++) s += a[ri + j] * x[j];
    out[i] = s;
  }
  return out;
}
