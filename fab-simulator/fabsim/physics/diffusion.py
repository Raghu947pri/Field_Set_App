"""Dopant diffusion thermal budget (Arrhenius form is REAL; prefactors ESTIMATED).

    D(T) = D0 * exp(-Ea / kT),     characteristic diffusion length L = 2 sqrt(D t)

Published intrinsic-diffusivity prefactors for B/P/As differ by more than an
order of magnitude between charge-state models (activation energies agree), so
the values below are labelled ESTIMATED "effective intrinsic" parameters. Use
them for relative thermal-budget comparisons (e.g. spike vs. furnace anneal),
not for junction-depth prediction (that needs a TCAD-class model).
"""

from __future__ import annotations

import math
from typing import Iterable

from .constants import BOLTZMANN_EV_PER_K, KELVIN_OFFSET

# (D0 [cm^2/s], Ea [eV]) - ESTIMATED effective intrinsic values
EFFECTIVE_INTRINSIC = {
    "B": (0.76, 3.46),
    "P": (3.85, 3.66),
    "As": (0.32, 3.56),
}


def diffusivity_cm2_s(species: str, temperature_c: float) -> float:
    d0, ea = EFFECTIVE_INTRINSIC[species]
    return d0 * math.exp(-ea / (BOLTZMANN_EV_PER_K * (temperature_c + KELVIN_OFFSET)))


def thermal_budget_dt_cm2(species: str, profile: Iterable[tuple[float, float]]) -> float:
    """Integrate D(T(t)) dt over a piecewise-linear profile [(t_s, T_c), ...] (trapezoid rule)."""
    pts = list(profile)
    total = 0.0
    for (t0, c0), (t1, c1) in zip(pts, pts[1:]):
        steps = max(1, int((t1 - t0) // 0.5))
        dt = (t1 - t0) / steps
        for i in range(steps):
            ta = c0 + (c1 - c0) * i / steps
            tb = c0 + (c1 - c0) * (i + 1) / steps
            total += 0.5 * (diffusivity_cm2_s(species, ta) + diffusivity_cm2_s(species, tb)) * dt
    return total


def diffusion_length_nm(dt_cm2: float) -> float:
    return 2.0 * math.sqrt(max(dt_cm2, 0.0)) * 1e7
