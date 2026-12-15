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


# --------------------------------------------------------------------------- Phase 2
# ISO 14644-1:2015 Annex A, Table A.1: minimum number of sampling locations N_L for an
# area up to A m2 (REAL; ISO_14644_1). Above 1000 m2: N_L = 27 x A / 1000 (rounded up).
ISO_SAMPLING_TABLE = (
    (2, 1), (4, 2), (6, 3), (8, 4), (10, 5), (24, 6), (28, 7), (32, 8), (36, 9), (52, 10), (56, 11),
    (64, 12), (68, 13), (72, 14), (76, 15), (104, 16), (108, 17), (116, 18), (148, 19), (156, 20),
    (192, 21), (232, 22), (276, 23), (352, 24), (436, 25), (636, 26), (1000, 27),
)


def iso_sampling_locations(area_m2: float) -> int:
    """Minimum sampling locations; an area between two table rows takes the greater value."""
    if area_m2 <= 0:
        raise ValueError("area must be positive")
    for limit, n in ISO_SAMPLING_TABLE:
        if area_m2 <= limit:
            return n
    return math.ceil(27.0 * area_m2 / 1000.0 - 1e-9)


def min_sample_volume_l(iso_class: float, sizes_um: list[float], min_counts: float = 20.0, min_litres: float = 2.0) -> float:
    """ISO 14644-1 minimum single sample volume: enough air that ``min_counts`` particles would be
    counted at the class limit of the largest considered size, and never less than ``min_litres``."""
    limit = iso_class_limit(iso_class, max(sizes_um))
    if limit <= 0:
        raise ValueError(f"class {iso_class} has no limit at {max(sizes_um)} um")
    return max(min_counts / limit * 1000.0, min_litres)


def size_scaled_concentration(conc_0p5: float, size_um: float) -> float:
    """Cumulative concentration at another size, assuming the ISO class size distribution
    C ~ D^-2.08 holds in the room (SIMPLIFIED)."""
    return conc_0p5 * (0.5 / size_um) ** 2.08


def perforated_plate_dp_pa(face_velocity_mps: float, open_fraction: float, cd: float = 0.61, rho: float = AIR_DENSITY_KG_M3) -> float:
    """Pressure drop of a perforated plate / slab with open-area fraction f, from the orifice
    equation applied to the open area (REAL form, no pressure recovery - conservative)."""
    v_open = face_velocity_mps / (cd * open_fraction)
    return 0.5 * rho * v_open * v_open


def filter_dp_pa(velocity_mps: float, rated_dp_pa: float, rated_velocity_mps: float) -> float:
    """Fibrous filter media: pressure drop proportional to face velocity (Darcy regime)."""
    return rated_dp_pa * velocity_mps / rated_velocity_mps


def air_changes_per_hour(flow_m3_s: float, volume_m3: float) -> float:
    return flow_m3_s * 3600.0 / volume_m3


def recovery_time_100_s(ach: float) -> float:
    """ISO 14644-3 100:1 recovery time of a well-mixed space: t = ln(100) / ACH."""
    return math.log(100.0) * 3600.0 / ach
