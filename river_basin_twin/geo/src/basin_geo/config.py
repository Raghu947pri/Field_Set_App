"""Configuration for the geographic pipeline.

Every parameter has a physical meaning and SI-style units noted in its name.
The full configuration is embedded in each Basin Data Package manifest so a
package can always be regenerated bit-for-bit on the same software stack.
"""
from __future__ import annotations

import dataclasses
import tomllib
from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class DomainConfig:
    width_km: float = 480.0
    height_km: float = 320.0
    cell_m: float = 250.0  # final grid resolution
    coarse_cell_m: float = 1000.0  # landscape-evolution "spin-up" grid
    # Geodetic anchor of the synthetic domain centre.  Latitude matters for
    # solar geometry (snowmelt, evapotranspiration).  The default longitude
    # places the domain over the open North Atlantic so the synthetic terrain
    # can never be mistaken for, or overlap, a real place in a GIS or globe.
    anchor_lat_deg: float = 28.0
    anchor_lon_deg: float = -40.0


@dataclass
class TectonicsConfig:
    """Uplift / erodibility layout of the synthetic basin.

    Horseshoe of ranges (north, west, south) around an alluvial plain that
    drains east through a gap in low coastal hills to the sea - the layout of
    many large basins (e.g. Po, parts of the Ganga).
    """

    uplift_north_mm_yr: float = 4.0
    uplift_west_mm_yr: float = 1.0
    uplift_south_mm_yr: float = 0.5
    uplift_coastal_mm_yr: float = 0.25
    uplift_plain_mm_yr: float = 0.02
    # Foreland trough: net uplift of the plain is lowest along an axis running
    # from the western plain to the outlet gap, which then hosts the trunk river.
    plain_axis_v_west: float = 0.50
    plain_trough_strength: float = 2.0
    north_range_v: float = 0.82  # normalised northing of the main crest zone
    north_range_width: float = 0.075
    north_range_width_hinterland: float = 0.16
    west_range_u: float = 0.075
    west_range_width: float = 0.05
    south_upland_v: float = 0.11
    south_upland_width: float = 0.075
    coastal_hills_u: float = 0.80
    coastal_hills_width: float = 0.03
    outlet_gap_v: float = 0.44  # normalised northing of the gap to the sea
    outlet_gap_width: float = 0.085
    coast_u: float = 0.885  # mean normalised easting of the coastline
    coast_irregularity: float = 0.018
    along_strike_variability: float = 0.35
    # Stream-power law  dz/dt = U - K A^m S^n  with n = 1
    m: float = 0.45  # concavity theta = m/n ~ 0.45 (reference concavity)
    k_rock: float = 1.2e-5  # m^(1-2m) / yr
    # Effective (transport-limited) erodibility of the alluvial plain; sets the
    # trunk-river gradient (~1e-4 to 3e-4, typical of large alluvial rivers).
    k_alluvium: float = 2.0e-6
    lithology_variability: float = 0.3
    critical_slope: float = 0.75  # ~37 deg threshold hillslopes
    # Base levels of the open domain edges (m); the sea is always base level 0.
    edge_base_north_m: float = 1500.0
    edge_base_west_m: float = 100.0
    edge_base_south_m: float = 60.0
    shelf_slope: float = 1.5e-3
    shelf_max_depth_m: float = 150.0
    # Spin-up (coarse) and refinement (fine) time stepping
    coarse_dt_yr: float = 50_000.0
    coarse_steps: int = 220
    fine_dt_yr: float = 25_000.0
    fine_steps: int = 40
    fine_detail_relief_frac: float = 0.15
    plain_relief_compression: float = 0.3  # local relief kept on the plain


@dataclass
class LandformConfig:
    # Floodplains (valley flats) along large lowland rivers
    floodplain_min_area_km2: float = 1500.0
    floodplain_max_elev_m: float = 900.0
    floodplain_width_factor: float = 14.0  # floodplain width / bankfull width
    floodplain_lateral_gradient: float = 4e-4
    floodplain_max_cut_m: float = 40.0
    # Downstream hydraulic geometry (bankfull): Q = kq A^bq,  W = aw Q^bw,  D = ad Q^bd
    bankfull_kq: float = 1.0  # m3/s per km2^bq
    bankfull_bq: float = 0.8
    width_aw: float = 4.0
    width_bw: float = 0.5
    depth_ad: float = 0.3
    depth_bd: float = 0.4
    # Natural lakes
    piedmont_lakes: int = 1
    piedmont_lake_length_km: float = 28.0
    piedmont_lake_halfwidth_km: float = 2.2
    piedmont_lake_depth_m: float = 180.0
    tarns: int = 10
    tarn_radius_m: float = 600.0
    tarn_depth_m: float = 25.0
    lake_min_depth_m: float = 2.0
    lake_min_area_km2: float = 0.25
    # Delta
    delta_radius_km: float = 38.0
    delta_half_angle_deg: float = 70.0
    delta_apex_elev_m: float = 9.0
    delta_apex_upstream_km: float = 12.0


