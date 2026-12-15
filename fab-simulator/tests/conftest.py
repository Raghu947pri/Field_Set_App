from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fabsim.data_loader import MasterData, load_scenario  # noqa: E402
from fabsim.fab.model import FabModel  # noqa: E402


@pytest.fixture(scope="session")
def master() -> MasterData:
    return MasterData()


@pytest.fixture(scope="session")
def small_scenario() -> dict:
    """A lighter scenario (1,000 wafers/day) so model tests stay fast."""
    return load_scenario(overrides={"wafer_starts_per_day": 1000, "warmup_days": 0.5})


@pytest.fixture(scope="session")
def ran_model(small_scenario) -> FabModel:
    model = FabModel(small_scenario)
    model.warmup()
    model.run_until(model.now + 3 * 86400)
    return model
