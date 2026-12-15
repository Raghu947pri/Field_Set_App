"""Facility and utility systems: electrical load, cooling plant, HVAC/cleanroom,
UPW, water balance, bulk gases and chemical distribution.

All models are SIMPLIFIED steady-state or lumped balances evaluated every
``utility_update_interval_s`` of simulated time:

* Tool power depends on the SEMI E10 state (run / idle / maintenance factors).
* Sub-fab support equipment (dry pumps, abatement, chillers, RF racks, EUV source
  auxiliaries) per tool from ``equipment.json``; pumps idle when the tool is not processing.
* Cleanroom air systems (FFUs, pressurisation, humidity, particles) are evaluated by
  ``fab.cleanroom.CleanroomSystem`` (Phase 2) and feed the plant loads here.
* Heat removal: tool, sub-fab, fan and lighting power become chilled-water load (minus a
  share leaving with exhaust); outdoor (make-up) air adds sensible load or heating, and
  its dehumidification (latent cooling) or humidification (heating) load.
* Chillers stage on to meet load (N+1 standby); cooling towers follow the
  standard evaporation / blowdown balance.
* UPW / water: consumption accumulated per processed wafer, plant recovery,
  reclaim of rinse water, cooling-tower make-up.
* Chemicals: tank levels in the bulk chemical building, reorder point and
  truck-delivery lead time (logistics events).
"""

from __future__ import annotations

import math
from typing import TYPE_CHECKING, Any

from ..physics.constants import AIR_CP_J_KGK, AIR_DENSITY_KG_M3
from ..physics.water import cooling_tower_balance
from ..provenance import value_of
from .tool import E10

if TYPE_CHECKING:  # pragma: no cover
    from .model import FabModel

STATE_POWER_FACTOR = {E10.PRD: 1.0, E10.ENG: 0.8, E10.SBY: 0.0, E10.SDT: 0.6, E10.UDT: 0.5, E10.NST: 0.2}
RUNNING = (E10.PRD, E10.ENG)


def _v(raw: Any) -> float:
    return float(value_of(raw))


def subfab_kw(spec: dict[str, Any], cfg: dict[str, Any]) -> tuple[float, float]:
    """(running, idle) electrical power of a tool's sub-fab support equipment, kW."""
    if not spec:
        return 0.0, 0.0
    pumps = int(spec.get("dry_pumps", 0)) * _v(cfg["dry_pump_kw"])
    fixed = (_v(cfg["abatement_kw"].get(spec.get("abatement", "none"), [0.0, "kW", "E"]))
             + int(spec.get("chillers", 0)) * _v(cfg["chiller_kw"]) + int(spec.get("rf_racks", 0)) * _v(cfg["rf_rack_kw"])
             + int(spec.get("euv_source", 0)) * _v(cfg["euv_source_kw"]))
    return pumps + fixed, pumps * _v(cfg["pump_idle_factor"]) + fixed


