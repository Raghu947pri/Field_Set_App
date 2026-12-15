"""Synthetic Reference Basin terrain from tectonic uplift and fluvial erosion.

Instead of shaping terrain with noise alone (which produces drainage networks
that violate basic geomorphic scaling laws), the synthetic basin is *grown*
with a stream-power landscape evolution model (LEM):

    dz/dt = U(x, y) - K(x, y) A^m S^n,   n = 1, m/n = 0.45

solved with the implicit O(N) scheme of Braun & Willett (2013) on a coarse
spin-up grid until near steady state, then refined on the final grid.  The
resulting river networks obey Hack's law, Horton's laws and Flint's
slope-area law by construction; ``basin_geo.morphometry`` verifies this for
every generated package.
"""
from __future__ import annotations

import time
from dataclasses import dataclass

import numpy as np
from scipy import ndimage

from . import kernels as K
from .config import PipelineConfig
from .grid import RasterGrid, local_tmerc_crs
from .noise import fractal_field, rng_for, smoothstep


@dataclass
class TectonicFields:
    uplift: np.ndarray  # m / yr
    kf: np.ndarray  # stream-power erodibility
    plain_weight: np.ndarray  # 0 = bedrock upland, 1 = alluvial plain
    sea: np.ndarray  # bool
    bathymetry: np.ndarray  # m (<= 0 at sea)
    fixed: np.ndarray  # bool, base-level cells (sea + open domain edges)
    base_level: np.ndarray  # m, elevation of fixed cells


def build_grid(cfg: PipelineConfig) -> RasterGrid:
    d = cfg.domain
    w = d.width_km * 1000.0
    h = d.height_km * 1000.0
    ncols = int(round(w / d.cell_m))
    nrows = int(round(h / d.cell_m))
    ratio = d.coarse_cell_m / d.cell_m
    if abs(ratio - round(ratio)) > 1e-9:
        raise ValueError("coarse_cell_m must be an integer multiple of cell_m")
    f = int(round(ratio))
    if ncols % f or nrows % f:
        raise ValueError("domain size must be a multiple of coarse_cell_m")
    crs = local_tmerc_crs(d.anchor_lat_deg, d.anchor_lon_deg)
    return RasterGrid(nrows, ncols, d.cell_m, -w / 2.0, h / 2.0, crs, {"synthetic": True})


def _normalised_coords(grid: RasterGrid):
    r, c = np.mgrid[0 : grid.nrows, 0 : grid.ncols]
    u = (c + 0.5) / grid.ncols  # 0 west -> 1 east
    v = 1.0 - (r + 0.5) / grid.nrows  # 0 south -> 1 north
    return u, v


def _gauss(x, x0, w):
    return np.exp(-(((x - x0) / w) ** 2))


def _edge_base(t, edge: str, u):
    """Base level (m) of an open domain edge as a function of easting."""
    if edge == "north":
        return t.edge_base_north_m * (1.0 - smoothstep(0.68, 0.84, u))
    if edge == "south":
        return t.edge_base_south_m * (1.0 - smoothstep(0.70, 0.85, u))
    return np.full(np.shape(u), t.edge_base_west_m, dtype=np.float64)


def _axis_v(t, u):
    """Normalised northing of the plain axis (west plain -> outlet gap)."""
    s = np.clip((u - 0.15) / (t.coastal_hills_u - 0.15), 0.0, 1.0)
    return t.plain_axis_v_west + (t.outlet_gap_v - t.plain_axis_v_west) * s


