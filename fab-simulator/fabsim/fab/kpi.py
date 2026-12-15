"""Manufacturing KPIs, rolling windows and history for the operations dashboard.

Definitions (FACTORY_PHYSICS / SEMI_E10 / SEMI_E79):
* moves            wafer-steps completed (wafers x steps), a standard fab activity metric
* fab outs         wafers completing front-end processing (after WAT)
* cycle time (CT)  release -> fab out, in days; also per mask layer
* X-factor         CT / raw process time (RPT, no queueing or transport)
* Little's law     WIP = throughput x cycle time (shown as a consistency check)
* utilisation      E10 productive time / calendar time over the sample window
* availability     E10 up time (PRD+SBY+ENG) / calendar time
* OEE (simplified) availability x performance (PRD share of up time) x quality
"""

from __future__ import annotations

from collections import deque
from typing import TYPE_CHECKING, Any

from .lot import LotStatus
from .tool import E10, UP_STATES

if TYPE_CHECKING:  # pragma: no cover
    from .model import FabModel

DAY = 86400.0
HISTORY_POINTS = 2880  # 30 days of 15-minute samples

HISTORY_METRICS = (
    "wip_lots", "fab_outs_per_day", "moves_per_day", "cycle_time_days", "x_factor", "utilization", "availability",
    "die_yield", "line_yield", "power_mw", "upw_m3h", "city_water_m3_per_day", "cooling_mw", "chemical_l_per_day",
    "cost_per_wafer_usd", "tools_down", "oht_utilization", "litho_temp_c", "litho_dp_pa", "queue_lots",
)


class Window:
    """Sum of (t, value) events over a trailing time window."""

    def __init__(self, length_s: float = DAY) -> None:
        self.length = length_s
        self.events: deque[tuple[float, float]] = deque()
        self.total = 0.0

    def add(self, t: float, value: float) -> None:
        self.events.append((t, value))
        self.total += value

    def value(self, now: float) -> float:
        cutoff = now - self.length
        ev = self.events
        while ev and ev[0][0] < cutoff:
            self.total -= ev.popleft()[1]
        return self.total


