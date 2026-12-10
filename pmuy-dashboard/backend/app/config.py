"""Runtime settings, read from the environment.

PMUY_DATA_DIR      the pipeline's data directory (holds processed/ and audit/);
                   default: ../data next to this backend
DATABASE_URL       PostgreSQL/PostGIS DSN. When set, the API serves the latest run
                   loaded by ``python -m pmuy_pipeline load-db``; when unset it serves
                   the processed files directly (no database needed).
PMUY_CORS_ORIGINS  comma-separated origins allowed to call the API from a browser
                   (default "*": the data is public and the API is read-only)
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    database_url: str | None
    cors_origins: tuple[str, ...]


def load_settings() -> Settings:
    return Settings(
        data_dir=Path(os.environ.get("PMUY_DATA_DIR") or ROOT / "data").resolve(),
        database_url=os.environ.get("DATABASE_URL") or None,
        cors_origins=tuple(o.strip() for o in os.environ.get("PMUY_CORS_ORIGINS", "*").split(",") if o.strip()),
    )