def tectonic_noise(cfg: PipelineConfig, cgrid: RasterGrid) -> dict[str, np.ndarray]:
    """Smooth random fields of the tectonic layout, generated on the spin-up grid.

    Generating them once at the coarse resolution (and interpolating to finer
    grids) makes every preset of a given seed share the same mountain ranges,
    coastline and drainage layout; only sub-kilometre detail differs.
    """
    shape, dx = cgrid.shape, cgrid.cellsize
    span = max(cfg.domain.width_km, cfg.domain.height_km) * 1000.0
    rng = rng_for(cfg.seed, "tectonics")
    return {
        # Long-wavelength variability along the ranges (peaks and saddles).
        "strike0": fractal_field(shape, dx, rng, beta=3.0, min_wavelength=25e3, max_wavelength=span),
        "strike1": fractal_field(shape, dx, rng, beta=3.0, min_wavelength=25e3, max_wavelength=span),
        "strike2": fractal_field(shape, dx, rng, beta=3.0, min_wavelength=25e3, max_wavelength=span),
        "litho": fractal_field(shape, dx, rng, beta=2.5, min_wavelength=8e3, max_wavelength=span / 2),
        "coast": fractal_field(shape, dx, rng, beta=3.0, min_wavelength=6e3, max_wavelength=span / 3),
    }


def tectonic_fields(
    cfg: PipelineConfig, grid: RasterGrid, noise: dict[str, np.ndarray], factor: int
) -> TectonicFields:
    """Uplift, erodibility, sea and base-level fields on ``grid``.

    ``noise`` comes from :func:`tectonic_noise` on a grid ``factor`` times
    coarser than ``grid``.
    """
    t = cfg.tectonics
    u, v = _normalised_coords(grid)
    dx = grid.cellsize
    nz = {k: (upsample(a, factor, grid.shape) if factor > 1 else a) for k, a in noise.items()}
    n_strike = [nz["strike0"], nz["strike1"], nz["strike2"]]
    n_litho = nz["litho"]
    n_coast = nz["coast"]
    if factor > 1:  # add sub-kilometre coastline irregularity on fine grids
        n_coast = n_coast + 0.35 * fractal_field(
            grid.shape, dx, rng_for(cfg.seed, f"coast-detail-{dx:.0f}"), beta=2.5,
            max_wavelength=4.0 * cfg.domain.coarse_cell_m,
        )
    a = t.along_strike_variability

    # Asymmetric range: steep foreland side, broad high hinterland behind it.
    w_n = np.where(v < t.north_range_v, t.north_range_width, t.north_range_width_hinterland)
    north = (
        t.uplift_north_mm_yr
        * _gauss(v, t.north_range_v, w_n)
        * (1.0 - smoothstep(0.60, 0.80, u))
        * np.clip(1.0 + a * n_strike[0], 0.2, None)
    )
    west = (
        t.uplift_west_mm_yr
        * _gauss(u, t.west_range_u, t.west_range_width)
        * smoothstep(0.02, 0.25, v)
        * np.clip(1.0 + a * n_strike[1], 0.5, None)
    )
    south = (
        t.uplift_south_mm_yr
        * _gauss(v, t.south_upland_v, t.south_upland_width)
        * (1.0 - smoothstep(0.66, 0.80, u))
        * np.clip(1.0 + 1.2 * a * n_strike[2], 0.1, None)
    )
    coastal = (
        t.uplift_coastal_mm_yr
        * _gauss(u, t.coastal_hills_u, t.coastal_hills_width)
        * (1.0 - _gauss(v, t.outlet_gap_v, t.outlet_gap_width))
    )
    relief_uplift = north + west + south + coastal  # mm / yr
    # Axial trough of the foreland plain (lowest uplift along the basin axis).
    d_axis = (v - _axis_v(t, u)) / 0.25
    plain_u = t.uplift_plain_mm_yr * (1.0 + t.plain_trough_strength * np.minimum(d_axis**2, 1.5))
    uplift = (relief_uplift + plain_u) * 1e-3

    rock = smoothstep(0.02, 0.10, relief_uplift)  # 1 = bedrock, 0 = alluvium
    litho = np.clip(1.0 + t.lithology_variability * n_litho, 0.5, 1.6)
    kf = np.exp(rock * np.log(t.k_rock * litho) + (1.0 - rock) * np.log(t.k_alluvium))

    # Sea: east of an irregular coastline.
    coast = t.coast_u + t.coast_irregularity * n_coast
    sea = u > coast
    # Keep only sea connected to the east edge (no inland "sea" puddles).
    lab, _ = ndimage.label(sea)
    east_labels = np.unique(lab[:, -1][lab[:, -1] > 0])
    sea = np.isin(lab, east_labels)
    d_coast = ndimage.distance_transform_edt(sea) * dx
    bathy = np.where(sea, -np.minimum(t.shelf_max_depth_m, np.maximum(t.shelf_slope * d_coast, 0.5)), 0.0)

    # Open domain edges with spatially varying base level (a high plateau
    # beyond the northern range, lowlands elsewhere).
    fixed = sea.copy()
    base = np.where(sea, bathy, np.nan)
    land = ~sea
    edges = {
        "north": (np.s_[0, :], _edge_base(t, "north", u[0, :])),
        "south": (np.s_[-1, :], _edge_base(t, "south", u[-1, :])),
        "west": (np.s_[:, 0], _edge_base(t, "west", u[:, 0])),
    }
    for sl, val in edges.values():
        m = land[sl]
        f_edge = fixed[sl]
        b_edge = base[sl]
        f_edge[m] = True
        b_edge[m] = val[m]
        fixed[sl] = f_edge
        base[sl] = b_edge
    return TectonicFields(uplift, kf, 1.0 - rock, sea, bathy, fixed, base)


