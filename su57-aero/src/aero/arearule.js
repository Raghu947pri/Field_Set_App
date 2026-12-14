// Supersonic area rule: Mach-plane cross-sectional area distributions of the
// closed outer mould line and far-field (Harris / von Karman) wave drag.
//
// For roll angle theta the cutting planes are  xi = x - B (y cos(theta) + z sin(theta)),
// B = sqrt(M^2 - 1) (B = 0 gives normal cuts: transonic area rule). The shear
// x -> xi has unit Jacobian, so the area of each section measured in the (y, z)
// projection is the projected area of the oblique cut, exactly what the
// equivalent-body theory needs. Areas are found with Green's theorem on the
// intersection segments of every triangle - one O(N) sweep per roll angle.

export function areaDistribution(mesh, { B = 0, theta = 0, n = 160, x0 = null, x1 = null } = {}) {
  const P = mesh.positions;
  const I = mesh.indices;
  const cy = B * Math.cos(theta);
  const cz = B * Math.sin(theta);
  const nv = P.length / 3;
  const xi = new Float64Array(nv);
  let lo = Infinity;
  let hi = -Infinity;
  for (let v = 0; v < nv; v++) {
    const s = P[3 * v] - cy * P[3 * v + 1] - cz * P[3 * v + 2];
    xi[v] = s;
    if (s < lo) lo = s;
    if (s > hi) hi = s;
  }
  const a = x0 ?? lo;
  const b = x1 ?? hi;
  const h = (b - a) / (n - 1);
  const eps = 1.234567e-7 * (b - a);
  const area = new Float64Array(n);
  const ys = [0, 0, 0];
  const zs = [0, 0, 0];
  const ss = [0, 0, 0];
  for (let t = 0; t < I.length; t += 3) {
    let smin = Infinity;
    let smax = -Infinity;
    for (let k = 0; k < 3; k++) {
      const v = I[t + k];
      ss[k] = xi[v];
      ys[k] = P[3 * v + 1];
      zs[k] = P[3 * v + 2];
      if (ss[k] < smin) smin = ss[k];
      if (ss[k] > smax) smax = ss[k];
    }
    const j0 = Math.max(0, Math.ceil((smin - a - eps) / h));
    const j1 = Math.min(n - 1, Math.floor((smax - a - eps) / h));
    for (let j = j0; j <= j1; j++) {
      const c = a + j * h + eps; // tiny offset: avoid planes through vertices
      let yu = 0, zu = 0, yd = 0, zd = 0, fu = false, fd = false;
      for (let k = 0; k < 3; k++) {
        const k2 = (k + 1) % 3;
        const s0 = ss[k];
        const s1 = ss[k2];
        if (s0 < c && s1 >= c) {
          const f = (c - s0) / (s1 - s0);
          yu = ys[k] + f * (ys[k2] - ys[k]);
          zu = zs[k] + f * (zs[k2] - zs[k]);
          fu = true;
        } else if (s0 >= c && s1 < c) {
          const f = (c - s0) / (s1 - s0);
          yd = ys[k] + f * (ys[k2] - ys[k]);
          zd = zs[k] + f * (zs[k2] - zs[k]);
          fd = true;
        }
      }
      if (fu && fd) area[j] += 0.5 * (yd * zu - yu * zd);
    }
  }
  const x = new Float64Array(n);
  for (let j = 0; j < n; j++) x[j] = a + j * h;
  return { x, area, h };
}

// Von Karman slender-body wave drag D/q for an area distribution S(x) on a uniform
// grid with S'(ends) ~ 0. Fourier sine series of S' in phi, x = x0 + L/2 (1 - cos phi):
// D/q = (pi/4) * sum n A_n^2.
export function waveDragDq(x, S, nTerms = 48) {
  const n = x.length;
  const L = x[n - 1] - x[0];
  const h = L / (n - 1);
  // smoothed derivative
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    d[i] = (S[b] - S[a]) / ((b - a) * h);
  }
  const sm = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0, w = 0;
    for (let k = -2; k <= 2; k++) {
      const j = i + k;
      if (j < 0 || j >= n) continue;
      const wk = 3 - Math.abs(k);
      s += wk * d[j];
      w += wk;
    }
    sm[i] = s / w;
  }
  const Np = 720;
  const Sp = (xx) => {
    const f = (xx - x[0]) / h;
    const i = Math.min(n - 2, Math.max(0, Math.floor(f)));
    const t = f - i;
    return sm[i] * (1 - t) + sm[i + 1] * t;
  };
  const vals = new Float64Array(Np + 1);
  for (let k = 0; k <= Np; k++) {
    const phi = (Math.PI * k) / Np;
    vals[k] = Sp(x[0] + (L / 2) * (1 - Math.cos(phi)));
  }
  let D = 0;
  const coef = [];
  for (let m = 1; m <= nTerms; m++) {
    let s = 0;
    for (let k = 0; k <= Np; k++) {
      const w = k === 0 || k === Np ? 0.5 : 1;
      s += w * vals[k] * Math.sin(m * ((Math.PI * k) / Np));
    }
    const Am = ((2 / Math.PI) * s * Math.PI) / Np;
    coef.push(Am);
    D += m * Am * Am;
  }
  return { Dq: (Math.PI / 4) * D, coef, dSdx: sm };
}

