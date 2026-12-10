// Server-side data access. Two interchangeable back-ends:
//  * files (default): the pipeline's processed JSON in PMUY_PROCESSED_DIR
//    (../data/processed), read at build time so every page is static;
//  * API: when PMUY_API_URL is set, the same documents are fetched from the
//    FastAPI service (backend/app), revalidated hourly.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cache } from "react";
import type {
  Bundle, DistrictsDoc, Indicator, Meta, National, PricesDoc, RefillsDoc, Source, StatesDoc,
  TimelineEvent, BudgetLine, ValidationCheck,
} from "./types";

const API = process.env.PMUY_API_URL?.replace(/\/+$/, "");
// Read at build time only (every page is prerendered), so keep the file tracer out of it.
const DATA_DIR = path.resolve(
  /*turbopackIgnore: true*/ process.env.PMUY_PROCESSED_DIR ?? path.join(/*turbopackIgnore: true*/ process.cwd(), "..", "data", "processed"),
);

const DOCS = {
  meta: ["meta.json", "/api/v1/meta"],
  national: ["national.json", "/api/v1/national"],
  states: ["states.json", "/api/v1/states"],
  districts: ["districts.json", "/api/v1/districts"],
  prices: ["prices.json", "/api/v1/prices"],
  timeline: ["timeline.json", "/api/v1/timeline"],
  budget: ["budget.json", "/api/v1/budget"],
  refills: ["refills.json", "/api/v1/refills"],
  indicators: ["indicators.json", "/api/v1/indicators"],
  sources: ["sources.json", "/api/v1/sources"],
  validation: ["validation.json", "/api/v1/validation"],
} as const;

type DocName = keyof typeof DOCS;

async function load<T>(name: DocName): Promise<T> {
  const [file, apiPath] = DOCS[name];
  if (API) {
    const res = await fetch(`${API}${apiPath}`, { next: { revalidate: 3600 } });
    if (!res.ok) throw new Error(`PMUY API ${apiPath} returned HTTP ${res.status}`);
    return (await res.json()) as T;
  }
  const text = await readFile(path.join(/*turbopackIgnore: true*/ DATA_DIR, file), "utf8");
  return JSON.parse(text) as T;
}

export const getBundle = cache(async (): Promise<Bundle> => {
  const [meta, national, states, districts, prices, timeline, budget, refills, indicators, sources, validation] =
    await Promise.all([
      load<Meta>("meta"),
      load<National>("national"),
      load<StatesDoc>("states"),
      load<DistrictsDoc>("districts"),
      load<PricesDoc>("prices"),
      load<TimelineEvent[]>("timeline"),
      load<BudgetLine[]>("budget"),
      load<RefillsDoc>("refills"),
      load<Indicator[]>("indicators"),
      load<Source[]>("sources"),
      load<ValidationCheck[]>("validation"),
    ]);
  return { meta, national, states, districts, prices, timeline, budget, refills, indicators, sources, validation };
});

// Named, not linked: the API address may be internal to the deployment.
export const dataBackend = API ? "the PMUY API" : "processed files";
