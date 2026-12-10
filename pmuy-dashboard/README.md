# PMUY Intelligence

A public intelligence and tracking dashboard for the **Pradhan Mantri Ujjwala Yojana (PMUY)**, India's scheme of LPG
connections for poor households. It is built only from official releases (PPAC, the PMUY portal, PIB, the Union
Budget, Lok Sabha answers, MoPNG annual reports and Indian Oil price tables). Every figure carries its source, its
reporting date and its kind: observed, official estimate, calculated, composite or interpretation.

> **Historical data.** No official source offers a live API for these series. The dashboard shows the latest
> releases ingested by the pipeline, each labelled with its date. It is **not an official Government of India
> website**.

| Page | What it answers |
|---|---|
| `/` Overview | Headline KPIs with their dates and sources, connection and refill trends, what each official measure can and cannot show |
| `/map` | Choropleth of States/UTs and districts: coverage, refills, distributor network, safety checks; compare mode |
| `/states`, `/states/[code]` | Rankings with their formulas, a composite index with weights you set, and a profile for each of the 36 States/UTs |
| `/compare` | Up to five States/UTs side by side on one scale per indicator, with All-India as a reference |
| `/timeline` | 2016 launch, Ujjwala 2.0, target revisions, connections and refills by year, Budget lines, subsidy changes |
| `/affordability` | Prices in four metros, subsidy regimes, effective PMUY price, refills per connection and their revisions |
| `/insights` | Observed facts, calculated indicators and interpretations, kept apart |
| `/sources` | Source registry, validation report, downloads (CSV/JSON), known data gaps |
| `/methodology` | Definitions, formulas, ranking, revisions policy, where official figures disagree |

## Quick start

The repository includes the processed data, so the dashboard runs without the pipeline or a database.

```bash
cd frontend
npm ci
npm run dev                      # http://localhost:3000  (Node 20.9 or later)
```

Rebuild the data from the archived official files. Tested with Python 3.13; needs poppler-utils for `pdftotext`.
With poppler 24.02 and 26.01 (the version CI pins), a rebuild reproduces the committed outputs byte-for-byte,
apart from `meta.json`, which records the run:

```bash
pip install -r pipeline/requirements.txt
cd pipeline
python -m pmuy_pipeline build    # parse, verify, compute, validate → data/processed
python -m pmuy_pipeline all      # re-download every source first, then build and load the database
```

Run the API (FastAPI). Without a database it serves the processed files:

```bash
pip install -r backend/requirements.txt
cd backend
uvicorn app.main:app --port 8000          # http://localhost:8000/docs
```

With PostgreSQL 16 and PostGIS 3:

```bash
cd pipeline && python -m pmuy_pipeline load-db --dsn postgresql://pmuy:…@localhost:5432/pmuy
cd ../backend && DATABASE_URL=postgresql://pmuy:…@localhost:5432/pmuy uvicorn app.main:app --port 8000
```

Or start everything in containers (PostGIS, a one-off load, the API on port 8000 and the dashboard on port 3000):

```bash
docker compose up --build
```

## Keeping the data current

`python -m pmuy_pipeline fetch` re-downloads every registered file. A changed file never silently replaces the
archived one: the previous copy is kept as `<name>.<old-sha8>.bak` and both checksums go to `data/audit/fetch_log.jsonl`.
The build then re-verifies every transcription against the archived documents and refuses to load a run with a
failed check.

- **Scheduled.** `.github/workflows/pmuy-data-refresh.yml` runs every Monday at 03:17 UTC (and on demand). It
  fetches, builds, validates and tests, and opens a draft pull request when an official file has changed, so a
  person reviews every new release before it is published. GitHub runs scheduled workflows only from the default
  branch. To let the job open pull requests, enable *Allow GitHub Actions to create and approve pull requests*
  in the repository settings.
- **Without GitHub.** Use a cron entry on any host:
  `17 3 * * 1  cd /srv/pmuy-dashboard/pipeline && python -m pmuy_pipeline all >> /var/log/pmuy.log 2>&1`
  then rebuild the dashboard (`npm run build`) after reviewing the diff.

