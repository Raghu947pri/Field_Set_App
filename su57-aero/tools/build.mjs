#!/usr/bin/env node
// Build one self-contained page: out/index.html
//  1. bundle the analysis worker (geometry, aero, data tables, exporters, Manifold glue)
//  2. bundle the app, with the worker source and the Manifold WebAssembly binary inlined
//  3. inline the app script into the HTML template
// Usage: node tools/build.mjs [--dev]   (--dev: no minification)
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'out');
fs.mkdirSync(outDir, { recursive: true });
const minify = !process.argv.includes('--dev');
const t0 = Date.now();

const common = {
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  minify,
  legalComments: 'none',
  logLevel: 'warning',
  write: false,
  // Node-only branches of the Emscripten glue are never taken in the browser
  external: ['node:*'],
  // the glue locates its .wasm next to import.meta.url; the binary is passed in directly instead
  define: { 'import.meta.url': '"https://local/manifold.js"' },
};

const worker = await esbuild.build({ ...common, entryPoints: [path.join(root, 'src/worker/aero.worker.js')] });
const workerCode = worker.outputFiles[0].text;
const wasm = fs.readFileSync(path.join(root, 'node_modules/manifold-3d/manifold.wasm')).toString('base64');

const virtual = {
  name: 'virtual',
  setup(b) {
    b.onResolve({ filter: /^virtual:/ }, (a) => ({ path: a.path, namespace: 'virtual' }));
    b.onLoad({ filter: /.*/, namespace: 'virtual' }, (a) => {
      if (a.path === 'virtual:worker') return { contents: `export default ${JSON.stringify(workerCode)};`, loader: 'js' };
      if (a.path === 'virtual:wasm') return { contents: `export default ${JSON.stringify(wasm)};`, loader: 'js' };
      return null;
    });
  },
};
const app = await esbuild.build({ ...common, entryPoints: [path.join(root, 'src/app/main.js')], plugins: [virtual] });
const code = app.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const template = fs.readFileSync(path.join(root, 'src/app/index.html'), 'utf8');
if (!template.includes('<!--APP-->')) throw new Error('template has no <!--APP--> marker');
const html = template.replace('<!--APP-->', () => `<script>\n${code}\n</script>`);
const file = path.join(outDir, 'index.html');
fs.writeFileSync(file, html);

const kb = (n) => `${(n / 1024).toFixed(0)} KiB`;
console.log(`worker ${kb(workerCode.length)}, wasm (base64) ${kb(wasm.length)}, app total ${kb(code.length)}`);
console.log(`wrote ${path.relative(root, file)} (${(html.length / 1048576).toFixed(2)} MiB) in ${Date.now() - t0} ms`);
