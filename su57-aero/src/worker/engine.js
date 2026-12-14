// Analysis engine: owns the aerodynamic model and does every heavy computation.
// Runs inside a Web Worker (aero.worker.js) or, as a fallback, on the main thread.

import { buildAircraft } from '../geometry/aircraft.js';
import { AeroModel, MODEL_LIMITS, CONTROL_IDS } from '../aero/model.js';
import { decodePanelData } from '../aero/paneldata.js';
import { PANEL_DATA } from '../data/panels.js';
import { AERO_DATA } from '../data/aerodata.js';
import { SurfaceMapper } from '../aero/surface.js';
import { FlowField, SupersonicField, vortexSystem, shockSystem, rakeSeeds, traceStreamlines, sampleSlice, insideMask, sectionSegments } from '../aero/field.js';
import { flightState } from '../aero/atmosphere.js';
import { meshReport } from '../mesh/quality.js';
import { cleanMesh } from '../mesh/cleanup.js';
import { initManifold, unionComponents, patchName, deflectMesh } from '../geometry/union.js';
import { concatMeshes } from '../geometry/mesh.js';
import { stlBinary, stlAsciiPatches, objText, plyText, vtkText, stepFacetedBrep, gmshGeo, openFoamCase, csv } from '../export/formats.js';
import { makeZip } from '../export/zip.js';
import ManifoldModule from 'manifold-3d/manifold.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

// Wave-drag table: light 3-point smoothing (Fourier/roll-angle noise), linear interpolation.
export function waveDragFn(tab) {
  const m = tab.mach;
  const c = tab.CDw.map((v, i, a) => (i === 0 || i === a.length - 1 ? v : 0.25 * a[i - 1] + 0.5 * v + 0.25 * a[i + 1]));
  return (M) => {
    if (M <= m[0]) return c[0];
    for (let i = 0; i + 1 < m.length; i++) if (M <= m[i + 1]) {
      const t = (M - m[i]) / (m[i + 1] - m[i]);
      return c[i] * (1 - t) + c[i + 1] * t;
    }
    return c[c.length - 1];
  };
}

const NUM_KEYS = ['CL', 'CD', 'CDp', 'CD0', 'CDw', 'CY', 'Cl', 'Cm', 'Cn', 'LD', 'CN', 'CA', 'CNvLerx', 'CNvOuter', 'Mdd', 'Mcrit', 'kappa', 'eTrefftz', 'CLa', 'xac', 'postStall'];

export class Engine {
  constructor() {
    this.cache = null;
    this.wasm = null;
    this.wasmBinary = null;
  }

  init() {
    const t0 = Date.now();
    this.ac = buildAircraft(undefined, { res: 1 });
    const pd = decodePanelData(PANEL_DATA);
    this.model = new AeroModel(this.ac, pd, { wetted: AERO_DATA.wetted, waveDragAt: waveDragFn(AERO_DATA.waveDrag) });
    this.mapper = new SurfaceMapper(this.model, this.ac.components);
    const lat = this.model.lat;
    const corners = new Float32Array(lat.n * 12);
    lat.panels.forEach((p, i) => p.P.forEach((q, k) => corners.set(q, 12 * i + 3 * k)));
    const B = this.model.body;
    const L = this.model.L;
    return {
      ms: Date.now() - t0,
      refs: this.model.refs,
      xref: this.model.xrefDefault,
      limits: MODEL_LIMITS,
      controls: CONTROL_IDS,
      lattice: { n: lat.n, corners, surf: lat.panels.map((p) => p.surf), region: lat.panels.map((p) => p.region) },
      bodyPanels: B ? { n: B.pan.n, positions: Float32Array.from(pd.mesh.positions), indices: Uint32Array.from(pd.mesh.indices) } : null,
      aero: { wetted: AERO_DATA.wetted, wettedTotal: AERO_DATA.wettedTotal, waveDrag: AERO_DATA.waveDrag, areaNormal: AERO_DATA.areaNormal, union: AERO_DATA.union, tubes: AERO_DATA.tubes },
      layout: {
        lerxApexX: L.p.lerxApexX, lerxApexY: L.p.lerxApexY, xKink: L.xKink, wingKinkY: L.p.wingKinkY, semi: L.semi, wingZ: L.p.wingZ,
        sweepLE: L.p.wingSweepLE, lerxSweep: L.lerxSweep, length: L.p.length, xMacLE: L.ref.xMacLE, yMac: L.ref.yMac,
        lipX: L.p.lipX, nozzleExitX: L.p.nozzleExitX, finLE: L.fin.xLE(0),
      },
      plan: this.model.plan,
      fuse: this.model.fuse,
      dragItems: this.model.buildDragItems()?.map((d) => ({ name: d.name, Swet: d.Swet })) || [],
    };
  }

