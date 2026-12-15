"""First-order hydrogeological framework (soil, alluvium, bedrock).

Phase 1 provides the layer geometry the groundwater model (Phase 3) and the
subsurface cut-away views need: soil/regolith thickness thinning on steep
slopes (soil-production/transport balance), a foreland alluvial wedge
thickening towards the mountain front, valley-fill aquifers in mountain
valleys, and fractured bedrock below.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy import ndimage

from .config import SubsurfaceConfig

UNIT_ALLUVIAL, UNIT_VALLEY_FILL, UNIT_REGOLITH_ON_BEDROCK, UNIT_GLACIER_BED, UNIT_SEA = 1, 2, 3, 4, 5

HYDROGEOLOGIC_UNITS = {
    UNIT_ALLUVIAL: {"name": "Alluvial plain aquifer (sand/gravel)", "k_m_per_day": 20.0, "specific_yield": 0.15, "porosity": 0.30},
    UNIT_VALLEY_FILL: {"name": "Valley-fill aquifer (gravel)", "k_m_per_day": 35.0, "specific_yield": 0.20, "porosity": 0.30},
    UNIT_REGOLITH_ON_BEDROCK: {"name": "Weathered regolith over fractured bedrock", "k_m_per_day": 0.3, "specific_yield": 0.05, "porosity": 0.10},
    UNIT_GLACIER_BED: {"name": "Glacier bed (bedrock / till)", "k_m_per_day": 0.05, "specific_yield": 0.02, "porosity": 0.05},
    UNIT_SEA: {"name": "Marine shelf sediments", "k_m_per_day": 1.0, "specific_yield": 0.10, "porosity": 0.40},
}
BEDROCK_K_M_PER_DAY = 0.02


@dataclass
class Subsurface:
    soil_depth_m: np.ndarray
    alluvium_thickness_m: np.ndarray
    bedrock_top_m: np.ndarray  # elevation of the top of consolidated bedrock (m)
    unit: np.ndarray  # dominant near-surface hydrogeologic unit


def build_subsurface(z, slope, hand, plain_weight, sea, ice_thickness, cellsize, cfg: SubsurfaceConfig) -> Subsurface:
    land = ~sea
    soil = cfg.soil_max_depth_m * np.exp(-slope / cfg.soil_slope_scale)
    soil = np.where(ice_thickness > 0, 0.0, soil)
    soil = np.where(slope > 1.0, 0.05, soil)  # bare rock walls

    rock = plain_weight < 0.5
    d_front = ndimage.distance_transform_edt(~rock) * cellsize
    wedge = cfg.plain_alluvium_m * (0.3 + 0.7 * np.exp(-d_front / (cfg.alluvium_wedge_km * 1e3)))
    alluvium = plain_weight * wedge
    valley = cfg.valley_fill_m * np.exp(-np.nan_to_num(hand, nan=1e3) / 15.0) * (1.0 - plain_weight)
    alluvium = np.maximum(alluvium, valley)
    alluvium = np.where(land, alluvium, 50.0)

    ground = np.where(ice_thickness > 0, z - ice_thickness, z)
    bedrock_top = ground - np.where(land, soil, 0.0) - alluvium

    unit = np.full(z.shape, UNIT_REGOLITH_ON_BEDROCK, dtype=np.uint8)
    unit[(plain_weight >= 0.5) & land] = UNIT_ALLUVIAL
    unit[(plain_weight < 0.5) & (valley > 10.0) & land] = UNIT_VALLEY_FILL
    unit[(ice_thickness > 0) & land] = UNIT_GLACIER_BED
    unit[sea] = UNIT_SEA
    return Subsurface(soil.astype(np.float32), alluvium.astype(np.float32), bedrock_top, unit)
