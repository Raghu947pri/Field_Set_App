// File output (the host's downloads capability, or a plain link when the page
// runs as a standalone file), clipboard, and user CFD data import.

let dl;
let probed = false;

const inHost = () => typeof window !== 'undefined' && window.claude && typeof window.claude.use === 'function';

// Resolve once: the host's downloads capability, 'link' for standalone use,
// or null when saving files is not possible here.
export async function downloadMode() {
  if (probed) return dl;
  probed = true;
  if (inHost()) {
    try {
      const d = await window.claude.use('downloads');
      dl = d ? { kind: 'host', api: d } : null;
    } catch (e) {
      dl = null;
    }
  } else dl = { kind: 'link' };
  return dl;
}

const MESSAGES = {
  declined: 'Saving was declined.',
  rate_limited: 'Too many saves in a short time. Wait a moment and try again.',
  rejected_extension: 'This file type cannot be saved here.',
  extension_not_enabled: 'This file type cannot be saved in this view.',
  too_large: 'The file is too large to save here. Try the coarse resolution.',
  host_unavailable: 'This app cannot save files. Open the page in a browser or on a computer to save it.',
  unavailable: 'Saving files is not available in this view.',
};
for (const k of ['not_granted', 'capability_disabled', 'capability_removed']) MESSAGES[k] = MESSAGES.unavailable;

// Returns { ok, message }
export async function saveFile(filename, data, mime = 'application/octet-stream') {
  const m = await downloadMode();
  if (!m) return { ok: false, message: MESSAGES.unavailable };
  if (m.kind === 'host') {
    try {
      // large binary payloads go over as a Blob (handed over, not copied)
      const payload = typeof data === 'string' || data instanceof Blob ? data : new Blob([data], { type: mime });
      await m.api.save({ filename, data: payload });
      return { ok: true, message: `Saved ${filename}` };
    } catch (e) {
      const code = (e && (e.code || e.name)) || '';
      return { ok: false, message: MESSAGES[code] || `Could not save ${filename}${e && e.message ? ': ' + e.message : ''}` };
    }
  }
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { ok: true, message: `Saved ${filename}` };
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return { ok: true, message: 'Copied to the clipboard' };
  } catch (e) {
    return { ok: false, message: 'The clipboard is not available here.' };
  }
}

// Parse x,y,z,Cp point data (CSV / whitespace; header optional; extra columns ignored
// unless a header names a Cp-like column).
export function parsePointCSV(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !/^\s*[#%]/.test(l));
  if (!lines.length) throw new Error('The file is empty.');
  const split = (l) => l.trim().split(/[\s,;]+/);
  let cols = { x: 0, y: 1, z: 2, v: 3 };
  let start = 0;
  const first = split(lines[0]);
  if (first.some((c) => !Number.isFinite(parseFloat(c)))) {
    const low = first.map((c) => c.toLowerCase().replace(/["']/g, ''));
    const find = (re, def) => {
      const i = low.findIndex((c) => re.test(c));
      return i >= 0 ? i : def;
    };
    cols = { x: find(/^(x|points?:0|coordinatex)/, 0), y: find(/^(y|points?:1|coordinatey)/, 1), z: find(/^(z|points?:2|coordinatez)/, 2), v: find(/^(cp|c_p|pressure_?coefficient|pressurecoefficient)/, 3) };
    start = 1;
  }
  const n = lines.length - start;
  const P = new Float32Array(3 * n);
  const V = new Float32Array(n);
  let k = 0;
  for (let i = start; i < lines.length; i++) {
    const c = split(lines[i]);
    const x = parseFloat(c[cols.x]), y = parseFloat(c[cols.y]), z = parseFloat(c[cols.z]), v = parseFloat(c[cols.v]);
    if (![x, y, z, v].every(Number.isFinite)) continue;
    P[3 * k] = x;
    P[3 * k + 1] = y;
    P[3 * k + 2] = z;
    V[k] = v;
    k++;
  }
  if (k < 10) throw new Error('Fewer than 10 numeric rows of x, y, z, Cp were found.');
  return { P: P.subarray(0, 3 * k), V: V.subarray(0, k), n: k, columns: cols };
}

// Nearest-point mapping of scattered data onto mesh vertices with a uniform grid.
export function makePointIndex(P, cell = 0.25) {
  const n = P.length / 3;
  const map = new Map();
  const key = (i, j, k) => `${i},${j},${k}`;
  for (let t = 0; t < n; t++) {
    const kk = key(Math.floor(P[3 * t] / cell), Math.floor(P[3 * t + 1] / cell), Math.floor(P[3 * t + 2] / cell));
    let a = map.get(kk);
    if (!a) map.set(kk, (a = []));
    a.push(t);
  }
  return {
    nearest(x, y, z, maxRing = 6) {
      const ci = Math.floor(x / cell), cj = Math.floor(y / cell), ck = Math.floor(z / cell);
      let best = -1;
      let bd = Infinity;
      for (let r = 0; r <= maxRing; r++) {
        for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) for (let k = ck - r; k <= ck + r; k++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj), Math.abs(k - ck)) !== r) continue;
          const a = map.get(key(i, j, k));
          if (!a) continue;
          for (const t of a) {
            const d = (P[3 * t] - x) ** 2 + (P[3 * t + 1] - y) ** 2 + (P[3 * t + 2] - z) ** 2;
            if (d < bd) {
              bd = d;
              best = t;
            }
          }
        }
        if (best >= 0 && Math.sqrt(bd) <= r * cell) break;
      }
      return { index: best, dist: Math.sqrt(bd) };
    },
  };
}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
