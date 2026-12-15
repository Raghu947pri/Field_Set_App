"""Climatological normals: temperature, orographic precipitation, PET.

Phase 1 produces *static* climate normals that shape the geography (snow and
glacier zones, vegetation, aridity).  Time-varying weather and the full
hydrological cycle arrive in Phase 3; these fields then become the
climatology that weather generators and scenario perturbations start from.

Orographic precipitation uses the linear theory of Smith & Barstad (2004),
which captures windward enhancement, lee-side rain shadows and the
upstream shift of rainfall caused by condensation and fallout delays.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .config import ClimateConfig

G = 9.81
R_D = 287.05
R_V = 461.5
CP = 1004.0
LV = 2.5e6
EPS = R_D / R_V
SECONDS_PER_YEAR = 365.25 * 86400.0


def saturation_vapour_pressure(t_c):
    """Pa, Magnus-Tetens (Bolton, 1980)."""
    t_c = np.asarray(t_c, dtype=np.float64)
    return 611.2 * np.exp(17.67 * t_c / (t_c + 243.5))


def moist_adiabatic_lapse_rate(t_c, p_pa=1.0e5):
    """K/m, saturated (pseudo-)adiabatic lapse rate."""
    t = np.asarray(t_c, dtype=np.float64) + 273.15
    es = saturation_vapour_pressure(t_c)
    rs = EPS * es / (p_pa - es)
    return G * (1.0 + LV * rs / (R_D * t)) / (CP + LV**2 * rs * EPS / (R_D * t**2))


def lt_coefficients(surface_t_c: float, env_lapse_k_per_m: float):
    """Uplift sensitivity C_w (kg m^-3) and water-vapour scale height H_w (m).

    C_w = rho_s(T) * Gamma_m / gamma ;  H_w = R_v T^2 / (L gamma)
    """
    t = surface_t_c + 273.15
    rho_s = saturation_vapour_pressure(surface_t_c) / (R_V * t)
    gm = moist_adiabatic_lapse_rate(surface_t_c)
    cw = float(rho_s * gm / env_lapse_k_per_m)
    hw = float(R_V * t**2 / (LV * env_lapse_k_per_m))
    return cw, hw


def orographic_precipitation(
    z: np.ndarray,
    cellsize: float,
    wind_speed: float,
    wind_from_deg: float,
    cw: float,
    hw: float,
    nm: float,
    tau_c: float,
    tau_f: float,
) -> np.ndarray:
    """Steady orographic precipitation rate (kg m^-2 s^-1 == mm/s), untruncated.

    Transfer function (Smith & Barstad, 2004, eq. 49):
        P^(k,l) = C_w i sigma h^ / [(1 - i m H_w)(1 + i sigma tau_c)(1 + i sigma tau_f)]
    with sigma = U k + V l and vertical wavenumber
        m = sgn(sigma) sqrt((N^2 - sigma^2)/sigma^2 (k^2 + l^2))      (propagating)
        m = i sqrt((sigma^2 - N^2)/sigma^2 (k^2 + l^2))               (evanescent).
    Rows run north->south; the grid is flipped internally so +y is north.
    """
    h = np.maximum(np.nan_to_num(z, nan=0.0), 0.0)[::-1, :]
    ny, nx = h.shape
    py, px = ny // 2 + 8, nx // 2 + 8
    hp = np.pad(h, ((py, py), (px, px)))
    H = np.fft.fft2(hp)
    kx = 2.0 * np.pi * np.fft.fftfreq(hp.shape[1], d=cellsize)[None, :]
    ky = 2.0 * np.pi * np.fft.fftfreq(hp.shape[0], d=cellsize)[:, None]
    to = np.radians(wind_from_deg + 180.0)  # bearing the wind blows towards
    u = wind_speed * np.sin(to)
    v = wind_speed * np.cos(to)
    sigma = u * kx + v * ky
    k2 = kx**2 + ky**2
    sig2 = np.where(np.abs(sigma) < 1e-18, 1e-36, sigma**2)
    m2 = (nm**2 - sig2) / sig2 * k2
    m = np.where(m2 >= 0.0, np.sign(sigma) * np.sqrt(np.abs(m2)), 1j * np.sqrt(np.abs(m2)))
    P = cw * 1j * sigma * H / ((1.0 - 1j * m * hw) * (1.0 + 1j * sigma * tau_c) * (1.0 + 1j * sigma * tau_f))
    P[0, 0] = 0.0
    p = np.real(np.fft.ifft2(P))[py : py + ny, px : px + nx]
    return p[::-1, :]


def extraterrestrial_radiation_mm_day(lat_deg: np.ndarray, doy: int) -> np.ndarray:
    """FAO-56 eq. 21 (as evaporation equivalent, eq. 20 factor 0.408)."""
    phi = np.radians(lat_deg)
    j = doy
    dr = 1.0 + 0.033 * np.cos(2.0 * np.pi * j / 365.0)
    dec = 0.409 * np.sin(2.0 * np.pi * j / 365.0 - 1.39)
    ws = np.arccos(np.clip(-np.tan(phi) * np.tan(dec), -1.0, 1.0))
    ra = (24.0 * 60.0 / np.pi) * 0.0820 * dr * (ws * np.sin(phi) * np.sin(dec) + np.cos(phi) * np.cos(dec) * np.sin(ws))
    return 0.408 * ra


def hargreaves_pet_annual(t_annual_c, t_amplitude_c, lat_deg, diurnal_range_c=11.0):
    """Annual reference evapotranspiration (mm) by Hargreaves-Samani (FAO-56 eq. 52)."""
    total = np.zeros(np.shape(t_annual_c))
    for doy in range(15, 365, 30):  # mid-month days
        t = t_annual_c + t_amplitude_c * np.cos(2.0 * np.pi * (doy - 196) / 365.0)
        ra = extraterrestrial_radiation_mm_day(lat_deg, doy)
        total += 30.4 * np.maximum(0.0023 * (t + 17.8) * np.sqrt(diurnal_range_c) * ra, 0.0)
    return total


@dataclass
class ClimateNormals:
    precip_annual_mm: np.ndarray
    precip_orographic_mm: np.ndarray
    t_annual_c: np.ndarray
    t_summer_c: np.ndarray
    t_winter_c: np.ndarray
    pet_annual_mm: np.ndarray
    aridity_index: np.ndarray  # P / PET (UNEP: < 0.2 arid ... > 0.65 humid)
    meta: dict


def climate_normals(z, sea, lat_deg, dist_coast_m, cellsize, c: ClimateConfig) -> ClimateNormals:
    land_z = np.where(sea, 0.0, np.maximum(z, 0.0))
    gamma = c.lapse_rate_k_per_km / 1000.0
    lat0 = float(np.nanmean(lat_deg))
    t_ann = c.t_sea_level_annual_c + c.lat_gradient_k_per_deg * (lat_deg - lat0) - gamma * land_z
    t_sum = t_ann + c.t_summer_offset_c
    t_win = t_ann + c.t_winter_offset_c

    cw, hw = lt_coefficients(c.moist_regime_surface_t_c, gamma)
    p_rate = orographic_precipitation(
        land_z, cellsize, c.wind_speed_m_s, c.wind_from_deg, cw, hw,
        c.moist_stability_n_s, c.t_condensation_s, c.t_fallout_s,
    )
    # Linear theory assumes terrain much lower than the vapour scale height and
    # has no upstream moisture depletion; both overstate rainfall on very high
    # ranges.  Condensation is therefore scaled by the vapour remaining above
    # the surface, exp(-z / H_w), and the total is softly capped by the
    # moisture supply (``precip_cap_mm``, near the wettest observed climates).
    p_oro = p_rate * c.moist_regime_fraction * SECONDS_PER_YEAR * np.exp(-land_z / hw)  # mm / yr
    p_bg = c.background_precip_inland_mm + (c.background_precip_coast_mm - c.background_precip_inland_mm) * np.exp(
        -dist_coast_m / (c.continentality_length_km * 1e3)
    )
    raw = np.maximum(p_bg + p_oro, 0.25 * p_bg)
    precip = c.precip_cap_mm * np.tanh(raw / c.precip_cap_mm)
    amp = 0.5 * (c.t_summer_offset_c - c.t_winter_offset_c)
    pet = hargreaves_pet_annual(t_ann, amp, lat_deg)
    aridity = precip / np.maximum(pet, 1.0)
    meta = {
        "method": "Smith & Barstad (2004) linear orographic precipitation + lapse-rate temperature",
        "cw_kg_m3": cw,
        "hw_m": hw,
        "moist_regime_fraction": c.moist_regime_fraction,
        "altitude_depletion": "exp(-z/H_w)",
        "precip_cap_mm": c.precip_cap_mm,
        "pet_method": "Hargreaves-Samani (FAO-56 eq. 52)",
    }
    return ClimateNormals(precip, p_oro, t_ann, t_sum, t_win, pet, aridity, meta)
