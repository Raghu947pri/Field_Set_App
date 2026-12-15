# ADR-0001: Separate the simulation core from the rendering engine

- Status: accepted (Phase 0)
- Deciders: architecture owner

## Context

The platform must be scientifically defensible (verifiable, reproducible,
batch-runnable for scenario ensembles) and visually rich (Unreal Engine 5,
interactive at 30-60 fps). Game engines run on a frame clock with
single-precision physics, non-deterministic task scheduling and editor
tooling that is hard to test headlessly. Hydrodynamics needs double
precision, stability-limited time steps (CFL), strict mass conservation and
regression tests against HEC-RAS and analytic solutions.

## Decision

The physical simulation runs in a standalone **Simulation Core** (C++20
library + service) with no dependency on Unreal. Unreal Engine 5 is a
**client** that renders state it receives from the **State Gateway** and sends
operator commands (gate openings, scenario changes) back through the same
gateway. The core can run headless, faster than real time, on a server or in
CI. The renderer can be replaced (web viewer, other engines) without touching
physics.

## Consequences

- Physics is testable and reproducible without a GPU or the editor.
- Scenario ensembles run on clusters with the identical engine used interactively.
- A wire protocol and time-synchronisation layer is required (rendering interpolates
  between simulation snapshots; the simulation never waits for the renderer).
- Some effects that look like physics in the renderer (foam, spray, ripples) are
  *visual* derivatives of simulated fields and are labelled as such.

## Alternatives considered

- Simulation inside UE5 (Blueprint/C++ actors, Chaos/Niagara fluids): rejected - not
  verifiable against hydraulic benchmarks, couples physics to frame rate.
- Offline pre-computation only (render pre-baked results): rejected - no interactivity
  for dam operations or scenario experiments.
