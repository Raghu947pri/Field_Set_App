"""Minimal deterministic discrete-event simulation kernel.

Design choices (see docs/02_technology_selection.md, ADR-003):
* a binary-heap future-event list ordered by (time, sequence number), so events
  scheduled for the same instant run in scheduling order - runs are reproducible;
* callbacks instead of coroutines: state machines stay explicit, the kernel is
  trivially portable to C++ and the whole model can be inspected at any instant;
* lazy cancellation (cancelled events are skipped when popped).
"""

from __future__ import annotations

import heapq
import itertools
import math
from typing import Any, Callable


class Event:
    __slots__ = ("time", "callback", "args", "cancelled")

    def __init__(self, time: float, callback: Callable[..., Any], args: tuple[Any, ...]) -> None:
        self.time = time
        self.callback = callback
        self.args = args
        self.cancelled = False

    def cancel(self) -> None:
        self.cancelled = True


class Engine:
    def __init__(self, start_time: float = 0.0) -> None:
        self.now = start_time
        self._heap: list[tuple[float, int, Event]] = []
        self._seq = itertools.count()
        self.events_processed = 0

    def schedule(self, delay: float, callback: Callable[..., Any], *args: Any) -> Event:
        if delay < 0 or math.isnan(delay):
            raise ValueError(f"negative or NaN delay {delay!r}")
        return self.schedule_at(self.now + delay, callback, *args)

    def schedule_at(self, time: float, callback: Callable[..., Any], *args: Any) -> Event:
        if time < self.now:
            raise ValueError(f"cannot schedule in the past ({time} < {self.now})")
        event = Event(time, callback, args)
        heapq.heappush(self._heap, (time, next(self._seq), event))
        return event

    def peek(self) -> float:
        """Time of the next live event, or +inf."""
        heap = self._heap
        while heap and heap[0][2].cancelled:
            heapq.heappop(heap)
        return heap[0][0] if heap else math.inf

    def step(self) -> bool:
        """Execute the next live event. Returns False if the event list is empty."""
        heap = self._heap
        while heap:
            time, _, event = heapq.heappop(heap)
            if event.cancelled:
                continue
            self.now = time
            event.callback(*event.args)
            self.events_processed += 1
            return True
        return False

    def run_until(self, t_end: float) -> int:
        """Run every event with time <= t_end, then advance the clock to t_end."""
        heap = self._heap
        pop = heapq.heappop
        n = 0
        while heap and heap[0][0] <= t_end:
            time, _, event = pop(heap)
            if event.cancelled:
                continue
            self.now = time
            event.callback(*event.args)
            n += 1
        if t_end > self.now:
            self.now = t_end
        self.events_processed += n
        return n

    def __len__(self) -> int:
        return sum(1 for _, _, e in self._heap if not e.cancelled)
