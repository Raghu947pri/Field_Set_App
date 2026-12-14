// Compact (base64) encoding of the precomputed panel solution.

function toB64(u8) {
  if (typeof Buffer !== 'undefined') return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(s) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
  const bin = atob(s);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}
const enc = (ta) => toB64(new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength));
const dec = (s, T) => {
  const u8 = fromB64(s);
  return new T(u8.buffer, u8.byteOffset, u8.byteLength / T.BYTES_PER_ELEMENT);
};

export function encodePanelData({ U, pan, sols, vel, compIds, res, sliver }) {
  const bases = Object.keys(sols);
  return {
    version: 1,
    res,
    n: pan.n,
    nv: U.positions.length / 3,
    compIds,
    bases,
    positions: enc(Float32Array.from(U.positions)),
    indices: enc(Uint32Array.from(U.indices)),
    comp: enc(Uint8Array.from(U.comp)),
    tag: enc(Uint8Array.from(U.tag)),
    bc: enc(Uint8Array.from(pan.bc)),
    sliver: enc(Uint8Array.from(sliver || new Uint8Array(pan.n))),
    sigma: Object.fromEntries(bases.map((k) => [k, enc(Float32Array.from(sols[k].sigma))])),
    vel: Object.fromEntries(bases.map((k) => [k, enc(Float32Array.from(vel[k]))])),
    info: Object.fromEntries(bases.map((k) => [k, { iterations: sols[k].iterations, residual: sols[k].residual }])),
    volume: U.volume,
    area: U.area,
    genus: U.genus,
  };
}

export function decodePanelData(d) {
  const positions = dec(d.positions, Float32Array);
  const indices = dec(d.indices, Uint32Array);
  return {
    res: d.res,
    n: d.n,
    compIds: d.compIds,
    bases: d.bases,
    mesh: {
      positions: Float64Array.from(positions),
      indices,
      comp: Int32Array.from(dec(d.comp, Uint8Array)),
      tag: Int32Array.from(dec(d.tag, Uint8Array)),
      bc: Int8Array.from(dec(d.bc, Uint8Array)),
    },
    sliver: d.sliver ? dec(d.sliver, Uint8Array) : new Uint8Array(d.n),
    sigma: Object.fromEntries(d.bases.map((k) => [k, dec(d.sigma[k], Float32Array)])),
    vel: Object.fromEntries(d.bases.map((k) => [k, dec(d.vel[k], Float32Array)])),
    info: d.info,
    volume: d.volume,
    area: d.area,
    genus: d.genus,
  };
}
