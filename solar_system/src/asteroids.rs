//! The main asteroid belt: thousands of low-poly rocks between Mars and
//! Jupiter, each on its own Keplerian orbit (with the Kirkwood gaps carved
//! by Jupiter's resonances) and tumbling slowly. All rocks share a handful of
//! mesh and material handles so Bevy batches them into very few draw calls.

use std::collections::HashMap;
use std::f64::consts::TAU;

use bevy::asset::RenderAssetUsages;
use bevy::math::DVec3;
use bevy::pbr::{NotShadowCaster, NotShadowReceiver};
use bevy::prelude::*;
use bevy::render::render_resource::PrimitiveTopology;
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use crate::data::{belt, OrbitalElements};
use crate::physics::{
    heliocentric_to_scene, scene_distance, solve_kepler, SimClock, LIGHT_REFERENCE_DISTANCE,
};
use crate::procedural::Simplex3;
use crate::{AppSet, VisualSettings};

pub struct AsteroidPlugin;

impl Plugin for AsteroidPlugin {
    fn build(&self, app: &mut App) {
        app.init_resource::<TumbleClock>()
            .add_systems(Startup, spawn_asteroid_belt)
            .add_systems(
                Update,
                (update_asteroids, sync_belt_visibility).in_set(AppSet::Simulate),
            );
    }
}

/// Root entity of the belt (toggling its visibility hides every rock).
#[derive(Component)]
pub struct AsteroidBelt;

/// Precomputed orbit of one asteroid (fixed perifocal frame).
#[derive(Clone, Copy, Debug)]
struct AsteroidOrbit {
    periapsis_dir: DVec3,
    normal_dir: DVec3,
    semi_major_axis: f64,
    semi_minor_axis: f64,
    eccentricity: f64,
    mean_motion: f64,
    mean_anomaly_epoch: f64,
}

impl AsteroidOrbit {
    fn from_elements(elements: &OrbitalElements) -> Self {
        let (p, q) = elements.perifocal_basis(0.0);
        let e = elements.eccentricity;
        Self {
            periapsis_dir: p,
            normal_dir: q,
            semi_major_axis: elements.semi_major_axis_au,
            semi_minor_axis: elements.semi_major_axis_au * (1.0 - e * e).sqrt(),
            eccentricity: e,
            mean_motion: elements.mean_motion(),
            mean_anomaly_epoch: elements.mean_anomaly_deg.to_radians(),
        }
    }

    /// Heliocentric ecliptic position (AU) — Kepler's equation is solved
    /// with Newton–Raphson for every rock, every frame.
    fn position_au(&self, days: f64) -> DVec3 {
        let ecc_anomaly = solve_kepler(
            self.mean_anomaly_epoch + self.mean_motion * days,
            self.eccentricity,
        );
        let (sin_e, cos_e) = ecc_anomaly.sin_cos();
        self.periapsis_dir * (self.semi_major_axis * (cos_e - self.eccentricity))
            + self.normal_dir * (self.semi_minor_axis * sin_e)
    }
}

/// Per-rock orbit and tumble parameters.
#[derive(Component, Clone, Copy, Debug)]
pub struct Asteroid {
    orbit: AsteroidOrbit,
    spin_axis: Vec3,
    /// Tumble rate (radians per second of running animation).
    spin_rate: f32,
    base_rotation: Quat,
}

/// Seconds of tumble animation; advances only while the clock runs and
/// reverses with it, so pausing freezes the belt.
#[derive(Resource, Default)]
struct TumbleClock(f32);

const ROCK_VARIANTS: u64 = 6;

fn gaussian(rng: &mut StdRng) -> f64 {
    let u1: f64 = rng.gen_range(1e-9..1.0);
    let u2: f64 = rng.gen();
    (-2.0 * u1.ln()).sqrt() * (TAU * u2).cos()
}

/// Draws a semi-major axis from the main belt, rejecting the Kirkwood gaps
/// and thinning the outer edge.
fn sample_semi_major_axis(rng: &mut StdRng) -> f64 {
    loop {
        let a = rng.gen_range(belt::INNER_AU..belt::OUTER_AU);
        if belt::KIRKWOOD_GAPS
            .iter()
            .any(|&(center, half_width)| (a - center).abs() < half_width)
        {
            continue;
        }
        let edge = ((a - 3.0) / 0.3).clamp(0.0, 1.0);
        if rng.gen::<f64>() < 1.0 - 0.6 * edge {
            return a;
        }
    }
}

