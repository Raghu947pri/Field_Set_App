# Su-57 aero lab

An interactive engineering model of the Sukhoi Su-57 external configuration. It is meant for
studying the configuration aerodynamically and preparing geometry for CFD, not for producing a
photorealistic aircraft.

The geometry is rebuilt from the published overall dimensions and public imagery. The aerodynamic
numbers come from low-order methods that run in the browser: a vortex lattice, source panels,
Polhamus vortex lift, a drag build-up and supersonic linear theory.

> **None of the values here are Su-57 performance data. None come from validated CFD.**
> Everything in the app carries one of the labels below.

| Label | Meaning |
|---|---|
| **Public data** | Published overall figures: length 20.1 m, span 14.1 m, height 4.6 m, wing area 78.8 m². These are rounded secondary-source values, not manufacturer-certified. |
| **Reconstruction** | Every other part of the shape: cross-sections, LERX/LEVCON, sweep and cant angles, intakes, nozzles, hinge lines and travel limits. Fitted to photographs and drawings. |
| **Model estimate** | Coefficients, derivatives, drag build-up and surface distributions from the methods in [docs/METHODS.md](docs/METHODS.md). Expect roughly ±10–20 % in attached flow, and more at high α and near Mach 1. |
| **Illustrative** | Streamlines, slices, vortex tubes, shock cones and the boundary-layer shell. They picture the estimates; they are not resolved flow solutions. |
| **Validated CFD: none** | No validated CFD ships with the model. You can load your own surface Cp to compare; the app labels it as your data and does not check it. |

## Quick start

```bash
npm ci
npm run build        # writes out/index.html, one self-contained file (~2 MB)
npm run serve        # http://localhost:8080
npm test             # 21 geometry, aerodynamics and export checks
```

`out/index.html` also works when opened straight from disk. The analysis runs in a Web Worker,
or on the main thread if workers are unavailable. Nothing is sent over the network.

Command-line export uses the same engine:

```bash
node cli/export-mesh.mjs --format stl                          # clean watertight shell
node cli/export-mesh.mjs --format package --alpha 4 --mach 0.6 # STL, OBJ, PLY, VTK, Gmsh, OpenFOAM case
node cli/export-mesh.mjs --format step --res 0.6               # faceted B-rep for CAD
node cli/export-mesh.mjs --source union --defl stab_L=-10,stab_R=-10,fin_L=8,fin_R=8
node cli/export-mesh.mjs --data polar                          # α sweep CSV (model estimate)
node cli/export-mesh.mjs --help
```

## What is in the app

| Request | Where |
|---|---|
| **Geometry.** Blended wing–body; chined forebody; LERX and wing-root blending; 48° LE sweep; modified NACA sections; movable LEVCON ("canard-like" LERX); twin all-moving fins canted 26°; all-moving stabilators; podded nacelles; raked intakes with diverter; nozzles; tail booms. | 3D view. Parameters and provenance are in [docs/GEOMETRY.md](docs/GEOMETRY.md). |
| **Analysis.** CL, CD, L/D, Cm, CY, Cl, Cn; drag build-up; static and rotary derivatives; neutral point and static margin; trim; α and Mach sweeps; span loading; chordwise Cp; area distribution with a Sears–Haack reference. | Flight and Data tabs |
| **Visualisation layers.** Surface Cp, V/V∞, local Mach, BL thickness, separation risk; streamlines from eight rakes; slices of Cp, V/V∞ or axial vorticity with in-plane vectors; LERX, wing and tip vortex cores with breakdown; shock and Mach-wave system above Mach 1; BL thickness shell; lift/drag/side-force vectors; vortex lattice and body panels. | Layers tab |
| **Flight conditions.** α, β, Mach or true airspeed, altitude, ISA temperature offset, density override; roll, pitch and yaw rates; moment reference; intake mass-flow ratio. Eight presets from approach to Mach 2. | Flight tab |
| **Control surfaces.** LEVCON, LE flaps, flaperons, ailerons, stabilators and fins, each a separate part with its own hinge line and travel limits. Pitch, roll, yaw, flap, LEVCON and LE-flap mixers; pitch trim; control-power table. | Controls tab |
| **Engineering view.** Rotate, zoom, pan; perspective or orthographic; six principal views; solid, hidden-line, wireframe, mesh and X-ray modes; section cuts in x, y or z with the cut area; probe and point-to-point measurement; axis triad, symmetry plane, dimension lines, hinge axes; component visibility and isolation; per-component mesh-quality table. | Inspect tab, viewport buttons |
| **Export.** STL, STEP (AP214 faceted B-rep) and a CFD package (binary and patch-separated STL, OBJ, PLY, VTK, a Gmsh far-field template and an OpenFOAM snappyHexMesh case). Also results JSON, sweep CSVs, surface CSV, area distribution, lattice and parameters. | Export tab and CLI |

## Geometry and mesh quality

- **Frame.** Origin at the nose tip. +x aft, +y starboard, +z up. Units are metres.
- **Coefficients.** Reported in the usual body-axis sense: Cl positive right wing down, Cm
  positive nose up, Cn positive nose right.
