"""API behaviour, run against both back-ends (files; PostgreSQL when configured)."""
from __future__ import annotations

import csv
import io

import pytest

from conftest import DATA, DOCS, processed

LUCKNOW = {"lon": 80.9462, "lat": 26.8467}


@pytest.mark.parametrize("name", DOCS)
def test_documents_are_served_unchanged(client, name):
    r = client.get(f"/api/v1/{name}")
    assert r.status_code == 200
    assert r.content == (DATA / "processed" / f"{name}.json").read_bytes()  # byte for byte, from files or database
    assert r.json() == processed(name)


def test_provenance_headers_and_conditional_get(client):
    meta = processed("meta")
    r = client.get("/api/v1/states")
    assert r.headers["x-pmuy-run-id"] == meta["run_id"]
    assert r.headers["x-pmuy-data-mode"] == "historical"
    etag = r.headers["etag"]
    assert etag.startswith('W/"')
    again = client.get("/api/v1/states", headers={"If-None-Match": etag})
    assert again.status_code == 304 and again.content == b""


def test_same_etag_on_both_backends_for_the_same_build(files_client, client):
    assert client.get("/api/v1/budget").headers["etag"] == files_client.get("/api/v1/budget").headers["etag"]


def test_health(client):
    h = client.get("/health").json()
    assert h["status"] == "ok" and h["run_id"] == processed("meta")["run_id"] and h["data_mode"] == "historical"
    assert h["checks"]["fail"] == 0


@pytest.mark.parametrize("path", [
    "/api/v1/states/ZZ", "/api/v1/indicators/no_such_indicator", "/api/v1/sources/no_such_source",
    "/api/v1/geo/districts/ZZ", "/api/v1/runs/not-a-run", "/api/v1/runs/00000000-0000-0000-0000-000000000000",
    "/api/v1/nothing", "/api/v1/meta?run_id=00000000-0000-0000-0000-000000000000",
])
def test_not_found(client, path):
    assert client.get(path).status_code == 404


@pytest.mark.parametrize("path", ["/api/v1/geo/districts/..%2F..%2Fmeta", "/api/v1/geo/districts/U.P"])
def test_no_path_traversal(client, path):
    assert client.get(path).status_code == 404


@pytest.mark.parametrize("path", ["/api/v1/geo/locate?lon=200&lat=10", "/api/v1/geo/locate?lon=80",
                                  "/api/v1/budget?estimate_type=Guess", "/api/v1/observations?limit=0",
                                  "/api/v1/observations?format=xml"])
def test_invalid_parameters(client, path):
    assert client.get(path).status_code == 422


def test_items(client):
    up = client.get("/api/v1/states/up").json()
    assert up["code"] == "UP" and up["name"] == "Uttar Pradesh" and "as_on" in up
    ind = processed("indicators")[0]
    assert client.get(f"/api/v1/indicators/{ind['id']}").json() == ind
    src = processed("sources")[0]
    assert client.get(f"/api/v1/sources/{src['id']}").json() == src


def test_state_filters(client):
    east = client.get("/api/v1/states", params={"region": "East"}).json()
    assert east["states"] and {s["region"] for s in east["states"]} == {"East"}
    assert [r["region"] for r in east["regions"]] == ["East"]
    uts = client.get("/api/v1/states", params={"kind": "UT"}).json()
    assert uts["states"] and {s["kind"] for s in uts["states"]} == {"UT"} and uts["regions"] == []


def test_district_filter_keeps_summary_consistent(client):
    d = client.get("/api/v1/districts", params={"state": "up"}).json()
    assert d["districts"] and {x["state_code"] for x in d["districts"]} == {"UP"}
    assert sum(d["match_summary"].values()) == len(d["crosswalk"])


def test_timeline_and_budget_filters(client):
    launch = client.get("/api/v1/timeline", params={"year": 2016}).json()
    assert launch and all(e["date"].startswith("2016") for e in launch)
    be = client.get("/api/v1/budget", params={"series": "PMUY", "estimate_type": "BE"}).json()
    assert be and {(b["series"], b["estimate_type"]) for b in be} == {("PMUY", "BE")}
    nil = [b for b in be if b["fiscal_year"] == "2021-22"]
    assert nil and nil[0]["amount_rs_crore"] is None  # printed as "..." in the Budget: kept as nil, not zero


def test_validation_filter(client):
    warns = client.get("/api/v1/validation", params={"status": "warn"}).json()
    assert warns == [c for c in processed("validation") if c["status"] == "warn"]


