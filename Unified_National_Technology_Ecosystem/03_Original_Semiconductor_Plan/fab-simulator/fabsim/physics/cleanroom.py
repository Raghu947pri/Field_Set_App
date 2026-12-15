"""Cleanroom air-cleanliness, filtration and pressurisation models.

ISO 14644-1:2015 class limit (REAL; ISO_14644_1):
    Cn = 10^N * (0.1 / D)^2.08     particles/m3 of size >= D um, class N
Inverse (used to report the class a concentration corresponds to):
    N = log10(Cn) + 2.08 * log10(D / 0.1)

Well-mixed particle balance (SIMPLIFIED - real unidirectional-flow rooms are not
well mixed; this gives a zone-average indicator, not a work-height value):
    V dC/dt = G + Qoa (1 - eta_oa) Cout - (Qr eta + Qoa) C
    C_ss    = (G + Qoa (1 - eta_oa) Cout) / (Qr eta + Qoa)

Pressurisation through leakage (REAL orifice equation; ORIFICE_LEAKAGE):
    Q = Cd A sqrt(2 dP / rho)   ->   dP = rho/2 * (Q / (Cd A))^2

FFU fan power follows the fan affinity law P ~ (v / v0)^3 (REAL relation for a
fixed system curve).
"""

from __future__ import annotations

import math

from .constants import AIR_DENSITY_KG_M3


def iso_class_limit(iso_class: float, particle_size_um: float) -> int:
    """Maximum permitted concentration (particles/m3), rounded as ISO 14644-1 specifies
    (nearest whole number, no more than three significant figures)."""
    raw = 10.0**iso_class * (0.1 / particle_size_um) ** 2.08
    if raw < 1:
        return 0
    digits = int(math.floor(math.log10(raw)))
    scale = 10 ** max(digits - 2, 0)
    return int(round(raw / scale) * scale)


def iso_class_from_concentration(concentration_per_m3: float, particle_size_um: float) -> float:
    if concentration_per_m3 <= 0:
        return 1.0
    return math.log10(concentration_per_m3) + 2.08 * math.log10(particle_size_um / 0.1)


def steady_state_concentration(
    generation_per_s: float,
    recirculation_m3_s: float,
    filter_efficiency: float,
    outdoor_air_m3_s: float = 0.0,
    outdoor_concentration_per_m3: float = 0.0,
    outdoor_filter_efficiency: float = 0.0,
) -> float:
    removal = recirculation_m3_s * filter_efficiency + outdoor_air_m3_s
    if removal <= 0:
        raise ValueError("no particle removal path")
    source = generation_per_s + outdoor_air_m3_s * (1.0 - outdoor_filter_efficiency) * outdoor_concentration_per_m3
    return source / removal


def pressure_from_offset_pa(offset_m3_s: float, leakage_area_m2: float, cd: float = 0.61, rho: float = AIR_DENSITY_KG_M3) -> float:
    if leakage_area_m2 <= 0:
        raise ValueError("leakage area must be positive")
    velocity_term = max(offset_m3_s, 0.0) / (cd * leakage_area_m2)
    return 0.5 * rho * velocity_term * velocity_term


def offset_for_pressure_m3_s(pressure_pa: float, leakage_area_m2: float, cd: float = 0.61, rho: float = AIR_DENSITY_KG_M3) -> float:
    return cd * leakage_area_m2 * math.sqrt(2.0 * max(pressure_pa, 0.0) / rho)


def ffu_count(floor_area_m2: float, coverage: float, module_area_m2: float) -> int:
    return int(math.ceil(floor_area_m2 * coverage / module_area_m2))


def ffu_power_w(count: int, velocity_mps: float, nominal_velocity_mps: float, nominal_power_w: float) -> float:
    return count * nominal_power_w * (velocity_mps / nominal_velocity_mps) ** 3
