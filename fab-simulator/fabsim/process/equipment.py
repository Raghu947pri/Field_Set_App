"""Equipment-type catalogue built from data/equipment.json."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from ..provenance import Param, ParamRegistry, parse_param, value_of


@dataclass
class EquipmentType:
    id: str
    name: str
    category: str
    shape: str
    stages: list[str]
    time_model: str
    description: str
    params: dict[str, Param]
    footprint_m: tuple[float, float, float]
    power_idle_kw: float
    power_run_kw: float
    mtbf_h: float
    mttr_h: float
    pm_interval_h: float
    pm_duration_h: float
    qual_h: float
    setup_s: float
    chambers: int
    batch_max_lots: int | None
    batch_min_lots: int | None
    batch_max_wait_s: float | None
    upw_l_per_wafer: float
    chem_l_per_wafer: dict[str, float]
    n2_nm3_per_wafer: float
    o2_nm3_per_wafer: float
    exhaust_m3h: float
    defect_adder_cm2: float
    drift_k: float
    scrap_per_wafer: float
    cd_drift_nm_per_100h: float
    cost_musd: float
    building: str
    subfab: dict[str, Any] = field(default_factory=dict)
    refs: list[str] = field(default_factory=list)
    raw: dict[str, Any] = field(default_factory=dict, repr=False)

    @property
    def is_batch(self) -> bool:
        return self.batch_max_lots is not None

    @property
    def is_litho(self) -> bool:
        return self.time_model == "litho_cell"

    @property
    def availability(self) -> float:
        """Long-run fraction of calendar time the tool is up (E10 uptime), from MTBF/MTTR and PM."""
        unsched = self.mttr_h / (self.mtbf_h + self.mttr_h)
        sched = (self.pm_duration_h + self.qual_h) / (self.pm_interval_h + self.pm_duration_h + self.qual_h)
        return max(0.05, 1.0 - unsched - sched)

    def p(self, name: str, default: Any = None) -> Any:
        param = self.params.get(name)
        return default if param is None else param.value

    def to_dict(self) -> dict[str, Any]:
        raw = self.raw
        return {
            "id": self.id,
            "name": self.name,
            "category": self.category,
            "shape": self.shape,
            "stages": self.stages,
            "time_model": self.time_model,
            "description": self.description,
            "chambers": self.chambers,
            "building": self.building,
            "footprint_m": list(self.footprint_m),
            "batch": None if not self.is_batch else {
                "max_lots": self.batch_max_lots, "min_lots": self.batch_min_lots, "max_wait_s": self.batch_max_wait_s},
            "params": {k: v.to_dict() for k, v in self.params.items()},
            "power_kw": {k: parse_param(v).to_dict() for k, v in raw.get("power_kw", {}).items()},
            "reliability": {k: parse_param(v).to_dict() for k, v in raw.get("reliability", {}).items()},
            "setup_s": parse_param(raw["setup_s"]).to_dict() if "setup_s" in raw else None,
            "quality": {k: parse_param(v).to_dict() for k, v in raw.get("quality", {}).items()},
            "cost_musd": parse_param(raw.get("cost_musd", [0, "MUSD", "E"])).to_dict(),
            "availability_estimate": round(self.availability, 4),
            "subfab": self.subfab,
            "refs": self.refs,
        }


def _num(raw: Any, default: float = 0.0) -> float:
    val = value_of(raw, default)
    return float(val) if val is not None else default


def build_equipment_type(raw: dict[str, Any]) -> EquipmentType:
    rel = raw.get("reliability", {})
    power = raw.get("power_kw", {})
    quality = raw.get("quality", {})
    cons = raw.get("consumption_per_wafer", {})
    batch = raw.get("batch")
    fp = raw.get("footprint_m", [4, 3, 3])
    return EquipmentType(
        id=raw["id"],
        name=raw["name"],
        category=raw["category"],
        shape=raw.get("shape", "box"),
        stages=list(raw.get("stages", [])),
        time_model=raw["time_model"],
        description=raw.get("description", ""),
        params={k: parse_param(v) for k, v in raw.get("params", {}).items()},
        footprint_m=(float(fp[0]), float(fp[1]), float(fp[2])),
        power_idle_kw=_num(power.get("idle")),
        power_run_kw=_num(power.get("run")),
        mtbf_h=_num(rel.get("mtbf_h"), 300),
        mttr_h=_num(rel.get("mttr_h"), 4),
        pm_interval_h=_num(rel.get("pm_interval_h"), 500),
        pm_duration_h=_num(rel.get("pm_duration_h"), 6),
        qual_h=_num(rel.get("qual_h"), 1),
        setup_s=_num(raw.get("setup_s"), 0.0),
        chambers=int(raw.get("chambers", 1)),
        batch_max_lots=int(_num(batch["max_lots"])) if batch else None,
        batch_min_lots=int(_num(batch["min_lots"])) if batch else None,
        batch_max_wait_s=_num(batch["max_wait_s"]) if batch else None,
        upw_l_per_wafer=_num(cons.get("upw_l")),
        chem_l_per_wafer={k: _num(v) for k, v in cons.get("chem_l", {}).items()},
        n2_nm3_per_wafer=_num(cons.get("n2_nm3")),
        o2_nm3_per_wafer=_num(cons.get("o2_nm3")),
        exhaust_m3h=_num(raw.get("exhaust_m3h")),
        defect_adder_cm2=_num(quality.get("defect_adder_cm2")),
        drift_k=_num(quality.get("drift_k")),
        scrap_per_wafer=_num(quality.get("scrap_per_wafer")),
        cd_drift_nm_per_100h=_num(quality.get("cd_drift_nm_per_100h")),
        cost_musd=_num(raw.get("cost_musd")),
        building=raw.get("building", "FAB1"),
        subfab=dict(raw.get("subfab", {})),
        refs=list(raw.get("refs", [])),
        raw=raw,
    )


class EquipmentCatalog:
    def __init__(self, data: dict[str, Any], registry: ParamRegistry | None = None) -> None:
        self.types: dict[str, EquipmentType] = {}
        for raw in data["types"]:
            et = build_equipment_type(raw)
            if et.id in self.types:
                raise ValueError(f"duplicate equipment type {et.id}")
            self.types[et.id] = et
            if registry is not None:
                registry.register_tree(f"equipment.{et.id}", {k: v for k, v in raw.items() if k not in ("id", "name")})

    def __getitem__(self, type_id: str) -> EquipmentType:
        return self.types[type_id]

    def __contains__(self, type_id: str) -> bool:
        return type_id in self.types

    def __iter__(self):
        return iter(self.types.values())
