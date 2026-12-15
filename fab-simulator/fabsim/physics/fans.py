"""Fan operating point (REAL fan-law relations, SIMPLIFIED curve shape).

Fan curve (quadratic):   dp_fan(q) = dp0 * (1 - (q / q_max)^2)
System curve:            dp_sys(q) = a*q + b*q^2       (linear filter media + turbulent losses)
The operating point solves dp_fan = dp_sys. A fan is "set up" so that the curve passes
through the design point with a chosen shut-off/design pressure ratio k:
    dp0 = k * dp_design,   q_max = q_design / sqrt(1 - 1/k)
Shaft power = q * dp / eta.
"""

from __future__ import annotations

import math
from dataclasses import dataclass


@dataclass(frozen=True)
class QuadraticFan:
    dp0: float
    q_max: float

    @classmethod
    def through_design(cls, q_design: float, dp_design: float, shutoff_ratio: float) -> "QuadraticFan":
        if shutoff_ratio <= 1.0:
            raise ValueError("shut-off ratio must exceed 1")
        return cls(shutoff_ratio * dp_design, q_design / math.sqrt(1.0 - 1.0 / shutoff_ratio))

    def dp(self, q: float) -> float:
        return self.dp0 * (1.0 - (q / self.q_max) ** 2)


def operating_point(fan: QuadraticFan, a: float, b: float, c: float = 0.0) -> tuple[float, float]:
    """Return (q, dp) where the fan curve meets the system curve c + a*q + b*q^2.
    ``c`` is a pressure drop imposed by a shared path (e.g. the common return chase)."""
    k2 = b + fan.dp0 / fan.q_max**2
    head = fan.dp0 - c
    if head <= 0:
        return 0.0, c
    q = (-a + math.sqrt(a * a + 4.0 * k2 * head)) / (2.0 * k2)
    return q, c + a * q + b * q * q


def fan_power_w(q_m3_s: float, dp_pa: float, efficiency: float) -> float:
    return q_m3_s * dp_pa / efficiency
