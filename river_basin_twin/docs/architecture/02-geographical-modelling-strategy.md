# 02 · Geographical modelling strategy

How the River Basin Digital Twin builds its geography - terrain, rivers,
watersheds and the static environment - for both a **synthetic reference
basin** and **real basins**, and how that geography feeds hydrology,
hydraulics, infrastructure and Unreal Engine 5.

Phase 1 of this strategy is implemented in [`geo/`](../../geo) (`basin_geo`
package); results are in [Phase 1 results](../phase1-results.md).

---

## 1. What the geography must provide

Each downstream model needs specific geographic products. The pipeline is
designed backwards from these needs:

| Consumer | Needs | Phase 1 product |
|---|---|---|
| Hydrology (Phase 3) | Sub-basins/HRUs, elevation bands, land cover, soils, climate normals, glacier extents | `pfafstetter_l1..3`, `link_catchment`, `landcover`, `hydrologic_soil_group`, `precip_annual_mm`, `t_*_c`, `glacier_mask`, `ela_m` |
| Routing & 1D hydraulics (Phases 2-4) | Network topology, reach lengths & slopes, bankfull geometry, valley cross-sections | `flow_direction_d8`, `river_links`/`river_nodes` tables, bankfull Q/W/D per link, DEM for sections |
| 2D floodplain hydraulics (Phases 4, 7) | Flood-prone terrain, floodplain extents, roughness | `hand_m`, `floodplain_mask`, `landcover` → Manning n table |
| Reservoirs & dams (Phase 5) | Valley geometry, storage-elevation curves, natural lakes | DEM, `lake_id`/`lake_depth_m`, lakes table |
| Irrigation & demand (Phase 6) | Command areas, settlements, industry | `landcover` (cropland), `urban_id`, `industrial_id`, settlements table |
| Groundwater (Phase 3) | Aquifer geometry & properties | `alluvium_thickness_m`, `bedrock_top_m`, `hydrogeologic_unit` + properties table |
| Sediment & environment (Phase 8) | Slopes, erodibility, wetlands, delta | `slope_deg`, `uplift_mm_yr` (synthetic), wetland/mangrove classes, `delta_mask` |
| Visualisation | Heightfields at several scales, material masks, vectors | `ue5/` heightmap + weightmaps, `cesium/terrain_wgs84.tif`, GeoJSON layers |

---

## 2. Two kinds of basin, one pipeline

```mermaid
flowchart LR
    subgraph SRB["Synthetic Reference Basin"]
      A1["Tectonic layout<br/>(uplift, erodibility, sea)"] --> A2["Stream-power LEM<br/>spin-up 1 km → refine 250 m"] --> A3["Landforms<br/>floodplains · lakes · delta"]
    end
    subgraph RWB["Real-world basin"]
      B1["DEM tiles<br/>(Copernicus, FABDEM, LiDAR)"] --> B2["Mosaic · reproject<br/>· void fill"] --> B3["(Phase 2) stream burning<br/>bridge removal"]
    end
    A3 --> C["Shared back end<br/>Priority-Flood+ε · D8 · accumulation<br/>network · watersheds · HAND · morphometry"]
    B3 --> C
    C --> E["Environment layers<br/>synthetic: modelled<br/>real: ingested datasets"]
    E --> P[("Basin Data Package")]
```

| | Synthetic Reference Basin (SRB) | Real-world basin (RWB) |
|---|---|---|
| Purpose | Teaching, demos, controlled experiments, every feature of the brief in one basin, no data licences | Digital twin of an actual river; calibration against observations |
| Terrain | Grown by a landscape-evolution model (§5) | Public DEMs (§7) |
| Environment layers | Modelled (climate, glaciers, land cover, settlements, subsurface) | Ingested (ERA5/CHIRPS, RGI, ESA WorldCover, SoilGrids, census/OSM) |
| Validation | Geomorphic scaling laws (§13) | Published catchment areas, gauges, mapped hydrography |
| Status | Phase 1 complete (`srb01`) | Phase 1 terrain + hydrography complete (Lake Geneva validation) |

Both produce the **same package layout**, so every later phase works on either.

---

## 3. Spatial reference framework

