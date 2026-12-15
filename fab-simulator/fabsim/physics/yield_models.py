"""Die-yield and dies-per-wafer models (REAL published model forms; YIELD_MODELS,
DIES_PER_WAFER). Defect densities fed into them are simulation outputs.

    Poisson            Y = exp(-A D)
    Murphy             Y = ((1 - exp(-A D)) / (A D))^2
    Negative binomial  Y = (1 + A D / alpha)^-alpha      (alpha = clustering)
    Gross dies/wafer   N = pi (d/2)^2 / S - pi d / sqrt(2 S)
"""

from __future__ import annotations

import math


def poisson_yield(d0_per_cm2: float, area_cm2: float) -> float:
    return math.exp(-d0_per_cm2 * area_cm2)


def murphy_yield(d0_per_cm2: float, area_cm2: float) -> float:
    ad = d0_per_cm2 * area_cm2
    if ad <= 1e-12:
        return 1.0
    return ((1.0 - math.exp(-ad)) / ad) ** 2


def negative_binomial_yield(d0_per_cm2: float, area_cm2: float, alpha: float) -> float:
    if alpha <= 0:
        raise ValueError("alpha must be positive")
    return (1.0 + d0_per_cm2 * area_cm2 / alpha) ** (-alpha)


def gross_dies_per_wafer(wafer_diameter_mm: float, die_area_mm2: float, edge_exclusion_mm: float = 0.0) -> int:
    d = wafer_diameter_mm - 2.0 * edge_exclusion_mm
    n = math.pi * (d / 2.0) ** 2 / die_area_mm2 - math.pi * d / math.sqrt(2.0 * die_area_mm2)
    return max(int(n), 0)
