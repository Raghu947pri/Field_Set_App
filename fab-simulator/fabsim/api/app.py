"""FastAPI application: REST endpoints (OpenAPI at /docs) and the WebSocket
telemetry stream consumed by the web client and, later, the Unreal client.

All handlers that touch the model are ``async`` so they run on the event-loop
thread that also drives the simulation (no locking needed).
Contract: docs/08_api_and_telemetry_contract.md.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .. import TELEMETRY_SCHEMA_VERSION, __version__
from ..fab.dispatch import RULES
from ..fab.model import FabModel
from ..provenance import Provenance
from ..runtime.runner import SimulationRunner

log = logging.getLogger("fabsim.api")

DEFAULT_WEB_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"

MODES = [
    {"id": "exploration", "name": "Exploration", "description": "Explore the complete campus, buildings and cleanrooms."},
    {"id": "manufacturing", "name": "Manufacturing", "description": "Follow wafers and lots through the 18 process stages."},
    {"id": "engineering", "name": "Engineering", "description": "Inspect equipment, process parameters and utility systems."},
    {"id": "operations", "name": "Factory Operations", "description": "Manage dispatching, start rate, maintenance and bottlenecks."},
    {"id": "digital_twin", "name": "Digital Twin", "description": "Monitor live KPIs, utilities and alarms across the facility."},
]

PROVENANCE_LEGEND = {
    Provenance.REAL.value: "Published physical constants, standards or peer-reviewed model parameters (cited).",
    Provenance.ESTIMATED.value: "Engineering estimate consistent with public information; to be calibrated.",
    Provenance.SIMPLIFIED.value: "Modelling assumption or simplification.",
    Provenance.FICTIONAL.value: "Invented demonstration data (site, products, prices).",
}


class SimControl(BaseModel):
    action: str
    value: float | None = None


class ToolCommand(BaseModel):
    action: str


class LotCommand(BaseModel):
    action: str


class DispatchRule(BaseModel):
    rule: str


class StartRate(BaseModel):
    wafers_per_day: float


class CertificationRequest(BaseModel):
    zone: str
    state: str = "operational"


class CleanroomCommand(BaseModel):
    action: str
    target: str = ""
    minutes: float = 30.0
    value: float | None = None


def create_app(model: FabModel | None = None, runner: SimulationRunner | None = None, *, autostart: bool = True,
               warmup: bool = True, static_dir: Path | None = None, recorder: Any = None) -> FastAPI:
    model = model or FabModel()
    tel = model.scenario.get("telemetry", {})
    runner = runner or SimulationRunner(model, frame_hz=float(tel.get("frame_hz", 4)), speed=float(tel.get("default_speed", 600)),
                                        max_speed=float(tel.get("max_speed", 7200)),
                                        max_paths_per_frame=int(tel.get("max_transport_paths_per_frame", 400)))
    layout_cache: dict[str, Any] = {}
    arch_cache: dict[str, Any] = {}

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI):
        runner.prepare(warmup=warmup)
        if recorder is not None:
            recorder.start(model)
            runner.frame_listeners.append(recorder.on_frame)
        if autostart:
            await runner.start()
        yield
        await runner.stop()
        if recorder is not None:
            recorder.stop()

    app = FastAPI(title="VF-1 Semiconductor Fab Digital Twin API", version=__version__, lifespan=lifespan,
                  description="Simulation core of the fab mega-factory simulator. Data provenance classes: "
                              + "; ".join(f"{k}: {v}" for k, v in PROVENANCE_LEGEND.items()))
    origins = os.environ.get("FABSIM_CORS_ORIGINS", "*").split(",")
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["*"], allow_headers=["*"])
    app.state.model = model
    app.state.runner = runner

    def not_found(kind: str, key: str) -> HTTPException:
        return HTTPException(status_code=404, detail=f"{kind} '{key}' not found")

    # ---- meta ---------------------------------------------------------------
    @app.get("/api/v1/health")
    async def health() -> dict[str, Any]:
        return {"status": "ok", "version": __version__, "sim_time": round(model.now, 2), "datetime": model.clock.iso(model.now)}

    @app.get("/api/v1/meta")
    async def meta() -> dict[str, Any]:
        return {
            "version": __version__,
            "telemetry_schema": TELEMETRY_SCHEMA_VERSION,
            "scenario": {k: v for k, v in model.scenario.items() if not k.startswith("_")},
            "site": model.campus.site["name"],
            "epoch_utc": model.scenario["epoch_utc"],
            "modes": MODES,
            "dispatch_rules": list(RULES),
            "provenance_legend": PROVENANCE_LEGEND,
            "provenance_summary": model.registry.summary(),
            "tools": len(model.tools),
            "route_steps": len(model.route),
            "mask_layers": len(model.route.mask_layers),
        }

    @app.get("/api/v1/layout")
    async def layout() -> JSONResponse:
        if "body" not in layout_cache:
            layout_cache["body"] = json.dumps(model.layout(), separators=(",", ":"))
        return JSONResponse(content=json.loads(layout_cache["body"]))

    @app.get("/api/v1/process")
    async def process() -> dict[str, Any]:
        return model.process_description()

    @app.get("/api/v1/capacity")
    async def capacity() -> list[dict[str, Any]]:
        return model.capacity_plan()

    @app.get("/api/v1/parameters")
    async def parameters(prefix: str = "", provenance: str | None = None) -> list[dict[str, Any]]:
        items = model.registry.as_list(prefix)
        if provenance:
            items = [i for i in items if i["provenance"] == provenance.upper()]
        return items

    @app.get("/api/v1/references")
    async def references() -> dict[str, Any]:
        return model.data.references

    # ---- equipment ------------------------------------------------------------
    @app.get("/api/v1/equipment")
    async def equipment(group: str | None = None, state: str | None = None) -> list[dict[str, Any]]:
        out = []
        for tool in model.tools.values():
            if group and tool.group != group:
                continue
            if state and tool.state.value != state.upper():
                continue
            out.append({"id": tool.id, "type": tool.group, "zone": tool.zone, "building": tool.building,
                        "state": tool.state.value, "substate": tool.substate, "lots": [l.id for l in tool.lots],
                        "e10": tool.e10_fractions(model.now)})
        return out

    @app.get("/api/v1/equipment-types")
    async def equipment_types() -> list[dict[str, Any]]:
        return [et.to_dict() for et in model.catalog]

    @app.get("/api/v1/equipment/{tool_id}")
    async def equipment_detail(tool_id: str) -> dict[str, Any]:
        if tool_id not in model.tools:
            raise not_found("tool", tool_id)
        return model.tool_detail(tool_id)

    @app.post("/api/v1/equipment/{tool_id}/command")
    async def equipment_command(tool_id: str, cmd: ToolCommand) -> dict[str, Any]:
        if tool_id not in model.tools:
            raise not_found("tool", tool_id)
        try:
            return model.tool_command(tool_id, cmd.action)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    # ---- lots -----------------------------------------------------------------------
    @app.get("/api/v1/lots")
    async def lots(status: str | None = None, product: str | None = None, limit: int = Query(500, le=5000)) -> list[dict[str, Any]]:
        rows = []
        for lot in model.lots.values():
            if status and lot.status.value != status.upper():
                continue
            if product and lot.product["id"] != product:
                continue
            step = model.route[lot.step]
            rows.append({"id": lot.id, "product": lot.product["id"], "status": lot.status.value, "step": lot.step,
                         "step_name": step.name, "stage": step.stage_n, "location": lot.location, "wafers": lot.wafers,
                         "priority": lot.priority, "packaging": lot.packaging})
            if len(rows) >= limit:
                break
        return rows

    @app.get("/api/v1/lots/{lot_id}")
    async def lot_detail(lot_id: str) -> dict[str, Any]:
        try:
            return model.lot_detail(lot_id)
        except KeyError as exc:
            raise not_found("lot", lot_id) from exc

    @app.post("/api/v1/lots/{lot_id}/command")
    async def lot_command(lot_id: str, cmd: LotCommand) -> dict[str, Any]:
        if lot_id not in model.lots:
            raise not_found("lot", lot_id)
        try:
            return model.lot_command(lot_id, cmd.action)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    # ---- KPIs, facility, quality, alarms ----------------------------------------
    @app.get("/api/v1/kpi")
    async def kpi() -> dict[str, Any]:
        return model.kpis.latest

    @app.get("/api/v1/kpi/history")
    async def kpi_history(metrics: str | None = None, points: int = Query(600, ge=10, le=3000)) -> dict[str, Any]:
        names = [m for m in metrics.split(",") if m] if metrics else None
        return model.kpis.history_dict(names, points)

    @app.get("/api/v1/facility")
    async def facility() -> dict[str, Any]:
        return model.facility.state

    # ---- cleanroom (Phase 2) -------------------------------------------------------
    @app.get("/api/v1/cleanroom/architecture")
    async def cleanroom_architecture() -> JSONResponse:
        if "body" not in arch_cache:
            arch_cache["body"] = json.dumps(model.cleanroom_architecture(), separators=(",", ":"))
        return JSONResponse(content=json.loads(arch_cache["body"]))

    @app.get("/api/v1/cleanroom")
    async def cleanroom_state() -> dict[str, Any]:
        return {"zones": model.facility.state.get("cleanroom", []), **model.cleanroom.state}

    @app.get("/api/v1/cleanroom/certification")
    async def certifications() -> dict[str, Any]:
        return {zid: {k: v for k, v in c.items() if k != "locations"} for zid, c in model.cleanroom.certifications.items()}

    @app.get("/api/v1/cleanroom/certification/{zone_id}")
    async def certification_detail(zone_id: str) -> dict[str, Any]:
        result = model.cleanroom.certifications.get(zone_id)
        if result is None:
            raise not_found("certification of zone", zone_id)
        return result

    @app.post("/api/v1/cleanroom/certification")
    async def certify(body: CertificationRequest) -> dict[str, Any]:
        try:
            return model.certify_cleanroom(body.zone, body.state)
        except KeyError as exc:
            raise not_found("zone", body.zone) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/v1/cleanroom/command")
    async def cleanroom_command(body: CleanroomCommand) -> dict[str, Any]:
        try:
            return model.cleanroom_command(body.action, body.target, body.minutes, body.value)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/v1/alarms")
    async def alarms(recent: int = Query(100, le=2000)) -> dict[str, Any]:
        return {"active": model.alarms.active_list(), "recent": model.alarms.recent(recent), "counts": model.alarms.counts}

    @app.get("/api/v1/spc")
    async def spc() -> list[dict[str, Any]]:
        return [{"recipe": r, **c.to_dict(max_points=0)} for r, c in sorted(model.quality.charts.items())]

    @app.get("/api/v1/spc/{recipe}")
    async def spc_chart(recipe: str) -> dict[str, Any]:
        chart = model.quality.charts.get(recipe)
        if chart is None:
            raise not_found("SPC chart", recipe)
        return {"recipe": recipe, **chart.to_dict()}

    # ---- simulation & MES control ----------------------------------------------
    @app.get("/api/v1/sim")
    async def sim_status() -> dict[str, Any]:
        return runner.status()

    @app.post("/api/v1/sim/control")
    async def sim_control(ctrl: SimControl) -> dict[str, Any]:
        try:
            return runner.control(ctrl.action, ctrl.value)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/v1/mes/dispatch-rule")
    async def dispatch_rule(body: DispatchRule) -> dict[str, Any]:
        try:
            model.set_dispatch_rule(body.rule)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"dispatch_rule": model.dispatcher.rule}

    @app.post("/api/v1/mes/start-rate")
    async def start_rate(body: StartRate) -> dict[str, Any]:
        try:
            model.set_start_rate(body.wafers_per_day)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"wafer_starts_per_day": model.wafer_starts_per_day}

    # ---- telemetry ----------------------------------------------------------------
    @app.get("/api/v1/snapshot")
    async def snapshot() -> dict[str, Any]:
        return runner.snapshot()

    @app.websocket("/ws/telemetry")
    async def telemetry(ws: WebSocket) -> None:
        await ws.accept()
        sub = runner.subscribe()
        try:
            await ws.send_text(json.dumps(runner.snapshot(), separators=(",", ":")))
            while True:
                if sub.needs_resync:
                    sub.needs_resync = False
                    await ws.send_text(json.dumps(runner.snapshot(), separators=(",", ":")))
                try:
                    frame = await asyncio.wait_for(sub.queue.get(), timeout=5.0)
                except asyncio.TimeoutError:
                    await ws.send_text(json.dumps({"type": "heartbeat", "sim_time": model.now}))
                    continue
                await ws.send_text(json.dumps(frame, separators=(",", ":")))
        except WebSocketDisconnect:
            pass
        except Exception:  # pragma: no cover - network errors
            log.exception("telemetry socket error")
        finally:
            runner.unsubscribe(sub)

    web_dir = static_dir or Path(os.environ.get("FABSIM_WEB_DIST", DEFAULT_WEB_DIST))
    if web_dir.is_dir() and (web_dir / "index.html").exists():
        app.mount("/", StaticFiles(directory=web_dir, html=True), name="web")
    else:
        @app.get("/")
        async def root() -> dict[str, Any]:
            return {"message": "fabsim API running. Build the web client (web/: npm install && npm run build) to serve the 3D UI here.",
                    "docs": "/docs", "api": "/api/v1/meta"}

    return app