def _csv_rows():
    with (DATA / "processed" / "observations.csv").open(newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def test_observations_paging_and_filters(client):
    rows = _csv_rows()
    first = client.get("/api/v1/observations", params={"limit": 5}).json()
    assert first["total"] == len(rows) and len(first["rows"]) == 5
    assert [r["indicator"] for r in first["rows"]] == [r["indicator"] for r in rows[:5]]
    nxt = client.get("/api/v1/observations", params={"limit": 5, "offset": 5}).json()
    assert [r["geo_code"] for r in nxt["rows"]] == [r["geo_code"] for r in rows[5:10]]
    f = client.get("/api/v1/observations", params={"indicator": "pmuy_connections", "geo_level": "state",
                                                   "geo_code": "UP"}).json()
    want = [r for r in rows if r["indicator"] == "pmuy_connections" and r["geo_level"] == "state"
            and r["geo_code"] == "UP"]
    assert f["total"] == len(want) > 0
    assert [x["value"] for x in f["rows"]] == [float(r["value"]) for r in want]


def test_observations_csv(client):
    r = client.get("/api/v1/observations", params={"format": "csv", "geo_level": "national"})
    assert r.headers["content-type"].startswith("text/csv")
    assert "attachment" in r.headers["content-disposition"]
    got = list(csv.DictReader(io.StringIO(r.text)))
    want = [x for x in _csv_rows() if x["geo_level"] == "national"]
    assert len(got) == len(want) and got[0].keys() == want[0].keys()
    assert [g["value"] for g in got] == [w["value"] for w in want]


def test_geo_states_with_metric(client):
    fc = client.get("/api/v1/geo/states", params={"metric": "pmuy_connections"}).json()
    assert fc["type"] == "FeatureCollection" and len(fc["features"]) == 36
    by_code = {f["properties"]["code"]: f["properties"] for f in fc["features"]}
    states = {s["code"]: s for s in processed("states")["states"]}
    for code, p in by_code.items():  # the latest published value, as the dashboard shows it
        assert p["value"] == states[code]["metrics"]["pmuy_connections"], code
        assert p["as_on"] and p["source_id"]
    assert client.get("/api/v1/geo/states", params={"metric": "no_such_metric"}).status_code == 404


def test_geo_districts(client):
    fc = client.get("/api/v1/geo/districts/UP").json()
    assert fc["features"] and all(f["properties"]["state_code"] == "UP" for f in fc["features"])
    assert any(f["properties"]["id"] == "UP-lucknow" for f in fc["features"])


def test_locate(client):
    hit = client.get("/api/v1/geo/locate", params=LUCKNOW).json()
    assert hit["state"]["code"] == "UP" and hit["district"] == {"id": "UP-lucknow", "name": "Lucknow"}
    sea = client.get("/api/v1/geo/locate", params={"lon": 65.0, "lat": 15.0}).json()
    assert sea["state"] is None and sea["district"] is None


def test_runs(client):
    meta = processed("meta")
    runs = client.get("/api/v1/runs").json()
    current = [r for r in runs if r["current"]]
    assert len(current) == 1 and current[0]["run_id"] == meta["run_id"]
    one = client.get(f"/api/v1/runs/{meta['run_id']}").json()
    assert one["record"]["sources"] and all(len(v) == 64 for v in one["record"]["sources"].values())


def test_cors_is_read_only(client):
    r = client.options("/api/v1/meta", headers={"Origin": "https://example.org", "Access-Control-Request-Method": "POST"})
    assert r.status_code == 400
    r = client.get("/api/v1/meta", headers={"Origin": "https://example.org"})
    assert r.headers["access-control-allow-origin"] == "*"
    assert "x-pmuy-run-id" in r.headers["access-control-expose-headers"].lower()


def test_backends_agree(files_client, pg_client):
    """Rows, lookups and GeoJSON properties are the same from files and from PostGIS."""
    for params in ({"limit": 10000}, {"indicator": "pcc", "limit": 50}, {"geo_level": "city", "limit": 3, "offset": 7}):
        assert files_client.get("/api/v1/observations", params=params).json() == \
            pg_client.get("/api/v1/observations", params=params).json()
    for lonlat in (LUCKNOW, {"lon": 88.3639, "lat": 22.5726}, {"lon": 77.209, "lat": 28.6139}, {"lon": 65, "lat": 15}):
        assert files_client.get("/api/v1/geo/locate", params=lonlat).json() == \
            pg_client.get("/api/v1/geo/locate", params=lonlat).json()
    a = files_client.get("/api/v1/geo/states", params={"metric": "active_domestic_customers"}).json()
    b = pg_client.get("/api/v1/geo/states", params={"metric": "active_domestic_customers"}).json()
    assert [f["properties"] for f in a["features"]] == [f["properties"] for f in b["features"]]
