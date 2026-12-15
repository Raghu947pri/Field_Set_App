"""PostgreSQL recorder integration test.

Runs only when FABSIM_TEST_DATABASE_URL points at a disposable PostgreSQL
database (the test creates/updates the ``fab`` schema), e.g.
    FABSIM_TEST_DATABASE_URL=postgresql://postgres@localhost:5432/fabsim_test pytest
"""

from __future__ import annotations

import os

import pytest

from fabsim.fab.model import FabModel

DSN = os.environ.get("FABSIM_TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DSN, reason="FABSIM_TEST_DATABASE_URL not set")


def test_recorder_writes_master_data_and_telemetry(small_scenario):
    psycopg = pytest.importorskip("psycopg")
    from fabsim.persistence.recorder import PostgresRecorder

    model = FabModel(small_scenario)
    model.warmup(0.1)
    model.enable_tracking(True)
    rec = PostgresRecorder(DSN, flush_interval_s=0.2)
    rec.start(model)
    try:
        for _ in range(24):
            model.advance(900)
            rec.on_frame(model.drain_frame())
        rec.flush()
    finally:
        rec.stop()
    with psycopg.connect(DSN) as conn:
        n_tools = conn.execute("SELECT count(*) FROM fab.tool").fetchone()[0]
        n_steps = conn.execute("SELECT count(*) FROM fab.route_step").fetchone()[0]
        real = conn.execute("SELECT count(*) FROM fab.parameter WHERE provenance = 'REAL'").fetchone()[0]
        events = conn.execute("SELECT count(*) FROM fab.tool_state_event WHERE run_id = %s", (rec.run_id,)).fetchone()[0]
        lots = conn.execute("SELECT count(*) FROM fab.lot_event WHERE run_id = %s", (rec.run_id,)).fetchone()[0]
        kpis = conn.execute("SELECT count(*) FROM fab.kpi_sample WHERE run_id = %s", (rec.run_id,)).fetchone()[0]
    assert n_tools >= len(model.tools)
    assert n_steps == len(model.route)
    assert real > 0
    assert events > 0 and lots > 0 and kpis > 0
    assert rec.dropped == 0
