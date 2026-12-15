"""Production tool instance with SEMI E10 state accounting.

E10 basic states (REAL taxonomy; SEMI_E10): PRD productive, SBY standby, ENG
engineering, SDT scheduled downtime (PM, setup), UDT unscheduled downtime
(failures, excursion investigations), NST non-scheduled time.
"""

from __future__ import annotations

from enum import Enum
from typing import Any

from ..core.engine import Event
from ..layout.placement import ToolPlacement
from ..process.equipment import EquipmentType


class E10(str, Enum):
    PRD = "PRD"
    SBY = "SBY"
    ENG = "ENG"
    SDT = "SDT"
    UDT = "UDT"
    NST = "NST"


E10_LABELS = {
    "PRD": "Productive",
    "SBY": "Standby",
    "ENG": "Engineering",
    "SDT": "Scheduled downtime",
    "UDT": "Unscheduled downtime",
    "NST": "Non-scheduled",
}

UP_STATES = (E10.PRD, E10.SBY, E10.ENG)


class Tool:
    __slots__ = (
        "id", "type", "group", "placement", "zone", "building", "location_key", "state", "substate", "state_since",
        "time_in_state", "lots", "reserved", "setup_family", "pm_due_at", "last_pm_end", "failure_event",
        "completion_event", "remaining_s", "phase_end", "excursion", "wafers_processed", "lots_processed",
        "failures", "repair_time_s", "pm_count", "pm_pending", "current_step", "current_timing", "process_start",
        "down_reason", "forced_down", "interrupted", "down_token",
    )

    def __init__(self, tool_id: str, et: EquipmentType, placement: ToolPlacement) -> None:
        self.id = tool_id
        self.type = et
        self.group = et.id
        self.placement = placement
        self.zone = placement.zone_id
        self.building = placement.building
        self.location_key = f"TOOL:{tool_id}"
        self.state = E10.SBY
        self.substate = "idle"
        self.state_since = 0.0
        self.time_in_state = {s: 0.0 for s in E10}
        self.lots: list[Any] = []
        self.reserved: list[Any] = []
        self.setup_family: str | None = None
        self.pm_due_at = 0.0
        self.last_pm_end = 0.0
        self.failure_event: Event | None = None
        self.completion_event: Event | None = None
        self.remaining_s = 0.0
        self.phase_end = 0.0
        self.excursion = False
        self.wafers_processed = 0
        self.lots_processed = 0
        self.failures = 0
        self.repair_time_s = 0.0
        self.pm_count = 0
        self.pm_pending = False
        self.current_step: int | None = None
        self.current_timing: dict[str, Any] | None = None
        self.process_start = 0.0
        self.down_reason = ""
        self.forced_down = False
        self.interrupted: str | None = None
        self.down_token = 0

    # ------------------------------------------------------------------
    def set_state(self, now: float, state: E10, substate: str) -> None:
        self.time_in_state[self.state] += now - self.state_since
        self.state = state
        self.substate = substate
        self.state_since = now

    def e10_fractions(self, now: float) -> dict[str, float]:
        totals = dict(self.time_in_state)
        totals[self.state] += now - self.state_since
        elapsed = sum(totals.values())
        if elapsed <= 0:
            return {s.value: (1.0 if s == self.state else 0.0) for s in E10}
        return {s.value: totals[s] / elapsed for s in E10}

    def e10_totals(self, now: float) -> dict[E10, float]:
        totals = dict(self.time_in_state)
        totals[self.state] += now - self.state_since
        return totals

    @property
    def is_up(self) -> bool:
        return self.state in UP_STATES

    @property
    def is_idle(self) -> bool:
        return self.state == E10.SBY and not self.lots and not self.reserved

    def hours_since_pm(self, now: float) -> float:
        return max(0.0, (now - self.last_pm_end) / 3600.0)

    def drift_factor(self, now: float) -> float:
        """Chamber/condition degradation since the last PM (SIMPLIFIED linear model)."""
        frac = min(self.hours_since_pm(now) / max(self.type.pm_interval_h, 1.0), 2.0)
        return 1.0 + self.type.drift_k * frac

    def cd_offset_nm(self, now: float) -> float:
        return self.type.cd_drift_nm_per_100h * self.hours_since_pm(now) / 100.0

    def brief(self) -> list[Any]:
        """Compact telemetry row: [id, E10 state, substate, lot ids]."""
        return [self.id, self.state.value, self.substate, [lot.id for lot in self.lots]]

    def detail(self, now: float) -> dict[str, Any]:
        return {
            "id": self.id,
            "type": self.type.id,
            "type_name": self.type.name,
            "category": self.type.category,
            "zone": self.zone,
            "building": self.building,
            "state": self.state.value,
            "state_label": E10_LABELS[self.state.value],
            "substate": self.substate,
            "state_since": self.state_since,
            "e10_fractions": self.e10_fractions(now),
            "lots": [lot.id for lot in self.lots],
            "reserved": [lot.id for lot in self.reserved],
            "setup_family": self.setup_family,
            "wafers_processed": self.wafers_processed,
            "lots_processed": self.lots_processed,
            "failures": self.failures,
            "pm_count": self.pm_count,
            "hours_since_pm": round(self.hours_since_pm(now), 2),
            "pm_due_in_h": round((self.pm_due_at - now) / 3600.0, 2),
            "excursion_active": self.excursion,
            "current_step": self.current_step,
            "current_timing": self.current_timing,
            "down_reason": self.down_reason,
            "placement": self.placement.to_dict(),
        }
