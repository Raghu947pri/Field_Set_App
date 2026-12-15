"""Settlement and industrial-zone siting for synthetic basins.

Towns are placed where real ones historically grew: flat ground just above
the flood level of a large river, at confluences, at the mountain front and
at the head of the delta/coast.  Populations follow a rank-size (Zipf)
distribution; built-up footprints grow outward over the most suitable
neighbouring cells; industry sits on the downstream edge of large cities,
where it is most consequential for water quality.
"""
from __future__ import annotations

import heapq

import numpy as np
from scipy import ndimage

from .config import SettlementConfig
from .noise import fractal_field, rng_for, smoothstep

_PREFIX = ["Al", "Bel", "Cor", "Dun", "Esk", "Fen", "Gal", "Har", "Ivel", "Kel", "Lor", "Mar", "Nor", "Orr",
           "Pel", "Ros", "Sel", "Tor", "Ul", "Ver", "Wen", "Yar", "Brae", "Cal", "Dar", "Hal", "Mel", "Tal"]
_INLAND = ["ford", "mere", "holm", "stead", "wick", "bury", "dale", "gate", "field", "ton", "bridge", "ham"]
_COASTAL = ["haven", "mouth", "port", "sands"]


def _names(n: int, coastal: list[bool], rng) -> list[str]:
    out, used = [], set()
    for i in range(n):
        for _ in range(200):
            name = rng.choice(_PREFIX) + rng.choice(_COASTAL if coastal[i] else _INLAND)
            if name not in used:
                break
        used.add(name)
        out.append(name)
    return out


def suitability(*, z, slope, hand, river_dist_m, river_area_km2, confluence_dist_m, coast_dist_m, excluded):
    deg = np.degrees(np.arctan(slope))
    flat = np.exp(-deg / 1.5)
    flood_safe = smoothstep(2.0, 6.0, hand) * (1.0 - smoothstep(40.0, 150.0, hand))
    water = np.exp(-river_dist_m / 4000.0) * smoothstep(1.5, 4.5, np.log10(np.maximum(river_area_km2, 1.0)))
    conf = np.exp(-confluence_dist_m / 6000.0)
    coast = np.exp(-coast_dist_m / 8000.0)
    elev = np.exp(-np.maximum(z, 0.0) / 1200.0)
    s = flat * flood_safe * elev * (0.45 * water + 0.30 * conf + 0.15 * coast + 0.05)
    return np.where(excluded, 0.0, s)


