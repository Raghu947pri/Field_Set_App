"""Unreal Engine 5 landscape export (heightmap + material weightmaps).

UE landscapes are regular vertex grids whose per-axis size must equal
``components * quads_per_component + 1`` with at most 32 components per axis.
We use 2x2 sections of 63 quads (126 quads per component; UE's recommended
505, 1009, 2017 and 4033 sizes) and switch to 2x2 sections of 127 quads
(254 quads per component; 8129) only when 4033 vertices are not enough.
Heights are stored as 16-bit values mapped
linearly onto [z_min, z_max]; the accompanying JSON gives the actor scale and
location that reproduce metric heights exactly:

    world_z_cm = location_z + (h - 32768) / 128 * scale_z
    scale_z    = 12800 * (z_max - z_min) / 65535           (cm per unit)
    location_z = 100 * z_min + 256 * scale_z

For whole-basin context at kilometre scale the same DEM can instead be tiled
for Cesium for Unreal (see docs/architecture/02-geographical-modelling-strategy.md);
this export targets UE World Partition landscapes and hero areas.
"""
from __future__ import annotations

import json
import warnings
from pathlib import Path

import numpy as np
import rasterio
import rasterio.errors
from scipy import ndimage

from ..grid import RasterGrid

QUADS_SMALL = 126  # 2x2 sections of 63 quads
QUADS_LARGE = 254  # 2x2 sections of 127 quads
MAX_COMPONENTS = 32

MATERIAL_LAYERS = {
    "Snow_Ice": (70,),
    "Rock_Bare": (60,),
    "Forest": (10,),
    "Grass_Shrub": (20, 30, 100),
    "Cropland": (40,),
    "Wetland": (90, 95),
    "Urban": (50,),
    "Water": (80,),
}


def component_quads(n_cells_max: int) -> int:
    """Quads per component for a landscape whose longer axis needs n cells."""
    return QUADS_SMALL if n_cells_max <= MAX_COMPONENTS * QUADS_SMALL else QUADS_LARGE


def landscape_size(n_cells: int, quads: int | None = None) -> int:
    """Smallest valid vertex count >= n_cells + 1 (capped at 32 components)."""
    q = component_quads(n_cells) if quads is None else quads
    comps = min(max(1, int(np.ceil(n_cells / q))), MAX_COMPONENTS)
    return comps * q + 1


def _resample(arr: np.ndarray, grid: RasterGrid, nx: int, ny: int, spacing: float, order: int):
    """Sample ``arr`` at UE vertex positions (vertex (0,0) = NW domain corner)."""
    cx = (np.arange(nx) * spacing) / grid.cellsize - 0.5
    cy = (np.arange(ny) * spacing) / grid.cellsize - 0.5
    R, C = np.meshgrid(cy, cx, indexing="ij")
    return ndimage.map_coordinates(arr, [R, C], order=order, mode="nearest")


def export_landscape(out_dir: str | Path, grid: RasterGrid, z: np.ndarray, landcover: np.ndarray | None = None) -> dict:
    # Plain PNGs carry no georeferencing by design; the JSON sidecar does.
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", rasterio.errors.NotGeoreferencedWarning)
        return _export_landscape(out_dir, grid, z, landcover)


def _export_landscape(out_dir, grid, z, landcover) -> dict:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    width_m = grid.ncols * grid.cellsize
    height_m = grid.nrows * grid.cellsize
    q = component_quads(max(grid.ncols, grid.nrows))
    # The longer axis sets the vertex spacing; the shorter one is padded up to
    # a whole number of components (edge values repeated).
    if width_m >= height_m:
        nx = landscape_size(grid.ncols, q)
        spacing = width_m / (nx - 1)
        ny = landscape_size(int(np.ceil(height_m / spacing)), q)
    else:
        ny = landscape_size(grid.nrows, q)
        spacing = height_m / (ny - 1)
        nx = landscape_size(int(np.ceil(width_m / spacing)), q)
    zz = np.nan_to_num(np.asarray(z, dtype=np.float64), nan=float(np.nanmin(z)))
    zr = _resample(zz, grid, nx, ny, spacing, order=1)
    zmin, zmax = float(zr.min()), float(zr.max())
    rng = max(zmax - zmin, 1.0)
    h = np.round((zr - zmin) / rng * 65535.0).astype(np.uint16)

    png = out / "heightmap.png"
    with rasterio.open(png, "w", driver="PNG", width=nx, height=ny, count=1, dtype="uint16") as dst:
        dst.write(h, 1)
    (out / "heightmap.r16").write_bytes(h.astype("<u2").tobytes())
    scale_z = 12800.0 * rng / 65535.0
    meta = {
        "format": "UE5 Landscape heightmap (16-bit grayscale PNG and little-endian .r16)",
        "vertices_x": nx,
        "vertices_y": ny,
        "quads_per_component": q,
        "section_size_quads": q // 2,
        "sections_per_component": "2x2",
        "components": [(nx - 1) // q, (ny - 1) // q],
        "vertex_spacing_m": spacing,
        "covered_extent_m": [(nx - 1) * spacing, (ny - 1) * spacing],
        "z_min_m": zmin,
        "z_max_m": zmax,
        "actor_scale_cm": [spacing * 100.0, spacing * 100.0, scale_z],
        "actor_location_cm": [0.0, 0.0, 100.0 * zmin + 256.0 * scale_z],
        "origin": "vertex (0,0) = north-west corner of the package grid",
        "package_crs_origin_xy": [grid.x0, grid.y0],
        "note": "Vertices beyond the package extent (south or east edge) repeat edge values.",
    }
    if landcover is not None:
        lc = _resample(landcover.astype(np.float64), grid, nx, ny, spacing, order=0).astype(np.int32)
        wm_dir = out / "weightmaps"
        wm_dir.mkdir(exist_ok=True)
        layers = {}
        for name, codes in MATERIAL_LAYERS.items():
            w = np.isin(lc, codes).astype(np.float64)
            w = ndimage.gaussian_filter(w, 0.8)  # soft blends between materials
            img = np.round(np.clip(w, 0, 1) * 255).astype(np.uint8)
            p = wm_dir / f"{name}.png"
            with rasterio.open(p, "w", driver="PNG", width=nx, height=ny, count=1, dtype="uint8") as dst:
                dst.write(img, 1)
            layers[name] = {"file": f"weightmaps/{name}.png", "worldcover_classes": list(codes)}
        meta["weightmaps"] = layers
    (out / "landscape.json").write_text(json.dumps(meta, indent=2))
    return meta
