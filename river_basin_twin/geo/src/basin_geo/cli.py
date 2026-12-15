"""Command-line interface: ``basin-geo build | ingest | presets``."""
from __future__ import annotations

import argparse
import json
import sys
import time

from .config import PRESETS, PipelineConfig, preset


def _log(msg: str):
    print(msg, flush=True)


def cmd_build(a):
    cfg = PipelineConfig.from_toml(a.config) if a.config else preset(a.preset)
    if a.seed is not None:
        cfg.seed = a.seed
    if a.cell_m is not None:
        cfg.domain.cell_m = a.cell_m
    from .io.package import write_package
    from .pipeline import build_synthetic_basin

    t = time.time()
    prod = build_synthetic_basin(cfg, log=_log)
    m = write_package(prod, a.out, ue5=not a.no_ue5, cesium=a.cesium, quicklooks=not a.no_quicklook, log=_log)
    _summary(prod, m, t)


def cmd_ingest(a):
    from .ingest import build_real_basin, copernicus_tile_urls, fetch
    from .io.package import write_package

    cfg = PipelineConfig.from_toml(a.config) if a.config else PipelineConfig()
    cfg.basin_id, cfg.name = a.basin_id, a.name
    cfg.hydrography.stream_threshold_km2 = a.stream_km2
    dems = list(a.dem or [])
    if a.copernicus:
        w, s, e, n = a.copernicus
        dems += [str(p) for p in fetch(copernicus_tile_urls(s, n, w, e, a.copernicus_product), a.cache, _log)]
    if not dems:
        sys.exit("no DEM given (use --dem and/or --copernicus W S E N)")
    t = time.time()
    prod = build_real_basin(dems, (a.outlet[0], a.outlet[1]), cfg, resolution_m=a.resolution, dst_crs=a.crs,
                            bounds=tuple(a.crop) if a.crop else None, sea_level_ocean=a.ocean, log=_log)
    m = write_package(prod, a.out, ue5=not a.no_ue5, cesium=a.cesium, quicklooks=not a.no_quicklook, log=_log)
    _summary(prod, m, t)


def cmd_to_postgis(a):
    from pathlib import Path

    from .io.postgis import package_to_sql

    sql = package_to_sql(a.package, a.storage_uri)
    Path(a.out).write_text(sql)
    print(f"wrote {a.out} ({len(sql) / 1e6:.1f} MB, {sql.count(chr(10))} statements)")


def _summary(prod, manifest, t0):
    r = prod.report
    print(json.dumps({
        "package": manifest["package_id"][:16],
        "basin_area_km2": round(r["basin"]["area_km2"], 1),
        "main_stem_km": round(r["main_stem"]["length_km"], 1),
        "checks": {c["metric"]: c["pass"] for c in r.get("checks", [])},
        "elapsed_s": round(time.time() - t0, 1),
    }, indent=1))


def main(argv=None):
    ap = argparse.ArgumentParser(prog="basin-geo", description="River Basin Digital Twin - geographic modelling pipeline (Phase 1)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build", help="grow and export a Synthetic Reference Basin")
    b.add_argument("--preset", default="srb01", choices=sorted(PRESETS))
    b.add_argument("--config", help="TOML file overriding preset parameters")
    b.add_argument("--seed", type=int)
    b.add_argument("--cell-m", type=float, dest="cell_m")
    b.add_argument("--out", required=True)
    b.add_argument("--cesium", action="store_true", help="also export a WGS84 terrain GeoTIFF for Cesium tiling")
    b.add_argument("--no-ue5", action="store_true")
    b.add_argument("--no-quicklook", action="store_true")
    b.set_defaults(func=cmd_build)

    g = sub.add_parser("ingest", help="delineate a real basin from DEM tiles")
    g.add_argument("--dem", nargs="*", help="local DEM GeoTIFF(s)")
    g.add_argument("--copernicus", nargs=4, type=float, metavar=("W", "S", "E", "N"), help="download Copernicus DEM tiles for this box")
    g.add_argument("--copernicus-product", default="90", choices=["90", "30"])
    g.add_argument("--cache", default=".dem-cache")
    g.add_argument("--crop", nargs=4, type=float, metavar=("W", "S", "E", "N"), help="crop the mosaic (degrees)")
    g.add_argument("--outlet", nargs=2, type=float, metavar=("LON", "LAT"), required=True)
    g.add_argument("--resolution", type=float, default=90.0)
    g.add_argument("--crs", help="target projected CRS (default: UTM zone of the DEM centre)")
    g.add_argument("--stream-km2", type=float, default=5.0)
    g.add_argument("--ocean", action="store_true", help="treat edge-connected land <= 0 m as ocean")
    g.add_argument("--basin-id", default="real01")
    g.add_argument("--name", default="Real basin")
    g.add_argument("--config")
    g.add_argument("--out", required=True)
    g.add_argument("--cesium", action="store_true")
    g.add_argument("--no-ue5", action="store_true")
    g.add_argument("--no-quicklook", action="store_true")
    g.set_defaults(func=cmd_ingest)

    q = sub.add_parser("to-postgis", help="write SQL that loads a package into the PostGIS schema")
    q.add_argument("package")
    q.add_argument("--out", required=True, help="output .sql file")
    q.add_argument("--storage-uri", help="object-store URI of the package (default: local path)")
    q.set_defaults(func=cmd_to_postgis)

    p = sub.add_parser("presets", help="list presets")
    p.set_defaults(func=lambda a: print("\n".join(sorted(PRESETS))))
    a = ap.parse_args(argv)
    a.func(a)


if __name__ == "__main__":
    main()