  // coefficients + distributions for one state (cached by state)
  prepare(st, needDist = true) {
    const key = JSON.stringify(st);
    if (this.cache && this.cache.key === key && (!needDist || this.cache.dist)) return this.cache;
    const res = this.model.coefficients(st, true);
    const dist = needDist ? this.model.distributions(st, res) : null;
    this.cache = { key, st, res, dist, field: null, sup: null };
    return this.cache;
  }

  summary(res) {
    const o = {};
    for (const k of NUM_KEYS) o[k] = res[k];
    o.regime = res.regime;
    o.leadingEdge = res.leadingEdge;
    o.F = res.F;
    o.M = res.M;
    o.fs = res.fs;
    o.parasite = res.parasite ? { CD0: res.parasite.CD0, CDf: res.parasite.CDf, leak: res.parasite.leak, CDbase: res.parasite.CDbase, rows: res.parasite.rows } : null;
    o.Vhat = res.Vhat;
    return o;
  }

  evaluate({ st, surface = true, chordY = null }) {
    const c = this.prepare(st, surface || chordY !== null);
    const { res, dist } = c;
    const out = { coef: this.summary(res) };
    const S = this.model.refs.S;
    const ref = st.xref || this.model.xrefDefault;
    // centre of pressure on the x axis (normal force) and force vectors (wind axes)
    out.xcp = Math.abs(res.CN) > 1e-4 ? ref[0] - (res.Cm * this.model.refs.c) / res.CN : null;
    out.vort = vortexSystem(this.model, st, res);
    out.shock = st.mach > 1 ? shockSystem(this.model, (c.sup = c.sup || new SupersonicField(AERO_DATA, st.mach)), st.mach, st.alpha) : null;
    out.span = this.model.vlm.spanLoad(res.G).map((s) => ({ ...s, ccl: s.ccl * (res.r || 1) }));
    out.strips = res.strips.map((s) => ({ strip: s.strip, side: s.side, surf: s.surf, kind: s.kind, A: s.A, V: s.V, cnv: s.cnv, bd: s.bd, sep: s.sep, y0: s.y0, y1: s.y1 }));
    out.gamma = Float32Array.from(res.G);
    if (dist) {
      out.dCp = Float32Array.from(dist.dCp);
      out.bodyCp = dist.bodyCp ? Float32Array.from(dist.bodyCp) : null;
      out.repaired = dist.repaired;
    }
    if (surface && dist) {
      const m = this.mapper.compute(st, res, dist);
      out.surface = {};
      for (const [id, v] of m) out.surface[id] = v;
    }
    if (chordY !== null && dist) out.chord = this.mapper.chordwise(st, res, dist, chordY);
    return out;
  }

  chordwise({ st, y }) {
    const c = this.prepare(st, true);
    return this.mapper.chordwise(st, c.res, c.dist, y);
  }

  derivatives({ st }) {
    return this.model.derivatives(st);
  }

  trim({ st }) {
    const dS = this.model.trim(st);
    const s2 = { ...st, defl: { ...(st.defl || {}), stab_R: dS, stab_L: dS } };
    const r = this.model.coefficients(s2);
    return { stab: dS, CL: r.CL, CD: r.CD, Cm: r.Cm, LD: r.LD };
  }

  sweep({ st, variable, values }) {
    const rows = [];
    for (const v of values) {
      const s = { ...st, [variable]: v };
      const r = this.model.coefficients(s);
      rows.push({ x: v, CL: r.CL, CD: r.CD, Cm: r.Cm, LD: r.LD, CD0: r.CD0, CDw: r.CDw, CDp: r.CDp, CLa: r.CLa, xac: r.xac, CY: r.CY, Cl: r.Cl, Cn: r.Cn, regime: r.regime, CNvLerx: r.CNvLerx, CNvOuter: r.CNvOuter, postStall: r.postStall });
    }
    return { variable, rows };
  }

