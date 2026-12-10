# Architecture

```mermaid
flowchart LR
  subgraph Official sources
    PPAC[PPAC reports and workbook]
    PORTAL[PMUY portal]
    PIB[PIB releases]
    BUDGET[Union Budget SBE and Statement 7]
    LS[Lok Sabha answers]
    IOCL[IOCL price tables]
    MOPNG[MoPNG annual reports]
  end
  subgraph Pipeline [pipeline/ · python -m pmuy_pipeline]
    FETCH[fetch: download, checksum, keep old copy]
    PARSE[parsers: PDF, XLSX, HTML]
    MANUAL[data/manual: transcriptions with quotes]
    VERIFY[verify transcriptions against archived files]
    BUILD[compute indicators, validate]
    EXPORT[data/processed: JSON, CSV, GeoJSON]
    LOAD[load-db: one transaction per run]
  end
  Official sources --> FETCH --> RAW[(data/raw + audit log)]
  RAW --> PARSE --> BUILD
  RAW --> VERIFY
  MANUAL --> VERIFY --> BUILD --> EXPORT
  EXPORT --> WEB[Next.js dashboard, prerendered]
  EXPORT --> LOAD --> PG[(PostgreSQL + PostGIS, run-versioned)]
  PG --> API[FastAPI, read-only]
  EXPORT -. files back-end .-> API
  API -. PMUY_API_URL .-> WEB
```

## Pipeline (`pipeline/pmuy_pipeline`)

| Module | Role |
|---|---|
| `registry.py` | The sources parsed automatically: URL, landing page, archived path, reporting period, as-on, published and retrieved dates, coverage, granularity, methodology, limitations |
| `parsers/lpg_profile.py` | PPAC *LPG Profile* reports (PDF): the State tables (PMUY connections, active customers, distributors, sales, scheme connections, waiting list) and the national "at a glance" series, read with `pdftotext -layout` |
| `parsers/simple.py` | PPAC State-wise PMUY workbook (openpyxl), PMUY portal counters (patterns on the page text), IOCL price tables, current and history (`pandas.read_html` with lxml), safety-check campaign workbooks for States and districts (openpyxl) |
| `manual.py` | Loads `data/manual/*.csv` (press releases, Parliament answers, Budget lines, subsidy regimes, timeline) and checks them against the archived files |
| `states.py` | The 36 States/UTs, regions and every published spelling of their names |
| `geo.py` | Prepares State and district boundaries; matches district names (exact, then alias, then a close match with a cut-off, never a guess across States) |
| `indicators.py` | The indicator catalogue: kind, unit, level, direction, formula, sources, caveats |
| `validate.py` | Coverage, totals, regional subtotals, non-negativity and cross-source agreement checks |
| `build.py` | Runs everything and writes `data/processed`; appends the run, with the checksum of every input, to `data/audit/pipeline_runs.jsonl` |
| `db.py` | Loads one validated build into PostgreSQL/PostGIS |
| `cli.py` | `fetch`, `build`, `load-db`, `all` |

### Gates

- **Fetch** never overwrites silently: a changed file is kept beside the new one as `<name>.<old-sha8>.bak` and both
  checksums go to `data/audit/fetch_log.jsonl`. A failed download keeps the archived copy and is logged.
- **Build** re-verifies every transcription on every run:
  - each quote is found verbatim in the archived file;
  - each value is written in its own quote;
  - each Budget amount is printed on the cited page;
  - each PMUY Budget amount sits in its own column (year and estimate) on the printed line.

  A failed check makes the build exit non-zero.
- **Load** refuses a build with a failed check. The database enforces the same rule
  (`CHECK (checks_fail = 0)` on `pmuy.pipeline_run`).
- **Reproducibility**: CI rebuilds from the archived files and fails if any committed output except `meta.json`
  (run id and timestamp) differs.

## Database (`backend/sql/schema.sql`)

Every table is keyed by `run_id`. A load inserts a complete new run and never updates in place, so every earlier
build stays queryable, and the `pmuy.current_*` views read the latest. The loader:

- applies the schema;
- copies the audit logs into append-only tables;
- inserts the run, documents, sources, validation checks, boundaries, district crosswalk, indicators, observations,
  refill statements, prices, subsidy regimes, Budget lines and timeline events, all in one transaction.

Loading the same run twice is a no-op. A run id whose files have changed is refused. Details are in
[DATA_SCHEMA.md](DATA_SCHEMA.md).

## API (`backend/app`)

FastAPI, read-only. One repository interface has two implementations:

- `FileRepository` reads `data/processed` and needs no database. Files are re-read when they change.
- `PostgresRepository` reads the latest loaded run, or any earlier run with `?run_id=`.

The test-suite runs every API test against both and checks that they return the same documents, rows, lookups and
GeoJSON properties.

| Endpoint | Returns |
|---|---|
| `GET /health` | Back-end, run id, data mode, validation counts |
| `GET /api/v1/{meta,national,states,districts,prices,timeline,budget,refills,indicators,sources,validation}` | The eleven documents exactly as exported. Optional filters: `states?region=&kind=`, `districts?state=`, `timeline?category=&year=`, `budget?series=&estimate_type=&fiscal_year=`, `indicators?kind=&level=`, `validation?status=` |
| `GET /api/v1/states/{code}`, `/indicators/{id}`, `/sources/{id}` | One record (404 if unknown) |
| `GET /api/v1/observations` | Long-format values: filters `indicator`, `geo_level`, `geo_code`, `source_id`; paging `limit` (≤ 10,000), `offset`; `format=csv` for a download of every matching row |
| `GET /api/v1/geo/states?metric=` | State/UT boundaries; with `metric`, each State's latest published value, its date and source |
| `GET /api/v1/geo/districts/{state}` | District boundaries of one State/UT |
| `GET /api/v1/geo/locate?lon=&lat=` | The State/UT and district containing a point: PostGIS `ST_Intersects` on a GiST index, or an even-odd ray test on the files |
| `GET /api/v1/runs`, `/runs/{run_id}` | Every build with its checks and input checksums, which one is served and when each was loaded |

Every response carries `X-PMUY-Run-Id` and `X-PMUY-Data-Mode: historical`. Documents carry a weak `ETag` (the
SHA-256 of the exported file, identical on both back-ends) and answer `If-None-Match` with 304. CORS allows `GET`
and `HEAD` only. OpenAPI documentation is at `/docs`.

## Dashboard (`frontend`)

- **Stack:** Next.js App Router, TypeScript, Tailwind CSS, ECharts and MapLibre GL.
- **Rendering:**
  - Every page is prerendered at build time from the eleven documents (`lib/data.ts`).
  - The site is static, fast and cacheable, and needs no server-side database.
  - With `PMUY_API_URL` set, the same documents are fetched from the API instead.
- **Static files:** `scripts/sync-data.mjs` copies the boundaries and the downloadable CSV/JSON into `public/`.
- **Maps:**
  - No third-party tiles, fonts or scripts: boundaries and the MapLibre worker are served from the site itself.
  - Choropleth classes are quantiles computed over all States or all districts, so colours compare across views.
- **Charts:**
  - One y-axis per chart.
  - Each entity keeps a fixed colour; All-India is a dashed neutral reference.
  - Every chart has a table view and a CSV export.
  - Light and dark themes are each tuned separately, not a colour inversion.
- **Logic and tests:** ranking, the composite index and formatting live in `lib/` and have unit tests (`npm test`).

## Deployment

`docker-compose.yml` runs four services:

- **db:** PostGIS 16-3.4.
- **pipeline:** a one-off `load-db`.
- **api:** uvicorn on port 8000.
- **web:** Next.js standalone on port 3000.

The web image is built from `data/processed`, so it carries the data it was built from. Rebuild it after a data
refresh.

Two GitHub Actions workflows support this:

- `pmuy-ci.yml` runs the tests and the reproducibility check.
- `pmuy-data-refresh.yml` runs a weekly fetch, build and test, and proposes changed releases as a draft pull request.