fn random_elements(rng: &mut StdRng) -> OrbitalElements {
    let a = sample_semi_major_axis(rng);
    // Keep perihelia outside ~1.8 AU so rocks never cross Mars' orbit.
    let max_e = (1.0 - 1.8 / a).clamp(0.0, 0.3);
    let e = (gaussian(rng).abs() * 0.075).min(max_e);
    let inclination = (gaussian(rng).abs() * 6.5).min(25.0);
    OrbitalElements {
        semi_major_axis_au: a,
        eccentricity: e,
        inclination_deg: inclination,
        ascending_node_deg: rng.gen_range(0.0..360.0),
        arg_periapsis_deg: rng.gen_range(0.0..360.0),
        mean_anomaly_deg: rng.gen_range(0.0..360.0),
        // Kepler's third law: T = 1 yr · a^1.5
        anomalistic_period_days: 365.256_363 * a.powf(1.5),
        node_rate_deg_per_day: 0.0,
        periapsis_rate_deg_per_day: 0.0,
    }
}

/// Unit icosphere (vertices, faces) with `subdivisions` midpoint splits.
fn icosphere(subdivisions: usize) -> (Vec<Vec3>, Vec<[usize; 3]>) {
    let t = (1.0 + 5f32.sqrt()) / 2.0;
    let mut vertices: Vec<Vec3> = [
        (-1.0, t, 0.0),
        (1.0, t, 0.0),
        (-1.0, -t, 0.0),
        (1.0, -t, 0.0),
        (0.0, -1.0, t),
        (0.0, 1.0, t),
        (0.0, -1.0, -t),
        (0.0, 1.0, -t),
        (t, 0.0, -1.0),
        (t, 0.0, 1.0),
        (-t, 0.0, -1.0),
        (-t, 0.0, 1.0),
    ]
    .iter()
    .map(|&(x, y, z)| Vec3::new(x, y, z).normalize())
    .collect();
    let mut faces: Vec<[usize; 3]> = vec![
        [0, 11, 5],
        [0, 5, 1],
        [0, 1, 7],
        [0, 7, 10],
        [0, 10, 11],
        [1, 5, 9],
        [5, 11, 4],
        [11, 10, 2],
        [10, 7, 6],
        [7, 1, 8],
        [3, 9, 4],
        [3, 4, 2],
        [3, 2, 6],
        [3, 6, 8],
        [3, 8, 9],
        [4, 9, 5],
        [2, 4, 11],
        [6, 2, 10],
        [8, 6, 7],
        [9, 8, 1],
    ];
    for _ in 0..subdivisions {
        let mut midpoints: HashMap<(usize, usize), usize> = HashMap::new();
        let mut midpoint = |a: usize, b: usize, vertices: &mut Vec<Vec3>| -> usize {
            let key = (a.min(b), a.max(b));
            *midpoints.entry(key).or_insert_with(|| {
                vertices.push(((vertices[a] + vertices[b]) * 0.5).normalize());
                vertices.len() - 1
            })
        };
        let mut next = Vec::with_capacity(faces.len() * 4);
        for [a, b, c] in faces {
            let ab = midpoint(a, b, &mut vertices);
            let bc = midpoint(b, c, &mut vertices);
            let ca = midpoint(c, a, &mut vertices);
            next.extend_from_slice(&[[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]);
        }
        faces = next;
    }
    (vertices, faces)
}

/// A lumpy, flat-shaded rock: a noise-displaced, squashed icosphere.
fn rock_mesh(seed: u64) -> Mesh {
    let (vertices, faces) = icosphere(1);
    let noise = Simplex3::new(seed);
    let mut rng = StdRng::seed_from_u64(seed);
    let stretch = Vec3::new(
        rng.gen_range(0.75..1.3),
        rng.gen_range(0.6..1.0),
        rng.gen_range(0.75..1.25),
    );
    let displaced: Vec<Vec3> = vertices
        .iter()
        .map(|&v| v * (1.0 + 0.3 * noise.fbm(v * 1.7, 3)) * stretch)
        .collect();
    let mut positions = Vec::with_capacity(faces.len() * 3);
    let mut normals = Vec::with_capacity(faces.len() * 3);
    for [a, b, c] in faces {
        let (pa, pb, pc) = (displaced[a], displaced[b], displaced[c]);
        let normal = (pb - pa).cross(pc - pa).normalize_or_zero().to_array();
        for p in [pa, pb, pc] {
            positions.push(p.to_array());
            normals.push(normal);
        }
    }
    Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
        .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, normals)
}

