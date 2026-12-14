# Aerodynamic methods, assumptions and limitations

Every number the app computes is a **model estimate** from the low-order methods below. Every
flow picture is **illustrative**. None of them is Su-57 performance data or a validated CFD
result. The methods are standard conceptual-design tools. They suit trend studies, configuration
comparison and setting up CFD, not certification or tactical analysis.

## Conventions

| Item | Definition |
|---|---|
| Geometry frame | Origin at the nose tip; x aft, y starboard, z up; metres |
| Reference values | S = 78.8 m² (published), b = 14.1 m (published), c̄ = 7.04 m (MAC of the outer-wing trapezoid extended to the centreline) |
| Moment reference | 0.25 c̄, at x = 9.98 m (adjustable in Flight → Advanced) |
| Wind direction | V̂ = (cos α cos β, −sin β, sin α cos β) in the geometry frame |
| Coefficients | CL normal to V̂ in the symmetry plane; CD along V̂; CY along +y. Cl, Cm and Cn in the usual body-axis sense: right wing down, nose up, nose right. Rolling and yawing moments use b; pitching moment uses c̄. |
| Rates | p̂ = pb/2V, q̂ = qc̄/2V, r̂ = rb/2V, body axes |
| Derivatives | Central differences of the full model: ±0.5° in α and β, ±0.01 in the rates; per radian |
| Controls | Positive deflections: LEVCON LE up; LE flap LE down; flaperon, aileron and stabilator TE down; fin TE left |

## Atmosphere

U.S. Standard Atmosphere 1976 up to 86 km geopotential, using the geometric-to-geopotential
conversion. An ISA temperature offset changes T and ρ at the standard pressure. Viscosity follows
Sutherland's law. Density can be overridden. The app derives speed of sound, true airspeed,
dynamic pressure, EAS, CAS and unit Reynolds number.

## Lifting surfaces: vortex-lattice method

- **Lattice.** 702 horseshoe vortices on the flat mean surfaces of the wing, LERX/LEVCON,
  leading-edge flaps, flaperons, ailerons, stabilators and the 26°-canted fins, both sides. Each
  control surface has its own panels and rotates about its hinge axis. Its effect enters as a
  boundary-condition change, so any deflection is a superposition of stored unit solutions.
- **Compressibility.** Göthert (Prandtl–Glauert) rule up to M 0.85. Influence coefficients come
  from the lattice stretched by 1/β in x; boundary conditions and forces use the physical
  geometry. The reported lift-curve slope and aerodynamic centre follow the stretched lattice at
  each Mach number.
- **Forces.** Kutta–Joukowski on the bound segments. Induced drag from a Trefftz-plane analysis.
  Rotary derivatives come from body rotation solutions.
- **Leading-edge suction.** Taken per spanwise strip from the first chordwise panel (Lan; Lamar).
  A suction efficiency κ is calibrated so that the near-field drag matches the Trefftz drag.

## Vortex lift and breakdown

The Polhamus leading-edge-suction analogy turns the strip suction force into a vortex normal
force, CN_v = c_s / cos Λ. Two vortex systems are modelled:

- **LERX/LEVCON vortex.** Sharp edge, so full vortex flow at all α. Breakdown reduces it as
  1 − 0.75·smoothstep(26°, 42°, α_e). The effective angle α_e includes 0.8 × the LEVCON
  deflection and ±0.6β for sideslip asymmetry.
- **Outer wing.** Flow is attached below about 7°. A separated vortex forms between 7° and 15°,
  delayed by 0.6 × the LE-flap deflection, and bursts as 1 − 0.75·smoothstep(14°, 30°, α_e).
- **Mach fade-out.** LE suction fades between M 0.85 and 1.5, and vortex lift between M 0.9
  and 1.6.

These breakdown progressions are **empirical**. Fighter-type LERX vortices are known to burst
across the trailing edge in the 25–40° range, but the Su-57 values are not public. The vortex
cores drawn in the 3D view use the suction-analogy strength. The dashed spiral marks the burst
position.

## Post-stall

