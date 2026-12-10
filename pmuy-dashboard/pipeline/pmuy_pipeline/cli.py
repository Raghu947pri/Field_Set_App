"""Command line entry point.

    python -m pmuy_pipeline fetch      # re-download every registered official file
    python -m pmuy_pipeline build      # parse, validate, compute, export to data/processed
    python -m pmuy_pipeline load-db    # load processed data into PostgreSQL/PostGIS
    python -m pmuy_pipeline all        # fetch (best effort) + build + load-db

``fetch`` never overwrites a raw file silently: a changed checksum is written to the
audit log, and the previous file is kept as ``<name>.<old-sha8>.bak`` so a release can be
compared with the one it replaces.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_DATA = Path(__file__).resolve().parents[2] / "data"
UA = "Mozilla/5.0 (compatible; PMUY-Intelligence-Pipeline/1.0)"


def _audit(data: Path, record: dict) -> None:
    (data / "audit").mkdir(parents=True, exist_ok=True)
    record = {"at": datetime.now(timezone.utc).isoformat(), **record}
    with (data / "audit" / "fetch_log.jsonl").open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record) + "\n")


def fetch(data: Path, only: list[str] | None = None) -> int:
    import requests

    from .manual import load_all, sources as manual_sources
    from .registry import SOURCES

    entries = [s.to_dict() for s in SOURCES] + manual_sources(load_all(data / "manual"))
    errors = 0
    for s in entries:
        if only and s["id"] not in only:
            continue
        if not s.get("fetchable", True) or not s.get("url"):
            continue
        dest = data / s["local_path"]
        try:
            r = requests.get(s["url"], headers={"User-Agent": UA}, timeout=120)
            r.raise_for_status()
        except Exception as exc:  # network failures are logged, the existing file is kept
            errors += 1
            _audit(data, {"event": "fetch_failed", "source_id": s["id"], "url": s["url"], "error": str(exc)[:300]})
            print(f"[fetch] {s['id']}: FAILED ({exc.__class__.__name__}) - keeping archived copy", file=sys.stderr)
            continue
        new_sha = hashlib.sha256(r.content).hexdigest()
        old_sha = hashlib.sha256(dest.read_bytes()).hexdigest() if dest.exists() else None
        if old_sha == new_sha:
            _audit(data, {"event": "unchanged", "source_id": s["id"], "sha256": new_sha})
            print(f"[fetch] {s['id']}: unchanged")
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists():
            dest.rename(dest.with_name(f"{dest.name}.{old_sha[:8]}.bak"))
        dest.write_bytes(r.content)
        _audit(data, {"event": "updated", "source_id": s["id"], "url": s["url"], "old_sha256": old_sha,
                      "sha256": new_sha, "bytes": len(r.content), "last_modified": r.headers.get("Last-Modified")})
        print(f"[fetch] {s['id']}: {'updated' if old_sha else 'downloaded'} ({len(r.content):,} bytes)")
    return errors


def build(data: Path) -> int:
    from .build import Builder

    run = Builder(data).run()
    print(json.dumps({k: run[k] for k in ("run_id", "observations", "checks")}, indent=1))
    return 1 if run["checks"]["fail"] else 0


def load_db(data: Path, dsn: str) -> int:
    from .db import LoadRefused, load

    try:
        load(data, dsn)
    except LoadRefused as exc:
        print(f"[load-db] refused: {exc}", file=sys.stderr)
        return 2
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="pmuy_pipeline", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["fetch", "build", "load-db", "all"])
    ap.add_argument("--data", type=Path, default=Path(os.environ.get("PMUY_DATA_DIR", DEFAULT_DATA)))
    ap.add_argument("--dsn", default=os.environ.get("DATABASE_URL", "postgresql://pmuy:pmuy@localhost:5432/pmuy"))
    ap.add_argument("--only", nargs="*", help="limit fetch to these source ids")
    a = ap.parse_args(argv)
    if a.command == "fetch":
        return 1 if fetch(a.data, a.only) else 0
    if a.command == "build":
        return build(a.data)
    if a.command == "load-db":
        return load_db(a.data, a.dsn)
    fetch(a.data)
    rc = build(a.data)
    return rc or load_db(a.data, a.dsn)


if __name__ == "__main__":
    raise SystemExit(main())
