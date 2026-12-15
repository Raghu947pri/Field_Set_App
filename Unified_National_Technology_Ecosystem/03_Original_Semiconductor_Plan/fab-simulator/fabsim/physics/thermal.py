"""Heat-transfer and thermal-process timing models.

* Air-side heat balance (REAL): dT = Q / (rho * cp * V_dot).
* Furnace cycle (SIMPLIFIED): linear ramps at constant rate + soak + handling.
* RTP cycle (SIMPLIFIED): linear ramp to peak, soak, average cool rate.
* LumpedZone (SIMPLIFIED): single-node room model with a PI-controlled supply-air
  temperature, C dT/dt = Q_load - rho cp V_dot (T - T_supply), explicit Euler.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .constants import AIR_CP_J_KGK, AIR_DENSITY_KG_M3


def air_temperature_rise_k(heat_w: float, airflow_m3_s: float, rho: float = AIR_DENSITY_KG_M3, cp: float = AIR_CP_J_KGK) -> float:
    if airflow_m3_s <= 0:
        raise ValueError("airflow must be positive")
    return heat_w / (rho * cp * airflow_m3_s)


def furnace_cycle_s(
    process_c: float,
    standby_c: float,
    ramp_up_c_per_min: float,
    ramp_down_c_per_min: float,
    process_s: float,
    load_unload_s: float,
    stabilize_s: float,
    purge_s: float,
) -> dict[str, float]:
    delta = max(0.0, process_c - standby_c)
    parts = {
        "load_unload": load_unload_s,
        "ramp_up": delta / ramp_up_c_per_min * 60.0,
        "stabilize": stabilize_s,
        "process": process_s,
        "purge": purge_s,
        "ramp_down": delta / ramp_down_c_per_min * 60.0,
    }
    parts["total"] = sum(parts.values())
    return parts


def rtp_cycle_s(peak_c: float, preheat_c: float, ramp_up_c_per_s: float, cool_c_per_s: float, soak_s: float, handling_s: float) -> float:
    delta = max(0.0, peak_c - preheat_c)
    return handling_s + delta / ramp_up_c_per_s + soak_s + delta / cool_c_per_s


@dataclass
class LumpedZone:
    """Single-node thermal model of a cleanroom zone with PI supply-air control."""

    heat_capacity_j_k: float
    airflow_m3_s: float
    setpoint_c: float
    supply_c: float
    kp: float = 0.8
    ki: float = 1.0 / 1800.0
    supply_min_c: float = 12.0
    supply_max_c: float = 22.0
    feedforward_lag_s: float = 900.0
    temperature_c: float = field(default=0.0)
    _integral: float = field(default=0.0, repr=False)
    _ff_heat_w: float | None = field(default=None, repr=False)

    def __post_init__(self) -> None:
        if self.temperature_c == 0.0:
            self.temperature_c = self.setpoint_c

    @property
    def conductance_w_k(self) -> float:
        return AIR_DENSITY_KG_M3 * AIR_CP_J_KGK * self.airflow_m3_s

    def equilibrium_supply_c(self, heat_w: float) -> float:
        return self.setpoint_c - heat_w / self.conductance_w_k

    def step(self, heat_w: float, dt_s: float) -> float:
        """Advance dt_s seconds (sub-stepped for stability); returns room temperature."""
        tau = self.heat_capacity_j_k / self.conductance_w_k
        sub = max(1, int(dt_s / max(tau / 5.0, 1.0)) + 1)
        h = dt_s / sub
        if self._ff_heat_w is None:
            self._ff_heat_w = heat_w
        for _ in range(sub):
            # The controller only "sees" the load through a lagged estimate (sensor and
            # coil dynamics), so load steps produce a transient temperature excursion.
            self._ff_heat_w += (heat_w - self._ff_heat_w) * min(1.0, h / self.feedforward_lag_s)
            error = self.temperature_c - self.setpoint_c
            self._integral += error * h
            self._integral = max(-3600.0, min(3600.0, self._integral))
            ff = self.equilibrium_supply_c(self._ff_heat_w)
            supply = ff - self.kp * error - self.ki * self._integral
            self.supply_c = max(self.supply_min_c, min(self.supply_max_c, supply))
            d_t = (heat_w - self.conductance_w_k * (self.temperature_c - self.supply_c)) / self.heat_capacity_j_k
            self.temperature_c += d_t * h
        return self.temperature_c
