"""Land cover in ESA WorldCover classes, plus hydrological parameter tables.

Synthetic basins are classified with transparent rules from climate,
topography and hydrography; real basins ingest ESA WorldCover directly.  Both
paths share the class codes below, so every downstream model (runoff curve
numbers, Manning roughness, crop coefficients, rendering materials) keys off
one vocabulary.
"""
from __future__ import annotations

import numpy as np

from .noise import fractal_field, rng_for

WORLDCOVER = {
    10: "Tree cover",
    20: "Shrubland",
    30: "Grassland",
    40: "Cropland",
    50: "Built-up",
    60: "Bare / sparse vegetation",
    70: "Snow and ice",
    80: "Permanent water bodies",
    90: "Herbaceous wetland",
    95: "Mangroves",
    100: "Moss and lichen",
}

# Hydrological parameters per class.  Curve numbers for hydrologic soil groups
# A/B/C/D follow USDA-NRCS TR-55 (1986) Table 2-2 for the closest cover type;
# overland Manning n follows Chow (1959) / Arcement & Schneider (1989).
# Values are defaults for Phase 3/4 calibration, not calibrated results.
LANDCOVER_PARAMETERS = {
    10: {"tr55_cover": "woods, good", "cn": (30, 55, 70, 77), "manning_n": 0.12, "root_depth_m": 2.0, "lai_max": 5.0, "kc_mid": 1.00, "impervious": 0.00},
    20: {"tr55_cover": "brush, good", "cn": (30, 48, 65, 73), "manning_n": 0.07, "root_depth_m": 1.5, "lai_max": 2.5, "kc_mid": 0.85, "impervious": 0.00},
    30: {"tr55_cover": "pasture/grassland, good", "cn": (39, 61, 74, 80), "manning_n": 0.035, "root_depth_m": 0.8, "lai_max": 2.0, "kc_mid": 0.85, "impervious": 0.00},
    40: {"tr55_cover": "row crops, straight row, good", "cn": (67, 78, 85, 89), "manning_n": 0.04, "root_depth_m": 1.0, "lai_max": 4.0, "kc_mid": 1.15, "impervious": 0.00},
    50: {"tr55_cover": "residential 1/8 acre (65% imp.)", "cn": (77, 85, 90, 92), "manning_n": 0.10, "root_depth_m": 0.5, "lai_max": 1.0, "kc_mid": 0.40, "impervious": 0.65},
    60: {"tr55_cover": "newly graded / bare", "cn": (77, 86, 91, 94), "manning_n": 0.025, "root_depth_m": 0.2, "lai_max": 0.2, "kc_mid": 0.30, "impervious": 0.00},
    70: {"tr55_cover": "snow and ice", "cn": (98, 98, 98, 98), "manning_n": 0.02, "root_depth_m": 0.0, "lai_max": 0.0, "kc_mid": 0.00, "impervious": 1.00},
    80: {"tr55_cover": "open water", "cn": (100, 100, 100, 100), "manning_n": 0.03, "root_depth_m": 0.0, "lai_max": 0.0, "kc_mid": 1.05, "impervious": 1.00},
    90: {"tr55_cover": "herbaceous wetland", "cn": (78, 78, 78, 78), "manning_n": 0.08, "root_depth_m": 0.6, "lai_max": 3.0, "kc_mid": 1.20, "impervious": 0.00},
    95: {"tr55_cover": "mangrove wetland", "cn": (78, 78, 78, 78), "manning_n": 0.14, "root_depth_m": 1.0, "lai_max": 4.0, "kc_mid": 1.20, "impervious": 0.00},
    100: {"tr55_cover": "alpine tundra (meadow)", "cn": (30, 58, 71, 78), "manning_n": 0.04, "root_depth_m": 0.3, "lai_max": 1.0, "kc_mid": 0.60, "impervious": 0.00},
}


def classify(
    *,
    seed: int,
    cellsize: float,
    z,
    slope,
    hand,
    sea,
    lakes,
    river_water,
    glacier,
    floodplain,
    delta,
    t_annual_c,
    t_summer_c,
    aridity,
    built_up=None,
) -> np.ndarray:
    """Rule-based WorldCover-coded land cover for a synthetic basin."""
    rng = rng_for(seed, "landcover-patches")
    # Patchiness at landscape scales (fields, woodlots, wetland mosaics), not pixel noise.
    patch = fractal_field(z.shape, cellsize, rng, beta=2.5, min_wavelength=max(3e3, 4 * cellsize), max_wavelength=25e3)
    patch2 = fractal_field(z.shape, cellsize, rng, beta=2.5, min_wavelength=max(1.5e3, 3 * cellsize), max_wavelength=10e3)
    deg = np.degrees(np.arctan(slope))
    lc = np.zeros(z.shape, dtype=np.uint8)
    land = ~sea

    # Treeline ~ warm-season mean of 6-7 C (Koerner & Paulsen, 2004), with patchiness.
    t_tree = 6.5 + 0.8 * patch
    alpine = land & (t_summer_c < t_tree)
    lc[alpine] = np.where(t_summer_c[alpine] < 3.0, 100, 30)
    # Rock walls, scree and the nival zone (warm-season mean below freezing).
    lc[alpine & ((deg > 30.0 + 4.0 * patch) | (t_summer_c < 0.0))] = 60

    low = land & ~alpine
    humid = aridity > 0.65 + 0.08 * patch
    subhumid = aridity > 0.40 + 0.08 * patch
    forest = low & (humid | (subhumid & (deg > 8.0)))
    lc[low] = np.where(aridity[low] < 0.30, 20, 30)
    lc[forest] = 10
    lc[low & (deg > 45.0)] = 60

    # Agriculture: gentle lowland slopes, fragmented by woodland and grazing.
    plains_crop = low & (deg < 3.0) & (z < 1800.0) & (aridity > 0.25) & (patch2 > -0.9)
    valley_crop = low & (deg < 12.0) & (hand < 40.0) & (z < 2800.0) & (patch2 > 0.4)
    lc[plains_crop | valley_crop] = 40
    woodlots = plains_crop & (patch2 > 1.6) & (aridity > 0.5)
    lc[woodlots] = 10

    # Wetlands on low, flat floodplain and delta surfaces.
    wet = land & floodplain & (hand < 1.5 + 0.8 * patch2) & (deg < 0.4)
    lc[wet] = 90
    coastal_wet = land & delta & (z < 1.2 + 0.5 * patch)
    lc[coastal_wet] = np.where(t_annual_c[coastal_wet] > 20.0, 95, 90)

    lc[glacier & land] = 70
    if built_up is not None:
        lc[built_up & land] = 50
    lc[lakes | river_water] = 80
    lc[sea] = 80
    return lc


def class_table() -> list[dict]:
    rows = []
    for code, name in WORLDCOVER.items():
        p = LANDCOVER_PARAMETERS[code]
        rows.append(
            {
                "code": code,
                "name": name,
                "tr55_cover": p["tr55_cover"],
                "cn_a": p["cn"][0],
                "cn_b": p["cn"][1],
                "cn_c": p["cn"][2],
                "cn_d": p["cn"][3],
                "manning_n": p["manning_n"],
                "root_depth_m": p["root_depth_m"],
                "lai_max": p["lai_max"],
                "kc_mid": p["kc_mid"],
                "impervious_fraction": p["impervious"],
            }
        )
    return rows
