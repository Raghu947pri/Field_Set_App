# Geometry: reconstruction, provenance and construction

The shape is rebuilt from published overall dimensions and public imagery: photographs and
three-view drawings. Only the overall figures are published. Everything else is a reconstruction
fitted to imagery, or a modelling assumption where no public information exists. The model
contains no internal, structural or classified design information.

## Frame and units

- Origin at the nose tip. +x aft along the fuselage reference line, +y to starboard, +z up.
- Lengths in metres, angles in degrees.
- The aircraft is symmetric about y = 0. Left and right components are mirror images.

## Provenance codes

Every parameter in `src/geometry/su57.js` carries one of these codes. The tables at the end
list them all.

| Code | Meaning | Typical uncertainty |
|---|---|---|
| PUB | Publicly reported figure from secondary sources. Not manufacturer-certified. | rounding of the published value |
| EST | Estimated from public photographs and three-view proportions | ±5–10 % on lengths, ±3–5° on angles |
| ASM | Modelling assumption where no public information exists, such as aerofoils, twist and pivot positions | unknown |
| MOD | Modelling convenience, such as buried roots that keep the union watertight | none (not a real feature) |

Of the 70 parameters, 8 are PUB, 43 EST, 14 ASM and 5 MOD.

## Components

The model has 22 components. Each is a closed, consistently oriented triangle shell, and each
control surface rotates about its own hinge axis.

| Component | Construction |
|---|---|
| Fuselage | Lofted stations. Each section has an upper and a lower superelliptic lobe meeting at a chine, z = z_c ± h (1 − \|y/y_c\|^p)^(1/q). q ≈ 1 gives the sharp forebody chine; q ≈ 2 gives rounded sides aft. |
| Canopy | Separate loft blended into the forebody |
| Wing (L/R) | Modified NACA four-digit sections on the reconstructed planform, with a 48° leading-edge sweep and forward-swept trailing edge. The fixed wing is several closed pieces: wing-box segments plus hinge fairings matched to each control surface. |
| LEVCON (L/R) | Movable leading-edge root extension with a sharp edge, hinged at x = 7.2 m |
| LE flap, flaperon, aileron (L/R) | Wing segments cut along straight hinge lines, with semicircular hinge cylinders that keep the joint sealed at any deflection |
| Stabilator (L/R) | All-moving, pivot at 40 % root chord, root sealed into the tail boom |
| Fin (L/R) | All-moving, canted 26° outboard, pivot at 45 % root chord, root sealed into the boom |
| Nacelle (L/R) | Raked intake lip; superelliptic outer sections with a plumb inboard wall and raked outboard wall; intake duct running to a circular engine face at x = 9.3 m |
| Nozzle (L/R) | Axisymmetric nozzle (outer skin, lip and inner wall) with its exit at x = 19.05 m. The variable nozzle area is not modelled. |
| Tail boom (L/R) | Superelliptic beam carrying the stabilator and fin roots |

### Control surfaces

| Surface | Hinge | Travel (deg) | Positive | Role |
|---|---|---|---|---|
| LEVCON | x = 7.2 m, spanwise | −30 … +15 | LE up | pitch, vortex control (canard-like) |
| LE flap | 15 % local chord | 0 … +30 | LE down | camber, high-α vortex management |
| Flaperon | 75 % outer-wing chord | −20 … +30 | TE down | lift, roll |
| Aileron | 73 % local chord | −20 … +20 | TE down | roll |
| Stabilator | 40 % root chord | −25 … +15 | TE down | pitch, roll (differential) |
| Fin | 45 % root chord | −25 … +25 | TE left | yaw, directional stability |

Hinge positions and travel limits are estimates or assumptions; the real limits are not public.

## Watertight assembly

- **Buried roots.** Wing, stabilator and fin roots extend inside the body (MOD parameters), so
  every junction is a genuine solid overlap.
- **Sealed hinges.** Control surfaces and their coves share matching hinge cylinders, so a
  deflected surface stays closed against the fixed structure.
