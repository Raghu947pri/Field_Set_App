"""Optical lithography scaling relations (REAL equations; reference ASML_OPTICS).

    CD  = k1 * lambda / NA          (Rayleigh resolution criterion)
    DOF = k2 * lambda / NA^2        (Rayleigh depth of focus)

k1 has a physical floor of 0.25 for single exposure; k2 is a process-dependent
factor (ESTIMATED around 0.5).
"""

from __future__ import annotations

K1_PHYSICAL_LIMIT = 0.25


def rayleigh_resolution_nm(k1: float, wavelength_nm: float, na: float) -> float:
    if na <= 0:
        raise ValueError("NA must be positive")
    return k1 * wavelength_nm / na


def depth_of_focus_nm(k2: float, wavelength_nm: float, na: float) -> float:
    if na <= 0:
        raise ValueError("NA must be positive")
    return k2 * wavelength_nm / (na * na)


def k1_for_cd(cd_nm: float, wavelength_nm: float, na: float) -> float:
    return cd_nm * na / wavelength_nm


def wafer_time_s(wafers_per_hour: float) -> float:
    return 3600.0 / wafers_per_hour
