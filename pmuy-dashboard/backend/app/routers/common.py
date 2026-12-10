"""Helpers shared by the routers: the repository dependency, provenance headers and
conditional responses."""
from __future__ import annotations

from typing import Annotated, Any

from fastapi import Depends, Query, Request
from fastapi.responses import JSONResponse, Response

from ..repository import Document, Repository


def get_repo(request: Request) -> Repository:
    return request.app.state.repo


Repo = Annotated[Repository, Depends(get_repo)]
RunId = Annotated[str | None, Query(
    description="Serve this earlier run instead of the latest (PostgreSQL back-end; see /api/v1/runs)",
    examples=["9758fb0f-b09c-4935-9e48-239e43aaefd9"])]


def provenance(doc: Document) -> dict[str, str]:
    return {"X-PMUY-Run-Id": doc.run_id, "X-PMUY-Data-Mode": doc.data_mode}


def _matches(header: str | None, etag: str) -> bool:
    if not header:
        return False
    tags = {t.strip().removeprefix("W/") for t in header.split(",")}
    return "*" in tags or etag.removeprefix("W/") in tags


def document_response(request: Request, doc: Document) -> Response:
    """The document exactly as the pipeline exported it, with a validator for caching."""
    headers = {**provenance(doc), "ETag": doc.etag, "Cache-Control": "public, max-age=300"}
    if _matches(request.headers.get("if-none-match"), doc.etag):
        return Response(status_code=304, headers=headers)
    return Response(content=doc.body, media_type="application/json", headers=headers)


def derived_response(doc: Document, content: Any) -> JSONResponse:
    """A filtered or extracted part of a document."""
    return JSONResponse(content, headers={**provenance(doc), "Cache-Control": "public, max-age=300"})
