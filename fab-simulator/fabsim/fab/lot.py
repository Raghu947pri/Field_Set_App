"""Production lots (one FOUP of up to 25 wafers)."""

from __future__ import annotations

from enum import Enum
from typing import Any


class LotStatus(str, Enum):
    QUEUED = "QUEUED"          # waiting in a stocker / buffer for a tool
    TRANSPORT = "TRANSPORT"    # on an OHT vehicle or AGV
    ARRIVED = "ARRIVED"        # on a tool load port, waiting for the tool
    PROCESSING = "PROCESSING"  # inside a tool
    HOLD = "HOLD"              # engineering hold (SPC / excursion disposition)
    DONE = "DONE"              # shipped (packaged units or tested wafers)
    SCRAPPED = "SCRAPPED"


class Lot:
    __slots__ = (
        "id", "product", "wafers", "wafers_start", "priority", "step", "status", "location", "release_time",
        "due_time", "queue_enter", "history", "defect_density", "def_since_insp", "yield_penalty", "recent_tools",
        "packaging", "units", "good_die", "gross_die", "rework_count", "hold_reason", "fab_out_time", "done_time",
        "tool", "last_litho_tool", "transport_id", "step_start", "initial", "nominal_since_insp",
    )

    def __init__(self, lot_id: str, product: dict[str, Any], wafers: int, priority: int, release_time: float,
                 due_time: float, packaging: bool) -> None:
        self.id = lot_id
        self.product = product
        self.wafers = wafers
        self.wafers_start = wafers
        self.priority = priority
        self.step = 0
        self.status = LotStatus.QUEUED
        self.location = ""
        self.release_time = release_time
        self.due_time = due_time
        self.queue_enter = release_time
        self.history: list[tuple[int, str, float, float]] = []
        self.defect_density = 0.0
        self.def_since_insp = 0.0
        self.yield_penalty = 1.0
        self.recent_tools: list[str] = []
        self.packaging = packaging
        self.units = 0
        self.good_die = 0
        self.gross_die = 0
        self.rework_count = 0
        self.hold_reason = ""
        self.fab_out_time: float | None = None
        self.done_time: float | None = None
        self.tool: str | None = None
        self.last_litho_tool: str | None = None
        self.transport_id: str | None = None
        self.step_start = release_time
        self.initial = False
        self.nominal_since_insp = 0.0

    def brief(self) -> list[Any]:
        """Compact telemetry row: [id, product, step, status, location, wafers, priority]."""
        return [self.id, self.product["id"], self.step, self.status.value, self.location, self.wafers, self.priority]
