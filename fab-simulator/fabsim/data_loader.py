"""Locate and load the JSON master-data files.

Master data (layout, process flow, equipment, utilities, scenario) lives in
``fab-simulator/data`` and is version-controlled; set ``FABSIM_DATA_DIR`` to use a
different data set.
"""

from __future__ import annotations

import copy
import json
import os
from pathlib import Path
from typing import Any

DEFAULT_DATA_DIR = Path(__file__).resolve().parents[1] / "data"


def data_dir() -> Path:
    return Path(os.environ.get("FABSIM_DATA_DIR", DEFAULT_DATA_DIR))


def load_json(name: str, directory: Path | None = None) -> dict[str, Any]:
    path = (directory or data_dir()) / name
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for key, val in override.items():
        if isinstance(val, dict) and isinstance(out.get(key), dict):
            out[key] = deep_merge(out[key], val)
        else:
            out[key] = copy.deepcopy(val)
    return out


def load_scenario(path: str | Path | None = None, overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    """Load the default scenario, then an optional scenario file, then overrides."""
    scenario = load_json("scenario.json")
    path = path or os.environ.get("FABSIM_SCENARIO")
    if path:
        with Path(path).open(encoding="utf-8") as fh:
            scenario = deep_merge(scenario, json.load(fh))
    if overrides:
        scenario = deep_merge(scenario, overrides)
    return scenario


class MasterData:
    """All master data needed to build a factory model."""

    def __init__(self, directory: Path | None = None) -> None:
        self.directory = directory or data_dir()
        self.campus = load_json("campus_layout.json", self.directory)
        self.fab_layout = load_json("fab_layout.json", self.directory)
        self.process = load_json("process_flow.json", self.directory)
        self.equipment = load_json("equipment.json", self.directory)
        self.utilities = load_json("utilities.json", self.directory)
        self.cleanroom = load_json("cleanroom.json", self.directory)
        self.references = load_json("references.json", self.directory)
