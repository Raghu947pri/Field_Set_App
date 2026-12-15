"""Terrain derivatives and geomorphic validation metrics.

The validation metrics compare a basin with empirical laws of real river
systems.  They are computed identically for synthetic and real-world basins,
so a generated basin can be checked against observed ranges:

* Hack's law            L ~ A^h,          h ~ 0.5-0.6       (Hack, 1957; Rigon et al., 1996)
* Horton's ratios       R_B ~ 3-5, R_L ~ 1.5-3.5, R_A ~ 3-6  (Horton, 1945; Strahler, 1957)
* Flint's slope-area    S = k_s A^-theta, theta ~ 0.35-0.6   (Flint, 1974; Whipple, 2004)
* Hypsometric integral  HI ~ 0.2-0.6                         (Strahler, 1952)
"""
from __future__ import annotations

import numpy as np

from . import kernels as K
from .network import StreamNetwork
from .routing import FlowRouting


def slope_aspect(z: np.ndarray, cellsize: float):
    """Slope (m/m) and aspect (deg clockwise from north) by Horn's (1981) method."""
    p = np.pad(z, 1, mode="edge")
    a, b, c = p[:-2, :-2], p[:-2, 1:-1], p[:-2, 2:]
    d, f = p[1:-1, :-2], p[1:-1, 2:]
    g, h, i = p[2:, :-2], p[2:, 1:-1], p[2:, 2:]
    dzdx = ((c + 2 * f + i) - (a + 2 * d + g)) / (8.0 * cellsize)
    dzdy = ((g + 2 * h + i) - (a + 2 * b + c)) / (8.0 * cellsize)  # +y = south (rows)
    slope = np.hypot(dzdx, dzdy)
    # Bearing of the downslope direction (east, north) = (-dz/dx, +dz/drow).
    aspect = (np.degrees(np.arctan2(-dzdx, dzdy)) + 360.0) % 360.0
    return slope, aspect


def hillshade(z, cellsize, azimuth=315.0, altitude=45.0, z_factor=1.0):
    slope, aspect = slope_aspect(z * z_factor, cellsize)
    zen = np.radians(90.0 - altitude)
    az = np.radians(azimuth)
    s = np.arctan(slope)
    asp = np.radians(aspect)
    hs = np.cos(zen) * np.cos(s) + np.sin(zen) * np.sin(s) * np.cos(az - asp)
    return np.clip(hs, 0.0, 1.0)


def hand(fr: FlowRouting, stream: np.ndarray) -> np.ndarray:
    """Height Above Nearest Drainage (Renno et al., 2008; Nobre et al., 2011)."""
    zd = K.propagate_values_down(fr.order, fr.rec, fr.filled.ravel(), stream.ravel())
    out = fr.filled.ravel() - zd
    return np.where(fr.valid.ravel(), out, np.nan).reshape(fr.shape)


def flow_distance_to(fr: FlowRouting, target: np.ndarray) -> np.ndarray:
    d = K.downstream_distance(fr.order, fr.rec, fr.dist, target.ravel())
    return d.reshape(fr.shape)


def _loglog_fit(x, y):
    m = (x > 0) & (y > 0) & np.isfinite(x) & np.isfinite(y)
    if m.sum() < 3:
        return float("nan"), float("nan"), float("nan")
    lx, ly = np.log10(x[m]), np.log10(y[m])
    slope, icpt = np.polyfit(lx, ly, 1)
    r2 = np.corrcoef(lx, ly)[0, 1] ** 2
    return float(slope), float(10**icpt), float(r2)


def hack_law(fr: FlowRouting, stream: np.ndarray, basin: np.ndarray, min_area_m2: float):
    """Fit L = c A^h over channel cells (L = longest upstream flow length)."""
    lup = K.longest_upstream_length(fr.order, fr.rec, fr.dist).reshape(fr.shape)
    m = stream & basin & (fr.area >= min_area_m2)
    a = fr.area[m] / 1e6
    L = lup[m] / 1e3
    # Bin in log-area to avoid the fit being dominated by small channels.
    bins = np.logspace(np.log10(a.min()), np.log10(a.max()), 25) if a.size else np.array([1.0, 2.0])
    idx = np.digitize(a, bins)
    ab = np.array([np.median(a[idx == k]) for k in np.unique(idx)])
    lb = np.array([np.median(L[idx == k]) for k in np.unique(idx)])
    h, c, r2 = _loglog_fit(ab, lb)
    return {"exponent_h": h, "coefficient_km": c, "r2": r2, "expected_h": [0.5, 0.6]}


def slope_area(
    fr: FlowRouting,
    stream: np.ndarray,
    basin: np.ndarray,
    mask: np.ndarray | None = None,
    nbins: int = 30,
    min_slope: float = 1e-5,
):
    """Flint's law S = k_s A^-theta from binned channel slopes.

    Channel cells on flats (lake surfaces, epsilon-filled depressions) carry
    no fluvial slope information and are excluded with ``min_slope``.
    """
    zf = fr.filled.ravel()
    rec = fr.rec
    with np.errstate(divide="ignore", invalid="ignore"):
        s = (zf - zf[rec]) / fr.dist
    s = s.reshape(fr.shape)
    m = stream & basin & np.isfinite(s) & (s > min_slope)
    if mask is not None:
        m &= mask
    a = fr.area[m]
    sv = s[m]
    if a.size < 10:
        return {"concavity_theta": float("nan"), "steepness_ks": float("nan"), "r2": float("nan"), "bins": []}
    bins = np.logspace(np.log10(a.min()), np.log10(a.max()), nbins)
    idx = np.digitize(a, bins)
    rows = []
    for k in np.unique(idx):
        sel = idx == k
        if sel.sum() >= 5:
            rows.append((np.median(a[sel]), np.median(sv[sel]), int(sel.sum())))
    rows = np.array(rows)
    slope, icpt, r2 = _loglog_fit(rows[:, 0], rows[:, 1])
    return {
        "concavity_theta": -slope,
        "steepness_ks": icpt,
        "r2": r2,
        "expected_theta": [0.35, 0.6],
        "bins": rows.tolist(),
    }


