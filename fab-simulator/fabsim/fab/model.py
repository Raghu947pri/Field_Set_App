"""FabModel - the authoritative discrete-event model of the whole factory.

Lot life cycle (MES view):
  release at the material airlock -> OHT to the stocker of the first tool group
  -> queue -> dispatch (rule) -> OHT/AGV to the tool -> [setup] -> process
  -> measurement / inspection / yield logic -> next step (rework / hold / skip by
  sampling) -> ... -> WAT (fab out) -> AMHS bridge -> wafer sort -> either ship
  tested wafers or packaging in the back-end -> final test -> shipment.

Equipment life cycle (SEMI E10): SBY <-> PRD, setups (SDT), failures and repairs
(UDT), preventive maintenance (SDT) followed by qualification (ENG).
"""

from __future__ import annotations

import itertools
import math
from collections import deque
from typing import Any

from .. import TELEMETRY_SCHEMA_VERSION, __version__
from ..core.engine import Engine, Event
from ..core.rng import RandomStreams
from ..core.simtime import SimClock
from ..data_loader import MasterData, load_scenario
from ..layout.amhs_network import build_fab_network
from ..layout.campus import Campus
from ..layout.placement import STOCKER_BAND_M, place_zone, zone_floor_z
from ..physics.yield_models import negative_binomial_yield
from ..process.capacity import plan_capacity, raw_process_time_s
from ..process.equipment import EquipmentCatalog
from ..process.route import Route
from ..process.timing import gross_dies, step_time
from ..provenance import ParamRegistry, value_of
from .alarms import AlarmManager
from .amhs import AMHS, TransportJob
from .cleanroom import CleanroomSystem
from .dispatch import Dispatcher
from .kpi import KPITracker
from .lot import Lot, LotStatus
from .quality import (EXCURSION_MEAN_INTERVAL_H, EXCURSION_MULTIPLIER, HOLD_HOURS, HOLD_YIELD_PENALTY,
                      INSPECTION_UCL_FACTOR, MAX_REWORKS, QualitySystem)
from .tool import E10, Tool
from .utilities import Facility

DAY = 86400.0
HOUR = 3600.0
AGV_Z = 1.0
WAREHOUSE_XYZ = (990.0, 205.0, AGV_Z)
AGV_VIA: dict[tuple[str, str], list[tuple[float, float, float]]] = {
    ("TEST", "AP"): [(750.0, 302.0, AGV_Z), (750.0, 268.0, AGV_Z)],
    ("AP", "WH"): [(858.0, 210.0, AGV_Z), (902.0, 210.0, AGV_Z)],
    ("TEST", "WH"): [(858.0, 345.0, AGV_Z), (880.0, 345.0, AGV_Z), (880.0, 210.0, AGV_Z), (902.0, 210.0, AGV_Z)],
}