- **Boolean union.** The [Manifold](https://github.com/elalish/manifold) kernel turns the
  overlapping solids into one 2-manifold. Each output triangle keeps a component and face tag,
  which become the boundary patches (`aircraft_wall`, `intake_face_L/R` or `engine_face_L/R`,
  `nozzle_exit_L/R`).
- **Clean-up.** Edges shorter than 3 mm are collapsed, with link-condition and normal-flip
  checks. Needle triangles are then flipped where the two faces are coplanar to within 0.5°.
  Volume and area change by less than 0.1 %.

There are three export sources:

- **Clean outer mould line.** One shell with genus 0. Wing devices are faired at neutral;
  stabilator and fin deflections are applied. Use this for CFD.
- **Union with deflections.** Every control at its current deflection. Hinge-line gaps can leave
  small handles (genus > 0) or separate shells.
- **Separate components.** 22 closed solids, overlapping where they join. Use for CAD and
  visualisation.

## Not modelled

- Intake ramp and bleed or bypass details beyond the faired lip.
- Weapon bays, sensors (IRST, antennas), panel lines, gaps and steps, landing gear.
- Nozzle area and vectoring schedules.
- Aeroelastic deformation.

## Parameters

### Overall (published figures)

| Parameter | Value | Unit | Source | Note |
|---|---:|---|---|---|
| Overall length | 20.1 | m | PUB | Production airframe with longer tail stinger; T-50 prototypes ≈19.8 m |
| Wing span | 14.1 | m | PUB | Production wingtips; prototypes ≈13.95 m |
| Reference wing area | 78.8 | m² | PUB | Definition of the reference area is not published |
| Height (on gear) | 4.6 | m | PUB | Sources range 4.6–4.8 m |
| Normal take-off mass | 25000 | kg | PUB | Widely quoted; listed for context, not used by the analysis |
| Maximum take-off mass | 35000 | kg | PUB | Listed for context |
| Maximum Mach number | 2 | - | PUB | Sets the upper end of the Mach slider range (2.2) |
| Service ceiling | 20000 | m | PUB | Sets the altitude slider range |

### Wing

| Parameter | Value | Unit | Source | Note |
|---|---:|---|---|---|
| Wing leading-edge sweep | 48 | ° | EST | Secondary analyses quote ≈48°; consistent with plan-view imagery |
| Wing trailing-edge sweep (−: forward) | -14 | ° | EST | Secondary analyses quote ≈14°; sign estimated from imagery |
| Wing tip chord | 0.9 | m | EST |  |
| Wing tip leading-edge station x | 13.23 | m | EST |  |
| LERX / wing leading-edge kink, y | 2.8 | m | EST |  |
| Wing chord-plane height z | 0.1 | m | EST |  |
| Buried wing-root station y | 0.62 | m | MOD | Inside fuselage so the union is watertight |
| Wing dihedral | 0 | ° | ASM |  |
| Tip twist (+ nose-up) | 0 | ° | ASM | Linear from root |
| Thickness/chord at root | 0.055 | - | ASM | NACA modified 4-digit family |
| Thickness/chord at kink | 0.048 | - | ASM |  |
| Thickness/chord at tip | 0.035 | - | ASM |  |
| Chordwise position of max thickness | 0.4 | - | ASM |  |
| Outer-wing LE radius index (0 sharp, 6 NACA std) | 3 | - | ASM | LERX/LEVCON edges are sharp (index 0) |
| Blunt trailing-edge thickness | 0.004 | m | MOD | Finite TE for robust meshing |

### LERX and LEVCON

| Parameter | Value | Unit | Source | Note |
|---|---:|---|---|---|
| LEVCON apex station x | 4.3 | m | EST |  |
| LEVCON apex y (forebody chine) | 0.72 | m | EST |  |
| LEVCON hinge line x | 7.2 | m | EST | Hinge location not published |
| LEVCON outer extent y | 2.12 | m | EST |  |

### Control surfaces

| Parameter | Value | Unit | Source | Note |
|---|---:|---|---|---|
| LE flap inboard edge y | 2.85 | m | EST |  |
| LE flap outboard edge y | 6.8 | m | EST |  |
| LE flap hinge (fraction of local chord) | 0.15 | c | EST |  |
| Flaperon inboard edge y | 2.7 | m | EST |  |
| Flaperon outboard edge y | 4.78 | m | EST |  |
| Flaperon hinge (fraction of outer-wing chord) | 0.75 | c | EST |  |
| Aileron inboard edge y | 4.78 | m | EST |  |
| Aileron outboard edge y | 6.7 | m | EST |  |
| Aileron hinge (fraction of local chord) | 0.73 | c | EST |  |

### Tail surfaces

| Parameter | Value | Unit | Source | Note |
|---|---:|---|---|---|
| Stabilator root y (sealed into boom) | 2.52 | m | MOD |  |
| Stabilator tip y | 4.8 | m | EST |  |
| Stabilator root LE x | 15.7 | m | EST |  |
| Stabilator LE sweep | 48 | ° | EST | Planform-aligned with wing LE |
| Stabilator TE sweep | -14 | ° | EST | Planform-aligned with wing TE |
| Stabilator tip chord | 0.66 | m | EST |  |
| Stabilator chord-plane z | 0.02 | m | EST |  |
| Stabilator pivot (fraction of root chord) | 0.4 | c | ASM |  |
| Stabilator t/c root | 0.045 | - | ASM |  |
| Stabilator t/c tip | 0.035 | - | ASM |  |
| Fin root LE x | 13.9 | m | EST |  |
| Fin root y (on tail boom) | 2.36 | m | EST |  |
| Fin root z (sealed into boom) | 0.15 | m | MOD |  |
| Fin root chord | 3.5 | m | EST |  |
| Fin tip chord | 1.2 | m | EST |  |
| Fin span along cant axis | 2.65 | m | EST | Set so the fin tip suits the published 4.6 m height |
| Fin LE sweep | 47 | ° | EST |  |
| Fin outward cant from vertical | 26 | ° | EST | Not published; estimated from frontal imagery |
| Fin pivot (fraction of root chord) | 0.45 | c | ASM |  |
| Fin t/c root | 0.045 | - | ASM |  |
| Fin t/c tip | 0.035 | - | ASM |  |

### Propulsion integration

| Parameter | Value | Unit | Source | Note |
|---|---:|---|---|---|
| Engine axis y | 1.55 | m | EST |  |
| Engine axis z | -0.42 | m | EST |  |
| Aft nacelle radius | 0.6 | m | EST |  |
| Intake lip x (inner-top corner) | 6.45 | m | EST |  |
| Intake lip sweep dx/dy (plan view) | 0.4 | - | EST |  |
| Intake lip rake dx/dz (side view; lower lip forward) | 0.316 | - | EST |  |
| Intake inner wall y (diverter side) | 0.95 | m | EST |  |
| Intake lip thickness | 0.035 | m | ASM |  |
| Engine-face boundary station x | 9.3 | m | MOD | Placed at a convenient duct depth for CFD |
| Engine-face radius | 0.44 | m | EST |  |
| Nozzle exit x | 19.05 | m | EST |  |
| Nozzle exit outer radius | 0.525 | m | EST | Nozzle area varies in flight (not modelled) |
| Tail-boom axis y | 2.36 | m | EST |  |
