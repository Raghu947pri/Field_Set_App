"""Factory layout, AMHS network and discrete-event model behaviour."""

from __future__ import annotations

import math

import pytest

from fabsim.fab.lot import LotStatus
from fabsim.fab.model import FabModel
from fabsim.fab.tool import E10
from fabsim.layout.campus import rect_contains, rect_overlap


def test_tools_inside_their_zone_and_not_overlapping(ran_model):
    m = ran_model
    by_zone: dict[str, list] = {}
    for tool in m.tools.values():
        p = tool.placement
        zone = m.zones[p.zone_id]
        rect = (p.x - p.sx / 2, p.y - p.sy / 2, p.x + p.sx / 2, p.y + p.sy / 2)
        assert rect_contains(tuple(zone["rect"]), rect), tool.id
        by_zone.setdefault(p.zone_id, []).append((tool.id, rect))
    for tools in by_zone.values():
        for i, (a_id, a) in enumerate(tools):
            for b_id, b in tools[i + 1:]:
                assert not rect_overlap(a, b, tol=1e-6), (a_id, b_id)


def test_rail_network_connects_every_fab_tool(ran_model):
    m = ran_model
    assert m.network.strongly_connected_keys()
    for tool in m.tools.values():
        if tool.building == "FAB1":
            assert tool.location_key in m.network.key


def test_capacity_plan_meets_targets(ran_model):
    for cap in ran_model.capacity.values():
        assert cap.tools >= 2
        assert cap.expected_utilization <= cap.target_utilization + 1e-9 or cap.tools == 2


def test_e10_accounting_is_complete(ran_model):
    m = ran_model
    for tool in m.tools.values():
        fractions = tool.e10_fractions(m.now)
        assert sum(fractions.values()) == pytest.approx(1.0, abs=1e-9)
        assert all(0.0 <= v <= 1.0 for v in fractions.values())


def test_factory_flows_and_kpis_are_plausible(ran_model):
    m = ran_model
    k = m.kpis.sample(m.now)
    assert k["fab_outs_per_day"] > 0.5 * m.wafer_starts_per_day
    assert 0.3 < k["utilization"] < 0.95
    assert 0.8 < k["availability"] <= 1.0
    assert k["die_yield"] is not None and 0.6 < k["die_yield"] < 0.99
    assert k["line_yield"] is not None and k["line_yield"] > 0.95
    assert k["power_mw"] > 10
    assert k["cycle_time_days"] is not None and k["x_factor"] > 1.0
    assert k["cumulative"]["moves"] > 0
    # every cleanroom zone meets its ISO class and stays pressurised in normal operation
    for zone in m.facility.state["cleanroom"]:
        assert zone["iso_actual"] <= zone["iso_spec"]
        assert zone["dp_pa"] > 5.0


def test_lot_states_are_consistent(ran_model):
    m = ran_model
    for lot in m.lots.values():
        assert lot.status not in (LotStatus.DONE, LotStatus.SCRAPPED)
        assert 0 <= lot.step < len(m.route)
        assert 0 < lot.wafers <= lot.wafers_start
        if lot.status == LotStatus.PROCESSING:
            tool = m.tools[lot.tool]
            assert lot in tool.lots
    for tool in m.tools.values():
        if tool.state == E10.PRD:
            assert tool.lots
        for lot in tool.lots:
            assert lot.location == tool.location_key


def test_lot_history_and_litho_substages(ran_model):
    m = ran_model
    lot = max(m.lots.values(), key=lambda l: len(l.history))
    detail = m.lot_detail(lot.id)
    assert detail["history"]
    litho = [h for h in detail["history"] if h["op"] == "LITHO"]
    if litho:
        assert set(litho[0]["substages"]) == {"RESIST_COAT", "EXPOSURE", "DEVELOP"}
    times = [(h["t_start"], h["t_end"]) for h in detail["history"]]
    assert all(a <= b for a, b in times)


def test_determinism(small_scenario):
    a, b = FabModel(small_scenario), FabModel(small_scenario)
    a.run_until(86400)
    b.run_until(86400)
    assert a.engine.events_processed == b.engine.events_processed
    assert a.kpis.sample(a.now)["moves_per_day"] == b.kpis.sample(b.now)["moves_per_day"]


def test_operator_commands(small_scenario):
    m = FabModel(small_scenario)
    m.run_until(3600)
    tool_id = next(iter(m.tools))
    m.tool_command(tool_id, "force_down")
    assert m.tools[tool_id].state == E10.UDT
    m.run_until(m.now + 7200)
    assert m.tools[tool_id].state == E10.UDT  # stays down until restored
    m.tool_command(tool_id, "restore")
    assert m.tools[tool_id].state != E10.UDT
    m.set_dispatch_rule("FIFO")
    assert m.dispatcher.rule == "FIFO"
    with pytest.raises(ValueError):
        m.set_dispatch_rule("RANDOM")
    m.set_start_rate(500)
    assert m.lots_per_day == pytest.approx(20)
    lot_id = next(iter(m.lots))
    assert m.lot_command(lot_id, "hot")["priority"] == 1


def test_telemetry_frames(small_scenario):
    m = FabModel(small_scenario)
    m.warmup(0.1)
    m.enable_tracking(True)
    snap = m.snapshot()
    assert snap["type"] == "snapshot" and len(snap["tools"]) == len(m.tools)
    m.advance(1800)
    frame = m.drain_frame()
    assert frame["type"] == "frame"
    assert frame["tools"] or frame["lots"]
    for mv in frame["transports"]:
        assert mv["t"] == sorted(mv["t"])
        assert mv["loaded"], "tracked moves carry their path"
        for a, b in zip(mv["loaded"], mv["loaded"][1:]):
            assert math.dist(a, b) < 500
    empty = m.drain_frame()
    assert not empty["tools"] and not empty["lots"]
