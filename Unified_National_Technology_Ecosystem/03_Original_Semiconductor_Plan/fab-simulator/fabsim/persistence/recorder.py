"""Writes master data and the telemetry stream to PostgreSQL.

The recorder listens to runner frames on the event-loop thread, converts them
into rows and hands them to a background writer thread through a bounded queue
(the simulation never waits on the database; if the queue overflows, rows are
dropped and counted). Requires ``psycopg`` (``pip install psycopg[binary]``).
"""

from __future__ import annotations

import logging
import os
import queue
import threading
from datetime import timedelta
from pathlib import Path
from typing import Any

log = logging.getLogger("fabsim.recorder")

SCHEMA_SQL = Path(os.environ.get("FABSIM_SCHEMA_SQL", Path(__file__).resolve().parents[2] / "db" / "schema.sql"))

INSERTS = {
    "kpi": ("INSERT INTO fab.kpi_sample (run_id, sim_time, sim_ts, wip_lots, fab_outs_per_day, moves_per_day, cycle_time_days,"
            " utilization, die_yield, power_mw, payload) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING"),
    "facility": ("INSERT INTO fab.facility_sample (run_id, sim_time, sim_ts, payload) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING"),
    "tool": "INSERT INTO fab.tool_state_event (run_id, sim_time, tool_id, state, substate) VALUES (%s,%s,%s,%s,%s)",
    "lot": ("INSERT INTO fab.lot_event (run_id, sim_time, lot_id, product_id, step, status, location, wafers)"
            " VALUES (%s,%s,%s,%s,%s,%s,%s,%s)"),
    "move": ("INSERT INTO fab.transport_move (run_id, move_id, kind, vehicle, lot_id, src, dst, t_assign, t_done)"
             " VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING"),
    "alarm": ("INSERT INTO fab.alarm (run_id, alarm_id, sim_time, severity, category, source, message)"
              " VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING"),
}


