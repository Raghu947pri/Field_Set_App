#!/usr/bin/env node
// Command-line geometry and data export, using the same engine as the browser app.
//
//   node cli/export-mesh.mjs [--format stl|step|package|obj|vtk|ply] [--source clean|union|components]
//                            [--res 0.6|1|1.6] [--open-inlets] [--alpha 4] [--beta 0] [--mach 0.6]
//                            [--altitude 6000] [--defl stab_L=-5,stab_R=-5] [--out out/export]
//                            [--data area|params|lattice|polar|mach]
//
// Units are metres; axes x aft, y starboard, z up, origin at the nose tip.
// Geometry is a reconstruction from public dimensions and imagery, not manufacturer data.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Engine } from '../src/worker/engine.js';
import { objText, plyText, vtkText } from '../src/export/formats.js';

const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const o = { format: 'stl', source: 'clean', res: 1, closedInlets: true, alpha: 4, beta: 0, mach: 0.6, altitude: 6000, out: 'out/export', defl: {}, data: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--format') o.format = next();
    else if (a === '--source') o.source = next();
    else if (a === '--res') o.res = Number(next());
    else if (a === '--open-inlets') o.closedInlets = false;
    else if (a === '--alpha') o.alpha = Number(next());
    else if (a === '--beta') o.beta = Number(next());
    else if (a === '--mach') o.mach = Number(next());
    else if (a === '--altitude') o.altitude = Number(next());
    else if (a === '--out') o.out = next();
    else if (a === '--data') o.data = next();
    else if (a === '--defl') {
      for (const kv of next().split(',')) {
        const [k, v] = kv.split('=');
        if (k && v !== undefined) o.defl[k.trim()] = Number(v);
      }
    } else if (a === '-h' || a === '--help') o.help = true;
    else throw new Error(`Unknown option ${a}`);
  }
  if (!['stl', 'step', 'package', 'obj', 'vtk', 'ply'].includes(o.format)) throw new Error(`Unknown format ${o.format}`);
  if (!['clean', 'union', 'components'].includes(o.source)) throw new Error(`Unknown source ${o.source}`);
  if (!(o.res >= 0.4 && o.res <= 2.5)) throw new Error('--res must be between 0.4 and 2.5');
  return o;
}

const HELP = `Su-57 aero lab - geometry and data export

  --format   stl | step | package | obj | vtk | ply      (default stl)
  --source   clean | union | components                 (default clean)
             clean       one watertight shell, wing devices faired at neutral
             union       boolean union with the given deflections
             components  separate closed solids per component (CAD / visualisation)
  --res      surface resolution factor, 0.4-2.5          (default 1)
  --open-inlets  keep the intake ducts open to the engine face
  --defl     control deflections in degrees, e.g. stab_L=-5,stab_R=-5,fin_L=10
  --alpha --beta --mach --altitude   flight condition for the CFD case files
  --data     area | params | lattice | polar | mach      write a data file instead
  --out      output directory                            (default out/export)
`;

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) {
    process.stdout.write(HELP);
    return;
  }
  fs.mkdirSync(o.out, { recursive: true });
  const e = new Engine();
  e.init();
  const st = { alpha: o.alpha, beta: o.beta, mach: o.mach, altitude: o.altitude, dT: 0, defl: o.defl };
  const write = (name, data) => {
    const p = path.join(o.out, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof data === 'string' ? data : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data));
    const size = fs.statSync(p).size;
    console.log(`wrote ${p} (${(size / 1048576).toFixed(2)} MB)`);
  };

  if (o.data) {
    if (o.data === 'polar' || o.data === 'mach') {
      const values = o.data === 'polar' ? Array.from({ length: 34 }, (_, i) => -6 + 2 * i) : Array.from({ length: 29 }, (_, i) => +(0.2 + 0.065 * i).toFixed(3));
      const r = e.sweep({ st, variable: o.data === 'polar' ? 'alpha' : 'mach', values });
      const keys = ['CL', 'CD', 'Cm', 'LD', 'CDw', 'CLa', 'xac'];
      const head = [o.data === 'polar' ? 'alpha_deg' : 'mach', ...keys].join(',');
      const rows = r.rows.map((x) => [x.x, ...keys.map((k) => (Number.isFinite(x[k]) ? +x[k].toFixed(5) : ''))].join(','));
      write(`su57_${o.data === 'polar' ? 'alpha' : 'mach'}_sweep_model_estimate.csv`, `# Model estimate (low-order methods), not validated CFD or flight data\n${head}\n${rows.join('\n')}\n`);
      return;
    }
    const d = e.dataExport({ kind: o.data, st });
    if (!d) throw new Error(`Unknown data kind ${o.data}`);
    write(d.name, d.data);
    return;
  }

  if (o.source !== 'components') e.setWasm({ binary: fs.readFileSync(require.resolve('manifold-3d/manifold.wasm')) });
  const t0 = Date.now();
  let files;
  let report;
  let note;
  if (['obj', 'vtk', 'ply'].includes(o.format)) {
    const em = await e.exportMesh({ source: o.source, res: o.res, closedInlets: o.closedInlets, defl: o.defl });
    const base = `su57_${em.source}${em.closedInlets ? '' : '_openinlets'}`;
    const fn = { obj: objText, vtk: vtkText, ply: plyText }[o.format];
    files = [{ name: `${base}.${o.format}`, data: fn(em.mesh, {}) }];
    report = em.report;
    note = em.note;
  } else {
    const r = await e.export({ format: o.format, source: o.source, res: o.res, closedInlets: o.closedInlets, defl: o.defl, st });
    files = r.files;
    report = r.report;
    note = r.note;
  }
  for (const f of files) write(f.name, f.data);
  console.log(note);
  console.log(
    `mesh: ${report.triangles} triangles, watertight ${report.watertight}, shells ${report.shells}, genus ${report.genus}, ` +
      `open edges ${report.boundaryEdges}, non-manifold ${report.nonManifoldEdges}, ${report.minAngle.under1} triangles under 1 deg, volume ${report.volume.toFixed(2)} m3, area ${report.area.toFixed(1)} m2 ` +
      `(${((Date.now() - t0) / 1000).toFixed(1)} s)`,
  );
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
