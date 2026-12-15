"""Detailed cleanroom architecture geometry (roadmap Phase 2).

Generated deterministically from ``data/cleanroom.json``, the zone layouts and the tool
placements, so the simulation, the web client and a future Unreal client share it:

* FFU ceiling: modules on a 1.2 m grid, laid out in north-south strips whose number
  follows each zone's FFU coverage (evenly distributed columns).
* Return path: perimeter return-air chases with dry cooling coil (DCC) modules, the
  supply plenum above the FFU ceiling, sub-fab columns carrying the waffle slab.
* Sub-fab: support equipment under every front-end tool (dry pumps, point-of-use
  abatement, chillers, RF racks, EUV source modules) from ``equipment.json``.
* Utility mains in the sub-fab (PCW, UPW, CDA, N2 headers under the spine; acid,
  alkaline, solvent and general exhaust duct banks under the zone rows; PCW laterals
  per aisle), sized from design flows at the chosen fluid velocities.
* Monitoring: particle-counter sample points on a grid; pressure-sensor locations.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from ..provenance import value_of
from .placement import ZoneLayout

ARCH_VERSION = 1


def _v(raw: Any, default: float | None = None) -> float:
    val = value_of(raw, default)
    return float(val)


@dataclass
class FfuStrip:
    zone: str
    x: float
    y0: float
    y1: float
    z: float
    count: int


@dataclass
class ArchBox:
    kind: str
    x: float
    y: float
    z: float
    sx: float
    sy: float
    h: float
    ref: str | None = None

    def to_list(self) -> list[Any]:
        return [self.kind, round(self.x, 2), round(self.y, 2), round(self.z, 2), round(self.sx, 2), round(self.sy, 2),
                round(self.h, 2), self.ref]


@dataclass
class Main:
    id: str
    service: str
    kind: str  # "pipe" (size = [diameter]) or "duct" (size = [width, height])
    size: list[float]
    points: list[tuple[float, float, float]]

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.id, "service": self.service, "kind": self.kind, "size": [round(s, 3) for s in self.size],
                "points": [[round(x, 2), round(y, 2), round(z, 2)] for x, y, z in self.points]}


def pipe_diameter_m(flow_m3_s: float, velocity_mps: float) -> float:
    return math.sqrt(4.0 * max(flow_m3_s, 1e-9) / (math.pi * velocity_mps))


def sample_grid(rect: list[float], n: int) -> list[tuple[float, float]]:
    """Centres of an nx x ny grid of equal sections covering ``rect`` with nx*ny >= n
    (ISO 14644-1 divides the area into sections of nearly equal area)."""
    x0, y0, x1, y1 = rect
    w, h = x1 - x0, y1 - y0
    nx = max(1, math.ceil(math.sqrt(n * w / h)))
    ny = max(1, math.ceil(n / nx))
    return [(x0 + (i + 0.5) * w / nx, y0 + (j + 0.5) * h / ny) for j in range(ny) for i in range(nx)]


class CleanroomArchitecture:
    def __init__(self, data: dict[str, Any], zone_layouts: list[ZoneLayout], fab_rect: tuple[float, float, float, float],
                 levels: list[dict[str, Any]], catalog: Any, design_loads: dict[str, float]) -> None:
        self.data = data
        self.design = data["design"]
        self.zone_layouts = zone_layouts
        self.fab_rect = fab_rect
        self.levels = {lv["id"]: lv for lv in levels}
        self.catalog = catalog
        self.design_loads = design_loads
        self.module = _v(data["air_path"]["ffu"]["module_m"])
        self.ffu_strips, self.ffu_by_zone = self._ffu_layout()
        self.ceiling_z = {s.zone: s.z for s in self.ffu_strips}
        self.chases, self.dcc = self._chases()
        self.columns = self._columns()
        self.subfab_boxes = self._subfab_equipment()
        self.mains = self._mains()
        self.sensors = self._sensors()
        self.spaces = [s for s in data["spaces"] if s["id"] != "OUT"]
        self.doors = [lk for lk in data["links"] if "xy" in lk]

    # ------------------------------------------------------------------ ceiling
    def _ffu_layout(self) -> tuple[list[FfuStrip], dict[str, int]]:
        m = self.module
        fab_h = _v(self.design["cleanroom_height_m"])
        be_h = _v(self.design["backend_ceiling_height_m"])
        strips: list[FfuStrip] = []
        counts: dict[str, int] = {}
        for zl in self.zone_layouts:
            zone = zl.zone
            x0, y0, x1, y1 = zone["rect"]
            coverage = _v(zone["ffu_coverage"])
            floor_z = zl.stocker.z
            ceiling = floor_z + (fab_h if zone["building"] == "FAB1" else be_h)
            ncols, nrows = int((x1 - x0) // m), int((y1 - y0) // m)
            gx0 = x0 + ((x1 - x0) - ncols * m) / 2.0
            gy0 = y0 + ((y1 - y0) - nrows * m) / 2.0
            n = 0
            for k in range(ncols):
                if math.floor((k + 1) * coverage + 1e-9) > math.floor(k * coverage + 1e-9):
                    strips.append(FfuStrip(zone["id"], gx0 + (k + 0.5) * m, gy0, gy0 + nrows * m, ceiling, nrows))
                    n += nrows
            counts[zone["id"]] = n
        return strips, counts

    # ------------------------------------------------------------------ return path
    def _chases(self) -> tuple[list[dict[str, Any]], list[ArchBox]]:
        dc = self.data["air_path"]["dry_coil"]
        module_len = _v(dc["module_length_m"])
        top = self.levels["CLEANROOM"]["z1"] if "CLEANROOM" in self.levels else 16.6
        chases: list[dict[str, Any]] = []
        coils: list[ArchBox] = []
        for c in self.data["return_chases"]:
            x0, y0, x1, y1 = c["rect"]
            length, width = x1 - x0, y1 - y0
            n = max(1, int(length // module_len))
            pitch = length / n
            for i in range(n):
                coils.append(ArchBox("dcc", x0 + (i + 0.5) * pitch, (y0 + y1) / 2.0, top - 2.6, pitch - 0.3, width - 1.2, 2.0, c["id"]))
            chases.append({"id": c["id"], "name": c["name"], "rect": c["rect"], "z0": 0.0, "z1": top, "side": c["side"],
                           "face_area_m2": length * width, "dcc_modules": n})
        return chases, coils

    @property
    def chase_face_area_m2(self) -> float:
        return sum(c["face_area_m2"] for c in self.chases)

    def _columns(self) -> list[tuple[float, float]]:
        grid = _v(self.data["structure"]["subfab_column_grid_m"])
        x0, y0, x1, y1 = self.fab_rect
        nx, ny = int((x1 - x0) // grid), int((y1 - y0) // grid)
        ox, oy = x0 + ((x1 - x0) - (nx - 1) * grid) / 2.0, y0 + ((y1 - y0) - (ny - 1) * grid) / 2.0
        return [(ox + i * grid, oy + j * grid) for i in range(nx) for j in range(ny)]

    # ------------------------------------------------------------------ sub-fab
    def _subfab_equipment(self) -> list[ArchBox]:
        sizes = {k: v for k, v in self.data["subfab"]["equipment_sizes_m"].items()}
        boxes: list[ArchBox] = []
        gap = 0.3
        for zl in self.zone_layouts:
            if zl.zone["building"] != "FAB1":
                continue
            for tp in zl.tools:
                spec = self.catalog[tp.type_id].subfab
                if not spec:
                    continue
                items = (["euv_source"] * int(spec.get("euv_source", 0)) + ["abatement"] * (spec.get("abatement", "none") != "none")
                         + ["chiller"] * int(spec.get("chillers", 0)) + ["rf_rack"] * int(spec.get("rf_racks", 0))
                         + ["dry_pump"] * int(spec.get("dry_pumps", 0)))
                xmin, xmax = tp.x - tp.sx / 2.0, tp.x + tp.sx / 2.0
                ymin, ymax = tp.y - tp.sy / 2.0, tp.y + tp.sy / 2.0
                cx, cy, row_depth = xmin + gap, ymin + gap, 0.0
                for kind in items:
                    w, d, h = sizes[kind]  # w along y, d along x
                    if cy + w > ymax - gap / 2 and cy > ymin + gap:
                        cy = ymin + gap
                        cx += row_depth + gap
                        row_depth = 0.0
                    boxes.append(ArchBox(kind, cx + d / 2.0, cy + w / 2.0, 0.0, d, w, h, tp.tool_id))
                    cy += w + gap
                    row_depth = max(row_depth, d)
        return boxes

    def _mains(self) -> list[Main]:
        mcfg = self.data["subfab"]["mains"]
        x0, y0, x1, y1 = self.fab_rect
        xs, xe = x0 + 12.0, x1 - 8.0
        spine_y = 530.0
        z_pipe = _v(mcfg["pipe_z_m"])
        z_duct = _v(mcfg["duct_z_m"])
        loads = self.design_loads
        mains: list[Main] = []
        d_pcw = pipe_diameter_m(loads["pcw_m3s"], _v(mcfg["pipe_velocity_mps"]))
        d_upw = pipe_diameter_m(loads["upw_m3s"], _v(mcfg["upw_velocity_mps"]))
        d_n2 = pipe_diameter_m(loads["n2_m3s"], _v(mcfg["gas_velocity_mps"]))
        d_cda = pipe_diameter_m(loads["cda_m3s"], _v(mcfg["gas_velocity_mps"]))
        y = spine_y - 4.0
        for mid, service, dia in (("PCW-S", "pcw_supply", d_pcw), ("PCW-R", "pcw_return", d_pcw), ("UPW-S", "upw_supply", d_upw),
                                  ("UPW-R", "upw_return", d_upw), ("CDA", "cda", d_cda), ("N2", "n2", d_n2)):
            y += dia / 2.0 + 0.15
            mains.append(Main(mid, service, "pipe", [dia], [(xs, y, z_pipe), (xe, y, z_pipe)]))
            y += dia / 2.0 + 0.15
        split = {k: _v(v) for k, v in mcfg["exhaust_split"].items()}
        v_ex = _v(mcfg["exhaust_velocity_mps"])
        for row, row_y in (("N", 584.0), ("S", 476.0)):
            share = loads.get(f"exhaust_{row}_m3s", loads["exhaust_m3s"] / 2.0)
            yy = row_y - 6.0
            for cat, frac in split.items():
                area = share * frac / v_ex
                hgt = math.sqrt(area / 2.0)
                wid = 2.0 * hgt
                yy += wid / 2.0 + 0.3
                mains.append(Main(f"EXH-{cat.upper()}-{row}", f"exhaust_{cat}", "duct", [wid, hgt], [(xs, yy, z_duct), (xe, yy, z_duct)]))
                yy += wid / 2.0 + 0.3
        total_tools = sum(len(zl.tools) for zl in self.zone_layouts if zl.zone["building"] == "FAB1") or 1
        for zl in self.zone_layouts:
            if zl.zone["building"] != "FAB1":
                continue
            per_aisle: dict[int, int] = {}
            for tp in zl.tools:
                per_aisle[tp.aisle] = per_aisle.get(tp.aisle, 0) + 1
            for aisle in zl.aisles:
                n = per_aisle.get(aisle.index, 0)
                if not n:
                    continue
                dia = d_pcw * math.sqrt(n / total_tools)
                mains.append(Main(f"PCW-L-{zl.zone['id']}-{aisle.index}", "pcw_supply", "pipe", [dia],
                                  [(aisle.x, spine_y, z_pipe - 0.6), (aisle.x, aisle.y_end, z_pipe - 0.6)]))
        return mains

    # ------------------------------------------------------------------ monitoring
    def _sensors(self) -> list[dict[str, Any]]:
        spacing = _v(self.data["monitoring"]["particle_counter_spacing_m"])
        out = []
        for zl in self.zone_layouts:
            x0, y0, x1, y1 = zl.zone["rect"]
            nx, ny = max(1, round((x1 - x0) / spacing)), max(1, round((y1 - y0) / spacing))
            k = 0
            for j in range(ny):
                for i in range(nx):
                    k += 1
                    out.append({"id": f"PC-{zl.zone['id'][2:]}-{k:03d}", "kind": "particle_counter", "zone": zl.zone["id"],
                                "x": round(x0 + (i + 0.5) * (x1 - x0) / nx, 2), "y": round(y0 + (j + 0.5) * (y1 - y0) / ny, 2),
                                "z": round(zl.stocker.z + 1.0, 2)})
        for s in self.data["spaces"]:
            if s["id"] == "OUT":
                continue
            x0, y0, x1, y1 = s["rect"]
            lx, ly = s.get("label_xy", [(x0 + x1) / 2.0, (y0 + y1) / 2.0])
            out.append({"id": f"DP-{s['id']}", "kind": "dp_transmitter", "zone": s["id"], "x": lx, "y": ly, "z": s["floor_z"] + 2.5})
        return out

    # ------------------------------------------------------------------ export
    def to_dict(self) -> dict[str, Any]:
        strips = [[s.zone, round(s.x, 2), round(s.y0, 2), round(s.y1, 2), round(s.z, 2), s.count] for s in self.ffu_strips]
        x0, y0, x1, y1 = self.fab_rect
        plenum = self.levels.get("PLENUM", {"z0": 16.6, "z1": 20.6})
        return {
            "version": ARCH_VERSION,
            "ffu_module_m": self.module,
            "ffu_strips": strips,
            "ffu_by_zone": self.ffu_by_zone,
            "chases": self.chases,
            "dcc": [b.to_list() for b in self.dcc],
            "plenum": {"rect": [x0 + 0.6, y0 + 0.6, x1 - 0.6, y1 - 0.6], "z0": plenum["z0"], "z1": plenum["z1"]},
            "levels": list(self.levels.values()),
            "columns": [[round(x, 2), round(y, 2)] for x, y in self.columns],
            "column_size_m": _v(self.data["structure"]["column_size_m"]),
            "subfab_boxes": [b.to_list() for b in self.subfab_boxes],
            "mains": [m.to_dict() for m in self.mains],
            "sensors": self.sensors,
            "spaces": [{"id": s["id"], "name": s["name"], "building": s.get("building"), "rect": s["rect"],
                        "floor_z": s.get("floor_z", 0.0), "target_pa": value_of(s.get("target_pa")), "rank": s["rank"],
                        "label_xy": s.get("label_xy", [(s["rect"][0] + s["rect"][2]) / 2.0, (s["rect"][1] + s["rect"][3]) / 2.0])}
                       for s in self.spaces],
            "doors": [{"id": d["id"], "kind": d["kind"], "a": d["a"], "b": d["b"], "xy": d["xy"]} for d in self.doors],
            "design_loads": {k: round(v, 4) for k, v in self.design_loads.items()},
        }
