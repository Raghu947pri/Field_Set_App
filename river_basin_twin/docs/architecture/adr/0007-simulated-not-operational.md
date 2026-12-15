# ADR-0007: Simulated scenarios are always labelled and never presented as warnings

- Status: accepted (Phase 0)

## Decision

Every view, export, chart and API response that shows simulated flooding,
dam-release or failure consequences carries the label
"SIMULATED SCENARIO - NOT AN OPERATIONAL FORECAST" (stored on the scenario
record and burned into exported images and video). The platform does not
ingest live warnings, does not issue alerts, and does not use the visual
language of official warning services. For real dams, dam-break inundation
outputs are restricted to authorised users (such maps are security-sensitive in
many jurisdictions).

## Consequences

Clear separation from operational systems; scenario provenance is always
displayed (basin package, engine version, scenario specification hash).
