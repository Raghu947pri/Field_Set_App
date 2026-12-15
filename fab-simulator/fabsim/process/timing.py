"""Physics-based processing-time models per equipment time_model.

Every function returns a dict with a 'total' (seconds) plus a breakdown, so the
UI can explain *why* a step takes as long as it does (e.g. Deal-Grove oxidation
time inside a furnace cycle, implant time from beam current and dose).
"""

from __future__ import annotations

import math
from typing import Any

from ..physics import cmp as cmp_model
from ..physics import implant as implant_model
from ..physics import lithography, oxidation, thermal, vacuum
from ..physics.yield_models import gross_dies_per_wafer
from .equipment import EquipmentType
from .route import RouteStep

WAFER_DIAMETER_MM = 300.0
WAFER_AREA_CM2 = implant_model.wafer_area_cm2(WAFER_DIAMETER_MM)
EDGE_EXCLUSION_MM = 3.0
WAFER_HANDLING_METRO_S = 30.0


def _loadlock_s(et: EquipmentType) -> float:
    vol = et.p("loadlock_volume_l")
    if not vol:
        return 0.0
    return vacuum.pumpdown_time_s(vol, et.p("pump_speed_l_s", 15.0), 760.0, et.p("loadlock_base_torr", 0.1))


def _chamber_parallel(n_wafers: int, chambers: int, per_wafer_s: float) -> float:
    return math.ceil(n_wafers / max(chambers, 1)) * per_wafer_s


def gross_dies(product: dict[str, Any]) -> int:
    return gross_dies_per_wafer(WAFER_DIAMETER_MM, product["die_area_cm2"] * 100.0, EDGE_EXCLUSION_MM)


def street_length_mm(product: dict[str, Any]) -> float:
    """Total dicing street length per wafer: lines spaced at the die pitch across a
    disc of radius R sum to about pi R^2 / pitch per direction (two directions)."""
    pitch_mm = math.sqrt(product["die_area_cm2"] * 100.0)
    radius = WAFER_DIAMETER_MM / 2.0
    return 2.0 * math.pi * radius * radius / pitch_mm


