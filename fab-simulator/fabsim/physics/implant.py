"""Ion implantation time from charge counting (REAL physics).

The number of implanted ions is dose x area. With singly charged ions each ion
carries one elementary charge q, so the integrated beam charge is
Q = n * q * dose * area (n = charge state) and

    t = n * q * dose * area / (I_beam * eta)

where eta (SIMPLIFIED) is the fraction of beam current that lands on the wafer
(scan over-travel, beam utilisation).
"""

from __future__ import annotations

import math

from .constants import ELEMENTARY_CHARGE_C


def wafer_area_cm2(diameter_mm: float) -> float:
    radius_cm = diameter_mm / 20.0
    return math.pi * radius_cm * radius_cm


def implant_time_s(
    dose_cm2: float,
    area_cm2: float,
    beam_current_a: float,
    charge_state: int = 1,
    efficiency: float = 1.0,
) -> float:
    if beam_current_a <= 0 or efficiency <= 0:
        raise ValueError("beam current and efficiency must be positive")
    charge_c = charge_state * ELEMENTARY_CHARGE_C * dose_cm2 * area_cm2
    return charge_c / (beam_current_a * efficiency)