// Sears-Haack body with the same length and volume: D/q = 128 V^2 / (pi L^4)
export function searsHaack(L, V) {
  const Dq = (128 * V * V) / (Math.PI * Math.pow(L, 4));
  const n = 160;
  const x = new Float64Array(n);
  const S = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    x[i] = t * L;
    S[i] = ((16 * V) / (3 * Math.PI * L)) * Math.pow(4 * t * (1 - t), 1.5);
  }
  return { Dq, x, S };
}

/**
 * Wave drag of the configuration at Mach M (>= 1) from Mach-plane cuts averaged
 * over roll angle. Streamtube corrections: the captured flow (A_capture, from the
 * lip station) is removed from the area and the exhaust plume (A_exit) is added
 * as a cylinder from the nozzle exit station onward.
 */
export function configurationWaveDrag(mesh, M, opts = {}) {
  const nTheta = opts.nTheta || 12;
  const B = M > 1 ? Math.sqrt(M * M - 1) : 0;
  const n = opts.n || 160;
  const pad = opts.pad || 1.2;
  const lips = opts.lips || []; // [{x, y, z, area}]
  const exits = opts.exits || []; // [{x, y, z, area}]
  const results = [];
  let Dsum = 0;
  for (let k = 0; k < nTheta; k++) {
    // symmetric configuration: theta in (-pi/2, pi/2] suffices
    const theta = -Math.PI / 2 + (Math.PI * (k + 0.5)) / nTheta;
    const raw = areaDistribution(mesh, { B, theta, n: 4 });
    const lo = raw.x[0];
    const hi = raw.x[raw.x.length - 1] + pad;
    const d = areaDistribution(mesh, { B, theta, n, x0: lo, x1: hi });
    const S = Float64Array.from(d.area);
    const shift = (p) => p.x - B * (p.y * Math.cos(theta) + p.z * Math.sin(theta));
    for (const l of lips) {
      const xs = shift(l);
      for (let j = 0; j < n; j++) if (d.x[j] >= xs) S[j] -= l.area;
    }
    for (const e of exits) {
      const xs = shift(e);
      for (let j = 0; j < n; j++) if (d.x[j] >= xs) S[j] += e.area;
    }
    // hold the end flat (plume) so S'(end) = 0
    const wd = waveDragDq(d.x, S);
    Dsum += wd.Dq;
    results.push({ theta, x: d.x, S, raw: d.area, Dq: wd.Dq });
  }
  return { Dq: Dsum / nTheta, B, perTheta: results };
}

// Capture (intake face) and exhaust (nozzle exit) streamtube areas from a closed
// union mesh: projected area normal to x and centroid, per side.
export function streamtubeFaces(components, U) {
  const acc = {};
  const P = U.positions;
  const I = U.indices;
  for (let t = 0; t < I.length / 3; t++) {
    const c = components[U.comp[t]];
    const pn = c.mesh.patchNames[U.tag[t]];
    if (pn !== 'intake_face' && pn !== 'nozzle_exit') continue;
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], d = 3 * I[3 * t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2];
    const ax = 0.5 * Math.abs(uy * vz - uz * vy);
    const key = pn + ':' + c.side;
    const r = (acc[key] = acc[key] || { kind: pn, side: c.side, area: 0, x: 0, y: 0, z: 0 });
    r.area += ax;
    r.x += ax * (P[a] + P[b] + P[d]) / 3;
    r.y += ax * (P[a + 1] + P[b + 1] + P[d + 1]) / 3;
    r.z += ax * (P[a + 2] + P[b + 2] + P[d + 2]) / 3;
  }
  const lips = [];
  const exits = [];
  for (const r of Object.values(acc)) {
    const o = { side: r.side, area: r.area, x: r.x / r.area, y: r.y / r.area, z: r.z / r.area };
    (r.kind === 'intake_face' ? lips : exits).push(o);
  }
  return { lips, exits };
}
