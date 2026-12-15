# ADR-0004: Coordinate reference systems, vertical datums and numeric precision

- Status: accepted (Phase 1)

## Decision

1. **Computation** happens on square-celled grids in a *projected* CRS in metres:
   a local Transverse Mercator centred on the basin (synthetic basins; scale error
   < 0.05 % within 200 km of the central meridian) or the UTM zone / national grid of
   a real basin. Slopes, lengths and areas are never computed in degrees.
2. **Interchange** of vectors uses RFC 7946 GeoJSON (WGS84 lon/lat); tables carry
   projected x/y for the simulation core.
3. **Rendering** uses Cesium for Unreal's ECEF georeference for basin-scale
   context and UE5 Large World Coordinates (double precision) for landscapes;
   local engineering frames are used for hero assets (dams) to keep float32 meshes
   precise.
4. **Vertical datum**: heights are orthometric (EGM2008 for Copernicus DEM). Cesium
   World Terrain is ellipsoidal (WGS84); conversions use the EGM2008 geoid grid and
   are recorded in the manifest (`vertical_datum`). Mixing datums silently can shift
   water surfaces by tens of metres.
5. **Precision**: float64 for all hydrological conditioning and solvers; float32 for
   stored continuous rasters; integer codes for categorical layers.
6. **Synthetic basins** are anchored at a configurable geodetic point (default
   28 N, 40 W - open ocean) so latitude-dependent physics (solar radiation, day
   length) is realistic while the terrain can never be confused with a real place.

## Consequences

Every product is georeferenced and loadable in QGIS/PostGIS; each basin may use a
different projected CRS (recorded per basin in PostGIS).