class Facility:
    def __init__(self, model: "FabModel") -> None:
        self.model = model
        cfg = model.data.utilities
        self.cfg = cfg
        self.cleanroom = model.cleanroom
        self.exhaust_share = _v(model.data.cleanroom["design"]["heat_to_exhaust_fraction"])
        sub_cfg = model.data.cleanroom["subfab"]
        self.subfab_tool_kw = {t.id: subfab_kw(t.type.subfab, sub_cfg) for t in model.tools.values()}
        climate = model.data.campus["site"]["climate"]
        self.t_mean = _v(climate["annual_mean_c"])
        self.t_season = _v(climate["seasonal_amplitude_c"])
        self.t_diurnal = _v(climate["diurnal_amplitude_c"])
        self.rng = model.rng.stream("facility")
        # accumulators (reset every update)
        self.acc_upw_l = 0.0
        self.acc_chem_l: dict[str, float] = {}
        self.acc_n2_nm3 = 0.0
        self.acc_o2_nm3 = 0.0
        # chemical tanks
        self.tanks: dict[str, dict[str, Any]] = {}
        for c in cfg["chemicals"]:
            cap = _v(c["capacity_l"])
            self.tanks[c["id"]] = {"id": c["id"], "name": c["name"], "capacity_l": cap, "level_l": cap * 0.8,
                                   "reorder_fraction": _v(c["reorder_fraction"]), "lead_h": _v(c["delivery_lead_h"]),
                                   "price": _v(c["price_usd_per_l"]), "delivery_pending": False, "deliveries": 0,
                                   "use_l_per_h": 0.0}
        self.state: dict[str, Any] = {}
        self.totals = {"energy_mwh": 0.0, "city_water_m3": 0.0, "upw_m3": 0.0, "chem_l": 0.0, "n2_nm3": 0.0, "cost_usd": 0.0}
        tool_capex = sum(t.type.cost_musd for t in model.tools.values()) * 1e6
        self.depreciation_usd_per_day = tool_capex / (_v(cfg["costs"]["depreciation_years"]) * 365.0)
        self.facility_depreciation_usd_per_day = _v(cfg["costs"]["facility_capex_musd"]) * 1e6 / (
            _v(cfg["costs"]["facility_depreciation_years"]) * 365.0)
        self.maintenance_usd_per_day = tool_capex * _v(cfg["costs"]["maintenance_fraction_of_tool_capex_per_year"]) / 365.0

    # ------------------------------------------------------------------
    def outdoor_temp_c(self, t: float) -> float:
        clock = self.model.clock
        doy = clock.day_of_year(t)
        hour = clock.hour_of_day(t)
        return (self.t_mean + self.t_season * math.cos(2 * math.pi * (doy - 200) / 365.0)
                + self.t_diurnal * math.cos(2 * math.pi * (hour - 15.0) / 24.0))

    def daily_mean_temp_c(self, t: float) -> float:
        doy = self.model.clock.day_of_year(t)
        return self.t_mean + self.t_season * math.cos(2 * math.pi * (doy - 200) / 365.0)

    def consume(self, et: Any, wafers: int) -> None:
        self.acc_upw_l += et.upw_l_per_wafer * wafers
        for chem, litres in et.chem_l_per_wafer.items():
            self.acc_chem_l[chem] = self.acc_chem_l.get(chem, 0.0) + litres * wafers
        self.acc_n2_nm3 += et.n2_nm3_per_wafer * wafers
        self.acc_o2_nm3 += et.o2_nm3_per_wafer * wafers

    def _deliver(self, tank_id: str) -> None:
        tank = self.tanks[tank_id]
        tank["level_l"] = tank["capacity_l"]
        tank["delivery_pending"] = False
        tank["deliveries"] += 1
        self.model.alarms.event(self.model.engine.now, "info", "logistics", f"BCD:{tank_id}",
                                f"Bulk delivery received: {tank['name']} refilled")
        self.model.alarms.clear(self.model.engine.now, f"BCD:{tank_id}", "chemical_low")

    # ------------------------------------------------------------------
    def update(self, now: float, dt: float) -> dict[str, Any]:
        cfg = self.cfg
        el, cool, hvac, upw, water, gases, costs = (cfg["electrical"], cfg["cooling"], cfg["hvac"], cfg["upw"],
                                                     cfg["water"], cfg["gases"], cfg["costs"])
        hours = dt / 3600.0
        # ---- tools and sub-fab support equipment ----------------------------
        tool_kw = 0.0
        sub_kw = 0.0
        zone_tool_kw: dict[str, float] = {}
        down = 0
        for tool in self.model.tools.values():
            et = tool.type
            f = STATE_POWER_FACTOR[tool.state]
            kw = et.power_idle_kw + f * (et.power_run_kw - et.power_idle_kw) if tool.state in RUNNING else et.power_idle_kw * (f if f else 1.0)
            tool_kw += kw
            zone_tool_kw[tool.zone] = zone_tool_kw.get(tool.zone, 0.0) + kw
            run_kw, idle_kw = self.subfab_tool_kw[tool.id]
            sub_kw += run_kw if tool.state in RUNNING else idle_kw
            if tool.state in (E10.UDT, E10.SDT):
                down += 1
        # ---- cleanroom air systems (Phase 2) ----------------------------------
        t_out = self.outdoor_temp_c(now)
        crs = self.cleanroom.update(now, dt, zone_tool_kw, self.daily_mean_temp_c(now))
        ffu_kw = crs["ffu_kw"]
        oa_m3s = crs["oa_m3s"]
        exhaust_m3s = crs["exhaust_m3s"]
        lighting_kw = crs["lighting_w"] / 1000.0
        oa_sensible_w = AIR_DENSITY_KG_M3 * AIR_CP_J_KGK * oa_m3s * (t_out - _v(hvac["mau_supply_c"]))
        oa_cooling_w = max(oa_sensible_w, 0.0)
        oa_heating_w = max(-oa_sensible_w, 0.0)
        mau_fan_kw = oa_m3s * _v(hvac["mau_fan_pressure_pa"]) / _v(hvac["fan_efficiency"]) / 1000.0
        exhaust_fan_kw = exhaust_m3s * _v(hvac["exhaust_fan_pressure_pa"]) / _v(hvac["fan_efficiency"]) / 1000.0
        # ---- cooling plant ------------------------------------------------
        cooling_w = ((tool_kw + sub_kw) * 1000.0 * (1.0 - self.exhaust_share) + ffu_kw * 1000.0
                     + lighting_kw * 1000.0 + mau_fan_kw * 1000.0 + oa_cooling_w + crs["dehumid_w"] + crs["people_sensible_w"])
        cap_w = _v(cool["chiller_capacity_mw"]) * 1e6
        n_chillers = int(_v(cool["chiller_count"]))
        needed = math.ceil(cooling_w / (cap_w * _v(cool["chiller_max_load_fraction"])))
        running = min(needed, n_chillers)
        chiller_kw = cooling_w / _v(cool["chiller_cop"]) / 1000.0
        cooling_mw = cooling_w / 1e6
        pumps_kw = _v(cool["pump_kw_per_mw"]) * cooling_mw
        rejected_w = cooling_w + chiller_kw * 1000.0
        tower_fan_kw = _v(cool["tower_fan_kw_per_mw"]) * rejected_w / 1e6
        ct = cooling_tower_balance(rejected_w, _v(cool["cycles_of_concentration"]), _v(cool["drift_fraction"]),
                                   latent_heat_j_kg=_v(cool["latent_heat_mj_per_kg"]) * 1e6)
        redundancy_ok = needed + int(_v(cool["redundancy_units"])) <= n_chillers
        if not redundancy_ok:
            self.model.alarms.raise_alarm(now, "major", "cooling_redundancy", "CUB", f"Chiller plant below N+1: {needed} of {n_chillers} needed")
        else:
            self.model.alarms.clear(now, "CUB", "cooling_redundancy")
        heating_kw = (oa_heating_w + crs["humid_w"]) / _v(hvac["heating_cop"]) / 1000.0
        # ---- UPW and water -------------------------------------------------
        upw_used_m3h = self.acc_upw_l / 1000.0 / max(hours, 1e-9)
        upw_prod_m3h = upw_used_m3h + _v(upw["baseline_m3h"])
        upw_capacity = _v(upw["capacity_m3h"])
        upw_load = upw_prod_m3h / upw_capacity
        upw_feed_m3h = upw_prod_m3h / _v(upw["plant_recovery"])
        upw_kw = _v(upw["kwh_per_m3"]) * upw_prod_m3h
        resistivity = _v(upw["resistivity_mohm_cm"]) - 0.4 * max(0.0, upw_load - 0.9) - abs(self.rng.gauss(0.0, 0.005))
        toc = _v(upw["toc_ppb_nominal"]) * (1.0 + 0.5 * max(0.0, upw_load - 0.8)) + abs(self.rng.gauss(0.0, 0.03))
        reclaim_m3h = _v(water["reclaim_fraction"]) * upw_used_m3h
        domestic_m3h = _v(water["domestic_m3_per_day"]) / 24.0
        city_m3h = upw_feed_m3h + ct["makeup_m3h"] + domestic_m3h - reclaim_m3h
        wastewater_m3h = (upw_used_m3h - reclaim_m3h) + (upw_feed_m3h - upw_prod_m3h) + ct["blowdown_m3h"] + domestic_m3h
        wwt_kw = _v(water["wwt_kwh_per_m3"]) * wastewater_m3h
        # ---- gases ---------------------------------------------------------
        n2_nm3h = _v(gases["n2_baseline_nm3h"]) + self.acc_n2_nm3 / max(hours, 1e-9)
        asu_cap = _v(gases["asu_capacity_nm3h"])
        asu_kw = _v(gases["asu_kwh_per_nm3"]) * min(n2_nm3h, asu_cap)
        # ---- chemicals ----------------------------------------------------
        chem_out = []
        chem_cost = 0.0
        chem_total_lph = 0.0
        for tank_id, tank in self.tanks.items():
            used = self.acc_chem_l.get(tank_id, 0.0)
            tank["level_l"] = max(0.0, tank["level_l"] - used)
            tank["use_l_per_h"] = used / max(hours, 1e-9)
            chem_total_lph += tank["use_l_per_h"]
            chem_cost += used * tank["price"]
            if tank["level_l"] < tank["reorder_fraction"] * tank["capacity_l"] and not tank["delivery_pending"]:
                tank["delivery_pending"] = True
                self.model.alarms.raise_alarm(now, "info", "chemical_low", f"BCD:{tank_id}", f"{tank['name']} below reorder point - truck delivery scheduled")
                self.model.engine.schedule(tank["lead_h"] * 3600.0, self._deliver, tank_id)
            if tank["level_l"] <= 0.02 * tank["capacity_l"]:
                self.model.alarms.raise_alarm(now, "critical", "chemical_empty", f"BCD:{tank_id}", f"{tank['name']} tank nearly empty")
            else:
                self.model.alarms.clear(now, f"BCD:{tank_id}", "chemical_empty")
            chem_out.append({"id": tank_id, "name": tank["name"], "level_pct": round(100.0 * tank["level_l"] / tank["capacity_l"], 1),
                             "use_l_per_h": round(tank["use_l_per_h"], 2), "deliveries": tank["deliveries"],
                             "delivery_pending": tank["delivery_pending"]})
        # ---- electrical -----------------------------------------------------
        facility_kw = (sub_kw + ffu_kw + mau_fan_kw + exhaust_fan_kw + chiller_kw + pumps_kw + tower_fan_kw + upw_kw
                       + wwt_kw + asu_kw + _v(el["cda_kw"]) + _v(el["house_vacuum_kw"]) + lighting_kw + heating_kw)
        office_kw = _v(el["office_lab_load_mw"]) * 1000.0
        total_kw = tool_kw + facility_kw + office_kw
        mva = total_kw / 1000.0 / _v(el["power_factor"])
        n_tx = int(_v(el["main_transformers"]))
        rating = _v(el["transformer_rating_mva"])
        tx_loading = mva / (n_tx * rating)
        n1_ok = mva <= (n_tx - 1) * rating
        # ---- accounting -----------------------------------------------------
        energy_mwh = total_kw / 1000.0 * hours
        cost = (energy_mwh * 1000.0 * _v(costs["electricity_usd_per_kwh"]) + city_m3h * hours * _v(costs["water_usd_per_m3"])
                + chem_cost + n2_nm3h * hours * _v(costs["n2_usd_per_nm3"]))
        self.totals["energy_mwh"] += energy_mwh
        self.totals["city_water_m3"] += city_m3h * hours
        self.totals["upw_m3"] += upw_prod_m3h * hours
        self.totals["chem_l"] += sum(self.acc_chem_l.values())
        self.totals["n2_nm3"] += n2_nm3h * hours
        self.totals["cost_usd"] += cost
        utility_cost_per_day = cost / max(hours, 1e-9) * 24.0
        self.acc_upw_l = 0.0
        self.acc_chem_l = {}
        self.acc_n2_nm3 = 0.0
        self.acc_o2_nm3 = 0.0

        self.state = {
            "t": now,
            "outdoor_temp_c": round(t_out, 2),
            "electrical": {
                "total_mw": round(total_kw / 1000.0, 3), "tools_mw": round(tool_kw / 1000.0, 3),
                "facility_mw": round(facility_kw / 1000.0, 3), "office_mw": round(office_kw / 1000.0, 3),
                "breakdown_kw": {
                    "process_tools": round(tool_kw), "subfab_pumps_abatement": round(sub_kw), "ffu_fans": round(ffu_kw),
                    "make_up_air_fans": round(mau_fan_kw), "exhaust_fans": round(exhaust_fan_kw), "chillers": round(chiller_kw),
                    "chw_cw_pumps": round(pumps_kw), "cooling_tower_fans": round(tower_fan_kw), "upw_plant": round(upw_kw),
                    "wastewater": round(wwt_kw), "n2_plant": round(asu_kw), "cda": round(_v(el["cda_kw"])),
                    "house_vacuum": round(_v(el["house_vacuum_kw"])), "lighting": round(lighting_kw), "oa_heating_humidification": round(heating_kw),
                    "offices_labs": round(office_kw)},
                "apparent_mva": round(mva, 2), "transformer_loading": round(tx_loading, 3), "n_minus_1_ok": n1_ok,
                "energy_mwh_total": round(self.totals["energy_mwh"], 1),
            },
            "cooling": {
                "load_mw": round(cooling_mw, 3), "chillers_running": running, "chillers_total": n_chillers,
                "chiller_power_kw": round(chiller_kw), "cop": _v(cool["chiller_cop"]), "redundancy_ok": redundancy_ok,
                "oa_cooling_mw": round(oa_cooling_w / 1e6, 3), "oa_heating_mw": round(oa_heating_w / 1e6, 3),
                "dehumidification_mw": round(crs["dehumid_w"] / 1e6, 3), "humidification_mw": round(crs["humid_w"] / 1e6, 3),
                "dry_coil_mw": round(crs["dcc_w"] / 1e6, 3),
                "tower": {k: round(v, 2) for k, v in ct.items()},
            },
            "hvac": {"outdoor_air_m3_s": round(oa_m3s, 1), "exhaust_m3_s": round(exhaust_m3s, 1),
                     "ffu_total": self.cleanroom.state["air_path"]["ffu_total"],
                     "ffu_failed": self.cleanroom.state["air_path"]["ffu_failed"], "ffu_power_kw": round(ffu_kw),
                     "dehumidification_kw": round(crs["dehumid_w"] / 1000.0), "humidification_kw": round(crs["humid_w"] / 1000.0)},
            "cleanroom": crs["zones"],
            "cleanroom_system": self.cleanroom.state,
            "upw": {"production_m3h": round(upw_prod_m3h, 1), "used_m3h": round(upw_used_m3h, 1), "capacity_m3h": upw_capacity,
                    "load_fraction": round(upw_load, 3), "feed_m3h": round(upw_feed_m3h, 1), "resistivity_mohm_cm": round(resistivity, 3),
                    "toc_ppb": round(toc, 3), "power_kw": round(upw_kw)},
            "water": {"city_water_m3h": round(city_m3h, 1), "city_water_m3_per_day": round(city_m3h * 24.0),
                      "reclaim_m3h": round(reclaim_m3h, 1), "wastewater_m3h": round(wastewater_m3h, 1),
                      "cooling_tower_makeup_m3h": round(ct["makeup_m3h"], 1), "domestic_m3h": round(domestic_m3h, 1),
                      "recycle_rate": round(reclaim_m3h / max(city_m3h + reclaim_m3h, 1e-9), 3)},
            "gases": {"n2_nm3h": round(n2_nm3h), "asu_capacity_nm3h": asu_cap, "asu_load": round(n2_nm3h / asu_cap, 3)},
            "chemicals": chem_out,
            "chemical_use_l_per_day": round(chem_total_lph * 24.0, 1),
            "costs": {"utilities_usd_per_day": round(utility_cost_per_day), "depreciation_usd_per_day": round(self.depreciation_usd_per_day),
                      "facility_depreciation_usd_per_day": round(self.facility_depreciation_usd_per_day),
                      "maintenance_usd_per_day": round(self.maintenance_usd_per_day),
                      "labor_usd_per_day": _v(costs["labor_usd_per_day"]), "provenance": "FICTIONAL"},
            "tools_down": down,
        }
        return self.state
