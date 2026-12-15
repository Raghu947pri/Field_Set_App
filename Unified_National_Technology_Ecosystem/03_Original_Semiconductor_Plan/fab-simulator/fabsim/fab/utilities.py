"""Facility and utility systems: electrical load, cooling plant, HVAC/cleanroom,
UPW, water balance, bulk gases and chemical distribution.

All models are SIMPLIFIED steady-state or lumped balances evaluated every
``utility_update_interval_s`` of simulated time:

* Tool power depends on the SEMI E10 state (run / idle / maintenance factors).
* Heat removal: tool and fan power become chilled-water load (minus a share
  leaving with exhaust); outdoor (make-up) air adds sensible load or heating.
  Latent loads are not modelled.
* Chillers stage on to meet load (N+1 standby); cooling towers follow the
  standard evaporation / blowdown balance.
* Cleanroom zones: FFU recirculation airflow and fan-law power, a lumped thermal
  model with PI-controlled supply air, orifice-equation pressurisation with door
  openings, and a well-mixed particle balance converted to an ISO 14644-1 class.
* UPW / water: consumption accumulated per processed wafer, plant recovery,
  reclaim of rinse water, cooling-tower make-up.
* Chemicals: tank levels in the bulk chemical building, reorder point and
  truck-delivery lead time (logistics events).
"""

from __future__ import annotations

import math
from typing import TYPE_CHECKING, Any

from ..physics import cleanroom as cr
from ..physics.constants import AIR_CP_J_KGK, AIR_DENSITY_KG_M3
from ..physics.thermal import LumpedZone
from ..physics.water import cooling_tower_balance
from ..provenance import value_of
from .tool import E10

if TYPE_CHECKING:  # pragma: no cover
    from .model import FabModel

STATE_POWER_FACTOR = {E10.PRD: 1.0, E10.ENG: 0.8, E10.SBY: 0.0, E10.SDT: 0.6, E10.UDT: 0.5, E10.NST: 0.2}
EXHAUST_HEAT_SHARE = 0.10


def _v(raw: Any) -> float:
    return float(value_of(raw))


class CleanroomZone:
    def __init__(self, zone: dict[str, Any], design: dict[str, Any], door_area: float) -> None:
        self.id = zone["id"]
        self.name = zone["name"]
        self.building = zone["building"]
        x0, y0, x1, y1 = zone["rect"]
        self.area_m2 = (x1 - x0) * (y1 - y0)
        self.iso_spec = _v(zone["iso_class"])
        self.coverage = _v(zone["ffu_coverage"])
        self.velocity = _v(zone["face_velocity_mps"])
        self.recirc_m3_s = self.area_m2 * self.coverage * self.velocity
        self.ffu_count = cr.ffu_count(self.area_m2, self.coverage, _v(design["ffu_module_area_m2"]))
        self.ffu_power_w = cr.ffu_power_w(self.ffu_count, self.velocity, _v(design["ffu_nominal_velocity_mps"]),
                                          _v(design["ffu_power_nominal_w"]))
        self.filter_eff = _v(design["filter_efficiency_ulpa_u15"]) if self.iso_spec <= 5 else _v(design["filter_efficiency_hepa_h14"])
        self.leak_area_m2 = self.area_m2 * _v(design["leakage_area_per_m2_floor"])
        self.door_area_m2 = door_area
        self.cd = _v(design["orifice_cd"])
        self.dp_setpoint = _v(design["pressure_setpoint_pa"])
        avg_door_frac = _v(design["entries_per_hour_per_zone"]) * _v(design["door_open_s_per_entry"]) / 3600.0
        self.design_offset_m3_s = cr.offset_for_pressure_m3_s(self.dp_setpoint, self.leak_area_m2 + avg_door_frac * door_area, self.cd)
        heat_capacity = _v(design["zone_thermal_mass_factor"]) * AIR_DENSITY_KG_M3 * AIR_CP_J_KGK * self.area_m2 * 7.0
        self.thermal = LumpedZone(heat_capacity, self.recirc_m3_s, _v(design["room_temp_setpoint_c"]), _v(design["supply_temp_setpoint_c"]))
        self.people_mean = _v(design["people_per_1000_m2"]) * self.area_m2 / 1000.0
        self.state: dict[str, Any] = {}


