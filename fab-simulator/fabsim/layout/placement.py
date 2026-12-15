"""Procedural equipment placement inside cleanroom / back-end zones.

Each zone is filled with *aisle modules* that run perpendicular to the zone's
access edge ("spine" side: the interbay AMHS corridor in Fab 1, the AGV buffer in
the back-end buildings):

    | tools (W side, facing E) | aisle + OHT loop | tools (E side, facing W) | service chase |

Tools are laid out in route-group order so a tool group occupies consecutive
positions. A stocker (or AGV buffer rack) sits in a band along the spine edge.
The algorithm is deterministic, so every client renders the same factory.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ..process.equipment import EquipmentType
from ..provenance import value_of

MARGIN_M = 2.0
STOCKER_BAND_M = 9.0
STOCKER_DEPTH_M = 5.0
STOCKER_HEIGHT_M = 6.0
AISLE_WIDTH_M = 3.6
LANE_OFFSET_M = 0.8
TOOL_GAP_M = 1.5
SERVICE_CHASE_M = 2.0


@dataclass
class ToolPlacement:
    tool_id: str
    type_id: str
    zone_id: str
    building: str
    x: float
    y: float
    z: float
    sx: float
    sy: float
    h: float
    facing: str
    port: tuple[float, float]
    aisle: int
    side: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.tool_id, "type": self.type_id, "zone": self.zone_id, "building": self.building,
            "x": round(self.x, 2), "y": round(self.y, 2), "z": self.z,
            "sx": self.sx, "sy": self.sy, "h": self.h, "facing": self.facing,
            "port": [round(self.port[0], 2), round(self.port[1], 2)], "aisle": self.aisle, "side": self.side,
        }


@dataclass
class StockerPlacement:
    id: str
    zone_id: str
    building: str
    x: float
    y: float
    z: float
    sx: float
    sy: float
    h: float
    port: tuple[float, float]

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.id, "zone": self.zone_id, "building": self.building, "x": self.x, "y": self.y, "z": self.z,
                "sx": self.sx, "sy": self.sy, "h": self.h, "port": list(self.port)}


@dataclass
class Aisle:
    zone_id: str
    index: int
    x: float
    y_start: float
    y_end: float
    direction: int  # +1 aisle extends north from the spine, -1 south


@dataclass
class ZoneLayout:
    zone: dict[str, Any]
    tools: list[ToolPlacement]
    stocker: StockerPlacement
    aisles: list[Aisle]


class PlacementError(ValueError):
    pass


def place_zone(zone: dict[str, Any], tools: list[tuple[str, EquipmentType]], floor_z: float) -> ZoneLayout:
    x0, y0, x1, y1 = zone["rect"]
    side = zone.get("side", "N")
    direction = 1 if side == "N" else -1
    if direction == 1:
        y_start, y_end = y0 + STOCKER_BAND_M, y1 - MARGIN_M
        stocker_y = y0 + 1.0 + STOCKER_DEPTH_M / 2.0
        stocker_port_y = y0 - 0.5
    else:
        y_start, y_end = y1 - STOCKER_BAND_M, y0 + MARGIN_M
        stocker_y = y1 - 1.0 - STOCKER_DEPTH_M / 2.0
        stocker_port_y = y1 + 0.5
    aisle_len = abs(y_end - y_start)

    # pass 1: assign tools to (aisle, side, position)
    slots: list[list[list[tuple[str, EquipmentType, float]]]] = [[[], []]]
    used = [0.0, 0.0]
    side_i = 0
    for tool_id, et in tools:
        length = et.footprint_m[0]
        if length > aisle_len:
            raise PlacementError(f"{et.id} longer than aisle in {zone['id']}")
        if used[side_i] + length > aisle_len:
            if side_i == 0:
                side_i = 1
            else:
                slots.append([[], []])
                used = [0.0, 0.0]
                side_i = 0
        slots[-1][side_i].append((tool_id, et, used[side_i]))
        used[side_i] += length + TOOL_GAP_M

    # pass 2: geometry - module widths first, then spread the modules evenly across the zone
    depths = [(max((et.footprint_m[1] for _, et, _ in west), default=0.0),
               max((et.footprint_m[1] for _, et, _ in east), default=0.0)) for west, east in slots]
    widths = [w + AISLE_WIDTH_M + e for w, e in depths]
    available = (x1 - x0) - 2 * MARGIN_M
    needed = sum(widths) + SERVICE_CHASE_M * (len(widths) - 1)
    if needed > available + 1e-6:
        raise PlacementError(f"zone {zone['id']} cannot fit {len(tools)} tools (needs {needed:.1f} m of {available:.1f} m width)")
    gap = SERVICE_CHASE_M + (available - needed) / len(widths)
    placements: list[ToolPlacement] = []
    aisles: list[Aisle] = []
    cursor = x0 + MARGIN_M + (gap - SERVICE_CHASE_M) / 2.0
    for a_index, (west, east) in enumerate(slots):
        w_depth, e_depth = depths[a_index]
        xa = cursor + w_depth + AISLE_WIDTH_M / 2.0
        aisles.append(Aisle(zone["id"], a_index, xa, y_start, y_end, direction))
        for side_name, members in (("W", west), ("E", east)):
            for tool_id, et, pos in members:
                length, depth, height = et.footprint_m
                yc = y_start + direction * (pos + length / 2.0)
                if side_name == "W":
                    xc = xa - AISLE_WIDTH_M / 2.0 - depth / 2.0
                    port = (xa - LANE_OFFSET_M, yc)
                    facing = "E"
                else:
                    xc = xa + AISLE_WIDTH_M / 2.0 + depth / 2.0
                    port = (xa + LANE_OFFSET_M, yc)
                    facing = "W"
                placements.append(ToolPlacement(tool_id, et.id, zone["id"], zone["building"], xc, yc, floor_z,
                                                depth, length, height, facing, port, a_index, side_name))
        cursor = xa + AISLE_WIDTH_M / 2.0 + e_depth + gap

    stocker_w = min(30.0, (x1 - x0) - 2 * MARGIN_M)
    sx_center = (x0 + x1) / 2.0
    stocker = StockerPlacement(f"STK-{zone['id'][2:]}", zone["id"], zone["building"], sx_center, stocker_y, floor_z,
                               stocker_w, STOCKER_DEPTH_M, STOCKER_HEIGHT_M, (sx_center, stocker_port_y))
    return ZoneLayout(zone, placements, stocker, aisles)


def zone_floor_z(zone: dict[str, Any], default_floor_z: float) -> float:
    return float(value_of(zone.get("floor_z_m"), default_floor_z))
