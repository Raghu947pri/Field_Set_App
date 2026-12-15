"""Phase 2: cleanroom architecture, air systems, pressurisation, humidity, certification."""

from __future__ import annotations

import copy
import math

import pytest

from fabsim.data_loader import MasterData
from fabsim.fab.model import FabModel
from fabsim.layout.cleanroom_architecture import pipe_diameter_m, sample_grid
from fabsim.physics import cleanroom as cr
from fabsim.physics import psychrometrics as psy
from fabsim.physics.airflow_network import Link, flow_coefficient, link_flow, solve_network
from fabsim.physics.fans import QuadraticFan, operating_point


# ----------------------------------------------------------------------------- physics
def test_saturation_pressure_and_humidity_ratio():
    assert psy.saturation_pressure_pa(0.0) == pytest.approx(610.94, rel=1e-6)
    # tabulated saturation pressures over water: 2339 Pa at 20 C, 4246 Pa at 30 C
    assert psy.saturation_pressure_pa(20.0) == pytest.approx(2339.0, rel=5e-3)
    assert psy.saturation_pressure_pa(30.0) == pytest.approx(4246.0, rel=5e-3)
    w = psy.humidity_ratio(22.0, 0.43)
    assert w == pytest.approx(0.00704, rel=0.01)
    assert psy.relative_humidity(22.0, w) == pytest.approx(0.43, rel=1e-9)
    assert psy.dew_point_c(w) == pytest.approx(8.85, abs=0.1)
    assert psy.dew_point_c(psy.humidity_ratio(15.0, 1.0)) == pytest.approx(15.0, abs=1e-6)


def test_single_zone_network_matches_orifice_equation():
    c = flow_coefficient(0.5, 0.5, 0.61, 4.0)
    sol = solve_network(2, [Link(0, 1, c, 0.5)], [1.5, 0.0], {1: 0.0})
    # Q = Cd A sqrt(2 dp / rho)  ->  dp = rho/2 (Q / (Cd A))^2
    expected = 0.5 * 1.2 * (1.5 / (0.61 * 0.5)) ** 2
    assert sol.pressures[0] == pytest.approx(expected, rel=1e-6)
    assert sol.residual < 1e-8


def test_network_mass_balance_and_cascade():
    # OUT(0) <- A(1) <- B(2) <- C(3); supply into C, small exhaust from A
    links = [Link(1, 0, flow_coefficient(0.2, 0.65), 0.65), Link(2, 1, flow_coefficient(0.1), 0.5),
             Link(3, 2, flow_coefficient(0.05), 0.5), Link(3, 0, flow_coefficient(0.02, 0.65), 0.65)]
    net = [0.0, -0.05, 0.0, 0.6]
    sol = solve_network(4, links, net, {0: 0.0})
    p = sol.pressures
    assert p[3] > p[2] > p[1] > p[0]
    for node in (1, 2, 3):
        inflow = sum(q for lk, q in zip(links, sol.flows) if lk.b == node) - sum(q for lk, q in zip(links, sol.flows) if lk.a == node)
        assert inflow + net[node] == pytest.approx(0.0, abs=1e-7)


def test_link_flow_is_antisymmetric_and_continuous():
    lk = Link(0, 1, 0.3, 0.65)
    assert link_flow(lk, 2.0) == pytest.approx(-link_flow(lk, -2.0))
    assert abs(link_flow(lk, 0.0100001) - link_flow(lk, 0.0099999)) < 1e-6


def test_fan_operating_point():
    fan = QuadraticFan.through_design(0.576, 120.0, 1.6)
    assert fan.dp(0.576) == pytest.approx(120.0)
    a, b = 60.0 / 0.576, 60.0 / 0.576**2  # system through the design point
    q, dp = operating_point(fan, a, b)
    assert q == pytest.approx(0.576, rel=1e-9) and dp == pytest.approx(120.0, rel=1e-9)
    q2, _ = operating_point(fan, a, b, c=20.0)  # extra shared resistance -> less flow
    assert q2 < q
    assert operating_point(fan, a, b, c=fan.dp0 + 1.0)[0] == 0.0


@pytest.mark.parametrize("area,n", [(1, 1), (2, 1), (3, 2), (10, 5), (11, 6), (24, 6), (25, 7), (1000, 27), (1001, 28),
                                    (2000, 54), (18432, 498)])
