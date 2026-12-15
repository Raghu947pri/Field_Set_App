# Architecture

The simulator is a browser application written in TypeScript. Rendering uses Three.js; everything
else is dependency-free TypeScript. Physics modules never import rendering or DOM code, so the
whole flight model runs (and is unit-tested) in Node.

## Module map

| # | Module | Folder | Depends on | Notes |
|---|--------|--------|------------|-------|
| 1 | 3D rendering engine | `src/render/` | three, 2, (snapshot) | Scene, world, cameras, aircraft mesh, weather effects |
| 2 | Aircraft geometry | `src/aircraft/geometry.ts`, `src/aircraft/fuselageGeometry.ts` | core | Pure data: reference dimensions, planforms, hinge lines, key points |
| 3 | Flight dynamics engine | `src/fdm/` | core, 4, 5, 6, 7 | 6-DOF rigid body, RK4, landing gear, trim, simulation loop |
| 4 | Aerodynamic model | `src/aero/aeroModel.ts`, `src/aero/compressibility.ts` | core, 2 | Coefficient build-up, forces and moments |
| 4b | Aerodynamic solvers | `src/aero/vlm.ts`, `src/aero/panel2d.ts`, `src/aero/boundaryLayer.ts` | core, 2 | Vortex lattice, 2-D panel method, integral boundary layer (used by analysis + CFD viz, not by the real-time loop) |
| 5 | Propulsion model | `src/propulsion/` | core, 6 | Twin-engine model, fuel system, thrust vectoring geometry |
| 6 | Environmental model | `src/environment/` | core | ISA, wind profile, Dryden turbulence, weather presets |
| 7 | Flight-control system | `src/fcs/`, `src/input/` | core | Control laws (DIRECT/SAS/CAS), actuators, mixer, autopilot, input devices, bindings |
| 8 | Cockpit instrumentation | `src/instruments/` | snapshot type only | Canvas 2-D instruments + HUD |
| 9 | CFD visualisation | `src/cfdviz/` | three, 4b, 2 | Streamlines, pressure, velocity, vortices, shocks, force vectors |
| 10 | Telemetry & data logging | `src/telemetry/` | snapshot type only | Channel registry, recorder, CSV, plotting |
| – | Scenarios | `src/scenarios/` | 3, 6, 7 | Repeatable flight-test definitions |
| – | Validation | `src/validation/` | 3–7, 4b | Checks shared by the Vitest suite and the in-app validation panel |
| – | UI | `src/ui/`, `src/main.ts` | all | Workstation layout and wiring |

Data flow per frame:

```
input devices ─► PilotInput ─► FCS (control laws, autopilot) ─► actuator commands
                                                   │
Simulation.step(dt) ×N  (fixed dt, RK4)            ▼
  environment(h, t) ─► aero(state, surfaces) ─┐  actuators ─► surface positions
  propulsion(throttle, atmos) ───────────────┼─► forces & moments ─► 6-DOF derivatives
  landing gear(state) ────────────────────────┘
                     │
                     ▼
              SimSnapshot (plain object, read-only for consumers)
       ┌─────────────┼───────────────┬──────────────┐
   renderer     instruments/HUD   recorder       UI panels
```

## Frames, units and sign conventions

* **SI units everywhere internally** (m, s, kg, N, Pa, K, rad). Conversions to knots, feet, km/h,
  degrees or °C happen only in display code (`src/core/units.ts`).
* **Earth frame:** flat, non-rotating, North-East-Down (NED). Origin is the runway threshold
  reference point. Altitude `h = -posD` (metres above mean sea level; the runway is at 0 m).
* **Body frame:** origin at the centre-of-gravity reference point, `x` forward (nose), `y` right
  wing, `z` down. Angular rates `p, q, r` about `x, y, z`.
* **Attitude:** unit quaternion `q = (w, x, y, z)` rotating body vectors into NED
  (`v_ned = q ⊗ v_body ⊗ q*`). Euler angles are ZYX (yaw ψ, pitch θ, roll φ) and only derived for
  display.
* **Aerodynamic angles:** `α = atan2(w, u)`, `β = asin(v / V)` from the air-relative body velocity.
* **Control-surface signs (standard NASA/ESDU):** positive stabilator δe = trailing edge down
  (nose-down moment); positive aileron δa = right-wing trailing edge up / left down (right roll);
  positive rudder δr = trailing edge left (nose-left moment); positive LEVCON δlc = leading edge up.
  Pilot inputs are normalised: `stickPitch` +1 = full aft (nose up), `stickRoll` +1 = full right,
  `pedals` +1 = full right (nose right), `throttle` 0..1.
* **Three.js frame:** `x = East, y = Up, z = South`. Conversion: `three = (E, −D, −N)`.
  A body-frame mesh is placed with `object.quaternion = Q_THREE_FROM_NED ⊗ q_body→ned` (see
  `src/render/frames.ts`). Aircraft meshes are authored directly in body coordinates
  (x fwd, y right, z down, metres, origin at CG).

## Parameter provenance tags

Every aircraft-specific number in `src/aircraft/su57Data.ts` carries one of these tags, shown in
the in-app documentation:

| Tag | Meaning |
|-----|---------|
| `PUBLIC` | Openly published figure (rounded); not verified against manufacturer data |
| `EST` | Engineering estimate derived by a documented method (e.g. DATCOM, Raymer, Roskam) |
| `ASSUMED` | Modelling assumption chosen for plausibility; no public source |
| `GENERIC` | Typical value for the aircraft class (not Su-57-specific) |
| `STD` | Standard/physical constant (ISA, g0, γ, …) |

The simulator **does not reproduce** the Su-57's classified flight-control laws, aerodynamic
database or engine performance. Control laws are a generic, documented research design.

## Visualisation provenance labels

CFD-style overlays carry a badge:

* `COMPUTED · VLM` — inviscid vortex-lattice potential-flow solution (lifting surfaces only)
* `COMPUTED · PANEL+BL` — 2-D panel method with integral boundary layer (uncoupled)
* `FLIGHT MODEL` — direct output of the real-time flight model
* `SEMI-EMPIRICAL` — correlation-based estimate (e.g. flat-plate boundary layer)
* `ILLUSTRATIVE` — qualitative depiction, not a computed result

None of the overlays is a Navier–Stokes CFD solution.

## Coding conventions

* Physics: plain objects + pure functions where practical; no allocation-sensitive tricks needed
  (one aircraft). No `Math.random()` in physics — use the seeded RNG in `src/core/rng.ts`.
* Deterministic: same scenario + seed + inputs ⇒ identical results (fixed physics step).
* UI: plain DOM + TypeScript, no framework. Styles in `src/styles/app.css` using the CSS
  custom properties defined there (`--bg-0`, `--panel`, `--line`, `--text`, `--muted`,
  `--accent`, `--caution`, `--warning`, `--ok`, `--font-ui`, `--font-mono`).
* Values shown in the UI that come from the simulation are written with `textContent`.
