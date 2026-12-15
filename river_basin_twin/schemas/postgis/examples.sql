-- Example queries against a loaded Basin Data Package (see 001_basin_core.sql).
-- Load a package first:  basin-geo to-postgis <package> --out load.sql && psql -d rbdt -f load.sql
SET search_path = rbdt, public;

-- Stored basin area vs area of the boundary polygon (consistency check)
SELECT basin_id, srid, round(area_km2::numeric, 1) AS report_km2,
       round((ST_Area(boundary) / 1e6)::numeric, 1) AS polygon_km2
FROM basin ORDER BY basin_id;

-- Channel network summary of each main basin
SELECT basin_id, count(*) AS links, round(sum(length_m) / 1e3) AS channel_km, max(strahler) AS max_order
FROM river_link WHERE in_main_basin GROUP BY basin_id ORDER BY basin_id;

-- Everything upstream of the trunk link closest to 150 km from the outlet
-- (recursive walk of the link graph: the building block of upstream impact queries)
WITH RECURSIVE start AS (
    SELECT l.link_id
    FROM river_link l JOIN basin b USING (basin_id)
    WHERE l.basin_id = 'srb01' AND l.in_main_basin
      AND l.strahler = (SELECT max(strahler) FROM river_link WHERE basin_id = 'srb01')
    ORDER BY abs(ST_Distance(ST_StartPoint(l.geom), b.outlet) - 150000)
    LIMIT 1
), up AS (
    SELECT link_id FROM start
    UNION ALL
    SELECT r.link_id FROM river_link r JOIN up ON r.down_link_id = up.link_id AND r.basin_id = 'srb01'
)
SELECT count(*) AS upstream_links, round(sum(length_m) / 1e3) AS upstream_channel_km,
       max(area_out_km2) AS drainage_area_km2
FROM river_link WHERE basin_id = 'srb01' AND link_id IN (SELECT link_id FROM up);

-- Which level-1 Pfafstetter sub-basin each town lies in (NULL = outside the main basin)
SELECT s.name, s.population, sb.pfafstetter AS l1_subbasin, sb.kind
FROM settlement s
LEFT JOIN subbasin sb ON sb.basin_id = s.basin_id AND sb.level = 1 AND ST_Contains(sb.geom, s.geom)
WHERE s.basin_id = 'srb01' ORDER BY s.population DESC;

-- Largest natural lake inside each basin
SELECT DISTINCT ON (k.basin_id) k.basin_id, k.lake_id, round(k.area_km2::numeric, 1) AS area_km2,
       round(k.surface_elevation_m::numeric, 1) AS level_m
FROM lake k JOIN basin b USING (basin_id)
WHERE ST_Intersects(k.geom, b.boundary)
ORDER BY k.basin_id, k.area_km2 DESC;
