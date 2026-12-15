"""Physics models checked against published values and analytical limits."""

from __future__ import annotations

import math

import pytest

from fabsim.physics import cleanroom as cr
from fabsim.physics import cmp, diffusion, implant, lithography, oxidation, solar, thermal, vacuum, water
from fabsim.physics import yield_models as ym


@pytest.mark.parametrize(
    "iso,size,limit",
    [(1, 0.1, 10), (1, 0.2, 2), (5, 0.1, 100_000), (5, 0.2, 23_700), (5, 0.3, 10_200), (5, 0.5, 3_520),
     (5, 1.0, 832), (5, 5.0, 29), (6, 0.5, 35_200), (7, 0.5, 352_000), (7, 5.0, 2_930), (8, 0.5, 3_520_000)],
)
def test_iso_14644_class_limits(iso, size, limit):
    # Table values of ISO 14644-1:2015 reproduced from Cn = 10^N (0.1/D)^2.08
    assert cr.iso_class_limit(iso, size) == limit


def test_iso_class_inverse_roundtrip():
    for n in (3, 4.5, 5, 6, 7.2):
        conc = 10**n * (0.1 / 0.5) ** 2.08
        assert cr.iso_class_from_concentration(conc, 0.5) == pytest.approx(n, abs=1e-9)


def test_deal_grove_inverse_consistency():
    for ambient, temp in (("dry", 900), ("dry", 1100), ("wet", 1000)):
        for target_nm in (30, 100, 500):
            t = oxidation.time_h_for_thickness(target_nm / 1000, ambient, temp)
            assert oxidation.thickness_um(t, ambient, temp, x_initial_um=None) == pytest.approx(target_nm / 1000, rel=1e-9)


def test_deal_grove_reference_values():
    # (100) Si, 1 h at 1000 C: dry about 0.04-0.06 um, wet about 0.35-0.40 um (textbook oxidation charts)
    assert 0.035 < oxidation.thickness_um(1.0, "dry", 1000) < 0.065
    assert 0.33 < oxidation.thickness_um(1.0, "wet", 1000) < 0.42
    # wet oxidation is much faster than dry, and (111) faster than (100)
    assert oxidation.thickness_um(1.0, "wet", 1000) > 5 * oxidation.thickness_um(1.0, "dry", 1000)
    assert oxidation.thickness_um(0.5, "dry", 1000, "111") > oxidation.thickness_um(0.5, "dry", 1000, "100")


def test_deal_grove_limits():
    b, ba = oxidation.rate_constants("dry", 1000)
    a = b / ba
    # linear regime for short times, parabolic for long times (no initial oxide)
    t_small = 1e-4
    assert oxidation.thickness_um(t_small, "dry", 1000, x_initial_um=0.0) == pytest.approx(ba * t_small, rel=1e-3)
    t_big = 1e5
    assert oxidation.thickness_um(t_big, "dry", 1000, x_initial_um=0.0) == pytest.approx(math.sqrt(b * t_big), rel=1e-2)
    assert a > 0


def test_rayleigh_resolution_public_figures():
    assert lithography.rayleigh_resolution_nm(0.25, 13.5, 0.33) == pytest.approx(10.2, abs=0.1)
    assert lithography.rayleigh_resolution_nm(0.325, 13.5, 0.55) == pytest.approx(8.0, abs=0.1)
    assert lithography.rayleigh_resolution_nm(0.25, 193, 1.35) == pytest.approx(35.7, abs=0.1)
    assert lithography.depth_of_focus_nm(0.5, 13.5, 0.33) == pytest.approx(62.0, abs=0.1)


def test_implant_charge_counting():
    area = implant.wafer_area_cm2(300)
    assert area == pytest.approx(706.86, abs=0.01)
    # 1e15 /cm2 on a 300 mm wafer at 1 mA, 100 % efficiency: q*dose*A/I
    t = implant.implant_time_s(1e15, area, 1e-3)
    assert t == pytest.approx(1.602176634e-19 * 1e15 * area / 1e-3)
    assert implant.implant_time_s(1e15, area, 1e-3, charge_state=2) == pytest.approx(2 * t)


def test_preston_and_polish_time():
    rate = cmp.preston_rate_nm_per_min(2.1e-13, 20e3, 1.0)
    assert rate == pytest.approx(252.0, rel=1e-6)
    assert cmp.polish_time_s(252.0, 2.1e-13, 20e3, 1.0) == pytest.approx(60.0, rel=1e-6)


def test_yield_models():
    assert ym.poisson_yield(0.0, 1.0) == 1.0
    assert ym.murphy_yield(0.0, 1.0) == 1.0
    # negative binomial tends to Poisson as alpha -> infinity
    assert ym.negative_binomial_yield(0.3, 1.0, 1e7) == pytest.approx(ym.poisson_yield(0.3, 1.0), rel=1e-5)
    # clustering raises yield for the same mean defect density
    assert ym.negative_binomial_yield(0.3, 1.0, 1.0) > ym.poisson_yield(0.3, 1.0)
    assert ym.gross_dies_per_wafer(300, 100) == pytest.approx(640, abs=2)


def test_pumpdown_and_cooling_tower():
    assert vacuum.pumpdown_time_s(30, 15, 760, 0.1) == pytest.approx(2 * math.log(7600))
    ct = water.cooling_tower_balance(100e6, 5.0, drift_fraction=0.0)
    assert ct["evaporation_m3h"] == pytest.approx(100e6 / 2.43e6 * 3.6, rel=1e-6)
    assert ct["blowdown_m3h"] == pytest.approx(ct["evaporation_m3h"] / 4.0, rel=1e-6)
    assert ct["makeup_m3h"] == pytest.approx(ct["evaporation_m3h"] + ct["blowdown_m3h"], rel=1e-9)


def test_pressurisation_orifice_roundtrip():
    q = cr.offset_for_pressure_m3_s(12.0, 2.0)
    assert cr.pressure_from_offset_pa(q, 2.0) == pytest.approx(12.0)
    # more leakage at the same offset -> lower pressure
    assert cr.pressure_from_offset_pa(q, 3.0) < 12.0


def test_ffu_fan_law():
    assert cr.ffu_power_w(100, 0.45, 0.45, 120) == pytest.approx(12_000)
    assert cr.ffu_power_w(100, 0.225, 0.45, 120) == pytest.approx(1_500)


def test_solar_noon_due_south():
    elev, az = solar.solar_position(172, 12.0, 33.5)
    assert az == pytest.approx(180.0, abs=1e-6)
    assert elev == pytest.approx(90 - 33.5 + 23.45, abs=0.2)
    _, az_morning = solar.solar_position(172, 8.0, 33.5)
    assert 45 < az_morning < 135


def test_diffusion_budget_spike_vs_furnace():
    spike = diffusion.thermal_budget_dt_cm2("B", [(0, 900), (1, 1050), (2, 1050), (3, 900)])
    furnace = diffusion.diffusivity_cm2_s("B", 1000) * 1800
    assert spike < furnace / 50


def test_lumped_zone_returns_to_setpoint():
    z = thermal.LumpedZone(25 * 1.2 * 1005 * 10000 * 7, 2000.0, 22.0, 21.0)
    for _ in range(12):
        z.step(1.0e6, 300)
    temps = [z.step(0.5e6, 300) for _ in range(60)]
    assert min(temps) < 22.0  # load drop causes a transient under-shoot
    assert temps[-1] == pytest.approx(22.0, abs=0.01)
