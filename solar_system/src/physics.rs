//! Keplerian orbital mechanics, axial rotation, the compressed scene scale
//! and the simulation clock.
//!
//! All astronomy is done in `f64` in the heliocentric ecliptic frame (AU,
//! days since J2000). Results are mapped into the `f32` Bevy scene with a
//! radial power-law compression so the whole system is navigable.

use std::f64::consts::{PI, TAU};
use std::fmt;
use std::time::{SystemTime, UNIX_EPOCH};

use bevy::math::DVec3;
use bevy::prelude::*;

use crate::data::{
    BodyData, BodyId, OrbitalElements, AU_PER_DAY_TO_KM_S, BODY_COUNT, J2000_JD, OBLIQUITY_J2000_DEG,
};
use crate::AppSet;

pub struct PhysicsPlugin;

impl Plugin for PhysicsPlugin {
    fn build(&self, app: &mut App) {
        let clock = SimClock::starting_now();
        let states = BodyStates::computed_at(clock.days_since_j2000());
        app.insert_resource(clock)
            .insert_resource(states)
            .insert_resource(OrbitPaths::build())
            .add_systems(Update, advance_clock.in_set(AppSet::Clock))
            .add_systems(
                Update,
                (update_body_states, apply_body_transforms)
                    .chain()
                    .in_set(AppSet::Simulate),
            );
    }
}

// ---------------------------------------------------------------------------
// Scene scale
// ---------------------------------------------------------------------------

/// Scene units for a body 1 AU from the Sun.
pub const DISTANCE_SCALE: f64 = 40.0;
/// Radial compression exponent: `r_scene = DISTANCE_SCALE · r_AU^p`.
pub const DISTANCE_EXPONENT: f64 = 0.5;
/// Earth's radius in scene units; other radii scale by `(R / R⊕)^RADIUS_EXPONENT`.
pub const EARTH_SCENE_RADIUS: f64 = 1.0;
/// Compression exponent for body radii.
pub const RADIUS_EXPONENT: f64 = 0.55;
/// The Sun is clamped so it never swallows Mercury's orbit.
pub const SUN_SCENE_RADIUS: f32 = 8.0;
/// Semi-major axis of the Moon's (linearly scaled) orbit around Earth.
pub const MOON_ORBIT_SCENE_RADIUS: f64 = 3.6;
/// Distance (1 AU in scene units) at which the Sun's light is calibrated.
pub const LIGHT_REFERENCE_DISTANCE: f32 = 40.0;
/// Number of segments used for orbit polylines.
pub const ORBIT_SEGMENTS: usize = 360;

/// Compressed scene distance for a heliocentric distance in AU.
pub fn scene_distance(au: f64) -> f64 {
    DISTANCE_SCALE * au.max(0.0).powf(DISTANCE_EXPONENT)
}

/// Converts a vector from ecliptic axes (x → vernal equinox, z → north
/// ecliptic pole) to Bevy's Y-up axes. The mapping is a proper rotation, so
/// prograde orbits stay counter-clockwise when seen from +Y.
pub fn ecliptic_to_scene(v: DVec3) -> DVec3 {
    DVec3::new(v.x, v.z, -v.y)
}

/// Maps a heliocentric ecliptic position (AU) to scene space, preserving its
/// direction and compressing its distance from the Sun.
pub fn heliocentric_to_scene(pos_au: DVec3) -> Vec3 {
    let r = pos_au.length();
    if r <= 1e-12 {
        return Vec3::ZERO;
    }
    ecliptic_to_scene(pos_au * (scene_distance(r) / r)).as_vec3()
}

/// Maps a geocentric lunar offset (AU) to a scene-space offset from Earth.
/// The lunar orbit is scaled linearly so its true ellipse shape is kept.
pub fn moon_offset_to_scene(offset_au: DVec3, moon_a_au: f64) -> Vec3 {
    ecliptic_to_scene(offset_au * (MOON_ORBIT_SCENE_RADIUS / moon_a_au)).as_vec3()
}

/// Rendered radius of a body in scene units.
pub fn scene_radius(id: BodyId) -> f32 {
    if id == BodyId::Sun {
        return SUN_SCENE_RADIUS;
    }
    let ratio = id.data().radius_km / BodyId::Earth.data().radius_km;
    (EARTH_SCENE_RADIUS * ratio.powf(RADIUS_EXPONENT)) as f32
}

