"""Factory alarm management (equipment, quality, facility, logistics)."""

from __future__ import annotations

import itertools
from collections import deque
from typing import Any

SEVERITIES = ("info", "warning", "major", "critical")


class Alarm:
    __slots__ = ("id", "t", "severity", "category", "source", "message", "active", "t_clear")

    def __init__(self, aid: str, t: float, severity: str, category: str, source: str, message: str) -> None:
        self.id = aid
        self.t = t
        self.severity = severity
        self.category = category
        self.source = source
        self.message = message
        self.active = True
        self.t_clear: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.id, "t": round(self.t, 1), "severity": self.severity, "category": self.category,
                "source": self.source, "message": self.message, "active": self.active,
                "t_clear": None if self.t_clear is None else round(self.t_clear, 1)}


class AlarmManager:
    def __init__(self) -> None:
        self._ids = itertools.count(1)
        self.active: dict[tuple[str, str], Alarm] = {}
        self.history: deque[Alarm] = deque(maxlen=2000)
        self.new: list[Alarm] = []
        self.cleared: list[Alarm] = []
        self.counts = {s: 0 for s in SEVERITIES}

    def raise_alarm(self, t: float, severity: str, category: str, source: str, message: str) -> Alarm:
        key = (source, category)
        existing = self.active.get(key)
        if existing is not None:
            existing.message = message
            return existing
        alarm = Alarm(f"A{next(self._ids)}", t, severity, category, source, message)
        self.active[key] = alarm
        self.history.append(alarm)
        self.new.append(alarm)
        self.counts[severity] += 1
        return alarm

    def event(self, t: float, severity: str, category: str, source: str, message: str) -> Alarm:
        """A momentary (self-clearing) alarm/event."""
        alarm = Alarm(f"A{next(self._ids)}", t, severity, category, source, message)
        alarm.active = False
        alarm.t_clear = t
        self.history.append(alarm)
        self.new.append(alarm)
        self.counts[severity] += 1
        return alarm

    def clear(self, t: float, source: str, category: str) -> None:
        alarm = self.active.pop((source, category), None)
        if alarm is not None:
            alarm.active = False
            alarm.t_clear = t
            self.cleared.append(alarm)

    def active_list(self) -> list[dict[str, Any]]:
        order = {s: i for i, s in enumerate(reversed(SEVERITIES))}
        return [a.to_dict() for a in sorted(self.active.values(), key=lambda a: (order[a.severity], -a.t))]

    def recent(self, n: int = 100) -> list[dict[str, Any]]:
        return [a.to_dict() for a in list(self.history)[-n:]][::-1]

    def drain(self) -> tuple[list[dict[str, Any]], list[str]]:
        new = [a.to_dict() for a in self.new]
        cleared = [a.id for a in self.cleared]
        self.new.clear()
        self.cleared.clear()
        return new, cleared