def step_time(
    et: EquipmentType,
    step: RouteStep,
    n_wafers: int,
    product: dict[str, Any] | None = None,
    units: int = 0,
) -> dict[str, Any]:
    model = et.time_model
    overhead = float(et.p("lot_overhead_s", 0.0))
    if model == "per_wafer":
        work = n_wafers * et.p("wafer_s")
        return {"total": overhead + work, "lot_overhead": overhead, "wafers": work}

    if model == "furnace":
        temp = float(step.p("temperature_c", 900.0))
        detail: dict[str, Any] = {}
        if step.op == "OXIDATION":
            ambient = step.p("ambient", "dry")
            target_um = float(step.p("target_nm", 10.0)) / 1000.0
            hours = oxidation.time_h_for_thickness(target_um, ambient, temp, str(et.p("crystal_orientation", "100")))
            process_s = hours * 3600.0
            b, ba = oxidation.rate_constants(ambient, temp, str(et.p("crystal_orientation", "100")))
            detail = {"model": "Deal-Grove", "ambient": ambient, "target_nm": target_um * 1000, "B_um2_per_h": b, "B_over_A_um_per_h": ba}
        elif step.op == "DEPOSITION":
            rate = float(et.p("dep_rate_nm_per_min", 3.0))
            process_s = float(step.p("thickness_nm", 50.0)) / rate * 60.0
            detail = {"model": "thickness / rate", "rate_nm_per_min": rate}
        else:
            process_s = float(step.p("anneal_min", 30.0)) * 60.0
            detail = {"model": "isothermal anneal"}
        parts = thermal.furnace_cycle_s(
            temp, et.p("standby_c", 600.0), et.p("ramp_up_c_per_min", 10.0), et.p("ramp_down_c_per_min", 4.0),
            process_s, et.p("load_unload_s", 2400.0), et.p("stabilize_s", 900.0), et.p("purge_s", 600.0))
        parts.update(detail)
        parts["temperature_c"] = temp
        return parts

    if model in ("deposition", "ald", "etch"):
        if model == "deposition":
            rate = float(et.p("rate_nm_per_min"))
            proc = float(step.p("thickness_nm", 100.0)) / rate * 60.0
            detail = {"rate_nm_per_min": rate}
        elif model == "ald":
            cycles = math.ceil(float(step.p("thickness_nm", 2.0)) / et.p("gpc_nm"))
            proc = cycles * et.p("cycle_s")
            detail = {"cycles": cycles, "gpc_nm": et.p("gpc_nm")}
        else:
            rate = float(et.p("etch_rate_nm_per_min"))
            proc = float(step.p("depth_nm", 100.0)) / rate * 60.0 * (1.0 + et.p("over_etch_frac", 0.2))
            detail = {"etch_rate_nm_per_min": rate, "over_etch_frac": et.p("over_etch_frac", 0.2)}
        per_chamber = proc + et.p("wafer_overhead_s", 45.0)
        loadlock = _loadlock_s(et)
        work = _chamber_parallel(n_wafers, et.chambers, per_chamber)
        return {"total": overhead + loadlock + work, "lot_overhead": overhead, "loadlock_pumpdown": loadlock,
                "process_per_wafer": proc, "wafers": work, **detail}

    if model == "litho_cell":
        wafer_s = lithography.wafer_time_s(et.p("scanner_wph"))
        latency = et.p("pipeline_latency_s", 600.0)
        exposure = n_wafers * wafer_s
        cd = lithography.rayleigh_resolution_nm(et.p("k1"), et.p("wavelength_nm"), et.p("na"))
        dof = lithography.depth_of_focus_nm(et.p("k2", 0.5), et.p("wavelength_nm"), et.p("na"))
        return {"total": overhead + latency + exposure, "lot_overhead": overhead, "coat": latency * 0.55,
                "expose": exposure, "develop": latency * 0.45, "wafer_time_s": wafer_s,
                "resolution_nm": cd, "depth_of_focus_nm": dof}

    if model == "implant":
        dose = float(step.p("dose_cm2", 1e15))
        t_imp = implant_model.implant_time_s(dose, WAFER_AREA_CM2, et.p("beam_current_ma") / 1000.0,
                                             int(et.p("charge_state", 1)), et.p("scan_efficiency", 0.6))
        per_wafer = t_imp + et.p("wafer_exchange_s", 10.0)
        return {"total": overhead + n_wafers * per_wafer, "lot_overhead": overhead, "implant_s_per_wafer": t_imp,
                "wafers": n_wafers * per_wafer, "dose_cm2": dose, "beam_current_ma": et.p("beam_current_ma")}

    if model == "rtp":
        cycle = thermal.rtp_cycle_s(float(step.p("peak_c", 1000.0)), et.p("preheat_c", 400.0), et.p("ramp_up_c_per_s"),
                                    et.p("cool_c_per_s"), float(step.p("soak_s", 1.0)), et.p("handling_s", 40.0))
        work = _chamber_parallel(n_wafers, et.chambers, cycle)
        return {"total": overhead + work, "lot_overhead": overhead, "cycle_per_wafer": cycle, "wafers": work}

    if model == "cmp":
        pressure_pa = et.p("pressure_kpa") * 1000.0
        polish = cmp_model.polish_time_s(float(step.p("removal_nm", 300.0)), et.p("kp_per_pa"), pressure_pa, et.p("velocity_mps"))
        platens = max(int(et.p("platens", 1)), 1)
        cycle = polish / platens + et.p("handling_s", 40.0)
        work = n_wafers * cycle + polish
        return {"total": overhead + work, "lot_overhead": overhead, "polish_s": polish,
                "removal_rate_nm_per_min": cmp_model.preston_rate_nm_per_min(et.p("kp_per_pa"), pressure_pa, et.p("velocity_mps")),
                "wafers": work}

    if model == "metrology":
        measured = min(n_wafers, int(et.p("wafers_measured", 3)))
        work = measured * (et.p("sites_per_wafer") * et.p("s_per_site") + WAFER_HANDLING_METRO_S)
        return {"total": overhead + work, "lot_overhead": overhead, "wafers_measured": measured, "wafers": work}

    if model == "inspection":
        inspected = min(n_wafers, int(et.p("wafers_inspected", 2)))
        work = inspected * et.p("s_per_wafer")
        return {"total": overhead + work, "lot_overhead": overhead, "wafers_inspected": inspected, "wafers": work}

    if model == "probe":
        if product is None:
            raise ValueError("probe timing needs a product")
        dies = gross_dies(product)
        touchdowns = math.ceil(dies / product["probe_sites"])
        per_wafer = et.p("wafer_handling_s", 60.0) + touchdowns * (product["probe_test_s_per_die"] + et.p("index_s", 0.6))
        return {"total": overhead + n_wafers * per_wafer, "lot_overhead": overhead, "gross_dies": dies,
                "touchdowns_per_wafer": touchdowns, "wafers": n_wafers * per_wafer}

    if model == "dicing":
        if product is None:
            raise ValueError("dicing timing needs a product")
        length = street_length_mm(product)
        per_wafer = length / et.p("feed_mm_per_s") / max(int(et.p("spindles", 1)), 1) + et.p("align_s", 60.0)
        return {"total": overhead + n_wafers * per_wafer, "lot_overhead": overhead, "street_length_mm": length,
                "wafers": n_wafers * per_wafer}

    if model == "units":
        work = units / et.p("uph") * 3600.0
        return {"total": overhead + work, "lot_overhead": overhead, "units": units, "work": work}

    if model == "final_test":
        if product is None:
            raise ValueError("final test timing needs a product")
        touchdowns = math.ceil(units / product["ft_sites"])
        work = touchdowns * (product["ft_test_s_per_unit"] + et.p("index_s", 0.8))
        return {"total": overhead + work, "lot_overhead": overhead, "units": units, "work": work}

    raise ValueError(f"unknown time model {model}")