class Facility:
    def __init__(self, model: "FabModel") -> None:
        self.model = model
        cfg = model.data.utilities
        self.cfg = cfg
        layout = model.data.fab_layout
        self.design = layout["cleanroom_design"]
        door = {a["building"]: a["door_area_m2"] for a in layout.get("airlocks", []) if a["kind"] == "personnel"}
        self.zones = [CleanroomZone(z, self.design, door.get(z["building"], 2.0)) for z in layout["zones"]]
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
        self.fe_tool_count = sum(1 for t in model.tools.values() if t.building == "FAB1")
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
        # ---- tools -------------------------------------------------------
        tool_kw = 0.0
        zone_tool_kw: dict[str, float] = {}
        exhaust_m3s = 0.0
        down = 0
        for tool in self.model.tools.values():
            et = tool.type
            f = STATE_POWER_FACTOR[tool.state]
            kw = et.power_idle_kw + f * (et.power_run_kw - et.power_idle_kw) if tool.state in (E10.PRD, E10.ENG) else et.power_idle_kw * (f if f else 1.0)
            tool_kw += kw
            zone_tool_kw[tool.zone] = zone_tool_kw.get(tool.zone, 0.0) + kw
            exhaust_m3s += et.exhaust_m3h / 3600.0
            if tool.state in (E10.UDT, E10.SDT):
                down += 1
        pump_kw = _v(el["pump_abatement_kw_per_tool"]) * self.fe_tool_count
        # ---- cleanroom zones ---------------------------------------------
        t_out = self.outdoor_temp_c(now)
        heat_to_air_frac = _v(self.design["heat_to_air_fraction"])
        people_heat = _v(self.design["people_heat_w"])
        emission_person = _v(self.design["particle_emission_per_person_s"])
        emission_tool = _v(self.design["tool_particle_emission_per_m2_s"])
        c_out = _v(self.design["outdoor_particles_per_m3"])
        mau_eff = _v(self.design["mau_filter_efficiency"])
        entries_h = _v(self.design["entries_per_hour_per_zone"])
        door_s = _v(self.design["door_open_s_per_entry"])
        alarm_dp = _v(self.design["pressure_alarm_pa"])
        ffu_kw = 0.0
        total_area = 0.0
        offset_total = 0.0
        zones_out = []
        for z in self.zones:
            total_area += z.area_m2
            ffu_kw += z.ffu_power_w / 1000.0
            people = self._poisson(z.people_mean)
            heat_w = (heat_to_air_frac * zone_tool_kw.get(z.id, 0.0) * 1000.0 + z.ffu_power_w
                      + _v(el["lighting_w_per_m2"]) * z.area_m2 + people * people_heat)
            temp = z.thermal.step(heat_w, dt)
            entries = self._poisson(entries_h * hours)
            door_frac = min(1.0, entries * door_s / max(dt, 1.0))
            leak = z.leak_area_m2 + door_frac * z.door_area_m2
            dp = cr.pressure_from_offset_pa(z.design_offset_m3_s, leak, z.cd)
            offset_total += z.design_offset_m3_s
            oa_zone = z.design_offset_m3_s
            gen = people * emission_person + emission_tool * z.area_m2
            conc = cr.steady_state_concentration(gen, z.recirc_m3_s, z.filter_eff, oa_zone, c_out, mau_eff)
            iso = cr.iso_class_from_concentration(conc, 0.5)
            rh = _v(self.design["rh_setpoint_pct"]) + self.rng.gauss(0.0, 0.4)
            z.state = {
                "id": z.id, "name": z.name, "building": z.building, "area_m2": round(z.area_m2),
                "iso_spec": z.iso_spec, "iso_actual": round(iso, 2), "particles_0p5_m3": round(conc, 1),
                "iso_limit_0p5_m3": cr.iso_class_limit(z.iso_spec, 0.5),
                "temperature_c": round(temp, 3), "supply_air_c": round(z.thermal.supply_c, 3),
                "rh_pct": round(rh, 2), "dp_pa": round(dp, 2), "people": people, "ffu_count": z.ffu_count,
                "recirc_m3_s": round(z.recirc_m3_s, 1), "face_velocity_mps": z.velocity, "ffu_coverage": z.coverage,
                "filter": "ULPA U15" if z.iso_spec <= 5 else "HEPA H14", "heat_to_air_kw": round(heat_w / 1000.0, 1),
                "status": "OK",
            }
            alarms = self.model.alarms
            if dp < alarm_dp:
                z.state["status"] = "ALARM"
                alarms.raise_alarm(now, "critical", "cleanroom_pressure", z.id, f"{z.name}: differential pressure {dp:.1f} Pa below {alarm_dp:.0f} Pa")
            else:
                alarms.clear(now, z.id, "cleanroom_pressure")
            if iso > z.iso_spec:
                z.state["status"] = "ALARM"
                alarms.raise_alarm(now, "critical", "cleanroom_particles", z.id, f"{z.name}: particle level ISO {iso:.1f} exceeds ISO {z.iso_spec:.0f}")
            else:
                alarms.clear(now, z.id, "cleanroom_particles")
            zones_out.append(z.state)
        oa_m3s = exhaust_m3s + offset_total
        oa_sensible_w = AIR_DENSITY_KG_M3 * AIR_CP_J_KGK * oa_m3s * (t_out - _v(hvac["mau_supply_c"]))
        oa_cooling_w = max(oa_sensible_w, 0.0)
        oa_heating_w = max(-oa_sensible_w, 0.0)
        mau_fan_kw = oa_m3s * _v(hvac["mau_fan_pressure_pa"]) / _v(hvac["fan_efficiency"]) / 1000.0
        exhaust_fan_kw = exhaust_m3s * _v(hvac["exhaust_fan_pressure_pa"]) / _v(hvac["fan_efficiency"]) / 1000.0
        lighting_kw = _v(el["lighting_w_per_m2"]) * total_area / 1000.0
        # ---- cooling plant ------------------------------------------------
        cooling_w = ((tool_kw + pump_kw) * 1000.0 * (1.0 - EXHAUST_HEAT_SHARE) + ffu_kw * 1000.0
                     + lighting_kw * 1000.0 + mau_fan_kw * 1000.0 + oa_cooling_w)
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
        heating_kw = oa_heating_w / _v(hvac["heating_cop"]) / 1000.0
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
        facility_kw = (pump_kw + ffu_kw + mau_fan_kw + exhaust_fan_kw + chiller_kw + pumps_kw + tower_fan_kw + upw_kw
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
                    "process_tools": round(tool_kw), "subfab_pumps_abatement": round(pump_kw), "ffu_fans": round(ffu_kw),
                    "make_up_air_fans": round(mau_fan_kw), "exhaust_fans": round(exhaust_fan_kw), "chillers": round(chiller_kw),
                    "chw_cw_pumps": round(pumps_kw), "cooling_tower_fans": round(tower_fan_kw), "upw_plant": round(upw_kw),
                    "wastewater": round(wwt_kw), "n2_plant": round(asu_kw), "cda": round(_v(el["cda_kw"])),
                    "house_vacuum": round(_v(el["house_vacuum_kw"])), "lighting": round(lighting_kw), "oa_heating": round(heating_kw),
                    "offices_labs": round(office_kw)},
                "apparent_mva": round(mva, 2), "transformer_loading": round(tx_loading, 3), "n_minus_1_ok": n1_ok,
                "energy_mwh_total": round(self.totals["energy_mwh"], 1),
            },
            "cooling": {
                "load_mw": round(cooling_mw, 3), "chillers_running": running, "chillers_total": n_chillers,
                "chiller_power_kw": round(chiller_kw), "cop": _v(cool["chiller_cop"]), "redundancy_ok": redundancy_ok,
                "oa_cooling_mw": round(oa_cooling_w / 1e6, 3), "oa_heating_mw": round(oa_heating_w / 1e6, 3),
                "tower": {k: round(v, 2) for k, v in ct.items()},
            },
            "hvac": {"outdoor_air_m3_s": round(oa_m3s, 1), "exhaust_m3_s": round(exhaust_m3s, 1),
                     "ffu_total": sum(z.ffu_count for z in self.zones), "ffu_power_kw": round(ffu_kw)},
            "cleanroom": zones_out,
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

    def _poisson(self, mean: float) -> int:
        if mean <= 0:
            return 0
        if mean > 30:
            return max(0, int(round(self.rng.gauss(mean, math.sqrt(mean)))))
        limit = math.exp(-mean)
        k, p = 0, 1.0
        while True:
            p *= self.rng.random()
            if p <= limit:
                return k
            k += 1
