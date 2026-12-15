"""Real-world basins: DEM ingestion, reprojection and delineation.

The same analysis back-end as the synthetic basin (``pipeline.analyse_terrain``)
runs on public DEMs, so a real basin yields the identical Basin Data Package
layout.  Phase 1 covers terrain and hydrography; climate, land cover, glacier
and soil layers of real basins are ingested from datasets (ERA5/CHIRPS, ESA
WorldCover, RGI, SoilGrids) in later phases - see the strategy document.
"""
from __future__ import annotations

import math
import urllib.request
from pathlib import Path

import numpy as np
import rasterio
from rasterio.crs import CRS
from rasterio.merge import merge
from rasterio.warp import Resampling, calculate_default_transform, reproject

from .config import PipelineConfig
from .grid import RasterGrid
from .pipeline import BasinProducts, analyse_terrain
from .routing import edge_seeds

COPERNICUS_BUCKETS = {
    "90": ("https://copernicus-dem-90m.s3.amazonaws.com", "Copernicus_DSM_COG_30_{lat}_00_{lon}_00_DEM"),
    "30": ("https://copernicus-dem-30m.s3.amazonaws.com", "Copernicus_DSM_COG_10_{lat}_00_{lon}_00_DEM"),
}


def copernicus_tile_urls(south: float, north: float, west: float, east: float, product: str = "90") -> list[str]:
    """URLs of Copernicus DEM (GLO-90 / GLO-30) 1x1 degree COG tiles covering a box.

    Copernicus DEM is a DSM (includes canopy and buildings) referenced to
    EGM2008; ESA/Airbus licence terms apply (free for most uses, attribution
    required).
    """
    base, pattern = COPERNICUS_BUCKETS[product]
    urls = []
    for lat in range(math.floor(south), math.ceil(north)):
        for lon in range(math.floor(west), math.ceil(east)):
            la = f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}"
            lo = f"{'E' if lon >= 0 else 'W'}{abs(lon):03d}"
            name = pattern.format(lat=la, lon=lo)
            urls.append(f"{base}/{name}/{name}.tif")
    return urls


def fetch(urls: list[str], cache_dir: str | Path, log=print) -> list[Path]:
    """Download files into a cache directory (skips files already present)."""
    cache = Path(cache_dir)
    cache.mkdir(parents=True, exist_ok=True)
    out = []
    for url in urls:
        dst = cache / url.rsplit("/", 1)[-1]
        if not dst.exists():
            log(f"[fetch] {url}")
            try:
                with urllib.request.urlopen(url, timeout=120) as r, open(dst.with_suffix(".part"), "wb") as fh:
                    fh.write(r.read())
                dst.with_suffix(".part").rename(dst)
            except Exception as exc:  # tiles over the ocean do not exist
                log(f"[fetch]   skipped ({exc})")
                continue
        out.append(dst)
    return out


def utm_crs_for(lon: float, lat: float) -> str:
    zone = int((lon + 180.0) // 6.0) + 1
    return f"EPSG:{(32600 if lat >= 0 else 32700) + zone}"


def load_dem(paths: list[str | Path], resolution_m: float, dst_crs: str | None = None, bounds=None, log=print):
    """Mosaic DEM tiles and reproject to a square-celled projected grid.

    ``bounds`` (west, south, east, north in degrees) optionally crops the mosaic
    before reprojection.  Returns (RasterGrid, z float64 with NaN for no-data).
    """
    srcs = [rasterio.open(p) for p in paths]
    try:
        mosaic, transform = merge(srcs, bounds=bounds, nodata=-32767.0, dtype="float32")
        src_crs = srcs[0].crs
    finally:
        for s in srcs:
            s.close()
    data = mosaic[0].astype(np.float64)
    data[data <= -32767.0] = np.nan
    h, w = data.shape
    west, north = transform.c, transform.f
    east, south = west + w * transform.a, north + h * transform.e
    if dst_crs is None:
        dst_crs = utm_crs_for(0.5 * (west + east), 0.5 * (south + north))
    dst = CRS.from_user_input(dst_crs)
    dt, dw, dh = calculate_default_transform(src_crs, dst, w, h, west, south, east, north, resolution=resolution_m)
    out = np.full((dh, dw), np.nan, dtype=np.float64)
    reproject(np.nan_to_num(data, nan=-32767.0), out, src_transform=transform, src_crs=src_crs, dst_transform=dt,
              dst_crs=dst, resampling=Resampling.bilinear, src_nodata=-32767.0, dst_nodata=np.nan)
    grid = RasterGrid(dh, dw, resolution_m, dt.c, dt.f, dst.to_string(), {"source": [str(p) for p in paths]})
    log(f"[ingest] DEM {dh}x{dw} @ {resolution_m:g} m in {dst.to_string()}")
    return grid, out


def build_real_basin(
    dem_paths: list[str | Path],
    outlet_lonlat: tuple[float, float],
    cfg: PipelineConfig,
    resolution_m: float = 90.0,
    dst_crs: str | None = None,
    bounds=None,
    sea_level_ocean: bool = False,
    snap_radius_cells: int = 8,
    log=print,
) -> BasinProducts:
    from pyproj import Transformer

    grid, z = load_dem(dem_paths, resolution_m, dst_crs, bounds, log)
    valid = np.isfinite(z)
    sea = np.zeros(z.shape, bool)
    if sea_level_ocean:
        from scipy import ndimage

        low = valid & (z <= 0.0)
        lab, _ = ndimage.label(low)
        edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
        sea = np.isin(lab, edge[edge > 0])
    seeds = edge_seeds(valid) | sea
    tr = Transformer.from_crs("EPSG:4326", grid.crs, always_xy=True)
    ox, oy = tr.transform(*outlet_lonlat)
    prod = analyse_terrain(
        grid, np.where(valid, z, np.nan), valid=valid, seeds=seeds, sea=sea, cfg=cfg, basin_id=cfg.basin_id,
        name=cfg.name, synthetic=False, outlet_xy=(ox, oy), snap_radius_cells=snap_radius_cells, log=log,
    )
    prod.report["_vertical_datum"] = "EGM2008 (Copernicus DEM)"
    ol, oa = Transformer.from_crs(grid.crs, "EPSG:4326", always_xy=True).transform(*grid.xy_flat(prod.main_outlet))
    prod.report["outlet"] = {"requested_lonlat": list(outlet_lonlat), "snapped_lonlat": [float(ol), float(oa)]}
    return prod
