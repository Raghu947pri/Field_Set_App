"""The PostgreSQL loader: refusal rules, idempotency, run history and constraints.
Skipped unless PMUY_TEST_DATABASE_URL is set (the database must be disposable)."""
from __future__ import annotations

import json
import shutil
import uuid
from pathlib import Path

import pytest

from conftest import DATA, client_for, processed


def _copy_build(tmp_path: Path) -> Path:
    """A private copy of the processed build and audit log to alter."""
    dst = tmp_path / "data"
    shutil.copytree(DATA / "processed", dst / "processed")
    shutil.copytree(DATA / "audit", dst / "audit")
    return dst


def _rewrite(path: Path, fn) -> None:
    path.write_text(json.dumps(fn(json.loads(path.read_text(encoding="utf-8"))), ensure_ascii=False, indent=1),
                    encoding="utf-8")


def _count(url: str, sql: str):
    import psycopg

    with psycopg.connect(url) as conn:
        return conn.execute(sql).fetchone()[0]


def test_load_is_idempotent(pg_url, pg_loaded):
    from pmuy_pipeline.db import load

    assert pg_loaded["status"] == "loaded"
    assert pg_loaded["rows"]["observation"] == processed("meta")["observations"]
    runs = _count(pg_url, "SELECT count(*) FROM pmuy.pipeline_run")
    assert load(DATA, pg_url)["status"] == "already-loaded"
    assert _count(pg_url, "SELECT count(*) FROM pmuy.pipeline_run") == runs


def test_failed_validation_is_refused(pg_url, pg_loaded, tmp_path):
    from pmuy_pipeline.db import LoadRefused, load

    data = _copy_build(tmp_path)
    _rewrite(data / "processed" / "meta.json",
             lambda m: {**m, "run_id": str(uuid.uuid4()), "checks": {**m["checks"], "fail": 1}})
    _rewrite(data / "processed" / "validation.json",
             lambda v: v + [{"id": "test.fail", "dataset": "test", "description": "deliberately failing",
                             "status": "fail", "details": "test"}])
    before = _count(pg_url, "SELECT count(*) FROM pmuy.pipeline_run")
    with pytest.raises(LoadRefused, match="failed validation"):
        load(data, pg_url)
    assert _count(pg_url, "SELECT count(*) FROM pmuy.pipeline_run") == before


def test_database_rejects_a_failed_run_even_without_the_loader(pg_url, pg_loaded):
    import psycopg

    with pytest.raises(psycopg.errors.CheckViolation), psycopg.connect(pg_url) as conn:
        conn.execute("INSERT INTO pmuy.pipeline_run (run_id, generated_at, pipeline_version, data_mode, observations,"
                     " checks_pass, checks_warn, checks_fail, meta) VALUES (%s, now(), 'x', 'historical', 0, 0, 0, 1, '{}')",
                     (str(uuid.uuid4()),))


def test_overlapping_subsidy_regimes_are_rejected(pg_url, pg_loaded):
    import psycopg

    run_id = processed("meta")["run_id"]
    with pytest.raises(psycopg.errors.ExclusionViolation), psycopg.connect(pg_url) as conn:
        conn.execute("INSERT INTO pmuy.subsidy_regime (run_id, effective_from, effective_to, source_id)"
                     " VALUES (%s, '2022-06-01', '2022-06-30', 'test')", (run_id,))


def test_changed_files_under_the_same_run_id_are_refused(pg_url, pg_loaded, tmp_path):
    from pmuy_pipeline.db import LoadRefused, load

    data = _copy_build(tmp_path)
    _rewrite(data / "processed" / "national.json", lambda n: {**n, "headlines": {}})
    with pytest.raises(LoadRefused, match="national"):
        load(data, pg_url)


def test_earlier_runs_stay_queryable(pg_url, pg_loaded, tmp_path):
    from pmuy_pipeline.db import load

    old = processed("meta")
    data = _copy_build(tmp_path)
    new_id = str(uuid.uuid4())
    _rewrite(data / "processed" / "meta.json",
             lambda m: {**m, "run_id": new_id, "generated_at": "2099-01-01T00:00:00+00:00"})
    with (data / "audit" / "pipeline_runs.jsonl").open("a", encoding="utf-8") as fh:
        fh.write(json.dumps({"run_id": new_id, "pipeline_version": old["pipeline_version"],
                             "started_at": "2099-01-01T00:00:00+00:00", "finished_at": "2099-01-01T00:00:01+00:00",
                             "sources": {}, "observations": old["observations"], "checks": old["checks"]}) + "\n")
    try:
        assert load(data, pg_url)["status"] == "loaded"
        with client_for(data, pg_url) as c:
            assert c.get("/api/v1/meta").json()["run_id"] == new_id
            assert c.get("/api/v1/meta", params={"run_id": old["run_id"]}).json() == old
            runs = {r["run_id"]: r for r in c.get("/api/v1/runs").json()}
            assert runs[new_id]["current"] and runs[new_id]["loaded_at"]
            assert runs[old["run_id"]]["loaded_at"] and not runs[old["run_id"]]["current"]
    finally:  # leave the real build as the latest for the other tests
        import psycopg

        with psycopg.connect(pg_url) as conn:
            conn.execute("DELETE FROM pmuy.pipeline_run WHERE run_id = %s", (new_id,))
            conn.execute("DELETE FROM pmuy.build_event WHERE run_id = %s", (new_id,))


def test_geometries_are_valid_and_indexed(pg_url, pg_loaded):
    assert _count(pg_url, "SELECT count(*) FROM pmuy.district WHERE NOT ST_IsValid(geom)") == 0
    assert _count(pg_url, "SELECT count(*) FROM pmuy.state") == 36
    plan = _count(pg_url, "EXPLAIN SELECT code FROM pmuy.state WHERE ST_Intersects(geom, ST_MakePoint(80, 26)::geometry(Point, 4326))")
    assert "state_geom_gix" in plan


def test_state_map_view_matches_the_dashboard(pg_url, pg_loaded):
    import psycopg

    states = {s["code"]: s["metrics"] for s in processed("states")["states"]}
    with psycopg.connect(pg_url) as conn:
        rows = conn.execute("SELECT code, pmuy_connections, active_domestic_customers FROM pmuy.current_state_map").fetchall()
    assert len(rows) == 36
    for code, conn_, active in rows:
        assert conn_ == states[code]["pmuy_connections"] and active == states[code]["active_domestic_customers"], code
