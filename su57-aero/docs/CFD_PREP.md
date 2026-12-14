# Preparing the geometry for CFD

The export gives you a closed, watertight outer mould line, plus templates for two common meshing
routes. It does not give you a validated simulation. The geometry is a reconstruction (see
[GEOMETRY.md](GEOMETRY.md)), so CFD results on it describe this shape, not the Su-57.

## 1. Choose the surface

| Export | Use it for | Notes |
|---|---|---|
| **Clean outer mould line**, intakes faired | External aerodynamics with no internal flow | One shell, genus 0. The intakes are closed by a flat face at the lip and the nozzles by a flat face at the exit plane. These faces carry their own patch names, so you can make them walls or flow boundaries. |
| **Clean outer mould line**, intakes open | Intake spillage and mass-flow studies | Each duct runs to a flat engine face at x = 9.3 m (`engine_face_L/R`). Use those faces as outflow boundaries with a mass flow or static pressure. |
| **Union with deflections** | Control-surface studies | Hinge-line gaps can leave small handles (genus > 0) or separate shells. Check the report and close the gaps for your mesher if needed. |
| **Separate components** | CAD and visualisation | 22 overlapping closed solids. Not a CFD surface. |

Resolution sets the triangulation density: Coarse 0.6, Standard 1 or Fine 1.6. The
[README](../README.md) gives the mesh statistics. All exports are full span; there is no symmetry
plane, so sideslip and asymmetric deflections work.

## 2. Package contents

| File | Content |
|---|---|
| `su57_clean.stl` | Binary STL, single solid, metres |
| `su57_clean_patches.stl` | ASCII STL with one `solid` per boundary patch |
| `su57_clean.obj` | OBJ with one group per patch |
| `su57_clean.ply`, `.vtk` | Surface for ParaView. The component export adds the model's surface estimates as point data: Cp, V/V∞, BL thickness, separation risk. |
| `su57_clean.geo` | Gmsh external-flow template |
| `openfoam/` | snappyHexMesh case at the selected flight condition, with a 4-way `decomposeParDict` |
| `mesh_report.json`, `README.txt` | Mesh check, provenance, units and axes |

### Boundary patches

| Patch | Meaning | Typical condition |
|---|---|---|
| `aircraft_wall` | Every external surface | No-slip wall |
| `intake_face_L/R` | Faired intake plane at the lip (faired export) | Wall, or outflow with a prescribed mass flow to mimic spillage |
| `engine_face_L/R` | Engine face at the end of the duct (open export) | Outflow: mass flow or static pressure |
| `nozzle_exit_L/R` | Nozzle exit plane | Wall (jet off) or inflow with jet total pressure and total temperature |

### Reference values

These are the same values the app uses:

- **Reference area:** S = 78.8 m².
- **Reference chord:** c̄ = 7.039 m.
- **Span:** b = 14.1 m.
- **Moment reference:** (9.976, 0, 0) m, at 0.25 c̄.

Axes are x aft, y starboard, z up. The freestream points along +x, rotated by α and β:
U = V (cos α cos β, −sin β, sin α cos β).

`openfoam/system/forceCoeffs` already uses these values. With `pitchAxis (0 1 0)`, OpenFOAM's
Cm is positive nose up, as in the app. Its lift and drag directions follow the selected α and β.

## 3. OpenFOAM (snappyHexMesh)

```bash
unzip su57_clean_cfd_package.zip -d su57 && cd su57/openfoam
blockMesh
surfaceFeatureExtract
snappyHexMesh -overwrite
checkMesh
```

To mesh on 4 cores, use the shipped `decomposeParDict` (hierarchical; switch to scotch if
your build has it):

```bash
decomposePar
mpirun -np 4 snappyHexMesh -parallel -overwrite
reconstructParMesh -constant
```

