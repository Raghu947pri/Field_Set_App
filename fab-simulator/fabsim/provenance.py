"""Data provenance classification.

Every engineering number in the simulator carries one of four classes so users
can always tell real data from estimates, model assumptions and demo values:

REAL        Published physical constants, standards or peer-reviewed model
            parameters. Must cite an entry of ``data/references.json``.
ESTIMATED   Engineering estimate, order-of-magnitude consistent with public
            information; to be calibrated against real data.
SIMPLIFIED  A modelling assumption or simplification (e.g. "well-mixed zone").
FICTIONAL   Invented demonstration data (site name, products, prices, ...).

In JSON data files a parameter is written compactly as
``[value, unit, code, source?, note?]`` where code is R, E, S or F.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import Any, Iterator


class Provenance(str, Enum):
    REAL = "REAL"
    ESTIMATED = "ESTIMATED"
    SIMPLIFIED = "SIMPLIFIED"
    FICTIONAL = "FICTIONAL"


_CODES = {
    "R": Provenance.REAL,
    "E": Provenance.ESTIMATED,
    "S": Provenance.SIMPLIFIED,
    "F": Provenance.FICTIONAL,
}


@dataclass(frozen=True, slots=True)
class Param:
    """A value with unit and provenance."""

    value: Any
    unit: str = ""
    provenance: Provenance = Provenance.ESTIMATED
    source: str | None = None
    note: str | None = None

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {"value": self.value, "unit": self.unit, "provenance": self.provenance.value}
        if self.source:
            d["source"] = self.source
        if self.note:
            d["note"] = self.note
        return d


def is_param_tuple(raw: Any) -> bool:
    return (
        isinstance(raw, list)
        and 3 <= len(raw) <= 5
        and isinstance(raw[1], str)
        and isinstance(raw[2], str)
        and raw[2] in _CODES
    )


def parse_param(raw: Any, default: Provenance = Provenance.ESTIMATED) -> Param:
    """Convert ``[value, unit, code, source?, note?]`` (or a bare value) into a Param."""
    if isinstance(raw, Param):
        return raw
    if is_param_tuple(raw):
        source = raw[3] if len(raw) > 3 else None
        note = raw[4] if len(raw) > 4 else None
        return Param(raw[0], raw[1], _CODES[raw[2]], source, note)
    return Param(raw, "", default)


def value_of(raw: Any, default: Any = None) -> Any:
    """Return the bare value of a Param, a param tuple or a plain value."""
    if raw is None:
        return default
    if isinstance(raw, Param):
        return raw.value
    if is_param_tuple(raw):
        return raw[0]
    return raw


class ParamRegistry:
    """Collects every parameter loaded from data files, keyed by a dotted path."""

    def __init__(self) -> None:
        self._items: dict[str, Param] = {}

    def register(self, path: str, param: Param) -> Param:
        self._items[path] = param
        return param

    def register_tree(self, prefix: str, tree: Any) -> None:
        """Walk a JSON tree and register every param tuple found in it."""
        if is_param_tuple(tree):
            self.register(prefix, parse_param(tree))
        elif isinstance(tree, dict):
            for key, val in tree.items():
                if key.startswith("_"):
                    continue
                self.register_tree(f"{prefix}.{key}" if prefix else key, val)
        elif isinstance(tree, list):
            for i, val in enumerate(tree):
                ident = val.get("id") if isinstance(val, dict) else None
                self.register_tree(f"{prefix}.{ident or i}", val)

    def __iter__(self) -> Iterator[tuple[str, Param]]:
        return iter(sorted(self._items.items()))

    def __len__(self) -> int:
        return len(self._items)

    def get(self, path: str) -> Param | None:
        return self._items.get(path)

    def summary(self) -> dict[str, int]:
        counts = {p.value: 0 for p in Provenance}
        for param in self._items.values():
            counts[param.provenance.value] += 1
        return counts

    def as_list(self, prefix: str = "") -> list[dict[str, Any]]:
        return [{"path": path, **param.to_dict()} for path, param in self if path.startswith(prefix)]
