"""Landforms the stream-power model does not produce on its own.

* Alluvial floodplains (valley flats) along large lowland rivers.
* Natural lakes: an overdeepened, moraine-dammed piedmont lake and cirque tarns.
* A river-dominated delta lobe and prodelta at the trunk-river mouth.

Each operation edits the elevation surface geometrically, then lets
hydrological conditioning decide what holds water: lake levels are the spill
elevations found by Priority-Flood, never prescribed.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy import ndimage

from .config import LandformConfig
from .grid import RasterGrid
from .noise import rng_for
from .routing import FlowRouting, condition_and_route


def bankfull_geometry(area_km2, lf: LandformConfig):
    """Downstream hydraulic geometry (Leopold & Maddock, 1953).

    Q_bf = kq A^bq [m3/s],  W = aw Q^bw [m],  D = ad Q^bd [m].
    Regional coefficients are placeholders until Phase 3 hydrology provides
    the bankfull (~1.5-yr) discharge of every reach.
    """
    a = np.maximum(np.asarray(area_km2, dtype=np.float64), 0.0)
    q = lf.bankfull_kq * a**lf.bankfull_bq
    w = lf.width_aw * q**lf.width_bw
    d = lf.depth_ad * q**lf.depth_bd
    return q, w, d


def _route(grid: RasterGrid, z: np.ndarray, fixed: np.ndarray) -> FlowRouting:
    return condition_and_route(grid, z, valid=np.ones(grid.shape, bool), seeds=fixed)


def shape_floodplains(grid, z, sea, fixed, lf: LandformConfig):
    """Cut flat valley floors (floodplains) along large lowland rivers.

    Floodplain width scales with bankfull width (``floodplain_width_factor``);
    the floor rises gently away from the channel and is bounded by bluffs.
    Returns (new z, floodplain mask).
    """
    fr = _route(grid, z, fixed)
    akm2 = fr.area / 1e6
    big = (akm2 >= lf.floodplain_min_area_km2) & (fr.filled < lf.floodplain_max_elev_m) & ~sea
    if not big.any():
        return z, np.zeros(grid.shape, bool)
    dist, (ir, ic) = ndimage.distance_transform_edt(~big, return_indices=True)
    dist = dist * grid.cellsize
    _, width, _ = bankfull_geometry(akm2[ir, ic], lf)
    half = 0.5 * lf.floodplain_width_factor * width
    z_fp = fr.filled[ir, ic] + lf.floodplain_lateral_gradient * dist
    cut = z - z_fp
    mask = (dist <= half) & (cut > 0.0) & (cut < lf.floodplain_max_cut_m) & ~sea
    mask |= big
    return np.where(mask & ~big, z_fp, z), mask


def _trace_main_stem_up(fr: FlowRouting, start: int, max_len_m: float, min_area_m2: float = 0.0):
    """Cells upstream of ``start`` following the largest donor; with distances."""
    n = fr.grid.size
    area = fr.area.ravel()
    donors_best = np.full(n, -1, dtype=np.int64)
    best_area = np.zeros(n)
    idx = np.flatnonzero(fr.rec != np.arange(n))
    r = fr.rec[idx]
    a = area[idx]
    o = np.argsort(a, kind="stable")  # ascending: later writes win -> largest donor
    donors_best[r[o]] = idx[o]
    best_area[r[o]] = a[o]
    path, dists = [start], [0.0]
    while True:
        nxt = donors_best[path[-1]]
        if nxt < 0 or area[nxt] < min_area_m2:
            break
        d = dists[-1] + fr.dist[nxt]
        if d > max_len_m:
            break
        path.append(int(nxt))
        dists.append(d)
    return np.array(path), np.array(dists)


@dataclass
class LakeSite:
    kind: str  # "piedmont" or "tarn"
    row: int
    col: int
    note: str = ""


def carve_lakes(grid, z, sea, fixed, plain_weight, lf: LandformConfig, seed: int):
    """Carve natural lake basins; Priority-Flood later fills them to their sill.

    Piedmont lake: a glacially overdeepened trough at the mountain front, dammed
    by its own sill (e.g. the Italian / Swiss pre-Alpine lakes).
    Tarns: small cirque-floor basins high in the ranges.
    """
    from .network import drainage_basins

    rng = rng_for(seed, "lakes")
    fr = _route(grid, z, fixed)
    z = z.copy()
    sites: list[LakeSite] = []
    akm2 = fr.area / 1e6
    nrows, ncols = grid.shape
    v = 1.0 - (np.arange(nrows)[:, None] + 0.5) / nrows * np.ones((1, ncols))
    basins, _, _ = drainage_basins(fr, ~sea)
    main = basins == 1  # lakes belong to the basin being modelled

    # --- piedmont lake(s) on large tributaries leaving the northern range ----
    trunk_like = akm2 > 0.25 * akm2[~sea].max()
    d_trunk = ndimage.distance_transform_edt(~trunk_like) * grid.cellsize
    cand = (
        (akm2 >= 600.0)
        & (akm2 <= 12000.0)
        & (plain_weight > 0.02)
        & (plain_weight < 0.5)
        & (v > 0.5)
        & (d_trunk > 25e3)
        & main
    )
    taken = np.zeros(grid.shape, bool)
    for _ in range(lf.piedmont_lakes):
        c = cand & ~taken
        if not c.any():
            break
        outlet = int(np.argmax(np.where(c, akm2, -1.0)))
        path, s = _trace_main_stem_up(fr, outlet, lf.piedmont_lake_length_km * 1e3)
        if path.size < 4:
            taken.flat[outlet] = True
            continue
        L = s[-1]
        mask = np.zeros(grid.size, bool)
        mask[path] = True
        r_dist, (ir, ic) = ndimage.distance_transform_edt(~mask.reshape(grid.shape), return_indices=True)
        r_dist *= grid.cellsize
        s_of = np.zeros(grid.size)
        s_of[path] = s
        s_near = s_of[ir * ncols + ic]
        w = lf.piedmont_lake_halfwidth_km * 1e3
        within = (r_dist < w) & ~sea
        along = np.sin(np.pi * np.clip(s_near / L, 0.0, 1.0)) ** 0.6
        across = np.cos(0.5 * np.pi * np.clip(r_dist / w, 0.0, 1.0)) ** 2
        z = np.where(within, z - lf.piedmont_lake_depth_m * along * across, z)
        orow, ocol = divmod(outlet, ncols)
        sites.append(LakeSite("piedmont", orow, ocol, f"carved {L / 1e3:.1f} km upstream"))
        taken |= ndimage.binary_dilation(mask.reshape(grid.shape), iterations=int(60e3 / grid.cellsize))

    # --- tarns: rock- or moraine-dammed basins high in the ranges ------------
    # The site cell is the sill; cells upstream of it within the tarn radius
    # are lowered below the sill so the basin always closes.
    land = ~sea
    zl = z[land & main]
    hi_lo, hi_hi = np.percentile(zl, [97.0, 99.7])
    gy, gx = np.gradient(z, grid.cellsize)
    slope = np.hypot(gx, gy)
    cand = main & (z > hi_lo) & (z < hi_hi) & (slope < 0.5) & (akm2 > 0.3) & (akm2 < 15.0)
    cells = np.flatnonzero(cand)
    rng.shuffle(cells)
    chosen: list[int] = []
    min_sep = max(8e3, 6 * lf.tarn_radius_m)
    for i in cells:
        if len(chosen) >= lf.tarns:
            break
        r, c = divmod(int(i), ncols)
        if all((r - r2) ** 2 + (c - c2) ** 2 >= (min_sep / grid.cellsize) ** 2 for r2, c2 in (divmod(j, ncols) for j in chosen)):
            chosen.append(int(i))
    rad_cells = int(np.ceil(lf.tarn_radius_m / grid.cellsize))
    for i in chosen:
        r, c = divmod(i, ncols)
        up = fr.upstream_mask(i)
        r0, r1 = max(0, r - rad_cells), min(nrows, r + rad_cells + 1)
        c0, c1 = max(0, c - rad_cells), min(ncols, c + rad_cells + 1)
        rr, cc = np.mgrid[r0:r1, c0:c1]
        rad = np.hypot(rr - r, cc - c) * grid.cellsize
        region = up[r0:r1, c0:c1] & (rad <= lf.tarn_radius_m) & ~((rr == r) & (cc == c))
        if not region.any():
            continue
        floor = z[r, c] - lf.tarn_depth_m * (1.0 - (rad / lf.tarn_radius_m) ** 2) - 0.5
        win = z[r0:r1, c0:c1]
        z[r0:r1, c0:c1] = np.where(region, np.minimum(win, floor), win)
        sites.append(LakeSite("tarn", r, c))
    return z, sites


@dataclass
class DeltaInfo:
    apex_rc: tuple[int, int]
    mouth_rc: tuple[int, int]
    radius_m: float
    direction_deg: float  # bearing of the delta axis, counter-clockwise from east
    mask: np.ndarray = field(repr=False)  # delta plain (land)


def build_delta(grid, z, sea, fixed, lf: LandformConfig, seed: int):
    """Build a lobate delta plain and prodelta where the trunk meets the sea.

    Returns (z, sea, fixed, DeltaInfo).  The delta plain grades from the river
    elevation at the apex to ~0.3 m at an irregular (lobate) delta front, then
    the prodelta dips seaward more steeply than the shelf.
    """
    rng = rng_for(seed, "delta")
    fr = _route(grid, z, fixed)
    nrows, ncols = grid.shape
    area = fr.area.ravel()
    seas = np.flatnonzero(sea.ravel())
    sink = seas[np.argmax(area[seas])]
    donors = np.flatnonzero((fr.rec == sink) & ~sea.ravel())
    mouth = int(donors[np.argmax(area[donors])])
    path, s = _trace_main_stem_up(fr, mouth, lf.delta_apex_upstream_km * 1e3)
    apex = int(path[-1])
    ar, ac = divmod(apex, ncols)
    mr, mc = divmod(mouth, ncols)
    # Delta axis: mean of the apex->mouth direction and due east (seaward).
    d_mouth = np.arctan2(-(mr - ar), mc - ac)
    theta0 = float(np.arctan2(np.sin(d_mouth), np.cos(d_mouth) + 1.0)) if (mc != ac or mr != ar) else 0.0
    z_apex = max(float(fr.filled.flat[apex]), 0.6)

    rr, cc = np.mgrid[0:nrows, 0:ncols]
    dx = (cc - ac) * grid.cellsize
    dy = -(rr - ar) * grid.cellsize
    r = np.hypot(dx, dy)
    th = np.arctan2(dy, dx)
    dth = np.angle(np.exp(1j * (th - theta0)))
    half = np.radians(lf.delta_half_angle_deg)
    # Lobate front: radius varies with angle (a few random harmonics).
    R = lf.delta_radius_km * 1e3
    lobes = np.zeros_like(r)
    for k in (2, 3, 4, 6, 9, 13):
        lobes += rng.normal(0.0, 0.22 / np.sqrt(k)) * np.cos(k * dth + rng.uniform(0, 2 * np.pi))
    lobes = np.clip(lobes, -0.45, 0.45)
    taper = np.cos(0.5 * np.pi * np.clip(np.abs(dth) / half, 0.0, 1.0)) ** 0.5
    r_front = R * taper * (1.0 + lobes)
    in_fan = (np.abs(dth) < half) & (r < r_front)
    rel = np.clip(r / np.maximum(r_front, 1.0), 0.0, 1.0)
    z_plain = 0.3 + (z_apex - 0.3) * (1.0 - rel) ** 1.5

    z = z.copy()
    lowland = ~sea & (z < z_apex + 4.0)
    newland = in_fan & sea
    z = np.where(in_fan & lowland, np.minimum(z, z_plain), z)
    z = np.where(newland, z_plain, z)
    # Prodelta: steeper than the shelf, 12 km wide band beyond the front.
    pro = (np.abs(dth) < half * 1.1) & (r >= r_front) & (r < r_front + 12e3) & sea & ~newland
    z = np.where(pro, np.maximum(z, -(r - r_front) * 4e-3 - 0.5), z)

    sea_new = sea & ~newland
    fixed_new = (fixed & ~newland) | sea_new
    delta_mask = in_fan & ~sea_new
    info = DeltaInfo((ar, ac), (mr, mc), R, float(np.degrees(theta0)), delta_mask)
    return z, sea_new, fixed_new, info