The `controlDict`, `fvSchemes` and `fvSolution` files are meshing placeholders. Replace them with
your solver's own (for example from the `rhoSimpleFoam` or `rhoCentralFoam` tutorials), and add
`#include "forceCoeffs"` to the `functions` block. `0/include/freestream` holds U∞, p∞, T∞ and
ρ∞ for the selected condition.

The template's sizes are a starting point:

- **Background mesh.** 2 m cells in a box from x −40 to 80 m, y ±40 m, z ±30 m. That is about
  2 lengths ahead, 3 behind, 2 to the sides and 1.5 above and below. Enlarge it to 10–20 lengths
  for production runs.
- **Surface refinement.** Levels 5–6 (6.3 cm and 3.1 cm cells), plus level 3 in a wake box.
- **Boundary layer.** 5 layers, with a 4.6 mm first layer and 33 mm in total. At the conditions
  in the table below, that first layer is y+ ≈ 800–1,500. That is too coarse even for most
  wall functions, and far too coarse for wall-resolved RANS. Size the layers from the table.

**Tested.** OpenFOAM v1912 (Ubuntu `openfoam` package), Coarse package, faired intakes.

- **blockMesh:** 72,000 background cells.
- **surfaceFeatureExtract:** 0 open edges, 0 multiply connected edges, 152 patch-boundary
  edges.
- **Parallel route, surface levels reduced to 3–4, layers off:**
  - decomposePar splits the background mesh into 4 × 18,000 cells.
  - `mpirun -np 4 snappyHexMesh -parallel -overwrite` finished without errors in 128 s.
  - `reconstructParMesh -constant` rejoins the mesh: 727,655 cells.
  - checkMesh: maximum non-orthogonality 65.0° and maximum aspect ratio 8.6. 6 faces have
    skewness above 4 (maximum 6.02), so checkMesh reports one failed check.
- **snappyHexMesh, template as shipped (levels 5–6, 5 layers):** finished in 25 minutes on one
  core: 166 s refining to 1,801,609 cells, 294 s snapping and 1,028 s adding layers. It reports
  2 illegal faces.
  - The final mesh has 3,149,611 cells: 2.80 million hexahedra, 309,153 polyhedra and 40,458
    prisms.
  - Layers cover the wall at an average of 4.5 of the 5, reaching 91 % of the target thickness.
  - checkMesh finds every patch and a closed boundary.
  - Maximum non-orthogonality is 64.9° (average 8.3°) and maximum aspect ratio 42.7.
  - 2 faces have skewness above 4 (maximum 6.04), so checkMesh again reports one failed check.

Before solving, write the flagged faces with `checkMesh -writeSets vtk` and inspect them in
ParaView.

## 4. Gmsh

```bash
gmsh su57_clean.geo -3 -o su57.msh
```

The template keeps the exported triangulation as the surface mesh and fills a box with
tetrahedra. Sizes run from 8 cm at the body to 12 m at the far field. The physical groups are
`aircraft`, `farfield` and `fluid`. Surface re-meshing (`ClassifySurfaces`) is included but
commented out. It may need tuning, and it can fail on the slivers along intersection curves.

The volume mesher is Delaunay, followed by Netgen optimisation (`Mesh.OptimizeNetgen = 1`). In
testing, Gmsh 4.15 did not run the Netgen pass after HXT (`Mesh.Algorithm3D = 10`). To use HXT,
add `Mesh 3; OptimizeMesh "Netgen";` to the file and run `gmsh su57_clean.geo -`.

**Tested.** Gmsh 4.15.2 on the Coarse package: 24,690 surface triangles, of which 376 have a
minimum angle under 1°. Quality is the minimum signed inverse condition number (minSICN); 1 is a
regular tetrahedron and ≤ 0 is inverted. Times are wall-clock on a small 4-core machine.

| Route | Tetrahedra | Time | Inverted | Median minSICN | 1st percentile | Under 0.01 |
|---|---:|---:|---:|---:|---:|---:|
| Template as shipped: `gmsh su57_clean.geo -3` | 1,059,568 | 136 s | 0 | 0.889 | 0.316 | 95 |
| HXT, no optimisation | 803,828 | 73 s | 0 | 0.790 | 0.222 | 1,032 |
| HXT, then `OptimizeMesh "Netgen"` | 613,090 | 123 s | 0 | 0.879 | 0.238 | 97 |

