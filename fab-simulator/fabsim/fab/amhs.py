"""Automated material handling: OHT fleet on the Fab 1 rail network and AGVs for
the back-end buildings.

OHT model (SIMPLIFIED): each move is served by the nearest idle vehicle (by rail
distance). Travel time = rail length / cruise speed + a lumped per-leg overhead
(acceleration, curves, merges); hoist time at pick-up and drop-off. Vehicles do
not block each other (no congestion model yet - Phase 5 adds zone blocking).
AGV model (SIMPLIFIED): a counted fleet moving on straight polylines.
"""

from __future__ import annotations

import itertools
import math
from collections import deque
from typing import Any, Callable

from ..core.engine import Engine
from ..layout.amhs_network import RailNetwork

Point = tuple[float, float, float]


class Vehicle:
    __slots__ = ("id", "node", "busy", "moves", "distance_m", "busy_s")

    def __init__(self, vid: str, node: int) -> None:
        self.id = vid
        self.node = node
        self.busy = False
        self.moves = 0
        self.distance_m = 0.0
        self.busy_s = 0.0


class TransportJob:
    __slots__ = ("id", "lot", "src", "dst", "kind", "t_request", "t_assign", "times", "vehicle", "callback",
                 "empty_path", "loaded_path", "done")

    def __init__(self, jid: str, lot: Any, src: str, dst: str, kind: str, t_request: float,
                 callback: Callable[[Any, "TransportJob"], None]) -> None:
        self.id = jid
        self.lot = lot
        self.src = src
        self.dst = dst
        self.kind = kind
        self.t_request = t_request
        self.t_assign = t_request
        self.times: tuple[float, float, float, float, float] = (t_request,) * 5
        self.vehicle = ""
        self.callback = callback
        self.empty_path: list[Point] = []
        self.loaded_path: list[Point] = []
        self.done = False

    def telemetry(self) -> dict[str, Any]:
        return {
            "id": self.id, "kind": self.kind, "veh": self.vehicle, "lot": self.lot.id, "src": self.src, "dst": self.dst,
            "t": [round(t, 2) for t in self.times],
            "empty": [[round(x, 1), round(y, 1), round(z, 1)] for x, y, z in self.empty_path],
            "loaded": [[round(x, 1), round(y, 1), round(z, 1)] for x, y, z in self.loaded_path],
        }


