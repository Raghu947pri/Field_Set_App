"""Checks of the physical parameterisations against published values."""
import numpy as np
import pytest

from basin_geo.climate import extraterrestrial_radiation_mm_day, lt_coefficients, orographic_precipitation
from basin_geo.cryosphere import ela_summer_temperature, haeberli_hoelzle_tau_bar
from basin_geo.io.ue5 import component_quads, landscape_size
from basin_geo.landforms import bankfull_geometry
from basin_geo.config import LandformConfig


def test_fao56_extraterrestrial_radiation_example_8():
    # FAO-56 Example 8: 20 deg S, 3 September -> Ra = 32.2 MJ m-2 day-1
    ra_mm = extraterrestrial_radiation_mm_day(np.array(-20.0), 246)
    assert float(ra_mm) / 0.408 == pytest.approx(32.2, abs=0.3)


def test_ohmura_ela_relation():
    assert float(ela_summer_temperature(645.0)) == pytest.approx(0.0, abs=1e-9)
    t = float(ela_summer_temperature(2000.0))
    assert 645 + 296 * t + 9 * t**2 == pytest.approx(2000.0)


def test_haeberli_hoelzle_shear_stress_bounds():
    assert float(haeberli_hoelzle_tau_bar(2.0)) == 1.5
    assert 0.0 < float(haeberli_hoelzle_tau_bar(0.5)) < 1.5


def test_lt_model_windward_maximum_and_zero_mean():
    n, dx = 256, 1000.0
    y, x = np.mgrid[0:n, 0:n]
    hill = 1500.0 * np.exp(-(((x - n / 2) ** 2 + (y - n / 2) ** 2) / (2 * 12.0**2)))
    cw, hw = lt_coefficients(20.0, 6.5e-3)
    assert 0.002 < cw < 0.02 and 1500 < hw < 3500
    p = orographic_precipitation(hill, dx, 10.0, 270.0, cw, hw, 0.005, 1000.0, 1000.0)  # wind from the west
    r, c = np.unravel_index(np.argmax(p), p.shape)
    assert c < n / 2  # maximum on the windward (west) flank
    assert p[n // 2, n // 2 + 20] < 0  # lee-side drying (before truncation)
    rmin, cmin = np.unravel_index(np.argmin(p), p.shape)
    assert cmin > n / 2  # strongest drying downwind of the crest


def test_hydraulic_geometry_monotonic():
    q, w, d = bankfull_geometry(np.array([10.0, 1000.0, 100000.0]), LandformConfig())
    assert np.all(np.diff(q) > 0) and np.all(np.diff(w) > 0) and np.all(np.diff(d) > 0)


@pytest.mark.parametrize("cells,expected", [(1920, 2017), (1280, 1387), (126, 127), (10000, 8129)])
def test_ue5_landscape_sizes(cells, expected):
    size = landscape_size(cells)
    assert size == expected
    assert (size - 1) % component_quads(cells) == 0
    assert (size - 1) // component_quads(cells) <= 32