- **Reference values.** S = 78.8 m² (published), b = 14.1 m (published), c̄ = 7.04 m: the mean
  aerodynamic chord of the trapezoid formed by extending the outer-wing leading and trailing edges
  to the centreline. The moment reference is 0.25 c̄, at x = 9.98 m.

Each of the 22 components is a closed, consistently oriented triangle shell. The CFD surface is a
boolean union of these shells, made with the [Manifold](https://github.com/elalish/manifold)
kernel (WebAssembly). After the union, a clean-up pass collapses edges shorter than 3 mm and flips
needle triangles where the two faces are coplanar to within 0.5°. Clean outer mould line at each
resolution:

| Resolution | Intakes | Triangles | Watertight | Shells / genus | Open / non-manifold edges | Median min angle | Aspect p95 / p99 | Area m² | Volume m³ |
|---|---|---:|---|---|---|---:|---|---:|---:|
| Coarse (0.6) | faired | 24,690 | yes | 1 / 0 | 0 / 0 | 13.9° | 14.5 / 58.6 | 313.7 | 72.92 |
| Standard (1) | faired | 61,832 | yes | 1 / 0 | 0 / 0 | 13.8° | 11.1 / 34.5 | 313.6 | 73.10 |
| Fine (1.6) | faired | 145,570 | yes | 1 / 0 | 0 / 0 | 14.2° | 9.7 / 25.8 | 313.6 | 73.16 |
| Standard (1) | open to engine face | 70,650 | yes | 1 / 0 | 0 / 0 | 14.3° | 10.4 / 36.0 | 332.1 | 69.10 |

About 0.5 % of triangles (310 at standard resolution) keep a minimum angle under 1°. They sit
along the intersection curves. The triangulation defines geometry; re-mesh it in your
pre-processor. [docs/CFD_PREP.md](docs/CFD_PREP.md) covers the workflow.

Both meshing templates have been run on the Coarse package:

- **Gmsh 4.15.2** produced 1.06 million tetrahedra with none inverted. The 95 near-flat ones
  that remain all touch surface slivers.
- **OpenFOAM v1912:** blockMesh, surfaceFeatureExtract and snappyHexMesh ran to completion,
  in serial and on 4 cores. With the template as shipped (3.15 million cells, 5 layers),
  snappyHexMesh reports 2 illegal faces and checkMesh flags 2 highly skewed faces.

[docs/CFD_PREP.md](docs/CFD_PREP.md) gives the full numbers.

## Limitations

The main ones are below; the full list, with the methods, is in [docs/METHODS.md](docs/METHODS.md).

- No viscous–inviscid coupling, shock–boundary-layer interaction, buffet or unsteady flow.
  Vortex breakdown and post-stall behaviour are empirical. Above about 30° α, read the results
  as trends.
- Between Mach 0.85 and 1.2 the results are faired between the subsonic and supersonic theories.
- Several things are not public and are not modelled: intake ramps, bleed and bypass, nozzle
  vectoring and area scheduling, and the flight-control laws.
- Mass, inertia and the centre of gravity are not public. Static margin depends on the moment
  reference you choose.
- The shape is a reconstruction, with errors from centimetres to decimetres. It carries no
  internal or classified information: no structure, ducts beyond the engine face, or materials.

## Layout

```
src/geometry   parametric loft (su57.js parameters with provenance, aircraft.js components, union.js booleans)
src/aero       atmosphere, vortex lattice, source panels, model (forces, vortex lift, drag, compressibility),
               field (streamlines, slices, vortex and shock systems), surface (distributions), area rule
src/mesh       quality report, edge extraction, sliver clean-up
src/export     STL, OBJ, PLY, VTK, STEP, Gmsh, OpenFOAM, ZIP
src/worker     analysis engine (Web Worker) and RPC
src/app        viewer (three.js), UI, layers, charts
src/data       precomputed body-panel influence data and area-rule tables (tools/precompute-*.mjs)
cli            command-line export
test           node --test suites
tools          build, local server, smoke test, precompute scripts, headless geometry renders
```

## Sources

- Overall dimensions and wing area: [Sukhoi Su-57, Wikipedia](https://en.wikipedia.org/wiki/Sukhoi_Su-57);
  [MiGFlug](https://migflug.com/afterburner/aircraft/su-57-felon/);
  [AeroCorner](https://aerocorner.com/aircraft/sukhoi-su-57-felon/).
- Configuration analysis: [engrXiv preprint 7660](https://engrxiv.org/preprint/download/7660/12478/10772).
- Polhamus, E. C., *A concept of the vortex lift of sharp-edge delta wings based on a
  leading-edge-suction analogy*, NASA TN D-3767, 1966.
- Lan, C. E., *A quasi-vortex-lattice method in thin wing theory*, Journal of Aircraft 11(9), 1974.
- Hess, J. L. and Smith, A. M. O., *Calculation of potential flow about arbitrary bodies*,
  Progress in Aerospace Sciences 8, 1967.
- Katz, J. and Plotkin, A., *Low-Speed Aerodynamics*, 2nd ed., Cambridge University Press, 2001.
- Harris, R. V., *An analysis and correlation of aircraft wave drag*, NASA TM X-947, 1964.
- Raymer, D. P., *Aircraft Design: A Conceptual Approach*, AIAA.
- *U.S. Standard Atmosphere, 1976*, NOAA/NASA/USAF.
