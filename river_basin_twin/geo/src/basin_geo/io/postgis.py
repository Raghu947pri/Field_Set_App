"""Generate SQL that loads a Basin Data Package into the PostGIS schema.

``schemas/postgis/001_basin_core.sql`` defines the tables.  The loader writes a
single transactional SQL script (no database driver needed), so packages can
be loaded with ``psql -f``.  Geometries are stored in the package's projected
CRS; a CRS without an EPSG code (e.g. the local Transverse Mercator of a
synthetic basin) is registered in ``spatial_ref_sys`` under a deterministic
user SRID.
"""
from __future__ import annotations

import csv
import json
from pathlib import Path

from pyproj import CRS


def _q(v) -> str:
    if v is None or v == "":
        return "NULL"
    if isinstance(v, bool):
        return "TRUE" if v else "FALSE"
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


def _num(v):
    if v in (None, ""):
        return None
    f = float(v)
    return int(f) if f.is_integer() and "." not in str(v) and "e" not in str(v).lower() else f


def _rows(path: Path) -> list[dict]:
    if not path.exists() or path.stat().st_size == 0:
        return []
    with open(path, newline="") as fh:
        return list(csv.DictReader(fh))


def _features(pkg: Path, name: str) -> list[dict]:
    p = pkg / "vectors" / f"{name}.geojson"
    return json.loads(p.read_text())["features"] if p.exists() else []


def resolve_srid(crs_def: str, package_id: str) -> tuple[int, str | None]:
    """EPSG code if the CRS has one, else a user SRID (900000-998999) + spatial_ref_sys row."""
    crs = CRS.from_user_input(crs_def)
    epsg = crs.to_epsg()
    if epsg:
        return epsg, None
    srid = 900000 + int(package_id[:8], 16) % 99000
    import warnings

    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)  # PROJ-string export is lossy but PostGIS needs one
        proj4 = crs.to_proj4()
    row = (
        "INSERT INTO spatial_ref_sys (srid, auth_name, auth_srid, srtext, proj4text) VALUES "
        f"({srid}, 'RBDT', {srid}, {_q(crs.to_wkt('WKT1_GDAL'))}, {_q(proj4)}) ON CONFLICT (srid) DO NOTHING;"
    )
    return srid, row


