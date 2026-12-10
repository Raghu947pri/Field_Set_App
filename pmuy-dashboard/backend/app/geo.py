"""Point-in-polygon for GeoJSON, without GEOS: used by the file-backed repository
(the PostgreSQL repository asks PostGIS instead). Even-odd rule; holes respected."""
from __future__ import annotations

from dataclasses import dataclass


def _ring_contains(ring: list, x: float, y: float) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def _polygon_contains(rings: list, x: float, y: float) -> bool:
    return bool(rings) and _ring_contains(rings[0], x, y) and not any(_ring_contains(h, x, y) for h in rings[1:])


def geometry_contains(geom: dict | None, x: float, y: float) -> bool:
    if not geom:
        return False
    if geom["type"] == "Polygon":
        return _polygon_contains(geom["coordinates"], x, y)
    if geom["type"] == "MultiPolygon":
        return any(_polygon_contains(p, x, y) for p in geom["coordinates"])
    return False


def _bbox(geom: dict) -> tuple[float, float, float, float]:
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    xs = [pt[0] for poly in polys for ring in poly for pt in ring]
    ys = [pt[1] for poly in polys for ring in poly for pt in ring]
    return min(xs), min(ys), max(xs), max(ys)


@dataclass(frozen=True)
class FeatureIndex:
    """Features with precomputed bounding boxes. ``find`` returns the containing
    feature with the smallest ``key`` property, as the PostGIS query does
    (``ORDER BY key LIMIT 1``), so both back-ends agree where boundaries overlap."""
    entries: tuple[tuple[tuple[float, float, float, float], dict], ...]

    @classmethod
    def of(cls, fc: dict, key: str) -> "FeatureIndex":
        feats = sorted((f for f in fc["features"] if f.get("geometry")), key=lambda f: str(f["properties"][key]))
        return cls(tuple((_bbox(f["geometry"]), f) for f in feats))

    def find(self, x: float, y: float) -> dict | None:
        for (x0, y0, x1, y1), f in self.entries:
            if x0 <= x <= x1 and y0 <= y <= y1 and geometry_contains(f["geometry"], x, y):
                return f
        return None
