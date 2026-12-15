"""Moist-air psychrometrics (REAL standard relations; PSYCHROMETRICS).

* Saturation vapour pressure over water, Magnus form with the Alduchov & Eskridge
  (1996) coefficients:  e_s(T) = 610.94 * exp(17.625 T / (T + 243.04))  [Pa, T in degC]
* Humidity ratio:       W = 0.621945 * p_w / (p - p_w)                   [kg water / kg dry air]
* Relative humidity:    RH = p_w / e_s(T)
* Dew point:            inverse of the Magnus form
The Magnus form is accurate to a few tenths of a percent over the 0-40 degC range used here.
"""

from __future__ import annotations

import math

P_ATM_PA = 101325.0
EPSILON = 0.621945  # ratio of molar masses water / dry air
LATENT_HEAT_J_KG = 2.45e6  # near 20 degC
A, B, C = 610.94, 17.625, 243.04


def saturation_pressure_pa(t_c: float) -> float:
    return A * math.exp(B * t_c / (t_c + C))


def humidity_ratio(t_c: float, rh: float, p_pa: float = P_ATM_PA) -> float:
    """Humidity ratio for temperature t_c and relative humidity rh (0..1)."""
    pw = max(0.0, min(rh, 1.0)) * saturation_pressure_pa(t_c)
    return EPSILON * pw / (p_pa - pw)


def vapour_pressure_pa(w: float, p_pa: float = P_ATM_PA) -> float:
    return w * p_pa / (EPSILON + w)


def relative_humidity(t_c: float, w: float, p_pa: float = P_ATM_PA) -> float:
    return vapour_pressure_pa(w, p_pa) / saturation_pressure_pa(t_c)


def dew_point_c(w: float, p_pa: float = P_ATM_PA) -> float:
    pw = max(vapour_pressure_pa(w, p_pa), 1e-6)
    gamma = math.log(pw / A)
    return C * gamma / (B - gamma)
