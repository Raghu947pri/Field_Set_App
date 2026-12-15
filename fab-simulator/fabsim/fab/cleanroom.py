"""Cleanroom systems (roadmap Phase 2), evaluated with every facility update.

1. **Air path.** Each zone's FFUs (quadratic fan curves set up through the design point)
   push air through the filters (pressure drop proportional to velocity; litho adds an
   AMC chemical layer), the perforated raised floor and the waffle slab (orifice equation
   on the open area), then the shared return path of the fab: sub-fab, return chases and
   dry cooling coils (turbulent losses that scale with the total flow). The operating
   point gives face velocity, recirculation flow, the pressure budget and fan power.
   FFUs fail at random and are repaired.
2. **Pressurisation network.** Gowning stages, air showers, ballroom, litho enclosure,
   material airlock, AMHS bridge and back-end cleanrooms, linked by envelope leakage,
   doors and openings (CONTAM-style power law, ``physics.airflow_network``). Make-up air
   is set at design so that the time-averaged pressures meet the cascade set points; at
   run time doors open with the traffic of the moment (people, material, AGV moves of
   the simulated lots), interlocked doors never open together, and pressures dip.
3. **Personnel.** Two 12 h shifts, head-counts per building, gowning-chain transits with
   a surge at each shift change, people spread over zones in proportion to tools.
4. **Humidity.** Moisture balance of each building's air system with make-up-air
   dew-point control (psychrometrics) and latent gains from people; the MAU
   dehumidification and humidification loads go to the cooling and heating plants.
5. **Particles** (well-mixed zone indicator) from the actual airflow and occupancy;
   simulated **ISO 14644-1 classification tests** on demand.
6. **Operator scenarios**: hold a door open, trip make-up air units, fail FFUs, add a
   particle source (maintenance activity) - to exercise alarms and the physics.
"""

from __future__ import annotations

import math
from typing import TYPE_CHECKING, Any

from ..layout.cleanroom_architecture import CleanroomArchitecture, sample_grid
from ..physics import cleanroom as cr
from ..physics import psychrometrics as psy
from ..physics.airflow_network import Link, flow_coefficient, solve_network
from ..physics.constants import AIR_CP_J_KGK, AIR_DENSITY_KG_M3
from ..physics.fans import QuadraticFan, fan_power_w, operating_point
from ..physics.thermal import LumpedZone
from ..provenance import value_of

if TYPE_CHECKING:  # pragma: no cover
    from .model import FabModel

RHO = AIR_DENSITY_KG_M3
PCW_CP_J_KGK = 4186.0
WATER_DENSITY = 1000.0
FAB_AIR_HEIGHT_M = 19.1  # sub-fab + waffle + raised floor + cleanroom + plenum air column of Fab 1
BACKEND_AIR_FACTOR = 1.6  # back-end air-system volume relative to the room volume (ceiling void, returns)
HUMIDITY_GAIN = 0.6  # proportional correction of the MAU dew point on the room humidity error (SIMPLIFIED)
DOMAIN_OF_BUILDING = {"FAB1": "FAB1", "GOWN": "FAB1", "TEST": "TEST", "AP": "AP"}
COMMANDS = ("hold_door", "mau_trip", "ffu_fail", "particle_source", "clear")


def _v(raw: Any, default: float | None = None) -> float:
    return float(value_of(raw, default))


def _poisson(rng: Any, mean: float) -> int:
    if mean <= 0:
        return 0
    if mean > 50:
        return max(0, int(round(rng.gauss(mean, math.sqrt(mean)))))
    limit = math.exp(-mean)
    k, p = 0, 1.0
    while True:
        p *= rng.random()
        if p <= limit:
            return k
        k += 1


class ZoneAir:
    """Recirculation air path of one cleanroom zone (all FFUs of the zone are identical)."""

    def __init__(self, zone: dict[str, Any], floor_z: float, ffu_count: int, data: dict[str, Any]) -> None:
        ap, design = data["air_path"], data["design"]
        self.id = zone["id"]
        self.name = zone["name"]
        self.building = zone["building"]
        self.fab = self.building == "FAB1"
        x0, y0, x1, y1 = zone["rect"]
        self.rect = list(zone["rect"])
        self.area = (x1 - x0) * (y1 - y0)
        self.height = _v(design["cleanroom_height_m"]) if self.fab else _v(design["backend_ceiling_height_m"])
        self.volume = self.area * self.height
        self.floor_z = floor_z
        self.iso = _v(zone["iso_class"])
        self.filter = "ULPA_U15" if self.iso <= 5 else "HEPA_H14"
        filt = ap["filters"][self.filter]
        self.filter_eff = _v(filt["efficiency"])
        module = _v(ap["ffu"]["module_m"])
        self.module_area = module * module
        self.n_ffu = max(ffu_count, 1)
        self.failed = 0
        self.v_design = _v(zone["face_velocity_mps"])
        self.q_design = self.module_area * self.v_design
        # linear (filter media) coefficients per FFU flow, Pa per m3/s
        self.a_filter = _v(filt["initial_dp_pa"]) / (self.module_area * _v(filt["rated_velocity_mps"]))
        self.a_amc = _v(ap["amc_filter_dp_pa"]) / self.q_design if (self.fab and self.iso <= 5) else 0.0
        if self.fab:
            iso_key = str(int(round(self.iso)))
            frac = _v(ap["raised_floor"]["perforated_fraction_by_iso"][iso_key])
            self.floor_open = frac * _v(ap["raised_floor"]["tile_open_area"])
            self.floor_cd = _v(design["orifice_cd"])
            self.waffle_open = _v(ap["waffle_slab"]["free_area"])
            self.waffle_cd = _v(ap["waffle_slab"]["cd"])
            self.b_backend = 0.0
        else:
            self.floor_open = self.waffle_open = 1.0
            self.floor_cd = self.waffle_cd = 1.0
            self.b_backend = _v(ap["backend_return_dp_pa"]) / self.q_design**2
        self.fan: QuadraticFan | None = None
        self.q = self.q_design
        self.dp = 0.0

    @property
    def active(self) -> int:
        return max(self.n_ffu - self.failed, 0)

    def b_floor(self, n_active: int) -> float:
        """Quadratic coefficient (Pa per (m3/s per FFU)^2) of the perforated floor for n active FFUs."""
        if not self.fab:
            return 0.0
        return 0.5 * RHO * (n_active / (self.area * self.floor_cd * self.floor_open)) ** 2

    def b_waffle(self, n_active: int) -> float:
        if not self.fab:
            return 0.0
        return 0.5 * RHO * (n_active / (self.area * self.waffle_cd * self.waffle_open)) ** 2

    def system(self, n_active: int) -> tuple[float, float]:
        return self.a_filter + self.a_amc, self.b_floor(n_active) + self.b_waffle(n_active) + self.b_backend

    def design_fan(self, c_return: float, shutoff_ratio: float) -> None:
        a, b = self.system(self.n_ffu)
        dp_design = c_return + a * self.q_design + b * self.q_design**2
        self.fan = QuadraticFan.through_design(self.q_design, dp_design, shutoff_ratio)

    def solve(self, c_return: float) -> float:
        """Operating point for the current number of running FFUs; returns the zone flow."""
        n = self.active
        if n == 0 or self.fan is None:
            self.q, self.dp = 0.0, 0.0
            return 0.0
        a, b = self.system(n)
        self.q, self.dp = operating_point(self.fan, a, b, c_return)
        return n * self.q

    def breakdown(self) -> dict[str, float]:
        n = self.active
        out = {"filter": self.a_filter * self.q}
        if self.a_amc:
            out["amc_filter"] = self.a_amc * self.q
        if self.fab:
            out["raised_floor"] = self.b_floor(n) * self.q**2
            out["waffle_slab"] = self.b_waffle(n) * self.q**2
        else:
            out["return_and_coil"] = self.b_backend * self.q**2
        return out