class FabModel:
    def __init__(self, scenario: dict[str, Any] | None = None, data: MasterData | None = None) -> None:
        self.data = data or MasterData()
        self.scenario = scenario or load_scenario()
        sc = self.scenario
        self.registry = ParamRegistry()
        self.registry.register_tree("site", self.data.campus["site"])
        self.registry.register_tree("fab_layout", {k: v for k, v in self.data.fab_layout.items() if k != "_comment"})
        self.registry.register_tree("utilities", {k: v for k, v in self.data.utilities.items() if k != "_comment"})
        self.registry.register_tree("cleanroom", {k: v for k, v in self.data.cleanroom.items() if k != "_comment"})
        self.registry.register_tree("process.lot", self.data.process["lot"])
        self.registry.register_tree("scenario", {k: v for k, v in sc.items() if k != "_comment"})

        self.engine = Engine()
        self.rng = RandomStreams(int(sc["seed"]))
        self.campus = Campus(self.data.campus)
        self.clock = SimClock(sc["epoch_utc"], self.campus.latitude_deg)
        self.catalog = EquipmentCatalog(self.data.equipment, self.registry)
        self.route = Route(self.data.process)
        self.products = {p["id"]: p for p in self.data.process["products"]}
        lot_cfg = self.data.process["lot"]
        self.wafers_per_lot = int(value_of(lot_cfg["wafers_per_lot"]))
        self.hot_fraction = float(value_of(lot_cfg["hot_lot_fraction"]))
        self.due_factor = float(value_of(lot_cfg["due_date_x_factor"]))
        self.wafer_starts_per_day = float(value_of(sc["wafer_starts_per_day"]))
        self.raw_wafer_cost = float(value_of(self.data.utilities["costs"]["raw_wafer_usd"]))

        self.capacity = plan_capacity(self.route, self.catalog, list(self.products.values()), self.wafer_starts_per_day,
                                      self.wafers_per_lot, sc.get("tool_sizing", {}))
        self.alarms = AlarmManager()
        self.quality = QualitySystem()
        self.quality.compute_inspection_baselines(self.route, self.catalog)
        self._build_tools_and_layout()
        self._build_amhs()
        self._precompute()
        self.dispatcher = Dispatcher(sc.get("dispatch_rule", "CR"), self._remaining_rpt, self._nominal_step_time)
        self.building_moves: dict[tuple[str, str], int] = {}
        self.cleanroom = CleanroomSystem(self)
        self.facility = Facility(self)
        self.kpis = KPITracker(self)

        self.lots: dict[str, Lot] = {}
        self.completed: deque[Lot] = deque(maxlen=500)
        self._lot_ids = itertools.count(1)
        self._release_event: Event | None = None
        self._batch_timers: dict[str, Event] = {}
        self.tracking = False
        self._changed_tools: set[str] = set()
        self._changed_lots: set[str] = set()
        self._removed_lots: list[str] = []
        self._kpi_dirty = False
        self._facility_dirty = False
        self._rng_fail = self.rng.stream("failures")
        self._rng_q = self.rng.stream("quality")
        self._rng_sample = self.rng.stream("sampling")
        self._rng_release = self.rng.stream("release")
        self.warmed_up = False
        self._schedule_initial()

    # ================================================================== build
    def _build_tools_and_layout(self) -> None:
        fl = self.data.fab_layout
        self.amhs_cfg = fl["amhs"]
        default_floor = float(self.amhs_cfg["floor_z_m"])
        self.rail_z = default_floor + float(value_of(self.amhs_cfg["rail_height_above_floor_m"]))
        self.zones = {z["id"]: z for z in fl["zones"]}
        self.group_zone: dict[str, str] = {}
        for z in fl["zones"]:
            for g in z["groups"]:
                if g in self.group_zone:
                    raise ValueError(f"group {g} assigned to two zones")
                self.group_zone[g] = z["id"]
        missing = [g for g in self.route.groups() if g not in self.group_zone]
        if missing:
            raise ValueError(f"tool groups without a zone: {missing}")
        self.tools: dict[str, Tool] = {}
        self.group_tools: dict[str, list[Tool]] = {g: [] for g in self.route.groups()}
        self.zone_layouts = []
        for z in fl["zones"]:
            members = []
            for g in z["groups"]:
                if g not in self.capacity:
                    continue
                et = self.catalog[g]
                for i in range(self.capacity[g].tools):
                    members.append((f"{g}-{i + 1:02d}", et))
            floor_z = zone_floor_z(z, default_floor)
            zl = place_zone(z, members, floor_z)
            self.zone_layouts.append(zl)
            for tp in zl.tools:
                tool = Tool(tp.tool_id, self.catalog[tp.type_id], tp)
                self.tools[tool.id] = tool
                self.group_tools[tool.group].append(tool)
        self.queues: dict[str, list[Lot]] = {g: [] for g in self.group_tools}

    def _build_amhs(self) -> None:
        cfg = self.amhs_cfg
        bridge_cfg = cfg.get("bridge")
        bridge = None
        layouts = {zl.zone["id"]: zl for zl in self.zone_layouts}
        if bridge_cfg:
            target = layouts[bridge_cfg["zone"]]
            port = target.stocker.port
            bridge = dict(bridge_cfg)
            bridge["end"] = (port[0], port[1], float(bridge_cfg.get("end_z", 1.5)))
        self.network = build_fab_network(self.zone_layouts, cfg["spine"], self.rail_z, tuple(cfg["airlock_xy"]), bridge)
        self.locations: dict[str, tuple[float, float, float]] = {}
        self.location_building: dict[str, str] = {}
        for key, node in self.network.key.items():
            self.locations[key] = self.network.nodes[node]
        for zl in self.zone_layouts:
            b = zl.zone["building"]
            skey = f"STK:{zl.zone['id']}"
            self.location_building[skey] = b
            if skey not in self.locations:
                self.locations[skey] = (zl.stocker.port[0], zl.stocker.port[1], zl.stocker.z + AGV_Z)
            for tp in zl.tools:
                tkey = f"TOOL:{tp.tool_id}"
                self.location_building[tkey] = b
                if tkey not in self.locations:
                    self.locations[tkey] = (tp.port[0], tp.port[1], tp.z + AGV_Z)
        self.location_building["AIRLOCK"] = "FAB1"
        self.locations["WH"] = WAREHOUSE_XYZ
        self.location_building["WH"] = "WH"
        self.corridor_y: dict[str, float] = {}
        for zl in self.zone_layouts:
            if zl.zone["building"] != "FAB1":
                self.corridor_y[zl.zone["building"]] = zl.zone["rect"][3] - STOCKER_BAND_M + 1.0
        params = {k: float(value_of(cfg[k])) for k in ("vehicle_speed_mps", "move_overhead_s", "hoist_time_s",
                                                       "agv_speed_mps", "agv_handling_s")}
        self.amhs = AMHS(self.engine, self.network, self.locations, params, int(value_of(cfg["vehicle_count"])),
                         n_agvs=24, agv_route=self._agv_route)

    def _agv_route(self, src: str, dst: str) -> list[tuple[float, float, float]]:
        a, b = self.locations[src], self.locations[dst]
        ba, bb = self.location_building[src], self.location_building[dst]
        pts = [a]
        if ba == bb:
            cy = self.corridor_y.get(ba, a[1])
            pts += [(a[0], cy, AGV_Z), (b[0], cy, AGV_Z)]
        else:
            if ba in self.corridor_y:
                pts.append((a[0], self.corridor_y[ba], AGV_Z))
            pts += AGV_VIA.get((ba, bb), [])
            if bb in self.corridor_y:
                pts.append((b[0], self.corridor_y[bb], AGV_Z))
        pts.append(b)
        out = [pts[0]]
        for p in pts[1:]:
            if math.dist(p, out[-1]) > 0.01:
                out.append(p)
        return out

    def _precompute(self) -> None:
        n = len(self.route)
        self._step_time_cache: dict[tuple[int, int, str, int], dict[str, Any]] = {}
        self.gross_die = {pid: gross_dies(p) for pid, p in self.products.items()}
        self.rpt_fab = {pid: raw_process_time_s(self.route, self.catalog, p, self.wafers_per_lot, include_backend=False,
                                                until_index=self.route.fab_out_index + 1)
                        for pid, p in self.products.items()}
        self.rpt_sort = {pid: raw_process_time_s(self.route, self.catalog, p, self.wafers_per_lot, include_backend=False,
                                                 until_index=self.route.probe_index + 1)
                         for pid, p in self.products.items()}
        # remaining raw process time from each step (front-end + sort) per product, for the CR rule
        self._remaining: dict[str, list[float]] = {}
        for pid, product in self.products.items():
            rem = [0.0] * (n + 1)
            for i in range(n - 1, -1, -1):
                step = self.route[i]
                t = 0.0 if step.backend else step.sampling * self._step_seconds(step, self.wafers_per_lot, product, 0)
                rem[i] = rem[i + 1] + t
            self._remaining[pid] = rem
        self.stocker_key = {g: f"STK:{z}" for g, z in self.group_zone.items()}

    def _step_seconds(self, step: Any, wafers: int, product: dict[str, Any], units: int) -> float:
        return self._timing(step, wafers, product, units)["total"]

    def _timing(self, step: Any, wafers: int, product: dict[str, Any], units: int) -> dict[str, Any]:
        et = self.catalog[step.group]
        dynamic = et.time_model in ("units", "final_test")
        key = (step.index, wafers, product["id"], units if dynamic else 0)
        cached = self._step_time_cache.get(key)
        if cached is None:
            cached = step_time(et, step, wafers, product, units)
            if len(self._step_time_cache) < 50000:
                self._step_time_cache[key] = cached
        return cached

    def _remaining_rpt(self, lot: Lot) -> float:
        return self._remaining[lot.product["id"]][lot.step]

    def _nominal_step_time(self, lot: Lot) -> float:
        return self._step_seconds(self.route[lot.step], lot.wafers, lot.product, lot.units)

    # ============================================================ scheduling
    def _schedule_initial(self) -> None:
        now = self.engine.now
        for tool in self.tools.values():
            et = tool.type
            age_h = self._rng_fail.uniform(0.0, et.pm_interval_h)
            tool.last_pm_end = now - age_h * HOUR
            tool.pm_due_at = tool.last_pm_end + et.pm_interval_h * HOUR
            self.engine.schedule_at(max(now, tool.pm_due_at), self._pm_due, tool)
            self._schedule_failure(tool)
            if et.defect_adder_cm2 > 0:
                self._schedule_excursion(tool)
        if self.scenario.get("initial_wip", {}).get("enabled", True):
            self._create_initial_wip(float(self.scenario["initial_wip"].get("x_factor", 2.2)))
        self._release_event = self.engine.schedule(0.0, self._release)
        self.engine.schedule(0.0, self._dispatch_all)
        self.engine.schedule(0.0, self._utility_tick)
        self.engine.schedule(1.0, self._kpi_tick)

    def _schedule_failure(self, tool: Tool) -> None:
        if tool.failure_event is not None:
            tool.failure_event.cancel()
        delay = self._rng_fail.expovariate(1.0 / (tool.type.mtbf_h * HOUR))
        tool.failure_event = self.engine.schedule(delay, self._fail, tool)

    def _schedule_excursion(self, tool: Tool) -> None:
        delay = self._rng_q.expovariate(1.0 / (EXCURSION_MEAN_INTERVAL_H * HOUR))
        self.engine.schedule(delay, self._excursion_start, tool)

    # ================================================================== lots
    @property
    def lots_per_day(self) -> float:
        return self.wafer_starts_per_day / self.wafers_per_lot

    def _choose_product(self, rng: Any) -> dict[str, Any]:
        r = rng.random()
        acc = 0.0
        products = list(self.products.values())
        for p in products:
            acc += p["mix"]
            if r <= acc:
                return p
        return products[-1]

    def _new_lot(self, release_time: float) -> Lot:
        rng = self._rng_release
        product = self._choose_product(rng)
        priority = 1 if rng.random() < self.hot_fraction else 0
        packaging = rng.random() < product.get("onsite_packaging_fraction", 0.0)
        due = release_time + self.due_factor * self.rpt_sort[product["id"]]
        lot = Lot(f"L{next(self._lot_ids):06d}", product, self.wafers_per_lot, priority, release_time, due, packaging)
        self.lots[lot.id] = lot
        return lot

    def _release(self) -> None:
        now = self.engine.now
        if self.lots_per_day > 0:
            lot = self._new_lot(now)
            self.kpis.on_start(now, lot.wafers)
            lot.location = "AIRLOCK"
            lot.status = LotStatus.TRANSPORT
            self._touch_lot(lot)
            self._move(lot, "AIRLOCK", self.stocker_key[self.route[0].group], self._arrive_stocker)
            self._release_event = self.engine.schedule(DAY / self.lots_per_day, self._release)
        else:
            self._release_event = self.engine.schedule(HOUR, self._release)

    def _create_initial_wip(self, x_factor: float) -> None:
        rng = self.rng.stream("initial_wip")
        products = list(self.products.values())
        avg_rpt = sum(self.rpt_sort[p["id"]] * p["mix"] for p in products)
        ct_est = x_factor * avg_rpt
        n_lots = int(self.lots_per_day * ct_est / DAY)
        # Steady-state lots accumulate where queues are long, so each step is weighted by its
        # processing time x (1 + u/(1-u)) using the planned utilisation u of its tool group
        # (an M/M/1-style queueing factor, SIMPLIFIED). This shortens the start-up transient.
        cum: dict[str, list[float]] = {}
        for p in products:
            total, acc = 0.0, []
            for step in self.route.steps:
                if step.index > self.route.probe_index:
                    break
                u = min(self.capacity[step.group].expected_utilization, 0.95) if step.group in self.capacity else 0.5
                total += step.sampling * self._step_seconds(step, self.wafers_per_lot, p, 0) * (1.0 + u / (1.0 - u))
                acc.append(total)
            cum[p["id"]] = [a / total for a in acc]
        for _ in range(n_lots):
            u = rng.random()
            lot = self._new_lot(-u * ct_est)
            lot.initial = True
            fractions = cum[lot.product["id"]]
            idx = next(i for i, f in enumerate(fractions) if f >= u)
            # route steps skipped by sampling are allowed as positions only if sampled
            lot.step = idx
            lot.defect_density = sum(self.catalog[s.group].defect_adder_cm2 * 1.5 for s in self.route.steps[:idx])
            lot.def_since_insp = 0.0
            if lot.step > self.route.fab_out_index:
                lot.fab_out_time = -0.1 * ct_est
            self._place_in_queue(lot)
        # a share of packaged lots already in the back-end
        n_backend = int(self.lots_per_day * 0.5 * sum(p["mix"] * p.get("onsite_packaging_fraction", 0.0) for p in products))
        backend_steps = [s.index for s in self.route.steps if s.backend]
        for _ in range(n_backend):
            lot = self._new_lot(-ct_est * 1.1)
            lot.initial = True
            if not lot.packaging:
                lot.packaging = True
            lot.step = backend_steps[int(rng.random() * len(backend_steps))]
            lot.fab_out_time = -0.1 * ct_est
            gross = self.gross_die[lot.product["id"]] * lot.wafers
            lot.units = int(gross * 0.8)
            self._place_in_queue(lot)

    def _place_in_queue(self, lot: Lot) -> None:
        group = self.route[lot.step].group
        lot.location = self.stocker_key[group]
        lot.status = LotStatus.QUEUED
        lot.queue_enter = self.engine.now
        self.queues[group].append(lot)

    def _move(self, lot: Lot, src: str, dst: str, callback: Any) -> TransportJob:
        ba, bb = self.location_building.get(src, "?"), self.location_building.get(dst, "?")
        if ba != bb:  # cross-building moves drive the door traffic of the back-end cleanrooms
            self.building_moves[(ba, bb)] = self.building_moves.get((ba, bb), 0) + 1
        lot.status = LotStatus.TRANSPORT
        job = self.amhs.request(lot, src, dst, callback)
        lot.location = f"MOVE:{job.id}"
        self._touch_lot(lot)
        return job

    def _arrive_stocker(self, lot: Lot, job: TransportJob) -> None:
        lot.location = job.dst
        self._enqueue(lot)

    def _enqueue(self, lot: Lot) -> None:
        group = self.route[lot.step].group
        lot.status = LotStatus.QUEUED
        lot.queue_enter = self.engine.now
        self.queues[group].append(lot)
        self._touch_lot(lot)
        self._dispatch(group)

    # ============================================================== dispatch
    def _family_of(self, lot: Lot) -> str | None:
        return self.route[lot.step].setup_family

    def _recipe_of(self, lot: Lot) -> str:
        return self.route[lot.step].recipe

    def _dispatch(self, group: str) -> None:
        queue = self.queues[group]
        if not queue:
            return
        now = self.engine.now
        et = self.catalog[group]
        idle = [t for t in self.group_tools[group] if t.is_idle and not t.pm_pending and not t.forced_down]
        if not idle:
            return
        while idle and queue:
            if et.is_batch:
                batch, ready_at = self.dispatcher.select_batch(queue, now, et.batch_max_lots, et.batch_min_lots,
                                                               et.batch_max_wait_s, self._recipe_of)
                if batch is None:
                    if ready_at is not None:
                        timer = self._batch_timers.get(group)
                        if timer is None or timer.cancelled or timer.time > ready_at:
                            if timer is not None:
                                timer.cancel()
                            self._batch_timers[group] = self.engine.schedule_at(max(ready_at, now), self._dispatch, group)
                    return
                tool = idle.pop(0)
                lots = batch
            else:
                tool = None
                if et.setup_s > 0:
                    head = sorted(queue, key=lambda l: self.dispatcher.key(l, now))[0]
                    fam = self._family_of(head)
                    tool = next((t for t in idle if t.setup_family == fam), None)
                if tool is None:
                    tool = min(idle, key=lambda t: t.e10_totals(now)[E10.PRD])
                idle.remove(tool)
                lots = [self.dispatcher.select(queue, now, tool.setup_family if et.setup_s > 0 else None, self._family_of)]
            for lot in lots:
                queue.remove(lot)
            self._reserve(tool, lots)

    def _reserve(self, tool: Tool, lots: list[Lot]) -> None:
        tool.reserved = list(lots)
        tool.substate = "waiting for lot delivery"
        self._touch_tool(tool)
        for lot in lots:
            src = lot.location
            if src.startswith("MOVE:"):
                raise RuntimeError(f"lot {lot.id} dispatched while in transport")
            self._move(lot, src, tool.location_key, self._arrive_tool)

    def _arrive_tool(self, lot: Lot, job: TransportJob) -> None:
        tool = self.tools[job.dst[5:]]
        lot.location = tool.location_key
        lot.status = LotStatus.ARRIVED
        lot.tool = tool.id
        tool.reserved.remove(lot)
        tool.lots.append(lot)
        self._touch_lot(lot)
        if not tool.reserved and tool.state == E10.SBY:
            self._start_process(tool)

    # ============================================================ processing
    def _start_process(self, tool: Tool) -> None:
        lots = tool.lots
        step = self.route[lots[0].step]
        et = tool.type
        product = lots[0].product
        wafers = sum(l.wafers for l in lots)
        units = sum(l.units for l in lots)
        timing = self._timing(step, wafers, product, units)
        tool.current_step = step.index
        tool.current_timing = timing
        tool.process_start = self.engine.now
        for lot in lots:
            lot.status = LotStatus.PROCESSING
            lot.step_start = self.engine.now
            self._touch_lot(lot)
        if et.setup_s > 0 and step.setup_family and step.setup_family != tool.setup_family:
            self._set_state(tool, E10.SDT, f"setup: {step.setup_family}")
            tool.phase_end = self.engine.now + et.setup_s
            tool.completion_event = self.engine.schedule(et.setup_s, self._setup_done, tool)
        else:
            self._begin_run(tool, timing["total"])

    def _setup_done(self, tool: Tool) -> None:
        step = self.route[tool.lots[0].step]
        tool.setup_family = step.setup_family
        tool.completion_event = None
        self._begin_run(tool, tool.current_timing["total"])

    def _begin_run(self, tool: Tool, duration: float) -> None:
        step = self.route[tool.lots[0].step]
        self._set_state(tool, E10.PRD, f"processing {step.recipe}")
        tool.process_start = self.engine.now
        tool.phase_end = self.engine.now + duration
        tool.completion_event = self.engine.schedule(duration, self._finish, tool)

    def _finish(self, tool: Tool) -> None:
        now = self.engine.now
        tool.completion_event = None
        lots = tool.lots
        step = self.route[lots[0].step]
        et = tool.type
        drift = tool.drift_factor(now)
        timing = tool.current_timing or {}
        for lot in lots:
            extra = None
            if step.op == "LITHO":
                t0 = tool.process_start + timing.get("lot_overhead", 0.0)
                t1 = t0 + timing.get("coat", 0.0)
                t2 = t1 + timing.get("expose", 0.0)
                extra = {"RESIST_COAT": [round(t0, 1), round(t1, 1)], "EXPOSURE": [round(t1, 1), round(t2, 1)],
                         "DEVELOP": [round(t2, 1), round(now, 1)]}
                lot.last_litho_tool = tool.id
            lot.history.append((step.index, tool.id, round(tool.process_start, 1), round(now, 1), extra))
            adder = et.defect_adder_cm2 * drift * (EXCURSION_MULTIPLIER if tool.excursion else 1.0)
            lot.defect_density += adder
            lot.def_since_insp += adder
            lot.nominal_since_insp += et.defect_adder_cm2 * (1.0 + 0.5 * et.drift_k)
            if adder > 0:
                lot.recent_tools.append(tool.id)
            if et.scrap_per_wafer > 0 and self._rng_q.random() < et.scrap_per_wafer * lot.wafers:
                lot.wafers -= 1
                self.kpis.on_scrap(1)
            self.facility.consume(et, lot.wafers)
            self.kpis.on_move(now, lot.wafers)
            tool.wafers_processed += lot.wafers
            tool.lots_processed += 1
        tool.lots = []
        tool.current_step = None
        tool.current_timing = None
        self._set_state(tool, E10.SBY, "idle")
        for lot in lots:
            lot.tool = None
            self._after_step(lot, step, tool)
        if tool.pm_pending or now >= tool.pm_due_at:
            self._start_pm(tool)
        else:
            self._dispatch(tool.group)

    # ======================================================= step outcomes
    def _after_step(self, lot: Lot, step: Any, tool: Tool) -> None:
        now = self.engine.now
        if lot.wafers <= 0:
            self._finish_lot(lot, LotStatus.SCRAPPED)
            return
        if step.spc:
            action = self._measure(lot, step)
            if action == "rework":
                lot.rework_count += 1
                self.quality.reworks += 1
                self.kpis.on_rework(now)
                lot.step = step.rework_to
                self._route_lot(lot, tool.location_key)
                return
            if action == "hold":
                self._hold(lot, tool.location_key, f"SPC out of spec at {step.recipe}")
                return
        if step.inspection and self._inspect(lot, step):
            self._hold(lot, tool.location_key, f"defect excursion detected at {step.recipe}")
            return
        if step.fab_out:
            pass_p = float(tool.type.p("parametric_yield", 1.0))
            failed = sum(1 for _ in range(lot.wafers) if self._rng_q.random() > pass_p)
            if failed:
                lot.wafers -= failed
                self.kpis.on_scrap(failed)
            if lot.wafers <= 0:
                self._finish_lot(lot, LotStatus.SCRAPPED)
                return
            lot.fab_out_time = now
            ct_s = now - lot.release_time
            self.kpis.on_fab_out(now, lot, ct_s / DAY, ct_s / self.rpt_fab[lot.product["id"]])
        if step.probe:
            product = lot.product
            gross = self.gross_die[product["id"]]
            y = negative_binomial_yield(lot.defect_density, product["die_area_cm2"], product["negative_binomial_alpha"]) * lot.yield_penalty
            lot.gross_die = gross * lot.wafers
            lot.good_die = int(round(gross * lot.wafers * y))
            self.kpis.on_probe(lot.gross_die, lot.good_die, lot.defect_density)
            if lot.packaging:
                lot.units = lot.good_die
        if step.units and lot.units:
            unit_yield = float(tool.type.p("unit_yield", 1.0))
            before = lot.units
            lot.units = int(round(before * unit_yield))
            if step.final_test:
                self.kpis.cum["ft_units_in"] += before
                self.kpis.cum["ft_units_out"] += lot.units
        self._advance(lot, step.index + 1, tool.location_key)

    def _measure(self, lot: Lot, step: Any) -> str:
        now = self.engine.now
        spc = step.spc
        chart = self.quality.chart_for(step)
        offset = 0.0
        if lot.last_litho_tool:
            litho = self.tools[lot.last_litho_tool]
            if step.group == "MET-CD":
                offset = litho.cd_offset_nm(now) * (1.0 if step.recipe.startswith("ADI") else 0.8)
            elif step.group == "MET-OVL":
                frac = min(litho.hours_since_pm(now) / max(litho.type.pm_interval_h, 1.0), 2.0)
                offset = 0.15 * frac * (spc["usl"] - spc["target"])
        value = self._rng_q.gauss(spc["target"] + offset, spc["sigma"])
        if step.group == "MET-OVL":
            value = abs(value)
        flag = chart.add(now, value, lot.id)
        if flag == "OOC":
            self.alarms.event(now, "warning", "spc_ooc", step.recipe, f"SPC out of control: {chart.name} = {value:.2f} {chart.unit} (lot {lot.id})")
        if flag != "OOS":
            return "ok"
        self.quality.oos_events += 1
        if spc.get("on_fail") == "rework" and step.rework_to is not None and lot.rework_count < MAX_REWORKS:
            self.alarms.event(now, "warning", "spc_rework", step.recipe, f"{chart.name} out of spec ({value:.2f} {chart.unit}) - lot {lot.id} sent to litho rework")
            if lot.last_litho_tool and step.group == "MET-CD":
                litho = self.tools[lot.last_litho_tool]
                if abs(litho.cd_offset_nm(now)) > 0.5 * (spc["usl"] - spc["target"]) and not litho.pm_pending:
                    litho.pm_pending = True
                    self.alarms.event(now, "info", "spc_pm", litho.id, f"SPC-triggered early PM requested for {litho.id} (CD drift)")
                    if litho.is_idle:
                        self._start_pm(litho)
            return "rework"
        lot.yield_penalty *= HOLD_YIELD_PENALTY
        return "hold"

    def _inspect(self, lot: Lot, step: Any) -> bool:
        now = self.engine.now
        # UCL is relative to the nominal adders of the steps this lot actually saw since its
        # previous (performed) inspection, so sampled-out inspections do not cause false alarms.
        baseline = lot.nominal_since_insp
        measured = lot.def_since_insp * self._rng_q.lognormvariate(0.0, 0.15)
        excursion = baseline > 0 and measured > INSPECTION_UCL_FACTOR * baseline
        suspects = [self.tools[t] for t in dict.fromkeys(lot.recent_tools) if self.tools[t].excursion]
        lot.def_since_insp = 0.0
        lot.nominal_since_insp = 0.0
        lot.recent_tools = []
        if not excursion:
            return False
        self.quality.excursions_detected += 1
        names = ", ".join(t.id for t in suspects) or "no tool confirmed"
        self.alarms.event(now, "major", "defect_excursion", step.recipe,
                          f"Defect excursion on lot {lot.id} at {step.recipe} ({measured:.3f} /cm2 vs UCL {INSPECTION_UCL_FACTOR * baseline:.3f}); suspects: {names}")
        for tool in suspects:
            tool.excursion = False
            self._take_down(tool, "excursion investigation & chamber clean", self._rng_fail.expovariate(1.0 / (2.0 * tool.type.mttr_h * HOUR)))
            self._schedule_excursion(tool)
        return True

    def _hold(self, lot: Lot, at_key: str, reason: str) -> None:
        now = self.engine.now
        self.quality.holds += 1
        lot.status = LotStatus.HOLD
        lot.hold_reason = reason
        lot.location = at_key
        self._touch_lot(lot)
        duration = self._rng_q.uniform(*HOLD_HOURS) * HOUR
        self.engine.schedule(duration, self._release_hold, lot, at_key)

    def _release_hold(self, lot: Lot, at_key: str) -> None:
        if lot.status != LotStatus.HOLD:
            return
        lot.hold_reason = ""
        self._advance(lot, lot.step + 1, at_key)

    def _advance(self, lot: Lot, index: int, from_key: str) -> None:
        n = len(self.route)
        while index < n:
            step = self.route[index]
            if step.backend and not lot.packaging:
                index = n
                break
            if step.sampling < 1.0 and self._rng_sample.random() >= step.sampling:
                index += 1
                continue
            break
        if index >= n:
            if lot.packaging and lot.step >= self.route.backend_index:
                self.kpis.on_ship_units(self.engine.now, lot.units)
            else:
                self.kpis.on_ship_wafers(self.engine.now, lot.wafers)
            lot.step = min(lot.step, n - 1)
            self._move(lot, from_key, "WH", self._arrive_warehouse)
            return
        lot.step = index
        self._route_lot(lot, from_key)

    def _route_lot(self, lot: Lot, from_key: str) -> None:
        group = self.route[lot.step].group
        et = self.catalog[group]
        if not et.is_batch and not self.queues[group]:
            idle = [t for t in self.group_tools[group] if t.is_idle and not t.pm_pending and not t.forced_down]
            step = self.route[lot.step]
            if idle:
                tool = next((t for t in idle if et.setup_s > 0 and t.setup_family == step.setup_family), None) or idle[0]
                tool.reserved = [lot]
                tool.substate = "waiting for lot delivery"
                self._touch_tool(tool)
                self._move(lot, from_key, tool.location_key, self._arrive_tool)
                return
        self._move(lot, from_key, self.stocker_key[group], self._arrive_stocker)

    def _arrive_warehouse(self, lot: Lot, job: TransportJob) -> None:
        self._finish_lot(lot, LotStatus.DONE)

    def _finish_lot(self, lot: Lot, status: LotStatus) -> None:
        lot.status = status
        lot.done_time = self.engine.now
        lot.location = "WH" if status == LotStatus.DONE else "SCRAP"
        self.lots.pop(lot.id, None)
        self.completed.append(lot)
        if self.tracking:
            self._removed_lots.append(lot.id)
            self._changed_lots.discard(lot.id)

    # ============================================================ equipment
    def _set_state(self, tool: Tool, state: E10, substate: str) -> None:
        tool.set_state(self.engine.now, state, substate)
        self._touch_tool(tool)

    def _interrupt(self, tool: Tool) -> None:
        """Stop whatever the tool is doing; remember a run/setup so it can resume after repair."""
        event = tool.completion_event
        tool.completion_event = None
        tool.interrupted = None
        if event is not None:
            event.cancel()
        if tool.state == E10.PRD and event is not None:
            tool.remaining_s = max(tool.phase_end - self.engine.now, 0.0)
            tool.interrupted = "run"
        elif tool.state == E10.SDT and tool.substate.startswith("setup") and event is not None:
            tool.remaining_s = max(tool.phase_end - self.engine.now, 0.0)
            tool.interrupted = "setup"
        elif tool.state in (E10.SDT, E10.ENG):
            tool.pm_pending = True  # PM / qualification aborted: redo it when the tool is back

    def _fail(self, tool: Tool) -> None:
        tool.failure_event = None
        if tool.state in (E10.SDT, E10.ENG, E10.UDT, E10.NST) and not tool.substate.startswith("setup"):
            self._schedule_failure(tool)
            return
        tool.failures += 1
        repair = self._rng_fail.expovariate(1.0 / (tool.type.mttr_h * HOUR))
        self._take_down(tool, "equipment failure - repair", repair)

    def _take_down(self, tool: Tool, reason: str, duration: float | None) -> None:
        now = self.engine.now
        if tool.failure_event is not None:
            tool.failure_event.cancel()
            tool.failure_event = None
        if tool.state == E10.UDT:
            return
        self._interrupt(tool)
        tool.down_reason = reason
        tool.down_token += 1
        self._set_state(tool, E10.UDT, reason)
        self.alarms.raise_alarm(now, "major", "tool_down", tool.id, f"{tool.id} down: {reason}")
        if duration is not None:
            self.kpis.on_udt(now, duration / HOUR)
            tool.repair_time_s += duration
            self.engine.schedule(duration, self._repair_done, tool, tool.down_token)

    def _repair_done(self, tool: Tool, token: int) -> None:
        if tool.forced_down or tool.state != E10.UDT or token != tool.down_token:
            return
        now = self.engine.now
        self.alarms.clear(now, tool.id, "tool_down")
        tool.down_reason = ""
        self._resume_or_idle(tool)
        self._schedule_failure(tool)

    def _resume_or_idle(self, tool: Tool) -> None:
        if tool.interrupted == "run" and tool.lots:
            tool.interrupted = None
            step = self.route[tool.lots[0].step]
            self._set_state(tool, E10.PRD, f"processing {step.recipe} (resumed)")
            tool.phase_end = self.engine.now + tool.remaining_s
            tool.completion_event = self.engine.schedule(tool.remaining_s, self._finish, tool)
            return
        if tool.interrupted == "setup" and tool.lots:
            tool.interrupted = None
            self._set_state(tool, E10.SDT, "setup (resumed)")
            tool.phase_end = self.engine.now + tool.remaining_s
            tool.completion_event = self.engine.schedule(tool.remaining_s, self._setup_done, tool)
            return
        tool.interrupted = None
        self._set_state(tool, E10.SBY, "idle")
        if tool.lots and not tool.reserved:
            self._start_process(tool)
        elif not tool.lots and not tool.reserved and (tool.pm_pending or self.engine.now >= tool.pm_due_at):
            self._start_pm(tool)
        else:
            self._dispatch(tool.group)

    def _pm_due(self, tool: Tool) -> None:
        if self.engine.now + 1.0 < tool.pm_due_at:
            return
        if tool.is_idle and not tool.forced_down:
            self._start_pm(tool)
        else:
            tool.pm_pending = True

    def _start_pm(self, tool: Tool) -> None:
        if tool.state != E10.SBY or tool.lots or tool.reserved:
            tool.pm_pending = True
            return
        if tool.failure_event is not None:
            tool.failure_event.cancel()
            tool.failure_event = None
        duration = tool.type.pm_duration_h * HOUR * self._rng_fail.uniform(0.85, 1.25)
        self._set_state(tool, E10.SDT, "preventive maintenance")
        tool.completion_event = self.engine.schedule(duration, self._pm_done, tool)

    def _pm_done(self, tool: Tool) -> None:
        self._set_state(tool, E10.ENG, "post-PM qualification")
        tool.completion_event = self.engine.schedule(tool.type.qual_h * HOUR, self._qual_done, tool)

    def _qual_done(self, tool: Tool) -> None:
        now = self.engine.now
        tool.completion_event = None
        tool.last_pm_end = now
        tool.pm_count += 1
        tool.pm_pending = False
        if tool.excursion:
            tool.excursion = False
            self._schedule_excursion(tool)
        tool.pm_due_at = now + tool.type.pm_interval_h * HOUR
        self.engine.schedule_at(tool.pm_due_at, self._pm_due, tool)
        self._schedule_failure(tool)
        if tool.forced_down:
            return
        self._set_state(tool, E10.SBY, "idle")
        self._dispatch(tool.group)

    def _dispatch_all(self) -> None:
        for group in self.queues:
            self._dispatch(group)

    def _excursion_start(self, tool: Tool) -> None:
        if tool.excursion:
            return
        tool.excursion = True
        self.quality.excursions_started += 1

    # ============================================================ periodic
    def _utility_tick(self) -> None:
        dt = float(self.scenario.get("utility_update_interval_s", 300))
        self.facility.update(self.engine.now, dt)
        self._facility_dirty = True
        self.engine.schedule(dt, self._utility_tick)

    def _kpi_tick(self) -> None:
        self.kpis.sample(self.engine.now)
        self._kpi_dirty = True
        self.engine.schedule(float(self.scenario.get("kpi_sample_interval_s", 900)), self._kpi_tick)

    # ======================================================= telemetry hooks
    def _touch_tool(self, tool: Tool) -> None:
        if self.tracking:
            self._changed_tools.add(tool.id)

    def _touch_lot(self, lot: Lot) -> None:
        if self.tracking:
            self._changed_lots.add(lot.id)

    # ============================================================ public API
    @property
    def now(self) -> float:
        return self.engine.now

    def run_until(self, t_end: float) -> int:
        return self.engine.run_until(t_end)

    def advance(self, dt: float) -> int:
        return self.engine.run_until(self.engine.now + dt)

    def warmup(self, days: float | None = None) -> None:
        days = float(self.scenario.get("warmup_days", 2.0)) if days is None else days
        if days > 0:
            self.run_until(self.engine.now + days * DAY)
        self.kpis.reset(self.engine.now, keep_windows=True)
        for hist in self.kpis.history.values():
            hist.clear()
        self.kpis.sample(self.engine.now)
        self.alarms.new.clear()
        self.alarms.cleared.clear()
        self.warmed_up = True

    def enable_tracking(self, enabled: bool = True) -> None:
        self.tracking = enabled
        self.amhs.record_paths = enabled
        self.amhs.new_jobs.clear()
        self._changed_tools.clear()
        self._changed_lots.clear()
        self._removed_lots.clear()

    def snapshot(self) -> dict[str, Any]:
        now = self.engine.now
        return {
            "type": "snapshot",
            "v": TELEMETRY_SCHEMA_VERSION,
            "sim_time": round(now, 2),
            "datetime": self.clock.iso(now),
            "sun": self.clock.sun(now),
            "tools": [t.brief() for t in self.tools.values()],
            "lots": [l.brief() for l in self.lots.values()],
            "transports": [j.telemetry() for j in self.amhs.active.values()],
            "vehicles": self.amhs.vehicle_positions(),
            "kpi": self.kpis.latest,
            "facility": self.facility.state,
            "alarms": self.alarms.active_list(),
            "recent_events": self.alarms.recent(40),
            "dispatch_rule": self.dispatcher.rule,
            "wafer_starts_per_day": self.wafer_starts_per_day,
        }

    def drain_frame(self, max_paths: int = 400) -> dict[str, Any]:
        now = self.engine.now
        jobs = self.amhs.new_jobs
        self.amhs.new_jobs = []
        if len(jobs) > max_paths:
            jobs = jobs[-max_paths:]
        new_alarms, cleared = self.alarms.drain()
        frame: dict[str, Any] = {
            "type": "frame",
            "v": TELEMETRY_SCHEMA_VERSION,
            "sim_time": round(now, 2),
            "datetime": self.clock.iso(now),
            "sun": self.clock.sun(now),
            "tools": [self.tools[tid].brief() for tid in self._changed_tools],
            "lots": [self.lots[lid].brief() for lid in self._changed_lots if lid in self.lots],
            "lots_removed": list(self._removed_lots),
            "transports": [j.telemetry() for j in jobs if not j.done or j.times[4] >= now - 1.0],
            "alarms": new_alarms,
            "alarms_cleared": cleared,
        }
        if self._kpi_dirty:
            frame["kpi"] = self.kpis.latest
            self._kpi_dirty = False
        if self._facility_dirty:
            frame["facility"] = self.facility.state
            self._facility_dirty = False
        self._changed_tools.clear()
        self._changed_lots.clear()
        self._removed_lots.clear()
        return frame

    # ---- static descriptions ---------------------------------------------
    def layout(self) -> dict[str, Any]:
        zones = []
        for zl in self.zone_layouts:
            z = zl.zone
            zones.append({
                "id": z["id"], "name": z["name"], "building": z["building"], "rect": z["rect"], "side": z.get("side", "N"),
                "floor_z": zl.stocker.z, "iso_class": value_of(z["iso_class"]), "ffu_coverage": value_of(z["ffu_coverage"]),
                "face_velocity_mps": value_of(z["face_velocity_mps"]), "yellow_light": bool(z.get("yellow_light", False)),
                "groups": z["groups"], "color": z.get("color", "#888888"),
                "aisles": [{"x": a.x, "y0": a.y_start, "y1": a.y_end} for a in zl.aisles],
            })
        return {
            "schema": TELEMETRY_SCHEMA_VERSION,
            "version": __version__,
            "campus": self.data.campus,
            "zones": zones,
            "airlocks": self.data.fab_layout.get("airlocks", []),
            "tools": [t.placement.to_dict() for t in self.tools.values()],
            "stockers": [zl.stocker.to_dict() for zl in self.zone_layouts],
            "rail": self.network.to_dict(),
            "rail_z": self.rail_z,
            "warehouse_dock": list(WAREHOUSE_XYZ),
            "locations": {k: [round(c, 2) for c in v] for k, v in self.locations.items()},
        }

    def cleanroom_architecture(self) -> dict[str, Any]:
        return self.cleanroom.describe()

    def certify_cleanroom(self, zone_id: str, state: str = "operational") -> dict[str, Any]:
        return self.cleanroom.certify(zone_id, state)

    def cleanroom_command(self, action: str, target: str = "", minutes: float = 30.0, value: float | None = None) -> dict[str, Any]:
        return self.cleanroom.command(action, target, minutes, value)

    def process_description(self) -> dict[str, Any]:
        return {
            "route_id": self.route.route_id,
            "route_name": self.route.name,
            "stages": self.route.stages,
            "steps": [s.to_dict() for s in self.route.steps],
            "mask_layers": self.route.mask_layers,
            "products": list(self.products.values()),
            "raw_process_time_h": {pid: round(v / HOUR, 2) for pid, v in self.rpt_fab.items()},
            "gross_die_per_wafer": self.gross_die,
        }

    def capacity_plan(self) -> list[dict[str, Any]]:
        return [c.to_dict() for c in sorted(self.capacity.values(), key=lambda c: -c.expected_utilization)]

    def tool_detail(self, tool_id: str) -> dict[str, Any]:
        tool = self.tools[tool_id]
        d = tool.detail(self.engine.now)
        d["equipment_type"] = tool.type.to_dict()
        d["queue"] = [l.id for l in self.queues.get(tool.group, [])]
        if tool.current_step is not None:
            d["current_step_detail"] = self.route[tool.current_step].to_dict()
        d["phase_end"] = tool.phase_end if tool.completion_event is not None else None
        return d

    def lot_detail(self, lot_id: str) -> dict[str, Any]:
        lot = self.lots.get(lot_id) or next((l for l in self.completed if l.id == lot_id), None)
        if lot is None:
            raise KeyError(lot_id)
        step = self.route[lot.step]
        job = self.amhs.active.get(lot.transport_id) if lot.transport_id else None
        return {
            "id": lot.id, "product": lot.product["id"], "product_name": lot.product["name"], "wafers": lot.wafers,
            "wafers_start": lot.wafers_start, "priority": lot.priority, "status": lot.status.value, "location": lot.location,
            "step": lot.step, "steps_total": len(self.route), "current_step": step.to_dict(),
            "stage": step.stage_n, "release_time": lot.release_time, "due_time": lot.due_time,
            "fab_out_time": lot.fab_out_time, "done_time": lot.done_time, "defect_density_cm2": round(lot.defect_density, 5),
            "rework_count": lot.rework_count, "hold_reason": lot.hold_reason, "packaging": lot.packaging,
            "good_die": lot.good_die, "gross_die": lot.gross_die, "units": lot.units, "initial_wip": lot.initial,
            "history": [{"step": h[0], "name": self.route[h[0]].name, "op": self.route[h[0]].op, "stage": self.route[h[0]].stage_n,
                         "tool": h[1], "t_start": h[2], "t_end": h[3], "substages": h[4]} for h in lot.history],
            "transport": job.telemetry() if job else None,
        }

    # ---- operator commands --------------------------------------------------
    def set_dispatch_rule(self, rule: str) -> None:
        self.dispatcher.set_rule(rule)
        self.alarms.event(self.engine.now, "info", "operations", "MES", f"Dispatch rule changed to {rule}")

    def set_start_rate(self, wafers_per_day: float) -> None:
        if wafers_per_day < 0:
            raise ValueError("start rate must be >= 0")
        self.wafer_starts_per_day = float(wafers_per_day)
        if self._release_event is not None:
            self._release_event.cancel()
        delay = DAY / self.lots_per_day if self.lots_per_day > 0 else HOUR
        self._release_event = self.engine.schedule(min(delay, HOUR), self._release)
        self.alarms.event(self.engine.now, "info", "operations", "MES", f"Wafer start rate set to {wafers_per_day:.0f} wafers/day")

    def tool_command(self, tool_id: str, action: str) -> dict[str, Any]:
        tool = self.tools[tool_id]
        now = self.engine.now
        if action == "start_pm":
            if tool.is_idle and not tool.forced_down:
                self._start_pm(tool)
            else:
                tool.pm_pending = True
        elif action == "force_down":
            tool.forced_down = True
            self._take_down(tool, "taken down by operator", None)
        elif action == "restore":
            if tool.forced_down:
                tool.forced_down = False
                self.alarms.clear(now, tool.id, "tool_down")
                tool.down_reason = ""
                self._resume_or_idle(tool)
                self._schedule_failure(tool)
        else:
            raise ValueError(f"unknown tool action {action}")
        self.alarms.event(now, "info", "operations", tool.id, f"Operator command '{action}' on {tool.id}")
        return self.tool_detail(tool_id)

    def lot_command(self, lot_id: str, action: str) -> dict[str, Any]:
        lot = self.lots[lot_id]
        if action == "hot":
            lot.priority = 1
        elif action == "normal":
            lot.priority = 0
        else:
            raise ValueError(f"unknown lot action {action}")
        self._touch_lot(lot)
        self.alarms.event(self.engine.now, "info", "operations", lot.id, f"Lot {lot.id} priority set to {action}")
        return self.lot_detail(lot_id)