def horton_ratios(net: StreamNetwork, basin_links: np.ndarray):
    """Horton bifurcation, length and area ratios over Strahler streams.

    A Strahler *stream* of order w is a maximal chain of links of order w.
    """
    order = net.links["strahler"]
    length = net.links["length_m"]
    area = net.links["area_out_km2"]
    sel = np.zeros(net.nlinks, bool)
    sel[basin_links] = True
    # stream id: head link of each chain of equal order
    stream_of = np.full(net.nlinks, -1, dtype=np.int64)
    # process links from upstream to downstream: link ids are assigned
    # upstream-first, so increasing id order is a valid topological order.
    for lk in range(net.nlinks):
        if not sel[lk]:
            continue
        ups = [u for u in net.upstream_links[lk] if order[u] == order[lk]]
        stream_of[lk] = stream_of[ups[0]] if ups else lk
    ok = sel & (stream_of >= 0)
    len_sum = np.bincount(stream_of[ok], weights=length[ok], minlength=net.nlinks)
    area_max = np.zeros(net.nlinks)  # stream area = area at its downstream end
    np.maximum.at(area_max, stream_of[ok], area[ok])
    stats = {}
    for w in np.unique(order[sel]):
        ids = np.unique(stream_of[sel & (order == w)])
        stats[int(w)] = {
            "count": int(ids.size),
            "mean_length_km": float(len_sum[ids].mean() / 1e3),
            "mean_area_km2": float(area_max[ids].mean()),
        }
    ws = np.array(sorted(stats))
    out = {"orders": stats}
    if ws.size >= 3:
        n = np.array([stats[w]["count"] for w in ws], float)
        L = np.array([stats[w]["mean_length_km"] for w in ws])
        A = np.array([stats[w]["mean_area_km2"] for w in ws])
        out["bifurcation_ratio"] = float(10 ** -np.polyfit(ws, np.log10(n), 1)[0])
        out["length_ratio"] = float(10 ** np.polyfit(ws, np.log10(L), 1)[0])
        out["area_ratio"] = float(10 ** np.polyfit(ws, np.log10(A), 1)[0])
        out["expected"] = {"bifurcation_ratio": [3.0, 5.0], "length_ratio": [1.5, 3.5], "area_ratio": [3.0, 6.0]}
    out["max_order"] = int(ws.max()) if ws.size else 0
    return out


def hypsometry(z: np.ndarray, basin: np.ndarray, n: int = 21):
    zb = z[basin & np.isfinite(z)]
    zmin, zmax = float(zb.min()), float(zb.max())
    hi = (float(zb.mean()) - zmin) / (zmax - zmin) if zmax > zmin else float("nan")
    rel_h = np.linspace(0, 1, n)
    rel_a = [(zb >= zmin + r * (zmax - zmin)).mean() for r in rel_h]
    return {"hypsometric_integral": hi, "curve_rel_height": rel_h.tolist(), "curve_rel_area": rel_a}


def main_stem_profile(fr: FlowRouting, outlet_cell: int, min_area_m2: float):
    """Longitudinal profile of the main stem (largest-area path) from the outlet."""
    n = fr.grid.size
    area = fr.area.ravel()
    best = np.full(n, -1, dtype=np.int64)
    idx = np.flatnonzero(fr.rec != np.arange(n))
    o = np.argsort(area[idx], kind="stable")
    best[fr.rec[idx][o]] = idx[o]
    path = [outlet_cell]
    while best[path[-1]] >= 0 and area[best[path[-1]]] >= min_area_m2:
        path.append(int(best[path[-1]]))
    path = np.array(path, dtype=np.int64)
    d = np.concatenate([[0.0], np.cumsum(fr.dist[path[1:]])])
    return {
        "cells": path,
        "distance_km": d / 1e3,
        "z_m": fr.filled.ravel()[path],
        "area_km2": area[path] / 1e6,
    }


def basin_shape_metrics(basin: np.ndarray, cellsize: float, main_stem_km: float, relief_m: float):
    area_km2 = basin.sum() * cellsize**2 / 1e6
    # perimeter from 4-connected boundary edges
    b = basin.astype(np.int8)
    edges = np.abs(np.diff(np.pad(b, 1), axis=0)).sum() + np.abs(np.diff(np.pad(b, 1), axis=1)).sum()
    perim_km = edges * cellsize / 1e3
    return {
        "area_km2": float(area_km2),
        "perimeter_km": float(perim_km),
        "gravelius_compactness": float(perim_km / (2.0 * np.sqrt(np.pi * area_km2))),
        "elongation_ratio": float(2.0 * np.sqrt(area_km2 / np.pi) / main_stem_km) if main_stem_km > 0 else None,
        "melton_ruggedness": float(relief_m / 1e3 / np.sqrt(area_km2)),
    }
