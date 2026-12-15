"""Campus master plan model and geometric validation."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from ..provenance import value_of

Rect = tuple[float, float, float, float]


def rect_overlap(a: Rect, b: Rect, tol: float = 0.0) -> bool:
    return a[0] < b[2] - tol and b[0] < a[2] - tol and a[1] < b[3] - tol and b[1] < a[3] - tol


def rect_contains(outer: Rect, inner: Rect, tol: float = 1e-6) -> bool:
    return (inner[0] >= outer[0] - tol and inner[1] >= outer[1] - tol
            and inner[2] <= outer[2] + tol and inner[3] <= outer[3] + tol)


def segment_rect(p0: list[float], p1: list[float], width: float) -> Rect:
    """Axis-aligned road segment as a rectangle (roads in the master plan are orthogonal)."""
    half = width / 2.0
    return (min(p0[0], p1[0]) - half, min(p0[1], p1[1]) - half, max(p0[0], p1[0]) + half, max(p0[1], p1[1]) + half)


@dataclass
class Building:
    id: str
    name: str
    category: str
    rect: Rect
    height_m: float
    description: str = ""
    yard: bool = False
    block: Rect | None = None
    raw: dict[str, Any] = field(default_factory=dict, repr=False)

    @property
    def center(self) -> tuple[float, float]:
        return ((self.rect[0] + self.rect[2]) / 2.0, (self.rect[1] + self.rect[3]) / 2.0)

    @property
    def footprint_m2(self) -> float:
        return (self.rect[2] - self.rect[0]) * (self.rect[3] - self.rect[1])


class Campus:
    def __init__(self, data: dict[str, Any]) -> None:
        self.raw = data
        self.site = data["site"]
        self.extent = tuple(self.site["extent_m"])
        self.buildings: dict[str, Building] = {}
        for b in data["buildings"]:
            self.buildings[b["id"]] = Building(
                id=b["id"], name=b["name"], category=b["category"], rect=tuple(b["rect"]),
                height_m=float(value_of(b["height_m"])), description=b.get("description", ""),
                yard=bool(b.get("yard", False)), block=tuple(b["block"]) if b.get("block") else None, raw=b)
        self.roads = data.get("roads", [])

    @property
    def latitude_deg(self) -> float:
        return float(value_of(self.site["latitude_deg"]))

    def validate(self) -> list[str]:
        """Return a list of geometric problems (empty when the plan is consistent)."""
        problems: list[str] = []
        site = (0.0, 0.0, float(self.extent[0]), float(self.extent[1]))
        items = list(self.buildings.values())
        for b in items:
            if not rect_contains(site, b.rect):
                problems.append(f"{b.id} outside site")
            if b.block and not rect_contains(b.rect, b.block):
                problems.append(f"{b.id} block outside its yard")
        for i, a in enumerate(items):
            for b in items[i + 1:]:
                if rect_overlap(a.rect, b.rect):
                    problems.append(f"{a.id} overlaps {b.id}")
        for road in self.roads:
            pts = road["points"]
            for p0, p1 in zip(pts, pts[1:]):
                seg = segment_rect(p0, p1, road["width_m"])
                for b in items:
                    if rect_overlap(seg, b.rect):
                        problems.append(f"road {road['id']} crosses {b.id}")
        return problems

    def to_dict(self) -> dict[str, Any]:
        return self.raw