Parsers are written for the layout of each publication. When a publisher changes a layout, validation fails and
nothing is loaded until the parser is updated.

## Tests

```bash
pip install -r requirements-dev.txt
(cd pipeline && python -m pytest)          # transcription checks, canonical series, output integrity
(cd backend && python -m pytest)           # API on the files back-end
PMUY_TEST_DATABASE_URL=postgresql://…/pmuy_test \
  python -m pytest backend                 # also the PostGIS back-end (a disposable database: its pmuy schema is dropped)
(cd frontend && npm test && npm run typecheck)
```

CI (`.github/workflows/pmuy-ci.yml`) runs all of these against a PostGIS service and also checks that the committed
outputs are reproduced exactly by a fresh build.

## Configuration

| Variable | Used by | Meaning |
|---|---|---|
| `PMUY_DATA_DIR` | pipeline, API | The data directory holding `raw/`, `manual/`, `processed/` and `audit/` (default `./data`) |
| `DATABASE_URL` | pipeline `load-db`, API | PostgreSQL/PostGIS DSN. When it is set, the API serves the database; otherwise it serves the files |
| `PMUY_CORS_ORIGINS` | API | Comma-separated browser origins (default `*`; the API is public and read-only) |
| `PMUY_PROCESSED_DIR` | frontend | The processed data read at build time (default `../data/processed`) |
| `PMUY_API_URL` | frontend | Build the pages from the API instead of the files (the documents are the same) |
| `NEXT_OUTPUT=standalone` | frontend | Standalone server output, as used by the container image |
| `PMUY_TEST_DATABASE_URL` | tests | A disposable PostGIS database for the PostgreSQL tests |

## Layout

```
pipeline/            Python package pmuy_pipeline: registry, parsers, transcription checks, indicators,
                     validation, build, PostgreSQL loader (python -m pmuy_pipeline …)
backend/app/         FastAPI service: file and PostgreSQL repositories, documents, observations, geo, runs
backend/sql/         schema.sql: run-versioned tables, constraints, current_* views (PostGIS)
frontend/            Next.js (App Router), TypeScript, Tailwind CSS, ECharts, MapLibre GL
data/raw/            Archived official files, exactly as downloaded
data/manual/         Transcriptions from press releases, Parliament answers and Budget documents, with quotes
data/processed/      Build outputs: JSON documents, observations.csv, csv/, geo/
data/audit/          pipeline_runs.jsonl (every build, with input checksums), fetch_log.jsonl (every download)
docs/                Architecture, data sources, data schema, methodology
```

## Rules the data follows

1. **Nothing is fabricated or imputed.** A missing input gives a missing output, and the gaps are listed on `/sources`.
2. **Every value is traceable**: source id → registry entry (URL, dates, coverage, methodology, limitations) →
   archived file with its SHA-256. Transcribed values must be found verbatim in the archived document on every build.
3. **Cumulative connections are not active users.** Connections issued, active LPG customers, refills, subsidy
   eligibility and subsidy payments are separate indicators, never substituted for one another.
4. **Revisions are kept.** The plotted value for a year is the latest full-year figure; earlier and part-year
   statements stay visible.
5. **Kinds are labelled.** Observed figures, official estimates, calculations (with formula), composites (with
   weights) and interpretations are marked as such everywhere.

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md),
[docs/DATA_SCHEMA.md](docs/DATA_SCHEMA.md) and [docs/METHODOLOGY.md](docs/METHODOLOGY.md).

## Attribution

Figures are reproduced from the cited official publications with attribution; check each publisher's terms before
reuse. State and district boundaries are derived from OpenStreetMap, © OpenStreetMap contributors, available
under the Open Database License (ODbL), through the `vardhan-maps` package. They are simplified for display and are
not an official or survey-grade map of India. The boundaries shown do not imply any position on disputed
boundaries.
