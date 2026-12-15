//! Real-time, interactive 3D Solar System simulation built with Bevy 0.15 and
//! bevy_egui. Every texture, mesh and shader is generated procedurally at
//! start-up, so the project has no external asset dependencies.
//!
//! * [`data`]: astronomical datasets and body metadata
//! * [`physics`]: Kepler solver, axial rotation, scene scale, simulation clock
//! * [`procedural`]: noise, textures, meshes, WGSL materials, gizmo overlays
//! * [`asteroids`]: main-belt generation and per-frame orbit updates
//! * [`camera`]: damped orbit camera, picking and keyboard shortcuts
//! * [`ui`]: egui HUD, telemetry inspector and projected labels

mod asteroids;
mod camera;
mod data;
mod physics;
mod procedural;
mod ui;

use std::f32::consts::PI;

use bevy::core_pipeline::bloom::Bloom;
use bevy::core_pipeline::tonemapping::Tonemapping;
use bevy::diagnostic::FrameTimeDiagnosticsPlugin;
use bevy::prelude::*;
use bevy::window::{PresentMode, WindowResolution};
use bevy_egui::EguiPlugin;

use camera::{MainCamera, OrbitCamera, FIELD_OF_VIEW};
use data::BodyId;
use physics::LIGHT_REFERENCE_DISTANCE;

/// Per-frame ordering of the app's systems (all in `Update`).
#[derive(SystemSet, Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum AppSet {
    /// egui panels: read last frame's state, apply user edits.
    Ui,
    /// Keyboard shortcuts and mouse camera input.
    Input,
    /// Advance the simulation clock.
    Clock,
    /// Orbits, rotation, transforms and the asteroid belt.
    Simulate,
    /// Camera follow and damping (after bodies have moved).
    Camera,
    /// Gizmos, labels and other per-frame visuals.
    Overlay,
}

/// User-toggleable visual layers.
#[derive(Resource, Debug, Clone)]
pub struct VisualSettings {
    pub show_orbits: bool,
    pub show_labels: bool,
    pub show_asteroids: bool,
    pub show_axes: bool,
    pub bloom: bool,
    pub show_starfield: bool,
    pub show_hud: bool,
}

impl Default for VisualSettings {
    fn default() -> Self {
        Self {
            show_orbits: true,
            show_labels: true,
            show_asteroids: true,
            show_axes: false,
            bloom: true,
            show_starfield: true,
            show_hud: true,
        }
    }
}

/// Body shown in the telemetry inspector.
#[derive(Resource, Debug, Clone, Copy)]
pub struct Selection {
    pub body: BodyId,
}

impl Default for Selection {
    fn default() -> Self {
        Self { body: BodyId::Sun }
    }
}

/// Whether egui is using the pointer / keyboard this frame, so the 3D
/// controls can stand aside.
#[derive(Resource, Debug, Default, Clone, Copy)]
pub struct UiCapture {
    pub pointer: bool,
    pub keyboard: bool,
}

/// Illuminance (lux) of sunlight at the light's reference distance (1 AU).
/// Planet materials cancel the inverse-square falloff relative to this.
const REFERENCE_ILLUMINANCE: f32 = 5_000.0;

fn main() {
    App::new()
        .insert_resource(ClearColor(Color::BLACK))
        .insert_resource(AmbientLight {
            color: Color::srgb(0.55, 0.62, 0.80),
            brightness: 4.0,
        })
        .init_resource::<VisualSettings>()
        .init_resource::<Selection>()
        .init_resource::<UiCapture>()
        .add_plugins(DefaultPlugins.set(WindowPlugin {
            primary_window: Some(Window {
                title: "Solar System — Bevy".into(),
                resolution: WindowResolution::new(1600.0, 900.0),
                present_mode: PresentMode::AutoVsync,
                ..default()
            }),
            ..default()
        }))
        .add_plugins((FrameTimeDiagnosticsPlugin, EguiPlugin))
        .configure_sets(
            Update,
            (
                AppSet::Ui,
                AppSet::Input,
                AppSet::Clock,
                AppSet::Simulate,
                AppSet::Camera,
                AppSet::Overlay,
            )
                .chain(),
        )
        .add_plugins((
            physics::PhysicsPlugin,
            procedural::ProceduralPlugin,
            asteroids::AsteroidPlugin,
            camera::CameraPlugin,
            ui::UiPlugin,
        ))
        .add_systems(Startup, (setup_camera, setup_lighting))
        .add_systems(Update, sync_bloom.in_set(AppSet::Overlay))
        .run();
}

/// HDR camera with filmic tonemapping and physically based bloom.
fn setup_camera(mut commands: Commands) {
    let orbit = OrbitCamera::default();
    let rotation = orbit.rotation();
    let translation = orbit.focus + rotation * Vec3::new(0.0, 0.0, orbit.distance);
    commands.spawn((
        Name::new("Main camera"),
        Camera3d::default(),
        Camera {
            hdr: true,
            ..default()
        },
        Tonemapping::TonyMcMapface,
        Bloom::NATURAL,
        Projection::Perspective(PerspectiveProjection {
            fov: FIELD_OF_VIEW,
            near: 0.02,
            // The projection itself uses an infinite reverse-Z far plane;
            // `far` only bounds frustum culling.
            far: 100_000.0,
            ..default()
        }),
        Transform {
            translation,
            rotation,
            ..default()
        },
        orbit,
        MainCamera,
    ));
}

/// The Sun's point light. Shadows are disabled: at solar-system scale a
/// single cube shadow map cannot resolve planets, and the ring shader
/// computes Saturn's shadow analytically instead.
fn setup_lighting(mut commands: Commands) {
    let intensity = REFERENCE_ILLUMINANCE * 4.0 * PI * LIGHT_REFERENCE_DISTANCE * LIGHT_REFERENCE_DISTANCE;
    commands.spawn((
        Name::new("Sunlight"),
        PointLight {
            color: Color::srgb(1.0, 0.97, 0.92),
            intensity,
            range: 20_000.0,
            radius: 0.0,
            shadows_enabled: false,
            ..default()
        },
        Transform::default(),
    ));
}

fn sync_bloom(
    mut commands: Commands,
    settings: Res<VisualSettings>,
    cameras: Query<(Entity, Has<Bloom>), With<MainCamera>>,
) {
    if !settings.is_changed() {
        return;
    }
    for (entity, has_bloom) in &cameras {
        match (settings.bloom, has_bloom) {
            (true, false) => {
                commands.entity(entity).insert(Bloom::NATURAL);
            }
            (false, true) => {
                commands.entity(entity).remove::<Bloom>();
            }
            _ => {}
        }
    }
}