1. **Computation CRS** - projected, metric, square cells.
   - Synthetic: local Transverse Mercator centred on the basin
     (`+proj=tmerc +lat_0=28 +lon_0=-40 ...`); the default anchor lies over the
     open Atlantic so a synthetic basin can never overlap a real place, while
     latitude (28° N) gives realistic solar geometry.
   - Real: the UTM zone of the basin centre (default) or a national grid /
     Lambert Azimuthal Equal-Area for basins spanning several UTM zones.
2. **Interchange** - RFC 7946 GeoJSON (WGS84). Projected x/y are kept in the
   CSV tables for the simulation core.
3. **Rendering** - Cesium (ECEF) for globe-scale context; UE5 Large World
   Coordinates for landscapes; local engineering frames for hero assets.
4. **Vertical datum** - orthometric heights (Copernicus DEM: EGM2008).
   Cesium World Terrain uses ellipsoidal heights; the EGM2008 undulation
   (≈ +47 to +50 m over the Alps, -100 to +80 m globally) must be applied when
   mixing the two, otherwise rivers float or sink by tens of metres.
5. **Precision** - float64 for conditioning and solvers. The Priority-Flood+ε
   gradients across flats are ~10^-13 m, far below float32 resolution, so
   **flow directions are exported explicitly** (`flow_direction_d8`) and must
   not be recomputed from the stored float32 DEM.

---

## 4. Multi-resolution grid hierarchy

| Level | Resolution | Extent | Used for | Source |
|---|---|---|---|---|
| L0 Climate | 5-25 km | Region | Forcing, weather generator, CMIP6 deltas | ERA5-Land, CHIRPS, CMIP6 / LT model (synthetic) |
| L1 Hydrology | HRUs (≈ 1-50 km²) on a 1 km raster | Basin | Snow, soil, ET, recharge | Aggregated from L2 |
| L2 Terrain & routing | 90-250 m | Basin + margin | Conditioning, network, watersheds, Phase 1 package | Copernicus GLO-90 / synthetic 250 m |
| L3 Floodplain hydraulics | 10-30 m (quadtree / unstructured) | 2D flood domains along rivers | 2D SWE, inundation | Copernicus GLO-30 / FABDEM / L2 + refinement |
| L4 Engineering sites | 0.5-2 m | Dams, barrages, cities, delta mouths | Structure geometry, detailed hydraulics, hero visuals | LiDAR / photogrammetry / procedural refinement |

Rules: finer levels are **nested** in coarser ones and inherit their
georeference; conservation across levels is enforced by the coupler
(fluxes); every level is stored as tiled COG (256 × 256 blocks, overviews),
which both GDAL and the streaming renderer read efficiently.

---

## 5. Terrain synthesis for the reference basin

### 5.1 Why grow terrain instead of drawing it

Noise-based terrain (fBm, ridged multifractals) has no drainage physics: its
river networks violate Hack's and Horton's laws, contain spurious pits and
have unrealistic slope-area relations - which bias runoff timing, flood peaks
and sediment yields. The reference basin is instead **grown** by competition
between rock uplift and fluvial incision ([ADR-0005](adr/0005-synthetic-terrain-from-landscape-evolution.md)).

### 5.2 Model

$$
\frac{\partial z}{\partial t} = U(x,y) - K(x,y)\,A^{m}\,S^{n}, \qquad n = 1,\; m/n = 0.45
$$

- Solved with the implicit O(N) scheme of Braun & Willett (2013): receivers
  from D8 steepest descent, cells processed downstream-first,
  `z_i = (z_i + U dt + F z_r) / (1 + F)`, `F = K dt A^m / L`.
- Depressions are filled every step (Priority-Flood+ε; instant lake
  sedimentation), so drainage always reaches base level.
- **Threshold hillslopes**: slopes along flow paths are capped at
  S_c = 0.75 (≈ 37°), the landslide-limited regime of rapidly uplifting ranges
  (Burbank et al., 1996; Montgomery, 2001).
- **Concavity** m/n = 0.45 is the reference concavity used in channel
  steepness studies (Wobus et al., 2006); steady-state slopes follow
  S = (U/K) A^-0.45.

### 5.3 Tectonic layout of `srb01`

A horseshoe of ranges around a foreland plain that drains east through a gap
in low coastal hills - the layout of many large basins (Po, parts of the
Ganga):

