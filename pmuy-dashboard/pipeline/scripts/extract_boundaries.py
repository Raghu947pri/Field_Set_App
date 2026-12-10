"""Extract India state/district boundary GeoJSON from the `vardhan-maps` npm package.

The package (MIT code, ODbL data derived from OpenStreetMap) ships its GeoJSON as
JavaScript modules of the form ``var x_default = { ...json... };``. We never execute
that JavaScript: we slice out the JSON object literals as text and parse them with
``json``. Usage::

    npm pack vardhan-maps@0.21.0 && mkdir vm && tar -xzf vardhan-maps-0.21.0.tgz -C vm
    python -I pipeline/scripts/extract_boundaries.py vm/package/dist data/geo/source

Outputs ``states.geojson`` and ``districts.geojson`` (low resolution tier).
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path


def _literal_end(js: str, start: int) -> int:
    """Return the index just past the object/array literal starting at ``start``."""
    depth = 0
    in_str = None
    i = start
    while i < len(js):
        ch = js[i]
        if in_str:
            if ch == "\\":
                i += 2
                continue
            if ch == in_str:
                in_str = None
        elif ch in "\"'":
            in_str = ch
        elif ch in "{[":
            depth += 1
        elif ch in "}]":
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    raise ValueError("unterminated literal")


_UNQUOTED_KEY = re.compile(r'([{,]\s*)([A-Za-z_]\w*)\s*:')


def _json_literals(js: str):
    """Yield (comment_path, var_name, obj) for each `var name = {...};` data literal.

    Literals are either strict JSON or JS object literals with unquoted keys; the
    latter are converted by quoting keys (values are only strings and numbers).
    """
    pattern = re.compile(r"^// (src/\S+)\s*\nvar (\w+) = ", re.M)
    for m in pattern.finditer(js):
        start = m.end()
        if js[start] not in "{[":
            continue
        text = js[start:_literal_end(js, start)]
        # JS allows \xHH string escapes; JSON needs \u00HH.
        text = re.sub(r"\\x([0-9A-Fa-f]{2})", r"\\u00\1", text)
        try:
            obj = json.loads(text)
        except json.JSONDecodeError:
            try:
                obj = json.loads(_UNQUOTED_KEY.sub(r'\1"\2":', text))
            except json.JSONDecodeError:
                continue
        yield m.group(1), m.group(2), obj


def main(dist_dir: str, out_dir: str) -> None:
    dist = Path(dist_dir)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)

    states = None
    for f in dist.glob("chunk-*.js"):
        for src, _name, obj in _json_literals(f.read_text(encoding="utf-8")):
            if src.endswith("states.low.json"):
                states = obj
    if states is None:
        raise SystemExit("states.low.json literal not found")

    districts = {"type": "FeatureCollection", "features": []}
    seen_states = set()
    for f in sorted(dist.glob("*.js")):
        head = f.read_text(encoding="utf-8")[:200]
        if "districts/low/" not in head:
            continue
        for src, _name, obj in _json_literals(f.read_text(encoding="utf-8")):
            if "/districts/low/" in src and obj.get("type") == "FeatureCollection":
                districts["features"].extend(obj["features"])
                seen_states.add(src.rsplit("/", 1)[-1])

    (out / "states.geojson").write_text(json.dumps(states), encoding="utf-8")
    (out / "districts.geojson").write_text(json.dumps(districts), encoding="utf-8")
    print(f"states: {len(states['features'])} features")
    print(f"districts: {len(districts['features'])} features from {len(seen_states)} state files")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