/// Mean heliocentric distance (AU) of a body, using its parent for moons.
pub fn mean_solar_distance_au(id: BodyId) -> f64 {
    let data = id.data();
    match (data.parent, data.orbit) {
        (Some(parent), _) => mean_solar_distance_au(parent),
        (None, Some(orbit)) => orbit.semi_major_axis_au,
        (None, None) => 0.0,
    }
}

/// Brightness factor that cancels the inverse-square falloff of the central
/// point light at a body's mean (scene) distance, so every planet is lit as
/// if it sat at 1 AU while the day/night terminator stays physically placed.
pub fn light_compensation(id: BodyId) -> f32 {
    let au = mean_solar_distance_au(id);
    if au <= 0.0 {
        return 1.0;
    }
    let d = scene_distance(au) as f32 / LIGHT_REFERENCE_DISTANCE;
    d * d
}

// ---------------------------------------------------------------------------
// Kepler solver
// ---------------------------------------------------------------------------

/// Wraps an angle to `[-π, π)`.
pub fn wrap_pi(x: f64) -> f64 {
    (x + PI).rem_euclid(TAU) - PI
}

/// Solves Kepler's equation `M = E − e·sin E` for the eccentric anomaly `E`
/// with Newton–Raphson iteration (quadratic convergence; typically 3–5 steps).
pub fn solve_kepler(mean_anomaly: f64, eccentricity: f64) -> f64 {
    let m = wrap_pi(mean_anomaly);
    let e = eccentricity.clamp(0.0, 0.999_999);
    let mut ecc_anomaly = if e < 0.8 { m + e * m.sin() } else { PI.copysign(m) };
    for _ in 0..50 {
        let (sin_e, cos_e) = ecc_anomaly.sin_cos();
        let residual = ecc_anomaly - e * sin_e - m;
        let step = residual / (1.0 - e * cos_e);
        ecc_anomaly -= step;
        if step.abs() < 1e-14 {
            break;
        }
    }
    ecc_anomaly
}

/// Instantaneous orbital state relative to the orbit's focus.
#[derive(Clone, Copy, Debug, Default)]
pub struct OrbitState {
    /// Position in ecliptic coordinates (AU).
    pub position_au: DVec3,
    /// Velocity in ecliptic coordinates (AU/day).
    pub velocity_au_day: DVec3,
    pub mean_anomaly: f64,
    pub eccentric_anomaly: f64,
    pub true_anomaly: f64,
}

impl OrbitalElements {
    /// Mean motion `n = 2π / T` (radians per day).
    pub fn mean_motion(&self) -> f64 {
        TAU / self.anomalistic_period_days
    }

    /// Perifocal basis vectors `P` (towards periapsis) and `Q` (90° ahead in
    /// the orbital plane) expressed in ecliptic coordinates, including the
    /// secular drift of the node and periapsis.
    pub fn perifocal_basis(&self, days: f64) -> (DVec3, DVec3) {
        let node = (self.ascending_node_deg + self.node_rate_deg_per_day * days).to_radians();
        let peri = (self.arg_periapsis_deg + self.periapsis_rate_deg_per_day * days).to_radians();
        let inc = self.inclination_deg.to_radians();
        let (sn, cn) = node.sin_cos();
        let (sw, cw) = peri.sin_cos();
        let (si, ci) = inc.sin_cos();
        let p = DVec3::new(cn * cw - sn * sw * ci, sn * cw + cn * sw * ci, sw * si);
        let q = DVec3::new(-cn * sw - sn * cw * ci, -sn * sw + cn * cw * ci, cw * si);
        (p, q)
    }

    /// Unit normal of the orbital plane (direction of orbital angular momentum).
    pub fn orbit_normal(&self, days: f64) -> DVec3 {
        let (p, q) = self.perifocal_basis(days);
        p.cross(q).normalize()
    }

    pub fn mean_anomaly_at(&self, days: f64) -> f64 {
        wrap_pi(self.mean_anomaly_deg.to_radians() + self.mean_motion() * days)
    }