| Element | Uplift | Result |
|---|---|---|
| Northern range (asymmetric: steep foreland flank, broad hinterland) | 4 mm/yr ± 35 % along strike | Peaks to ~8,100 m, glaciated |
| Western range | 1 mm/yr | ~3,000 m, rain-fed headwaters |
| Southern upland | 0.5 mm/yr | Rolling plateau, dry (rain shadow) |
| Coastal hills with outlet gap | 0.25 mm/yr | Forces a single trunk to the sea |
| Plain | 0.02 mm/yr with an axial trough | Trunk river along the basin axis |
| Erodibility | K_rock 1.2·10^-5 (± 30 % lithology); effective K_alluvium 2·10^-6 | Plain gradients ~1-3·10^-4, as in large alluvial rivers |

Open domain edges have base levels (a 1,500 m plateau north of the range,
low ground elsewhere) and the initial surface slopes outward beyond the
divides, so the main divides form inside the domain and rivers do not run
along its edges.

### 5.4 Two-stage solution

1. **Spin-up** on a 1 km grid (480 × 320), 220 steps × 50 kyr (11 Myr) → near
   steady state (mean |dz/dt| ≈ 10^-3 mm/yr).
2. **Refinement** on the final 250 m grid: bilinear upsampling plus
   band-limited fractal detail scaled by local relief, then 40 steps × 25 kyr so
   small catchments organise.
3. **Plain relief compression**: steady-state stream power overestimates
   interfluve relief on depositional plains; heights above the nearest
   drainage line are scaled by 0.3 on the plain (monotonic along flow paths, so
   drainage is preserved).

Random fields are generated per purpose from `(seed, purpose)` and the
tectonic fields on the 1 km grid, so all presets of a seed share mountains,
coastline and main rivers (the 500 m preset is a faithful preview of the
250 m one). Builds are bit-reproducible on a given software stack (tested).

### 5.5 Calibration targets

Peak elevation 6-8.5 km; glaciated fraction 1-5 % of the basin; main stem
500-700 km; trunk gradient 10^-4-3·10^-4 on the plain; and all geomorphic
checks of §13 inside observed ranges.

---

## 6. Landforms beyond stream power

| Landform | Method | Physical basis |
|---|---|---|
| **Floodplains** | Valley floors along rivers ≥ 1,500 km² below 900 m are cut to the river elevation plus a 0.4 m/km lateral rise, within a width of 14 × bankfull width, bounded by bluffs (max cut 40 m) | Floodplain width scales with channel width; bankfull geometry from downstream hydraulic geometry Q = kA^0.8, W = 4Q^0.5, D = 0.3Q^0.4 (Leopold & Maddock, 1953) |
| **Piedmont lake** | Overdeepened trough carved 28 km up a large tributary at the mountain front, dammed by its own sill | Glacial overdeepening of pre-Alpine lakes; level = Priority-Flood spill elevation (never prescribed) |
| **Tarns** | Small basins upstream of a rock/moraine sill high in the ranges | Cirque lakes |
| **Delta** | Lobate fan from an apex 12 km upstream of the mouth; surface grades from river level to ~0.3 m at an irregular front; steeper prodelta | River-dominated delta morphology |
| **Coast & shelf** | Irregular coastline; shelf depth 1.5 m/km to 150 m | Passive-margin shelf |
| **Glaciers** | §11.2 | Mass-balance routing |

Distributary channels on the delta, braided reaches and meander planforms are
Phase 2 (they need a vector channel model, not a D8 raster).

---

## 7. Real DEM pipeline

### 7.1 Source selection

| DEM | Res. | Type | Strengths | Caveats |
|---|---|---|---|---|
| Copernicus GLO-30 / GLO-90 | 30 / 90 m | DSM (TanDEM-X) | Global, accurate, free, COG on AWS (used in Phase 1) | Canopy & buildings, bridges dam rivers |
| FABDEM | 30 m | DTM (forest/buildings removed from GLO-30) | Better floodplains | Licence restrictions on commercial use |
| MERIT DEM / MERIT Hydro | 90 m | Error-corrected / hydro-conditioned | Global hydrography consistent with DEM | Coarser |
| HydroSHEDS v2 | 90 m (15 s) | Conditioned DEM + rivers + basins | Reference network and basin codes | Release coverage |
| National LiDAR | 0.5-2 m | DTM | Engineering scale | Partial coverage, large volumes |

