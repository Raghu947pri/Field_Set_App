"""Steady-state glaciers and snow zones from the climate normals.

1. Local equilibrium-line temperature from annual precipitation, using the
   empirical relation at the ELA of 70 glaciers (Ohmura, Kasser & Funk, 1992):
       P = 645 + 296 T + 9 T^2      (P: mm w.e./yr, T: mean JJA air temp, deg C)
2. Linear mass-balance profile b = beta (z - ELA) = (beta / Gamma) (T_ELA - T_JJA).
3. Mass balance routed down the D8 flow network (``kernels.route_ice``):
   a cell is glacierised while the cumulative upstream balance is positive,
   which yields accumulation basins feeding valley tongues below the ELA.
4. Ice thickness from perfect plasticity, H = tau / (f rho g sin(alpha)), with
   basal shear stress from the glacier's elevation range (Haeberli & Hoelzle,
   1995) and alpha the slope of an iteratively smoothed ice surface; checked
   against volume-area scaling (Bahr et al., 1997).

Limitation (Phase 1): the terrain surface is fluvially carved bedrock, so the
ice is "draped" on it rather than shaping it; a shallow-ice glacier model
(roadmap Phase 3/8) will evolve ice surfaces and thickness dynamically.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy import ndimage

from . import kernels as K
from .config import CryosphereConfig
from .routing import FlowRouting


def ela_summer_temperature(precip_mm):
    """Mean JJA temperature (deg C) at the ELA for annual precipitation P (Ohmura et al., 1992)."""
    p = np.asarray(precip_mm, dtype=np.float64)
    disc = 296.0**2 - 4.0 * 9.0 * (645.0 - p)
    return (-296.0 + np.sqrt(np.maximum(disc, 0.0))) / 18.0


def haeberli_hoelzle_tau_bar(dh_km):
    """Average basal shear stress (bar) from glacier elevation range (km)."""
    dh = np.asarray(dh_km, dtype=np.float64)
    return np.where(dh < 1.6, 0.005 + 1.598 * dh - 0.435 * dh**2, 1.5)


def _flowshed_labels(fr: FlowRouting, glacier: np.ndarray):
    """Split ice into individual glaciers along ice divides.

    Every glacier cell is assigned to the terminus it drains to (the last
    glacier cell on its D8 flow path), the way glacier inventories such as
    RGI separate contiguous ice complexes into glaciers.
    """
    g = glacier.ravel()
    n = g.size
    rec = fr.rec
    term = g & ~g[rec] | (g & (rec == np.arange(n)))
    lab = np.where(g, -1, 0).astype(np.int64)
    ids = np.flatnonzero(term)
    lab[ids] = np.arange(1, ids.size + 1)
    lab = K.propagate_labels_down(fr.order, rec, lab)
    lab = np.where(g, np.maximum(lab, 0), 0).reshape(fr.shape)
    # renumber consecutively by size (largest first)
    counts = np.bincount(lab.ravel())
    counts[0] = 0
    order = np.argsort(-counts, kind="stable")
    remap = np.zeros(counts.size, dtype=np.int64)
    keep = order[counts[order] > 0]
    remap[keep] = np.arange(1, keep.size + 1)
    return remap[lab], int(keep.size)


@dataclass
class Cryosphere:
    glacier: np.ndarray  # bool
    ice_thickness_m: np.ndarray
    ela_m: np.ndarray  # local equilibrium-line altitude (m)
    mass_balance_mwe: np.ndarray  # climatic surface mass balance (m w.e./yr)
    seasonal_snow: np.ndarray  # bool, cold-season mean temperature < 0 C
    glacier_labels: np.ndarray  # int, connected glacier id (0 none)
    inventory: list  # per-glacier dicts


def glaciers(fr: FlowRouting, z, slope, t_summer_c, t_winter_c, precip_mm, lapse_k_per_m, cfg: CryosphereConfig):
    t_ela = ela_summer_temperature(precip_mm)
    ela = z + (t_summer_c - t_ela) / lapse_k_per_m
    b = np.clip(cfg.balance_gradient_mwe_per_m * (z - ela), -20.0, cfg.max_accumulation_mwe)
    b = np.where(fr.valid, b, 0.0)
    accum_ok = (slope <= np.tan(np.radians(cfg.max_ice_slope_deg))).ravel()
    gl, _, width = K.route_ice(
        fr.order, fr.rec, b.ravel(), fr.grid.cellsize, accum_ok, cfg.tongue_width_coef, cfg.tongue_width_max_m
    )
    gl = gl.reshape(fr.shape)
    width = width.reshape(fr.shape)
    # Tongues are routed along single D8 paths; paint their modelled width
    # onto the valley floor around the path.
    tongue = gl & (b <= 0.0)
    if tongue.any():
        dist, (ir, ic) = ndimage.distance_transform_edt(~tongue, return_indices=True)
        half = 0.5 * width[ir, ic]
        gl |= (dist * fr.grid.cellsize <= half) & (slope < np.tan(np.radians(30.0))) & fr.valid

    labels, n = _flowshed_labels(fr, gl)
    thick = np.zeros(fr.shape)
    inventory = []
    if n:
        idx = np.arange(1, n + 1)
        zmin = ndimage.minimum(z, labels, idx)
        zmax = ndimage.maximum(z, labels, idx)
        tau_bar = haeberli_hoelzle_tau_bar((zmax - zmin) / 1e3)
        tau = np.zeros(n + 1)
        tau[1:] = tau_bar * 1e5
        # Plasticity needs the slope of the *ice surface*, which is much smoother
        # than the bed.  Iterate: thickness -> smoothed surface (bed + H, ~1 km
        # Gaussian) -> surface slope -> thickness.
        f_shape = 0.8
        rho_g = f_shape * cfg.ice_density * 9.81
        sigma = max(1.0, 1000.0 / fr.grid.cellsize)
        glf = gl.astype(float)
        norm = np.maximum(ndimage.gaussian_filter(glf, sigma), 1e-6)
        alpha_min = np.radians(cfg.min_surface_slope_deg)
        surf_slope = slope
        for _ in range(4):
            s_smooth = ndimage.gaussian_filter(np.where(gl, surf_slope, 0.0), sigma) / norm
            alpha = np.maximum(np.arctan(s_smooth), alpha_min)
            thick = np.where(gl, np.minimum(tau[labels] / (rho_g * np.sin(alpha)), 800.0), 0.0)
            surf = ndimage.gaussian_filter(np.where(gl, z + thick, 0.0), sigma) / norm
            gy, gx = np.gradient(surf, fr.grid.cellsize)
            surf_slope = np.hypot(gx, gy)
        area = ndimage.sum(np.ones(fr.shape), labels, idx) * fr.grid.cell_area / 1e6
        vol = ndimage.sum(thick, labels, idx) * fr.grid.cell_area / 1e9
        zmed = ndimage.median(z, labels, idx)
        for k in range(n):
            if area[k] < 0.1:
                continue
            inventory.append(
                {
                    "glacier_id": int(k + 1),
                    "area_km2": float(area[k]),
                    "volume_km3": float(vol[k]),
                    "volume_scaling_km3": float(0.034 * area[k] ** 1.375),
                    "z_min_m": float(zmin[k]),
                    "z_max_m": float(zmax[k]),
                    "z_median_m": float(zmed[k]),
                    "tau_kpa": float(tau[k + 1] / 1e3),
                }
            )
    seasonal = fr.valid & (t_winter_c < 0.0) & ~gl
    return Cryosphere(gl, thick, ela, b, seasonal, labels, inventory)