  field(st) {
    const c = this.prepare(st, false);
    if (st.mach > 1.0) {
      if (!c.sup) c.sup = new SupersonicField(AERO_DATA, st.mach);
      return { kind: 'sup', f: c.sup, Vhat: c.res.Vhat };
    }
    if (!c.field) c.field = new FlowField(this.model, st, c.res);
    return { kind: 'sub', f: c.field, Vhat: c.res.Vhat };
  }

  async streamlines({ st, rake, n, zOffset = 0, y = 2 }, emit, isCancelled) {
    const { kind, f, Vhat } = this.field(st);
    const seeds = rakeSeeds(this.model, rake, n, { Vhat, zOffset, y });
    const vel = kind === 'sup' ? (x, yy, z, o) => f.vel(x, yy, z, o, Vhat) : (x, yy, z, o) => f.vel(x, yy, z, o);
    const all = [];
    const batch = 3;
    for (let i = 0; i < seeds.length; i += batch) {
      if (isCancelled && isCancelled()) return { cancelled: true, lines: all.length };
      const lines = traceStreamlines(vel, seeds.slice(i, i + batch), { h: 0.16, maxSteps: 360 });
      all.push(...lines);
      if (emit) emit({ lines, seeds: seeds.slice(i, i + batch), done: i + batch >= seeds.length, progress: Math.min(1, (i + batch) / seeds.length) });
      await tick();
    }
    return { count: all.length, kind };
  }

  slice({ st, plane, quantity, vectors }) {
    const { kind, f } = this.field(st);
    const q = kind === 'sup' && quantity !== 'vortx' ? 'cpSup' : quantity;
    let mask = null;
    if (kind === 'sub') mask = insideMask(this.ac.components.map((c) => c.mesh), plane);
    const r = sampleSlice(f, plane, q, { mask, vectors });
    return { vals: r.vals, vecs: r.vecs, quantity: q, plane, kind };
  }

  section({ axis, value }) {
    return sectionSegments(this.ac.components.map((c) => c.mesh), axis, value);
  }

  // ---------------------------------------------------------------- exports --
  async ensureManifold() {
    if (this.wasm) return this.wasm;
    if (!this.wasmBinary) throw new Error('Boolean kernel (WebAssembly) not loaded');
    this.wasm = await initManifold(ManifoldModule, { wasmBinary: this.wasmBinary });
    return this.wasm;
  }

  setWasm({ binary }) {
    this.wasmBinary = binary;
    return { ok: true };
  }

  // Build the export mesh. source: 'clean' | 'union' | 'components'
  async exportMesh({ source = 'clean', res = 1, closedInlets = true, defl = {}, simplify = 0, patches = 'bc', cleanup = true }) {
    const ac = buildAircraft(undefined, { res, closedInlets, clean: source === 'clean' });
    const comps = ac.components;
    let mesh;
    let note = '';
    if (source === 'components') {
      const list = comps.map((c, ci) => {
        const m = deflectMesh(c, defl[c.id] || 0);
        return { ...m, ci };
      });
      const merged = concatMeshes(list);
      const patch = new Int32Array(merged.indices.length / 3);
      let o = 0;
      list.forEach((m, k) => {
        patch.fill(k, o, o + m.indices.length / 3);
        o += m.indices.length / 3;
      });
      mesh = { positions: merged.positions, indices: merged.indices, patch, patchNames: comps.map((c) => c.id), bodies: list.map((m, k) => ({ name: comps[k].id, positions: m.positions, indices: m.indices })) };
      note = 'Separate closed solids per component (overlapping where they join) - for CAD and visualisation, not a single CFD surface.';
    } else {
      const wasm = await this.ensureManifold();
      const d = source === 'clean' ? Object.fromEntries(Object.entries(defl).filter(([k]) => /^(stab|fin)_/.test(k))) : defl;
      const U = unionComponents(wasm, comps, { deflections: d, simplify: simplify || undefined });
      const names = [];
      const idx = new Map();
      const nt = U.indices.length / 3;
      const patch = new Int32Array(nt);
      for (let t = 0; t < nt; t++) {
        const nm = patchName(comps, U.comp[t], U.tag[t], patches);
        if (!idx.has(nm)) {
          idx.set(nm, names.length);
          names.push(nm);
        }
        patch[t] = idx.get(nm);
      }
      // sliver clean-up: collapse edges under 3 mm, then flip needles on near-flat pairs
      const cm = cleanup ? cleanMesh({ positions: U.positions, indices: U.indices, patch }, { minLength: 0.003 }) : { positions: U.positions, indices: U.indices, patch, collapsed: 0, flips: 0 };
      mesh = { positions: cm.positions, indices: cm.indices, patch: cm.patch, patchNames: names, bodies: [{ name: source === 'clean' ? 'su57_clean_oml' : 'su57_oml', positions: cm.positions, indices: cm.indices }] };
      const fix = cleanup ? ` Sliver clean-up: ${cm.collapsed} edges under 3 mm collapsed, ${cm.flips} edges flipped on flat pairs.` : '';
      note = (source === 'clean'
        ? 'Single watertight shell: wing devices faired at neutral; stabilator / fin deflections applied.'
        : 'Boolean union with the current deflections. Hinge-line slots and gaps of the deflected surfaces may remain as small handles (see genus).') + fix;
    }
    const report = meshReport(mesh);
    return { mesh, report, note, source, res, closedInlets };
  }