@dataclass
class ClimateConfig:
    """Climatological normals (Phase 1 static fields; Phase 3 adds weather)."""

    t_sea_level_annual_c: float = 25.0
    t_summer_offset_c: float = 5.0  # warm-season (JJA) mean minus annual mean
    t_winter_offset_c: float = -9.0  # cold-season (DJF) mean minus annual mean
    lapse_rate_k_per_km: float = 6.5
    lat_gradient_k_per_deg: float = -0.6
    # Linear-theory orographic precipitation (Smith & Barstad, 2004)
    wind_speed_m_s: float = 10.0
    wind_from_deg: float = 110.0  # moist flow from the ESE (sea)
    moist_stability_n_s: float = 0.005
    t_condensation_s: float = 1000.0
    t_fallout_s: float = 1000.0
    moist_regime_fraction: float = 0.10  # fraction of the year in that regime
    moist_regime_surface_t_c: float = 25.0
    precip_cap_mm: float = 6000.0
    background_precip_coast_mm: float = 1100.0
    background_precip_inland_mm: float = 450.0
    continentality_length_km: float = 220.0


@dataclass
class CryosphereConfig:
    balance_gradient_mwe_per_m: float = 0.007
    max_accumulation_mwe: float = 2.5
    max_ice_slope_deg: float = 45.0
    # Tongue width scales with ice flux: W = width_coef * sqrt(Q) (Q in m3 w.e./yr),
    # ~1.5 km for a large valley glacier (Q ~ 1e8 m3/yr).
    tongue_width_coef: float = 0.15
    tongue_width_max_m: float = 4000.0
    ice_density: float = 900.0
    min_surface_slope_deg: float = 2.0


@dataclass
class HydrographyConfig:
    stream_threshold_km2: float = 10.0  # channel initiation area
    pfafstetter_levels: int = 3
    hand_floodplain_m: float = 8.0
    main_outlet: str = "largest"  # largest coastal outlet becomes "the basin"


@dataclass
class SettlementConfig:
    n_settlements: int = 14
    min_spacing_km: float = 22.0
    largest_population: float = 3.5e6
    zipf_exponent: float = 1.05
    density_per_km2: float = 7000.0
    industrial_fraction: float = 0.18
    industrial_top_n: int = 5


@dataclass
class SubsurfaceConfig:
    soil_max_depth_m: float = 2.5
    soil_slope_scale: float = 0.25
    plain_alluvium_m: float = 320.0
    valley_fill_m: float = 40.0
    alluvium_wedge_km: float = 60.0


@dataclass
class PipelineConfig:
    basin_id: str = "srb01"
    name: str = "Synthetic Reference Basin 01"
    seed: int = 20261215
    domain: DomainConfig = field(default_factory=DomainConfig)
    tectonics: TectonicsConfig = field(default_factory=TectonicsConfig)
    landforms: LandformConfig = field(default_factory=LandformConfig)
    climate: ClimateConfig = field(default_factory=ClimateConfig)
    cryosphere: CryosphereConfig = field(default_factory=CryosphereConfig)
    hydrography: HydrographyConfig = field(default_factory=HydrographyConfig)
    settlements: SettlementConfig = field(default_factory=SettlementConfig)
    subsurface: SubsurfaceConfig = field(default_factory=SubsurfaceConfig)

    def to_dict(self) -> dict:
        return dataclasses.asdict(self)

    @classmethod
    def from_dict(cls, d: dict) -> "PipelineConfig":
        cfg = cls()
        for f in dataclasses.fields(cls):
            if f.name not in d:
                continue
            val = d[f.name]
            cur = getattr(cfg, f.name)
            if dataclasses.is_dataclass(cur):
                known = {x.name for x in dataclasses.fields(cur)}
                unknown = set(val) - known
                if unknown:
                    raise ValueError(f"unknown keys in [{f.name}]: {sorted(unknown)}")
                setattr(cfg, f.name, dataclasses.replace(cur, **val))
            else:
                setattr(cfg, f.name, val)
        return cfg

    @classmethod
    def from_toml(cls, path: str | Path) -> "PipelineConfig":
        with open(path, "rb") as fh:
            return cls.from_dict(tomllib.load(fh))


PRESETS = {
    # Reference configuration: ~2.5 M cells at 250 m, a few minutes on a laptop.
    "srb01": {},
    # Fast variant for CI and interactive development (~0.6 M cells).
    "srb01-quick": {
        "domain": {"cell_m": 500.0},
        "tectonics": {"coarse_steps": 160, "fine_steps": 25, "fine_dt_yr": 40_000.0},
        "settlements": {"n_settlements": 10},
    },
    # Tiny variant used by the unit tests (~20 k cells, seconds).
    "test-tiny": {
        "domain": {"width_km": 160.0, "height_km": 120.0, "cell_m": 1000.0, "coarse_cell_m": 2000.0},
        "tectonics": {"coarse_steps": 80, "fine_steps": 10},
        "landforms": {
            "floodplain_min_area_km2": 300.0,
            "piedmont_lake_length_km": 10.0,
            "piedmont_lake_halfwidth_km": 1.5,
            "tarns": 3,
            "tarn_radius_m": 1500.0,
            "delta_radius_km": 15.0,
            "delta_apex_upstream_km": 5.0,
        },
        "hydrography": {"stream_threshold_km2": 20.0, "pfafstetter_levels": 2},
        "settlements": {"n_settlements": 4, "min_spacing_km": 15.0},
    },
}


def preset(name: str) -> PipelineConfig:
    if name not in PRESETS:
        raise KeyError(f"unknown preset {name!r}; choose from {sorted(PRESETS)}")
    return PipelineConfig.from_dict(PRESETS[name])
