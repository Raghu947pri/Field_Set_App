# ADR-0003: C++20 simulation core with BMI-style process modules; Python workbench

- Status: accepted (Phase 0), implementation from Phase 3

## Context

Performance-critical solvers (1D Saint-Venant on ~10^4-10^5 cross-sections,
2D shallow water on 10^6-10^7 cells, coupled at sub-minute steps) need compiled
code, SIMD/threads and GPUs. Hydrological model development, calibration and
analysis are far more productive in Python (NumPy, xarray, SciPy, optimisers).

## Decision

- Each physical process (snow/glacier, land surface, groundwater, routing, 1D
  hydraulics, 2D floodplain, structures/reservoirs, sediment, water quality) is a
  module implementing the CSDMS **Basic Model Interface** (BMI 2.0: initialize,
  update, update_until, finalize, get/set_value, grid and time queries).
- Modules are C++20 (data-oriented, structure-of-arrays) with OpenMP/TBB; 2D
  shallow-water kernels target GPUs through Kokkos (CUDA/HIP/SYCL back-ends).
- A coupler schedules modules at their native time steps and exchanges *fluxes*
  (not states) so mass is conserved across interfaces.
- Python bindings (pybind11) expose the same BMI to the hydrology workbench for
  calibration, prototyping and batch scenarios; new process formulations may be
  prototyped in Python/Numba and ported once verified.
- Phase 1 geographic kernels are written in Numba with flat arrays and no
  Python objects so they port to the core mechanically.

## Consequences

- Third-party BMI-compliant models can be plugged in for comparison.
- Two languages to maintain; the BMI boundary keeps the coupling surface small.
