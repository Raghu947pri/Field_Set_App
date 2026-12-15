"""Hydrological conditioning and D8 flow routing on a RasterGrid."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy import ndimage

from . import kernels as K
from .grid import RasterGrid


def edge_seeds(valid: np.ndarray) -> np.ndarray:
    """Valid cells on the grid border or touching NoData (where water can exit)."""
    border = np.zeros_like(valid)
    border[0, :] = border[-1, :] = border[:, 0] = border[:, -1] = True
    touches_nodata = ndimage.binary_dilation(~valid, structure=np.ones((3, 3), bool))
    return valid & (border | touches_nodata)


@dataclass
class FlowRouting:
    """Result of conditioning + D8 routing.  1-D arrays are flattened row-major."""

    grid: RasterGrid
    z: np.ndarray  # 2-D input elevations (m)
    filled: np.ndarray  # 2-D Priority-Flood+epsilon routing surface (float64!)
    valid: np.ndarray  # 2-D bool
    seeds: np.ndarray  # 2-D bool, outlets of the domain
    rec: np.ndarray  # 1-D receiver index
    dist: np.ndarray  # 1-D distance to receiver (m)
    d8: np.ndarray  # 2-D ESRI D8 code (0 = outlet / nodata)
    order: np.ndarray  # 1-D topological order, downstream first
    area: np.ndarray  # 2-D upstream drainage area (m^2), including the cell

    @property
    def shape(self):
        return self.grid.shape

    def area_km2(self) -> np.ndarray:
        return self.area / 1e6

    def accumulate(self, weights2d: np.ndarray) -> np.ndarray:
        w = np.where(self.valid, weights2d, 0.0).astype(np.float64).ravel()
        return K.accumulate(self.order, self.rec, w).reshape(self.shape)

    def upstream_mask(self, outlet_idx: int) -> np.ndarray:
        """All cells whose flow path passes through ``outlet_idx`` (2-D bool)."""
        lab = np.full(self.grid.size, -1, dtype=np.int64)
        lab[outlet_idx] = 1
        # Cells downstream of / beside the outlet must not inherit its label:
        # stop propagation at seeds by giving them label 0.
        seeds = self.seeds.ravel() & (np.arange(self.grid.size) != outlet_idx)
        lab[seeds] = 0
        # Make the outlet itself terminal for the propagation.
        rec = self.rec.copy()
        rec[outlet_idx] = outlet_idx
        out = K.propagate_labels_down(self.order, rec, lab)
        return (out == 1).reshape(self.shape)

    def snap_outlet(self, row: int, col: int, radius_cells: int = 5) -> int:
        """Snap a pour point to the max-drainage-area cell within a radius."""
        r0, r1 = max(0, row - radius_cells), min(self.grid.nrows, row + radius_cells + 1)
        c0, c1 = max(0, col - radius_cells), min(self.grid.ncols, col + radius_cells + 1)
        win = np.where(self.valid[r0:r1, c0:c1], self.area[r0:r1, c0:c1], -1.0)
        rr, cc = np.unravel_index(int(np.argmax(win)), win.shape)
        return int((r0 + rr) * self.grid.ncols + (c0 + cc))


def condition_and_route(
    grid: RasterGrid,
    z: np.ndarray,
    valid: np.ndarray | None = None,
    seeds: np.ndarray | None = None,
) -> FlowRouting:
    """Priority-Flood+epsilon conditioning followed by D8 routing.

    The conditioned surface keeps float64 precision: the epsilon gradients
    across filled flats are below float32 resolution, so downstream tools must
    use the exported D8 grid rather than re-deriving directions from a float32
    DEM.
    """
    z = np.asarray(z, dtype=np.float64)
    if valid is None:
        valid = np.isfinite(z)
    if seeds is None:
        seeds = edge_seeds(valid)
    seeds = seeds & valid
    nrows, ncols = grid.shape
    zf = K.priority_flood(
        np.where(valid, z, 0.0).ravel(), valid.ravel(), seeds.ravel(), nrows, ncols, True
    )
    rec, dist, code = K.d8_receivers(zf, valid.ravel(), seeds.ravel(), nrows, ncols, grid.cellsize)
    order = K.topological_order(zf, valid.ravel())
    w = np.where(valid.ravel(), grid.cell_area, 0.0)
    area = K.accumulate(order, rec, w)
    filled = np.where(valid, zf.reshape(grid.shape), np.nan)
    return FlowRouting(
        grid=grid,
        z=np.where(valid, z, np.nan),
        filled=filled,
        valid=valid,
        seeds=seeds,
        rec=rec,
        dist=dist,
        d8=code.reshape(grid.shape),
        order=order,
        area=area.reshape(grid.shape),
    )


@dataclass
class Depressions:
    """Closed depressions of a surface (natural lakes when water-filled)."""

    labels: np.ndarray  # 2-D int, 0 = none, 1..n = depression id
    level: np.ndarray  # 1-D spill (water-surface) elevation per id (index 0 unused)
    depth: np.ndarray  # 2-D water depth if filled to spill level (m)


def find_depressions(
    grid: RasterGrid,
    z: np.ndarray,
    valid: np.ndarray,
    seeds: np.ndarray,
    min_depth_m: float = 1.0,
    min_area_m2: float = 0.0,
) -> Depressions:
    """Identify depressions with classic (flat) Priority-Flood filling."""
    nrows, ncols = grid.shape
    zf = K.priority_flood(
        np.where(valid, z, 0.0).ravel(), valid.ravel(), seeds.ravel(), nrows, ncols, False
    ).reshape(grid.shape)
    depth = np.where(valid, zf - z, 0.0)
    wet = depth > 1e-6
    lab, n = ndimage.label(wet, structure=np.ones((3, 3), bool))
    if n == 0:
        return Depressions(np.zeros(grid.shape, np.int32), np.zeros(1), np.zeros(grid.shape))
    idx = np.arange(1, n + 1)
    maxd = ndimage.maximum(depth, lab, idx)
    cnt = ndimage.sum(np.ones_like(depth), lab, idx)
    keep = (maxd >= min_depth_m) & (cnt * grid.cell_area >= min_area_m2)
    remap = np.zeros(n + 1, dtype=np.int32)
    remap[idx[keep]] = np.arange(1, keep.sum() + 1, dtype=np.int32)
    labels = remap[lab]
    level = np.zeros(keep.sum() + 1)
    if keep.any():
        level[1:] = ndimage.maximum(zf, labels, np.arange(1, keep.sum() + 1))
    depth = np.where(labels > 0, depth, 0.0)
    return Depressions(labels=labels, level=level, depth=depth)
