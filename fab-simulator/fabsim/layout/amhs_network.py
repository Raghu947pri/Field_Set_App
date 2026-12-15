"""Overhead hoist transport (OHT) rail network of Fab 1.

Topology (directed graph, edge weight = track length in m):
* an interbay loop along the central spine: an eastbound lane north of the spine
  axis and a westbound lane south of it, joined at both ends and by crossovers;
* one intrabay loop per aisle (out along one side of the aisle, back along the
  other), branching from / merging into the interbay lane on its zone's side;
* spurs to the material airlock and the enclosed bridge to the Probe & Test
  building.
Key nodes (tool load ports, stocker ports, airlock, bridge end) are named so the
AMHS controller can route between them. Shortest paths use Dijkstra and are
cached per source / per destination.
"""

from __future__ import annotations

import heapq
import math
from typing import Any, Iterable

from .placement import LANE_OFFSET_M, ZoneLayout

Point = tuple[float, float, float]


class RailNetwork:
    def __init__(self) -> None:
        self.nodes: list[Point] = []
        self.adj: list[list[tuple[int, float]]] = []
        self.radj: list[list[tuple[int, float]]] = []
        self.key: dict[str, int] = {}
        self._fwd_cache: dict[int, tuple[list[float], list[int]]] = {}
        self._nearest_cache: dict[int, list[int]] = {}
        self._node_index: dict[tuple[float, float, float], int] = {}

    # -- construction -------------------------------------------------
    def node(self, x: float, y: float, z: float) -> int:
        k = (round(x, 3), round(y, 3), round(z, 3))
        idx = self._node_index.get(k)
        if idx is None:
            idx = len(self.nodes)
            self.nodes.append((x, y, z))
            self.adj.append([])
            self.radj.append([])
            self._node_index[k] = idx
        return idx

    def edge(self, a: int, b: int) -> None:
        if a == b:
            return
        (ax, ay, az), (bx, by, bz) = self.nodes[a], self.nodes[b]
        length = math.dist((ax, ay, az), (bx, by, bz))
        if any(t == b for t, _ in self.adj[a]):
            return
        self.adj[a].append((b, length))
        self.radj[b].append((a, length))

    def chain(self, ids: Iterable[int]) -> None:
        ids = list(ids)
        for a, b in zip(ids, ids[1:]):
            self.edge(a, b)

    # -- queries ------------------------------------------------------
    def _dijkstra(self, src: int, adj: list[list[tuple[int, float]]]) -> tuple[list[float], list[int]]:
        n = len(self.nodes)
        dist = [math.inf] * n
        parent = [-1] * n
        dist[src] = 0.0
        heap = [(0.0, src)]
        while heap:
            d, u = heapq.heappop(heap)
            if d > dist[u]:
                continue
            for v, w in adj[u]:
                nd = d + w
                if nd < dist[v]:
                    dist[v] = nd
                    parent[v] = u
                    heapq.heappush(heap, (nd, v))
        return dist, parent

    def _from(self, src: int) -> tuple[list[float], list[int]]:
        res = self._fwd_cache.get(src)
        if res is None:
            res = self._dijkstra(src, self.adj)
            self._fwd_cache[src] = res
        return res

    def distance(self, a: int, b: int) -> float:
        return self._from(a)[0][b]

    def path(self, a: int, b: int) -> list[int]:
        dist, parent = self._from(a)
        if math.isinf(dist[b]):
            raise ValueError(f"no rail path {a} -> {b}")
        out = [b]
        while out[-1] != a:
            out.append(parent[out[-1]])
        out.reverse()
        return out

    def path_points(self, a: int, b: int) -> list[Point]:
        return [self.nodes[i] for i in self.path(a, b)]

    def nearest_keys_to(self, target: int) -> list[int]:
        """Key nodes ordered by rail distance *to* ``target`` (for vehicle assignment)."""
        order = self._nearest_cache.get(target)
        if order is None:
            dist, _ = self._dijkstra(target, self.radj)
            keys = set(self.key.values())
            order = sorted((k for k in keys if not math.isinf(dist[k])), key=lambda k: dist[k])
            self._nearest_cache[target] = order
        return order

    def strongly_connected_keys(self) -> bool:
        keys = list(self.key.values())
        if not keys:
            return True
        dist, _ = self._from(keys[0])
        rdist, _ = self._dijkstra(keys[0], self.radj)
        return all(not math.isinf(dist[k]) and not math.isinf(rdist[k]) for k in keys)

    def to_dict(self) -> dict[str, Any]:
        edges = [[a, b] for a, nbrs in enumerate(self.adj) for b, _ in nbrs]
        return {
            "nodes": [[round(x, 2), round(y, 2), round(z, 2)] for x, y, z in self.nodes],
            "edges": edges,
            "keys": self.key,
            "track_length_m": round(sum(w for nbrs in self.adj for _, w in nbrs), 1),
        }


