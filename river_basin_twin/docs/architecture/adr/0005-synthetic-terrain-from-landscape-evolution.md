# ADR-0005: Grow the synthetic reference basin with a landscape-evolution model

- Status: accepted (Phase 1)

## Context

A fully controllable reference basin is needed: every feature in the brief
(glaciated sources, tributaries, lakes, floodplains, a delta) in one basin,
free of data licensing, reproducible from a seed. Noise-based terrain
generators (fBm, ridged multifractal) look plausible from far away but their
drainage networks violate the scaling laws of real rivers, which biases every
downstream hydrological result.

## Decision

Terrain is *grown*: tectonic uplift U(x, y) against stream-power incision
dz/dt = U - K A^m S (m/n = 0.45) with threshold hillslopes, solved with the
implicit O(N) scheme of Braun & Willett (2013), spun up on a 1 km grid to near
steady state and refined on the final grid. Landforms the model cannot
produce (floodplains, overdeepened lakes, delta, glaciers) are added by
transparent, physically motivated operators. Every package is checked against
Hack's, Horton's and Flint's laws and the hypsometric integral.

Real basins enter the same pipeline at the conditioning stage, so synthetic and
real basins produce identical products.

## Consequences

- Networks obey real-river scaling by construction (verified per build).
- Generation takes minutes, not seconds (acceptable: packages are built once).
- Limitations (D8 paths lack meander sinuosity; ice is draped on fluvial bedrock)
  are documented and scheduled (Phase 2 channel planform, Phase 3/8 glacier dynamics).