def _grow(score: np.ndarray, start: tuple[int, int], ncells: int, blocked: np.ndarray, compactness: float = 1.0) -> np.ndarray:
    """Grow a region of ``ncells`` cells from ``start``, preferring suitable cells.

    Priority = suitability - compactness * smax * (distance / expected radius),
    which keeps footprints roughly compact while letting them follow
    favourable terrain (real towns spread along valleys, not across hills).
    """
    nrows, ncols = score.shape
    region = np.zeros(score.shape, bool)
    seen = np.zeros(score.shape, bool)
    r_exp = max(1.0, np.sqrt(ncells / np.pi))
    smax = float(np.max(score)) if np.max(score) > 0 else 1.0

    def prio(r, c):
        d = np.hypot(r - start[0], c - start[1]) / r_exp
        return -(score[r, c] - compactness * smax * d)

    heap = [(prio(*start), start)]
    seen[start] = True
    count = 0
    while heap and count < ncells:
        _, (r, c) = heapq.heappop(heap)
        if blocked[r, c]:
            continue
        region[r, c] = True
        count += 1
        for dr, dc in ((0, 1), (1, 0), (0, -1), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            rr, cc = r + dr, c + dc
            if 0 <= rr < nrows and 0 <= cc < ncols and not seen[rr, cc]:
                seen[rr, cc] = True
                heapq.heappush(heap, (prio(rr, cc), (rr, cc)))
    return region


def place_settlements(
    *, seed, grid, z, slope, hand, river_mask, river_area_km2, confluence_mask, sea, excluded, downstream_rec,
    cfg: SettlementConfig,
):
    rng = rng_for(seed, "settlements")
    cs = grid.cellsize
    river_dist, (ir, ic) = ndimage.distance_transform_edt(~river_mask, return_indices=True)
    river_dist = river_dist * cs
    near_area = river_area_km2[ir, ic]
    conf_dist = ndimage.distance_transform_edt(~confluence_mask) * cs if confluence_mask.any() else np.full(z.shape, 1e9)
    coast_dist = ndimage.distance_transform_edt(~sea) * cs
    s = suitability(
        z=z, slope=slope, hand=hand, river_dist_m=river_dist, river_area_km2=near_area,
        confluence_dist_m=conf_dist, coast_dist_m=coast_dist, excluded=excluded,
    )
    texture = fractal_field(z.shape, cs, rng, beta=2.0, min_wavelength=300.0, max_wavelength=5e3)
    work = s.copy()
    sites = []
    rad = cfg.min_spacing_km * 1e3 / cs
    rr_all, cc_all = np.mgrid[0 : z.shape[0], 0 : z.shape[1]]
    for _ in range(cfg.n_settlements):
        k = int(np.argmax(work))
        if work.flat[k] <= 0:
            break
        r, c = divmod(k, z.shape[1])
        sites.append((r, c, float(s[r, c])))
        work[(rr_all - r) ** 2 + (cc_all - c) ** 2 < rad**2] = 0.0

    order = sorted(range(len(sites)), key=lambda i: -sites[i][2])
    pops = [cfg.largest_population / (rank + 1) ** cfg.zipf_exponent for rank in range(len(sites))]
    coastal = [coast_dist[sites[i][0], sites[i][1]] < 15e3 for i in order]
    names = _names(len(sites), coastal, rng)

    urban = np.zeros(z.shape, np.int32)
    industrial = np.zeros(z.shape, np.int32)
    blocked = excluded.copy()
    score = s + 0.15 * s.max() * texture
    table = []
    for rank, i in enumerate(order):
        r, c, _ = sites[i]
        pop = pops[rank]
        area_km2 = pop / cfg.density_per_km2
        ncell = max(1, int(round(area_km2 * 1e6 / cs**2)))
        reg = _grow(score, (r, c), ncell, blocked | (urban > 0))
        urban[reg] = rank + 1
        ind_km2 = 0.0
        if rank < cfg.industrial_top_n:
            # seed industry ~6 km downstream of the town centre along the drainage
            j = int(ir[r, c] * z.shape[1] + ic[r, c])
            for _ in range(int(6000.0 / cs)):
                nxt = int(downstream_rec[j])
                if nxt == j:
                    break
                j = nxt
            jr, jc = divmod(j, z.shape[1])
            # best free, suitable ground within 8 km of that riverside point
            w8 = int(8000.0 / cs)
            r0, r1 = max(0, jr - w8), min(z.shape[0], jr + w8 + 1)
            c0, c1 = max(0, jc - w8), min(z.shape[1], jc + w8 + 1)
            busy = (blocked | (urban > 0) | (industrial > 0) | river_mask)[r0:r1, c0:c1]
            rr, cc = np.mgrid[r0:r1, c0:c1]
            dd = np.hypot(rr - jr, cc - jc) * cs
            cand = np.where(~busy & (dd <= 8000.0), score[r0:r1, c0:c1] - 0.5 * s.max() * dd / 8000.0, -np.inf)
            if not np.isfinite(cand).any():
                continue
            k2 = int(np.argmax(cand))
            jr, jc = r0 + k2 // (c1 - c0), c0 + k2 % (c1 - c0)
            n_ind = max(1, int(round(cfg.industrial_fraction * ncell)))
            ireg = _grow(score, (jr, jc), n_ind, blocked | (urban > 0) | (industrial > 0) | river_mask)
            industrial[ireg] = rank + 1
            ind_km2 = ireg.sum() * cs**2 / 1e6
        x, y = grid.xy(r, c)
        table.append(
            {
                "settlement_id": rank + 1,
                "name": names[rank],
                "population": int(round(pop, -3)),
                "x": float(x),
                "y": float(y),
                "row": int(r),
                "col": int(c),
                "elevation_m": float(z[r, c]),
                "hand_m": float(hand[r, c]),
                "urban_area_km2": float(reg.sum() * cs**2 / 1e6),
                "industrial_area_km2": float(ind_km2),
                "nearest_river_area_km2": float(near_area[r, c]),
                "distance_to_river_km": float(river_dist[r, c] / 1e3),
                "suitability": float(s[r, c]),
            }
        )
    return urban, industrial, table, s