  async export(opts) {
    const { format, st } = opts;
    const em = await this.exportMesh(opts);
    const { mesh, report } = em;
    const base = `su57_${em.source}${em.closedInlets ? '' : '_openinlets'}`;
    const files = [];
    const fields = {};
    if (opts.withFields && em.source === 'components' && st) {
      // per-vertex fields from the current solution (component export only)
      const c = this.prepare(st, true);
      const m = this.mapper.compute(st, c.res, c.dist);
      const order = this.ac.components.map((cc) => cc.id);
      for (const key of ['cp', 'speed', 'bl', 'risk']) {
        const parts = order.map((id) => m.get(id)[key]);
        const total = parts.reduce((s, a) => s + a.length, 0);
        if (total * 3 !== mesh.positions.length) break;
        const a = new Float32Array(total);
        let o = 0;
        for (const p of parts) {
          a.set(p, o);
          o += p.length;
        }
        fields[key === 'speed' ? 'V_over_Vinf' : key === 'bl' ? 'bl_thickness_mm' : key === 'risk' ? 'separation_risk' : 'Cp'] = a;
      }
    }
    const fs = st ? flightState({ altitude: st.altitude ?? 6000, dT: st.dT || 0, rho: st.rho || null, mach: st.mach }) : null;
    const meta = { generator: 'su57-aero-lab', units: 'metres', axes: 'x aft, y starboard, z up; origin at nose tip', source: em.source, resolution: em.res, closedInlets: em.closedInlets, note: em.note, report: { ...report, perTri: undefined }, provenance: 'Geometry reconstructed from public dimensions and imagery; not manufacturer data.' };
    if (format === 'stl') files.push({ name: `${base}.stl`, data: stlBinary(mesh) });
    else if (format === 'step') files.push({ name: `${base}.step`, data: stepFacetedBrep(mesh.bodies, { name: base }) });
    else if (format === 'package') {
      files.push({ name: `${base}.stl`, data: stlBinary(mesh) });
      files.push({ name: `${base}_patches.stl`, data: stlAsciiPatches(mesh) });
      files.push({ name: `${base}.obj`, data: objText(mesh) });
      files.push({ name: `${base}.ply`, data: plyText(mesh, fields) });
      files.push({ name: `${base}.vtk`, data: vtkText(mesh, fields) });
      files.push({ name: `${base}.geo`, data: gmshGeo({ stl: `${base}.stl`, box: [-40, 80, -40, 40, -30, 30] }) });
      const foam = openFoamCase({ stl: `${base}_patches.stl`, regions: mesh.patchNames, fs, alpha: st?.alpha || 0, beta: st?.beta || 0, Lref: this.model.refs.c, Sref: this.model.refs.S, xref: (st?.xref || this.model.xrefDefault).map((v) => +v.toFixed(4)) });
      for (const [p, txt] of Object.entries(foam)) files.push({ name: `openfoam/${p}`, data: txt });
      files.push({ name: `openfoam/constant/triSurface/${base}_patches.stl`, data: stlAsciiPatches(mesh) });
      files.push({ name: 'mesh_report.json', data: JSON.stringify(meta, null, 2) });
      files.push({ name: 'README.txt', data: packageReadme(meta, mesh) });
      const zip = await makeZip(files.map((f) => ({ name: f.name, data: f.data })));
      return { files: [{ name: `${base}_cfd_package.zip`, data: zip.buffer }], report, note: em.note, meta };
    }
    return { files, report, note: em.note, meta };
  }

