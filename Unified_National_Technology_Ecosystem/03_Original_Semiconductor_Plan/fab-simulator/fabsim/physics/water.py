"""Cooling-tower water balance (REAL standard balance; COOLING_TOWER_BALANCE).

    Evaporation  E = Q_rejected / h_fg
    Blowdown     B = E / (COC - 1) - D      (COC = cycles of concentration)
    Make-up      M = E + B + D
Drift D is given as a fraction of the circulating water flow, which follows from
the condenser-water temperature range (SIMPLIFIED: fixed range).
"""

from __future__ import annotations

from .constants import WATER_DENSITY_KG_M3, WATER_LATENT_HEAT_J_KG

CP_WATER_J_KGK = 4186.0


def cooling_tower_balance(
    heat_rejected_w: float,
    cycles_of_concentration: float,
    drift_fraction: float = 2e-5,
    range_k: float = 5.5,
    latent_heat_j_kg: float = WATER_LATENT_HEAT_J_KG,
) -> dict[str, float]:
    """Return flows in m3/h: evaporation, blowdown, drift, makeup, circulation."""
    if cycles_of_concentration <= 1:
        raise ValueError("cycles of concentration must exceed 1")
    evap_kg_s = max(heat_rejected_w, 0.0) / latent_heat_j_kg
    circulation_kg_s = max(heat_rejected_w, 0.0) / (CP_WATER_J_KGK * range_k)
    drift_kg_s = drift_fraction * circulation_kg_s
    blowdown_kg_s = max(evap_kg_s / (cycles_of_concentration - 1.0) - drift_kg_s, 0.0)
    to_m3h = 3600.0 / WATER_DENSITY_KG_M3
    return {
        "evaporation_m3h": evap_kg_s * to_m3h,
        "blowdown_m3h": blowdown_kg_s * to_m3h,
        "drift_m3h": drift_kg_s * to_m3h,
        "makeup_m3h": (evap_kg_s + blowdown_kg_s + drift_kg_s) * to_m3h,
        "circulation_m3h": circulation_kg_s * to_m3h,
    }