def evolve(
    z: np.ndarray,
    grid: RasterGrid,
    fields: TectonicFields,
    m: float,
    dt: float,
    nsteps: int,
    s_crit: float,
    log=None,
    label: str = "",
) -> np.ndarray:
    """Run ``nsteps`` of the stream-power LEM (instant lake filling)."""
    nrows, ncols = grid.shape
    valid = np.ones(grid.size, dtype=np.bool_)
    fixed = fields.fixed.ravel()
    z = z.ravel().astype(np.float64).copy()
    z[fixed] = fields.base_level.ravel()[fixed]
    uplift = np.where(fixed, 0.0, fields.uplift.ravel())
    kf = fields.kf.ravel()
    w = np.full(grid.size, grid.cell_area)
    t0 = time.time()
    for step in range(nsteps):
        z = K.priority_flood(z, valid, fixed, nrows, ncols, True)
        rec, dist, _ = K.d8_receivers(z, valid, fixed, nrows, ncols, grid.cellsize)
        order = K.topological_order(z, valid)
        area = K.accumulate(order, rec, w)
        z_old = z.copy()
        K.stream_power_implicit(z, order, rec, dist, area, kf, m, uplift, dt, fixed)
        K.limit_slopes(z, order, rec, dist, s_crit, fixed)
        if log and (step % 20 == 0 or step == nsteps - 1):
            land = ~fixed
            rate = np.abs(z[land] - z_old[land]).mean() / dt * 1e3
            log(
                f"  {label} step {step + 1:4d}/{nsteps}: max z {z.max():7.0f} m, "
                f"mean |dz/dt| {rate:.4f} mm/yr ({time.time() - t0:.1f}s)"
            )
    return z.reshape(grid.shape)


def upsample(zc: np.ndarray, factor: int, shape) -> np.ndarray:
    """Bilinear, cell-centre aligned upsampling by an integer factor."""
    rr = (np.arange(shape[0]) + 0.5) / factor - 0.5
    cc = (np.arange(shape[1]) + 0.5) / factor - 0.5
    R, C = np.meshgrid(rr, cc, indexing="ij")
    return ndimage.map_coordinates(zc, [R, C], order=1, mode="nearest")


def compress_plain_relief(z, grid, fields, keep_fraction, valid=None):
    """Reduce local (interfluve) relief on the alluvial plain.

    Stream-power steady state over-predicts interfluve relief in depositional
    lowlands.  Heights above the nearest drainage line are scaled by a factor
    that blends from 1 (bedrock) to ``keep_fraction`` (plain).  The transform
    is monotonic along flow paths, so drainage directions are preserved.
    """
    from .routing import condition_and_route

    land = ~fields.sea if valid is None else valid
    fr = condition_and_route(grid, z, valid=np.ones(grid.shape, bool), seeds=fields.fixed)
    stream = (fr.area >= 2e6).ravel() | fields.fixed.ravel()
    zd = K.propagate_values_down(fr.order, fr.rec, fr.filled.ravel(), stream).reshape(grid.shape)
    factor = 1.0 - fields.plain_weight * (1.0 - keep_fraction)
    hand = np.maximum(fr.filled - zd, 0.0)
    out = np.where(land & np.isfinite(zd), zd + factor * hand, z)
    return out