class PostgresRecorder:
    def __init__(self, dsn: str, flush_interval_s: float = 2.0, max_queue: int = 200_000, init_schema: bool = True) -> None:
        self.dsn = dsn
        self.flush_interval_s = flush_interval_s
        self.init_schema = init_schema
        self.rows: queue.Queue[tuple[str, tuple[Any, ...]]] = queue.Queue(maxsize=max_queue)
        self.dropped = 0
        self.written = 0
        self.run_id: int | None = None
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._model: Any = None

    # ---- lifecycle ---------------------------------------------------------
    def start(self, model: Any) -> None:
        import psycopg
        from psycopg.types.json import Jsonb

        self._model = model
        self._Jsonb = Jsonb
        with psycopg.connect(self.dsn, autocommit=True) as conn:
            if self.init_schema:
                conn.execute(SCHEMA_SQL.read_text(encoding="utf-8"))
            self._write_master_data(conn, model)
            row = conn.execute("INSERT INTO fab.sim_run (version, epoch_utc, scenario) VALUES (%s, %s, %s) RETURNING id",
                               (_version(), model.clock.epoch, Jsonb(model.scenario))).fetchone()
            self.run_id = int(row[0])
        self._thread = threading.Thread(target=self._writer, name="fabsim-recorder", daemon=True)
        self._thread.start()
        log.info("recording to PostgreSQL run_id=%s", self.run_id)

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=10)

    # ---- master data -------------------------------------------------------
    def _write_master_data(self, conn: Any, model: Any) -> None:
        Jsonb = self._Jsonb
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO fab.building VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,"
                " category=EXCLUDED.category, x0=EXCLUDED.x0, y0=EXCLUDED.y0, x1=EXCLUDED.x1, y1=EXCLUDED.y1,"
                " height_m=EXCLUDED.height_m, description=EXCLUDED.description",
                [(b.id, b.name, b.category, *b.rect, b.height_m, b.description) for b in model.campus.buildings.values()])
            cur.executemany(
                "INSERT INTO fab.zone VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,"
                " iso_class=EXCLUDED.iso_class, tool_groups=EXCLUDED.tool_groups",
                [(z["id"], z["building"], z["name"], z["iso_class"], *z["rect"], z["groups"]) for z in model.layout()["zones"]])
            cur.executemany(
                "INSERT INTO fab.equipment_type VALUES (%s,%s,%s,%s,%s) ON CONFLICT (id) DO UPDATE SET spec=EXCLUDED.spec",
                [(et.id, et.name, et.category, et.time_model, Jsonb(et.to_dict())) for et in model.catalog])
            cur.executemany(
                "INSERT INTO fab.tool VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (id) DO UPDATE SET type_id=EXCLUDED.type_id,"
                " zone_id=EXCLUDED.zone_id, x=EXCLUDED.x, y=EXCLUDED.y, z=EXCLUDED.z",
                [(t.id, t.group, t.zone, t.placement.x, t.placement.y, t.placement.z, t.placement.sx, t.placement.sy,
                  t.placement.h) for t in model.tools.values()])
            cur.executemany(
                "INSERT INTO fab.product VALUES (%s,%s,%s,%s) ON CONFLICT (id) DO UPDATE SET spec=EXCLUDED.spec",
                [(p["id"], p["name"], p["die_area_cm2"], Jsonb(p)) for p in model.products.values()])
            cur.executemany(
                "INSERT INTO fab.route_step VALUES (%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (route_id, idx) DO UPDATE SET spec=EXCLUDED.spec",
                [(model.route.route_id, s.index, s.stage_n, s.op, s.group, s.recipe, s.name, Jsonb(s.to_dict()))
                 for s in model.route.steps])
            cur.executemany(
                "INSERT INTO fab.parameter VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT (path) DO UPDATE SET value=EXCLUDED.value,"
                " unit=EXCLUDED.unit, provenance=EXCLUDED.provenance, source=EXCLUDED.source, note=EXCLUDED.note",
                [(path, Jsonb(p.value), p.unit, p.provenance.value, p.source, p.note) for path, p in model.registry])

    # ---- frame ingestion (event-loop thread) -----------------------------------
    def _put(self, table: str, row: tuple[Any, ...]) -> None:
        try:
            self.rows.put_nowait((table, row))
        except queue.Full:
            self.dropped += 1

    def on_frame(self, frame: dict[str, Any]) -> None:
        if self.run_id is None:
            return
        run = self.run_id
        t = frame["sim_time"]
        Jsonb = self._Jsonb
        for tool_id, state, substate, _lots in frame.get("tools", []):
            self._put("tool", (run, t, tool_id, state, substate))
        for lot_id, product, step, status, location, wafers, _prio in frame.get("lots", []):
            self._put("lot", (run, t, lot_id, product, step, status, location, wafers))
        for mv in frame.get("transports", []):
            self._put("move", (run, mv["id"], mv["kind"], mv["veh"], mv["lot"], mv["src"], mv["dst"], mv["t"][0], mv["t"][4]))
        for alarm in frame.get("alarms", []):
            self._put("alarm", (run, alarm["id"], alarm["t"], alarm["severity"], alarm["category"], alarm["source"], alarm["message"]))
        epoch = self._model.clock.epoch
        kpi = frame.get("kpi")
        if kpi:
            ts = epoch + timedelta(seconds=kpi["t"])
            self._put("kpi", (run, kpi["t"], ts, kpi.get("wip_lots"), kpi.get("fab_outs_per_day"), kpi.get("moves_per_day"),
                              kpi.get("cycle_time_days"), kpi.get("utilization"), kpi.get("die_yield"), kpi.get("power_mw"), Jsonb(kpi)))
        fac = frame.get("facility")
        if fac:
            self._put("facility", (run, fac["t"], epoch + timedelta(seconds=fac["t"]), Jsonb(fac)))

    # ---- writer thread ---------------------------------------------------------------
    def _writer(self) -> None:
        import psycopg

        with psycopg.connect(self.dsn, autocommit=False) as conn:
            while not self._stop.is_set() or not self.rows.empty():
                self._stop.wait(self.flush_interval_s)
                batch: dict[str, list[tuple[Any, ...]]] = {}
                while True:
                    try:
                        table, row = self.rows.get_nowait()
                    except queue.Empty:
                        break
                    batch.setdefault(table, []).append(row)
                if not batch:
                    continue
                try:
                    with conn.cursor() as cur:
                        for table, rows in batch.items():
                            cur.executemany(INSERTS[table], rows)
                            self.written += len(rows)
                    conn.commit()
                except Exception:  # pragma: no cover - keep simulating even if the DB hiccups
                    conn.rollback()
                    log.exception("PostgreSQL write failed; batch dropped")

    def flush(self, timeout_s: float = 10.0) -> None:
        """Block until the queue is drained (used by tests and the CLI)."""
        import time

        deadline = time.monotonic() + timeout_s
        while not self.rows.empty() and time.monotonic() < deadline:
            time.sleep(0.05)
        time.sleep(self.flush_interval_s + 0.2)


def _version() -> str:
    from .. import __version__

    return __version__