fn spawn_asteroid_belt(
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    clock: Res<SimClock>,
) {
    let mut rng = StdRng::seed_from_u64(0xA57E_201D);
    let rocks: Vec<Handle<Mesh>> = (0..ROCK_VARIANTS)
        .map(|i| meshes.add(rock_mesh(1000 + i)))
        .collect();

    // Compensate the point light's inverse-square falloff at the belt's
    // mid-radius, like the planets do.
    let belt_distance = scene_distance(0.5 * (belt::INNER_AU + belt::OUTER_AU)) as f32;
    let compensation = (belt_distance / LIGHT_REFERENCE_DISTANCE).powi(2);
    let palette: Vec<Handle<StandardMaterial>> = [
        Color::srgb(0.42, 0.39, 0.36),
        Color::srgb(0.50, 0.43, 0.36),
        Color::srgb(0.33, 0.32, 0.31),
    ]
    .into_iter()
    .map(|color| {
        let linear = color.to_linear();
        materials.add(StandardMaterial {
            base_color: Color::LinearRgba(LinearRgba::new(
                linear.red * compensation,
                linear.green * compensation,
                linear.blue * compensation,
                1.0,
            )),
            emissive: LinearRgba::rgb(linear.red * 0.03, linear.green * 0.03, linear.blue * 0.03),
            perceptual_roughness: 0.95,
            reflectance: 0.2,
            ..default()
        })
    })
    .collect();

    let days = clock.days_since_j2000();
    commands
        .spawn((
            Name::new("Asteroid belt"),
            AsteroidBelt,
            Transform::default(),
            Visibility::default(),
        ))
        .with_children(|parent| {
            for index in 0..belt::COUNT {
                let orbit = AsteroidOrbit::from_elements(&random_elements(&mut rng));
                let size_roll: f32 = rng.gen();
                let scale = 0.035 + 0.14 * size_roll.powi(3);
                let spin_axis = Vec3::new(
                    rng.gen_range(-1.0..1.0),
                    rng.gen_range(-1.0..1.0),
                    rng.gen_range(-1.0..1.0),
                )
                .try_normalize()
                .unwrap_or(Vec3::Y);
                let base_rotation = Quat::from_euler(
                    EulerRot::XYZ,
                    rng.gen_range(0.0..std::f32::consts::TAU),
                    rng.gen_range(0.0..std::f32::consts::TAU),
                    rng.gen_range(0.0..std::f32::consts::TAU),
                );
                parent.spawn((
                    Asteroid {
                        orbit,
                        spin_axis,
                        spin_rate: rng.gen_range(0.15..1.2),
                        base_rotation,
                    },
                    Mesh3d(rocks[index % rocks.len()].clone()),
                    MeshMaterial3d(palette[rng.gen_range(0..palette.len())].clone()),
                    Transform {
                        translation: heliocentric_to_scene(orbit.position_au(days)),
                        rotation: base_rotation,
                        scale: Vec3::splat(scale),
                    },
                    NotShadowCaster,
                    NotShadowReceiver,
                ));
            }
        });
}

fn update_asteroids(
    time: Res<Time>,
    clock: Res<SimClock>,
    settings: Res<VisualSettings>,
    mut tumble: ResMut<TumbleClock>,
    mut asteroids: Query<(&Asteroid, &mut Transform)>,
) {
    if !settings.show_asteroids {
        return;
    }
    let rate = clock.effective_rate();
    if rate != 0.0 {
        tumble.0 += time.delta_secs() * rate.signum() as f32;
    }
    let days = clock.days_since_j2000();
    let tumble_time = tumble.0;
    asteroids.par_iter_mut().for_each(|(asteroid, mut transform)| {
        transform.translation = heliocentric_to_scene(asteroid.orbit.position_au(days));
        transform.rotation = asteroid.base_rotation
            * Quat::from_axis_angle(asteroid.spin_axis, asteroid.spin_rate * tumble_time);
    });
}

fn sync_belt_visibility(
    settings: Res<VisualSettings>,
    mut belts: Query<&mut Visibility, With<AsteroidBelt>>,
) {
    if !settings.is_changed() {
        return;
    }
    let target = if settings.show_asteroids {
        Visibility::Inherited
    } else {
        Visibility::Hidden
    };
    for mut visibility in &mut belts {
        if *visibility != target {
            *visibility = target;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn belt_avoids_kirkwood_gaps_and_mars() {
        let mut rng = StdRng::seed_from_u64(7);
        for _ in 0..5_000 {
            let elements = random_elements(&mut rng);
            let a = elements.semi_major_axis_au;
            assert!(belt::KIRKWOOD_GAPS.iter().all(|&(c, w)| (a - c).abs() >= w));
            assert!(a * (1.0 - elements.eccentricity) >= 1.79);
        }
    }

    #[test]
    fn icosphere_faces_point_outwards() {
        let (vertices, faces) = icosphere(1);
        assert_eq!(vertices.len(), 42);
        assert_eq!(faces.len(), 80);
        for [a, b, c] in faces {
            let normal = (vertices[b] - vertices[a]).cross(vertices[c] - vertices[a]);
            let centroid = (vertices[a] + vertices[b] + vertices[c]) / 3.0;
            assert!(normal.dot(centroid) > 0.0);
        }
    }
}
