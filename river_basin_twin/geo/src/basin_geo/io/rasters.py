"""Cloud-Optimised-GeoTIFF style raster I/O (rasterio/GDAL)."""
from __future__ import annotations

from pathlib import Path

import numpy as np
import rasterio
from rasterio.crs import CRS
from rasterio.enums import Resampling

from ..grid import RasterGrid


def _profile(grid: RasterGrid, dtype, nodata):
    tiled = grid.ncols >= 256 and grid.nrows >= 256
    prof = {
        "driver": "GTiff",
        "width": grid.ncols,
        "height": grid.nrows,
        "count": 1,
        "dtype": dtype,
        "crs": CRS.from_user_input(grid.crs),
        "transform": grid.affine(),
        "compress": "deflate",
        "predictor": 3 if np.dtype(dtype).kind == "f" else 2,
        "zlevel": 6,
        "BIGTIFF": "IF_SAFER",
    }
    if tiled:
        prof.update(tiled=True, blockxsize=256, blockysize=256)
    if nodata is not None:
        prof["nodata"] = nodata
    return prof


def write_geotiff(path: str | Path, grid: RasterGrid, data: np.ndarray, nodata=None, overviews: bool = True, tags: dict | None = None):
    """Write a single-band, tiled, DEFLATE-compressed GeoTIFF with overviews."""
    arr = np.asarray(data)
    if arr.dtype == np.bool_:
        arr = arr.astype(np.uint8)
    if arr.dtype.kind == "f" and nodata is not None:
        arr = np.where(np.isfinite(arr), arr, nodata).astype(arr.dtype)
    prof = _profile(grid, arr.dtype.name, nodata)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(path, "w", **prof) as dst:
        dst.write(arr, 1)
        if tags:
            dst.update_tags(**{k: str(v) for k, v in tags.items()})
        if overviews and min(grid.shape) >= 512:
            factors = [f for f in (2, 4, 8, 16) if min(grid.shape) // f >= 128]
            resampling = Resampling.average if arr.dtype.kind == "f" else Resampling.nearest
            dst.build_overviews(factors, resampling)
            dst.update_tags(ns="rio_overview", resampling=resampling.name)


def read_geotiff(path: str | Path):
    """Return (array, RasterGrid, nodata)."""
    with rasterio.open(path) as src:
        arr = src.read(1)
        t = src.transform
        if abs(t.a + t.e) > 1e-9 * abs(t.a) or t.b or t.d:
            raise ValueError("expected a north-up raster with square cells")
        grid = RasterGrid(src.height, src.width, t.a, t.c, t.f, src.crs.to_wkt())
        return arr, grid, src.nodata