    /// Position on the orbit for a given eccentric anomaly (used to draw
    /// orbit paths without solving Kepler's equation).
    pub fn point_at_eccentric_anomaly(&self, ecc_anomaly: f64, days: f64) -> DVec3 {
        let e = self.eccentricity;
        let a = self.semi_major_axis_au;
        let (sin_e, cos_e) = ecc_anomaly.sin_cos();
        let (p, q) = self.perifocal_basis(days);
        p * (a * (cos_e - e)) + q * (a * (1.0 - e * e).sqrt() * sin_e)
    }

    /// Full position/velocity state at `days` since J2000.
    pub fn state_at(&self, days: f64) -> OrbitState {
        let e = self.eccentricity;
        let a = self.semi_major_axis_au;
        let m = self.mean_anomaly_at(days);
        let ecc_anomaly = solve_kepler(m, e);
        let (sin_e, cos_e) = ecc_anomaly.sin_cos();
        let sqrt_1me2 = (1.0 - e * e).sqrt();

        // Perifocal coordinates and their time derivatives.
        let x = a * (cos_e - e);
        let y = a * sqrt_1me2 * sin_e;
        let e_dot = self.mean_motion() / (1.0 - e * cos_e);
        let vx = -a * sin_e * e_dot;
        let vy = a * sqrt_1me2 * cos_e * e_dot;

        let (p, q) = self.perifocal_basis(days);
        let half = 0.5 * ecc_anomaly;
        let true_anomaly = 2.0 * ((1.0 + e).sqrt() * half.sin()).atan2((1.0 - e).sqrt() * half.cos());

        OrbitState {
            position_au: p * x + q * y,
            velocity_au_day: p * vx + q * vy,
            mean_anomaly: m,
            eccentric_anomaly: ecc_anomaly,
            true_anomaly,
        }
    }

    pub fn periapsis_au(&self) -> f64 {
        self.semi_major_axis_au * (1.0 - self.eccentricity)
    }

    pub fn apoapsis_au(&self) -> f64 {
        self.semi_major_axis_au * (1.0 + self.eccentricity)
    }
}

// ---------------------------------------------------------------------------
// Axial rotation
// ---------------------------------------------------------------------------

/// Converts a J2000 equatorial direction (right ascension / declination in
/// degrees) into a unit vector in scene space.
pub fn equatorial_to_scene(ra_deg: f64, dec_deg: f64) -> Vec3 {
    let ra = ra_deg.to_radians();
    let dec = dec_deg.to_radians();
    let equatorial = DVec3::new(dec.cos() * ra.cos(), dec.cos() * ra.sin(), dec.sin());
    let (se, ce) = OBLIQUITY_J2000_DEG.to_radians().sin_cos();
    let ecliptic = DVec3::new(
        equatorial.x,
        equatorial.y * ce + equatorial.z * se,
        -equatorial.y * se + equatorial.z * ce,
    );
    ecliptic_to_scene(ecliptic).normalize().as_vec3()
}

/// Direction of a body's north rotational pole in scene coordinates.
pub fn pole_axis_scene(data: &BodyData) -> Vec3 {
    equatorial_to_scene(data.pole_ra_deg, data.pole_dec_deg)
}

/// Rotation mapping a mesh's local +Y axis onto the body's north pole.
pub fn axis_alignment(data: &BodyData) -> Quat {
    Quat::from_rotation_arc(Vec3::Y, pole_axis_scene(data))
}

/// True prime-meridian angle `W = W₀ + 360°·t/P` (degrees). Negative periods
/// (Venus, Uranus) produce retrograde rotation.
pub fn rotation_angle_deg(data: &BodyData, days: f64) -> f64 {
    data.prime_meridian_deg + 360.0 * days * 24.0 / data.sidereal_rotation_hours
}

/// Largest rotation step shown per frame. At extreme time scales a planet
/// would spin hundreds of times per second and strobe; the visual spin is
/// rate-limited instead (telemetry always uses the true period).
const MAX_VISUAL_SPIN_STEP_DEG: f64 = 24.0;
/// Extra eastward drift of Earth's cloud layer relative to the surface.
const CLOUD_DRIFT_DEG_PER_DAY: f64 = 6.0;

// ---------------------------------------------------------------------------
// Body state
// ---------------------------------------------------------------------------

