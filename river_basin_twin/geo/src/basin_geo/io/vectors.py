"""GeoJSON (RFC 7946, WGS84 lon/lat) vector products.

RFC 7946 GeoJSON is readable by QGIS, PostGIS (ogr2ogr), Cesium and most web
maps.  Projected coordinates for the simulation core live in the CSV tables
(x/y columns in the package CRS).
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from pyproj import Transformer
from rasterio import features
import shapely
from shapely.geometry import mapping, shape

from ..grid import RasterGrid


class Projector:
    def __init__(self, crs: str):
        self._tr = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)

    def __call__(self, x, y, z=None):
        lon, lat = self._tr.transform(x, y)
        return lon, lat

    def geom(self, g):
        def _xy(coords):
            lon, lat = self._tr.transform(coords[:, 0], coords[:, 1])
            return np.column_stack([lon, lat])

        return shapely.transform(g, _xy)


def _round_coords(obj, nd=6):
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(float(v), nd) for v in obj]
        return [_round_coords(o, nd) for o in obj]
    return obj


def feature(geom, props: dict) -> dict:
    gj = mapping(geom)
    gj = {"type": gj["type"], "coordinates": _round_coords(gj["coordinates"])}
    clean = {}
    for k, v in props.items():
        if isinstance(v, (np.integer,)):
            v = int(v)
        elif isinstance(v, (np.floating,)):
            v = float(v)
        if isinstance(v, float) and not np.isfinite(v):
            v = None
        clean[k] = v
    return {"type": "Feature", "geometry": gj, "properties": clean}


def write_feature_collection(path: str | Path, feats: list[dict], name: str):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fc = {"type": "FeatureCollection", "name": name, "features": feats}
    path.write_text(json.dumps(fc, separators=(",", ":")))
    return len(feats)


def polygons_from_labels(
    grid: RasterGrid,
    labels: np.ndarray,
    proj: Projector,
    simplify_m: float | None = None,
    mask: np.ndarray | None = None,
):
    """Polygonise an integer label raster -> {label: shapely (Multi)Polygon in lon/lat}."""
    lab = np.asarray(labels).astype(np.int32)
    m = (lab != 0) if mask is None else (mask & (lab != 0))
    parts: dict[int, list] = {}
    for geom, val in features.shapes(lab, mask=m, transform=grid.affine(), connectivity=8):
        parts.setdefault(int(val), []).append(shape(geom))
    out = {}
    from shapely.ops import unary_union

    tol = simplify_m if simplify_m is not None else 0.75 * grid.cellsize
    for val, polys in parts.items():
        g = unary_union(polys) if len(polys) > 1 else polys[0]
        if tol > 0:
            g = g.simplify(tol, preserve_topology=True)
        if not g.is_valid:
            g = g.buffer(0)
        out[val] = proj.geom(g)
    return out
