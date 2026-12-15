# ADR-0006: Multi-fidelity hydraulics - 1D network, 2D floodplains, 3D studies offline

- Status: proposed (Phase 4)

## Decision

| Domain | Model | Numerical method |
|---|---|---|
| Minor streams (below the hydraulic network threshold) | Kinematic-wave / Muskingum-Cunge routing | Explicit, variable-parameter |
| Main river network (incl. confluences, bifurcations, reservoirs) | 1D Saint-Venant equations | Preissmann 4-point implicit scheme (theta ~ 0.6), Newton-Raphson on the network with junction compatibility |
| Floodplains, urban areas, deltas | 2D shallow-water equations | Finite volume: local-inertial (Bates et al., 2010) for slowly varying inundation; Godunov HLLC with hydrostatic reconstruction (Audusse et al., 2004) for dam-break / shock fronts; GPU |
| 1D-2D coupling | Lateral weirs over levees/banks, breach links | Flux exchange each 1D step (mass-conservative) |
| Spillways, intakes, local 3D flow | RANS / VOF (OpenFOAM interFoam) | Offline studies calibrate discharge coefficients used by the 1D/2D structures |

HEC-RAS 6.x is the reference for 1D/2D regression cases; UK Environment Agency
2D benchmark tests and analytic solutions (Ritter/Stoker dam-break, Thacker
basin, MacDonald steady profiles) form the verification suite.

## Consequences

Interactive performance at basin scale with engineering-grade results where it
matters; three fidelity levels must agree on shared test cases.
