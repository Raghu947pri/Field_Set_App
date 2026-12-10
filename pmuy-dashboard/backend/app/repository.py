"""Data access behind one interface, with two implementations:

* ``FileRepository`` reads the pipeline's processed files; no database needed;
* ``PostgresRepository`` reads the runs loaded into PostgreSQL/PostGIS by
  ``python -m pmuy_pipeline load-db`` (latest by default, any earlier run on request).

Both return the same documents, observation rows and GeoJSON properties, and the
test-suite checks that they agree.
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
import threading
import uuid
from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path
from typing import Any, Callable, Protocol

from .geo import FeatureIndex

DOCS = ("meta", "national", "states", "districts", "prices", "timeline", "budget",
        "refills", "indicators", "sources", "validation")
OBS_FIELDS = ("source_id", "indicator", "geo_level", "geo_code", "as_on", "period", "value", "unit", "note")
OBS_FILTERS = ("indicator", "geo_level", "geo_code", "source_id")
STATE_CODE = re.compile(r"^[A-Z]{2}$")


class NotFound(LookupError):
    """The requested document, run, place or record does not exist."""


class Unavailable(RuntimeError):
    """The data store cannot answer (database down, or nothing loaded yet)."""


@dataclass
class Document:
    name: str
    body: bytes           # JSON text
    sha256: str           # of the file the pipeline exported (same in both back-ends)
    run_id: str
    data_mode: str        # "historical": official releases, not a live feed
    _parsed: Any = field(default=None, repr=False)

    @property
    def etag(self) -> str:
        return f'W/"{self.sha256[:32]}"'

    @cached_property
    def data(self) -> Any:
        """Parsed body. Shared between requests: never modify it in place."""
        return self._parsed if self._parsed is not None else json.loads(self.body)


class Repository(Protocol):
    backend: str

    def document(self, name: str, run_id: str | None = None) -> Document: ...
    def observations(self, filters: dict[str, str], limit: int | None = None,
                     offset: int = 0) -> tuple[list[dict], int]: ...
    def states_geojson(self) -> dict: ...
    def districts_geojson(self, state: str) -> dict: ...
    def locate(self, lon: float, lat: float) -> dict: ...
    def runs(self) -> list[dict]: ...
    def run(self, run_id: str) -> dict: ...


def _uuid(run_id: str) -> str:
    try:
        return str(uuid.UUID(run_id))
    except (ValueError, AttributeError, TypeError):
        raise NotFound(f"no run {run_id!r}") from None


def _run_summary(record: dict, current: str | None, loaded_at: str | None) -> dict:
    return {"run_id": record["run_id"], "pipeline_version": record.get("pipeline_version"),
            "started_at": record.get("started_at"), "finished_at": record.get("finished_at"),
            "observations": record.get("observations"), "checks": record.get("checks"),
            "inputs": len(record.get("sources") or {}), "current": record["run_id"] == current,
            "loaded_at": loaded_at}


# ------------------------------------------------------------------ files
class FileRepository:
    backend = "files"

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir
        self.processed = data_dir / "processed"
        self._lock = threading.Lock()
        self._cache: dict[Path, tuple[tuple[int, int], Any]] = {}

    def _cached(self, path: Path, loader: Callable[[Path], Any]) -> Any:
        """Load once per file version: a rebuild while the API runs is picked up."""
        try:
            st = path.stat()
        except FileNotFoundError:
            raise NotFound(f"{path.name} is not in the processed data") from None
        key = (st.st_mtime_ns, st.st_size)
        with self._lock:
            hit = self._cache.get(path)
        if hit and hit[0] == key:
            return hit[1]
        value = loader(path)
        with self._lock:
            self._cache[path] = (key, value)
        return value

    def _raw(self, name: str) -> tuple[bytes, str, Any]:
        def load(p: Path):
            raw = p.read_bytes()
            return raw, hashlib.sha256(raw).hexdigest(), json.loads(raw)
        return self._cached(self.processed / f"{name}.json", load)

    def document(self, name: str, run_id: str | None = None) -> Document:
        if name not in DOCS:
            raise NotFound(f"no document {name!r}")
        meta = self._raw("meta")[2]
        if run_id is not None and _uuid(run_id) != meta["run_id"]:
            raise NotFound(f"run {run_id} is not available: the file back-end serves only the current build"
                           f" ({meta['run_id']}); load runs into PostgreSQL to query earlier ones")
        raw, sha, parsed = self._raw(name)
        return Document(name, raw, sha, meta["run_id"], meta.get("data_mode", "historical"), parsed)

    def _observation_rows(self) -> list[dict]:
        def load(p: Path):
            with p.open(newline="", encoding="utf-8") as fh:
                return [{k: (None if r[k] == "" else float(r[k]) if k == "value" else r[k]) for k in OBS_FIELDS}
                        for r in csv.DictReader(fh)]
        return self._cached(self.processed / "observations.csv", load)

    def observations(self, filters, limit=None, offset=0):
        rows = [r for r in self._observation_rows()
                if all(r[k] == v for k, v in filters.items() if v is not None)]
        end = None if limit is None else offset + limit
        return [dict(r) for r in rows[offset:end]], len(rows)

    def _fc(self, path: Path) -> tuple[dict, FeatureIndex]:
        def load(p: Path):
            fc = json.loads(p.read_text(encoding="utf-8"))
            return fc, FeatureIndex.of(fc, "code" if p.name == "states.geojson" else "id")
        return self._cached(path, load)

    def states_geojson(self) -> dict:
        return self._fc(self.processed / "geo" / "states.geojson")[0]

    def districts_geojson(self, state: str) -> dict:
        if not STATE_CODE.match(state):
            raise NotFound(f"no State/UT {state!r}")
        return self._fc(self.processed / "geo" / "districts" / f"{state}.geojson")[0]

    def locate(self, lon: float, lat: float) -> dict:
        st = self._fc(self.processed / "geo" / "states.geojson")[1].find(lon, lat)
        out = {"lon": lon, "lat": lat, "state": None, "district": None}
        if st is None:
            return out
        p = st["properties"]
        out["state"] = {"code": p["code"], "name": p["name"], "kind": p["kind"], "region": p.get("region")}
        try:
            idx = self._fc(self.processed / "geo" / "districts" / f"{p['code']}.geojson")[1]
        except NotFound:
            return out
        d = idx.find(lon, lat)
        if d is not None:
            out["district"] = {"id": d["properties"]["id"], "name": d["properties"]["name"]}
        return out

    def _audit(self) -> list[dict]:
        def load(p: Path):
            return [json.loads(x) for x in p.read_text(encoding="utf-8").splitlines() if x.strip()]
        try:
            return self._cached(self.data_dir / "audit" / "pipeline_runs.jsonl", load)
        except NotFound:
            return []

    def runs(self) -> list[dict]:
        current = self._raw("meta")[2]["run_id"]
        recs = sorted(self._audit(), key=lambda r: r.get("started_at") or "", reverse=True)
        return [_run_summary(r, current, None) for r in recs]

    def run(self, run_id: str) -> dict:
        rid = _uuid(run_id)
        for r in self._audit():
            if r["run_id"] == rid:
                return {**_run_summary(r, self._raw("meta")[2]["run_id"], None), "record": r}
        raise NotFound(f"no run {run_id!r} in the audit log")


# ------------------------------------------------------------------ PostgreSQL
_LATEST = "(SELECT run_id FROM pmuy.latest_run)"


class PostgresRepository:
    backend = "postgres"

    def __init__(self, dsn: str) -> None:
        self.dsn = dsn

    def _rows(self, sql: str, params: tuple = ()) -> list[tuple]:
        import psycopg

        try:
            with psycopg.connect(self.dsn, connect_timeout=5) as conn, conn.cursor() as cur:
                cur.execute(sql, params)
                return cur.fetchall()
        except psycopg.errors.UndefinedTable:
            raise Unavailable("the database has no PMUY schema yet: run `python -m pmuy_pipeline load-db`") from None
        except psycopg.OperationalError as exc:
            raise Unavailable(f"database unavailable: {str(exc).strip().splitlines()[0]}") from None

    def _run(self, run_id: str | None) -> str:
        if run_id is not None:
            rid = _uuid(run_id)
            if not self._rows("SELECT 1 FROM pmuy.pipeline_run WHERE run_id = %s", (rid,)):
                raise NotFound(f"run {run_id} is not loaded in the database")
            return rid
        rows = self._rows("SELECT run_id::text FROM pmuy.latest_run")
        if not rows:
            raise Unavailable("no run is loaded yet: run `python -m pmuy_pipeline load-db`")
        return rows[0][0]

    def document(self, name: str, run_id: str | None = None) -> Document:
        if name not in DOCS:
            raise NotFound(f"no document {name!r}")
        rid = self._run(run_id)
        rows = self._rows(
            "SELECT d.body::text, d.sha256, r.data_mode FROM pmuy.document d JOIN pmuy.pipeline_run r USING (run_id)"
            " WHERE d.run_id = %s AND d.name = %s", (rid, name))
        if not rows:
            raise NotFound(f"no document {name!r} in run {rid}")
        body, sha, mode = rows[0]
        return Document(name, body.encode("utf-8"), sha, rid, mode)

    def observations(self, filters, limit=None, offset=0):
        rid = self._run(None)
        where = ["run_id = %s"]
        params: list[Any] = [rid]
        for k in OBS_FILTERS:
            if filters.get(k) is not None:
                where.append(f"{'indicator_id' if k == 'indicator' else k} = %s")
                params.append(filters[k])
        cond = " AND ".join(where)
        total = self._rows(f"SELECT count(*) FROM pmuy.observation WHERE {cond}", tuple(params))[0][0]
        page = " LIMIT %s OFFSET %s" if limit is not None else " OFFSET %s"
        rows = self._rows(
            "SELECT source_id, indicator_id, geo_level, geo_code, to_char(as_on, 'YYYY-MM-DD'), period, value, unit, note"
            f" FROM pmuy.observation WHERE {cond} ORDER BY obs_no{page}",
            tuple(params) + ((limit, offset) if limit is not None else (offset,)))
        return [dict(zip(OBS_FIELDS, r)) for r in rows], total

    def states_geojson(self) -> dict:
        rid = self._run(None)
        rows = self._rows(
            "SELECT json_build_object('type', 'FeatureCollection', 'features', coalesce(json_agg(json_build_object("
            " 'type', 'Feature', 'properties', json_build_object('code', code, 'name', name, 'region', region, 'kind', kind),"
            " 'geometry', ST_AsGeoJSON(geom, 5)::json) ORDER BY code), '[]'::json))::text"
            " FROM pmuy.state WHERE run_id = %s", (rid,))
        return json.loads(rows[0][0])

    def districts_geojson(self, state: str) -> dict:
        if not STATE_CODE.match(state):
            raise NotFound(f"no State/UT {state!r}")
        rid = self._run(None)
        rows = self._rows(
            "SELECT (SELECT count(*) FROM pmuy.state WHERE run_id = %s AND code = %s),"
            " json_build_object('type', 'FeatureCollection', 'features', coalesce(json_agg(json_build_object("
            " 'type', 'Feature', 'properties', json_build_object('id', district_id, 'name', name, 'state_code', state_code),"
            " 'geometry', ST_AsGeoJSON(geom, 5)::json) ORDER BY district_id), '[]'::json))::text"
            " FROM pmuy.district WHERE run_id = %s AND state_code = %s", (rid, state, rid, state))
        if not rows[0][0]:
            raise NotFound(f"no State/UT {state!r}")
        return json.loads(rows[0][1])

    def locate(self, lon: float, lat: float) -> dict:
        rid = self._run(None)
        rows = self._rows(
            "WITH pt AS (SELECT ST_SetSRID(ST_MakePoint(%s, %s), 4326) AS g),"
            " s AS (SELECT code, name, kind, region FROM pmuy.state, pt WHERE run_id = %s AND ST_Intersects(geom, pt.g)"
            "       ORDER BY code LIMIT 1)"
            " SELECT s.code, s.name, s.kind, s.region,"
            "  (SELECT json_build_object('id', d.district_id, 'name', d.name) FROM pmuy.district d, pt"
            "   WHERE d.run_id = %s AND d.state_code = s.code AND ST_Intersects(d.geom, pt.g)"
            "   ORDER BY d.district_id LIMIT 1)::text"
            " FROM s", (lon, lat, rid, rid))
        out = {"lon": lon, "lat": lat, "state": None, "district": None}
        if rows:
            code, name, kind, region, district = rows[0]
            out["state"] = {"code": code, "name": name, "kind": kind, "region": region}
            out["district"] = json.loads(district) if district else None
        return out

    def runs(self) -> list[dict]:
        rows = self._rows(
            "SELECT b.record::text, to_char(p.loaded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),"
            " (SELECT run_id::text FROM pmuy.latest_run)"
            " FROM pmuy.build_event b LEFT JOIN pmuy.pipeline_run p USING (run_id)"
            " ORDER BY b.started_at DESC NULLS LAST")
        return [_run_summary(json.loads(rec), current, loaded) for rec, loaded, current in rows]

    def run(self, run_id: str) -> dict:
        rid = _uuid(run_id)
        rows = self._rows(
            "SELECT b.record::text, to_char(p.loaded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),"
            " (SELECT run_id::text FROM pmuy.latest_run)"
            " FROM pmuy.build_event b LEFT JOIN pmuy.pipeline_run p USING (run_id) WHERE b.run_id = %s", (rid,))
        if not rows:
            raise NotFound(f"no run {run_id!r} in the audit log")
        rec, loaded, current = rows[0]
        record = json.loads(rec)
        return {**_run_summary(record, current, loaded), "record": record}


def make_repository(data_dir: Path, database_url: str | None) -> Repository:
    return PostgresRepository(database_url) if database_url else FileRepository(data_dir)
