// Copies the pipeline's processed outputs that the browser fetches directly
// (boundaries, downloadable CSV/JSON) into public/, plus the MapLibre worker.
// Runs before `next dev` and `next build`. The JSON read by Server Components
// is NOT copied: lib/data.ts reads it from PMUY_PROCESSED_DIR at build time.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, copyFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const dataDir = path.resolve(process.env.PMUY_PROCESSED_DIR ?? path.join(root, "..", "data", "processed"));
const pub = path.join(root, "public");

if (!existsSync(path.join(dataDir, "meta.json"))) {
  console.error(`[sync-data] No processed data at ${dataDir}. Run the pipeline first:\n  cd ../pipeline && python -m pmuy_pipeline build`);
  process.exit(1);
}

function fresh(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

// 1. Boundaries
fresh(path.join(pub, "geo"));
cpSync(path.join(dataDir, "geo"), path.join(pub, "geo"), { recursive: true });

// 2. Downloads: every CSV and JSON the pipeline publishes
const dl = path.join(pub, "downloads");
fresh(dl);
let files = 0;
for (const name of readdirSync(dataDir)) {
  const src = path.join(dataDir, name);
  if (statSync(src).isFile() && /\.(json|csv)$/.test(name)) {
    copyFileSync(src, path.join(dl, name));
    files++;
  }
}
if (existsSync(path.join(dataDir, "csv"))) {
  cpSync(path.join(dataDir, "csv"), path.join(dl, "csv"), { recursive: true });
  files += readdirSync(path.join(dataDir, "csv")).length;
}

// 3. MapLibre worker (served same-origin; see components/map/IndiaMap.tsx)
const vendor = path.join(pub, "vendor");
fresh(vendor);
copyFileSync(
  path.join(root, "node_modules", "maplibre-gl", "dist", "maplibre-gl-worker.mjs"),
  path.join(vendor, "maplibre-gl-worker.mjs"),
);

console.log(`[sync-data] ${dataDir} -> public/ (geo, ${files} downloads, maplibre worker)`);
