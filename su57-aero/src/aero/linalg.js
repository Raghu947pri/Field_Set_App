// Small dense linear algebra: LU with partial pivoting (multi-RHS) and
// restarted GMRES with Jacobi preconditioning for large dense systems.

export function luFactor(A, n) {
  // A: Float64Array n*n row-major, factored in place. Returns pivot array.
  const piv = new Int32Array(n);
  for (let k = 0; k < n; k++) {
    let p = k;
    let mx = Math.abs(A[k * n + k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(A[i * n + k]);
      if (v > mx) {
        mx = v;
        p = i;
      }
    }
    piv[k] = p;
    if (p !== k) {
      for (let j = 0; j < n; j++) {
        const t = A[k * n + j];
        A[k * n + j] = A[p * n + j];
        A[p * n + j] = t;
      }
    }
    const d = A[k * n + k];
    if (Math.abs(d) < 1e-300) throw new Error('singular matrix');
    for (let i = k + 1; i < n; i++) {
      const f = (A[i * n + k] /= d);
      if (f === 0) continue;
      const ri = i * n;
      const rk = k * n;
      for (let j = k + 1; j < n; j++) A[ri + j] -= f * A[rk + j];
    }
  }
  return piv;
}

export function luSolve(LU, piv, n, b) {
  const x = Float64Array.from(b);
  for (let k = 0; k < n; k++) {
    const p = piv[k];
    if (p !== k) {
      const t = x[k];
      x[k] = x[p];
      x[p] = t;
    }
  }
  for (let i = 0; i < n; i++) {
    let s = x[i];
    const ri = i * n;
    for (let j = 0; j < i; j++) s -= LU[ri + j] * x[j];
    x[i] = s;
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    const ri = i * n;
    for (let j = i + 1; j < n; j++) s -= LU[ri + j] * x[j];
    x[i] = s / LU[ri + i];
  }
  return x;
}

// GMRES(m) for A x = b with A given as a dense Float32Array/Float64Array (row-major).
export function gmres(A, n, b, { tol = 1e-6, restart = 40, maxIter = 400, x0 = null, onIter = null } = {}) {
  const diag = new Float64Array(n);
  for (let i = 0; i < n; i++) diag[i] = A[i * n + i] || 1;
  const matvec = (v, out) => {
    for (let i = 0; i < n; i++) {
      let s = 0;
      const r = i * n;
      for (let j = 0; j < n; j++) s += A[r + j] * v[j];
      out[i] = s / diag[i];
    }
  };
  const bp = new Float64Array(n);
  for (let i = 0; i < n; i++) bp[i] = b[i] / diag[i];
  const x = x0 ? Float64Array.from(x0) : new Float64Array(n);
  const bnorm = Math.hypot(...bp) || 1;
  const V = [];
  for (let i = 0; i <= restart; i++) V.push(new Float64Array(n));
  const H = new Float64Array((restart + 1) * restart);
  const cs = new Float64Array(restart);
  const sn = new Float64Array(restart);
  const e = new Float64Array(restart + 1);
  const w = new Float64Array(n);
  let it = 0;
  let res = 1;
  while (it < maxIter) {
    matvec(x, w);
    for (let i = 0; i < n; i++) V[0][i] = bp[i] - w[i];
    let beta = 0;
    for (let i = 0; i < n; i++) beta += V[0][i] * V[0][i];
    beta = Math.sqrt(beta);
    res = beta / bnorm;
    if (res < tol) break;
    for (let i = 0; i < n; i++) V[0][i] /= beta;
    e.fill(0);
    e[0] = beta;
    H.fill(0);
    let k = 0;
    for (; k < restart && it < maxIter; k++, it++) {
      matvec(V[k], w);
      for (let j = 0; j <= k; j++) {
        let h = 0;
        const vj = V[j];
        for (let i = 0; i < n; i++) h += w[i] * vj[i];
        H[j * restart + k] = h;
        for (let i = 0; i < n; i++) w[i] -= h * vj[i];
      }
      let hn = 0;
      for (let i = 0; i < n; i++) hn += w[i] * w[i];
      hn = Math.sqrt(hn);
      H[(k + 1) * restart + k] = hn;
      if (hn > 1e-14) for (let i = 0; i < n; i++) V[k + 1][i] = w[i] / hn;
      for (let j = 0; j < k; j++) {
        const a = H[j * restart + k];
        const c = H[(j + 1) * restart + k];
        H[j * restart + k] = cs[j] * a + sn[j] * c;
        H[(j + 1) * restart + k] = -sn[j] * a + cs[j] * c;
      }
      const a = H[k * restart + k];
      const c = H[(k + 1) * restart + k];
      const r = Math.hypot(a, c) || 1e-300;
      cs[k] = a / r;
      sn[k] = c / r;
      H[k * restart + k] = r;
      H[(k + 1) * restart + k] = 0;
      e[k + 1] = -sn[k] * e[k];
      e[k] = cs[k] * e[k];
      res = Math.abs(e[k + 1]) / bnorm;
      if (onIter) onIter(it, res);
      if (res < tol) {
        k++;
        it++;
        break;
      }
    }
    // back substitution
    const y = new Float64Array(k);
    for (let i = k - 1; i >= 0; i--) {
      let s = e[i];
      for (let j = i + 1; j < k; j++) s -= H[i * restart + j] * y[j];
      y[i] = s / H[i * restart + i];
    }
    for (let j = 0; j < k; j++) {
      const vj = V[j];
      const yj = y[j];
      for (let i = 0; i < n; i++) x[i] += yj * vj[i];
    }
    if (res < tol) break;
  }
  return { x, iterations: it, residual: res };
}
