"""Route expansion: modules + flow (data/process_flow.json) -> ordered RouteSteps.

Variables written as ``$name`` inside a module are replaced from the flow entry's
``vars``. A bare ``"$name"`` keeps the variable's type (numbers stay numbers); an
embedded ``"LITHO-$layer"`` is string-formatted. The multilayer entry expands the
dual-damascene modules once per metal level (stage 14, re-entrant flow); a module
name suffixed ``:V`` is expanded with the iteration's ``via_vars``.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from ..provenance import Param, parse_param

_VAR = re.compile(r"\$([A-Za-z_][A-Za-z0-9_]*)")


def _fmt(value: Any) -> str:
    if isinstance(value, float):
        if abs(value) >= 1e5:
            mantissa, exp = f"{value:.1e}".split("e")
            return f"{mantissa}e{int(exp)}"
        return f"{value:g}"
    return str(value)


def substitute(obj: Any, variables: dict[str, Any]) -> Any:
    if isinstance(obj, str):
        whole = _VAR.fullmatch(obj)
        if whole:
            return variables[whole.group(1)]
        return _VAR.sub(lambda m: _fmt(variables[m.group(1)]), obj)
    if isinstance(obj, list):
        return [substitute(x, variables) for x in obj]
    if isinstance(obj, dict):
        return {k: substitute(v, variables) for k, v in obj.items()}
    return obj


@dataclass
class RouteStep:
    index: int
    op: str
    stage_n: int
    group: str
    recipe: str
    name: str
    module: str
    params: dict[str, Param] = field(default_factory=dict)
    sampling: float = 1.0
    setup_family: str | None = None
    spc: dict[str, Any] | None = None
    layer: str | None = None
    level: str | None = None
    rework_to: int | None = None
    inspection: bool = False
    fab_out: bool = False
    probe: bool = False
    backend: bool = False
    units: bool = False
    final_test: bool = False

    def p(self, name: str, default: Any = None) -> Any:
        param = self.params.get(name)
        return default if param is None else param.value

    def to_dict(self) -> dict[str, Any]:
        return {
            "index": self.index,
            "op": self.op,
            "stage": self.stage_n,
            "group": self.group,
            "recipe": self.recipe,
            "name": self.name,
            "module": self.module,
            "layer": self.layer,
            "level": self.level,
            "sampling": self.sampling,
            "setup_family": self.setup_family,
            "spc": self.spc,
            "params": {k: v.to_dict() for k, v in self.params.items()},
            "flags": [f for f in ("inspection", "fab_out", "probe", "backend", "units", "final_test") if getattr(self, f)],
        }


class Route:
    def __init__(self, process: dict[str, Any]) -> None:
        self.route_id = process["route_id"]
        self.name = process["route_name"]
        self.stages = process["stages"]
        self._stage_n = {s["code"]: s["n"] for s in self.stages}
        self.steps: list[RouteStep] = []
        modules = process["modules"]
        for entry in process["flow"]:
            if entry.get("multilayer"):
                for it in entry["iterations"]:
                    for mod in it["modules"]:
                        name, _, variant = mod.partition(":")
                        variables = dict(it.get("vars", {}))
                        if variant == "V":
                            variables.update(it.get("via_vars", {}))
                        self._expand(name, modules[name], variables, level=it["vars"].get("metal"))
            else:
                name = entry["module"]
                self._expand(name, modules[name], entry.get("vars", {}), level=None)
        self._link()

    def _expand(self, module: str, template: list[dict[str, Any]], variables: dict[str, Any], level: str | None) -> None:
        for raw in template:
            spec = substitute(raw, variables)
            op = spec["op"]
            if op not in self._stage_n:
                raise ValueError(f"unknown stage code {op} in module {module}")
            spc = spec.get("spc")
            if spc:
                spc = {k: (float(v) if isinstance(v, (int, float)) and k not in ("name", "unit", "on_fail") else v) for k, v in spc.items()}
            step = RouteStep(
                index=len(self.steps),
                op=op,
                stage_n=self._stage_n[op],
                group=spec["group"],
                recipe=spec.get("recipe", op),
                name=spec.get("name", op),
                module=module,
                params={k: parse_param(v) for k, v in spec.get("params", {}).items()},
                sampling=float(spec.get("sampling", 1.0)),
                setup_family=spec.get("setup_family"),
                spc=spc,
                layer=spec.get("layer"),
                level=level,
                inspection=bool(spec.get("inspection", False)),
                fab_out=bool(spec.get("fab_out", False)),
                probe=bool(spec.get("probe", False)),
                backend=bool(spec.get("backend", False)),
                units=bool(spec.get("units", False)),
                final_test=bool(spec.get("final_test", False)),
            )
            self.steps.append(step)

    def _link(self) -> None:
        last_litho: int | None = None
        for step in self.steps:
            if step.op == "LITHO":
                last_litho = step.index
            elif step.op in ("ETCH", "IMPLANT"):
                pass
            if step.spc and step.spc.get("on_fail") == "rework" and last_litho is not None:
                step.rework_to = last_litho
        self.fab_out_index = next(s.index for s in self.steps if s.fab_out)
        self.probe_index = next(s.index for s in self.steps if s.probe)
        self.backend_index = next(s.index for s in self.steps if s.backend)

    def __len__(self) -> int:
        return len(self.steps)

    def __getitem__(self, index: int) -> RouteStep:
        return self.steps[index]

    @property
    def mask_layers(self) -> list[str]:
        return [s.layer for s in self.steps if s.op == "LITHO" and s.layer]

    def groups(self) -> list[str]:
        seen: dict[str, None] = {}
        for s in self.steps:
            seen.setdefault(s.group, None)
        return list(seen)
