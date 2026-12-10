"""The eleven processed documents the dashboard is built from.

Without query parameters each endpoint returns the document exactly as the pipeline
exported it (the frontend can be built from the API or from the files, identically).
Optional filters return a subset with the same shape."""
from __future__ import annotations

from collections import Counter
from typing import Literal

from fastapi import APIRouter, HTTPException, Request

from .common import Repo, RunId, derived_response, document_response

router = APIRouter(prefix="/api/v1", tags=["documents"])


@router.get("/meta", summary="Run metadata: run id, data mode, data vintages, validation counts")
def meta(request: Request, repo: Repo, run_id: RunId = None):
    return document_response(request, repo.document("meta", run_id))


@router.get("/national", summary="All-India KPIs, series, regional totals and PMUY portal counters")
def national(request: Request, repo: Repo, run_id: RunId = None):
    return document_response(request, repo.document("national", run_id))


@router.get("/states", summary="Every State/UT: published metrics, calculated indicators, refill statistics")
def states(request: Request, repo: Repo, run_id: RunId = None,
           region: str | None = None, kind: Literal["State", "UT"] | None = None):
    doc = repo.document("states", run_id)
    if region is None and kind is None:
        return document_response(request, doc)
    d = doc.data
    keep = [s for s in d["states"]
            if (region is None or s["region"].lower() == region.lower()) and (kind is None or s["kind"] == kind)]
    codes = {s["code"] for s in keep}
    regions = [r for r in d["regions"] if region is None or r["region"].lower() == region.lower()]
    if kind is not None:  # regional totals cover every State/UT in the region, so drop them when filtering by kind
        regions = []
    return derived_response(doc, {**d, "states": keep, "regions": [r for r in regions if codes & set(r["states"])]})


@router.get("/states/{code}", summary="One State/UT")
def state(code: str, repo: Repo, run_id: RunId = None):
    doc = repo.document("states", run_id)
    for s in doc.data["states"]:
        if s["code"] == code.upper():
            return derived_response(doc, {"as_on": doc.data["as_on"], **s})
    raise HTTPException(404, f"no State/UT with code {code!r}")


@router.get("/districts", summary="District LPG safety-check data and the district name crosswalk")
def districts(request: Request, repo: Repo, run_id: RunId = None,
              state: str | None = None):
    doc = repo.document("districts", run_id)
    if state is None:
        return document_response(request, doc)
    code = state.upper()
    d = doc.data
    crosswalk = [c for c in d["crosswalk"] if c["state_code"] == code]
    return derived_response(doc, {**d, "crosswalk": crosswalk,
                                  "match_summary": dict(Counter(c["match_method"] for c in crosswalk)),
                                  "districts": [x for x in d["districts"] if x["state_code"] == code]})


@router.get("/prices", summary="14.2-kg cylinder prices in four metros, subsidy regimes, PMUY effective price")
def prices(request: Request, repo: Repo, run_id: RunId = None):
    return document_response(request, repo.document("prices", run_id))


@router.get("/timeline", summary="Dated scheme events, each with its source and quote")
def timeline(request: Request, repo: Repo, run_id: RunId = None,
             category: str | None = None, year: int | None = None):
    doc = repo.document("timeline", run_id)
    if category is None and year is None:
        return document_response(request, doc)
    return derived_response(doc, [e for e in doc.data
                                  if (category is None or e["category"] == category)
                                  and (year is None or e["date"][:4] == str(year))])


@router.get("/budget", summary="Union Budget lines: BE, RE and Actuals as separate series (Rs crore)")
def budget(request: Request, repo: Repo, run_id: RunId = None, series: str | None = None,
           estimate_type: Literal["BE", "RE", "Actual"] | None = None, fiscal_year: str | None = None):
    doc = repo.document("budget", run_id)
    if series is None and estimate_type is None and fiscal_year is None:
        return document_response(request, doc)
    return derived_response(doc, [b for b in doc.data
                                  if (series is None or b["series"] == series)
                                  and (estimate_type is None or b["estimate_type"] == estimate_type)
                                  and (fiscal_year is None or b["fiscal_year"] == fiscal_year)])


@router.get("/refills", summary="Refill statements (national and State), canonical series and revisions")
def refills(request: Request, repo: Repo, run_id: RunId = None):
    return document_response(request, repo.document("refills", run_id))


@router.get("/indicators", summary="Indicator catalogue: kind (observed/calculated), formula, sources, caveats")
def indicators(request: Request, repo: Repo, run_id: RunId = None,
               kind: str | None = None, level: str | None = None):
    doc = repo.document("indicators", run_id)
    if kind is None and level is None:
        return document_response(request, doc)
    return derived_response(doc, [i for i in doc.data
                                  if (kind is None or i["kind"] == kind) and (level is None or i["level"] == level)])


@router.get("/indicators/{indicator_id}", summary="One indicator")
def indicator(indicator_id: str, repo: Repo, run_id: RunId = None):
    doc = repo.document("indicators", run_id)
    for i in doc.data:
        if i["id"] == indicator_id:
            return derived_response(doc, i)
    raise HTTPException(404, f"no indicator {indicator_id!r}")


@router.get("/sources", summary="Source registry: URL, dates, coverage, methodology, limitations, checksum")
def sources(request: Request, repo: Repo, run_id: RunId = None):
    return document_response(request, repo.document("sources", run_id))


@router.get("/sources/{source_id}", summary="One source")
def source(source_id: str, repo: Repo, run_id: RunId = None):
    doc = repo.document("sources", run_id)
    for s in doc.data:
        if s["id"] == source_id:
            return derived_response(doc, s)
    raise HTTPException(404, f"no source {source_id!r}")


@router.get("/validation", summary="Validation checks run on this build (pass / warn / fail)")
def validation(request: Request, repo: Repo, run_id: RunId = None,
               status: Literal["pass", "warn", "fail"] | None = None):
    doc = repo.document("validation", run_id)
    if status is None:
        return document_response(request, doc)
    return derived_response(doc, [c for c in doc.data if c["status"] == status])
