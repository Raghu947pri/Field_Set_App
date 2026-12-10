# Data schema

## Conventions

- **Dates** are ISO 8601 (`2026-10-01`). Fiscal years are written `2025-26` (1 April 2025 to 31 March 2026).
- **Codes.** States/UTs use two-letter codes (`UP`, `DH` for Dadra and Nagar Haveli and Daman and Diu, `LA` for
  Ladakh, …). Districts use `<STATE>-<slug>` (`UP-lucknow`).
- **Missing values** are `null` (JSON) or empty (CSV). They are never 0 and never estimated.
- **Units are explicit.** Counts are in their natural unit. Lakh is 10⁵ and crore is 10⁷; a field holding lakh or
  crore says so in its name or `unit`.
- **Provenance.** Every value carries a `source_id` that resolves to an entry of `sources.json`.
- **Run id.** `meta.run_id` identifies the build. The same id appears in `data/audit/pipeline_runs.jsonl`, in the
  database and in the API's `X-PMUY-Run-Id` header.

## Processed files (`data/processed`)

| File | Shape | Contents |
|---|---|---|
| `meta.json` | object | `run_id`, `generated_at`, `pipeline_version`, `data_mode` (`historical`) and its label, `latest_as_on`, `vintage` (as-on date of each main source), `observations`, `checks` (`pass`/`warn`/`fail` counts) |
| `sources.json` | array | The source registry: `id`, `title`, `publisher`, `url`, `landing_page`, `local_path`, `file_format`, `fetchable`, `reporting_period`, `as_on`, `published_on`, `retrieved_on`, `geographic_coverage`, `granularity`, `methodology`, `limitations[]`, `underlying_source`, `status`, `sha256`, `bytes` |
| `indicators.json` | array | The catalogue: `id`, `label`, `unit`, `kind` (`observed`, `official-estimate`, `calculated`, `composite`), `level`, `direction` (`up`, `down`, `neutral`), `description`, `formula`, `source_ids[]`, `caveats[]` |
| `validation.json` | array | `id`, `dataset`, `description`, `status` (`pass`/`warn`/`fail`), `details` |
| `national.json` | object | `kpis[]` (`id`, `label`, `value`, `unit`, `kind`, `as_on`, `source_id`, `note`); `series` (PPAC national series, each `unit`, `source_id`, `points[]`); `headlines` (statements in the latest PPAC reports); `portal_counters[]`; `regions[]` (OMC regional totals) |
| `states.json` | object | `as_on` (dates of the three PPAC releases); `states[]`, each with `code`, `name`, `kind` (`State`/`UT`), `region`, `metrics` (published values), `calculated` (indicators computed by the pipeline) and `refills` (metric → fiscal year or date → value, from Lok Sabha annexures); `regions[]` |
| `districts.json` | object | `source_id`, `period`, `boundary_vintage`; `crosswalk[]` (how each district label was matched: `exact`, `alias`, `fuzzy` with `match_score`, or `blocked`); `match_summary`; `districts[]` (safety-check campaign values by district) |
| `prices.json` | object | `unit`; `cities[]`; `revisions[]` (`effective_date`, `city`, `price_rs`, `carried_forward`, `source_id`); `subsidy_regimes[]` (`effective_from`, `effective_to` (null while in force), `subsidy_rs_per_cylinder`, `refill_cap_per_year`, `applies_to`, `source_id`, `quote`, `notes`); `pmuy_effective_delhi[]` (market price, subsidy and net price at each change) |
| `refills.json` | object | `national[]` (every national statement with `metric`, `period`, `fiscal_year`, `as_on`, `value`, `unit`, `partial`, `published_on`, `source_id`, `quote`, `notes`); `series` (one canonical value per fiscal year for `pmuy_pcc`, `pmuy_refills_total_crore`, `pmuy_beneficiaries_refilling_crore`); `state[]` (Lok Sabha State values); `metrics` (label, unit and direction of each State metric) |
| `timeline.json` | array | `date`, `event_type`, `category`, `title`, `description`, `value`, `unit`, `source_id`, `quote` |
| `budget.json` | array | `fiscal_year`, `estimate_type` (`BE`/`RE`/`Actual`), `series`, `line_item`, `amount_rs_crore` (null = printed as nil), `document`, `source_id`, `page`, `notes` |
| `observations.csv` | long table | `source_id, indicator, geo_level, geo_code, as_on, period, value, unit, note`: one row per value, at the levels `national`, `state`, `district` and `city` |
| `csv/*.csv` | tables | Download versions: `states_latest`, `state_refills`, `national_series`, `national_stats`, `budget_lines`, `subsidy_regimes`, `lpg_prices_14kg_metros`, `districts_bsc_campaign`, `district_crosswalk`, `timeline` |
| `geo/states.geojson` | FeatureCollection | 36 States/UTs: `code`, `name`, `region`, `kind` |
| `geo/districts/<CODE>.geojson` | FeatureCollection | Districts of one State/UT: `id`, `name`, `state_code` |

