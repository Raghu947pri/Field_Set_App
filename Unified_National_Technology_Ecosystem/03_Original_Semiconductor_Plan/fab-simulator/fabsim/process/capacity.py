"""Static capacity planning (classic fab capacity model, FACTORY_PHYSICS).

For each tool group g:
    load_g [tool-s/day] = sum over route steps on g of
                          lots/day x P(step visited) x time(step) [/ avg batch]
    tools_g = ceil(load_g / (86400 x availability_g x target_utilisation_g))

P(step visited) folds in metrology sampling and the share of lots that are
packaged on site. Setups are included as an allowance: with F distinct setup
families on a group, a setup is assumed for SETUP_SHARE x (1 - 1/F) of the lots
(SIMPLIFIED; the dispatcher's setup avoidance keeps the real share lower).
Rework and transport are ignored here; the discrete-event simulation then shows
the real utilisation and queues.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from .equipment import EquipmentCatalog
from .route import Route
from .timing import gross_dies, step_time

SECONDS_PER_DAY = 86400.0
SETUP_SHARE = 0.5


@dataclass
class GroupCapacity:
    group: str
    load_tool_s_per_day: float
    availability: float
    target_utilization: float
    tools: int
    expected_utilization: float
    steps: int
    raw_process_time_s: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "group": self.group,
            "load_tool_hours_per_day": round(self.load_tool_s_per_day / 3600.0, 2),
            "availability": round(self.availability, 4),
            "target_utilization": self.target_utilization,
            "tools": self.tools,
            "expected_utilization": round(self.expected_utilization, 4),
            "steps": self.steps,
        }


def expected_units(product: dict[str, Any], wafers: int, die_yield: float = 0.85) -> int:
    return int(gross_dies(product) * wafers * die_yield)


def plan_capacity(
    route: Route,
    catalog: EquipmentCatalog,
    products: list[dict[str, Any]],
    wafer_starts_per_day: float,
    wafers_per_lot: int,
    sizing: dict[str, Any],
) -> dict[str, GroupCapacity]:
    lots_per_day = wafer_starts_per_day / wafers_per_lot
    targets = sizing.get("target_utilization", {})
    default_target = float(targets.get("default", 0.8))
    overrides = sizing.get("overrides", {})
    minimum = int(sizing.get("minimum_tools", 1))

    loads: dict[str, float] = {}
    rpt: dict[str, float] = {}
    steps_per_group: dict[str, int] = {}
    families: dict[str, set[str]] = {}
    for step in route.steps:
        if step.setup_family:
            families.setdefault(step.group, set()).add(step.setup_family)
    for step in route.steps:
        et = catalog[step.group]
        steps_per_group[step.group] = steps_per_group.get(step.group, 0) + 1
        n_fam = len(families.get(step.group, ()))
        setup_allowance = et.setup_s * SETUP_SHARE * (1.0 - 1.0 / n_fam) if n_fam > 1 else 0.0
        for product in products:
            share = product["mix"]
            visit = step.sampling
            units = 0
            if step.backend:
                visit *= product.get("onsite_packaging_fraction", 0.0)
                units = expected_units(product, wafers_per_lot)
            if visit <= 0:
                continue
            t = step_time(et, step, wafers_per_lot, product, units)["total"]
            if et.is_batch:
                avg_batch = max(1.0, 0.75 * et.batch_max_lots)
                per_lot = t / avg_batch
            else:
                per_lot = t + setup_allowance
            loads[step.group] = loads.get(step.group, 0.0) + lots_per_day * share * visit * per_lot
            rpt[step.group] = rpt.get(step.group, 0.0) + share * visit * t

    result: dict[str, GroupCapacity] = {}
    for group, load in loads.items():
        et = catalog[group]
        avail = et.availability
        target = float(targets.get(group, default_target))
        if group in overrides:
            tools = int(overrides[group])
        else:
            tools = max(minimum, math.ceil(load / (SECONDS_PER_DAY * avail * target)))
        util = load / (tools * SECONDS_PER_DAY * avail)
        result[group] = GroupCapacity(group, load, avail, target, tools, util, steps_per_group[group], rpt[group])
    return result


def raw_process_time_s(route: Route, catalog: EquipmentCatalog, product: dict[str, Any], wafers_per_lot: int,
                       include_backend: bool = True, until_index: int | None = None) -> float:
    """Sum of nominal step times (no queueing, no transport) for one lot."""
    total = 0.0
    for step in route.steps[: until_index]:
        if step.backend and not include_backend:
            continue
        units = expected_units(product, wafers_per_lot) if step.backend else 0
        total += step.sampling * step_time(catalog[step.group], step, wafers_per_lot, product, units)["total"]
    return total
