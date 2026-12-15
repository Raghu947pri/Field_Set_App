"""Command-line entry point.

    python -m fabsim serve   [--host 127.0.0.1] [--port 8000] [--speed 600] [--no-warmup] [--db postgresql://...]
    python -m fabsim run     [--days 10] [--json out.json]     headless run, prints daily KPIs
    python -m fabsim plan                                      capacity plan per tool group
    python -m fabsim validate                                  master-data consistency checks
    python -m fabsim render-plan [--out docs/img]              SVG site plan + Fab 1 cleanroom plan
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import time


def _cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    from .api.app import create_app
    from .data_loader import load_scenario
    from .fab.model import FabModel

    overrides = {}
    if args.starts:
        overrides["wafer_starts_per_day"] = args.starts
    model = FabModel(load_scenario(args.scenario, overrides or None))
    recorder = None
    dsn = args.db or os.environ.get("FABSIM_DATABASE_URL")
    if dsn:
        from .persistence.recorder import PostgresRecorder

        recorder = PostgresRecorder(dsn)
    app = create_app(model, warmup=not args.no_warmup, recorder=recorder)
    app.state.runner.speed = args.speed
    print(f"VF-1 fab digital twin: http://{args.host}:{args.port}/  (API docs at /docs)")
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")
    return 0


def _cmd_run(args: argparse.Namespace) -> int:
    from .data_loader import load_scenario
    from .fab.model import FabModel

    overrides = {"wafer_starts_per_day": args.starts} if args.starts else None
    model = FabModel(load_scenario(args.scenario, overrides))
    t0 = time.perf_counter()
    model.warmup(0.0 if args.no_warmup else None)
    print(f"{'day':>4} {'WIP':>5} {'outs/d':>7} {'CT d':>6} {'XF':>5} {'util':>5} {'dieY':>5} {'MW':>6} {'down':>4}")
    for day in range(1, args.days + 1):
        model.run_until(model.now + 86400.0)
        k = model.kpis.latest
        ct = k["cycle_time_days"]
        xf = k["x_factor"]
        dy = k["die_yield"]
        print(f"{day:>4} {k['wip_lots']:>5} {k['fab_outs_per_day']:>7.0f} {ct if ct is not None else float('nan'):>6.2f} "
              f"{xf if xf is not None else float('nan'):>5.2f} {k['utilization']:>5.2f} {dy if dy is not None else float('nan'):>5.3f} "
              f"{k['power_mw'] or 0:>6.1f} {k['tools_down']:>4}")
    print(f"simulated {args.days} days in {time.perf_counter() - t0:.1f} s wall, {model.engine.events_processed} events")
    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump({"kpi": model.kpis.latest, "facility": model.facility.state, "history": model.kpis.history_dict()}, fh, indent=1)
        print(f"wrote {args.json}")
    return 0


def _cmd_plan(args: argparse.Namespace) -> int:
    from .data_loader import load_scenario
    from .fab.model import FabModel

    model = FabModel(load_scenario(args.scenario))
    print(f"{'group':<12} {'tools':>5} {'load h/d':>9} {'avail':>6} {'target':>6} {'exp.util':>8} {'steps':>5}")
    for row in model.capacity_plan():
        print(f"{row['group']:<12} {row['tools']:>5} {row['load_tool_hours_per_day']:>9.1f} {row['availability']:>6.3f} "
              f"{row['target_utilization']:>6.2f} {row['expected_utilization']:>8.3f} {row['steps']:>5}")
    print(f"total tools: {len(model.tools)}   route steps: {len(model.route)}   masks: {len(model.route.mask_layers)}")
    return 0


def _cmd_validate(args: argparse.Namespace) -> int:
    from .data_loader import MasterData, load_scenario
    from .fab.model import FabModel
    from .layout.campus import Campus

    problems = Campus(MasterData().campus).validate()
    model = FabModel(load_scenario(args.scenario))
    if not model.network.strongly_connected_keys():
        problems.append("AMHS rail network is not strongly connected between key nodes")
    stages = {s.stage_n for s in model.route.steps}
    for n in range(1, 19):
        covered = n in stages or (n in (5, 7, 8) and 6 in stages) or (n == 14 and any(s.level for s in model.route.steps))
        if not covered:
            problems.append(f"stage {n} not represented in the route")
    problems += [f"cleanroom: {p}" for p in model.cleanroom.validate()]
    for p in problems:
        print("PROBLEM:", p)
    print("validation", "FAILED" if problems else "passed", f"({len(model.registry)} parameters, provenance {model.registry.summary()})")
    return 1 if problems else 0


def _cmd_render(args: argparse.Namespace) -> int:
    from .render import render_all

    for path in render_all(args.out):
        print("wrote", path)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="fabsim", description="Semiconductor fab mega-factory simulator - simulation core")
    parser.add_argument("--scenario", help="scenario JSON overriding data/scenario.json")
    parser.add_argument("-v", "--verbose", action="store_true")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("serve", help="run the real-time simulation with REST/WebSocket API and web UI")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--speed", type=float, default=600.0, help="simulated seconds per wall-clock second")
    p.add_argument("--starts", type=float, help="wafer starts per day")
    p.add_argument("--no-warmup", action="store_true")
    p.add_argument("--db", help="PostgreSQL DSN (or set FABSIM_DATABASE_URL)")
    p.set_defaults(func=_cmd_serve)
    p = sub.add_parser("run", help="headless run printing daily KPIs")
    p.add_argument("--days", type=int, default=10)
    p.add_argument("--starts", type=float)
    p.add_argument("--no-warmup", action="store_true")
    p.add_argument("--json")
    p.set_defaults(func=_cmd_run)
    p = sub.add_parser("plan", help="print the capacity plan")
    p.set_defaults(func=_cmd_plan)
    p = sub.add_parser("validate", help="check master data consistency")
    p.set_defaults(func=_cmd_validate)
    p = sub.add_parser("render-plan", help="render SVG site plan and fab plan")
    p.add_argument("--out", default="docs/img")
    p.set_defaults(func=_cmd_render)
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
