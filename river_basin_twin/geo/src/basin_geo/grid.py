"""Georeferenced raster grid shared by every pipeline stage.

Every product in a Basin Data Package lives on one square-celled grid in a
projected CRS (metres).  Geographic DEMs are reprojected onto such a grid at
ingestion (see ``basin_geo.ingest``), so distances, areas and slopes are always
computed in metres.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np


@dataclass(frozen=True)
class RasterGrid:
    nrows: int
    ncols: int
    cellsize: float  # metres, square cells
    x0: float  # x of the west edge (CRS units)
    y0: float  # y of the north edge (CRS units)
    crs: str  # anything pyproj/rasterio understand: WKT, PROJ string, "EPSG:xxxx"
    meta: dict = field(default_factory=dict, compare=False)

    @property
    def shape(self) -> tuple[int, int]:
        return (self.nrows, self.ncols)

    @property
    def size(self) -> int:
        return self.nrows * self.ncols

    @property
    def cell_area(self) -> float:
        return self.cellsize * self.cellsize

    @property
    def transform(self) -> tuple[float, float, float, float, float, float]:
        """GDAL/affine-style coefficients (a, b, c, d, e, f)."""
        return (self.cellsize, 0.0, self.x0, 0.0, -self.cellsize, self.y0)

    @property
    def bounds(self) -> tuple[float, float, float, float]:
        """(west, south, east, north)."""
        return (
            self.x0,
            self.y0 - self.nrows * self.cellsize,
            self.x0 + self.ncols * self.cellsize,
            self.y0,
        )

    def affine(self):
        from affine import Affine

        return Affine(*self.transform)

    def xy(self, rows, cols):
        """Cell-centre coordinates of (row, col) arrays."""
        rows = np.asarray(rows)
        cols = np.asarray(cols)
        x = self.x0 + (cols + 0.5) * self.cellsize
        y = self.y0 - (rows + 0.5) * self.cellsize
        return x, y

    def xy_flat(self, idx):
        idx = np.asarray(idx)
        return self.xy(idx // self.ncols, idx % self.ncols)

    def rowcol(self, x, y):
        col = np.floor((np.asarray(x) - self.x0) / self.cellsize).astype(np.int64)
        row = np.floor((self.y0 - np.asarray(y)) / self.cellsize).astype(np.int64)
        return row, col

    def coords(self):
        """1-D arrays of cell-centre x (per column) and y (per row)."""
        x = self.x0 + (np.arange(self.ncols) + 0.5) * self.cellsize
        y = self.y0 - (np.arange(self.nrows) + 0.5) * self.cellsize
        return x, y

    def with_cellsize(self, cellsize: float) -> "RasterGrid":
        """Same extent, different resolution (extent must divide evenly)."""
        w = self.ncols * self.cellsize
        h = self.nrows * self.cellsize
        ncols = int(round(w / cellsize))
        nrows = int(round(h / cellsize))
        if abs(ncols * cellsize - w) > 1e-6 or abs(nrows * cellsize - h) > 1e-6:
            raise ValueError("extent is not a multiple of the new cell size")
        return RasterGrid(nrows, ncols, cellsize, self.x0, self.y0, self.crs, dict(self.meta))

    def subgrid(self, r0: int, r1: int, c0: int, c1: int) -> "RasterGrid":
        """Grid for the window rows [r0, r1), cols [c0, c1)."""
        return RasterGrid(
            r1 - r0,
            c1 - c0,
            self.cellsize,
            self.x0 + c0 * self.cellsize,
            self.y0 - r0 * self.cellsize,
            self.crs,
            dict(self.meta),
        )

    def to_dict(self) -> dict:
        return {
            "nrows": self.nrows,
            "ncols": self.ncols,
            "cellsize_m": self.cellsize,
            "x0": self.x0,
            "y0": self.y0,
            "transform": list(self.transform),
            "bounds": list(self.bounds),
            "crs": self.crs,
        }


def local_tmerc_crs(lat0: float, lon0: float) -> str:
    """Transverse Mercator centred on the basin (WGS84 datum, metres).

    Scale error stays below ~0.05 % within 200 km of the central meridian,
    which is adequate for basin-scale hydrology and hydraulics.
    """
    return (
        f"+proj=tmerc +lat_0={lat0:.6f} +lon_0={lon0:.6f} +k=1 "
        "+x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs +type=crs"
    )