### Fields that are easy to misread

- **`pmuy_connections`** counts connections issued since 1 May 2016 (cumulative). It is not a count of households
  using LPG. **`active_domestic_customers`** covers every scheme, not only PMUY.
- **Refills per connection (`pmuy_pcc`)** are 14.2-kg cylinder equivalents per PMUY connection per year, so smaller
  cylinders count proportionally. The canonical series holds the latest full-year figure for each year. Part-year
  statements have `partial: "yes"` and stay in `national[]`.
- **The no-refill share** for a fiscal year is the number of PMUY consumers with no refill in that year divided by
  connections on 1 April after it (`zero_refill_share_fy25_pct`).
- **Budget amounts** come in three series that are never merged: `BE`, `RE` and `Actual`. A `null` amount means the
  Budget printed "..." (nil).

## Audit logs (`data/audit`)

| File | One line per | Fields |
|---|---|---|
| `pipeline_runs.jsonl` | build | `run_id`, `pipeline_version`, `started_at`, `finished_at`, `sources` (source id → SHA-256 of the input file), `observations`, `checks` |
| `fetch_log.jsonl` | download attempt | `at`, `event` (`updated`, `unchanged`, `fetch_failed`), `source_id`, `url`, `sha256`, `old_sha256`, `bytes`, `last_modified` or `error` |

## PostgreSQL/PostGIS (`backend/sql/schema.sql`, schema `pmuy`)

Every data table has `run_id` as the first part of its primary key and a foreign key to `pipeline_run` with
`ON DELETE CASCADE`. Geometries are `geometry(MultiPolygon, 4326)` and are repaired with `ST_MakeValid` on load,
guarded by `CHECK (ST_IsValid(geom))`, with GiST indexes.

| Table | Key | Notes |
|---|---|---|
| `pipeline_run` | `run_id` | One row per loaded build; `CHECK (checks_fail = 0)` |
| `document` | `run_id, name` | The eleven JSON documents as `json`, which keeps the exported text byte for byte, with the SHA-256 of each file |
| `source` | `run_id, source_id` | The registry, with dates as `date` |
| `validation_check` | `run_id, check_id` | `status IN ('pass','warn','fail')` |
| `build_event` | `run_id` | Every build in the audit log, including builds never loaded (append-only) |
| `fetch_event` | `event_at, source_id, event` | Every download attempt (append-only) |
| `state` | `run_id, code` | Boundaries |
| `district` | `run_id, district_id` | Boundaries; foreign key to `state` |
| `district_crosswalk` | `run_id, state_code, district_label` | `blocked` matches have no district (checked by a constraint) |
| `district_activity` | `run_id, district_id` | Safety-check campaign values; foreign key to `district` |
| `indicator` | `run_id, indicator_id` | A `calculated` indicator must have a formula (constraint) |
| `observation` | `run_id, obs_no` | `observations.csv`, row order kept; index on indicator, level and code |
| `refill_statement` | `run_id, statement_no` | National and State refill statements with quotes; `as_on` as printed, plus `as_on_date` when it is a date |
| `price_revision` | `run_id, city, effective_date` | |
| `subsidy_regime` | `run_id, effective_from` | An exclusion constraint forbids two regimes on the same day |
| `budget_line` | `run_id, series, fiscal_year, estimate_type` | `amount_rs_crore` null = nil |
| `timeline_event` | `run_id, event_no` | |

| View | Contents |
|---|---|
| `latest_run` | The most recently generated run |
| `current_observation`, `current_source` | The tables restricted to the latest run |
| `current_state_map` | One row per State/UT with its geometry and the latest-dated PMUY connections and active customers, with dates and sources. GIS tools such as QGIS can open it directly |
| `current_pcc_statements` | Every published national figure for refills per connection, oldest first: the revision history |

Example: which district contains a point, in the latest run.

```sql
SELECT d.district_id, d.name
FROM pmuy.district d JOIN pmuy.latest_run r USING (run_id)
WHERE ST_Intersects(d.geom, ST_SetSRID(ST_MakePoint(80.9462, 26.8467), 4326));
```
