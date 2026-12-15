"""Re-format JSON data files: indent objects, keep short arrays of scalars on one line.

Usage:  python tools/format_json.py data/*.json
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

_INLINE_LIMIT = 110


def _is_scalar(v: object) -> bool:
    return v is None or isinstance(v, (str, int, float, bool))


def _fmt(value: object, indent: int) -> str:
    pad = "  " * indent
    if isinstance(value, dict):
        if not value:
            return "{}"
        compact = json.dumps(value, ensure_ascii=False)
        if len(compact) + len(pad) <= _INLINE_LIMIT and all(_is_scalar(v) or (isinstance(v, list) and all(_is_scalar(x) for x in v)) for v in value.values()):
            return compact
        items = [f'{pad}  {json.dumps(k, ensure_ascii=False)}: {_fmt(v, indent + 1)}' for k, v in value.items()]
        return "{\n" + ",\n".join(items) + "\n" + pad + "}"
    if isinstance(value, list):
        if not value:
            return "[]"
        compact = json.dumps(value, ensure_ascii=False)
        if len(compact) + len(pad) <= _INLINE_LIMIT and all(_is_scalar(x) or (isinstance(x, list) and all(_is_scalar(y) for y in x)) for x in value):
            return compact
        items = [f"{pad}  {_fmt(v, indent + 1)}" for v in value]
        return "[\n" + ",\n".join(items) + "\n" + pad + "]"
    return json.dumps(value, ensure_ascii=False)


def format_file(path: Path) -> None:
    data = json.loads(path.read_text(encoding="utf-8"))
    path.write_text(_fmt(data, 0) + "\n", encoding="utf-8")


if __name__ == "__main__":
    for arg in sys.argv[1:]:
        format_file(Path(arg))
        print("formatted", arg)
