"""Quality management: SPC charts, defect excursions, yield bookkeeping.

* Metrology steps produce a measurement = target + tool offset + Gaussian noise
  (SIMPLIFIED). Points beyond the specification limits are out-of-spec (OOS) and
  trigger the step's action (litho rework or engineering hold); Western Electric
  rules 1 and 2 flag out-of-control (OOC) signals as alarms.
* Each processing step adds killer defects (defects/cm2) scaled by the tool's
  condition since its last PM and by an active particle excursion.
* Defect inspection compares the defects accumulated since the previous
  inspection against an upper control limit derived from the nominal route.
"""

from __future__ import annotations

from collections import deque
from typing import Any

EXCURSION_MULTIPLIER = 25.0
EXCURSION_MEAN_INTERVAL_H = 4000.0
INSPECTION_UCL_FACTOR = 2.2
HOLD_HOURS = (1.0, 4.0)
HOLD_YIELD_PENALTY = 0.97
MAX_REWORKS = 2


class SPCChart:
    def __init__(self, name: str, unit: str, target: float, sigma: float, lsl: float, usl: float) -> None:
        self.name = name
        self.unit = unit
        self.target = target
        self.sigma = sigma
        self.lsl = lsl
        self.usl = usl
        self.points: deque[tuple[float, float, str, str]] = deque(maxlen=200)
        self.ooc = 0
        self.oos = 0

    def add(self, t: float, value: float, lot_id: str) -> str:
        flag = "OK"
        if value < self.lsl or value > self.usl:
            flag = "OOS"
            self.oos += 1
        else:
            dev = (value - self.target) / self.sigma if self.sigma > 0 else 0.0
            if abs(dev) > 3.0:
                flag = "OOC"
            elif len(self.points) >= 2:
                last = [self.points[-1][1], self.points[-2][1], value]
                same_side = [(v - self.target) / self.sigma for v in last]
                if sum(1 for d in same_side if d > 2.0) >= 2 or sum(1 for d in same_side if d < -2.0) >= 2:
                    flag = "OOC"
            if flag == "OOC":
                self.ooc += 1
        self.points.append((t, value, lot_id, flag))
        return flag

    def to_dict(self, max_points: int = 200) -> dict[str, Any]:
        pts = list(self.points)[-max_points:]
        return {
            "name": self.name, "unit": self.unit, "target": self.target, "sigma": self.sigma,
            "lsl": self.lsl, "usl": self.usl, "ucl": self.target + 3 * self.sigma, "lcl": self.target - 3 * self.sigma,
            "ooc": self.ooc, "oos": self.oos,
            "points": [[round(t, 1), round(v, 4), lot, f] for t, v, lot, f in pts],
        }


class QualitySystem:
    def __init__(self) -> None:
        self.charts: dict[str, SPCChart] = {}
        self.inspection_baseline: dict[int, float] = {}
        self.excursions_started = 0
        self.excursions_detected = 0
        self.reworks = 0
        self.holds = 0
        self.oos_events = 0

    def chart_for(self, step: Any) -> SPCChart:
        chart = self.charts.get(step.recipe)
        if chart is None:
            spc = step.spc
            chart = SPCChart(spc["name"], spc["unit"], spc["target"], spc["sigma"], spc["lsl"], spc["usl"])
            self.charts[step.recipe] = chart
        return chart

    def compute_inspection_baselines(self, route: Any, catalog: Any) -> None:
        """Expected nominal defect adders between consecutive inspection steps (drift at mid-PM)."""
        acc = 0.0
        for step in route.steps:
            et = catalog[step.group]
            acc += et.defect_adder_cm2 * (1.0 + 0.5 * et.drift_k)
            if step.inspection:
                self.inspection_baseline[step.index] = acc
                acc = 0.0

    def summary(self) -> dict[str, Any]:
        return {
            "charts": len(self.charts),
            "excursions_started": self.excursions_started,
            "excursions_detected": self.excursions_detected,
            "reworks": self.reworks,
            "holds": self.holds,
            "oos_events": self.oos_events,
            "ooc_total": sum(c.ooc for c in self.charts.values()),
        }
