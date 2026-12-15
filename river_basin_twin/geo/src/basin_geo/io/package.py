"""Write a Basin Data Package (BDP): the contract between Phase 1 and the rest.

Layout::

    <package>/
      manifest.json            catalogue, CRS, grid, provenance, checksums
      report.json / report.md  validation metrics and checks
      rasters/*.tif            tiled DEFLATE GeoTIFFs (package CRS, metres)
      tables/*.csv             network topology, lakes, glaciers, settlements, ...
      vectors/*.geojson        RFC 7946 (WGS84) geometry for GIS, web and Cesium
      ue5/                     Unreal Engine 5 landscape heightmap + weightmaps
      quicklook/*.png          overview figures

The manifest is validated by ``schemas/basin-data-package.schema.json``.
"""
from __future__ import annotations

import csv
import hashlib
import json
import platform
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from .. import __version__
from ..network import link_geometry
from . import rasters as R
from . import vectors as V

SCHEMA_ID = "rbdt-basin-data-package/0.1"


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _jsonable(o):
    if isinstance(o, dict):
        return {str(k): _jsonable(v) for k, v in o.items() if not str(k).startswith("_")}
    if isinstance(o, (list, tuple)):
        return [_jsonable(v) for v in o]
    if isinstance(o, np.ndarray):
        return _jsonable(o.tolist())
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating, float)):
        v = float(o)
        return v if np.isfinite(v) else None
    if isinstance(o, (np.bool_,)):
        return bool(o)
    return o


