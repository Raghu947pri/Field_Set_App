"""Unit tests of the flow-routing and landscape-evolution kernels on analytic cases."""
import numpy as np
import pytest

from basin_geo import kernels as K
from basin_geo.grid import RasterGrid
from basin_geo.routing import condition_and_route, edge_seeds, find_depressions


def make_grid(nrows, ncols, dx=100.0):
    return RasterGrid(nrows, ncols, dx, 0.0, nrows * dx, "EPSG:32632")


def test_priority_flood_removes_pits_and_preserves_terrain():
    rng = np.random.default_rng(1)
    g = make_grid(60, 80)
    z = rng.normal(0, 5, g.shape) + np.linspace(50, 0, g.ncols)[None, :]
    valid = np.ones(g.shape, bool)
    seeds = edge_seeds(valid)
    fr = condition_and_route(g, z, valid, seeds)
    assert np.all(fr.filled >= z)  # filling only raises
    nonseed = (valid & ~seeds).ravel()
    assert np.all(fr.rec[nonseed] != np.flatnonzero(nonseed))  # every cell has a receiver
    zf = fr.filled.ravel()
    assert np.all(zf[fr.rec[nonseed]] < zf[nonseed])  # strictly downhill


def test_accumulation_conserves_area():
    rng = np.random.default_rng(2)
    g = make_grid(50, 50)
    z = rng.normal(0, 10, g.shape)
    fr = condition_and_route(g, z)
    total = g.size * g.cell_area
    at_outlets = fr.area.ravel()[fr.rec == np.arange(g.size)].sum()
    assert at_outlets == pytest.approx(total)


def test_tilted_plane_flows_due_east():
    g = make_grid(10, 30)
    z = np.tile(np.arange(g.ncols, 0, -1, dtype=float), (g.nrows, 1)) * 2.0
    seeds = np.zeros(g.shape, bool)
    seeds[:, -1] = True
    fr = condition_and_route(g, z, np.ones(g.shape, bool), seeds)
    assert np.all(fr.d8[:, :-1] == 1)  # ESRI code 1 = east
    np.testing.assert_allclose(fr.area[:, -1], g.ncols * g.cell_area)


def test_depression_level_depth_and_volume():
    g = make_grid(21, 21)
    r, c = np.mgrid[0:21, 0:21]
    z = 100.0 + 0.0 * r
    bowl = np.hypot(r - 10, c - 10) <= 4
    z[bowl] = 90.0
    z[10, 15:] = 95.0  # spill path at 95 m towards the east edge
    valid = np.ones(g.shape, bool)
    dep = find_depressions(g, z, valid, edge_seeds(valid), min_depth_m=0.5)
    assert dep.level.size == 2
    assert dep.level[1] == pytest.approx(95.0)
    assert dep.depth.max() == pytest.approx(5.0)
    assert (dep.depth > 0).sum() == bowl.sum()


def tree():
    """Binary tree: 3,4 -> 1; 5,6 -> 2; 1,2 -> 0 (outlet)."""
    rec = np.array([0, 0, 0, 1, 1, 2, 2])
    order = np.arange(7)
    stream = np.ones(7, bool)
    return rec, order, stream


def test_strahler_and_shreve():
    rec, order, stream = tree()
    strahler, shreve = K.strahler_shreve(order, rec, stream)
    assert strahler.tolist() == [3, 2, 2, 1, 1, 1, 1]
    assert shreve.tolist() == [4, 2, 2, 1, 1, 1, 1]
    # an extra first-order tributary does not raise the outlet's order
    rec2 = np.append(rec, 0)
    order2 = np.arange(8)
    s2, m2 = K.strahler_shreve(order2, rec2, np.ones(8, bool))
    assert s2[0] == 3 and m2[0] == 5


def test_links_split_at_confluences():
    rec, order, stream = tree()
    ndon = K.stream_donor_count(order, rec, stream)
    link, heads, n = K.label_links(order, rec, stream, ndon)
    assert n == 7  # four source links, two inner links, one outlet link
    assert len(set(link.tolist())) == 7
    # a straight chain is one link
    rec_c = np.array([0, 0, 1, 2, 3])
    l2, h2, n2 = K.label_links(np.arange(5), rec_c, np.ones(5, bool), K.stream_donor_count(np.arange(5), rec_c, np.ones(5, bool)))
    assert n2 == 1


def test_stream_power_reaches_analytic_steady_state():
    """1-D river: S = (U/K)^(1/n) A^(-m) at steady state (n = 1)."""
    n = 200
    g = make_grid(1, n, dx=200.0)
    U, Kf, m = 1e-3, 2e-5, 0.5
    z = np.zeros(n)
    fixed = np.zeros(n, bool)
    fixed[0] = True
    valid = np.ones(n, bool)
    up = np.full(n, U)
    kf = np.full(n, Kf)
    for _ in range(400):
        z = K.priority_flood(z, valid, fixed, 1, n, True)
        rec, dist, _ = K.d8_receivers(z, valid, fixed, 1, n, g.cellsize)
        order = K.topological_order(z, valid)
        area = K.accumulate(order, rec, np.full(n, 1e6))  # 1 km2 per cell (lateral inflow)
        K.stream_power_implicit(z, order, rec, dist, area, kf, m, up, 2e4, fixed)
    slope = (z[1:] - z[:-1]) / g.cellsize
    expected = (U / Kf) * area[1:] ** (-m)
    np.testing.assert_allclose(slope[5:], expected[5:], rtol=1e-3)


def test_slope_limiter_caps_receiver_slope():
    n = 50
    z = np.linspace(0, 1000, n)
    order = np.arange(n)
    rec = np.maximum(np.arange(n) - 1, 0)
    dist = np.full(n, 10.0)
    fixed = np.zeros(n, bool)
    fixed[0] = True
    K.limit_slopes(z, order, rec, dist, 0.5, fixed)
    assert np.all(np.diff(z) <= 0.5 * 10.0 + 1e-9)


def test_ice_routing_terminates_where_cumulative_balance_vanishes():
    """Linear flowline: +1 m w.e. on the top 10 cells, -0.5 below -> tongue of 20 cells."""
    n = 60
    rec = np.maximum(np.arange(n) - 1, 0)
    order = np.arange(n)  # downstream first (cell 0 is the outlet)
    b = np.where(np.arange(n) >= n - 10, 1.0, -0.5)
    gl, q, w = K.route_ice(order, rec, b, 100.0, np.ones(n, bool), 1e-9, 1e6)
    assert gl[n - 30 :].all()  # 10 accumulation cells + 20 ablation cells
    assert not gl[: n - 31].any()
