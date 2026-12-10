"""PMUY Intelligence API.

    uvicorn app.main:app --port 8000          (from backend/)

Serves the pipeline's validated outputs: from PostgreSQL/PostGIS when DATABASE_URL
is set, otherwise straight from the processed files. Read-only.
"""
from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from .config import Settings, load_settings
from .repository import NotFound, Unavailable, make_repository
from .routers import data, documents

DESCRIPTION = """
Public, read-only API over the PMUY (Pradhan Mantri Ujjwala Yojana) dataset built by
this project's pipeline from official releases (PPAC, PMUY portal, PIB, Union Budget,
Lok Sabha answers, IOCL price history).

**Historical data.** These are official publications ingested by the pipeline, not a
live feed. Every response carries `X-PMUY-Run-Id` (the build it comes from) and
`X-PMUY-Data-Mode` (`historical`). Every value keeps its source id; `/api/v1/sources`
gives each source's URL, dates, coverage, methodology and limitations.

A PMUY *connection* is not proof that LPG is used: connections, refills, subsidy
eligibility and subsidy payments are reported separately and kept separate here.
"""


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    app = FastAPI(title="PMUY Intelligence API", version="1.0.0", description=DESCRIPTION)
    app.state.settings = settings
    app.state.repo = make_repository(settings.data_dir, settings.database_url)

    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(CORSMiddleware, allow_origins=list(settings.cors_origins), allow_methods=["GET", "HEAD"],
                       allow_headers=["If-None-Match"], expose_headers=["X-PMUY-Run-Id", "X-PMUY-Data-Mode", "ETag"])

    @app.exception_handler(NotFound)
    def _not_found(request: Request, exc: NotFound):
        return JSONResponse({"detail": str(exc)}, status_code=404)

    @app.exception_handler(Unavailable)
    def _unavailable(request: Request, exc: Unavailable):
        return JSONResponse({"detail": str(exc)}, status_code=503, headers={"Retry-After": "60"})

    @app.get("/", include_in_schema=False)
    def root():
        return {"name": "PMUY Intelligence API", "docs": "/docs", "openapi": "/openapi.json", "health": "/health",
                "documents": [f"/api/v1/{n}" for n in ("meta", "national", "states", "districts", "prices", "timeline",
                                                       "budget", "refills", "indicators", "sources", "validation")],
                "data": ["/api/v1/observations", "/api/v1/geo/states", "/api/v1/geo/districts/{state}",
                         "/api/v1/geo/locate", "/api/v1/runs"]}

    @app.get("/health", tags=["service"], summary="Liveness and the build being served")
    def health():
        repo = app.state.repo
        try:
            meta = repo.document("meta")
        except Unavailable as exc:
            return JSONResponse({"status": "unavailable", "backend": repo.backend, "detail": str(exc)}, status_code=503)
        m = meta.data
        return {"status": "ok", "backend": repo.backend, "run_id": meta.run_id, "data_mode": meta.data_mode,
                "generated_at": m.get("generated_at"), "latest_as_on": m.get("latest_as_on"), "checks": m.get("checks")}

    app.include_router(documents.router)
    app.include_router(data.router)
    return app


app = create_app()