  dataExport({ kind, st, sweeps }) {
    if (kind === 'area') {
      const a = AERO_DATA.areaNormal;
      return { name: 'su57_area_distribution.csv', data: csv(a.x.map((x, i) => [x, a.S[i], a.raw[i]]), ['x_m', 'S_corrected_m2', 'S_geometric_m2']) };
    }
    if (kind === 'params') {
      return { name: 'su57_parameters.json', data: JSON.stringify({ params: this.ac.params, ref: this.model.refs, xref: this.model.xrefDefault, wetted: AERO_DATA.wetted, union: AERO_DATA.union, note: 'Public-dimension reconstruction; estimated values are not manufacturer data.' }, null, 2) };
    }
    if (kind === 'lattice') {
      const lat = this.model.lat;
      const c = st ? this.prepare(st, true) : null;
      return { name: 'su57_vortex_lattice.csv', data: csv(lat.panels.map((p, i) => [i, p.surf, p.side, p.region, ...p.P.flat(), p.area, c ? c.res.G[i] : '', c ? c.dist.dCp[i] : '']), ['panel', 'surface', 'side', 'region', 'x1', 'y1', 'z1', 'x2', 'y2', 'z2', 'x3', 'y3', 'z3', 'x4', 'y4', 'z4', 'area_m2', 'Gamma_over_Vinf_m', 'dCp']) };
    }
    return null;
  }
}

function packageReadme(meta, mesh) {
  const r = meta.report;
  return `su57-aero-lab CFD geometry package
===================================
Source mesh: ${meta.source} (resolution factor ${meta.resolution}; inlets ${meta.closedInlets ? 'faired (closed) at the lip, nozzles closed at the exit plane' : 'open to the engine face'})
${meta.note}

Units: metres. Axes: x aft, y starboard, z up; origin at the nose tip.
Patches: ${mesh.patchNames.join(', ')}

Mesh check: ${r.triangles} triangles, ${r.vertices} vertices, watertight ${r.watertight}, shells ${r.shells}, genus ${r.genus}
  boundary edges ${r.boundaryEdges}, non-manifold edges ${r.nonManifoldEdges}, degenerate triangles ${r.degenerate}
  min angle p50 ${r.minAngle.p50.toFixed(1)} deg (min ${r.minAngle.min.toFixed(2)}; ${r.minAngle.under1} triangles under 1 deg), aspect p95 ${r.aspect.p95.toFixed(2)}
  enclosed volume ${r.volume.toFixed(3)} m3, area ${r.area.toFixed(2)} m2

Files
  *.stl            binary STL (single solid)
  *_patches.stl    ASCII STL, one solid per boundary patch (snappyHexMesh regions)
  *.obj            Wavefront OBJ with patch groups
  *.ply / *.vtk    surface with per-vertex fields (component export only: Cp, V/Vinf,
                   boundary-layer thickness, separation risk - model estimates)
  *.geo            Gmsh external-flow domain template
  openfoam/        snappyHexMesh case skeleton with the selected freestream

The triangulation is a geometry definition. Re-mesh it in your CFD pre-processor
(snappyHexMesh, Gmsh classify/reparametrise, Pointwise, ANSA, ...). A clean-up
pass collapsed edges shorter than 3 mm and flipped needle triangles on flat pairs;
a few sliver triangles remain along intersection curves from the boolean union.

Templates tested on the coarse package. Gmsh 4.15.2 meshed the .geo with no inverted
tetrahedra (about 1.06 million, Netgen-optimised; 95 stay near-flat where they touch
slivers). OpenFOAM v1912 ran blockMesh, surfaceFeatureExtract and snappyHexMesh to
completion, in serial and on 4 cores; with the case as shipped (3.15 million cells)
checkMesh flags 2 highly skewed faces. Check sizes and quality for your own case.

Provenance: ${meta.provenance}
Do not present results computed on this geometry as Su-57 performance data.
`;
}