class CleanroomSystem:
    def __init__(self, model: "FabModel") -> None:
        self.model = model
        d = model.data.cleanroom
        self.data = d
        self.design = d["design"]
        self.ap = d["air_path"]
        self.pers = d["personnel"]
        self.rng = model.rng.stream("cleanroom")
        self.rng_cert = model.rng.stream("certification")
        fab = model.campus.buildings[d.get("building", "FAB1")]
        self.design_loads = self._design_loads()
        self.arch = CleanroomArchitecture(d, model.zone_layouts, fab.rect, fab.raw.get("levels", []), model.catalog,
                                          self.design_loads)
        # ---- zones and shared return path -----------------------------------------
        self.zones: dict[str, ZoneAir] = {}
        for zl in model.zone_layouts:
            zid = zl.zone["id"]
            self.zones[zid] = ZoneAir(zl.zone, zl.stocker.z, self.arch.ffu_by_zone[zid], d)
        self.tools_per_zone: dict[str, int] = {}
        for tool in model.tools.values():
            self.tools_per_zone[tool.zone] = self.tools_per_zone.get(tool.zone, 0) + 1
        dc = self.ap["dry_coil"]
        self.q_fab_design = sum(z.n_ffu * z.q_design for z in self.zones.values() if z.fab)
        self.coil_face_area = self.arch.chase_face_area_m2
        self.coil_v_design = self.q_fab_design / self.coil_face_area
        self.coil_exp = _v(dc["dp_exponent"])
        self.dp_subfab_d = _v(self.ap["subfab_dp_pa"])
        self.dp_chase_d = _v(self.ap["chase_dp_pa"])
        self.dp_coil_d = _v(dc["dp_at_design_pa"]) * (self.coil_v_design / _v(dc["design_face_velocity_mps"])) ** self.coil_exp
        shutoff = _v(self.ap["ffu"]["shutoff_to_design_dp"])
        c_return = self.dp_subfab_d + self.dp_chase_d + self.dp_coil_d
        for z in self.zones.values():
            z.design_fan(c_return if z.fab else 0.0, shutoff)
        self.q_fab = self.q_fab_design
        self.ffu_repairs: list[tuple[float, str]] = []
        mass = _v(self.design["zone_thermal_mass_factor"])
        t_room = _v(self.design["room_temp_setpoint_c"])
        t_supply = _v(self.design["supply_temp_setpoint_c"])
        self.thermal = {zid: LumpedZone(mass * RHO * AIR_CP_J_KGK * z.volume, z.n_ffu * z.q_design, t_room, t_supply)
                        for zid, z in self.zones.items()}
        # ---- pressurisation network ------------------------------------------------
        self._moves_seen: dict[str, int] = {}
        self.traffic_ema: dict[str, float] = {}
        self._build_network()
        # ---- humidity domains (one make-up air system per building) ----------------
        self.w_set = psy.humidity_ratio(t_room, _v(self.design["rh_setpoint_pct"]) / 100.0)
        self.domains: dict[str, dict[str, Any]] = {}
        for name in ("FAB1", "TEST", "AP"):
            zones = [zid for zid, z in self.zones.items() if DOMAIN_OF_BUILDING.get(z.building) == name]
            nodes = [i for i, s in enumerate(self.spaces) if DOMAIN_OF_BUILDING.get(s.get("building", "")) == name]
            if name == "FAB1":
                x0, y0, x1, y1 = fab.rect
                volume = (x1 - x0) * (y1 - y0) * FAB_AIR_HEIGHT_M
            else:
                volume = sum(self.zones[z].volume for z in zones) * BACKEND_AIR_FACTOR
            oa = sum(max(self.supply[i], 0.0) for i in nodes)
            self.domains[name] = {"zones": zones, "nodes": nodes, "volume": volume, "oa_design_m3s": oa, "oa_m3s": oa,
                                  "w": self.w_set, "w_supply": self.w_set, "g_est": 0.0, "g_kg_h": 0.0, "people": 0.0}
        # ---- state ----------------------------------------------------------------------
        self.zone_people: dict[str, int] = {zid: 0 for zid in self.zones}
        self.zone_particles: dict[str, float] = {}
        c_out = _v(self.design["outdoor_particles_per_m3"])
        for zid, z in self.zones.items():  # design state before the first update (no people)
            gen = _v(self.design["tool_particle_emission_per_m2_s"]) * z.area
            self.zone_particles[zid] = cr.steady_state_concentration(gen, z.n_ffu * z.q_design, z.filter_eff, 0.0, c_out)
        self.forced_doors: dict[str, float] = {}
        self.mau_derate: dict[str, tuple[float, float]] = {}
        self.ffu_forced: dict[str, tuple[float, int]] = {}
        self.extra_sources: dict[str, tuple[float, float]] = {}
        self.certifications: dict[str, dict[str, Any]] = {}
        self._streak: dict[tuple[str, str], int] = {}
        self.state: dict[str, Any] = {}

    # ================================================================ design
    def _design_loads(self) -> dict[str, float]:
        """Design flows of the sub-fab mains (sizing basis of the architecture)."""
        m = self.model
        design = m.data.cleanroom["design"]
        mains = m.data.cleanroom["subfab"]["mains"]
        pcw_share = 1.0 - _v(design["heat_to_air_fraction"]) - _v(design["heat_to_exhaust_fraction"])
        fab_tools = [t for t in m.tools.values() if t.building == "FAB1"]
        pcw_w = sum(t.type.power_run_kw for t in fab_tools) * 1000.0 * pcw_share
        pcw = pcw_w / (PCW_CP_J_KGK * WATER_DENSITY * _v(mains["pcw_dt_k"]))
        upw_l_per_wafer = sum(s.sampling * m.catalog[s.group].upw_l_per_wafer for s in m.route.steps
                              if m.catalog[s.group].building == "FAB1")
        upw = upw_l_per_wafer * m.wafer_starts_per_day / 86400.0 / 1000.0 * _v(mains["upw_peak_factor"])
        util = m.data.utilities
        line = _v(mains["gas_line_pressure_bar_abs"]) / 1.01325  # normal -> line volume ratio
        n2_nm3h = _v(util["gases"]["n2_baseline_nm3h"]) * _v(mains["n2_peak_factor"])
        cda_nm3h = _v(util["electrical"]["cda_kw"]) / _v(mains["cda_specific_kwh_per_nm3"])
        spine_y = self._spine_y()
        ex_n = sum(t.type.exhaust_m3h for t in fab_tools if t.placement.y > spine_y) / 3600.0
        ex_s = sum(t.type.exhaust_m3h for t in fab_tools if t.placement.y <= spine_y) / 3600.0
        return {"pcw_m3s": pcw, "pcw_heat_mw": pcw_w / 1e6, "upw_m3s": upw, "n2_nm3h": n2_nm3h, "n2_m3s": n2_nm3h / 3600.0 / line,
                "cda_nm3h": cda_nm3h, "cda_m3s": cda_nm3h / 3600.0 / line, "exhaust_m3s": ex_n + ex_s,
                "exhaust_N_m3s": ex_n, "exhaust_S_m3s": ex_s, "spine_y": spine_y}

    def _spine_y(self) -> float:
        spine = self.model.data.fab_layout["amhs"].get("spine", {})
        return float(value_of(spine.get("y", 530.0)))

    def _build_network(self) -> None:
        d = self.data
        self.spaces = d["spaces"]
        self.node_index = {s["id"]: i for i, s in enumerate(self.spaces)}
        self.rank = {s["id"]: int(s["rank"]) for s in self.spaces}
        self.targets = [float(s["fixed_pa"]) if "fixed_pa" in s else _v(s["target_pa"]) for s in self.spaces]
        self.fixed = {self.node_index[s["id"]]: float(s["fixed_pa"]) for s in self.spaces if "fixed_pa" in s}
        self.cd = _v(self.design["orifice_cd"])
        self.n_crack = _v(self.design["crack_flow_exponent"])
        self.dp_ref = _v(self.design["leakage_reference_pa"])
        leak_per_m2 = _v(d["envelope_leakage_m2_per_m2"])
        out = self.node_index["OUT"]
        self.zone_node: dict[str, str] = {}
        for s in self.spaces:
            for z in s.get("zones", []):
                self.zone_node[z] = s["id"]
        self.node_area: dict[str, float] = {}
        for zid, z in self.zones.items():
            node = self.zone_node.get(zid)
            if node:
                self.node_area[node] = self.node_area.get(node, 0.0) + z.area
        exhaust = [0.0] * len(self.spaces)
        for tool in self.model.tools.values():
            node = self.zone_node.get(tool.zone)
            if node:
                exhaust[self.node_index[node]] += tool.type.exhaust_m3h / 3600.0
        for s in self.spaces:
            if "exhaust_m3s" in s:
                exhaust[self.node_index[s["id"]]] += _v(s["exhaust_m3s"])
        self.exhaust = exhaust
        self.fixed_links: list[tuple[str, Link]] = []
        for s in self.spaces:
            env = float(s.get("envelope_m2", 0) or 0)
            if env > 0:
                c = flow_coefficient(env * leak_per_m2, self.n_crack, self.cd, self.dp_ref)
                self.fixed_links.append((f"ENV_{s['id']}", Link(self.node_index[s["id"]], out, c, self.n_crack)))
        self.doors: list[dict[str, Any]] = []
        for lk in d["links"]:
            a, b = self.node_index[lk["a"]], self.node_index[lk["b"]]
            if lk["kind"] == "opening":
                c = flow_coefficient(_v(lk["area_m2"]), 0.5, self.cd, self.dp_ref)
                self.fixed_links.append((lk["id"], Link(a, b, c, 0.5)))
            else:
                self.doors.append({"id": lk["id"], "a": a, "b": b, "a_id": lk["a"], "b_id": lk["b"],
                                   "open_area": _v(lk["open_area_m2"]), "closed_area": _v(lk["closed_area_m2"]),
                                   "traffic": lk["traffic"], "open_s": _v(lk["open_s"]), "interlock": lk.get("interlock")})
        self.door_by_id = {door["id"]: door for door in self.doors}
        # Design make-up air (constant-volume offset control): every node receives its exhaust
        # plus the net leakage outflow at the set points with all doors closed. Door openings
        # then show as transient dips, as in a real fab without active room-pressure control.
        links = self._links_for({door["id"]: (door["closed_area"], self.n_crack) for door in self.doors})
        supply = list(exhaust)
        for _, link in links:
            dp = self.targets[link.a] - self.targets[link.b]
            q = math.copysign(link.c * abs(dp) ** link.n, dp) if dp else 0.0
            supply[link.a] += q
            supply[link.b] -= q
        for i in self.fixed:
            supply[i] = 0.0
        self.supply = supply
        self.pressures = list(self.targets)

    def _links_for(self, door_areas: dict[str, tuple[float, float]]) -> list[tuple[str, Link]]:
        links = list(self.fixed_links)
        for door in self.doors:
            area, n = door_areas[door["id"]]
            links.append((door["id"], Link(door["a"], door["b"], flow_coefficient(area, n, self.cd, self.dp_ref), n)))
        return links

    # ================================================================ traffic
    def _shift(self, now: float) -> tuple[bool, float]:
        """(day shift?, signed hours from the nearest shift change)."""
        start = _v(self.pers["day_shift_start_h"])
        length = _v(self.pers["shift_length_h"])
        hour = self.model.clock.hour_of_day(now)
        day = (hour - start) % 24.0 < length
        changes = (start % 24.0, (start + length) % 24.0)
        signed = min((((hour - c + 12.0) % 24.0) - 12.0 for c in changes), key=abs)
        return day, signed

    def headcount(self, building: str, now: float) -> int:
        hc = self.pers["headcount"].get(building)
        if not hc:
            return 0
        return int(_v(hc["day"] if self._shift(now)[0] else hc["night"]))

    def _mean_headcount(self, building: str) -> float:
        hc = self.pers["headcount"].get(building)
        if not hc:
            return 0.0
        length = _v(self.pers["shift_length_h"])
        return (_v(hc["day"]) * length + _v(hc["night"]) * (24.0 - length)) / 24.0

    def _passes_per_h(self, building: str, now: float | None) -> float:
        """Transits through the gowning chain (in or out) per hour; ``now=None`` -> daily mean."""
        hc = self.pers["headcount"].get(building)
        if not hc:
            return 0.0
        rate = _v(self.pers["passes_per_person_h"])
        both = _v(hc["day"]) + _v(hc["night"])  # at each change one shift leaves and the other arrives
        if now is None:
            return self._mean_headcount(building) * rate + 2.0 * both / 24.0
        _, dt_h = self._shift(now)
        sigma = max(_v(self.pers["shift_change_window_min"]) / 60.0, 0.1)
        surge = both * math.exp(-0.5 * (dt_h / sigma) ** 2) / (sigma * math.sqrt(2.0 * math.pi))
        return self.headcount(building, now) * rate + surge

    def _packaged_lots_per_h(self) -> float:
        m = self.model
        share = sum(p.get("mix", 0.0) * p.get("onsite_packaging_fraction", 0.0) for p in m.products.values())
        return m.lots_per_day * share / 24.0

    def design_rates(self) -> dict[str, float]:
        """Daily-average door traffic per hour (planning view)."""
        lots_h = self._packaged_lots_per_h()
        return {"personnel": self._passes_per_h("FAB1", None), "material": _v(self.pers["material_deliveries_per_h"]),
                "agv": lots_h, "shipping": lots_h}

    def _counted(self, key: str, pairs: list[tuple[str, str]]) -> int:
        moves = self.model.building_moves
        total = sum(moves.get(p, 0) for p in pairs)
        delta = total - self._moves_seen.get(key, total)
        self._moves_seen[key] = total
        return max(delta, 0)

    def _traffic_rates(self, now: float, dt: float) -> dict[str, float]:
        hours = max(dt / 3600.0, 1e-9)
        agv = self._counted("agv", [("TEST", "AP"), ("AP", "TEST")]) / hours
        ship = self._counted("shipping", [("AP", "WH")]) / hours
        return {"personnel": self._passes_per_h("FAB1", now), "material": _v(self.pers["material_deliveries_per_h"]),
                "agv": agv, "shipping": ship}

    def _sample_doors(self, now: float, rates: dict[str, float]) -> tuple[dict[str, tuple[float, float]], dict[str, str]]:
        """Door states at this instant: 'closed', 'open' (normal cycle) or 'held' (operator scenario)."""
        state: dict[str, str] = {}
        for door in self.doors:
            if self.forced_doors.get(door["id"], -1.0) > now:
                state[door["id"]] = "held"
                continue
            f = min(1.0, rates.get(door["traffic"], 0.0) * door["open_s"] / 3600.0)
            state[door["id"]] = "open" if self.rng.random() < f else "closed"
        groups: dict[str, list[str]] = {}
        for door in self.doors:
            if door["interlock"] and state[door["id"]] != "closed":
                groups.setdefault(door["interlock"], []).append(door["id"])
        for ids in groups.values():  # interlocked doors never open together
            if len(ids) > 1:
                held = [i for i in ids if state[i] == "held"]
                keep = held[0] if held else self.rng.choice(ids)
                for i in ids:
                    if i != keep:
                        state[i] = "closed"
        areas = {door["id"]: ((door["open_area"], 0.5) if state[door["id"]] != "closed" else (door["closed_area"], self.n_crack))
                 for door in self.doors}
        return areas, state

    def _distribute_people(self, now: float) -> dict[str, int]:
        people: dict[str, int] = {}
        for building in ("FAB1", "TEST", "AP"):
            zones = [zid for zid, z in self.zones.items() if z.building == building]
            weights = {zid: max(self.tools_per_zone.get(zid, 0), 1) for zid in zones}
            total = sum(weights.values()) or 1
            hc = self.headcount(building, now)
            for zid in zones:
                people[zid] = _poisson(self.rng, hc * weights[zid] / total)
        return people

    # ================================================================ update
    def update(self, now: float, dt: float, zone_tool_kw: dict[str, float], t_out_daily: float) -> dict[str, Any]:
        design, ap = self.design, self.ap
        self._expire_commands(now)
        # ---- FFU failures and repairs -----------------------------------------------
        still = []
        for t_done, zid in self.ffu_repairs:
            if t_done <= now:
                self.zones[zid].failed = max(self.zones[zid].failed - 1, 0)
            else:
                still.append((t_done, zid))
        self.ffu_repairs = still
        mtbf_s = _v(ap["ffu"]["mtbf_h"]) * 3600.0
        repair_s = _v(ap["ffu"]["repair_h"]) * 3600.0
        for zid, z in self.zones.items():
            for _ in range(min(_poisson(self.rng, z.active * dt / mtbf_s), z.active)):
                z.failed += 1
                self.ffu_repairs.append((now + repair_s, zid))
        # ---- air path: fixed point on the shared Fab 1 return -------------------------
        saved = {zid: z.failed for zid, z in self.zones.items()}
        for zid, (_, n) in self.ffu_forced.items():
            self.zones[zid].failed = min(self.zones[zid].n_ffu, saved[zid] + n)
        q_fab = self.q_fab
        for _ in range(8):
            ratio = q_fab / self.q_fab_design
            c_ret = (self.dp_subfab_d + self.dp_chase_d) * ratio**2 + self.dp_coil_d * ratio**self.coil_exp
            q_new = sum(z.solve(c_ret) for z in self.zones.values() if z.fab)
            converged = abs(q_new - q_fab) < 1e-4 * self.q_fab_design
            q_fab = q_new
            if converged:
                break
        for z in self.zones.values():
            if not z.fab:
                z.solve(0.0)
        self.q_fab = q_fab
        ratio = q_fab / self.q_fab_design
        dp_sub = self.dp_subfab_d * ratio**2
        dp_chase = self.dp_chase_d * ratio**2
        dp_coil = self.dp_coil_d * ratio**self.coil_exp
        eff = _v(ap["ffu"]["total_efficiency"])
        # ---- personnel ------------------------------------------------------------------
        people = self._distribute_people(now)
        self.zone_people = people
        passes = {b: self._passes_per_h(b, now) for b in ("FAB1", "TEST", "AP")}
        gowning = 0.5 * passes["FAB1"] * _v(self.pers["gowning_time_min"]) / 60.0  # half the transits are entries
        # ---- pressurisation network -------------------------------------------------------
        rates = self._traffic_rates(now, dt)
        alpha = min(1.0, dt / 3600.0)  # one-hour smoothing of the displayed traffic
        for k, r in rates.items():
            self.traffic_ema[k] = self.traffic_ema.get(k, r) + alpha * (r - self.traffic_ema.get(k, r))
        areas, door_state = self._sample_doors(now, rates)
        links = self._links_for(areas)
        noise = _v(self.design["mau_flow_noise"])
        supply = [q * (1.0 + self.rng.gauss(0.0, noise)) for q in self.supply]
        for name, (_, frac) in self.mau_derate.items():
            for i in self.domains[name]["nodes"]:
                supply[i] *= frac
        for dom in self.domains.values():
            dom["oa_m3s"] = sum(max(supply[i], 0.0) for i in dom["nodes"])
        net = [supply[i] - self.exhaust[i] for i in range(len(self.spaces))]
        sol = solve_network(len(self.spaces), [lk for _, lk in links], net, self.fixed, initial=self.pressures)
        self.pressures = sol.pressures
        # ---- humidity -------------------------------------------------------------------------
        w_out = psy.humidity_ratio(t_out_daily, _v(self.data["humidity"]["outdoor_rh_pct"]) / 100.0)
        latent_w = _v(self.pers["latent_heat_w"])
        lag = _v(self.data["humidity"]["mau_dewpoint_control_lag_s"])
        dehumid_w = humid_w = 0.0
        for name, dom in self.domains.items():
            n_people = sum(people.get(z, 0) for z in dom["zones"]) + (gowning if name == "FAB1" else 0.0)
            g = n_people * latent_w / psy.LATENT_HEAT_J_KG  # kg/s of water vapour
            dom["g_est"] += (g - dom["g_est"]) * min(1.0, dt / lag)
            m_oa = RHO * max(dom["oa_m3s"], 1e-6)
            w_s = self.w_set - dom["g_est"] / m_oa - HUMIDITY_GAIN * (dom["w"] - self.w_set)
            w_s = max(0.002, min(w_s, 0.02))
            steps = max(1, int(dt // 60.0))
            h = dt / steps
            for _ in range(steps):
                dom["w"] += (m_oa * (w_s - dom["w"]) + g) / (RHO * dom["volume"]) * h
            dom.update(w_supply=w_s, people=n_people, g_kg_h=g * 3600.0)
            if w_out > w_s:
                dehumid_w += m_oa * (w_out - w_s) * psy.LATENT_HEAT_J_KG
            else:
                humid_w += m_oa * (w_s - w_out) * psy.LATENT_HEAT_J_KG
        # ---- zones: fan power, heat, temperature, particles ---------------------------------
        heat_frac = _v(design["heat_to_air_fraction"])
        light = _v(design["lighting_w_per_m2"])
        sens_w = _v(self.pers["sensible_heat_w"])
        e_person = _v(self.pers["particle_emission_per_person_s"])
        e_tool = _v(design["tool_particle_emission_per_m2_s"])
        c_out = _v(design["outdoor_particles_per_m3"])
        mau_eff = _v(design["mau_filter_efficiency"])
        zones_out = []
        ffu_w_total = people_w = lighting_w = 0.0
        alarms = self.model.alarms
        for zid, z in self.zones.items():
            q_zone = z.active * z.q
            power_w = fan_power_w(q_zone, z.dp, eff)
            ffu_w_total += power_w
            n_people = people.get(zid, 0)
            people_w += n_people * sens_w
            lighting_w += light * z.area
            heat = heat_frac * zone_tool_kw.get(zid, 0.0) * 1000.0 + power_w + light * z.area + n_people * sens_w
            th = self.thermal[zid]
            th.airflow_m3_s = max(q_zone, 1.0)
            temp = th.step(heat, dt)
            node = self.zone_node.get(zid)
            node_i = self.node_index.get(node) if node else None
            oa_zone = max(supply[node_i], 0.0) * z.area / self.node_area[node] if node_i is not None else 0.0
            gen = n_people * e_person + e_tool * z.area + self.extra_sources.get(zid, (0.0, 0.0))[1]
            conc = cr.steady_state_concentration(gen, max(q_zone, 1e-3), z.filter_eff, oa_zone, c_out, mau_eff)
            self.zone_particles[zid] = conc
            iso = cr.iso_class_from_concentration(conc, 0.5)
            dom = self.domains[DOMAIN_OF_BUILDING.get(z.building, "FAB1")]
            rh = psy.relative_humidity(temp, dom["w"]) * 100.0
            ach = cr.air_changes_per_hour(q_zone, z.volume) if q_zone > 0 else 0.0
            status = "OK"
            if iso > z.iso:
                status = "ALARM"
                alarms.raise_alarm(now, "critical", "cleanroom_particles", zid,
                                   f"{z.name}: particle level ISO {iso:.1f} exceeds ISO {z.iso:.0f}")
            else:
                alarms.clear(now, zid, "cleanroom_particles")
            breakdown = z.breakdown()
            if z.fab:
                breakdown.update({"subfab": dp_sub, "return_chase": dp_chase, "dry_coil": dp_coil})
            zones_out.append({
                "id": zid, "name": z.name, "building": z.building, "area_m2": round(z.area), "iso_spec": z.iso,
                "iso_actual": round(iso, 2), "particles_0p5_m3": round(conc, 1), "iso_limit_0p5_m3": cr.iso_class_limit(z.iso, 0.5),
                "temperature_c": round(temp, 3), "supply_air_c": round(th.supply_c, 3), "rh_pct": round(rh, 2),
                "dp_pa": round(self.pressures[node_i], 2) if node_i is not None else None, "space": node,
                "people": n_people, "ffu_count": z.n_ffu, "ffu_failed": z.n_ffu - z.active,
                "recirc_m3_s": round(q_zone, 1), "face_velocity_mps": round(z.q / z.module_area, 3),
                "design_velocity_mps": z.v_design, "room_downflow_mps": round(q_zone / z.area, 3),
                "ffu_coverage": round(z.n_ffu * z.module_area / z.area, 3), "filter": z.filter.replace("_", " "),
                "heat_to_air_kw": round(heat / 1000.0, 1), "ffu_power_kw": round(power_w / 1000.0, 1),
                "ffu_power_w_each": round(power_w / max(z.active, 1), 1), "fan_dp_pa": round(z.dp, 1),
                "dp_breakdown_pa": {k: round(v, 2) for k, v in breakdown.items()}, "ach": round(ach, 1),
                "recovery_100_s": round(cr.recovery_time_100_s(ach), 1) if ach > 0 else None,
                "floor_open_area": round(z.floor_open, 4) if z.fab else None, "status": status,
            })
        for zid, failed in saved.items():  # forced FFU outages are temporary
            self.zones[zid].failed = failed
        spaces_out, links_out = self._pressure_report(now, dt, links, sol.flows, door_state)
        space_status = {s["id"]: s["status"] for s in spaces_out}
        for zo in zones_out:
            if space_status.get(zo["space"], "OK") != "OK":
                zo["status"] = "ALARM"
        # ---- dry cooling coils: room sensible heat not absorbed by the make-up air ----------
        t_room = _v(design["room_temp_setpoint_c"])
        mau_c = _v(self.model.data.utilities["hvac"]["mau_supply_c"])
        heat_fab = sum(zo["heat_to_air_kw"] for zo in zones_out if zo["building"] == "FAB1") * 1000.0
        dcc_w = max(heat_fab - RHO * AIR_CP_J_KGK * self.domains["FAB1"]["oa_m3s"] * (t_room - mau_c), 0.0)
        chw_dt = _v(ap["dry_coil"]["chw_dt_k"])
        oa_total = sum(dom["oa_m3s"] for dom in self.domains.values())
        day, _ = self._shift(now)
        self.state = {
            "t": now,
            "air_path": {
                "q_fab_m3s": round(q_fab, 1), "q_fab_design_m3s": round(self.q_fab_design, 1),
                "coil_face_area_m2": round(self.coil_face_area), "coil_face_velocity_mps": round(q_fab / self.coil_face_area, 3),
                "return_dp_pa": {"subfab": round(dp_sub, 2), "return_chase": round(dp_chase, 2), "dry_coil": round(dp_coil, 2)},
                "ffu_total": sum(z.n_ffu for z in self.zones.values()),
                "ffu_failed": sum(zo["ffu_failed"] for zo in zones_out),
                "ffu_power_kw": round(ffu_w_total / 1000.0), "dcc_load_kw": round(dcc_w / 1000.0),
                "dcc_chw_m3h": round(dcc_w / (PCW_CP_J_KGK * WATER_DENSITY * chw_dt) * 3600.0),
                "dcc_modules": sum(c["dcc_modules"] for c in self.arch.chases)},
            "spaces": spaces_out,
            "links": links_out,
            "network": {"iterations": sol.iterations, "residual_m3s": sol.residual},
            "humidity": {name: {"w_kg_kg": round(dom["w"], 6), "w_supply_kg_kg": round(dom["w_supply"], 6),
                                "rh_at_setpoint_pct": round(psy.relative_humidity(t_room, dom["w"]) * 100.0, 2),
                                "dew_point_c": round(psy.dew_point_c(dom["w"]), 2), "latent_gain_kg_h": round(dom["g_kg_h"], 2),
                                "people": round(dom["people"], 1), "oa_m3s": round(dom["oa_m3s"], 1)}
                         for name, dom in self.domains.items()},
            "outdoor": {"daily_mean_c": round(t_out_daily, 2), "w_kg_kg": round(w_out, 6), "dew_point_c": round(psy.dew_point_c(w_out), 2)},
            "personnel": {"day_shift": day, "gowning_in_progress": round(gowning, 1),
                          "buildings": {b: {"headcount": self.headcount(b, now), "passes_per_h": round(passes[b], 1)}
                                        for b in ("FAB1", "TEST", "AP")}},
            "traffic_per_h": {k: round(v, 2) for k, v in self.traffic_ema.items()},
            "mau": {"supply_m3s": round(oa_total, 1), "exhaust_m3s": round(sum(self.exhaust), 1),
                    "dehumidification_kw": round(dehumid_w / 1000.0), "humidification_kw": round(humid_w / 1000.0)},
            "certifications": {zid: {k: v for k, v in c.items() if k != "locations"} for zid, c in self.certifications.items()},
            "scenarios": self.active_commands(now),
        }
        return {"zones": zones_out, "ffu_kw": ffu_w_total / 1000.0, "oa_m3s": oa_total, "exhaust_m3s": sum(self.exhaust),
                "dehumid_w": dehumid_w, "humid_w": humid_w, "people_sensible_w": people_w, "lighting_w": lighting_w,
                "dcc_w": dcc_w}

    def _persists(self, key: tuple[str, str], condition: bool, samples: int) -> bool:
        """Alarm delay: True once ``condition`` has held for ``samples`` consecutive updates."""
        n = self._streak.get(key, 0) + 1 if condition else 0
        self._streak[key] = n
        return n >= samples

    def _pressure_report(self, now: float, dt: float, links: list[tuple[str, Link]], flows: list[float],
                         door_state: dict[str, str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        alarms = self.model.alarms
        samples = 1 + math.ceil(_v(self.design["pressure_alarm_delay_s"]) / max(dt, 1.0))
        frac = _v(self.design["pressure_deviation_alarm_fraction"])
        band_min = _v(self.design["pressure_alarm_band_min_pa"])
        cascade = _v(self.design["cascade_alarm_pa"])
        names = [s["id"] for s in self.spaces]
        cycling: dict[str, list[str]] = {}
        held: dict[str, list[str]] = {}
        for door in self.doors:
            st = door_state.get(door["id"], "closed")
            if st == "open":
                cycling.setdefault(door["a_id"], []).append(door["id"])
                cycling.setdefault(door["b_id"], []).append(door["id"])
            elif st == "held":
                held.setdefault(door["a_id"], []).append(door["id"])
                held.setdefault(door["b_id"], []).append(door["id"])
            if st == "held":
                alarms.raise_alarm(now, "major", "door_ajar", door["id"], f"Door {door['id']} held open")
            else:
                alarms.clear(now, door["id"], "door_ajar")
        spaces_out = []
        for i, s in enumerate(self.spaces):
            if s["id"] == "OUT":
                continue
            p, target = self.pressures[i], self.targets[i]
            limit = target - max(band_min, frac * target)
            status = "OK"
            if s["rank"] >= 2 and p < 0.0:
                status = "NEGATIVE"
            elif s["rank"] >= 2 and p < limit and not cycling.get(s["id"]):
                status = "LOW"
            if self._persists((s["id"], "cleanroom_pressure"), status != "OK", samples):
                if status == "NEGATIVE":
                    alarms.raise_alarm(now, "critical", "cleanroom_pressure", s["id"], f"{s['name']}: {p:.1f} Pa - negative to outdoors")
                else:
                    alarms.raise_alarm(now, "major", "cleanroom_pressure", s["id"],
                                       f"{s['name']}: {p:.1f} Pa, set point {target:.1f} Pa (alarm below {limit:.1f} Pa)")
            elif status == "OK":
                alarms.clear(now, s["id"], "cleanroom_pressure")
            spaces_out.append({"id": s["id"], "name": s["name"], "p_pa": round(p, 2), "target_pa": round(target, 2),
                               "alarm_below_pa": round(limit, 2), "rank": s["rank"], "supply_m3s": round(self.supply[i], 2),
                               "exhaust_m3s": round(self.exhaust[i], 2),
                               "doors_open": cycling.get(s["id"], []) + held.get(s["id"], []), "status": status})
        links_out = []
        for (lid, link), q in zip(links, flows):
            a, b = names[link.a], names[link.b]
            dp = self.pressures[link.a] - self.pressures[link.b]
            st = door_state.get(lid, "fixed")
            status = "OK"
            step = 0.0
            if not lid.startswith("ENV_") and st in ("closed", "fixed") and self.rank[a] != self.rank[b]:
                step = dp if self.rank[a] > self.rank[b] else -dp
                status = "REVERSED" if step < 0 else ("LOW" if step < cascade else "OK")
            reversed_alarm = self._persists((lid, "pressure_reversal"), status == "REVERSED", samples)
            low_alarm = self._persists((lid, "pressure_cascade"), status == "LOW", samples)
            if reversed_alarm:
                alarms.raise_alarm(now, "critical", "pressure_reversal", lid, f"Air flows from the less-clean side through {lid} ({step:.1f} Pa)")
            elif status != "REVERSED":
                alarms.clear(now, lid, "pressure_reversal")
            if low_alarm:
                alarms.raise_alarm(now, "warning", "pressure_cascade", lid, f"Pressure step across {lid} only {step:.1f} Pa")
            elif status != "LOW":
                alarms.clear(now, lid, "pressure_cascade")
            links_out.append({"id": lid, "a": a, "b": b, "q_m3s": round(q, 3), "dp_pa": round(dp, 2),
                              "state": st, "status": status})
        return spaces_out, links_out

    # ================================================================ operator scenarios
    def _expire_commands(self, now: float) -> None:
        self.forced_doors = {k: t for k, t in self.forced_doors.items() if t > now}
        self.mau_derate = {k: v for k, v in self.mau_derate.items() if v[0] > now}
        self.ffu_forced = {k: v for k, v in self.ffu_forced.items() if v[0] > now}
        self.extra_sources = {k: v for k, v in self.extra_sources.items() if v[0] > now}

    def active_commands(self, now: float) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = [{"action": "hold_door", "target": k, "until": round(t, 1)}
                                     for k, t in self.forced_doors.items() if t > now]
        out += [{"action": "mau_trip", "target": k, "until": round(v[0], 1), "supply_fraction": v[1]}
                for k, v in self.mau_derate.items() if v[0] > now]
        out += [{"action": "ffu_fail", "target": k, "until": round(v[0], 1), "ffus": v[1]}
                for k, v in self.ffu_forced.items() if v[0] > now]
        out += [{"action": "particle_source", "target": k, "until": round(v[0], 1), "particles_per_s": v[1]}
                for k, v in self.extra_sources.items() if v[0] > now]
        return out

    def command(self, action: str, target: str = "", minutes: float = 30.0, value: float | None = None) -> dict[str, Any]:
        """Operator scenario. Effects appear at the next facility update."""
        now = self.model.engine.now
        if action not in COMMANDS:
            raise ValueError(f"unknown cleanroom action '{action}' (use one of {', '.join(COMMANDS)})")
        if action != "clear" and not 0 < minutes <= 7 * 24 * 60:
            raise ValueError("minutes must be between 0 and 10080")
        until = now + minutes * 60.0
        if action == "hold_door":
            if target not in self.door_by_id:
                raise ValueError(f"unknown door '{target}' (doors: {', '.join(self.door_by_id)})")
            self.forced_doors[target] = until
            msg = f"Door {target} held open for {minutes:.0f} min"
        elif action == "mau_trip":
            if target not in self.domains:
                raise ValueError(f"unknown air system '{target}' (use {', '.join(self.domains)})")
            frac = 0.5 if value is None else float(value)
            if not 0.0 <= frac < 1.0:
                raise ValueError("value (remaining supply fraction) must be in [0, 1)")
            self.mau_derate[target] = (until, frac)
            msg = f"Make-up air of {target} reduced to {frac:.0%} for {minutes:.0f} min"
        elif action == "ffu_fail":
            if target not in self.zones:
                raise ValueError(f"unknown zone '{target}'")
            share = 0.2 if value is None else float(value)
            if not 0.0 < share <= 1.0:
                raise ValueError("value (share of FFUs) must be in (0, 1]")
            n = max(1, int(round(share * self.zones[target].n_ffu)))
            self.ffu_forced[target] = (until, n)
            msg = f"{n} FFUs of {self.zones[target].name} off for {minutes:.0f} min"
        elif action == "particle_source":
            if target not in self.zones:
                raise ValueError(f"unknown zone '{target}'")
            rate = 5e7 if value is None else float(value)
            if rate <= 0:
                raise ValueError("value (particles >= 0.5 um per second) must be positive")
            self.extra_sources[target] = (until, rate)
            msg = f"Particle source {rate:.2g}/s in {self.zones[target].name} for {minutes:.0f} min"
        else:
            self.forced_doors.clear()
            self.mau_derate.clear()
            self.ffu_forced.clear()
            self.extra_sources.clear()
            msg = "All cleanroom scenarios cleared"
        self.model.alarms.event(now, "info", "cleanroom_scenario", target or "CLEANROOM", msg)
        return {"ok": True, "message": msg, "active": self.active_commands(now)}

    # ================================================================ certification
    def certify(self, zone_id: str, state: str = "operational") -> dict[str, Any]:
        """Simulated ISO 14644-1:2015 classification test of one zone (Annex A procedure)."""
        if zone_id not in self.zones:
            raise KeyError(zone_id)
        if state not in ("operational", "at_rest"):
            raise ValueError("state must be 'operational' or 'at_rest'")
        z = self.zones[zone_id]
        cert = self.data["certification"]
        iso = int(round(z.iso))
        sizes = [float(x) for x in cert["considered_sizes_um"][str(iso)]]
        n_loc = cr.iso_sampling_locations(z.area)
        v_min_l = cr.min_sample_volume_l(z.iso, sizes, _v(cert["min_counts_at_limit"]), _v(cert["min_sample_l"]))
        flow_lpm = _v(self.data["monitoring"]["counter_flow_lpm"])
        t_sample = max(_v(cert["min_sample_s"]), v_min_l / flow_lpm * 60.0)
        volume_l = flow_lpm * t_sample / 60.0
        volume_m3 = volume_l / 1000.0
        base = self.zone_particles.get(zone_id, 0.0)
        if state == "at_rest":
            base *= _v(cert["at_rest_factor"])
        sigma = _v(cert["spatial_lognormal_sigma"])
        mu = -0.5 * sigma * sigma  # mean of the lognormal factor = 1
        limits = {s: cr.iso_class_limit(z.iso, s) for s in sizes}
        locations = []
        max_conc = {s: 0.0 for s in sizes}
        sum_conc = {s: 0.0 for s in sizes}
        fails = 0
        for k, (x, y) in enumerate(sample_grid(z.rect, n_loc)):
            factor = self.rng_cert.lognormvariate(mu, sigma)
            row: dict[str, Any] = {"n": k + 1, "x": round(x, 2), "y": round(y, 2), "counts": {}, "conc_m3": {}, "pass": True}
            for s in sizes:
                count = _poisson(self.rng_cert, cr.size_scaled_concentration(base * factor, s) * volume_m3)
                conc = count / volume_m3
                row["counts"][str(s)] = count
                row["conc_m3"][str(s)] = round(conc, 1)
                max_conc[s] = max(max_conc[s], conc)
                sum_conc[s] += conc
                if conc > limits[s]:
                    row["pass"] = False
            fails += 0 if row["pass"] else 1
            locations.append(row)
        n = len(locations)
        worst = max_conc[0.5] if 0.5 in max_conc else max(max_conc.values())
        # class whose limits the worst location just meets (one count in the sample volume at minimum)
        achieved = max(cr.iso_class_from_concentration(max(max_conc[s], 1.0 / volume_m3), s) for s in sizes)
        now = self.model.engine.now
        result = {
            "zone": zone_id, "name": z.name, "t": round(now, 1), "datetime": self.model.clock.iso(now),
            "state": state, "iso_class": iso, "area_m2": round(z.area), "locations_required": n_loc, "locations_sampled": n,
            "sizes_um": sizes, "class_limits_m3": {str(s): limits[s] for s in sizes}, "min_sample_l": round(v_min_l, 2),
            "sample_volume_l": round(volume_l, 2), "sample_time_s": round(t_sample, 1),
            "test_duration_h": round(n * (t_sample + _v(cert["move_time_s"])) / 3600.0, 2),
            "max_conc_m3": {str(s): round(v, 1) for s, v in max_conc.items()},
            "mean_conc_m3": {str(s): round(v / n, 1) for s, v in sum_conc.items()},
            "failed_locations": fails, "pass": fails == 0, "achieved_class": round(achieved, 2),
            "method": "ISO 14644-1:2015 Annex A: locations per Table A.1, single sample volume per A.4.4, "
                      "every location within the class limit at each considered size. Counts are simulated.",
            "locations": locations,
        }
        self.certifications[zone_id] = result
        self.model.alarms.event(now, "info" if result["pass"] else "major", "certification", zone_id,
                                f"ISO {iso} classification of {z.name} ({state.replace('_', ' ')}): "
                                f"{'PASS' if result['pass'] else 'FAIL'} at {n} locations, worst 0.5 um {worst:.0f}/m3")
        return result

    # ================================================================ consistency
    def validate(self) -> list[str]:
        """Design consistency checks of the cleanroom master data (used by ``fabsim validate``)."""
        problems: list[str] = []
        layout_zones = {zl.zone["id"] for zl in self.model.zone_layouts}
        assigned: dict[str, str] = {}
        for s in self.spaces:
            for z in s.get("zones", []):
                if z not in layout_zones:
                    problems.append(f"space {s['id']} lists unknown zone {z}")
                if z in assigned:
                    problems.append(f"zone {z} assigned to spaces {assigned[z]} and {s['id']}")
                assigned[z] = s["id"]
        for z in sorted(layout_zones - set(assigned)):
            problems.append(f"zone {z} is not part of any pressurised space")
        for i, s in enumerate(self.spaces):
            if self.supply[i] < -1e-9:
                problems.append(f"space {s['id']} needs negative make-up air ({self.supply[i]:.2f} m3/s) to hold its set point")
        cascade = _v(self.design["cascade_alarm_pa"])
        for lk in self.data["links"]:
            a, b = lk["a"], lk["b"]
            if self.rank[a] == self.rank[b]:
                continue
            hi, lo = (a, b) if self.rank[a] > self.rank[b] else (b, a)
            step = self.targets[self.node_index[hi]] - self.targets[self.node_index[lo]]
            if step < cascade:
                problems.append(f"link {lk['id']}: set-point step {step:.1f} Pa from {hi} to {lo} below {cascade:.1f} Pa")
        groups: dict[str, int] = {}
        for door in self.doors:
            if door["interlock"]:
                groups[door["interlock"]] = groups.get(door["interlock"], 0) + 1
        problems += [f"interlock group {g} has {n} door(s), expected 2" for g, n in groups.items() if n != 2]
        for zid, z in self.zones.items():
            cov = z.n_ffu * z.module_area / z.area
            want = _v(next(zl.zone for zl in self.model.zone_layouts if zl.zone["id"] == zid)["ffu_coverage"])
            if abs(cov - want) > 0.05:
                problems.append(f"zone {zid}: FFU coverage {cov:.2f} differs from design {want:.2f}")
        tools = {t.id: t.placement for t in self.model.tools.values()}
        for box in self.arch.subfab_boxes:
            tp = tools.get(box.ref or "")
            if tp is None:
                problems.append(f"sub-fab {box.kind} without a tool")
                continue
            if (box.x - box.sx / 2 < tp.x - tp.sx / 2 - 1e-6 or box.x + box.sx / 2 > tp.x + tp.sx / 2 + 1e-6
                    or box.y - box.sy / 2 < tp.y - tp.sy / 2 - 1e-6 or box.y + box.sy / 2 > tp.y + tp.sy / 2 + 1e-6):
                problems.append(f"sub-fab {box.kind} of {box.ref} extends beyond the tool footprint")
        x0, y0, x1, y1 = self.arch.fab_rect
        for main in self.arch.mains:
            for x, y, _ in main.points:
                if not (x0 <= x <= x1 and y0 <= y <= y1):
                    problems.append(f"main {main.id} leaves the fab footprint")
                    break
        return problems

    # ================================================================ descriptions
    def describe(self) -> dict[str, Any]:
        """Static design description (architecture + design operating points) for clients."""
        arch = self.arch.to_dict()
        zones = []
        for zid, z in self.zones.items():
            zones.append({"id": zid, "name": z.name, "building": z.building, "iso_class": z.iso, "filter": z.filter.replace("_", " "),
                          "filter_efficiency": z.filter_eff, "area_m2": round(z.area), "height_m": z.height, "floor_z": z.floor_z,
                          "ffu_count": z.n_ffu, "design_velocity_mps": z.v_design, "q_ffu_design_m3s": round(z.q_design, 4),
                          "fan_shutoff_pa": round(z.fan.dp0, 1) if z.fan else None,
                          "fan_free_delivery_m3s": round(z.fan.q_max, 4) if z.fan else None,
                          "floor_open_area": round(z.floor_open, 4) if z.fab else None, "space": self.zone_node.get(zid)})
        arch["zones"] = zones
        arch["return_design"] = {"q_fab_m3s": round(self.q_fab_design, 1), "coil_face_area_m2": round(self.coil_face_area),
                                 "coil_face_velocity_mps": round(self.coil_v_design, 3), "subfab_dp_pa": self.dp_subfab_d,
                                 "chase_dp_pa": self.dp_chase_d, "coil_dp_pa": round(self.dp_coil_d, 2)}
        arch["network_design"] = [{"id": s["id"], "target_pa": self.targets[i], "supply_m3s": round(self.supply[i], 3),
                                   "exhaust_m3s": round(self.exhaust[i], 3)} for i, s in enumerate(self.spaces) if s["id"] != "OUT"]
        arch["door_traffic_design_per_h"] = {k: round(v, 2) for k, v in self.design_rates().items()}
        arch["commands"] = list(COMMANDS)
        return arch
