"""Load one validated build of ``data/processed`` into PostgreSQL/PostGIS.

    python -m pmuy_pipeline load-db --dsn postgresql://pmuy:pmuy@localhost:5432/pmuy

Rules:
* a build with any failed validation check is refused (the database enforces the
  same rule with a CHECK constraint on ``pmuy.pipeline_run``);
* a load is one transaction: it completes, or the database is left unchanged;
* loading is idempotent: a run already in the database is not loaded twice, and a
  run id whose files have changed since it was loaded is refused;
* nothing is updated in place: every run stays queryable and the ``pmuy.current_*``
  views read the latest one;
* the audit logs (``data/audit/*.jsonl``) are copied into append-only tables.

The schema lives in ``backend/sql/schema.sql`` and is applied (idempotently) first.
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
from pathlib import Path

DOCS = ("meta", "national", "states", "districts", "prices", "timeline", "budget",
        "refills", "indicators", "sources", "validation")
SCHEMA = Path(__file__).resolve().parents[2] / "backend" / "sql" / "schema.sql"
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_FY = re.compile(r"^\d{4}-\d{2}$")
# Simplified boundaries can have rings that touch themselves; ST_MakeValid repairs them
# so that point-in-polygon and area queries are reliable.
_GEOM = "ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)), 3))"


class LoadRefused(RuntimeError):
    """The build cannot be loaded (failed validation, or a changed run)."""


def _date(v):
    return v if isinstance(v, str) and _DATE.match(v) else None


def _num(v):
    return None if v in (None, "") else float(v)


def _jsonl(path: Path) -> list[dict]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def read_build(data: Path) -> tuple[dict, dict]:
    """The eleven processed documents and the sha256 of each file."""
    docs, shas = {}, {}
    for name in DOCS:
        raw = (data / "processed" / f"{name}.json").read_bytes()
        docs[name] = json.loads(raw)
        shas[name] = hashlib.sha256(raw).hexdigest()
    return docs, shas


def _raw_text(data: Path, name: str) -> str:
    return (data / "processed" / f"{name}.json").read_text(encoding="utf-8")


def check_loadable(docs: dict) -> None:
    failed = [c["id"] for c in docs["validation"] if c["status"] == "fail"]
    n = max(len(failed), int(docs["meta"]["checks"]["fail"]))
    if n:
        raise LoadRefused(f"run {docs['meta']['run_id']} has {n} failed validation check(s)"
                          + (f": {', '.join(failed[:5])}" if failed else "") + "; fix the build before loading it")


def load(data: Path, dsn: str, schema: Path = SCHEMA) -> dict:
    import psycopg
    from psycopg.types.json import Jsonb

    docs, shas = read_build(data)
    check_loadable(docs)
    meta = docs["meta"]
    run_id = meta["run_id"]
    processed = data / "processed"

    with psycopg.connect(dsn) as conn, conn.cursor() as cur:
        cur.execute(schema.read_text(encoding="utf-8"))
        cur.execute("SELECT pg_advisory_xact_lock(hashtext('pmuy-load'))")

        # Audit logs first, so they are recorded even when the run itself is already loaded.
        builds = _jsonl(data / "audit" / "pipeline_runs.jsonl")
        cur.executemany(
            "INSERT INTO pmuy.build_event (run_id, started_at, finished_at, record) VALUES (%s, %s, %s, %s)"
            " ON CONFLICT (run_id) DO NOTHING",
            [(b["run_id"], b.get("started_at"), b.get("finished_at"), Jsonb(b)) for b in builds])
        fetches = _jsonl(data / "audit" / "fetch_log.jsonl")
        cur.executemany(
            "INSERT INTO pmuy.fetch_event (event_at, event, source_id, record) VALUES (%s, %s, %s, %s)"
            " ON CONFLICT DO NOTHING",
            [(f["at"], f["event"], f["source_id"], Jsonb(f)) for f in fetches])

        cur.execute("SELECT name, sha256 FROM pmuy.document WHERE run_id = %s", (run_id,))
        loaded = dict(cur.fetchall())
        if loaded:
            if loaded != shas:
                changed = sorted(k for k in shas if loaded.get(k) != shas[k])
                raise LoadRefused(f"run {run_id} is already loaded with different files ({', '.join(changed)});"
                                  " rebuild to get a new run id")
            summary = {"run_id": run_id, "status": "already-loaded", "audit_builds": len(builds),
                       "audit_fetches": len(fetches)}
            print(json.dumps(summary, indent=1))
            return summary

        counts: dict[str, int] = {}

        def put(table: str, cols: tuple[str, ...], rows: list[tuple], exprs: dict[str, str] | None = None) -> None:
            vals = ", ".join((exprs or {}).get(c, "%s") for c in cols)
            cur.executemany(f"INSERT INTO pmuy.{table} (run_id, {', '.join(cols)}) VALUES (%s, {vals})",
                            [(run_id, *r) for r in rows])
            counts[table] = len(rows)

        ck = meta["checks"]
        cur.execute(
            "INSERT INTO pmuy.pipeline_run (run_id, generated_at, pipeline_version, data_mode, latest_as_on,"
            " observations, checks_pass, checks_warn, checks_fail, meta) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (run_id, meta["generated_at"], meta["pipeline_version"], meta["data_mode"], _date(meta.get("latest_as_on")),
             meta["observations"], ck["pass"], ck["warn"], ck["fail"], Jsonb(meta)))
        # The exported text itself, so the API serves the files' exact bytes.
        put("document", ("name", "body", "sha256"), [(n, _raw_text(data, n), shas[n]) for n in DOCS],
            {"body": "%s::json"})

        put("source", ("source_id", "title", "publisher", "url", "landing_page", "local_path", "file_format",
                       "fetchable", "reporting_period", "as_on", "published_on", "retrieved_on",
                       "geographic_coverage", "granularity", "status", "methodology", "limitations",
                       "underlying_source", "sha256", "bytes"),
            [(s["id"], s["title"], s.get("publisher"), s.get("url"), s.get("landing_page"), s.get("local_path"),
              s.get("file_format"), s.get("fetchable", True), s.get("reporting_period"), _date(s.get("as_on")),
              _date(s.get("published_on")), _date(s.get("retrieved_on")), s.get("geographic_coverage"),
              s.get("granularity"), s.get("status"), s.get("methodology"), list(s.get("limitations") or []),
              s.get("underlying_source"), s.get("sha256"), s.get("bytes")) for s in docs["sources"]])
        put("validation_check", ("check_id", "dataset", "description", "status", "details"),
            [(c["id"], c.get("dataset"), c["description"], c["status"], c.get("details")) for c in docs["validation"]])

        # Geography. Boundaries are the files the map draws.
        states_fc = json.loads((processed / "geo" / "states.geojson").read_text(encoding="utf-8"))
        put("state", ("code", "name", "kind", "region", "geom"),
            [(f["properties"]["code"], f["properties"]["name"], f["properties"]["kind"], f["properties"].get("region"),
              json.dumps(f["geometry"])) for f in states_fc["features"]], {"geom": _GEOM})
        district_rows = []
        for path in sorted((processed / "geo" / "districts").glob("*.geojson")):
            for f in json.loads(path.read_text(encoding="utf-8"))["features"]:
                p = f["properties"]
                district_rows.append((p["id"], p["name"], p["state_code"], json.dumps(f["geometry"])))
        put("district", ("district_id", "name", "state_code", "geom"), district_rows, {"geom": _GEOM})

        dist = docs["districts"]
        put("district_crosswalk", ("state_code", "district_label", "district_id", "match_method", "match_score",
                                   "match_note"),
            [(c["state_code"], c["district_label"], c.get("district_id"), c["match_method"], c.get("match_score"),
              c.get("match_note")) for c in dist["crosswalk"]])
        put("district_activity", ("district_id", "district_name", "state_code", "period", "bsc_done",
                                  "hoses_replaced", "hose_replacement_rate_pct", "source_labels", "source_id"),
            [(d["district_id"], d["district_name"], d["state_code"], dist.get("period"), d.get("bsc_done"),
              d.get("hoses_replaced"), d.get("hose_replacement_rate_pct"), list(d.get("source_labels") or []),
              dist["source_id"]) for d in dist["districts"]])

        put("indicator", ("indicator_id", "label", "unit", "kind", "level", "direction", "description", "formula",
                          "source_ids", "caveats"),
            [(i["id"], i["label"], i.get("unit"), i["kind"], i["level"], i.get("direction"), i.get("description"),
              i.get("formula"), list(i.get("source_ids") or []), list(i.get("caveats") or []))
             for i in docs["indicators"]])

        with (processed / "observations.csv").open(newline="", encoding="utf-8") as fh:
            obs = [(n, r["source_id"], r["indicator"], r["geo_level"], r["geo_code"] or None, _date(r["as_on"]),
                    r["period"] or None, _num(r["value"]), r["unit"] or None, r["note"] or None)
                   for n, r in enumerate(csv.DictReader(fh), start=1)]
        put("observation", ("obs_no", "source_id", "indicator_id", "geo_level", "geo_code", "as_on", "period",
                            "value", "unit", "note"), obs)

        statements = []
        for r in docs["refills"]["national"]:
            statements.append(("national", None, None, r["metric"], r.get("fiscal_year"), r.get("period"),
                               r.get("as_on"), _date(r.get("as_on")), r.get("value"), r.get("unit"),
                               r.get("partial") in (True, "yes"), _date(r.get("published_on")), r["source_id"],
                               None, r.get("quote"), r.get("notes")))
        for r in docs["refills"]["state"]:
            fy = r.get("fiscal_year")
            # State tables give connections "as on" a date in the fiscal-year column.
            as_on = fy if _date(fy) else None
            statements.append(("state", r.get("state_code"), r.get("state_label"), r["metric"],
                               fy if fy and _FY.match(fy) else None, None, as_on, _date(as_on), r.get("value"),
                               r.get("unit"), False, None, r["source_id"], r.get("table_ref"), None, None))
        put("refill_statement", ("statement_no", "geo_level", "geo_code", "state_label", "metric", "fiscal_year",
                                 "period", "as_on", "as_on_date", "value", "unit", "partial", "published_on",
                                 "source_id", "table_ref", "quote", "notes"),
            [(n, *s) for n, s in enumerate(statements, start=1)])

        prices = docs["prices"]
        put("price_revision", ("city", "effective_date", "price_rs", "carried_forward", "source_id"),
            [(r["city"], r["effective_date"], r["price_rs"], bool(r.get("carried_forward")), r["source_id"])
             for r in prices["revisions"]])
        put("subsidy_regime", ("effective_from", "effective_to", "subsidy_rs_per_cylinder", "refill_cap_per_year",
                               "applies_to", "source_id", "quote", "notes"),
            [(r["effective_from"], r.get("effective_to"), r.get("subsidy_rs_per_cylinder"),
              r.get("refill_cap_per_year"), r.get("applies_to"), r["source_id"], r.get("quote"), r.get("notes"))
             for r in prices["subsidy_regimes"]])
        put("budget_line", ("series", "fiscal_year", "estimate_type", "line_item", "amount_rs_crore", "document",
                            "source_id", "page", "notes"),
            [(b["series"], b["fiscal_year"], b["estimate_type"], b["line_item"], b.get("amount_rs_crore"),
              b.get("document"), b["source_id"], b.get("page"), b.get("notes")) for b in docs["budget"]])
        put("timeline_event", ("event_no", "event_date", "event_type", "category", "title", "description", "value",
                               "unit", "source_id", "quote"),
            [(n, e["date"], e.get("event_type"), e["category"], e["title"], e.get("description"), e.get("value"),
              e.get("unit"), e["source_id"], e.get("quote")) for n, e in enumerate(docs["timeline"], start=1)])

    summary = {"run_id": run_id, "status": "loaded", "rows": counts, "audit_builds": len(builds),
               "audit_fetches": len(fetches)}
    print(json.dumps(summary, indent=1))
    return summary