Between α 36° and 58°, below Mach 1.4, the forces blend toward a normal-force plateau:

CN = CN90 · |sin α|^0.2, with CN90 = 1.2 · S_plan / S

S_plan = 117.3 m² is the projected planform area, rasterised from the surface mesh. The force
acts at the planform centroid, x = 12.5 m. The plateau shape follows fighter wind-tunnel trends,
where CN stays near its stall value well past CLmax. **It is not Su-57 data.** Above about 30° α,
read all results as trends.

## Bodies: source panels

- **Panels.** 3,042 constant-strength source triangles on the closed fuselage, canopy, nacelles,
  nozzles and booms (Hess and Smith), with exact near-field influence and a monopole far field.
- **Basis solutions.** Stored for the three freestream components and for unit transpiration
  through the intake faces and nozzle exits. The intake mass-flow ratio and the jet are
  therefore superpositions.
- **Coupling.** Lattice-induced and thickness-sheet velocities are added to the body solution
  for surface pressure.
- **Body forces.** Forebody Munk moments use an apparent-mass factor of 0.85. Viscous cross-flow
  uses η = 0.65 and c_dc = 1.2 on the projected plan and side areas.

## Drag build-up

CD = CD0 + CD_wave + CD_lift.

- **CD0** follows Raymer's component build-up:
  - turbulent flat-plate skin friction at the flight Reynolds number, with a roughness cut-off
    Reynolds number (smooth paint, k = 6.3 µm, by default);
  - form factors from t/c, x/c and sweep;
  - interference factors and a leakage and protuberance allowance;
  - nozzle base drag.
  The Data tab lists each item.
- **CD_wave.** Below the drag-divergence Mach number, the Korn equation (κ_A = 0.87) gives M_dd,
  and Lock's fourth-power law gives the rise. A smooth transition then joins the supersonic area
  rule: Harris far-field wave drag of the Mach-plane area distributions, averaged over roll
  angle, from the closed mould line.
- **CD_lift** is the drag component of the lattice, suction, vortex and body forces. It includes
  the loss of leading-edge suction with separation.

## Transonic and supersonic

- **Lift and AC.** The lift-curve slope and aerodynamic centre come from linear supersonic
  theory above M 1.2: subsonic or supersonic leading edge via the elliptic integral, tip
  correction, and the tail contribution. Between M 0.85 and 1.2 a cubic Hermite blend fairs them
  into the subsonic lattice values. Results in this band are an interpolation, not a transonic
  solution.
- **Supersonic surface pressure.** Local-inclination methods per vertex: tangent wedge on thin
  surfaces and tangent cone on bodies for windward faces, Prandtl–Meyer expansion for leeward
  faces.
- **Supersonic off-body field.** Linear theory of the roll-averaged equivalent body of
  revolution. Characteristics are Mach lines, and real shocks sit slightly ahead of them.
- **Shock overlay.** It is illustrative and has four parts:
  - a nose bow shock, with its angle from Taylor–Maccoll conical flow on the equivalent forebody
    cone;
  - a tail recompression Mach cone;
  - a note on whether the wing leading edge is subsonic or supersonic;
  - a schematic terminal shock at the intake mouth, assuming critical intake operation.

## Surface distributions and the boundary layer

- **Lifting surfaces.** The lattice loading ΔCp is split ± over the upper and lower surfaces,
  on top of the thickness-sheet Cp. A suction band sits under each vortex core, sized so that
  its integral equals the modelled vortex lift.
- **Bodies.** Source-panel Cp, Kármán–Tsien corrected, and clamped between vacuum and the
  modified-Newtonian maximum.
- **Local Mach.** Isentropic, from Cp.
- **Boundary-layer thickness.** Laminar (Blasius) or turbulent (1/7-power) flat-plate thickness
  on the local run length from the leading edge or nose.
- **Separation risk.** A heuristic index combining the model's separation and breakdown state
  with forebody cross-flow. It is illustrative and not a criterion.

## Off-body visualisation

