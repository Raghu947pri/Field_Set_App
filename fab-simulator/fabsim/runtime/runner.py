"""Paces the discrete-event model against the wall clock and fans telemetry out.

Every 1/frame_hz seconds the runner advances simulated time by speed/frame_hz
seconds, drains the model's change set into a telemetry frame and pushes it to
every subscriber queue (WebSocket clients, the PostgreSQL recorder). Slow
subscribers are not allowed to stall the simulation: when a queue is full the
subscriber is flagged for a full resynchronisation (fresh snapshot).
All model access happens on the asyncio event-loop thread, so API handlers
(declared ``async``) always see a consistent state.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from typing import Any, Callable

from ..fab.model import FabModel

log = logging.getLogger("fabsim.runner")


class Subscriber:
    def __init__(self, maxsize: int = 32) -> None:
        self.queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=maxsize)
        self.needs_resync = False


class SimulationRunner:
    def __init__(self, model: FabModel, frame_hz: float = 4.0, speed: float = 600.0, max_speed: float = 7200.0,
                 max_paths_per_frame: int = 400) -> None:
        self.model = model
        self.frame_hz = frame_hz
        self.speed = speed
        self.max_speed = max_speed
        self.max_paths = max_paths_per_frame
        self.paused = False
        self.subscribers: set[Subscriber] = set()
        self.frame_listeners: list[Callable[[dict[str, Any]], None]] = []
        self._task: asyncio.Task[None] | None = None
        self.seq = 0
        self.last_step_ms = 0.0
        self.effective_speed = speed

    # ---- lifecycle ---------------------------------------------------------
    def prepare(self, warmup: bool = True) -> None:
        t0 = time.perf_counter()
        if warmup and not self.model.warmed_up:
            self.model.warmup()
        self.model.enable_tracking(True)
        log.info("model ready at sim t=%.0f s (warm-up %.1f s wall)", self.model.now, time.perf_counter() - t0)

    async def start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._loop(), name="fabsim-runner")

    async def stop(self) -> None:
        if self._task is not None:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None

    # ---- control -----------------------------------------------------------
    def control(self, action: str, value: float | None = None) -> dict[str, Any]:
        if action == "pause":
            self.paused = True
        elif action == "resume":
            self.paused = False
        elif action == "speed":
            if value is None or value <= 0:
                raise ValueError("speed must be positive")
            self.speed = min(float(value), self.max_speed)
        elif action == "step":
            self.model.advance(float(value or 60.0))
        else:
            raise ValueError(f"unknown control action {action}")
        return self.status()

    def status(self) -> dict[str, Any]:
        return {
            "sim_time": round(self.model.now, 2),
            "datetime": self.model.clock.iso(self.model.now),
            "speed": self.speed,
            "effective_speed": round(self.effective_speed, 1),
            "max_speed": self.max_speed,
            "paused": self.paused,
            "frame_hz": self.frame_hz,
            "subscribers": len(self.subscribers),
            "events_processed": self.model.engine.events_processed,
            "last_step_ms": round(self.last_step_ms, 2),
        }

    # ---- subscribers -------------------------------------------------------
    def subscribe(self) -> Subscriber:
        sub = Subscriber()
        self.subscribers.add(sub)
        return sub

    def unsubscribe(self, sub: Subscriber) -> None:
        self.subscribers.discard(sub)

    def snapshot(self) -> dict[str, Any]:
        snap = self.model.snapshot()
        snap.update(self.status())
        snap["seq"] = self.seq
        return snap

    def _broadcast(self, frame: dict[str, Any]) -> None:
        for sub in list(self.subscribers):
            if sub.needs_resync:
                continue
            try:
                sub.queue.put_nowait(frame)
            except asyncio.QueueFull:
                sub.needs_resync = True
                while not sub.queue.empty():
                    sub.queue.get_nowait()
        for listener in self.frame_listeners:
            try:
                listener(frame)
            except Exception:  # pragma: no cover - listeners must never stop the simulation
                log.exception("frame listener failed")

    # ---- main loop ---------------------------------------------------------
    def tick(self, wall_dt: float) -> dict[str, Any]:
        t0 = time.perf_counter()
        if not self.paused:
            self.model.advance(self.speed * wall_dt)
        self.last_step_ms = (time.perf_counter() - t0) * 1000.0
        if not self.paused and wall_dt > 0:
            self.effective_speed = self.speed
        frame = self.model.drain_frame(self.max_paths)
        self.seq += 1
        frame["seq"] = self.seq
        frame["speed"] = self.speed
        frame["paused"] = self.paused
        return frame

    async def _loop(self) -> None:
        period = 1.0 / self.frame_hz
        loop = asyncio.get_running_loop()
        last = loop.time()
        while True:
            now = loop.time()
            wall_dt = min(now - last, 4 * period)
            last = now
            frame = self.tick(wall_dt)
            self._broadcast(frame)
            elapsed = loop.time() - now
            if elapsed > period:
                self.effective_speed = self.speed * period / elapsed
            await asyncio.sleep(max(0.0, period - elapsed))
