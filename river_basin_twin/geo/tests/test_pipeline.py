"""End-to-end tests on the tiny preset (a 160 x 120 km basin at 1 km)."""
import json
from pathlib import Path

import numpy as np
import pytest

from basin_geo.config import preset
from basin_geo.io.package import write_package
from basin_geo.pipeline import build_synthetic_basin

SCHEMA = Path(__file__).resolve().parents[2] / "schemas" / "basin-data-package.schema.json"


@pytest.fixture(scope="module")
def tiny():
    return build_synthetic_basin(preset("test-tiny"), log=lambda *a: None)


def test_layers_share_the_grid(tiny):
    for name, layer in tiny.layers.items():
        assert layer.data.shape == tiny.grid.shape, name


def test_main_basin_drains_to_sea_and_conserves_area(tiny):
    fr = tiny.routing
    outlets = fr.rec == np.arange(tiny.grid.size)
    assert fr.area.ravel()[outlets].sum() == pytest.approx(tiny.grid.size * tiny.grid.cell_area)
    sea = tiny.layers["sea_mask"].data.astype(bool).ravel()
    assert sea[tiny.main_outlet]  # the main river ends in the sea
    assert tiny.report["basin"]["area_km2"] > 1000


def test_network_topology_is_consistent(tiny):
    L = tiny.network.links
    down = L["down_link"]
    for lk in np.flatnonzero(down >= 0):
        assert L["head_cell"][down[lk]] == L["out_cell"][lk]
        assert L["area_out_km2"][down[lk]] >= L["area_out_km2"][lk]
        assert L["strahler"][down[lk]] >= L["strahler"][lk]


def test_pfafstetter_codes_are_hierarchical(tiny):
    codes = tiny.pfaf_codes
    main = tiny.network.links["in_main_basin"].astype(bool)
    l1, l2 = codes[main, 0], codes[main, 1]
    assert set(np.unique(l1)) <= set(range(1, 10))
    assert np.all(l2 // 10 == l1)
    # even level-1 codes are the four largest tributaries of the main stem
    pf = tiny.layers["pfafstetter_l1"].data
    areas = {c: (pf == c).sum() for c in np.unique(pf[pf > 0])}
    evens = [c for c in areas if c % 2 == 0]
    assert 1 <= len(evens) <= 4


def test_lakes_and_glaciers_are_physical(tiny):
    for lake in tiny.tables["lakes"]:
        assert lake["area_km2"] > 0 and lake["max_depth_m"] >= 2.0
    gl = tiny.layers["glacier_mask"].data.astype(bool)
    thick = tiny.layers["ice_thickness_m"].data
    assert np.all(thick[~gl] == 0)
    assert np.all((thick[gl] >= 0) & (thick[gl] <= 800))


def test_build_is_deterministic():
    a = build_synthetic_basin(preset("test-tiny"), log=lambda *a: None)
    b = build_synthetic_basin(preset("test-tiny"), log=lambda *a: None)
    np.testing.assert_array_equal(a.layers["elevation"].data, b.layers["elevation"].data)
    cfg = preset("test-tiny")
    cfg.seed += 1
    c = build_synthetic_basin(cfg, log=lambda *a: None)
    assert not np.array_equal(a.layers["elevation"].data, c.layers["elevation"].data)


def test_package_matches_schema(tiny, tmp_path):
    jsonschema = pytest.importorskip("jsonschema")
    import rasterio

    manifest = write_package(tiny, tmp_path / "bdp", ue5=True, cesium=False, quicklooks=False, log=lambda *a: None)
    jsonschema.validate(manifest, json.loads(SCHEMA.read_text()))
    root = tmp_path / "bdp"
    for rel in manifest["checksums_sha256"]:
        assert (root / rel).exists()
    with rasterio.open(root / "rasters" / "elevation.tif") as src:
        assert (src.height, src.width) == tiny.grid.shape
        assert src.transform.a == tiny.grid.cellsize
    rivers = json.loads((root / "vectors" / "rivers.geojson").read_text())
    assert len(rivers["features"]) == tiny.network.nlinks
    ue = json.loads((root / "ue5" / "landscape.json").read_text())
    q = ue["quads_per_component"]
    assert (ue["vertices_x"] - 1) % q == 0 and (ue["vertices_y"] - 1) % q == 0
