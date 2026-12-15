# ADR-0002: The Basin Data Package is the contract between geography and everything else

- Status: accepted (Phase 1)

## Context

Geography is produced offline (terrain synthesis or DEM ingestion, conditioning,
network extraction) and consumed by very different systems: the C++ simulation
core, Python hydrology tools, PostGIS, Unreal Engine 5 and Cesium. Without a
single contract every consumer re-derives flow directions or basin boundaries
and gets slightly different answers.

## Decision

The geographic pipeline publishes an immutable, self-describing **Basin Data
Package (BDP)**: Cloud-Optimised GeoTIFF rasters on one projected grid, CSV
topology tables with projected coordinates, RFC 7946 GeoJSON for GIS/web/Cesium,
an Unreal landscape export, and a `manifest.json` validated by
`schemas/basin-data-package.schema.json`. A package is content-addressed: its
`package_id` is the SHA-256 over the sorted file checksums. Simulation runs
record the `package_id` they used.

Derived topology is exported explicitly (`flow_direction_d8`, `river_links`) and
must never be recomputed by consumers, because the epsilon-gradients that make
flats drain are below float32 resolution.

## Consequences

- One source of truth for basin boundaries, network topology and grid.
- Packages are cacheable and diffable; a changed generator parameter yields a new id.
- Large packages (~170 MB for the 250 m reference basin) live in object storage, with
  PostGIS holding the queryable vector/topology view (`schemas/postgis/001_basin_core.sql`).
- Schema evolution requires versioning (`schema` field) and migration notes.