All 95 tetrahedra under 0.01 in the shipped template touch a sliver. In 87 of them a sliver triangle
is one of the faces; the other 8 share a vertex with one. Removing them means re-meshing the
surface or editing those triangles.

## 5. Mesh resolution

First-cell height from flat-plate turbulent skin friction, C_f = 0.026 Re_x^(−1/7), at
Re_x = Re on c̄. Use these to size prism layers; check y+ on the converged solution.

| Condition | Mach | Altitude | V (m/s) | Re per m | Re on c̄ (7.04 m) | First cell for y+ = 1 | for y+ = 30 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Approach | 0.22 | 0 m | 75 | 5.1×10⁶ | 36×10⁶ | 5.9 µm | 178 µm |
| Subsonic cruise | 0.85 | 10,000 m | 255 | 7.2×10⁶ | 51×10⁶ | 4.3 µm | 129 µm |
| Sustained turn | 0.6 | 6,000 m | 190 | 7.9×10⁶ | 55×10⁶ | 4.0 µm | 120 µm |
| Supersonic | 1.6 | 12,000 m | 472 | 10.4×10⁶ | 73×10⁶ | 3.1 µm | 93 µm |

Refine these regions as well:

- Above the LERX and wing, along the vortex paths (the app's vortex layer shows where they run).
- Behind the wing in the wake, around the fin tips and stabilator, at the intake lips and around
  the nozzles.
- Above Mach 1, along the shock and Mach-wave positions from the shock layer.

## 6. Solver and modelling notes

- **Attached flow at low α.** Steady RANS with Spalart–Allmaras or k-ω SST is standard.
- **Vortex-dominated flow (α above about 15°).** RANS tends to mispredict vortex breakdown.
  Rotation and curvature corrections help; hybrid RANS–LES (DES/DDES) is the usual step up, and
  the flow is unsteady once breakdown reaches the wing.
- **Transonic and supersonic.** Use a compressible (density- or pressure-based) solver with
  shock-adapted refinement. `rhoCentralFoam` suits inviscid or laminar supersonic checks.
- **Intakes and nozzles.** The faired export removes internal flow, so drag includes the faired
  faces. The open export needs a mass-flow or pressure boundary at the engine face; without one,
  spillage is wrong. Jet effects need a nozzle inflow condition.

### Verification

- Run at least three systematically refined meshes and report the grid-convergence index (Roache).
- Monitor force and moment convergence, not only residuals.
- Check y+ and the boundary-layer resolution on every surface.

### Validation

There is no public Su-57 wind-tunnel or flight data to validate against. Validate the solver
set-up on public test cases with similar physics before trusting trends on this geometry. Both
cases below are documented in NATO RTO-TR-AVT-113, *Understanding and Modeling Vortical Flows to
Improve the Technology Readiness Level for Military Aircraft*:

- the VFE-2 65° delta wing, with sharp and rounded leading edges, for vortex onset and breakdown;
- the CAWAPI F-16XL cranked-arrow-wing flight data, for a full configuration.

## 7. Comparing your results with the model in the app

In ParaView, select the aircraft surface patch and use **File → Save Data → CSV**, keeping the
point coordinates. The importer accepts:

- columns `x, y, z, Cp`, or ParaView's `Points:0, Points:1, Points:2` with a `Cp` column;
- comma, semicolon or whitespace separators;
- an optional header row.

Coordinates must be in metres in this page's axes. In the app, choose **Export → Compare with
your own CFD**. Each model vertex takes the nearest point. The app reports:

- the median vertex-to-point distance, which flags unit or axis mistakes;
- the RMS Cp difference from the model at the current flight condition.

The surface layer then shows your data, labelled **Imported CFD: your data**. The app does not
check or validate imported data.