def build_fab_network(
    layouts: list[ZoneLayout],
    spine: dict[str, Any],
    rail_z: float,
    airlock_xy: tuple[float, float],
    bridge: dict[str, Any] | None,
) -> RailNetwork:
    net = RailNetwork()
    sy = float(spine["y"])
    off = float(spine.get("lane_offset_m", 2.0))
    x0, x1 = float(spine["x0"]), float(spine["x1"])
    y_east, y_west = sy + off, sy - off
    east_x: set[float] = {x0, x1}
    west_x: set[float] = {x0, x1}
    spacing = float(spine.get("crossover_spacing_m", 40.0))
    cross_x = [x0 + spacing * i for i in range(1, int((x1 - x0) // spacing) + 1) if x0 + spacing * i < x1]
    east_x.update(cross_x)
    west_x.update(cross_x)

    fab_layouts = [zl for zl in layouts if zl.zone["building"] == "FAB1"]
    for zl in fab_layouts:
        north = zl.zone.get("side", "N") == "N"
        for aisle in zl.aisles:
            lane_set = east_x if north else west_x
            lane_set.update({aisle.x - LANE_OFFSET_M, aisle.x + LANE_OFFSET_M})
        (east_x if north else west_x).add(zl.stocker.port[0])
    ax, ay = airlock_xy
    spur_x = x1 - 2.0
    east_x.add(spur_x)
    west_x.add(spur_x)
    if bridge:
        bx = float(bridge["x"])
        west_x.update({bx, bx + 2.0})

    east_nodes = {x: net.node(x, y_east, rail_z) for x in sorted(east_x)}
    west_nodes = {x: net.node(x, y_west, rail_z) for x in sorted(west_x)}
    net.chain(east_nodes[x] for x in sorted(east_nodes))
    net.chain(west_nodes[x] for x in sorted(west_nodes, reverse=True))
    net.edge(east_nodes[x1], west_nodes[x1])
    net.edge(west_nodes[x0], east_nodes[x0])
    for x in cross_x:
        net.edge(east_nodes[x], west_nodes[x])
        net.edge(west_nodes[x], east_nodes[x])

    for zl in fab_layouts:
        north = zl.zone.get("side", "N") == "N"
        zone_edge_y = zl.zone["rect"][1] if north else zl.zone["rect"][3]
        lane_nodes = east_nodes if north else west_nodes
        ports_by_aisle: dict[int, list[Any]] = {}
        for tp in zl.tools:
            ports_by_aisle.setdefault(tp.aisle, []).append(tp)
        for aisle in zl.aisles:
            out_x = aisle.x - LANE_OFFSET_M if north else aisle.x + LANE_OFFSET_M
            ret_x = aisle.x + LANE_OFFSET_M if north else aisle.x - LANE_OFFSET_M
            d = aisle.direction
            far_y = aisle.y_end
            members = ports_by_aisle.get(aisle.index, [])
            out_ports = sorted((tp for tp in members if abs(tp.port[0] - out_x) < 1e-6), key=lambda t: d * t.port[1])
            ret_ports = sorted((tp for tp in members if abs(tp.port[0] - ret_x) < 1e-6), key=lambda t: -d * t.port[1])
            out_chain = [lane_nodes[out_x], net.node(out_x, zone_edge_y, rail_z)]
            for tp in out_ports:
                nid = net.node(out_x, tp.port[1], rail_z)
                net.key[f"TOOL:{tp.tool_id}"] = nid
                out_chain.append(nid)
            out_chain.append(net.node(out_x, far_y, rail_z))
            ret_chain = [net.node(ret_x, far_y, rail_z)]
            for tp in ret_ports:
                nid = net.node(ret_x, tp.port[1], rail_z)
                net.key[f"TOOL:{tp.tool_id}"] = nid
                ret_chain.append(nid)
            ret_chain += [net.node(ret_x, zone_edge_y, rail_z), lane_nodes[ret_x]]
            net.chain(out_chain)
            net.edge(out_chain[-1], ret_chain[0])
            net.chain(ret_chain)
        net.key[f"STK:{zl.zone['id']}"] = lane_nodes[zl.stocker.port[0]]

    # material airlock spur (east end)
    airlock = net.node(ax, ay, rail_z)
    corner = net.node(spur_x, ay, rail_z)
    net.chain([airlock, corner, west_nodes[spur_x]])
    net.chain([east_nodes[spur_x], corner, airlock])
    net.key["AIRLOCK"] = airlock

    # enclosed AMHS bridge to the Probe & Test building (descends to its buffer)
    if bridge:
        bx = float(bridge["x"])
        out = [west_nodes[bx], net.node(bx, bridge["y_fab_wall"], rail_z), net.node(bx, bridge["y_outside"], rail_z)]
        end = net.node(bridge["end"][0], bridge["end"][1], bridge["end"][2])
        net.chain(out + [end])
        back = [end, net.node(bx + 2.0, bridge["y_outside"], rail_z), net.node(bx + 2.0, bridge["y_fab_wall"], rail_z),
                west_nodes[bx + 2.0]]
        net.chain(back)
        net.key[f"STK:{bridge['zone']}"] = end
    return net