def test_iso_14644_1_sampling_locations(area, n):
    assert cr.iso_sampling_locations(area) == n


def test_iso_14644_1_minimum_sample_volume():
    assert cr.min_sample_volume_l(5, [0.2, 0.5]) == pytest.approx(20.0 / 3520.0 * 1000.0)
    assert cr.min_sample_volume_l(4, [0.2, 0.5]) == pytest.approx(20.0 / 352.0 * 1000.0)  # 56.8 L
    assert cr.min_sample_volume_l(8, [0.5, 5.0]) == 2.0  # 20 counts at the 5 um limit need only 0.68 L
    assert cr.min_sample_volume_l(9, [0.5, 1.0]) == 2.0  # never below 2 L


def test_air_path_helpers():
    assert cr.perforated_plate_dp_pa(0.27, 0.175) == pytest.approx(0.6 * (0.27 / (0.61 * 0.175)) ** 2)
    assert cr.filter_dp_pa(0.4, 100.0, 0.45) == pytest.approx(88.89, rel=1e-3)
    assert cr.recovery_time_100_s(60.0) == pytest.approx(math.log(100.0) * 60.0)
    assert pipe_diameter_m(math.pi / 4.0, 1.0) == pytest.approx(1.0)
    pts = sample_grid([0.0, 0.0, 30.0, 10.0], 7)
    assert len(pts) >= 7 and all(0 < x < 30 and 0 < y < 10 for x, y in pts)


# ----------------------------------------------------------------------------- model
@pytest.fixture(scope="module")
def model(small_scenario):
    m = FabModel(small_scenario)
    m.run_until(6 * 3600)
    return m


def test_cleanroom_design_is_consistent(model):
    assert model.cleanroom.validate() == []


def test_validation_detects_broken_cascade(small_scenario):
    data = MasterData()
    bad = copy.deepcopy(data.cleanroom)
    for s in bad["spaces"]:
        if s["id"] == "GOWN":
            s["target_pa"] = [14.0, "Pa", "E"]  # above the air shower -> cascade reversed
    data.cleanroom = bad
    problems = FabModel(small_scenario, data).cleanroom.validate()
    assert any("D_SHOWER_GOWN" in p for p in problems)


def test_architecture_geometry(model):
    arch = model.cleanroom_architecture()
    for z in arch["zones"]:
        zone = model.zones[z["id"]]
        cov = z["ffu_count"] * 1.44 / z["area_m2"]
        assert cov == pytest.approx(zone["ffu_coverage"][0], abs=0.05)
    assert sum(arch["ffu_by_zone"].values()) == sum(s[5] for s in arch["ffu_strips"])
    kinds = {b[0] for b in arch["subfab_boxes"]}
    assert {"dry_pump", "abatement", "chiller", "rf_rack", "euv_source"} <= kinds
    assert {m["service"] for m in arch["mains"]} >= {"pcw_supply", "pcw_return", "upw_supply", "n2", "cda", "exhaust_acid"}
    assert arch["dcc"] and arch["columns"] and arch["sensors"]
    assert {c["id"] for c in arch["chases"]} == {"RC_N", "RC_S1", "RC_S2"}


def test_design_air_path_operating_points(model):
    cs = model.cleanroom
    litho, wet = cs.zones["Z_LITHO"], cs.zones["Z_WET"]
    assert litho.filter == "ULPA_U15" and wet.filter == "HEPA_H14"
    assert litho.a_amc > 0 and wet.a_amc == 0
    # at design (no failures) every FFU runs at its design face velocity
    c_ret = cs.dp_subfab_d + cs.dp_chase_d + cs.dp_coil_d
    failed = {zid: z.failed for zid, z in cs.zones.items()}
    for z in cs.zones.values():
        z.failed = 0
    q_total = sum(z.solve(c_ret) for z in cs.zones.values() if z.fab)
    assert q_total == pytest.approx(cs.q_fab_design, rel=1e-9)
    assert litho.q / litho.module_area == pytest.approx(0.45, rel=1e-9)
    for zid, n in failed.items():
        cs.zones[zid].failed = n


def test_failed_ffus_reduce_flow_but_raise_the_rest(model):
    z = model.cleanroom.zones["Z_TF"]
    c_ret = 30.0
    z.failed = 0
    q_all = z.solve(c_ret)
    v_all = z.q
    z.failed = z.n_ffu // 2
    q_half = z.solve(c_ret)
    assert q_half < q_all and z.q > v_all  # less floor loss -> each running FFU delivers more
    z.failed = 0
    z.solve(c_ret)


