"""Chemical mechanical planarization - Preston equation (REAL form; PRESTON).

    MRR = kp * P * V

kp (Preston coefficient, 1/Pa) lumps slurry, pad and film chemistry; it is an
ESTIMATED calibration value per film type. The linear P*V dependence is itself an
approximation (non-linear variants exist and are documented as future work).
"""

from __future__ import annotations


def preston_rate_m_per_s(kp_per_pa: float, pressure_pa: float, velocity_mps: float) -> float:
    return kp_per_pa * pressure_pa * velocity_mps


def preston_rate_nm_per_min(kp_per_pa: float, pressure_pa: float, velocity_mps: float) -> float:
    return preston_rate_m_per_s(kp_per_pa, pressure_pa, velocity_mps) * 1e9 * 60.0


def polish_time_s(removal_nm: float, kp_per_pa: float, pressure_pa: float, velocity_mps: float) -> float:
    rate = preston_rate_m_per_s(kp_per_pa, pressure_pa, velocity_mps)
    if rate <= 0:
        raise ValueError("removal rate must be positive")
    return removal_nm * 1e-9 / rate
