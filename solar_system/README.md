# Solar System: real-time 3D simulation in Rust + Bevy

An interactive, physically grounded model of the Solar System built with
[Bevy 0.15](https://bevyengine.org) and [bevy_egui](https://github.com/vladbat00/bevy_egui).
The Sun, the eight planets and the Moon follow **Keplerian elliptical orbits**
solved every frame. The project contains **no asset files**: every planetary
texture, the rings, the starfield and all shaders are generated procedurally
in code at start-up.

![Overview with HUD](docs/overview.jpg)
![Close-ups: Earth & Moon, Saturn, Jupiter, Mars](docs/closeups.jpg)

<sub>Screenshots were captured from the app itself (the overview's FPS readout
comes from a CPU-only software renderer used for automated checks; on a real
GPU the app runs far faster).</sub>

---

## Build & run

```bash
cargo run --release
```

That's it: no assets to download, no extra steps. The first build compiles
Bevy and takes a few minutes; later builds are incremental.

| Command | Purpose |
|---|---|
| `cargo run --release` | Optimised build (recommended) |
| `cargo run` | Debug build; dependencies are still compiled at `opt-level = 3` so it stays smooth |
| `cargo run --release --features wayland` | Native Wayland on Linux (X11/XWayland is the default) |
| `cargo test --release` | Unit tests: Kepler solver, calendar, orbits, rotation, picking, UI formatting |
| `SOLAR_TEXTURE_DUMP=/tmp/tex cargo test --release dump_textures -- --ignored` | Write every procedural texture as a `.ppm` image |

**Requirements**

* Rust 1.82 or newer (Bevy 0.15's MSRV).
* A GPU with Vulkan, Metal or DirectX 12 support.
* Linux runtime libraries normally present on desktops: a Vulkan or Mesa
  driver and `libxkbcommon-x11` (Debian/Ubuntu: `libxkbcommon-x11-0`).
  Bevy's audio and gamepad features are disabled, so **no ALSA or libudev
  development headers are needed to compile**.
* To force a graphics backend, set `WGPU_BACKEND=vulkan|dx12|metal`.

---

## Controls

| Input | Action |
|---|---|
| **Left-drag** | Orbit the camera around the focus point |
| **Right-drag** / middle-drag | Pan |
| **Mouse wheel** | Zoom (exponential, damped) |
| **Click a body** | Select it and fly the camera to it; the camera keeps tracking it while you orbit |
| `Space` | Play / pause |
| `R` | Reset camera to the Sun overview |
| `O` | Toggle orbit lines |
| `L` | Toggle floating labels |
| `1` – `9` | Focus Sun, Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, Neptune |
| `M` | Focus the Moon |
| `Backspace` | Reverse / forward time |
| `[` / `]` | Halve / double the time scale |
| `H` | Hide / show the HUD (for clean screenshots) |

### HUD

* **Bottom time bar**: play/pause, reverse, a logarithmic speed slider from
  `0×` (frozen) up to **500 Earth days per second**, presets (`1 hr/s`,
  `1 day/s`, `10 days/s`, `100 days/s`), the simulated UTC date (hover for
  the Julian Date), **Now** (jump to the real current date) and **Reset Camera**.
* **Left panel**: quick-select list for every body plus toggles for orbit
  lines, 3D-projected labels, the asteroid belt, axial-tilt lines, bloom and
  the starfield.
* **Right inspector**: real data for the selected body (classification,
  diameter, mass, gravity, escape velocity, mean temperature, axial tilt,
  sidereal and solar day, moons, semi-major axis, perihelion/aphelion,
  eccentricity, inclination, period) and **live telemetry** (current
  distance from the Sun, current orbital speed in km/s, distance from Earth,
  sunlight travel time, true anomaly, orbital progress, rotation angle).
* **Performance overlay**: live FPS and frame time, plus progress while the
  procedural textures are still being generated.

---

## What is simulated

### Orbital mechanics (`physics.rs`, `data.rs`)
* Each body stores real elements: semi-major axis *a*, eccentricity *e*,
  inclination *i*, longitude of the ascending node *Ω*, argument of
  periapsis *ω*, mean anomaly at J2000 and orbital period. The planets use JPL's
  *Keplerian Elements for Approximate Positions of the Major Planets*
  (J2000 epoch). The Moon orbits Earth and includes its 18.6-year nodal
  regression and 8.85-year apsidal precession.
* Every frame, Kepler's equation **M = E − e·sin E** is solved with
  **Newton–Raphson** iteration. The position and the instantaneous velocity
  (from dE/dt) are then rotated from the perifocal frame into ecliptic
  coordinates. That is where the km/s telemetry comes from.
* The clock starts at **your computer's current date and time**, so planet
  positions roughly match the real sky. It tracks the Julian Date and
  converts it to a Gregorian calendar date with Meeus' algorithm.
* **Rotation**: sidereal periods plus IAU pole right ascension and
  declination give each spin axis its true orientation in space. Venus and
  Uranus rotate retrograde, and Uranus lies on its side (97.8°). The Moon is
  tidally locked, with its near side facing Earth. At extreme time scales
  the *displayed* spin is rate-limited so planets don't strobe; telemetry
  always uses the true values.

### Scale
Real distances would make planets invisible, so the scene compresses them:

* distance from the Sun: `r_scene = 40 · r_AU^0.5`, so 1 AU is 40 units and Neptune sits at about 219 units;
* radii: `(R / R⊕)^0.55`, so Earth is 1 unit and Jupiter about 3.7; the Sun is clamped to 8 units;
* the Moon's orbit is scaled linearly (3.6 units) so its true ellipse shape survives.

Every number shown in the UI is the true astronomical value.

### Lighting
A single `PointLight` at the Sun lights every body, with shadows disabled
because one cube shadow map cannot resolve planets at solar-system scale.
Each planet material scales its albedo by `(d / 1 AU)²` to cancel the light's
inverse-square falloff. Every planet is therefore readable while its day/night
terminator stays physically placed. A subtle `AmbientLight` plus a faint
emissive floor keep night sides dimly visible. The camera is HDR with
TonyMcMapface tonemapping and toggleable `Bloom`.

---

## Procedural visuals

All maps are RGBA8 equirectangular images, sampled from seeded 3D simplex
fBm on the unit sphere, so they are seamless with no pole pinching. They get
CPU-built mip chains and anisotropic filtering. Generation runs on
background threads, one per body, so the window is interactive immediately;
each planet swaps its flat catalogue colour for its textures as soon as
they are ready.

| Body | Procedural features |
|---|---|
| Sun | WGSL plasma shader: domain-warped granulation, filaments, sunspot belts, limb darkening, HDR output for bloom; camera-facing corona billboard with streamers |
| Mercury, Moon | Multi-octave crater fields (bowls, rims, ejecta, bright ray systems) + normal maps; lunar maria on the near side |
| Venus | Swirling golden-white sulfuric cloud bands with the dark "Y" chevron |
| Earth | Continents, shallow/deep oceans, climate-driven biomes (deserts, forests, tundra), mountains, polar ice; a roughness map (shiny oceans with a sun glint, matte land); normal map; a separate, independently rotating translucent cloud sphere with cyclones; Fresnel atmosphere glow with sunset tint |
| Mars | Iron-oxide terrain, dark basaltic regions, polar caps, Valles Marineris, Olympus Mons, normal map |
| Jupiter | Latitude bands with sinusoidal + fBm domain warping, zonal streaks, the Great Red Spot (with internal swirl) and white ovals |
| Saturn | Soft banding, the north-polar hexagon, and a ring mesh with a radial colour/alpha profile: D, C and B rings, the **Cassini Division**, the A ring with the Encke and Keeler gaps, and the F ring. The ring shader computes the **planet's shadow on the rings** |
| Uranus / Neptune | Cyan and deep-azure banded atmospheres; Neptune's Great Dark Spot and cirrus; Uranus' faint tilted ring system |

* **Custom WGSL shaders** are embedded in `procedural.rs`: solar plasma,
  corona, atmosphere glow (optical depth through a shell, which gives a
  Fresnel-like limb), shadowed rings, starfield billboards, and a shared
  noise library imported with `#import solar_system::noise`.
* **Starfield**: 6,200 screen-space billboard stars pinned to the far plane,
  with spectral tints (blue-white, white, yellow, orange, red) and a Milky
  Way band oriented on the real galactic plane.
* **Asteroid belt**: 2,600 flat-shaded, noise-displaced rocks between Mars
  and Jupiter. Each has its own Keplerian orbit (with Jupiter's **Kirkwood
  gaps** carved out), a slight inclination and a slow tumble. They share six
  meshes and three materials, so Bevy batches them.
* **Gizmos**: anti-aliased orbit paths (the selected body's orbit is
  highlighted), plus optional spin-axis arrows with equator rings.

---

## Architecture

```
solar_system/
├── Cargo.toml          bevy 0.15 (trimmed features) + bevy_egui 0.33 + rand
└── src/
    ├── main.rs         App setup, plugin registration, system-set order, HDR camera + Bloom, Sun light
    ├── data.rs         Orbital elements, physical data, IAU poles, colours (BodyId → BodyData)
    ├── physics.rs      Kepler solver, BodyStates, axial rotation, scene scale, SimClock, orbit paths
    ├── procedural.rs   Noise, textures, meshes, WGSL materials, body/starfield spawning, gizmos
    ├── asteroids.rs    Belt generation (Kirkwood gaps) and parallel per-frame orbit updates
    ├── camera.rs       Damped arcball camera, body tracking, ray-sphere picking, keyboard shortcuts
    └── ui.rs           egui HUD: time bar, navigator, telemetry inspector, FPS, projected labels
```

Each frame runs a fixed chain of system sets in `Update`:

```
Ui ─▶ Input ─▶ Clock ─▶ Simulate ─▶ Camera ─▶ Overlay
egui   keys,    advance  Kepler solve,   follow target,   gizmos, labels,
panels mouse,   Julian   rotation,       damping          rings, starfield,
       picking  date     asteroids                        bloom toggle
```

* `SimClock` (resource) is the single source of time. `BodyStates`
  (resource) holds the heliocentric position and velocity, scene position,
  spin and pole of every body; the camera, labels, picking, gizmos and
  telemetry all read it, so they agree exactly.
* Body entities are hierarchies (`Root` → `Surface` / `Clouds` / atmosphere
  / `Equatorial` rings). A single `BodyPart` component tells the transform
  system which part of the state drives each node.

### Performance design (target: 60+ FPS in release)
* No shadow maps; shared sphere and rock meshes; materials shared across
  the asteroid belt (automatic batching).
* Asteroid orbits are solved with `Query::par_iter_mut` across all cores.
* Mip-mapped textures avoid shimmer and texture-cache thrashing at a distance.
* Procedural textures are built on background threads, not on the render loop.
* Dependencies are always optimised (`[profile.dev.package."*"] opt-level = 3`).

---

## Data sources
* E. M. Standish, *Keplerian Elements for Approximate Positions of the Major Planets* (JPL Solar System Dynamics).
* IAU WGCCRE report on cartographic coordinates and rotational elements (pole RA/Dec, prime meridians).
* NASA planetary fact sheets (radii, masses, rotation periods, temperatures, obliquities).
* J. Meeus, *Astronomical Algorithms* (Julian Date ↔ calendar conversion).
