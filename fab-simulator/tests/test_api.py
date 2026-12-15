"""REST and WebSocket contract tests (simulation loop not auto-started)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from fabsim.api.app import create_app
from fabsim.fab.model import FabModel


@pytest.fixture(scope="module")
def client(small_scenario):
    model = FabModel(small_scenario)
    app = create_app(model, autostart=False, warmup=True, static_dir=None)
    with TestClient(app) as c:
        app.state.runner.control("step", 3600)
        yield c


def test_meta_and_health(client):
    meta = client.get("/api/v1/meta").json()
    assert meta["provenance_summary"]["REAL"] > 0
    assert [m["id"] for m in meta["modes"]] == ["exploration", "manufacturing", "engineering", "operations", "digital_twin"]
    assert client.get("/api/v1/health").json()["status"] == "ok"


def test_layout_contract(client):
    layout = client.get("/api/v1/layout").json()
    assert {"campus", "zones", "tools", "stockers", "rail", "locations"} <= set(layout)
    tool = layout["tools"][0]
    assert {"id", "type", "zone", "x", "y", "z", "sx", "sy", "h", "port"} <= set(tool)
    assert len(layout["rail"]["nodes"]) > 100


def test_process_and_capacity(client):
    proc = client.get("/api/v1/process").json()
    assert len(proc["stages"]) == 18
    assert len(proc["mask_layers"]) == 15
    cap = client.get("/api/v1/capacity").json()
    assert all("tools" in row for row in cap)


def test_equipment_endpoints_and_commands(client):
    tools = client.get("/api/v1/equipment").json()
    tool_id = tools[0]["id"]
    detail = client.get(f"/api/v1/equipment/{tool_id}").json()
    assert detail["equipment_type"]["params"]
    assert client.get("/api/v1/equipment/NOPE").status_code == 404
    res = client.post(f"/api/v1/equipment/{tool_id}/command", json={"action": "force_down"}).json()
    assert res["state"] == "UDT"
    res = client.post(f"/api/v1/equipment/{tool_id}/command", json={"action": "restore"}).json()
    assert res["state"] != "UDT"
    assert client.post(f"/api/v1/equipment/{tool_id}/command", json={"action": "explode"}).status_code == 400


def test_lots_kpi_facility_alarms(client):
    lots = client.get("/api/v1/lots?limit=5").json()
    assert lots and len(lots) <= 5
    detail = client.get(f"/api/v1/lots/{lots[0]['id']}").json()
    assert detail["steps_total"] > 100
    kpi = client.get("/api/v1/kpi").json()
    assert "fab_outs_per_day" in kpi
    hist = client.get("/api/v1/kpi/history?metrics=wip_lots,power_mw").json()
    assert set(hist) == {"wip_lots", "power_mw"}
    fac = client.get("/api/v1/facility").json()
    assert fac["electrical"]["total_mw"] > 0
    assert "active" in client.get("/api/v1/alarms").json()
    params = client.get("/api/v1/parameters?provenance=REAL").json()
    assert params and all(p["provenance"] == "REAL" for p in params)


def test_sim_and_mes_control(client):
    status = client.post("/api/v1/sim/control", json={"action": "speed", "value": 1200}).json()
    assert status["speed"] == 1200
    assert client.post("/api/v1/sim/control", json={"action": "warp"}).status_code == 400
    assert client.post("/api/v1/mes/dispatch-rule", json={"rule": "EDD"}).json()["dispatch_rule"] == "EDD"
    assert client.post("/api/v1/mes/start-rate", json={"wafers_per_day": 800}).json()["wafer_starts_per_day"] == 800


def test_websocket_snapshot(client):
    with client.websocket_connect("/ws/telemetry") as ws:
        snap = ws.receive_json()
        assert snap["type"] == "snapshot"
        assert snap["tools"] and "kpi" in snap and "facility" in snap


def test_cleanroom_endpoints(client):
    arch = client.get("/api/v1/cleanroom/architecture").json()
    assert {"ffu_strips", "chases", "dcc", "subfab_boxes", "mains", "sensors", "spaces", "doors", "zones"} <= set(arch)
    state = client.get("/api/v1/cleanroom").json()
    assert {"zones", "air_path", "spaces", "links", "humidity", "personnel"} <= set(state)
    assert client.get("/api/v1/cleanroom/certification/Z_WET").status_code == 404
    res = client.post("/api/v1/cleanroom/certification", json={"zone": "Z_WET", "state": "operational"}).json()
    assert res["locations_sampled"] >= res["locations_required"] and isinstance(res["pass"], bool)
    assert client.get("/api/v1/cleanroom/certification/Z_WET").json()["zone"] == "Z_WET"
    assert "Z_WET" in client.get("/api/v1/cleanroom/certification").json()
    assert client.post("/api/v1/cleanroom/certification", json={"zone": "NOPE"}).status_code == 404
    assert client.post("/api/v1/cleanroom/certification", json={"zone": "Z_WET", "state": "as_built"}).status_code == 400
    cmd = client.post("/api/v1/cleanroom/command", json={"action": "hold_door", "target": "D_LOBBY_OUT", "minutes": 5}).json()
    assert cmd["ok"] and cmd["active"][0]["target"] == "D_LOBBY_OUT"
    assert client.post("/api/v1/cleanroom/command", json={"action": "clear"}).json()["active"] == []
    assert client.post("/api/v1/cleanroom/command", json={"action": "melt", "target": "Z_WET"}).status_code == 400