def test_facility_state_contains_cleanroom_system(model):
    st = model.facility.state
    cs = st["cleanroom_system"]
    assert {"air_path", "spaces", "links", "humidity", "personnel", "mau", "certifications", "scenarios"} <= set(cs)
    assert st["electrical"]["breakdown_kw"]["subfab_pumps_abatement"] > 0
    assert st["hvac"]["ffu_power_kw"] == pytest.approx(cs["air_path"]["ffu_power_kw"], abs=1)
    for name, dom in cs["humidity"].items():
        assert dom["rh_at_setpoint_pct"] == pytest.approx(43.0, abs=0.5), name
    for zone in st["cleanroom"]:
        assert zone["iso_actual"] <= zone["iso_spec"]
        assert zone["recovery_100_s"] and zone["recovery_100_s"] < 900
        assert sum(zone["dp_breakdown_pa"].values()) == pytest.approx(zone["fan_dp_pa"], rel=0.01)


def test_pressures_hold_set_points_with_doors_closed(model):
    cs = model.cleanroom
    links = cs._links_for({d["id"]: (d["closed_area"], cs.n_crack) for d in cs.doors})
    net = [cs.supply[i] - cs.exhaust[i] for i in range(len(cs.spaces))]
    sol = solve_network(len(cs.spaces), [lk for _, lk in links], net, cs.fixed)
    for i, s in enumerate(cs.spaces):
        assert sol.pressures[i] == pytest.approx(cs.targets[i], abs=1e-4), s["id"]


def test_shift_change_increases_gowning_traffic(model):
    cs = model.cleanroom
    seven = (7.0 - model.clock.hour_of_day(0.0)) % 24.0 * 3600.0  # first 07:00 after the epoch
    assert cs._passes_per_h("FAB1", seven) > 2.0 * cs._passes_per_h("FAB1", seven + 4 * 3600.0)
    assert cs.headcount("FAB1", seven + 3600.0) > cs.headcount("FAB1", seven + 13 * 3600.0)  # day > night


def test_scenarios_raise_and_clear_alarms(small_scenario):
    m = FabModel(small_scenario)
    m.run_until(3600)
    cs = m.cleanroom
    cs.command("hold_door", "D_MATAL_DOCK", 20)
    cs.command("mau_trip", "TEST", 20, 0.3)
    cs.command("particle_source", "Z_CMP", 20, 8e7)
    m.run_until(m.now + 600)
    active = {(a["category"], a["source"]) for a in m.alarms.active_list()}
    assert ("door_ajar", "D_MATAL_DOCK") in active
    assert ("cleanroom_pressure", "TEST_CR") in active
    assert ("cleanroom_particles", "Z_CMP") in active
    m.run_until(m.now + 3600)
    active = {(a["category"], a["source"]) for a in m.alarms.active_list()}
    assert not {c for c, _ in active} & {"door_ajar", "cleanroom_pressure", "cleanroom_particles"}
    with pytest.raises(ValueError):
        cs.command("explode", "Z_CMP")
    with pytest.raises(ValueError):
        cs.command("hold_door", "NO_DOOR")


def test_iso_certification(model):
    cs = model.cleanroom
    res = cs.certify("Z_LITHO", "at_rest")
    assert res["pass"] and res["failed_locations"] == 0
    assert res["locations_sampled"] >= res["locations_required"] == 498
    assert res["sizes_um"] == [0.2, 0.5] and res["sample_time_s"] >= 60.0
    assert res["achieved_class"] <= 5.0
    assert "Z_LITHO" in cs.certifications
    cs.extra_sources["Z_ETCH"] = (model.now + 3600.0, 2e8)
    model.run_until(model.now + 300)
    bad = cs.certify("Z_ETCH")
    assert not bad["pass"] and bad["failed_locations"] > 0
    cs.extra_sources.clear()
    with pytest.raises(ValueError):
        cs.certify("Z_ETCH", "as_built")


def test_rendered_drawings_are_well_formed(model, tmp_path):
    import xml.dom.minidom

    from fabsim.render import render_all

    paths = render_all(tmp_path, model)
    assert {p.name for p in paths} >= {"site_plan.svg", "fab1_cleanroom_plan.svg", "fab1_section.svg"}
    for p in paths:
        xml.dom.minidom.parse(str(p))
