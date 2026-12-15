# Su-57 flight dynamics research simulator

An interactive, engineering-focused 3-D flight simulator of a Sukhoi Su-57-type fighter that runs in
the browser. It is built as a flight-test workstation, not a game: a six-degree-of-freedom flight
model, documented aerodynamic, propulsion and atmosphere models, generic fly-by-wire control laws,
aerodynamic analysis solvers, repeatable flight-test scenarios, telemetry recording, engineering
plots and CSV export.

> **Accuracy statement.** The simulator uses openly published figures (length, span, wing area,
> masses, rounded thrust figures) plus clearly labelled engineering estimates. It does **not**
> reproduce the Su-57's classified flight-control laws, aerodynamic database or engine performance.
> Every aircraft-specific number carries a provenance tag (`PUBLIC`, `EST`, `ASSUMED`, `GENERIC`,
> `STD`) shown in the in-app *Model docs* tab and in [`src/aircraft/su57Data.ts`](src/aircraft/su57Data.ts).

## Run it

```bash
cd su57-simulator
npm install
npm run dev        # development server (http://127.0.0.1:5173)
npm test           # 72 unit, validation and flight-test scenario tests (Vitest)
npm run build      # production build in dist/ (static files, any web host)
```

WebGL is required. A gamepad or USB joystick is optional (Gamepad API).

## What you can do

| Capability | Where |
|---|---|
| Inspect the aircraft in 3-D (360° orbit, click any of 31 components, exploded / x-ray / wireframe views) | *Flight* → camera **360° inspection** |
| Fly it (keyboard, mouse flight, game controller, joystick; re-bindable) | *Flight*; **Controls** button for the configuration screen |
| Five cameras: inspection, cockpit (live MFDs + conformal HUD), chase, fixed observation, free | Camera bar (keys 1–5) |
| Change the atmosphere: ISA ΔT, sea-level pressure, wind, Dryden turbulence, visibility, clouds, rain | Sidebar → *Environment* |
| Run repeatable flight tests (take-off, landing, cruise, climb/descent, turns, transonic acceleration, high-α, stall, turbulence) | Sidebar → *Scenario* → **Run automated test** |
| Watch aerodynamics: airflow, pressure, velocity, force views with provenance badges | View bar (keys 6–9, O) |
| Monitor instruments: ADI, airspeed, altimeter, VSI, HSI, AoA, G meter, engine display, annunciators | Instrument strip |
| Record and analyse flight data; export CSV | **Record**, then *Data analysis* |
| Aerodynamic characteristics and computed section / span-load analyses | *Aero analysis* |
| Re-run every validation check in the browser | *Validation* |

### Default keys

| Key | Action | Key | Action |
|---|---|---|---|
| W / ↑, S / ↓ | Pitch down / up | R / F | Throttle up / down |
| A / ←, D / → | Roll | T, Y, 0 | Throttle MIL, max AB, idle |
| Q / E | Yaw (pedals) | G | Gear |
| B | Wheel brakes (hold) | V | Air brake |
| M | FCS mode DIRECT / SAS / CAS | U | Thrust vectoring on/off |
| K | High-α research mode | Z / J / I | Autopilot ALT / HDG / SPD |
| 1–5 | Cameras | 6–9, O | View modes |
| X | Wireframe | H | HUD |
| P | Pause | L | Record | 
| ` | Reset scenario | [ / ] | Pitch trim (DIRECT/SAS) |

## Architecture

Ten independent modules with rendering, physics and UI strictly separated (physics runs and is
tested in Node). See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

| Module | Folder |
|---|---|
| 3-D rendering engine | `src/render/` |
| Aircraft geometry | `src/aircraft/geometry.ts`, `fuselageGeometry.ts` |
| Flight-dynamics engine (6-DOF, RK4, gear, trim) | `src/fdm/` |
| Aerodynamic model (+ VLM, panel, BL solvers) | `src/aero/` |
| Propulsion model | `src/propulsion/` |
| Environmental model (ISA, wind, Dryden) | `src/environment/` |
| Flight-control system (laws, actuators, autopilot, input) | `src/fcs/`, `src/input/` |
| Cockpit instrumentation | `src/instruments/` |
| CFD visualisation | `src/cfdviz/` |
| Telemetry and data logging | `src/telemetry/` |

## Documentation

* [`docs/MODEL.md`](docs/MODEL.md) — equations, assumptions, parameters and limitations
* [`docs/VALIDATION.md`](docs/VALIDATION.md) — verification and validation results
* [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — modules, frames, units, conventions

Developer test benches for individual modules: `dev/model.html`, `dev/instruments.html`,
`dev/analysis.html` (open through `npm run dev`).