def package_to_sql(pkg_dir: str | Path, storage_uri: str | None = None) -> str:
    pkg = Path(pkg_dir)
    m = json.loads((pkg / "manifest.json").read_text())
    rep = json.loads((pkg / "report.json").read_text())
    bid = m["basin_id"]
    srid, srs_row = resolve_srid(m["crs"]["definition"], m["package_id"])

    def g4326(geom: dict, multi: bool = False) -> str:
        e = f"ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON({_q(json.dumps(geom))}), 4326), {srid})"
        return f"ST_Multi({e})" if multi else e

    def pt(x, y) -> str:
        return f"ST_SetSRID(ST_MakePoint({float(x)!r}, {float(y)!r}), {srid})"

    out = ["BEGIN;", "SET search_path = rbdt, public;"]
    if srs_row:
        out.append(srs_row)
    out.append(
        "INSERT INTO basin_package (package_id, basin_id, schema_version, synthetic, storage_uri, manifest, created_utc) VALUES "
        f"({_q(m['package_id'])}, {_q(bid)}, {_q(m['schema'])}, {_q(m['synthetic'])}, {_q(storage_uri or str(pkg.resolve()))}, "
        f"{_q(json.dumps({k: v for k, v in m.items() if k != 'checksums_sha256'}))}::jsonb, {_q(m['created_utc'])});"
    )
    boundary = _features(pkg, "basin_boundary")
    geom = boundary[0]["geometry"]
    ox, oy = m["main_outlet"]["xy"]
    out.append(
        "INSERT INTO basin (basin_id, name, package_id, srid, crs_definition, vertical_datum, synthetic, area_km2, boundary, outlet) VALUES "
        f"({_q(bid)}, {_q(m['name'])}, {_q(m['package_id'])}, {srid}, {_q(m['crs']['definition'])}, {_q(m['vertical_datum'])}, "
        f"{_q(m['synthetic'])}, {rep['basin']['area_km2']!r}, {g4326(geom, True)}, {pt(ox, oy)});"
    )
    for L in m["layers"]:
        out.append(
            "INSERT INTO raster_layer (package_id, name, uri, dtype, units, nodata, category, description) VALUES "
            f"({_q(m['package_id'])}, {_q(L['name'])}, {_q(L['path'])}, {_q(L['dtype'])}, {_q(L['units'])}, {_q(L.get('nodata'))}, "
            f"{_q(L['category'])}, {_q(L['description'])});"
        )
    for n in _rows(pkg / "tables" / "river_nodes.csv"):
        out.append(
            "INSERT INTO river_node (basin_id, node_id, node_type, z_m, area_km2, geom) VALUES "
            f"({_q(bid)}, {n['node_id']}, {_q(n['type_name'])}, {_q(_num(n['z_m']))}, {_q(_num(n['area_km2']))}, {pt(n['x'], n['y'])});"
        )
    links = {int(r["link_id"]): r for r in _rows(pkg / "tables" / "river_links.csv")}
    pf_cols = [c for c in ("pfaf_l1", "pfaf_l2", "pfaf_l3")]
    for f in _features(pkg, "rivers"):
        lk = int(f["properties"]["link_id"])
        r = links[lk]
        down = int(r["down_link"])
        pf = [(_q(int(r[c])) if r.get(c) not in (None, "", "0") else "NULL") for c in pf_cols]
        lake = int(r["lake_id"]) if r.get("lake_id") else 0
        out.append(
            "INSERT INTO river_link (basin_id, link_id, down_link_id, from_node_id, to_node_id, strahler, shreve, length_m, slope, "
            "area_out_km2, bankfull_q_m3s, bankfull_width_m, bankfull_depth_m, pfafstetter_l1, pfafstetter_l2, pfafstetter_l3, "
            "lake_id, in_main_basin, geom) VALUES "
            f"({_q(bid)}, {lk}, {_q(down if down >= 0 else None)}, {r['from_node']}, {r['to_node']}, {r['strahler']}, {r['shreve']}, "
            f"{r['length_m']}, {r['slope']}, {r['area_out_km2']}, {_q(_num(r['bankfull_q_m3s']))}, {_q(_num(r['bankfull_width_m']))}, "
            f"{_q(_num(r['bankfull_depth_m']))}, {', '.join(pf)}, {_q(lake or None)}, {_q(r['in_main_basin'] == '1')}, {g4326(f['geometry'])});"
        )
    for lv in (1, 2, 3):
        for f in _features(pkg, f"subbasins_l{lv}"):
            p = f["properties"]
            out.append(
                "INSERT INTO subbasin (basin_id, level, pfafstetter, kind, area_km2, z_mean_m, geom) VALUES "
                f"({_q(bid)}, {lv}, {p['pfafstetter']}, {_q(p.get('kind') or ('tributary' if p['pfafstetter'] % 2 == 0 else 'inter-basin'))}, "
                f"{_q(p.get('area_km2', 0.0))}, {_q(p.get('z_mean_m'))}, {g4326(f['geometry'], True)});"
            )
    for f in _features(pkg, "lakes"):
        p = f["properties"]
        outlet = pt(p["outlet_x"], p["outlet_y"]) if p.get("outlet_x") is not None else "NULL"
        out.append(
            "INSERT INTO lake (basin_id, lake_id, surface_elevation_m, area_km2, volume_mcm, max_depth_m, outlet, geom) VALUES "
            f"({_q(bid)}, {p['lake_id']}, {p['surface_elevation_m']!r}, {p['area_km2']!r}, {p['volume_mcm']!r}, {p['max_depth_m']!r}, "
            f"{outlet}, {g4326(f['geometry'], True)});"
        )
    for f in _features(pkg, "glaciers"):
        p = f["properties"]
        out.append(
            "INSERT INTO glacier (basin_id, glacier_id, area_km2, volume_km3, z_min_m, z_max_m, geom) VALUES "
            f"({_q(bid)}, {p['glacier_id']}, {p['area_km2']!r}, {p['volume_km3']!r}, {p['z_min_m']!r}, {p['z_max_m']!r}, {g4326(f['geometry'], True)});"
        )
    footprints = {}
    for f in _features(pkg, "built_up"):
        if f["properties"]["kind"] == "urban":
            footprints[f["properties"]["settlement_id"]] = f["geometry"]
    for f in _features(pkg, "settlements"):
        p = f["properties"]
        fp = g4326(footprints[p["settlement_id"]], True) if p["settlement_id"] in footprints else "NULL"
        out.append(
            "INSERT INTO settlement (basin_id, settlement_id, name, population, urban_area_km2, industrial_area_km2, geom, footprint) VALUES "
            f"({_q(bid)}, {p['settlement_id']}, {_q(p['name'])}, {p['population']}, {p['urban_area_km2']!r}, {p['industrial_area_km2']!r}, "
            f"{pt(p['x'], p['y'])}, {fp});"
        )
    out.append("COMMIT;")
    return "\n".join(out) + "\n"