/// Live kinematic state of one body.
#[derive(Clone, Copy, Debug)]
pub struct BodyState {
    /// Heliocentric ecliptic position (AU).
    pub helio_position_au: DVec3,
    /// Heliocentric ecliptic velocity (AU/day).
    pub helio_velocity_au_day: DVec3,
    /// Position relative to the orbited body (AU); equals heliocentric for planets.
    pub orbit_position_au: DVec3,
    /// Velocity relative to the orbited body (AU/day).
    pub orbit_velocity_au_day: DVec3,
    pub mean_anomaly_rad: f64,
    pub true_anomaly_rad: f64,
    /// Position of the body's centre in scene space.
    pub scene_position: Vec3,
    /// Rendered radius in scene units.
    pub scene_radius: f32,
    /// North rotational pole (unit vector, scene space).
    pub pole_axis: Vec3,
    /// Maps local +Y onto the pole.
    pub alignment: Quat,
    /// True prime-meridian angle (degrees, unwrapped).
    pub true_rotation_deg: f64,
    /// Displayed (rate-limited) rotation angle (degrees).
    pub visual_rotation_deg: f64,
    /// Final surface orientation: `alignment · R_y(visual_rotation)`.
    pub spin: Quat,
}

impl BodyState {
    /// Orbital speed relative to the orbited body (km/s).
    pub fn orbital_speed_km_s(&self) -> f64 {
        self.orbit_velocity_au_day.length() * AU_PER_DAY_TO_KM_S
    }

    /// Speed relative to the Sun (km/s).
    pub fn heliocentric_speed_km_s(&self) -> f64 {
        self.helio_velocity_au_day.length() * AU_PER_DAY_TO_KM_S
    }

    /// Current distance from the Sun (AU).
    pub fn solar_distance_au(&self) -> f64 {
        self.helio_position_au.length()
    }
}

/// Kinematic state for every body, recomputed each frame from the clock.
#[derive(Resource, Clone, Debug)]
pub struct BodyStates {
    pub bodies: [BodyState; BODY_COUNT],
    /// Orientation of Earth's cloud sphere.
    pub cloud_spin: Quat,
    cloud_rotation_deg: f64,
    /// Phase offset that turns the Moon's textured near side (longitude 0)
    /// towards Earth; the IAU rotation rate then keeps it tidally locked.
    moon_rotation_offset_deg: f64,
}

impl BodyStates {
    pub fn get(&self, id: BodyId) -> &BodyState {
        &self.bodies[id.index()]
    }

    /// Builds the state at `days` since J2000 with exact rotation angles.
    pub fn computed_at(days: f64) -> Self {
        let bodies = BodyId::ALL.map(|id| {
            let data = id.data();
            let alignment = axis_alignment(data);
            let rotation = rotation_angle_deg(data, days);
            BodyState {
                helio_position_au: DVec3::ZERO,
                helio_velocity_au_day: DVec3::ZERO,
                orbit_position_au: DVec3::ZERO,
                orbit_velocity_au_day: DVec3::ZERO,
                mean_anomaly_rad: 0.0,
                true_anomaly_rad: 0.0,
                scene_position: Vec3::ZERO,
                scene_radius: scene_radius(id),
                pole_axis: pole_axis_scene(data),
                alignment,
                true_rotation_deg: rotation,
                visual_rotation_deg: rotation,
                spin: alignment * Quat::from_rotation_y(rotation.to_radians() as f32),
            }
        });
        let earth_rotation = bodies[BodyId::Earth.index()].visual_rotation_deg;
        let mut states = Self {
            bodies,
            cloud_spin: Quat::IDENTITY,
            cloud_rotation_deg: earth_rotation + 40.0,
            moon_rotation_offset_deg: 0.0,
        };
        states.update(days, 0.0);

        // Longitude (in the Moon's unrotated frame) of the direction to Earth.
        let moon = states.get(BodyId::Moon);
        let to_earth = states.get(BodyId::Earth).scene_position - moon.scene_position;
        let local = moon.alignment.inverse() * to_earth.normalize_or_zero();
        let earth_longitude = f64::from((-local.z).atan2(local.x)).to_degrees();
        states.moon_rotation_offset_deg = earth_longitude - moon.true_rotation_deg;
        states.update(days, 0.0);
        states
    }