def write_csv(path: Path, rows: list[dict]):
    path.parent.mkdir(parents=True, exist_ok=True)
    if not rows:
        path.write_text("")
        return []
    cols = list(rows[0].keys())
    with open(path, "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=cols)
        w.writeheader()
        for r in rows:
            w.writerow({k: _fmt(r.get(k)) for k in cols})
    return cols


def _fmt(v):
    if isinstance(v, float):
        return "" if not np.isfinite(v) else f"{v:.6g}"
    return v


def _layer_stats(a: np.ndarray, nodata):
    v = a[np.isfinite(a)] if a.dtype.kind == "f" else a.ravel()
    if nodata is not None and v.size:
        v = v[v != nodata]
    if v.size == 0:
        return {"min": None, "max": None, "mean": None}
    return {"min": float(v.min()), "max": float(v.max()), "mean": float(v.mean())}


def write_vectors(prod, out: Path) -> list[dict]:
    grid = prod.grid
    proj = V.Projector(grid.crs)
    entries = []

    def emit(name, feats, desc):
        p = out / "vectors" / f"{name}.geojson"
        n = V.write_feature_collection(p, feats, name)
        entries.append({"name": name, "path": f"vectors/{name}.geojson", "features": n, "crs": "EPSG:4326", "description": desc})

    # Rivers
    net = prod.network
    links = net.links
    from shapely.geometry import LineString, Point

    cols = ["link_id", "down_link", "strahler", "shreve", "length_m", "slope", "area_out_km2", "bankfull_q_m3s",
            "bankfull_width_m", "bankfull_depth_m", "in_main_basin", "lake_id"] + [k for k in links if k.startswith("pfaf_l")]
    feats = []
    for lk in range(net.nlinks):
        xy = link_geometry(net, grid, lk)
        lon, lat = proj(xy[:, 0], xy[:, 1])
        feats.append(V.feature(LineString(np.column_stack([lon, lat])), {c: links[c][lk] for c in cols}))
    emit("rivers", feats, f"River links (channel initiation {net.threshold_m2 / 1e6:g} km2) with topology and bankfull geometry")

    # Basin boundary and Pfafstetter sub-basins
    main = prod.main_basin.astype(np.int32)
    polys = V.polygons_from_labels(grid, main, proj)
    rep = prod.report
    emit("basin_boundary", [V.feature(g, {"basin_id": prod.basin_id, "name": prod.name, "area_km2": rep["basin"]["area_km2"]}) for g in polys.values()], "Main basin boundary")
    sub_rows = prod.tables.get("subbasins", [])
    for lv in (1, 2, 3):
        key = f"pfafstetter_l{lv}"
        if key not in prod.layers:
            continue
        polys = V.polygons_from_labels(grid, prod.layers[key].data, proj)
        attrs = {r["pfafstetter"]: r for r in sub_rows if r["level"] == lv}
        feats = [V.feature(g, {"pfafstetter": code, "level": lv, **{k: v for k, v in attrs.get(code, {}).items() if k not in ("level", "pfafstetter")}}) for code, g in sorted(polys.items())]
        emit(f"subbasins_l{lv}", feats, f"Pfafstetter level-{lv} sub-basins")

    # Lakes
    if "lake_id" in prod.layers:
        polys = V.polygons_from_labels(grid, prod.layers["lake_id"].data, proj, simplify_m=0.3 * grid.cellsize)
        attrs = {r["lake_id"]: r for r in prod.tables.get("lakes", [])}
        emit("lakes", [V.feature(g, attrs.get(k, {"lake_id": k})) for k, g in sorted(polys.items())], "Natural lakes")
    # Glaciers
    if "glacier_id" in prod.layers:
        polys = V.polygons_from_labels(grid, prod.layers["glacier_id"].data, proj, simplify_m=0.3 * grid.cellsize)
        attrs = {r["glacier_id"]: r for r in prod.tables.get("glaciers", [])}
        emit("glaciers", [V.feature(g, attrs[k]) for k, g in sorted(polys.items()) if k in attrs], "Glacier outlines (flowshed-separated)")
    # Settlements and built-up areas
    if prod.tables.get("settlements"):
        feats = [V.feature(Point(s["lon"], s["lat"]), s) for s in prod.tables["settlements"]]
        emit("settlements", feats, "Settlement centres (synthetic)")
        polys = V.polygons_from_labels(grid, prod.layers["urban_id"].data, proj)
        names = {s["settlement_id"]: s["name"] for s in prod.tables["settlements"]}
        feats = [V.feature(g, {"settlement_id": k, "name": names.get(k), "kind": "urban"}) for k, g in sorted(polys.items())]
        polys = V.polygons_from_labels(grid, prod.layers["industrial_id"].data, proj)
        feats += [V.feature(g, {"settlement_id": k, "name": names.get(k), "kind": "industrial"}) for k, g in sorted(polys.items())]
        emit("built_up", feats, "Urban footprints and industrial zones")
    # Sea and delta
    if "sea_mask" in prod.layers and prod.layers["sea_mask"].data.any():
        polys = V.polygons_from_labels(grid, prod.layers["sea_mask"].data, proj, simplify_m=grid.cellsize)
        emit("sea", [V.feature(g, {"kind": "sea"}) for g in polys.values()], "Ocean (coastline = boundary)")
    if "delta_mask" in prod.layers and prod.layers["delta_mask"].data.any():
        polys = V.polygons_from_labels(grid, prod.layers["delta_mask"].data, proj)
        emit("delta", [V.feature(g, {"kind": "delta plain"}) for g in polys.values()], "Delta plain")
    return entries


def report_markdown(prod) -> str:
    r = prod.report
    lines = [f"# {prod.name} - basin report", ""]
    if prod.synthetic:
        lines += ["> **Synthetic basin.** Generated by a landscape-evolution model for simulation and teaching; it does not represent a real place.", ""]
    b = r["basin"]
    lines += [
        "## Basin",
        "",
        "| Metric | Value |",
        "|---|---|",
        f"| Area | {b['area_km2']:,.0f} km2 |",
        f"| Relief | {r['relief_m']:,.0f} m (max {r['elevation_m']['max']:,.0f} m) |",
        f"| Main stem length | {r['main_stem']['length_km']:,.0f} km |",
        f"| Max Strahler order | {r['network']['max_strahler_order']} |",
        f"| Drainage density (A0 = {r['network']['channel_initiation_km2']:g} km2) | {r['network']['drainage_density_km_per_km2']:.3f} km/km2 |",
        f"| Gravelius compactness | {b['gravelius_compactness']:.2f} |",
        f"| Lakes | {r['lakes']['count']} ({r['lakes']['total_area_km2']:.1f} km2) |",
    ]
    if "climate" in r:
        c = r["climate"]
        lines += [f"| Mean annual precipitation | {c['basin_mean_precip_mm']:,.0f} mm (max {c['basin_max_precip_mm']:,.0f}) |",
                  f"| Mean annual temperature | {c['basin_mean_t_c']:.1f} C |"]
    if "cryosphere" in r:
        g = r["cryosphere"]
        lines += [f"| Glacier area | {g['glacier_area_km2']:,.0f} km2 ({100 * g['glacier_fraction_of_basin']:.1f} %) |"]
    if "settlements" in r:
        s = r["settlements"]
        lines += [f"| Settlements | {s['count']} (population {s['population_total']:,}) |"]
    lines += ["", "## Geomorphic validation", "", "| Metric | Value | Observed range | Pass | Reference |", "|---|---|---|---|---|"]
    for c in r.get("checks", []):
        v = "n/a" if c["value"] is None else f"{c['value']:.3f}"
        lines.append(f"| {c['metric']} | {v} | {c['expected'][0]} - {c['expected'][1]} | {'yes' if c['pass'] else '**no**'} | {c['reference']} |")
    if "landcover_fraction" in r:
        lines += ["", "## Land cover (main basin)", "", "| Class | Fraction |", "|---|---|"]
        for k, v in sorted(r["landcover_fraction"].items(), key=lambda kv: -kv[1]):
            if v > 0:
                lines.append(f"| {k} | {100 * v:.1f} % |")
    lines.append("")
    return "\n".join(lines)


def write_package(prod, out_dir: str | Path, ue5: bool = True, cesium: bool = False, quicklooks: bool = True, log=print) -> dict:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    grid = prod.grid
    log(f"[export] writing Basin Data Package to {out}")

    layers = []
    for name, L in prod.layers.items():
        rel = f"rasters/{name}.tif"
        R.write_geotiff(out / rel, grid, L.data, nodata=L.nodata, tags={"units": L.units, "description": L.description})
        layers.append({
            "name": name, "path": rel, "dtype": str(np.asarray(L.data).dtype), "units": L.units,
            "nodata": L.nodata if L.nodata is None or np.isfinite(L.nodata) else None,
            "category": L.category, "description": L.description, "stats": _layer_stats(np.asarray(L.data), L.nodata),
        })
    tables = []
    for name, rows in prod.tables.items():
        rel = f"tables/{name}.csv"
        cols = write_csv(out / rel, rows)
        tables.append({"name": name, "path": rel, "rows": len(rows), "columns": cols})
    vectors = write_vectors(prod, out)

    exports = {}
    if ue5:
        from .ue5 import export_landscape

        lc = prod.layers["landcover"].data if "landcover" in prod.layers else None
        meta = export_landscape(out / "ue5", grid, prod.layers["elevation"].data, lc)
        exports["ue5"] = {"path": "ue5/landscape.json", "vertices": [meta["vertices_x"], meta["vertices_y"]], "vertex_spacing_m": meta["vertex_spacing_m"]}
    if cesium:
        exports["cesium"] = _export_cesium_terrain(prod, out)
    if quicklooks:
        from ..quicklook import render_all

        figs = render_all(prod, out / "quicklook")
        exports["quicklook"] = [f"quicklook/{p.name}" for p in figs]

    (out / "report.json").write_text(json.dumps(_jsonable(prod.report), indent=1))
    (out / "report.md").write_text(report_markdown(prod))

    files = sorted(p for p in out.rglob("*") if p.is_file() and p.name != "manifest.json")
    checksums = {str(p.relative_to(out)): _sha256(p) for p in files}
    package_id = hashlib.sha256("".join(f"{k}:{v}\n" for k, v in sorted(checksums.items())).encode()).hexdigest()
    try:
        from pyproj import CRS as PCRS

        wkt = PCRS.from_user_input(grid.crs).to_wkt()
    except Exception:  # pragma: no cover
        wkt = None
    import numba
    import rasterio
    import scipy

    manifest = {
        "schema": SCHEMA_ID,
        "package_id": package_id,
        "basin_id": prod.basin_id,
        "name": prod.name,
        "synthetic": prod.synthetic,
        "disclaimer": (
            "Synthetic basin generated for simulation and teaching; it does not represent a real place."
            if prod.synthetic else "Derived from public elevation data; products are simulation inputs, not official hydrography."
        ),
        "created_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "generator": {
            "name": "basin_geo", "version": __version__, "python": sys.version.split()[0], "platform": platform.platform(),
            "numpy": np.__version__, "numba": numba.__version__, "scipy": scipy.__version__, "rasterio": rasterio.__version__,
        },
        "crs": {"definition": grid.crs, "wkt": wkt},
        "vertical_datum": prod.report.get("_vertical_datum", "mean sea level (synthetic orthometric heights)" if prod.synthetic else "as source DEM"),
        "grid": grid.to_dict(),
        "main_outlet": {"cell": int(prod.main_outlet), "xy": [float(v) for v in grid.xy_flat(prod.main_outlet)]},
        "layers": layers,
        "tables": tables,
        "vectors": vectors,
        "exports": exports,
        "report": "report.json",
        "config": _jsonable(prod.config),
        "checksums_sha256": checksums,
    }
    (out / "manifest.json").write_text(json.dumps(_jsonable(manifest), indent=1))
    log(f"[export] {len(layers)} rasters, {len(tables)} tables, {len(vectors)} vector layers; package {package_id[:12]}")
    return manifest


