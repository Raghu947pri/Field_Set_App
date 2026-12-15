# basin_geo · Phase 1 geographic modelling pipeline

Builds the geography of a river basin and exports it as a **Basin Data
Package** (BDP): terrain, hydrological conditioning, river network,
watersheds, and the static environmental layers, for a synthetic basin
grown by a landscape-evolution model or a real basin from public DEMs.

Design: [geographical modelling strategy](../docs/architecture/02-geographical-modelling-strategy.md).
Results: [Phase 1 results](../docs/phase1-results.md).

## Install

Python ≥ 3.11.

```bash
pip install -e ".[dev]"
```

Dependencies: NumPy, Numba, SciPy, rasterio (GDAL), pyproj, shapely,
matplotlib; pytest and jsonschema for tests. The Numba kernels compile on
first use (a few seconds) and are cached afterwards.

## Commands

| Command | What it does |
|---|---|
| `basin-geo build --preset srb01 --out DIR [--cesium]` | Grow the 250 m Synthetic Reference Basin and export a package (~2 min, ~170 MB) |
| `basin-geo build --preset srb01-quick --out DIR` | Same basin at 500 m (~30 s) |
| `basin-geo build --config my.toml --out DIR` | Override any parameter (see `../examples/srb01-custom.toml`) |
| `basin-geo ingest --copernicus W S E N --outlet LON LAT --out DIR` | Download Copernicus GLO-90 tiles, reproject, condition, delineate the basin above the outlet |
| `basin-geo ingest --dem a.tif b.tif --outlet LON LAT --crs EPSG:xxxx --resolution 30 --out DIR` | Same from local DEMs |
| `basin-geo to-postgis DIR --out load.sql` | SQL that loads a package into `../schemas/postgis/001_basin_core.sql` |
| `basin-geo presets` | List presets |

## Pipeline

```
terrain.py      tectonic fields → stream-power LEM (1 km spin-up → 250 m refinement) → plain relief compression
landforms.py    floodplains · piedmont lake + tarns · delta & prodelta
routing.py      Priority-Flood+ε conditioning · D8 routing · depressions (lakes)
network.py      links & nodes · Strahler/Shreve · link catchments · Pfafstetter coding
morphometry.py  slope/aspect · HAND · Hack · Horton · slope-area · hypsometry
climate.py      lapse-rate temperature · linear orographic precipitation · Hargreaves PET
cryosphere.py   Ohmura ELA · mass-balance routing · flowshed glaciers · plastic ice thickness
landcover.py    WorldCover classes + hydrological parameter table
settlements.py  site suitability · Zipf populations · compact footprints · industry
subsurface.py   soil · alluvial wedge · valley fill · bedrock · hydrogeologic units
ingest.py       real DEM mosaic/reprojection · outlet snapping
io/             GeoTIFF · GeoJSON · CSV · manifest + checksums · UE5 landscape · PostGIS SQL
kernels.py      Numba kernels (flat arrays, no Python objects - portable to the C++ core)
```

## Output package

```
manifest.json            schema rbdt-basin-data-package/0.1, CRS, grid, outlet, provenance, SHA-256 checksums
report.json, report.md   basin metrics + geomorphic checks
rasters/*.tif            elevation, flow_direction_d8, flow_accumulation_km2, strahler_order, link_catchment,
                         drainage_basin, main_basin_mask, pfafstetter_l1..l3, hand_m, flow_distance_to_outlet_km,
                         slope_deg, aspect_deg, lake_id, lake_depth_m, sea_mask, precip_annual_mm, t_annual_c,
                         t_summer_c, t_winter_c, pet_annual_mm, aridity_index, glacier_mask, ice_thickness_m,
                         glacier_id, ela_m, mass_balance_mwe, seasonal_snow_mask, landcover, urban_id,
                         industrial_id, floodplain_mask, delta_mask, soil_depth_m, alluvium_thickness_m,
                         bedrock_top_m, hydrogeologic_unit, hydrologic_soil_group, uplift_mm_yr
tables/*.csv             river_links, river_nodes, lakes, subbasins, glaciers, settlements,
                         landcover_classes, hydrogeologic_units
vectors/*.geojson        rivers, basin_boundary, subbasins_l1..l3, lakes, glaciers, settlements, built_up, sea, delta
ue5/                     heightmap.png + .r16, weightmaps/*.png, landscape.json (actor scale/location)
cesium/                  terrain_wgs84.tif (with --cesium)
quicklook/*.png          overview figures
```

Real-basin packages contain the terrain and hydrography layers; their
climate, land cover, glacier and soil layers come from datasets in later phases.

**Important:** use `flow_direction_d8`, never directions re-derived from the
float32 `elevation` raster. Flats are drained by gradients far below float32
resolution.

## Tests

```bash
pytest -q
```

Analytic kernel tests (Priority-Flood, D8 on planes, area conservation,
Strahler/Shreve, links, the stream-power steady state S = (U/K)A^-m, slope
limiter, ice routing), published reference values (FAO-56 Example 8, Ohmura
relation, linear-theory windward/lee behaviour, UE5 landscape sizes), and
end-to-end runs of the `test-tiny` preset (topology consistency, Pfafstetter
hierarchy, determinism, schema validation of the exported package).