    /// Advances every body to `days` since J2000; `delta_days` is the clock
    /// step taken this frame (drives the rate-limited visual spin).
    pub fn update(&mut self, days: f64, delta_days: f64) {
        for id in BodyId::ALL {
            let data = id.data();
            let index = id.index();

            // --- Orbit -------------------------------------------------------
            if let Some(orbit) = data.orbit {
                let state = orbit.state_at(days);
                let (parent_pos, parent_vel, parent_scene) = match data.parent {
                    Some(parent) => {
                        let p = &self.bodies[parent.index()];
                        (p.helio_position_au, p.helio_velocity_au_day, p.scene_position)
                    }
                    None => (DVec3::ZERO, DVec3::ZERO, Vec3::ZERO),
                };
                let body = &mut self.bodies[index];
                body.orbit_position_au = state.position_au;
                body.orbit_velocity_au_day = state.velocity_au_day;
                body.helio_position_au = parent_pos + state.position_au;
                body.helio_velocity_au_day = parent_vel + state.velocity_au_day;
                body.mean_anomaly_rad = state.mean_anomaly;
                body.true_anomaly_rad = state.true_anomaly;
                body.scene_position = if data.parent.is_some() {
                    parent_scene + moon_offset_to_scene(state.position_au, orbit.semi_major_axis_au)
                } else {
                    heliocentric_to_scene(state.position_au)
                };
            }

            // --- Rotation ----------------------------------------------------
            let body = &mut self.bodies[index];
            let true_rotation = rotation_angle_deg(data, days);
            if id == BodyId::Moon {
                // Tidal locking must hold exactly, whatever the time scale.
                body.visual_rotation_deg = true_rotation + self.moon_rotation_offset_deg;
            } else {
                let step = true_rotation - body.true_rotation_deg;
                body.visual_rotation_deg += step.clamp(-MAX_VISUAL_SPIN_STEP_DEG, MAX_VISUAL_SPIN_STEP_DEG);
                body.visual_rotation_deg = body.visual_rotation_deg.rem_euclid(360.0);
            }
            body.true_rotation_deg = true_rotation;
            body.spin = body.alignment * Quat::from_rotation_y(body.visual_rotation_deg.to_radians() as f32);
        }

        // Earth's clouds: surface rotation plus a slow drift.
        let earth = BodyId::Earth.data();
        let cloud_step =
            360.0 * delta_days * 24.0 / earth.sidereal_rotation_hours + CLOUD_DRIFT_DEG_PER_DAY * delta_days;
        self.cloud_rotation_deg = (self.cloud_rotation_deg
            + cloud_step.clamp(-MAX_VISUAL_SPIN_STEP_DEG * 1.03, MAX_VISUAL_SPIN_STEP_DEG * 1.03))
        .rem_euclid(360.0);
        self.cloud_spin = self.bodies[BodyId::Earth.index()].alignment
            * Quat::from_rotation_y(self.cloud_rotation_deg.to_radians() as f32);
    }
}

/// Role of an entity within a body's hierarchy; tells
/// [`apply_body_transforms`] which part of the state drives its transform.
#[derive(Component, Clone, Copy, Debug)]
pub enum BodyPart {
    /// Root node: translation follows the orbit.
    Root(BodyId),
    /// Surface mesh: rotation follows the axial spin.
    Surface(BodyId),
    /// Earth's cloud shell.
    Clouds,
    /// Fixed to the equatorial plane without spinning (rings).
    Equatorial(BodyId),
}

fn advance_clock(time: Res<Time>, mut clock: ResMut<SimClock>) {
    // Clamp the real-time step so a stalled frame does not teleport planets.
    let dt = time.delta_secs_f64().min(0.25);
    let target = (clock.jd + clock.effective_rate() * dt).clamp(MIN_JD, MAX_JD);
    clock.last_delta_days = target - clock.jd;
    clock.jd = target;
}

fn update_body_states(clock: Res<SimClock>, mut states: ResMut<BodyStates>) {
    states.update(clock.days_since_j2000(), clock.last_delta_days);
}

