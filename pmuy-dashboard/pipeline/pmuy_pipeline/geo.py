"""Boundary preparation and district-name matching.

Boundary source: ``vardhan-maps`` (npm, v0.21.0) - OpenStreetMap-derived State and
District polygons (ODbL 1.0, (c) OpenStreetMap contributors) with editorial patches so
that the external boundary follows the Government of India depiction. Geometries are
simplified with mapshaper (see ``scripts/build_geo.sh``). This is NOT a Survey of India
map; the dashboard shows that disclaimer next to every map.

Adjustments made here (documented in docs/DATA_SOURCES.md):
* State polygons get the canonical ISO 3166-2:IN suffix code.
* Lakshadweep's State polygon in the source includes its territorial sea; it is replaced
  by the union of its District polygon(s), which cover the islands.
"""
from __future__ import annotations

import difflib
import json
import re
import unicodedata
from pathlib import Path

from .states import BY_CODE, state_code


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()
    s = s.replace("&", " and ")
    s = re.sub(r"\b(district|dist|distt)\b", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def slug(s: str) -> str:
    return _norm(s).replace(" ", "-")


def load_geojson(path: str | Path) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def prepare_states(states_fc: dict, districts_fc: dict) -> dict:
    by_state_districts: dict[str, list] = {}
    for f in districts_fc["features"]:
        by_state_districts.setdefault(state_code(f["properties"]["state"]), []).append(f)
    feats = []
    for f in states_fc["features"]:
        code = f["properties"]["code"].split("-")[-1]
        if code not in BY_CODE:
            raise ValueError(f"unexpected state code {code}")
        geom = f["geometry"]
        if code == "LD":
            polys = []
            for d in by_state_districts.get("LD", []):
                g = d["geometry"]
                polys += g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
            geom = {"type": "MultiPolygon", "coordinates": polys}
        st = BY_CODE[code]
        feats.append({"type": "Feature", "id": code,
                      "properties": {"code": code, "name": st.name, "region": st.region, "kind": st.kind},
                      "geometry": geom})
    if len(feats) != 36:
        raise ValueError(f"expected 36 States/UTs, got {len(feats)}")
    return {"type": "FeatureCollection", "features": sorted(feats, key=lambda x: x["id"])}


def prepare_districts(districts_fc: dict) -> dict:
    feats = []
    seen: set[str] = set()
    for f in districts_fc["features"]:
        code = state_code(f["properties"]["state"])
        name = re.sub(r"\s+district$", "", f["properties"]["name"].strip(), flags=re.I)
        did = f"{code}-{slug(name)}"
        n = 2
        while did in seen:
            did = f"{code}-{slug(name)}-{n}"
            n += 1
        seen.add(did)
        feats.append({"type": "Feature", "id": did,
                      "properties": {"id": did, "name": name, "state_code": code},
                      "geometry": f["geometry"]})
    return {"type": "FeatureCollection", "features": feats}


# Crosswalk from OMC district labels to boundary district names. Keys are
# (state_code, normalised OMC label). Only spelling variants and well-documented
# renames are listed; districts that were split or merged are blocked instead.
DISTRICT_ALIASES: dict[tuple[str, str], tuple[str, str]] = {
    ("AP", "spsr nellore"): ("Sri Potti Sriramulu Nellore", "spelling"),
    ("AP", "y s r"): ("YSR Kadapa", "spelling"),
    ("AS", "kamrup metro"): ("Kamrup Metropolitan", "spelling"),
    ("BR", "kaimur bhabua"): ("Kaimur", "spelling"),
    ("BR", "pashchim champaran"): ("West Champaran", "spelling"),
    ("BR", "purbi champaran"): ("East Champaran", "spelling"),
    ("CT", "kanker"): ("Uttar Bastar Kanker", "spelling"),
    ("CT", "korea"): ("Koriya", "spelling"),
    ("DH", "dadra n haveli"): ("Dadra and Nagar Haveli", "spelling"),
    ("GJ", "dohad"): ("Dahod", "spelling"),
    ("GJ", "kachchh"): ("Kutch", "spelling"),
    ("KA", "kodagu"): ("Coorg", "spelling"),
    ("KA", "shivamogga"): ("Shimoga", "spelling"),
    ("KA", "ramanagara"): ("Bengaluru South", "renamed (2025)"),
    ("MP", "east nimar"): ("Khandwa", "spelling"),
    ("MH", "ahmednagar"): ("Ahilyanagar", "renamed (2024)"),
    ("MH", "aurangabad"): ("Chhatrapati Sambhajinagar", "renamed (2023)"),
    ("MH", "osmanabad dharashiv"): ("Dharashiv", "renamed (2023)"),
    ("MH", "mumbai"): ("Mumbai City", "spelling"),
    ("OD", "deogarh"): ("Debagarh", "spelling"),
    ("OD", "sonepur"): ("Subarnapur", "spelling"),
    ("PY", "pondicherry"): ("Puducherry", "spelling"),
    ("PB", "ferozepur"): ("Firozpur", "spelling"),
    ("PB", "s a s nagar"): ("Sahibzada Ajit Singh Nagar", "spelling"),
    ("RJ", "dholpur"): ("Dhaulpur", "spelling"),
    ("RJ", "ganganagar"): ("Sri Ganganagar", "spelling"),
    ("RJ", "jaipur rural"): ("Jaipur", "merged (Jaipur Rural district reverted to Jaipur, Dec 2024)"),
    ("TN", "the nilgiris"): ("Nilgiris", "spelling"),
    ("TN", "tuticorin"): ("Thoothukudi", "spelling"),
    ("TG", "warangal rural"): ("Warangal", "renamed (2021)"),
    ("TG", "warangal urban"): ("Hanumakonda", "renamed (2021)"),
    ("UP", "bhadohi"): ("Sant Ravidas Nagar", "spelling"),
    ("UP", "budaun"): ("Badaun", "spelling"),
    ("UP", "kheri"): ("Lakhimpur Kheri", "spelling"),
    ("WB", "24 paraganas north"): ("North 24 Parganas", "spelling"),
    ("WB", "24 paraganas south"): ("South 24 Parganas", "spelling"),
    ("WB", "dinajpur dakshin"): ("Dakshin Dinajpur", "spelling"),
    ("WB", "dinajpur uttar"): ("Uttar Dinajpur", "spelling"),
    ("WB", "medinipur east"): ("Purba Medinipur", "spelling"),
    ("WB", "medinipur west"): ("Paschim Medinipur", "spelling"),
}

# Labels deliberately left unmapped because the district structure changed between the
# data and the boundary vintage (a split/merge cannot be apportioned without new data).
DISTRICT_BLOCKS: dict[tuple[str, str | None], str] = {
    ("DL", None): "Delhi's revenue districts were reorganised (11 -> 13); the data uses the earlier structure.",
    ("LA", None): "Ladakh's two districts were split into new districts in 2024; the data uses the earlier structure.",
    ("KA", "bengaluru rural"): "No boundary with this name in the 2026 boundary set (renamed/reorganised).",
    ("PY", "mahe"): "No polygon for this enclave in the boundary set.",
    ("PY", "yanam"): "No polygon for this enclave in the boundary set.",
}


def match_districts(records: list[dict], districts_fc: dict, cutoff: float = 0.84) -> list[dict]:
    """Attach a boundary district id to each record {state_code, district_label}.

    Order: exact normalised match within the State -> alias table -> close match
    (difflib ratio >= cutoff, unique best). Every record gets ``match_method`` so the
    crosswalk is auditable; unmatched records keep ``district_id = None``.
    """
    index: dict[str, dict[str, str]] = {}
    for f in districts_fc["features"]:
        p = f["properties"]
        index.setdefault(p["state_code"], {})[_norm(p["name"])] = p["id"]
    out = []
    for r in records:
        sc, label = r["state_code"], r["district_label"]
        cand = index.get(sc, {})
        k = _norm(label)
        compact = {n.replace(" ", ""): i for n, i in cand.items()}
        did, method, score, note = None, "unmatched", None, None
        block = DISTRICT_BLOCKS.get((sc, None)) or DISTRICT_BLOCKS.get((sc, k))
        if block:
            method, note = "blocked", block
        elif (sc, k) in DISTRICT_ALIASES:
            target, why = DISTRICT_ALIASES[(sc, k)]
            if _norm(target) not in cand:
                raise ValueError(f"alias target missing from boundaries: {sc} {target}")
            did, method, score, note = cand[_norm(target)], "alias", 1.0, why
        elif k in cand:
            did, method, score = cand[k], "exact", 1.0
        elif k.replace(" ", "") in compact:
            did, method, score = compact[k.replace(" ", "")], "exact", 1.0
        else:
            scored = sorted(((difflib.SequenceMatcher(None, k, n).ratio(), n) for n in cand), reverse=True)
            if scored and scored[0][0] >= cutoff and (len(scored) == 1 or scored[0][0] - scored[1][0] > 0.03):
                did, method, score = cand[scored[0][1]], "fuzzy", round(scored[0][0], 3)
        out.append({**r, "district_id": did, "match_method": method, "match_score": score, "match_note": note})
    return out