def initial_surface(cfg: PipelineConfig, grid: RasterGrid) -> np.ndarray:
    """Starting topography for the spin-up.

    Interior: gentle seaward tilt plus the axial trough, so early drainage
    organises towards the outlet gap.  Outer flanks (between each open domain
    edge and the crest zone of the adjacent range): an apron sloping *towards*
    the edge from just above its base level, so drainage beyond the main
    divides exits through the nearest edge instead of running along it.
    """
    t = cfg.tectonics
    u, v = _normalised_coords(grid)
    W = cfg.domain.width_km * 1000.0
    H = cfg.domain.height_km * 1000.0
    z0 = (
        30.0 * (1.0 - u)
        + 40.0 * np.minimum(((v - _axis_v(t, u)) / 0.25) ** 2, 1.5)
        + 3.0 * fractal_field(grid.shape, grid.cellsize, rng_for(cfg.seed, "initial-surface"), beta=2.0)
    )
    gradient = 5e-3  # 5 m / km towards the edge
    aprons = (
        (_edge_base(t, "north", u), (1.0 - v) * H, (1.0 - t.north_range_v) * H),
        (_edge_base(t, "west", u), u * W, t.west_range_u * W),
        (_edge_base(t, "south", u), v * H, t.south_upland_v * H),
    )
    for base, dist, reach in aprons:
        apron = base + 1.0 + gradient * dist
        z0 = np.where((dist < reach) & (apron > z0), apron, z0)
    return z0


def synthesize_terrain(cfg: PipelineConfig, log=print):
    """Grow the synthetic terrain.  Returns (grid, z, fine TectonicFields)."""
    grid = build_grid(cfg)
    t = cfg.tectonics
    factor = int(round(cfg.domain.coarse_cell_m / cfg.domain.cell_m))
    cgrid = RasterGrid(
        grid.nrows // factor, grid.ncols // factor, cfg.domain.coarse_cell_m, grid.x0, grid.y0, grid.crs
    )
    noise = tectonic_noise(cfg, cgrid)
    cfields = tectonic_fields(cfg, cgrid, noise, 1)
    fields = tectonic_fields(cfg, grid, noise, factor)
    log(f"[terrain] spin-up LEM on {cgrid.nrows}x{cgrid.ncols} grid @ {cgrid.cellsize:.0f} m")
    z0 = initial_surface(cfg, cgrid)
    zc = evolve(z0, cgrid, cfields, t.m, t.coarse_dt_yr, t.coarse_steps, t.critical_slope, log, "spin-up")

    log(f"[terrain] refinement LEM on {grid.nrows}x{grid.ncols} grid @ {grid.cellsize:.0f} m")
    zf = upsample(zc, factor, grid.shape)
    win = 3
    relief = ndimage.maximum_filter(zc, win) - ndimage.minimum_filter(zc, win)
    relief_f = upsample(relief, factor, grid.shape)
    detail = fractal_field(
        grid.shape, grid.cellsize, rng_for(cfg.seed, f"detail-{grid.cellsize:.0f}"), beta=2.2,
        max_wavelength=3.0 * cfg.domain.coarse_cell_m,
    )
    zf = zf + t.fine_detail_relief_frac * relief_f * detail
    z = evolve(zf, grid, fields, t.m, t.fine_dt_yr, t.fine_steps, t.critical_slope, log, "refine")
    z = compress_plain_relief(z, grid, fields, t.plain_relief_compression)
    z = np.where(fields.sea, fields.bathymetry, z)
    return grid, z, fields
