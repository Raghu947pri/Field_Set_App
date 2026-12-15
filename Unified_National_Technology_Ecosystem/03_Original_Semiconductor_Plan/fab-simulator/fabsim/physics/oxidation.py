"""Thermal oxidation of silicon - Deal-Grove linear-parabolic model.

    x^2 + A x = B (t + tau)
    B   = C1 exp(-E1 / kT)                  parabolic rate constant [um^2/h]
    B/A = C2 exp(-E2 / kT)                  linear rate constant    [um/h]
    tau = (x_i^2 + A x_i) / B               offset for an initial oxide x_i

Constants (REAL; Deal & Grove 1965 as tabulated in Plummer, Deal & Griffin 2000,
Table 6-2; reference id DEAL_GROVE) are for (111) silicon at 1 atm; for (100)
silicon C2 is divided by 1.68. Dry oxidation conventionally uses x_i = 25 nm to
represent the anomalously fast initial regime.

SIMPLIFICATIONS
* Wet constants correspond to pyrogenic steam (about 640 Torr H2O); no partial-
  pressure correction is applied.
* Deal-Grove does not describe the thin-oxide regime (< ~25 nm, dry). For such
  targets the model is applied without the tau offset (x_i = 0), which
  over-estimates the required time; a Massoud-type thin-oxide term is planned.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .constants import BOLTZMANN_EV_PER_K, KELVIN_OFFSET


@dataclass(frozen=True)
class DealGroveConstants:
    c1_um2_per_h: float
    e1_ev: float
    c2_um_per_h: float
    e2_ev: float


DRY_O2_111 = DealGroveConstants(7.72e2, 1.23, 6.23e6, 2.0)
WET_H2O_111 = DealGroveConstants(3.86e2, 0.78, 1.63e8, 2.05)
ORIENTATION_C2_DIVISOR = {"111": 1.0, "100": 1.68}
DRY_INITIAL_OXIDE_UM = 0.025


def rate_constants(ambient: str, temperature_c: float, orientation: str = "100") -> tuple[float, float]:
    """Return (B [um^2/h], B/A [um/h]) for 'dry' or 'wet' ambient."""
    consts = {"dry": DRY_O2_111, "wet": WET_H2O_111}[ambient]
    kt = BOLTZMANN_EV_PER_K * (temperature_c + KELVIN_OFFSET)
    b = consts.c1_um2_per_h * math.exp(-consts.e1_ev / kt)
    b_over_a = consts.c2_um_per_h / ORIENTATION_C2_DIVISOR[orientation] * math.exp(-consts.e2_ev / kt)
    return b, b_over_a


def _initial_oxide(ambient: str, x_target_um: float | None, x_initial_um: float | None) -> float:
    if x_initial_um is not None:
        return x_initial_um
    if ambient == "dry" and (x_target_um is None or x_target_um > DRY_INITIAL_OXIDE_UM):
        return DRY_INITIAL_OXIDE_UM
    return 0.0


def thickness_um(
    time_h: float,
    ambient: str,
    temperature_c: float,
    orientation: str = "100",
    x_initial_um: float | None = None,
) -> float:
    """Oxide thickness after ``time_h`` hours."""
    b, b_over_a = rate_constants(ambient, temperature_c, orientation)
    a = b / b_over_a
    xi = _initial_oxide(ambient, None, x_initial_um)
    tau = (xi * xi + a * xi) / b
    return 0.5 * a * (math.sqrt(1.0 + 4.0 * b * (time_h + tau) / (a * a)) - 1.0)


def time_h_for_thickness(
    x_target_um: float,
    ambient: str,
    temperature_c: float,
    orientation: str = "100",
    x_initial_um: float | None = None,
) -> float:
    """Oxidation time (hours) needed to reach ``x_target_um``."""
    b, b_over_a = rate_constants(ambient, temperature_c, orientation)
    a = b / b_over_a
    xi = _initial_oxide(ambient, x_target_um, x_initial_um)
    tau = (xi * xi + a * xi) / b
    return max(0.0, (x_target_um * x_target_um + a * x_target_um) / b - tau)