def _export_cesium_terrain(prod, out: Path) -> dict:
    """Geographic (EPSG:4326) GeoTIFF of the DEM, ready for quantized-mesh tiling."""
    import rasterio
    from rasterio.crs import CRS
    from rasterio.warp import Resampling, calculate_default_transform, reproject

    grid = prod.grid
    src_crs = CRS.from_user_input(grid.crs)
    dst_crs = CRS.from_epsg(4326)
    w, s, e, n = grid.bounds
    transform, width, height = calculate_default_transform(src_crs, dst_crs, grid.ncols, grid.nrows, w, s, e, n)
    z = prod.layers["elevation"].data.astype(np.float32)
    dst = np.full((height, width), -9999.0, np.float32)
    reproject(z, dst, src_transform=grid.affine(), src_crs=src_crs, dst_transform=transform, dst_crs=dst_crs,
              resampling=Resampling.bilinear, src_nodata=-9999.0, dst_nodata=-9999.0)
    p = out / "cesium" / "terrain_wgs84.tif"
    p.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(p, "w", driver="GTiff", width=width, height=height, count=1, dtype="float32", crs=dst_crs,
                       transform=transform, nodata=-9999.0, compress="deflate", tiled=True, blockxsize=256, blockysize=256) as d:
        d.write(dst, 1)
    return {"path": "cesium/terrain_wgs84.tif", "heights": "metres above mean sea level", "note": "tile with Cesium ion or a quantized-mesh tiler"}
