# River Basin Digital Twin

A real-time, basin-scale, interactive simulator of an entire river system:
glaciated headwaters, tributaries, lakes, reservoirs and dams, irrigation
networks, floodplains, cities, and the delta. It combines GIS, hydrology,
hydraulic engineering, environmental modelling and 3D visualisation in
Unreal Engine 5.

> Simulated results produced by this platform are always **simulations**,
> never operational forecasts or warnings ([ADR-0007](docs/architecture/adr/0007-simulated-not-operational.md)).

![Synthetic Reference Basin 01](docs/images/srb01_overview.png)

## Status

| Phase | State |
|---|---|
| 0 · System architecture & geographical modelling strategy | **done**: [architecture](docs/architecture/01-system-architecture.md), [strategy](docs/architecture/02-geographical-modelling-strategy.md), [ADRs](docs/architecture/adr/) |
| 1 · Geographical terrain & watershed generation | **done**: [`geo/`](geo/) package, [results](docs/phase1-results.md) |
| 2 · River network & channel geometry | next ([roadmap](docs/architecture/03-roadmap.md)) |
| 3-10 · Hydrology → hydraulics → dams → irrigation → floods → sediment/environment → control centre → validation | planned |

## What Phase 1 delivers

- A **Synthetic Reference Basin** (82,474 km², 615 km main stem, peaks to
  8,080 m, glaciers, lakes, floodplains, a delta, 14 towns) *grown* by a
  landscape-evolution model, so its river network follows real-river
  scaling laws, which are checked automatically on every build.
- The **same pipeline on real terrain**: Copernicus GLO-90 delineation of the
  Lake Geneva / upper Rhône basin within 0.1-1.9 % of published catchment areas.
- A versioned, content-addressed **Basin Data Package**: 40 GeoTIFF layers
  (terrain, D8 flow, network, Pfafstetter sub-basins, HAND, climate, glaciers,
  land cover, soils, aquifers), river topology tables, GeoJSON, an Unreal
  Engine 5 landscape with material weightmaps, Cesium terrain, and SQL for the
  PostGIS schema.

## Repository map

```
docs/architecture/   01 system architecture · 02 geographical modelling strategy · 03 roadmap · adr/
docs/phase1-results.md
schemas/             basin-data-package.schema.json · postgis/001_basin_core.sql · postgis/examples.sql
geo/                 Python package `basin_geo` (Phase 1 pipeline, CLI, tests)
examples/            configuration examples
```

## Quick start

```bash
cd geo
python -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"
pytest                                                   # 25 tests, ~10 s
basin-geo build --preset srb01-quick --out ../out/quick  # 500 m preview, ~30 s
basin-geo build --preset srb01 --out ../out/srb01        # 250 m reference basin, ~2 min
```

See [`geo/README.md`](geo/README.md) for every command and output.

## Architecture in one picture

```mermaid
flowchart LR
    GEO["Geo pipeline<br/>(Phase 1)"] -- Basin Data Package --> STORE[("Object store<br/>+ PostGIS")]
    STORE --> CORE["Simulation core<br/>C++ · BMI modules"]
    CORE <--> GW["State gateway"]
    GW <--> UE["Unreal Engine 5<br/>+ Cesium"]
    GW <--> WEB["Web control centre"]
    SCN["Scenario engine"] --> CORE
```

Physics and rendering are separate processes; geography reaches every
consumer through one validated data contract.
