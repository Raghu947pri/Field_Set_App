"""Phase 1 pipeline: terrain -> conditioning -> hydrography -> environment.

``build_synthetic_basin`` grows a Synthetic Reference Basin; ``analyse_terrain``
is the shared back half used by both synthetic and real-world (ingested DEM)
basins, so the two kinds of basin produce identical data products.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field

import numpy as np
from scipy import ndimage

from . import __version__
from . import climate as climate_mod
from . import cryosphere as cryo_mod
from . import landcover as lc_mod
from . import morphometry as morph
from . import network as net_mod
from . import settlements as settle_mod
from . import subsurface as sub_mod
from .config import PipelineConfig
from .grid import RasterGrid
from .landforms import bankfull_geometry, build_delta, carve_lakes, shape_floodplains
from .routing import FlowRouting, condition_and_route, find_depressions
from .terrain import synthesize_terrain


@dataclass
class Layer:
    data: np.ndarray
    units: str
    description: str
    nodata: float | int | None = None
    category: str = "terrain"


@dataclass
class BasinProducts:
    basin_id: str
    name: str
    synthetic: bool
    grid: RasterGrid
    config: dict
    layers: dict = field(default_factory=dict)  # name -> Layer
    tables: dict = field(default_factory=dict)  # name -> list[dict]
    report: dict = field(default_factory=dict)
    # in-memory objects for exporters / quicklooks (not serialised directly)
    routing: FlowRouting | None = None
    network: net_mod.StreamNetwork | None = None
    main_outlet: int = -1
    main_basin: np.ndarray | None = None
    pfaf_codes: np.ndarray | None = None
    profile: dict | None = None

    def add(self, name, data, units, description, nodata=None, category="terrain"):
        self.layers[name] = Layer(data, units, description, nodata, category)


def _lat_lon_grids(grid: RasterGrid):
    from pyproj import Transformer

    x, y = grid.coords()
    X, Y = np.meshgrid(x, y)
    tr = Transformer.from_crs(grid.crs, "EPSG:4326", always_xy=True)
    lon, lat = tr.transform(X, Y)
    return lat, lon


def analyse_terrain(
    grid: RasterGrid,
    z: np.ndarray,
    *,
    valid: np.ndarray,
    seeds: np.ndarray,
    sea: np.ndarray,
    cfg: PipelineConfig,
    basin_id: str,
    name: str,
    synthetic: bool,
    outlet_cell: int | None = None,
    outlet_xy: tuple[float, float] | None = None,
    snap_radius_cells: int = 5,
    log=print,
) -> BasinProducts:
    """Hydrological conditioning, river network, watersheds and morphometry.

    The main basin is the largest drainage basin, or the basin upstream of
    ``outlet_cell`` / ``outlet_xy`` (package-CRS coordinates, snapped to the
    largest drainage area within ``snap_radius_cells``).
    """
    t0 = time.time()
    hy = cfg.hydrography
    prod = BasinProducts(basin_id, name, synthetic, grid, cfg.to_dict())
    land = valid & ~sea
    log("[hydro] conditioning (Priority-Flood+eps) and D8 routing")
    fr = condition_and_route(grid, z, valid=valid, seeds=seeds)
    prod.routing = fr
    if outlet_xy is not None:
        r, c = grid.rowcol(outlet_xy[0], outlet_xy[1])
        if not (0 <= r < grid.nrows and 0 <= c < grid.ncols):
            raise ValueError("outlet lies outside the DEM")
        outlet_cell = fr.snap_outlet(int(r), int(c), snap_radius_cells)
        log(f"[hydro] outlet snapped to cell {outlet_cell} (drainage area {fr.area.flat[outlet_cell] / 1e6:,.1f} km2)")

    # Natural lakes = closed depressions of the surface (filled to spill level).
    dep = find_depressions(
        grid, np.where(valid, z, 0.0), valid, seeds,
        min_depth_m=cfg.landforms.lake_min_depth_m, min_area_m2=cfg.landforms.lake_min_area_km2 * 1e6,
    )
    lakes = dep.labels > 0

    # Basins & main basin
    basins, terminals, basin_area = net_mod.drainage_basins(fr, land)
    if outlet_cell is None:
        outlet_cell = int(terminals[0])
        main = basins == 1
    else:
        main = fr.upstream_mask(outlet_cell) & land
    prod.main_outlet = outlet_cell
    prod.main_basin = main
    log(f"[hydro] main basin {main.sum() * grid.cell_area / 1e6:,.0f} km2")

    # River network
    net = net_mod.extract_network(fr, hy.stream_threshold_km2 * 1e6, land)
    prod.network = net
    links = net.links
    in_main = main.ravel()[links["head_cell"]]
    links["in_main_basin"] = in_main.astype(np.int64)
    lake_of_link = np.zeros(net.nlinks, dtype=np.int64)
    lk_cells = net.link_cells
    lake_ids = dep.labels.ravel()[lk_cells]
    has_lake = lake_ids > 0
    lake_of_link[net.link_of_cell.ravel()[lk_cells[has_lake]]] = lake_ids[has_lake]
    links["lake_id"] = lake_of_link
    q, w, d = bankfull_geometry(links["area_out_km2"], cfg.landforms)
    links["bankfull_q_m3s"], links["bankfull_width_m"], links["bankfull_depth_m"] = q, w, d
    log(f"[hydro] {net.nlinks:,} links, max Strahler order {int(links['strahler'].max())}")

    # Pfafstetter coding of the main basin
    main_links = np.flatnonzero(in_main)
    root = int(main_links[np.argmax(links["area_out_km2"][main_links])]) if main_links.size else -1
    codes = net_mod.pfafstetter(net, root, hy.pfafstetter_levels) if root >= 0 else np.zeros((net.nlinks, hy.pfafstetter_levels), int)
    prod.pfaf_codes = codes
    for lv in range(hy.pfafstetter_levels):
        links[f"pfaf_l{lv + 1}"] = codes[:, lv]

    # Terrain derivatives
    slope, aspect = morph.slope_aspect(np.where(valid, z, np.nanmean(z[valid])), grid.cellsize)
    hand = morph.hand(fr, net.stream)
    is_outlet = np.zeros(grid.shape, bool)
    is_outlet.flat[outlet_cell] = True
    dist_out = morph.flow_distance_to(fr, is_outlet)

    prod.add("elevation", z.astype(np.float32), "m", "Terrain surface (ice surface on glaciers, bathymetry at sea), orthometric heights", -9999.0)
    prod.add("flow_direction_d8", fr.d8, "ESRI D8 code", "Steepest-descent receiver on the Priority-Flood+eps surface (1=E,2=SE,4=S,8=SW,16=W,32=NW,64=N,128=NE; 0=outlet)", 0, "hydrography")
    prod.add("flow_accumulation_km2", (fr.area / 1e6).astype(np.float32), "km2", "Upstream drainage area including the cell", -1.0, "hydrography")
    prod.add("strahler_order", net.strahler.astype(np.uint8), "order", f"Strahler order of channel cells (initiation area {hy.stream_threshold_km2} km2); 0 off-network", 0, "hydrography")
    prod.add("link_catchment", net.link_catchment.astype(np.int32), "link id", "River link whose local catchment contains the cell (-1 none)", -1, "hydrography")
    prod.add("drainage_basin", basins.astype(np.int32), "basin rank", "Terminal outlet each cell drains to, ranked by area (1 = largest)", 0, "hydrography")
    prod.add("main_basin_mask", main.astype(np.uint8), "bool", "Cells draining to the main basin outlet", 0, "hydrography")
    for lv in range(hy.pfafstetter_levels):
        pf = net_mod.rasterize_link_attribute(net, codes[:, lv].astype(np.int32), 0)
        pf = np.where(main, pf, 0).astype(np.int32)
        prod.add(f"pfafstetter_l{lv + 1}", pf, "code", f"Pfafstetter sub-basin code, level {lv + 1} (Verdin & Verdin, 1999)", 0, "hydrography")
    prod.add("hand_m", np.where(valid, hand, np.nan).astype(np.float32), "m", "Height Above Nearest Drainage", -9999.0, "hydrography")
    prod.add("flow_distance_to_outlet_km", np.where(np.isfinite(dist_out), dist_out / 1e3, -1).astype(np.float32), "km", "Flow-path distance to the main outlet (-1 outside the main basin)", -1.0, "hydrography")
    prod.add("slope_deg", np.degrees(np.arctan(slope)).astype(np.float32), "deg", "Terrain slope (Horn, 1981)", -9999.0)
    prod.add("aspect_deg", aspect.astype(np.float32), "deg", "Downslope bearing clockwise from north", -9999.0)
    prod.add("lake_id", dep.labels.astype(np.int32), "lake id", "Natural lakes (closed depressions >= min depth/area, filled to spill level)", 0, "hydrography")
    prod.add("lake_depth_m", dep.depth.astype(np.float32), "m", "Lake water depth at spill level", 0.0, "hydrography")
    prod.add("sea_mask", sea.astype(np.uint8), "bool", "Ocean", 0)

    # Tables
    prod.tables["river_links"] = _columns_to_rows(links, grid)
    nodes = dict(net.nodes)
    nodes["type_name"] = np.array([net_mod.NODE_TYPES[t] for t in nodes["type"]])
    nodes["in_main_basin"] = main.ravel()[nodes["cell"]].astype(np.int64)
    prod.tables["river_nodes"] = _columns_to_rows(nodes, grid)
    prod.tables["lakes"] = _lake_table(grid, fr, dep, main)
    prod.tables["subbasins"] = _subbasin_table(prod, z, levels=min(2, hy.pfafstetter_levels))

    # Morphometric validation
    log("[morph] geomorphic validation metrics")
    stream = net.stream
    prof = morph.main_stem_profile(fr, _mouth_cell(fr, outlet_cell, land), hy.stream_threshold_km2 * 1e6)
    prod.profile = prof
    relief = float(np.nanmax(np.where(main, z, np.nan)) - np.nanmin(np.where(main, z, np.nan)))
    rep = {
        "basin": morph.basin_shape_metrics(main, grid.cellsize, float(prof["distance_km"][-1]), relief),
        "relief_m": relief,
        "elevation_m": {
            "min": float(np.nanmin(np.where(main, z, np.nan))),
            "mean": float(np.nanmean(np.where(main, z, np.nan))),
            "max": float(np.nanmax(np.where(main, z, np.nan))),
        },
        "main_stem": {
            "length_km": float(prof["distance_km"][-1]),
            "source_elevation_m": float(prof["z_m"][-1]),
            "mean_gradient": float((prof["z_m"][-1] - prof["z_m"][0]) / max(prof["distance_km"][-1] * 1e3, 1.0)),
        },
        "network": {
            "channel_initiation_km2": hy.stream_threshold_km2,
            "links_in_main_basin": int(main_links.size),
            "drainage_density_km_per_km2": float(links["length_m"][main_links].sum() / 1e3 / max(main.sum() * grid.cell_area / 1e6, 1e-9)),
            "max_strahler_order": int(links["strahler"][main_links].max()) if main_links.size else 0,
        },
        "hack": morph.hack_law(fr, stream, main, 20 * hy.stream_threshold_km2 * 1e6),
        "horton": morph.horton_ratios(net, main_links),
        "hypsometry": morph.hypsometry(z, main),
        "lakes": {"count": len(prod.tables["lakes"]), "total_area_km2": float(sum(r["area_km2"] for r in prod.tables["lakes"]))},
    }
    rep["slope_area"] = morph.slope_area(fr, stream, main, ~lakes)
    rep["checks"] = validation_checks(rep)
    prod.report = rep
    log(f"[hydro] analysis done in {time.time() - t0:.1f}s")
    return prod


def _mouth_cell(fr: FlowRouting, outlet: int, land: np.ndarray) -> int:
    """Land cell where the main river leaves the land (largest land donor of the outlet)."""
    if land.ravel()[outlet]:
        return outlet
    donors = np.flatnonzero((fr.rec == outlet) & land.ravel())
    return int(donors[np.argmax(fr.area.ravel()[donors])]) if donors.size else outlet


def _columns_to_rows(cols: dict, grid: RasterGrid) -> list[dict]:
    keys = list(cols)
    n = len(cols[keys[0]]) if keys else 0
    rows = []
    for i in range(n):
        row = {}
        for k in keys:
            v = cols[k][i]
            row[k] = v.item() if hasattr(v, "item") else v
        rows.append(row)
    return rows


def _lake_table(grid, fr, dep, main):
    rows = []
    n = dep.level.size - 1
    if n <= 0:
        return rows
    idx = np.arange(1, n + 1)
    lab = dep.labels
    cnt = ndimage.sum(np.ones(lab.shape), lab, idx)
    vol = ndimage.sum(dep.depth, lab, idx) * grid.cell_area
    maxd = ndimage.maximum(dep.depth, lab, idx)
    rec = fr.rec
    lab1 = lab.ravel()
    area = fr.area.ravel()
    cells = np.flatnonzero(lab1 > 0)
    outflow = cells[lab1[rec[cells]] != lab1[cells]]  # lake cells draining out of the lake
    best = {}
    for c in outflow:
        k = lab1[c]
        if k not in best or area[c] > area[best[k]]:
            best[k] = c
    for k in idx:
        c = best.get(k, -1)
        x, y = grid.xy_flat(c) if c >= 0 else (np.nan, np.nan)
        rows.append(
            {
                "lake_id": int(k),
                "surface_elevation_m": float(dep.level[k]),
                "area_km2": float(cnt[k - 1] * grid.cell_area / 1e6),
                "volume_mcm": float(vol[k - 1] / 1e6),
                "max_depth_m": float(maxd[k - 1]),
                "mean_depth_m": float(vol[k - 1] / max(cnt[k - 1] * grid.cell_area, 1.0)),
                "outlet_x": float(x),
                "outlet_y": float(y),
                "catchment_area_km2": float(area[c] / 1e6) if c >= 0 else float("nan"),
                "in_main_basin": int(main.ravel()[c]) if c >= 0 else 0,
            }
        )
    return rows


def _subbasin_table(prod: BasinProducts, z, levels: int):
    rows = []
    cs2 = prod.grid.cell_area / 1e6
    for lv in range(1, levels + 1):
        pf = prod.layers[f"pfafstetter_l{lv}"].data
        codes = np.unique(pf[pf > 0])
        if codes.size == 0:
            continue
        cnt = ndimage.sum(np.ones(pf.shape), pf, codes)
        zmean = ndimage.mean(z, pf, codes)
        zmax = ndimage.maximum(z, pf, codes)
        zmin = ndimage.minimum(z, pf, codes)
        for i, c in enumerate(codes):
            rows.append(
                {
                    "level": lv,
                    "pfafstetter": int(c),
                    "kind": "tributary" if int(c) % 2 == 0 else "inter-basin",
                    "area_km2": float(cnt[i] * cs2),
                    "z_mean_m": float(zmean[i]),
                    "z_min_m": float(zmin[i]),
                    "z_max_m": float(zmax[i]),
                }
            )
    return rows


def build_synthetic_basin(cfg: PipelineConfig, log=print) -> BasinProducts:
    """Grow and analyse a Synthetic Reference Basin."""
    t_start = time.time()
    grid, z, fields = synthesize_terrain(cfg, log)
    sea, fixed = fields.sea, fields.fixed
    log("[landforms] floodplains, lakes, delta")
    z, floodplain = shape_floodplains(grid, z, sea, fixed, cfg.landforms)
    z, lake_sites = carve_lakes(grid, z, sea, fixed, fields.plain_weight, cfg.landforms, cfg.seed)
    z, sea, fixed, delta = build_delta(grid, z, sea, fixed, cfg.landforms, cfg.seed)
    floodplain &= ~sea
    valid = np.ones(grid.shape, bool)
    prod = analyse_terrain(
        grid, z, valid=valid, seeds=fixed, sea=sea, cfg=cfg, basin_id=cfg.basin_id, name=cfg.name,
        synthetic=True, log=log,
    )
    # slope-area concavity on bedrock channels only (the plain has its own k_s)
    fr, net, main = prod.routing, prod.network, prod.main_basin
    lakes_mask = prod.layers["lake_id"].data > 0
    prod.report["slope_area"] = morph.slope_area(fr, net.stream, main, (fields.plain_weight < 0.1) & ~lakes_mask)
    prod.report["slope_area"]["note"] = "bedrock channels; imposed m/n = %.2f" % cfg.tectonics.m
    prod.report["checks"] = validation_checks(prod.report)

    land = ~sea
    slope = np.tan(np.radians(prod.layers["slope_deg"].data.astype(np.float64)))
    hand = prod.layers["hand_m"].data.astype(np.float64)
    lakes = prod.layers["lake_id"].data > 0

    # --- climate normals -----------------------------------------------------
    log("[climate] temperature, orographic precipitation (LT model), PET")
    lat, lon = _lat_lon_grids(grid)
    dist_coast = ndimage.distance_transform_edt(~sea) * grid.cellsize
    clim = climate_mod.climate_normals(z, sea, lat, dist_coast, grid.cellsize, cfg.climate)
    for nm_, arr, units, desc in (
        ("precip_annual_mm", clim.precip_annual_mm, "mm/yr", "Mean annual precipitation (background + orographic)"),
        ("t_annual_c", clim.t_annual_c, "degC", "Mean annual near-surface air temperature"),
        ("t_summer_c", clim.t_summer_c, "degC", "Mean warm-season (JJA) air temperature"),
        ("t_winter_c", clim.t_winter_c, "degC", "Mean cold-season (DJF) air temperature"),
        ("pet_annual_mm", clim.pet_annual_mm, "mm/yr", "Reference evapotranspiration (Hargreaves-Samani)"),
        ("aridity_index", clim.aridity_index, "-", "P / PET (UNEP aridity index)"),
    ):
        prod.add(nm_, np.where(land, arr, np.nan).astype(np.float32), units, desc, -9999.0, "climate")

    # --- cryosphere ------------------------------------------------------------
    log("[cryosphere] equilibrium-line altitude, glacier extent, ice thickness")
    gamma = cfg.climate.lapse_rate_k_per_km / 1000.0
    cr = cryo_mod.glaciers(fr, z, slope, clim.t_summer_c, clim.t_winter_c, clim.precip_annual_mm, gamma, cfg.cryosphere)
    glacier = cr.glacier & land
    prod.add("glacier_mask", glacier.astype(np.uint8), "bool", "Steady-state glacier extent (mass-balance routing)", 0, "cryosphere")
    prod.add("ice_thickness_m", np.where(glacier, cr.ice_thickness_m, 0).astype(np.float32), "m", "Ice thickness (perfect plasticity, Haeberli & Hoelzle 1995)", 0.0, "cryosphere")
    prod.add("glacier_id", np.where(glacier, cr.glacier_labels, 0).astype(np.int32), "glacier id", "Individual glaciers separated along ice divides (see tables/glaciers.csv)", 0, "cryosphere")
    prod.add("ela_m", np.where(land, cr.ela_m, np.nan).astype(np.float32), "m", "Local equilibrium-line altitude (Ohmura et al., 1992)", -9999.0, "cryosphere")
    prod.add("mass_balance_mwe", np.where(land, cr.mass_balance_mwe, np.nan).astype(np.float32), "m w.e./yr", "Climatic surface mass balance", -9999.0, "cryosphere")
    prod.add("seasonal_snow_mask", (cr.seasonal_snow & land).astype(np.uint8), "bool", "Seasonal snow zone (cold-season mean < 0 C)", 0, "cryosphere")
    prod.tables["glaciers"] = cr.inventory

    # --- settlements + land cover ---------------------------------------------
    log("[landuse] land cover, settlements, industry")
    akm2 = fr.area / 1e6
    river_mask = net.stream & (akm2 >= 300.0)
    conf_cells = net.nodes["cell"][(net.nodes["type"] == net_mod.NODE_CONFLUENCE) & (net.nodes["area_km2"] >= 1000.0)]
    conf_mask = np.zeros(grid.shape, bool)
    conf_mask.flat[conf_cells] = True
    _, wbf, _ = bankfull_geometry(akm2, cfg.landforms)
    river_water = net.stream & (wbf >= 0.5 * grid.cellsize)
    t_ann, t_sum = clim.t_annual_c, clim.t_summer_c
    pre_lc = lc_mod.classify(
        seed=cfg.seed, cellsize=grid.cellsize, z=z, slope=slope, hand=np.nan_to_num(hand, nan=1e3), sea=sea,
        lakes=lakes, river_water=river_water, glacier=glacier, floodplain=floodplain, delta=delta.mask,
        t_annual_c=t_ann, t_summer_c=t_sum, aridity=clim.aridity_index,
    )
    excluded = sea | lakes | glacier | (pre_lc == 90) | (pre_lc == 95) | river_water | (np.degrees(np.arctan(slope)) > 8.0)
    urban, industrial, settlements, _ = settle_mod.place_settlements(
        seed=cfg.seed, grid=grid, z=z, slope=slope, hand=np.nan_to_num(hand, nan=1e3), river_mask=river_mask,
        river_area_km2=akm2, confluence_mask=conf_mask, sea=sea, excluded=excluded, downstream_rec=fr.rec,
        cfg=cfg.settlements,
    )
    if settlements:
        from pyproj import Transformer

        tr = Transformer.from_crs(grid.crs, "EPSG:4326", always_xy=True)
        for row in settlements:
            row["lon"], row["lat"] = (float(v) for v in tr.transform(row["x"], row["y"]))
    built = (urban > 0) | (industrial > 0)
    lc = lc_mod.classify(
        seed=cfg.seed, cellsize=grid.cellsize, z=z, slope=slope, hand=np.nan_to_num(hand, nan=1e3), sea=sea,
        lakes=lakes, river_water=river_water, glacier=glacier, floodplain=floodplain, delta=delta.mask,
        t_annual_c=t_ann, t_summer_c=t_sum, aridity=clim.aridity_index, built_up=built,
    )
    prod.add("landcover", lc, "WorldCover class", "Land cover (ESA WorldCover class codes)", 0, "landuse")
    prod.add("urban_id", urban.astype(np.int32), "settlement id", "Built-up footprint of each settlement", 0, "landuse")
    prod.add("industrial_id", industrial.astype(np.int32), "settlement id", "Industrial zone attached to a settlement", 0, "landuse")
    prod.add("floodplain_mask", floodplain.astype(np.uint8), "bool", "Geomorphic floodplain (valley flats of large rivers)", 0, "hydrography")
    prod.add("delta_mask", delta.mask.astype(np.uint8), "bool", "Delta plain", 0, "hydrography")
    prod.tables["settlements"] = settlements
    prod.tables["landcover_classes"] = lc_mod.class_table()

    # --- subsurface ---------------------------------------------------------------
    log("[subsurface] soil, alluvium, bedrock")
    sub = sub_mod.build_subsurface(z, slope, hand, fields.plain_weight, sea, prod.layers["ice_thickness_m"].data, grid.cellsize, cfg.subsurface)
    hsg = _hydrologic_soil_group(sub, slope, hand, floodplain, delta.mask, glacier, sea)
    prod.add("soil_depth_m", np.where(land, sub.soil_depth_m, 0).astype(np.float32), "m", "Soil / regolith thickness", -9999.0, "subsurface")
    prod.add("alluvium_thickness_m", sub.alluvium_thickness_m.astype(np.float32), "m", "Unconsolidated sediment (aquifer) thickness", -9999.0, "subsurface")
    prod.add("bedrock_top_m", sub.bedrock_top_m.astype(np.float32), "m", "Elevation of the top of consolidated bedrock", -9999.0, "subsurface")
    prod.add("hydrogeologic_unit", sub.unit, "unit id", "Dominant near-surface hydrogeologic unit", 0, "subsurface")
    prod.add("hydrologic_soil_group", hsg, "1=A..4=D", "NRCS hydrologic soil group", 0, "subsurface")
    prod.tables["hydrogeologic_units"] = [
        {"unit_id": k, **v} for k, v in sub_mod.HYDROGEOLOGIC_UNITS.items()
    ]
    # Tectonic provenance of the synthetic terrain
    prod.add("uplift_mm_yr", (fields.uplift * 1e3).astype(np.float32), "mm/yr", "Rock uplift rate used to grow the terrain (synthetic provenance)", -9999.0, "provenance")

    # --- report -----------------------------------------------------------------------
    main = prod.main_basin
    cs2 = grid.cell_area / 1e6
    rep = prod.report
    rep["climate"] = {
        **clim.meta,
        "basin_mean_precip_mm": float(np.mean(clim.precip_annual_mm[main])),
        "basin_max_precip_mm": float(np.max(clim.precip_annual_mm[main])),
        "basin_mean_t_c": float(np.mean(clim.t_annual_c[main])),
        "basin_mean_pet_mm": float(np.mean(clim.pet_annual_mm[main])),
    }
    gl_in = glacier & main
    vol_inv = sum(g["volume_km3"] for g in cr.inventory)
    vol_scl = sum(g["volume_scaling_km3"] for g in cr.inventory)
    rep["cryosphere"] = {
        "glacier_area_km2": float(gl_in.sum() * cs2),
        "glacier_fraction_of_basin": float(gl_in.sum() / max(main.sum(), 1)),
        "ice_volume_km3_all": float(vol_inv),
        "ice_volume_scaling_km3_all": float(vol_scl),
        "ela_mean_on_glaciers_m": float(np.mean(cr.ela_m[glacier])) if glacier.any() else None,
        "seasonal_snow_fraction_of_basin": float((cr.seasonal_snow & main).sum() / max(main.sum(), 1)),
    }
    lc_main = lc[main]
    rep["landcover_fraction"] = {lc_mod.WORLDCOVER[c]: float((lc_main == c).mean()) for c in lc_mod.WORLDCOVER}
    rep["settlements"] = {
        "count": len(settlements),
        "population_total": int(sum(s["population"] for s in settlements)),
        "urban_area_km2": float((urban > 0).sum() * cs2),
        "industrial_area_km2": float((industrial > 0).sum() * cs2),
    }
    rep["landforms"] = {
        "floodplain_area_km2": float((floodplain & main).sum() * cs2),
        "delta_area_km2": float(delta.mask.sum() * cs2),
        "delta_apex_rc": list(delta.apex_rc),
        "lake_sites": [s.__dict__ for s in lake_sites],
    }
    rep["checks"] = validation_checks(rep)
    rep["provenance"] = {
        "generator": f"basin_geo {__version__}",
        "seed": cfg.seed,
        "runtime_s": round(time.time() - t_start, 1),
        "grid": grid.to_dict(),
    }
    log(f"[pipeline] synthetic basin built in {time.time() - t_start:.0f}s")
    return prod


def _hydrologic_soil_group(sub, slope, hand, floodplain, delta, glacier, sea):
    hsg = np.full(slope.shape, 2, dtype=np.uint8)  # B: loams by default
    hsg[sub.soil_depth_m < 0.8] = 3  # C: thin soils
    hsg[(sub.soil_depth_m < 0.3) | glacier] = 4  # D: rock / ice
    hsg[sub.unit == sub_mod.UNIT_VALLEY_FILL] = 1  # A: gravels
    hsg[floodplain & (np.nan_to_num(hand, nan=99) < 2.0)] = 4  # D: back-swamp clays
    hsg[delta & ~sea] = 3
    hsg[sea] = 0
    return hsg


def validation_checks(rep: dict) -> list[dict]:
    """Compare geomorphic metrics with ranges observed in real river basins."""
    out = []

    def check(name, value, lo, hi, ref):
        ok = value is not None and np.isfinite(value) and lo <= value <= hi
        out.append({"metric": name, "value": None if value is None else float(value), "expected": [lo, hi], "pass": bool(ok), "reference": ref})

    check("Hack exponent h", rep["hack"]["exponent_h"], 0.45, 0.65, "Hack (1957); Rigon et al. (1996)")
    if "bifurcation_ratio" in rep["horton"]:
        check("Horton bifurcation ratio R_B", rep["horton"]["bifurcation_ratio"], 3.0, 5.0, "Horton (1945); Strahler (1957)")
        check("Horton length ratio R_L", rep["horton"]["length_ratio"], 1.5, 3.5, "Horton (1945)")
        check("Horton area ratio R_A", rep["horton"]["area_ratio"], 3.0, 6.0, "Schumm (1956)")
    check("Concavity index theta", rep["slope_area"]["concavity_theta"], 0.35, 0.65, "Flint (1974); Whipple (2004)")
    # Large basins with extensive lowland plains below very high ranges (e.g.
    # the Ganga, Indus) have low integrals; < 0.05 would indicate an artefact.
    check("Hypsometric integral", rep["hypsometry"]["hypsometric_integral"], 0.05, 0.6, "Strahler (1952)")
    return out
