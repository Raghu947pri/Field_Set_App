"""Vacuum pump-down (REAL ideal equation; VACUUM_PUMPDOWN).

For a chamber of volume V pumped at constant speed S with negligible outgassing
and leaks:  t = (V / S) ln(P0 / P1). Outgassing (SIMPLIFIED) is neglected, so this
is a lower bound for real load-lock cycles.
"""

from __future__ import annotations

import math


def pumpdown_time_s(volume_l: float, speed_l_s: float, p0_torr: float = 760.0, p1_torr: float = 0.1) -> float:
    if volume_l <= 0 or speed_l_s <= 0 or p1_torr <= 0 or p0_torr <= p1_torr:
        raise ValueError("invalid pump-down arguments")
    return volume_l / speed_l_s * math.log(p0_torr / p1_torr)