### 7.2 Processing chain

1. Download tiles (`basin-geo ingest --copernicus W S E N`), mosaic with GDAL.
2. Reproject to the basin CRS at the target resolution (bilinear for heights).
3. Treat no-data and the sea as outlets; fill internal voids.
4. **Conditioning** - Priority-Flood+ε (Barnes et al., 2014) in Phase 1.
   Phase 2 adds: least-cost **breaching** (Lindsay, 2016) as an alternative to
   filling, **stream burning** of mapped rivers (HydroRIVERS/OSM), bridge and
   dam-crest removal, and lake flattening from water masks (HydroLAKES).
5. Delineate from outlets (gauges) snapped to the maximum drainage area within
   a radius.

**Observed DSM artefact (Phase 1):** in Copernicus GLO-90, Lake Geneva fills to
a spill level of ≈ 380.7 m (630 km²) instead of its ≈ 372 m surface (≈ 580 km²).
Bridge decks and the regulation weir at the outlet are the likely cause:
a DSM includes them, so they act as a sill. The basin *area* is unaffected,
but lake levels and storage from a DSM need the Phase 2 conditioning steps
above.

---

## 8. Flow routing and the river network

- **Directions**: D8 steepest descent on the conditioned surface
  (O'Callaghan & Mark, 1984) - one receiver per cell gives an unambiguous tree
  for topology. D∞/MFD (Tarboton, 1997; Quinn et al., 1991) will be used for
  hillslope wetness and distributed runoff in Phase 3, not for topology.
- **Order**: cells sorted by conditioned elevation form a valid topological
  order (every receiver is strictly lower), so accumulation, labelling and
  distances are single O(N) passes.
- **Channel initiation**: constant drainage area (default 10 km² synthetic,
  5 km² real). Slope-area initiation A·S² ≥ C (Montgomery & Dietrich, 1988) is
  available as a Phase 2 option.
- **Links and nodes**: a link runs from a source or confluence to the next
  confluence or outlet; nodes are typed (source, confluence, outlet;
  bifurcation and structure nodes appear in Phase 2/5).
- **Orders**: Strahler (1957) and Shreve (1966) magnitude per cell and link.
- **Bankfull geometry** per link (placeholder hydraulic geometry until Phase 3
  provides the ~1.5-year discharge).

**Phase 2** turns the D8 skeleton into the **hydraulic reach graph**: smoothed
and meandering centrelines, cross-sections cut from the DEM with burned
channels, cross-section spacing ≲ 20 channel widths and ≲ 0.2·D/S
(Samuels, 1990), confluence/bifurcation nodes, and the 1D/2D domain split.

---

## 9. Watershed partitioning

- **Main basin**: all cells draining to the chosen outlet.
- **Link catchments**: every cell belongs to the first link downstream - the
  atomic hydrological unit.
- **Pfafstetter coding** (Verdin & Verdin, 1999), 3 levels: the four
  largest tributaries of each unit's main stem become basins 2, 4, 6, 8
  (numbered upstream), the main-stem stretches between them inter-basins
  1, 3, 5, 7, 9. Codes are hierarchical (`code_l2 // 10 == code_l1`, tested), the
  same scheme as HydroBASINS, which makes cross-basin comparison and
  aggregation trivial.
- **HRUs** (Phase 3): link catchment × land-cover class × hydrologic soil group
  × elevation band (200-500 m bands for snow).

---

## 10. Floodplains and flood-prone terrain

- **HAND** - height above nearest drainage (Rennó et al., 2008; Nobre et al.,
  2011): elevation minus the elevation of the stream cell each cell drains to.
  Cells with HAND below a few metres along large rivers are flood-prone.
- **Geomorphic floodplain** - valley flats (§6).
- **2D domain selection** (Phase 4): union of HAND < h* along rivers above a
  drainage-area threshold, settlements' footprints and the delta, buffered,
  meshed at L3 resolution.

---

## 11. Environmental layers

### 11.1 Climate normals

- **Temperature**: sea-level climatology − 6.5 K/km lapse rate − latitudinal
  gradient; warm- and cold-season offsets.
- **Precipitation**: background (decaying with distance from the coast) plus
  orographic precipitation from the **linear theory** of Smith & Barstad (2004)
  solved in Fourier space, with the uplift sensitivity C_w and vapour scale
  height H_w computed from thermodynamics (Magnus-Tetens saturation vapour
  pressure, moist-adiabatic lapse rate). Two documented corrections for very
  high terrain, where linear theory overestimates: condensation scaled by the
  vapour remaining above the surface, exp(−z/H_w), and a soft cap of
  6,000 mm/yr representing moisture supply.
- **PET**: Hargreaves-Samani with FAO-56 extraterrestrial radiation (tested
  against FAO-56 Example 8).

### 11.2 Cryosphere

1. Equilibrium-line temperature from annual precipitation:
   P = 645 + 296 T + 9 T² (Ohmura, Kasser & Funk, 1992).
2. Linear mass balance b = β (z − ELA), β = 0.007 m w.e./m.
3. **Mass-balance routing** down the D8 network: a cell is glacierised while the
   cumulative upstream balance is positive; snow on rock walls steeper than 45°
   avalanches downslope; tongue width scales with ice flux (W ∝ √Q).
4. Glaciers separated along ice divides (by terminus), as in RGI.
5. Ice thickness by perfect plasticity with the Haeberli & Hoelzle (1995) basal
   shear stress and an iteratively smoothed ice-surface slope; total volume is
   checked against volume-area scaling V = 0.034 A^1.375 (Bahr et al., 1997).
6. Seasonal snow zone where the cold-season mean is below 0 °C.

### 11.3 Land cover and hydrological parameters

ESA WorldCover classes (10 Tree cover … 100 Moss & lichen) for both basin
kinds. Synthetic rules: treeline at a warm-season mean of ~6.5 °C
(Körner & Paulsen, 2004), UNEP aridity index for forest/shrub/grass, slope and
elevation limits for cropland (plains and terraced valleys), HAND/slope for
wetlands, mangroves on the warm delta front, rock walls and the nival zone as
bare. A parameter table maps each class to TR-55 curve numbers (A-D),
overland Manning n, root depth, LAI and FAO-56 crop coefficients.

### 11.4 Settlements and industry

Sites chosen by suitability (flat, 2-6 m above the flood level, near large
rivers, confluences, the coast; penalised at altitude), Zipf rank-size
populations, compact footprints grown over suitable ground at ~7,000
people/km², industrial zones on the downstream edge of the five largest towns
(where effluent matters most for water quality).

### 11.5 Subsurface

Soil/regolith thinning with slope, a foreland alluvial wedge thickening
towards the mountain front (aquifer), valley-fill aquifers in mountain
valleys, fractured bedrock below, with a hydrogeological-unit table (K, Sy,
porosity). This is the geometry for Phase 3 groundwater and for the
underground cut-away views.

---

## 12. Infrastructure siting (preview of Phases 5-6)

The geographic products already support siting analyses:

- **Dam sites** - for candidate sections on links above a drainage threshold:
  valley width at increasing heights (from the DEM), storage-elevation curve of
  the upstream impoundment (Priority-Flood fill to trial crest levels),
  dam-volume proxy; ranked by storage per unit dam volume, excluding settlements.
- **Barrages and canal heads** - on the plain trunk upstream of cropland
  command areas; canal alignments along contour-following least-cost paths.
- **Hydropower** - head and flow from the profile and drainage area.

---

## 13. Validating the geography

### 13.1 Scaling laws (every package)

| Metric | Observed range | `srb01` (250 m) | Lake Geneva (GLO-90) |
|---|---|---|---|
| Hack exponent h | 0.45-0.65 (Hack, 1957; Rigon et al., 1996) | 0.444 ✗ (borderline) | 0.569 ✓ |
| Horton bifurcation ratio | 3-5 | 4.74 ✓ | 4.37 ✓ |
| Horton length ratio | 1.5-3.5 | 2.24 ✓ | 2.37 ✓ |
| Horton area ratio | 3-6 | 5.19 ✓ | 4.89 ✓ |
| Concavity θ (Flint's law) | 0.35-0.65 | 0.51 ✓ (bedrock channels) | 0.58 ✓ |
| Hypsometric integral | 0.05-0.6 | 0.079 ✓ | 0.31 ✓ |

The synthetic Hack exponent sits just below the range because D8 flow paths
across the plain have no meander sinuosity - main-stem lengths of large
lowland rivers are underestimated by 20-50 %. Phase 2 channel planforms
address this; the check is kept as a regression signal rather than relaxed.

### 13.2 Published catchment areas (real DEM)

| Outlet | Published | Delineated (GLO-90, 90 m) | Error |
|---|---|---|---|
| Rhône at Porte du Scex (FOEN station 2009) | 5,244 km² | 5,344 km² | +1.9 % |
| Lake Geneva basin at Geneva (CIPEL) | 7,975 km² | 7,985-8,047 km² | +0.1 to +0.9 % |

The spread for Geneva comes from grid registration (two crops of the same
tiles); D8 delineation on a 90 m DSM is therefore good to about ±2 % for
basins of this size.

---

## 14. Rendering handoff

- **UE5 landscape** (`ue5/`): 16-bit heightmap (PNG + `.r16`) at a valid
  landscape size (components × 126 quads + 1, or × 254 for > 4,033 vertices),
  plus 8-bit material weightmaps (snow/ice, rock, forest, grass/shrub,
  cropland, wetland, urban, water) and `landscape.json` with exact actor scale
  and location:
  `scale_z = 12800 · (z_max − z_min) / 65535`,
  `location_z = 100 · z_min + 256 · scale_z` (cm).
- **Cesium** (`cesium/terrain_wgs84.tif`): geographic DEM for quantized-mesh
  tiling (Cesium ion or a self-hosted tiler); GeoJSON overlays load directly.
- **Vectors**: rivers with Strahler order (line width and LOD), basin and
  sub-basin boundaries, lakes, glaciers, settlements, built-up footprints.

---

## 15. Engineering-scale refinement (hero areas)

For dam sites, cities and the delta mouth, L4 terrain at 0.5-2 m is produced by:

- **Real basins**: LiDAR/photogrammetry, merged with GLO-30 and feathered.
- **Synthetic basins**: run the same LEM on the hero window at 2-10 m with
  boundary conditions from the 250 m surface (keeps drainage consistent),
  then add hillslope diffusion, scree and fan deposition, burn the channel
  with its bankfull cross-section, and place engineered surfaces
  (dam footprints, embankments, canals) from the infrastructure parameters,
  so the visual geometry *is* the simulated geometry.

---

## 16. Data products: the Basin Data Package

```
<package>/
  manifest.json      catalogue, CRS, grid, outlet, provenance, SHA-256 checksums, package_id
  report.json / .md  basin metrics and geomorphic checks
  rasters/           40 COG-style GeoTIFFs (synthetic) / 17 (real)
  tables/            river_links, river_nodes, lakes, subbasins, glaciers, settlements,
                     landcover_classes, hydrogeologic_units (CSV)
  vectors/           rivers, basin_boundary, subbasins_l1..3, lakes, glaciers, settlements,
                     built_up, sea, delta (GeoJSON, EPSG:4326)
  ue5/               heightmap.png/.r16, weightmaps/*.png, landscape.json
  cesium/            terrain_wgs84.tif (optional)
  quicklook/         overview figures
```

Validated by `schemas/basin-data-package.schema.json` (tested); loadable
into PostGIS with `basin-geo to-postgis` (verified on PostgreSQL 16/PostGIS 3.4).

---

## 17. Limitations and planned improvements

| Limitation (Phase 1) | Effect | Planned fix |
|---|---|---|
| D8 paths straight on flat plains; no meanders or distributaries | Main-stem length (Hack h) low; delta drains radially | Phase 2: vector channel planform (meander generator, distributary network), burned channels |
| Ice draped on fluvially carved bedrock | Ice surfaces too steep, volumes ~30 % below scaling | Phase 3/8: shallow-ice glacier model; glacial valley sculpting in the LEM |
| Floodplain is a geometric cut | No levees, backswamps, oxbows | Phase 2: alluvial micro-topography |
| Real DEMs are DSMs | Bridges/forests create false sills (Lake Geneva) | Phase 2: FABDEM, breaching, stream burning, water masks |
| Climate normals only | No seasonality or extremes | Phase 3: weather generator, ERA5 replay, CMIP6 deltas |
| Bankfull geometry from placeholder regional coefficients | Channel capacity uncertain | Phase 3: derived from simulated flow-duration curves |

---

## 18. References

- Bahr, D. B., Meier, M. F., Peckham, S. D. (1997). The physical basis of glacier volume-area scaling. *J. Geophys. Res.* 102(B9).
- Barnes, R., Lehman, C., Mulla, D. (2014). Priority-flood: an optimal depression-filling and watershed-labeling algorithm for digital elevation models. *Comput. Geosci.* 62.
- Braun, J., Willett, S. D. (2013). A very efficient O(n), implicit and parallel method to solve the stream power equation. *Geomorphology* 180-181.
- Burbank, D. W. et al. (1996). Bedrock incision, rock uplift and threshold hillslopes in the northwestern Himalayas. *Nature* 379.
- Flint, J. J. (1974). Stream gradient as a function of order, magnitude, and discharge. *Water Resour. Res.* 10(5).
- Hack, J. T. (1957). Studies of longitudinal stream profiles in Virginia and Maryland. USGS Prof. Paper 294-B.
- Haeberli, W., Hoelzle, M. (1995). Application of inventory data for estimating characteristics of and regional climate-change effects on mountain glaciers. *Ann. Glaciol.* 21.
- Horton, R. E. (1945). Erosional development of streams and their drainage basins. *GSA Bull.* 56.
- Körner, C., Paulsen, J. (2004). A world-wide study of high altitude treeline temperatures. *J. Biogeogr.* 31.
- Leopold, L. B., Maddock, T. (1953). The hydraulic geometry of stream channels and some physiographic implications. USGS Prof. Paper 252.
- Lindsay, J. B. (2016). Efficient hybrid breaching-filling sink removal methods for flow path enforcement in DEMs. *Hydrol. Process.* 30.
- Montgomery, D. R. (2001). Slope distributions, threshold hillslopes, and steady-state topography. *Am. J. Sci.* 301.
- Montgomery, D. R., Dietrich, W. E. (1988). Where do channels begin? *Nature* 336.
- Nobre, A. D. et al. (2011). Height Above the Nearest Drainage - a hydrologically relevant new terrain model. *J. Hydrol.* 404.
- O'Callaghan, J. F., Mark, D. M. (1984). The extraction of drainage networks from digital elevation data. *Comput. Vis. Graph. Image Process.* 28.
- Ohmura, A., Kasser, P., Funk, M. (1992). Climate at the equilibrium line of glaciers. *J. Glaciol.* 38(130).
- Quinn, P. et al. (1991). The prediction of hillslope flow paths for distributed hydrological modelling using digital terrain models. *Hydrol. Process.* 5.
- Rennó, C. D. et al. (2008). HAND, a new terrain descriptor using SRTM-DEM. *Remote Sens. Environ.* 112.
- Rigon, R. et al. (1996). On Hack's law. *Water Resour. Res.* 32(11).
- Samuels, P. G. (1990). Cross-section location in 1-D models. *Int. Conf. on River Flood Hydraulics*, Wiley.
- Shreve, R. L. (1966). Statistical law of stream numbers. *J. Geol.* 74.
- Smith, R. B., Barstad, I. (2004). A linear theory of orographic precipitation. *J. Atmos. Sci.* 61.
- Strahler, A. N. (1952). Hypsometric (area-altitude) analysis of erosional topography. *GSA Bull.* 63. / (1957) Quantitative analysis of watershed geomorphology. *Trans. AGU* 38.
- Tarboton, D. G. (1997). A new method for the determination of flow directions and upslope areas in grid DEMs. *Water Resour. Res.* 33(2).
- Verdin, K. L., Verdin, J. P. (1999). A topological system for delineation and codification of the Earth's river basins. *J. Hydrol.* 218.
- Whipple, K. X. (2004). Bedrock rivers and the geomorphology of active orogens. *Annu. Rev. Earth Planet. Sci.* 32.
- Wobus, C. et al. (2006). Tectonics from topography: procedures, promise, and pitfalls. *GSA Spec. Pap.* 398.