class AMHS:
    def __init__(
        self,
        engine: Engine,
        net: RailNetwork,
        locations: dict[str, Point],
        params: dict[str, float],
        n_vehicles: int,
        n_agvs: int,
        agv_route: Callable[[str, str], list[Point]],
    ) -> None:
        self.engine = engine
        self.net = net
        self.locations = locations
        self.speed = params["vehicle_speed_mps"]
        self.move_overhead = params["move_overhead_s"]
        self.hoist = params["hoist_time_s"]
        self.agv_speed = params["agv_speed_mps"]
        self.agv_handling = params["agv_handling_s"]
        self.agv_route = agv_route
        self.record_paths = False
        self._ids = itertools.count(1)
        self.vehicles: list[Vehicle] = []
        self.idle_at: dict[int, list[Vehicle]] = {}
        key_nodes = sorted(set(net.key.values()))
        for i in range(n_vehicles):
            v = Vehicle(f"OHT-{i + 1:03d}", key_nodes[(i * 7) % len(key_nodes)])
            self.vehicles.append(v)
            self.idle_at.setdefault(v.node, []).append(v)
        self.idle_count = n_vehicles
        self.pending: deque[TransportJob] = deque()
        self.agv_total = n_agvs
        self.agv_free = n_agvs
        self.agv_pending: deque[TransportJob] = deque()
        self.active: dict[str, TransportJob] = {}
        self.new_jobs: list[TransportJob] = []
        self.completed_moves = 0
        self.wait_s_total = 0.0
        self.wait_samples = 0
        self.distance_total_m = 0.0
        self.agv_moves = 0

    # ------------------------------------------------------------------
    def is_rail(self, key: str) -> bool:
        return key in self.net.key

    def request(self, lot: Any, src: str, dst: str, callback: Callable[[Any, TransportJob], None]) -> TransportJob:
        kind = "OHT" if self.is_rail(src) and self.is_rail(dst) else "AGV"
        job = TransportJob(f"MV{next(self._ids)}", lot, src, dst, kind, self.engine.now, callback)
        lot.transport_id = job.id
        if kind == "OHT":
            if self.idle_count > 0:
                self._assign_oht(job)
            else:
                self.pending.append(job)
        else:
            if self.agv_free > 0:
                self._start_agv(job)
            else:
                self.agv_pending.append(job)
        return job

    def _travel_s(self, dist: float) -> float:
        return 0.0 if dist <= 0.5 else dist / self.speed + self.move_overhead

    def _assign_oht(self, job: TransportJob) -> None:
        src_node = self.net.key[job.src]
        dst_node = self.net.key[job.dst]
        vehicle = None
        for node in self.net.nearest_keys_to(src_node):
            bucket = self.idle_at.get(node)
            if bucket:
                vehicle = bucket.pop()
                break
        if vehicle is None:  # defensive: idle vehicle on a node unreachable in the key ordering
            for bucket in self.idle_at.values():
                if bucket:
                    vehicle = bucket.pop()
                    break
        if vehicle is None:
            raise RuntimeError("OHT assignment requested with no idle vehicle")
        self.idle_count -= 1
        vehicle.busy = True
        now = self.engine.now
        empty_d = self.net.distance(vehicle.node, src_node)
        loaded_d = self.net.distance(src_node, dst_node)
        t1 = now + self._travel_s(empty_d)
        t2 = t1 + self.hoist
        t3 = t2 + self._travel_s(loaded_d)
        t4 = t3 + self.hoist
        job.t_assign = now
        job.times = (now, t1, t2, t3, t4)
        job.vehicle = vehicle.id
        if self.record_paths:
            job.empty_path = self.net.path_points(vehicle.node, src_node) if empty_d > 0.5 else []
            job.loaded_path = self.net.path_points(src_node, dst_node)
        vehicle.moves += 1
        vehicle.distance_m += empty_d + loaded_d
        vehicle.busy_s += t4 - now
        self.distance_total_m += empty_d + loaded_d
        self.wait_s_total += now - job.t_request
        self.wait_samples += 1
        self.active[job.id] = job
        self.new_jobs.append(job)
        self.engine.schedule_at(t4, self._finish_oht, job, vehicle, dst_node)

    def _finish_oht(self, job: TransportJob, vehicle: Vehicle, dst_node: int) -> None:
        vehicle.busy = False
        vehicle.node = dst_node
        self.idle_at.setdefault(dst_node, []).append(vehicle)
        self.idle_count += 1
        # serve waiting requests first (FIFO), then let the lot continue its route
        while self.pending and self.idle_count > 0:
            self._assign_oht(self.pending.popleft())
        self._complete(job)

    def _start_agv(self, job: TransportJob) -> None:
        self.agv_free -= 1
        now = self.engine.now
        path = self.agv_route(job.src, job.dst)
        length = sum(math.dist(a, b) for a, b in zip(path, path[1:]))
        t1 = now
        t2 = t1 + self.agv_handling / 2.0
        t3 = t2 + length / self.agv_speed
        t4 = t3 + self.agv_handling / 2.0
        job.times = (now, t1, t2, t3, t4)
        job.vehicle = f"AGV-{(self.agv_moves % max(self.agv_total, 1)) + 1:02d}"
        job.loaded_path = path if self.record_paths else []
        self.agv_moves += 1
        self.wait_s_total += now - job.t_request
        self.wait_samples += 1
        self.active[job.id] = job
        self.new_jobs.append(job)
        self.engine.schedule_at(t4, self._finish_agv, job)

    def _finish_agv(self, job: TransportJob) -> None:
        self.agv_free += 1
        while self.agv_pending and self.agv_free > 0:
            self._start_agv(self.agv_pending.popleft())
        self._complete(job)

    def _complete(self, job: TransportJob) -> None:
        job.done = True
        self.active.pop(job.id, None)
        self.completed_moves += 1
        job.lot.transport_id = None
        job.callback(job.lot, job)

    # ------------------------------------------------------------------
    def stats(self) -> dict[str, Any]:
        busy = len(self.vehicles) - self.idle_count
        return {
            "oht_vehicles": len(self.vehicles),
            "oht_busy": busy,
            "oht_utilization": busy / max(len(self.vehicles), 1),
            "oht_pending": len(self.pending),
            "agv_total": self.agv_total,
            "agv_busy": self.agv_total - self.agv_free,
            "agv_pending": len(self.agv_pending),
            "moves_completed": self.completed_moves,
            "avg_wait_s": self.wait_s_total / max(self.wait_samples, 1),
            "active_moves": len(self.active),
            "track_length_m": round(sum(w for nbrs in self.net.adj for _, w in nbrs), 1),
        }

    def vehicle_positions(self) -> list[list[Any]]:
        out = []
        for v in self.vehicles:
            if not v.busy:
                x, y, z = self.net.nodes[v.node]
                out.append([v.id, round(x, 1), round(y, 1), round(z, 1)])
        return out
