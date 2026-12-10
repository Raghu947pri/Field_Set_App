"""Make the package importable however pytest is started."""
import sys
from pathlib import Path

PIPELINE = Path(__file__).resolve().parents[1]
DATA = PIPELINE.parent / "data"
sys.path.insert(0, str(PIPELINE))
