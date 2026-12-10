"""Long-format observations, boundaries, point lookup and the build audit trail."""
from __future__ import annotations

import csv
import io
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse, Response

from ..repository import OBS_FIELDS
from .common import Repo

router = APIRouter(prefix="/api/v1")


def _run_headers(repo) -> dict[str, str]:
    meta = repo.document("meta")
    return {"X-PMUY-Run-Id": meta.run_id, "X-PMUY-Data-Mode": meta.data_mode}


@router.get("/observations", tags=["observations"],
            summary="Every published or calculated value, one row per indicator, place and date")
def observations(repo: Repo,
                 indicator: str | None = Query(None, description="indicator id, e.g. pmuy_connections"),
                 geo_level: Literal["national", "state", "district", "city"] | None = None,
                 geo_code: str | None = Query(None, description="State code (UP), district id (UP-lucknow) or city"),
                 source_id: str | None = None,
                 format: Literal["json", "csv"] = Query("json", description="csv returns every matching row"),
                 limit: int = Query(1000, ge=1, le=10000),
                 offset: int = Query(0, ge=0)):
    filters = {"indicator": indicator, "geo_level": geo_level, "geo_code": geo_code, "source_id": source_id}
    headers = _run_headers(repo)
    if format == "csv":
        rows, _ = repo.observations(filters)
        buf = io.StringIO()
        w = csv.writer(buf, lineterminator="\n")
        w.writerow(OBS_FIELDS)
        w.writerows([["" if r[k] is None else r[k] for k in OBS_FIELDS] for r in rows])
        return Response(buf.getvalue(), media_type="text/csv; charset=utf-8",
                        headers={**headers, "Content-Disposition": 'attachment; filename="pmuy_observations.csv"'})
    rows, total = repo.observations(filters, limit, offset)
    return JSONResponse({"total": total, "limit": limit, "offset": offset, "rows": rows}, headers=headers)


@router.get("/geo/states", tags=["geography"],
            summary="State/UT boundaries as GeoJSON, optionally with one indicator's latest value")
def geo_states(repo: Repo, metric: str | None = Query(None, description="State-level indicator id, e.g. pmuy_connections")):
    fc = repo.states_geojson()
    headers = _run_headers(repo)
    if not metric:
        return JSONResponse(fc, headers=headers)
    rows, _ = repo.observations({"indicator": metric, "geo_level": "state"})
    if not rows:
        raise HTTPException(404, f"no State-level observations for indicator {metric!r}")
    latest: dict[str, dict] = {}
    for r in rows:  # latest date per State; among equal dates the first published row
        cur = latest.get(r["geo_code"])
        if cur is None or (r["as_on"] or "") > (cur["as_on"] or ""):
            latest[r["geo_code"]] = r
    feats = []
    for f in fc["features"]:
        r = latest.get(f["properties"]["code"])
        extra = {"metric": metric, "value": r["value"] if r else None, "unit": r["unit"] if r else None,
                 "as_on": r["as_on"] if r else None, "period": r["period"] if r else None,
                 "source_id": r["source_id"] if r else None}
        feats.append({**f, "properties": {**f["properties"], **extra}})
    return JSONResponse({**fc, "features": feats}, headers=headers)


@router.get("/geo/districts/{state}", tags=["geography"], summary="District boundaries of one State/UT as GeoJSON")
def geo_districts(state: str, repo: Repo):
    return JSONResponse(repo.districts_geojson(state.upper()), headers=_run_headers(repo))


@router.get("/geo/locate", tags=["geography"], summary="The State/UT and district containing a point (WGS 84)")
def locate(repo: Repo, lon: float = Query(..., ge=-180, le=180), lat: float = Query(..., ge=-90, le=90)):
    return JSONResponse(repo.locate(lon, lat), headers=_run_headers(repo))


@router.get("/runs", tags=["audit"], summary="Every pipeline build, newest first, and which one is served")
def runs(repo: Repo):
    return JSONResponse(repo.runs(), headers=_run_headers(repo))


@router.get("/runs/{run_id}", tags=["audit"], summary="One build: its record, including the checksum of every input file")
def run(run_id: str, repo: Repo):
    return JSONResponse(repo.run(run_id), headers=_run_headers(repo))