- **Streamlines.** Second-order (midpoint) integration along the local flow direction, with an
  adaptive step. The field superposes the freestream, body sources, thickness sheets, lattice
  horseshoes and prescribed vortex filaments with viscous cores. Above Mach 1, the
  equivalent-body linear field is used instead. Colour is local speed V/V∞.
- **Slices.** Sample Cp, V/V∞ or axial vorticity on an x, y or z plane. On cross-flow planes the
  in-plane vectors show the velocity minus the freestream, so vortices show up as swirls.

## Sanity checks (not validation)

`npm test` runs these checks on the model:

- ISA reference values.
- Symmetry: zero lateral coefficients at β = 0.
- Lift rises monotonically through the attached and vortex-lift range.
- The normal-force plateau holds to 90°.
- CLα rises with Mach below M 0.85.
- Drag rises through Mach 1, and the aerodynamic centre moves aft supersonically.
- Signs of CYβ, Clβ, Cnβ, Clp, Cmq, Cnr, Clr, CYr and every control surface.
- Trim convergence.

Classical estimates for comparison:

- **Lift-curve slope.** DATCOM/Helmbold for an isolated AR 2.5 trapezoid with this mid-chord
  sweep gives CLα ≈ 2.9 /rad. The model gives 3.0 /rad at M 0.2 for the whole configuration,
  including LERX, body and tails, referred to 78.8 m².
- **Clr ≈ CL/4.** The model gives 0.090 at CL 0.35; the estimate is 0.088.
- **CYp is positive at moderate α.** At α 6°, M 0.5 the model gives +0.146 (+0.166 at α 10°).
  The whole value comes from leading-edge suction. On the more loaded swept wing the suction
  tilts outboard, toward that wing. With suction switched off, CYp is −0.004, which is the
  canted fins' small negative contribution. The value goes back to about zero at α 0° and α 20°,
  once the outer wing has separated. This is the usual swept-wing behaviour, not a sign error.
  It is still one of the least certain derivatives here.

These checks show the implementation behaves sensibly. They say nothing about how close it is to
the real aircraft.

## Limitations

- Potential flow with empirical vortex and separation models. There is no viscous–inviscid
  coupling, shock–boundary-layer interaction, buffet, unsteady flow or hysteresis. Reynolds
  number affects only skin friction, not vortex breakdown or separation.
- Between M 0.85 and 1.2, results are faired between two theories. Supersonic pressures come
  from local-inclination and linear methods, with no shock-expansion interaction between
  components.
- Several things are not public and are not modelled:
  - intake ramps, bleed and bypass (the intake is a mass-flow sink at the engine face);
  - nozzle area and vectoring schedules;
  - the flight-control laws.
- Mass, inertia and the CG are not public, so stability depends on the moment reference you
  choose. The published normal take-off mass is listed but not used.
- The geometry is a reconstruction (see [GEOMETRY.md](GEOMETRY.md)), with shape errors from
  centimetres to decimetres. The fin cant, airfoils, twist, hinge positions and travel limits are
  assumptions.
- Thin-surface lattice: the lattice ignores thickness for lift. A separate source sheet adds the
  thickness to the surface pressure.

## References

- Polhamus, E. C., *A concept of the vortex lift of sharp-edge delta wings based on a
  leading-edge-suction analogy*, NASA TN D-3767, 1966.
- Lan, C. E., *A quasi-vortex-lattice method in thin wing theory*, Journal of Aircraft 11(9), 1974.
- Lamar, J. E., *Extension of leading-edge-suction analogy to wings with separated flow around
  the side edges at subsonic speeds*, NASA TR R-428, 1974.
- Hess, J. L. and Smith, A. M. O., *Calculation of potential flow about arbitrary bodies*,
  Progress in Aerospace Sciences 8, 1967.
- Katz, J. and Plotkin, A., *Low-Speed Aerodynamics*, 2nd ed., Cambridge University Press, 2001.
- Harris, R. V., *An analysis and correlation of aircraft wave drag*, NASA TM X-947, 1964.
- Raymer, D. P., *Aircraft Design: A Conceptual Approach*, AIAA, ch. 12.
- *U.S. Standard Atmosphere, 1976*, NOAA/NASA/USAF.