class KPITracker:
    def __init__(self, model: "FabModel") -> None:
        self.model = model
        self.history: dict[str, deque[tuple[float, float]]] = {m: deque(maxlen=HISTORY_POINTS) for m in HISTORY_METRICS}
        self.reset(0.0)

    def reset(self, now: float, keep_windows: bool = False) -> None:
        """Start a new statistics period. ``keep_windows`` keeps the trailing 24 h windows and
        recent cycle times (used after warm-up so rates are immediately meaningful)."""
        self.t_reset = now
        if not keep_windows:
            self.t_window_start = now
            self.starts = Window()
            self.fab_outs = Window()
            self.fab_outs_3d = Window(3 * DAY)
            self.moves = Window()
            self.units_shipped = Window()
            self.wafers_shipped = Window()
            self.udt_hours = Window()
            self.reworks = Window()
            self.cycle_times: deque[tuple[float, float, float]] = deque(maxlen=200)  # (t, CT days, X-factor)
            self.probe_results: deque[tuple[int, int, float]] = deque(maxlen=100)
        self.cum = {"wafers_started": 0, "wafers_fab_out": 0, "wafers_scrapped": 0, "lots_completed": 0,
                    "units_shipped": 0, "wafers_shipped": 0, "moves": 0, "gross_die": 0, "good_die": 0,
                    "ft_units_in": 0, "ft_units_out": 0}
        self._prev_tool_totals = {tid: t.e10_totals(now) for tid, t in self.model.tools.items()}
        self._prev_t = now
        self.latest: dict[str, Any] = {}
        self.group_window: dict[str, dict[str, float]] = {}

    # ---- event hooks ----------------------------------------------------
    def on_start(self, now: float, wafers: int) -> None:
        self.starts.add(now, wafers)
        self.cum["wafers_started"] += wafers

    def on_move(self, now: float, wafers: int) -> None:
        self.moves.add(now, wafers)
        self.cum["moves"] += wafers

    def on_fab_out(self, now: float, lot: Any, ct_days: float, x_factor: float) -> None:
        self.fab_outs.add(now, lot.wafers)
        self.fab_outs_3d.add(now, lot.wafers)
        self.cum["wafers_fab_out"] += lot.wafers
        if not lot.initial:
            self.cycle_times.append((now, ct_days, x_factor))

    def on_probe(self, gross: int, good: int, d0: float) -> None:
        self.cum["gross_die"] += gross
        self.cum["good_die"] += good
        self.probe_results.append((gross, good, d0))

    def on_ship_units(self, now: float, units: int) -> None:
        self.units_shipped.add(now, units)
        self.cum["units_shipped"] += units
        self.cum["lots_completed"] += 1

    def on_ship_wafers(self, now: float, wafers: int) -> None:
        self.wafers_shipped.add(now, wafers)
        self.cum["wafers_shipped"] += wafers
        self.cum["lots_completed"] += 1

    def on_scrap(self, wafers: int) -> None:
        self.cum["wafers_scrapped"] += wafers

    def on_udt(self, now: float, hours: float) -> None:
        self.udt_hours.add(now, hours)

    def on_rework(self, now: float) -> None:
        self.reworks.add(now, 1)

    # ---- sampling -------------------------------------------------------
    def sample(self, now: float) -> dict[str, Any]:
        m = self.model
        dt = max(now - self._prev_t, 1e-9)
        groups: dict[str, dict[str, float]] = {}
        fe_prd = fe_up = fe_n = 0.0
        for tid, tool in m.tools.items():
            totals = tool.e10_totals(now)
            prev = self._prev_tool_totals.get(tid)
            if prev is None:
                prev = {s: 0.0 for s in E10}
            prd = (totals[E10.PRD] - prev[E10.PRD]) / dt
            up = sum(totals[s] - prev[s] for s in UP_STATES) / dt
            self._prev_tool_totals[tid] = totals
            g = groups.setdefault(tool.group, {"prd": 0.0, "up": 0.0, "n": 0})
            g["prd"] += prd
            g["up"] += up
            g["n"] += 1
            if tool.building == "FAB1":
                fe_prd += prd
                fe_up += up
                fe_n += 1
        self._prev_t = now
        group_rows = []
        for gid, g in groups.items():
            queue = m.queues.get(gid, [])
            waits = [now - lot.queue_enter for lot in queue]
            tools = m.group_tools[gid]
            row = {
                "group": gid, "tools": int(g["n"]), "utilization": round(g["prd"] / g["n"], 4),
                "availability": round(g["up"] / g["n"], 4), "queue_lots": len(queue),
                "avg_wait_h": round(sum(waits) / len(waits) / 3600.0, 2) if waits else 0.0,
                "max_wait_h": round(max(waits) / 3600.0, 2) if waits else 0.0,
                "down": sum(1 for t in tools if t.state in (E10.UDT, E10.SDT)),
                "planned_utilization": round(m.capacity[gid].expected_utilization, 4) if gid in m.capacity else None,
                "zone": m.group_zone.get(gid),
            }
            row["bottleneck_score"] = round(row["utilization"] + 0.05 * row["avg_wait_h"], 4)
            group_rows.append(row)
        group_rows.sort(key=lambda r: -r["bottleneck_score"])

        lots = m.lots.values()
        wip_fab = [l for l in lots if l.step <= m.route.fab_out_index and l.status not in (LotStatus.DONE, LotStatus.SCRAPPED)]
        wip_all = [l for l in lots if l.status not in (LotStatus.DONE, LotStatus.SCRAPPED)]
        status_counts: dict[str, int] = {}
        for l in wip_all:
            status_counts[l.status.value] = status_counts.get(l.status.value, 0) + 1
        stage_counts: dict[int, int] = {}
        for l in wip_all:
            n = m.route[l.step].stage_n
            stage_counts[n] = stage_counts.get(n, 0) + 1

        fab_outs_day = self.fab_outs.value(now)
        elapsed_days = max((now - self.t_window_start) / DAY, 1e-9)
        window_days = min(1.0, elapsed_days)
        fab_outs_rate = fab_outs_day / window_days
        moves_rate = self.moves.value(now) / window_days
        starts_rate = self.starts.value(now) / window_days
        cts = [c for _, c, _ in self.cycle_times]
        xfs = [x for _, _, x in self.cycle_times]
        ct_days = sum(cts) / len(cts) if cts else None
        xf = sum(xfs) / len(xfs) if xfs else None
        masks = len(m.route.mask_layers)
        # Little's law uses a 3-day throughput window to damp batch-driven daily fluctuations
        th_lots_day = self.fab_outs_3d.value(now) / min(3.0, elapsed_days) / m.wafers_per_lot
        gross = sum(g for g, _, _ in self.probe_results)
        good = sum(gd for _, gd, _ in self.probe_results)
        d0s = [d for _, _, d in self.probe_results]
        die_yield = good / gross if gross else None
        started = self.cum["wafers_started"]
        line_yield = 1.0 - self.cum["wafers_scrapped"] / started if started else None
        util = fe_prd / fe_n if fe_n else 0.0
        avail = fe_up / fe_n if fe_n else 0.0
        performance = util / avail if avail > 0 else 0.0
        quality = line_yield if line_yield is not None else 1.0
        fac = m.facility.state or {}
        elec = fac.get("electrical", {})
        costs = fac.get("costs", {})
        daily_cost = (costs.get("utilities_usd_per_day", 0) + costs.get("depreciation_usd_per_day", 0)
                      + costs.get("facility_depreciation_usd_per_day", 0) + costs.get("maintenance_usd_per_day", 0)
                      + costs.get("labor_usd_per_day", 0) + starts_rate * m.raw_wafer_cost)
        cost_per_wafer = daily_cost / fab_outs_rate if fab_outs_rate > 0 else None
        litho = next((z for z in fac.get("cleanroom", []) if z["id"] == "Z_LITHO"), {})
        amhs = m.amhs.stats()
        alarms_active = m.alarms.active_list()
        sev_counts: dict[str, int] = {}
        for a in alarms_active:
            sev_counts[a["severity"]] = sev_counts.get(a["severity"], 0) + 1
        queue_total = sum(len(q) for q in m.queues.values())

        kpi = {
            "t": now,
            "datetime": m.clock.iso(now),
            "wip_lots": len(wip_all),
            "wip_wafers": sum(l.wafers for l in wip_all),
            "wip_fab_lots": len(wip_fab),
            "wip_by_status": status_counts,
            "wip_by_stage": {str(k): v for k, v in sorted(stage_counts.items())},
            "starts_per_day": round(starts_rate, 1),
            "fab_outs_per_day": round(fab_outs_rate, 1),
            "moves_per_day": round(moves_rate),
            "units_shipped_per_day": round(self.units_shipped.value(now) / window_days),
            "wafers_shipped_per_day": round(self.wafers_shipped.value(now) / window_days, 1),
            "cycle_time_days": None if ct_days is None else round(ct_days, 3),
            "days_per_mask_layer": None if ct_days is None else round(ct_days / masks, 3),
            "x_factor": None if xf is None else round(xf, 3),
            "littles_law": {
                "wip_fab_lots": len(wip_fab),
                "throughput_lots_per_day": round(th_lots_day, 2),
                "cycle_time_days": None if ct_days is None else round(ct_days, 3),
                "predicted_wip_lots": None if ct_days is None else round(th_lots_day * ct_days, 1),
            },
            "utilization": round(util, 4),
            "availability": round(avail, 4),
            "oee": round(avail * performance * quality, 4),
            "die_yield": None if die_yield is None else round(die_yield, 4),
            "d0_per_cm2": round(sum(d0s) / len(d0s), 4) if d0s else None,
            "line_yield": None if line_yield is None else round(line_yield, 5),
            "final_test_yield": None if not self.cum["ft_units_in"] else round(self.cum["ft_units_out"] / self.cum["ft_units_in"], 4),
            "reworks_per_day": round(self.reworks.value(now) / window_days, 1),
            "udt_hours_per_day": round(self.udt_hours.value(now) / window_days, 1),
            "tools_down": sum(1 for t in m.tools.values() if t.state in (E10.UDT, E10.SDT)),
            "tools_total": len(m.tools),
            "queue_lots": queue_total,
            "schedule_attainment": round(fab_outs_rate / m.wafer_starts_per_day, 3) if m.wafer_starts_per_day else None,
            "cost_per_wafer_usd": None if cost_per_wafer is None else round(cost_per_wafer, 1),
            "cost_per_day_usd": round(daily_cost),
            "power_mw": elec.get("total_mw"),
            "upw_m3h": fac.get("upw", {}).get("production_m3h"),
            "city_water_m3_per_day": fac.get("water", {}).get("city_water_m3_per_day"),
            "cooling_mw": fac.get("cooling", {}).get("load_mw"),
            "chemical_l_per_day": fac.get("chemical_use_l_per_day"),
            "oht_utilization": round(amhs["oht_utilization"], 3),
            "amhs_avg_wait_s": round(amhs["avg_wait_s"], 1),
            "alarms_active": sev_counts,
            "bottlenecks": group_rows[:6],
            "groups": sorted(group_rows, key=lambda r: r["group"]),
            "cumulative": dict(self.cum),
            "quality": m.quality.summary(),
            "litho_temp_c": litho.get("temperature_c"),
            "litho_dp_pa": litho.get("dp_pa"),
        }
        for metric in HISTORY_METRICS:
            val = kpi.get(metric)
            if isinstance(val, (int, float)):
                self.history[metric].append((round(now, 1), val))
        self.latest = kpi
        return kpi

    def history_dict(self, metrics: list[str] | None = None, max_points: int = 600) -> dict[str, list[list[float]]]:
        out = {}
        for metric in metrics or HISTORY_METRICS:
            pts = list(self.history.get(metric, ()))
            if len(pts) > max_points:
                stride = len(pts) / max_points
                pts = [pts[int(i * stride)] for i in range(max_points)]
            out[metric] = [[t, v] for t, v in pts]
        return out