fn apply_body_transforms(states: Res<BodyStates>, mut parts: Query<(&BodyPart, &mut Transform)>) {
    for (part, mut transform) in &mut parts {
        match *part {
            BodyPart::Root(id) => transform.translation = states.get(id).scene_position,
            BodyPart::Surface(id) => transform.rotation = states.get(id).spin,
            BodyPart::Clouds => transform.rotation = states.cloud_spin,
            BodyPart::Equatorial(id) => transform.rotation = states.get(id).alignment,
        }
    }
}

// ---------------------------------------------------------------------------
// Orbit paths
// ---------------------------------------------------------------------------

/// Pre-sampled heliocentric orbit polylines in scene space.
#[derive(Resource, Debug)]
pub struct OrbitPaths {
    pub paths: Vec<(BodyId, Vec<Vec3>)>,
}

impl OrbitPaths {
    fn build() -> Self {
        let paths = BodyId::ALL
            .iter()
            .filter_map(|&id| {
                let data = id.data();
                match (data.parent, data.orbit) {
                    (None, Some(orbit)) => {
                        let points = (0..=ORBIT_SEGMENTS)
                            .map(|k| {
                                let ecc_anomaly = TAU * k as f64 / ORBIT_SEGMENTS as f64;
                                heliocentric_to_scene(orbit.point_at_eccentric_anomaly(ecc_anomaly, 0.0))
                            })
                            .collect();
                        Some((id, points))
                    }
                    _ => None,
                }
            })
            .collect();
        Self { paths }
    }
}

