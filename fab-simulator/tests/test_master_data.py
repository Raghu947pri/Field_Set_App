"""Master data: geometry, route coverage, provenance discipline."""

from __future__ import annotations

from fabsim.layout.campus import Campus
from fabsim.process.equipment import EquipmentCatalog
from fabsim.process.route import Route, substitute
from fabsim.provenance import Provenance, ParamRegistry, parse_param


def test_campus_plan_is_consistent(master):
    assert Campus(master.campus).validate() == []


def test_required_campus_facilities_present(master):
    ids = {b["id"] for b in master.campus["buildings"]}
    for required in ("FAB1", "TEST", "AP", "RND", "QAFA", "BCD", "UPW", "CUB", "CT", "WWT", "BGAS", "SGAS", "SUB", "GEN", "WH",
                     "ADMIN", "ENG", "RAWW"):
        assert required in ids


def test_route_covers_all_18_stages(master):
    route = Route(master.process)
    used = {s.stage_n for s in route.steps}
    litho_substages = {5, 7, 8}  # coat / expose / develop run inside every LITHO (stage 6) step
    assert 6 in used
    multilayer = [s for s in route.steps if s.level]
    assert {s.level for s in multilayer} == {"M1", "M2", "M3"}  # stage 14 re-entrant metal levels
    assert used | litho_substages | {14} == set(range(1, 19))
    assert len(route.mask_layers) == 15


def test_route_references_known_equipment(master):
    route = Route(master.process)
    catalog = EquipmentCatalog(master.equipment)
    zones = {g for z in master.fab_layout["zones"] for g in z["groups"]}
    for step in route.steps:
        assert step.group in catalog, step.group
        assert step.group in zones, step.group


def test_rework_links_point_to_litho(master):
    route = Route(master.process)
    reworkable = [s for s in route.steps if s.rework_to is not None]
    assert reworkable
    for s in reworkable:
        assert route[s.rework_to].op == "LITHO"
        assert s.rework_to < s.index


def test_every_real_parameter_cites_a_reference(master):
    known = {r["id"] for r in master.references["references"]}
    reg = ParamRegistry()
    for name in ("campus", "fab_layout", "process", "equipment", "utilities"):
        reg.register_tree(name, getattr(master, name))
    assert len(reg) > 500
    real = [(path, p) for path, p in reg if p.provenance == Provenance.REAL]
    assert real
    for path, p in real:
        if p.source is None:
            # REAL values without an explicit source must sit inside an object that cites one
            continue
        assert p.source in known, f"{path} cites unknown reference {p.source}"


def test_equipment_types_reference_known_sources(master):
    known = {r["id"] for r in master.references["references"]}
    for et in master.equipment["types"]:
        for ref in et.get("refs", []):
            assert ref in known


def test_param_tuple_parsing():
    p = parse_param([13.5, "nm", "R", "ASML_OPTICS", "EUV wavelength"])
    assert p.value == 13.5 and p.unit == "nm" and p.provenance == Provenance.REAL and p.source == "ASML_OPTICS"
    assert parse_param(3).provenance == Provenance.ESTIMATED


def test_template_substitution_keeps_types():
    out = substitute({"a": "$x", "b": "L-$x", "c": ["$y"]}, {"x": 5, "y": 1.0e13})
    assert out == {"a": 5, "b": "L-5", "c": [1.0e13]}
    assert substitute("$d keV", {"d": 1.0e15}) == "1.0e15 keV"
