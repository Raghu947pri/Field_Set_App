"""Fixtures. The file-backed API needs nothing but the processed data. The PostgreSQL
tests run only when PMUY_TEST_DATABASE_URL names a *disposable* PostGIS database:
they drop and recreate its ``pmuy`` schema."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "pipeline"))

from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402

DATA = ROOT / "data"
DOCS = ("meta", "national", "states", "districts", "prices", "timeline", "budget",
        "refills", "indicators", "sources", "validation")
PG_URL = os.environ.get("PMUY_TEST_DATABASE_URL")


def processed(name: str):
    return json.loads((DATA / "processed" / f"{name}.json").read_text(encoding="utf-8"))


def client_for(data_dir: Path, dsn: str | None) -> TestClient:
    return TestClient(create_app(Settings(data_dir=data_dir, database_url=dsn, cors_origins=("*",))))


@pytest.fixture(scope="session")
def files_client() -> TestClient:
    with client_for(DATA, None) as c:
        yield c


@pytest.fixture(scope="session")
def pg_url() -> str:
    if not PG_URL:
        pytest.skip("set PMUY_TEST_DATABASE_URL to a disposable PostGIS database to run these tests")
    import psycopg

    with psycopg.connect(PG_URL, autocommit=True) as conn:
        conn.execute("DROP SCHEMA IF EXISTS pmuy CASCADE")
    return PG_URL


@pytest.fixture(scope="session")
def pg_loaded(pg_url: str) -> dict:
    from pmuy_pipeline.db import load

    return load(DATA, pg_url)


@pytest.fixture(scope="session")
def pg_client(pg_url: str, pg_loaded: dict) -> TestClient:
    with client_for(DATA, pg_url) as c:
        yield c


@pytest.fixture(params=["files", "postgres"])
def client(request) -> TestClient:
    """Run a test against both back-ends."""
    return request.getfixturevalue("files_client" if request.param == "files" else "pg_client")