/// The Moon's current orbit as scene-space offsets from Earth's centre.
pub fn moon_orbit_offsets(days: f64, segments: usize) -> Vec<Vec3> {
    let Some(orbit) = BodyId::Moon.data().orbit else {
        return Vec::new();
    };
    (0..=segments)
        .map(|k| {
            let ecc_anomaly = TAU * k as f64 / segments as f64;
            moon_offset_to_scene(
                orbit.point_at_eccentric_anomaly(ecc_anomaly, days),
                orbit.semi_major_axis_au,
            )
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Simulation clock
// ---------------------------------------------------------------------------

/// Fastest selectable time scale (Earth days per real second).
pub const MAX_DAYS_PER_SECOND: f64 = 500.0;
/// Earliest supported date (JD 0 = 4713 BC January 1).
pub const MIN_JD: f64 = 0.0;
/// Latest supported date (AD 9999 December 31).
pub const MAX_JD: f64 = 5_373_484.0;

/// The simulation clock: current Julian Date, pause state, direction and
/// time scale.
#[derive(Resource, Clone, Debug)]
pub struct SimClock {
    /// Current Julian Date (treated as UTC for display).
    pub jd: f64,
    /// Time scale magnitude: simulated Earth days per real second (0–500).
    pub days_per_second: f64,
    pub paused: bool,
    /// When true, time runs backwards.
    pub reverse: bool,
    /// Signed number of days advanced during the most recent frame.
    pub last_delta_days: f64,
}

impl SimClock {
    pub fn starting_now() -> Self {
        Self {
            jd: current_julian_date(),
            days_per_second: 1.0,
            paused: false,
            reverse: false,
            last_delta_days: 0.0,
        }
    }

    pub fn days_since_j2000(&self) -> f64 {
        self.jd - J2000_JD
    }

    /// Signed simulated days per real second (0 while paused).
    pub fn effective_rate(&self) -> f64 {
        if self.paused {
            0.0
        } else if self.reverse {
            -self.days_per_second
        } else {
            self.days_per_second
        }
    }

    pub fn set_rate(&mut self, days_per_second: f64) {
        self.days_per_second = days_per_second.clamp(0.0, MAX_DAYS_PER_SECOND);
    }

    /// Jumps to the current real-world date and time.
    pub fn jump_to_now(&mut self) {
        self.jd = current_julian_date();
    }

    pub fn calendar(&self) -> CalendarDate {
        CalendarDate::from_julian_date(self.jd)
    }
}

/// Julian Date of the current system time.
pub fn current_julian_date() -> f64 {
    let unix_seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0);
    2_440_587.5 + unix_seconds / 86_400.0
}

/// Gregorian (Julian before 1582-10-15) calendar date and time of day.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CalendarDate {
    /// Astronomical year numbering (year 0 = 1 BC).
    pub year: i64,
    pub month: u32,
    pub day: u32,
    pub hour: u32,
    pub minute: u32,
    pub second: u32,
}

impl CalendarDate {
    /// Meeus, *Astronomical Algorithms*, chapter 7 (valid for JD ≥ 0).
    pub fn from_julian_date(jd: f64) -> Self {
        let jd = jd.max(0.0) + 0.5;
        let z = jd.floor();
        let f = jd - z;
        let a = if z < 2_299_161.0 {
            z
        } else {
            let alpha = ((z - 1_867_216.25) / 36_524.25).floor();
            z + 1.0 + alpha - (alpha / 4.0).floor()
        };
        let b = a + 1524.0;
        let c = ((b - 122.1) / 365.25).floor();
        let d = (365.25 * c).floor();
        let e = ((b - d) / 30.6001).floor();
        let day = (b - d - (30.6001 * e).floor()) as u32;
        let month = (if e < 14.0 { e - 1.0 } else { e - 13.0 }) as u32;
        let year = (if month > 2 { c - 4716.0 } else { c - 4715.0 }) as i64;
        let seconds_of_day = ((f * 86_400.0).floor() as u32).min(86_399);
        Self {
            year,
            month,
            day,
            hour: seconds_of_day / 3600,
            minute: (seconds_of_day % 3600) / 60,
            second: seconds_of_day % 60,
        }
    }
}

impl fmt::Display for CalendarDate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{:04}-{:02}-{:02} {:02}:{:02}:{:02} UTC",
            self.year, self.month, self.day, self.hour, self.minute, self.second
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kepler_solution_satisfies_equation() {
        for &e in &[0.0, 0.0167, 0.2056, 0.5, 0.9, 0.97] {
            for k in 0..64 {
                let m = -PI + TAU * k as f64 / 64.0;
                let ecc = solve_kepler(m, e);
                let residual = wrap_pi(ecc - e * ecc.sin() - m);
                assert!(residual.abs() < 1e-10, "e={e} M={m} residual={residual}");
            }
        }
    }

    #[test]
    fn j2000_epoch_calendar() {
        let date = CalendarDate::from_julian_date(J2000_JD);
        assert_eq!((date.year, date.month, date.day, date.hour), (2000, 1, 1, 12));
        // Meeus example 7.c: JD 2436116.31 = 1957 October 4.81.
        let sputnik = CalendarDate::from_julian_date(2_436_116.31);
        assert_eq!(
            (sputnik.year, sputnik.month, sputnik.day, sputnik.hour),
            (1957, 10, 4, 19)
        );
    }

    #[test]
    fn earth_orbit_is_physical() {
        let orbit = BodyId::Earth.data().orbit.unwrap();
        // Perihelion falls in early January (~0.983 AU), aphelion in early July.
        let jan = orbit.state_at(2.5);
        let jul = orbit.state_at(184.0);
        assert!((jan.position_au.length() - 0.9833).abs() < 0.001);
        assert!((jul.position_au.length() - 1.0167).abs() < 0.001);
        let speed = jan.velocity_au_day.length() * AU_PER_DAY_TO_KM_S;
        assert!((speed - 30.29).abs() < 0.1, "speed {speed}");
    }

    #[test]
    fn moon_orbit_speed_and_distance() {
        let orbit = BodyId::Moon.data().orbit.unwrap();
        let state = orbit.state_at(1234.5);
        let distance_km = state.position_au.length() * crate::data::AU_KM;
        assert!((356_000.0..407_000.0).contains(&distance_km));
        let speed = state.velocity_au_day.length() * AU_PER_DAY_TO_KM_S;
        assert!((0.95..1.1).contains(&speed), "speed {speed}");
    }

    #[test]
    fn retrograde_rotators_spin_backwards() {
        let venus = BodyId::Venus.data();
        assert!(rotation_angle_deg(venus, 10.0) < rotation_angle_deg(venus, 0.0));
        let uranus_axis = pole_axis_scene(BodyId::Uranus.data());
        // Uranus' pole lies within ~10° of the ecliptic plane.
        assert!(uranus_axis.y.abs() < 0.2);
        let earth_axis = pole_axis_scene(BodyId::Earth.data());
        let tilt = earth_axis.angle_between(Vec3::Y).to_degrees();
        assert!((tilt - 23.44).abs() < 0.01);
    }
}
