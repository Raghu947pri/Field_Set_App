//! Smooth, damped arcball/orbit camera with body tracking, 3D ray-sphere
//! picking and the global keyboard shortcuts.

use std::f32::consts::TAU;

use bevy::input::mouse::{MouseMotion, MouseScrollUnit, MouseWheel};
use bevy::prelude::*;
use bevy::window::PrimaryWindow;

use crate::data::BodyId;
use crate::physics::{scene_radius, BodyStates, SimClock};
use crate::{AppSet, Selection, UiCapture, VisualSettings};

pub struct CameraPlugin;

impl Plugin for CameraPlugin {
    fn build(&self, app: &mut App) {
        app.add_event::<FocusBody>()
            .add_event::<ResetCamera>()
            .init_resource::<DragState>()
            .add_systems(
                Update,
                (keyboard_shortcuts, mouse_controls).chain().in_set(AppSet::Input),
            )
            .add_systems(Update, update_orbit_camera.in_set(AppSet::Camera));
    }
}

/// Marker for the single 3D scene camera.
#[derive(Component)]
pub struct MainCamera;

/// Request to select a body and fly the camera to it.
#[derive(Event, Clone, Copy, Debug)]
pub struct FocusBody(pub BodyId);

/// Request to return to the default overview centred on the Sun.
#[derive(Event, Clone, Copy, Debug, Default)]
pub struct ResetCamera;

pub const DEFAULT_YAW: f32 = 0.55;
pub const DEFAULT_PITCH: f32 = 0.42;
pub const DEFAULT_DISTANCE: f32 = 440.0;
pub const FIELD_OF_VIEW: f32 = std::f32::consts::FRAC_PI_4;
const MIN_PITCH: f32 = -1.53;
const MAX_PITCH: f32 = 1.53;
const MAX_DISTANCE: f32 = 2_400.0;
const MIN_FREE_DISTANCE: f32 = 1.0;
/// Radians of rotation per pixel of mouse travel.
const ORBIT_SENSITIVITY: f32 = 0.005;
/// Fractional zoom per wheel notch.
const ZOOM_STEP: f32 = 0.12;
/// Exponential damping rate (1/s) for yaw, pitch, zoom and pan.
const DAMPING: f32 = 9.0;
/// Duration of the eased fly-to when the focus target changes.
const TRANSITION_SECONDS: f32 = 1.4;
/// Mouse travel (px) below which a left press/release counts as a click.
const CLICK_TOLERANCE_PX: f32 = 5.0;

/// Orbit-camera state: smoothed current values chase the `target_*` values.
#[derive(Component, Debug, Clone)]
pub struct OrbitCamera {
    /// Point the camera looks at (smoothed).
    pub focus: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub distance: f32,
    pub target_yaw: f32,
    pub target_pitch: f32,
    pub target_distance: f32,
    /// Body being tracked; the focus follows it as it moves.
    pub follow: Option<BodyId>,
    /// Pan offset from the tracked body (world space, smoothed).
    pub pan: Vec3,
    pub target_pan: Vec3,
    transition: f32,
    transition_from: Vec3,
}

impl Default for OrbitCamera {
    fn default() -> Self {
        Self {
            focus: Vec3::ZERO,
            yaw: DEFAULT_YAW,
            pitch: DEFAULT_PITCH,
            distance: DEFAULT_DISTANCE * 1.6,
            target_yaw: DEFAULT_YAW,
            target_pitch: DEFAULT_PITCH,
            target_distance: DEFAULT_DISTANCE,
            follow: Some(BodyId::Sun),
            pan: Vec3::ZERO,
            target_pan: Vec3::ZERO,
            transition: 1.0,
            transition_from: Vec3::ZERO,
        }
    }
}

impl OrbitCamera {
    /// Starts an eased flight to `id` and keeps tracking it afterwards.
    pub fn focus_on(&mut self, id: BodyId) {
        self.transition_from = self.focus;
        self.transition = 0.0;
        self.follow = Some(id);
        self.target_pan = Vec3::ZERO;
        self.target_distance = preferred_distance(id);
    }

    /// Returns to the default Sun-centred overview along the shortest turn.
    pub fn reset(&mut self) {
        self.focus_on(BodyId::Sun);
        self.target_distance = DEFAULT_DISTANCE;
        self.target_pitch = DEFAULT_PITCH;
        self.target_yaw = DEFAULT_YAW + TAU * ((self.yaw - DEFAULT_YAW) / TAU).round();
    }

    /// World-space orientation for the current yaw/pitch.
    pub fn rotation(&self) -> Quat {
        Quat::from_euler(EulerRot::YXZ, self.yaw, -self.pitch, 0.0)
    }
}

/// Comfortable viewing distance for each body (scene units).
pub fn preferred_distance(id: BodyId) -> f32 {
    let radius = scene_radius(id);
    match id {
        BodyId::Sun => radius * 5.0,
        // Frame Earth together with the Moon's orbit.
        BodyId::Earth => 11.0,
        BodyId::Saturn => radius * 8.0,
        BodyId::Uranus => radius * 7.0,
        _ => radius * 6.0,
    }
}

/// Mouse drag bookkeeping across frames.
#[derive(Resource, Default)]
struct DragState {
    orbiting: bool,
    panning: bool,
    press_position: Option<Vec2>,
}

#[allow(clippy::too_many_arguments)]
fn mouse_controls(
    buttons: Res<ButtonInput<MouseButton>>,
    mut cursor_moves: EventReader<CursorMoved>,
    mut motion: EventReader<MouseMotion>,
    mut wheel: EventReader<MouseWheel>,
    windows: Query<&Window, With<PrimaryWindow>>,
    capture: Res<UiCapture>,
    states: Res<BodyStates>,
    mut drag: ResMut<DragState>,
    mut selection: ResMut<Selection>,
    mut focus_events: EventWriter<FocusBody>,
    mut cameras: Query<(&mut OrbitCamera, &Camera, &Transform, &Projection), With<MainCamera>>,
) {
    // Drag by cursor travel (logical pixels) so the scene follows the
    // pointer; fall back to raw device motion if the cursor left the window.
    let cursor_delta = cursor_moves
        .read()
        .filter_map(|event| event.delta)
        .reduce(|sum, delta| sum + delta);
    let raw_delta: Vec2 = motion.read().map(|event| event.delta).sum();
    let delta = cursor_delta.unwrap_or(raw_delta);
    let scroll: f32 = wheel
        .read()
        .map(|event| match event.unit {
            MouseScrollUnit::Line => event.y,
            MouseScrollUnit::Pixel => event.y / 40.0,
        })
        .sum();
    let Ok(window) = windows.get_single() else {
        return;
    };
    let Ok((mut orbit, camera, transform, projection)) = cameras.get_single_mut() else {
        return;
    };
    let cursor = window.cursor_position();

    // Drags may only start outside the HUD, but continue over it.
    if !capture.pointer {
        if buttons.just_pressed(MouseButton::Left) {
            drag.orbiting = true;
            drag.press_position = cursor;
        }
        if buttons.just_pressed(MouseButton::Right) || buttons.just_pressed(MouseButton::Middle) {
            drag.panning = true;
        }
    }

    if drag.orbiting && buttons.pressed(MouseButton::Left) {
        orbit.target_yaw -= delta.x * ORBIT_SENSITIVITY;
        orbit.target_pitch = (orbit.target_pitch + delta.y * ORBIT_SENSITIVITY).clamp(MIN_PITCH, MAX_PITCH);
    }

    if drag.panning && (buttons.pressed(MouseButton::Right) || buttons.pressed(MouseButton::Middle)) {
        let fov = match projection {
            Projection::Perspective(perspective) => perspective.fov,
            Projection::Orthographic(_) => FIELD_OF_VIEW,
        };
        // World units per pixel at the focus distance.
        let units_per_pixel = 2.0 * orbit.distance * (fov * 0.5).tan() / window.height().max(1.0);
        let shift = (transform.up() * delta.y - transform.right() * delta.x) * units_per_pixel;
        orbit.target_pan += shift;
    }

    if buttons.just_released(MouseButton::Left) {
        if drag.orbiting {
            if let (Some(pressed), Some(released)) = (drag.press_position, cursor) {
                if pressed.distance(released) < CLICK_TOLERANCE_PX {
                    if let Some(id) = pick_body(camera, transform, released, &states) {
                        selection.body = id;
                        focus_events.send(FocusBody(id));
                    }
                }
            }
        }
        drag.orbiting = false;
        drag.press_position = None;
    }
    if !buttons.pressed(MouseButton::Right) && !buttons.pressed(MouseButton::Middle) {
        drag.panning = false;
    }

    if scroll != 0.0 && !capture.pointer {
        orbit.target_distance =
            (orbit.target_distance * (1.0 - ZOOM_STEP).powf(scroll)).clamp(MIN_FREE_DISTANCE, MAX_DISTANCE);
    }
}

/// Ray–sphere intersection; returns the nearest positive hit distance.
fn ray_sphere(origin: Vec3, direction: Vec3, center: Vec3, radius: f32) -> Option<f32> {
    let oc = origin - center;
    let b = oc.dot(direction);
    let c = oc.length_squared() - radius * radius;
    let discriminant = b * b - c;
    if discriminant < 0.0 {
        return None;
    }
    let root = discriminant.sqrt();
    [-b - root, -b + root].into_iter().find(|&t| t > 0.0)
}

/// Casts a ray through the cursor and returns the closest body it hits.
/// Distant bodies get a minimum angular pick radius so they stay clickable.
pub fn pick_body(
    camera: &Camera,
    transform: &Transform,
    cursor: Vec2,
    states: &BodyStates,
) -> Option<BodyId> {
    let ray = camera
        .viewport_to_world(&GlobalTransform::from(*transform), cursor)
        .ok()?;
    BodyId::ALL
        .iter()
        .filter_map(|&id| {
            let state = states.get(id);
            let distance = state.scene_position.distance(ray.origin);
            let radius = state.scene_radius.max(distance * 0.012);
            ray_sphere(ray.origin, *ray.direction, state.scene_position, radius).map(|t| (t, id))
        })
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .map(|(_, id)| id)
}

const DIGIT_KEYS: [KeyCode; 9] = [
    KeyCode::Digit1,
    KeyCode::Digit2,
    KeyCode::Digit3,
    KeyCode::Digit4,
    KeyCode::Digit5,
    KeyCode::Digit6,
    KeyCode::Digit7,
    KeyCode::Digit8,
    KeyCode::Digit9,
];

const NUMPAD_KEYS: [KeyCode; 9] = [
    KeyCode::Numpad1,
    KeyCode::Numpad2,
    KeyCode::Numpad3,
    KeyCode::Numpad4,
    KeyCode::Numpad5,
    KeyCode::Numpad6,
    KeyCode::Numpad7,
    KeyCode::Numpad8,
    KeyCode::Numpad9,
];

#[allow(clippy::too_many_arguments)]
fn keyboard_shortcuts(
    keys: Res<ButtonInput<KeyCode>>,
    capture: Res<UiCapture>,
    mut clock: ResMut<SimClock>,
    mut settings: ResMut<VisualSettings>,
    mut selection: ResMut<Selection>,
    mut focus_events: EventWriter<FocusBody>,
    mut reset_events: EventWriter<ResetCamera>,
) {
    if capture.keyboard {
        return;
    }
    if keys.just_pressed(KeyCode::Space) {
        clock.paused = !clock.paused;
    }
    if keys.just_pressed(KeyCode::KeyR) {
        reset_events.send(ResetCamera);
    }
    if keys.just_pressed(KeyCode::KeyO) {
        settings.show_orbits = !settings.show_orbits;
    }
    if keys.just_pressed(KeyCode::KeyL) {
        settings.show_labels = !settings.show_labels;
    }
    if keys.just_pressed(KeyCode::KeyH) {
        settings.show_hud = !settings.show_hud;
    }
    if keys.just_pressed(KeyCode::Backspace) {
        clock.reverse = !clock.reverse;
    }
    if keys.just_pressed(KeyCode::BracketRight) {
        let faster = (clock.days_per_second * 2.0).max(1.0 / 24.0);
        clock.set_rate(faster);
    }
    if keys.just_pressed(KeyCode::BracketLeft) {
        let slower = clock.days_per_second * 0.5;
        clock.set_rate(slower);
    }

    let mut focus = |id: BodyId| {
        selection.body = id;
        focus_events.send(FocusBody(id));
    };
    for (index, (&digit, &numpad)) in DIGIT_KEYS.iter().zip(NUMPAD_KEYS.iter()).enumerate() {
        if keys.just_pressed(digit) || keys.just_pressed(numpad) {
            focus(BodyId::HOTKEY_ORDER[index]);
        }
    }
    if keys.just_pressed(KeyCode::KeyM) {
        focus(BodyId::Moon);
    }
}

fn update_orbit_camera(
    time: Res<Time>,
    states: Res<BodyStates>,
    mut focus_events: EventReader<FocusBody>,
    mut reset_events: EventReader<ResetCamera>,
    mut cameras: Query<(&mut OrbitCamera, &mut Transform), With<MainCamera>>,
) {
    let Ok((mut orbit, mut transform)) = cameras.get_single_mut() else {
        return;
    };
    for FocusBody(id) in focus_events.read() {
        orbit.focus_on(*id);
    }
    if reset_events.read().count() > 0 {
        orbit.reset();
    }

    let dt = time.delta_secs().min(0.1);
    let blend = 1.0 - (-DAMPING * dt).exp();

    let min_distance = orbit
        .follow
        .map_or(MIN_FREE_DISTANCE, |id| states.get(id).scene_radius * 1.25);
    orbit.target_distance = orbit.target_distance.clamp(min_distance, MAX_DISTANCE);

    orbit.yaw += (orbit.target_yaw - orbit.yaw) * blend;
    orbit.pitch += (orbit.target_pitch - orbit.pitch) * blend;
    // Interpolate zoom in log space so it feels uniform at every scale.
    let log_distance = orbit.distance.ln() + (orbit.target_distance.ln() - orbit.distance.ln()) * blend;
    orbit.distance = log_distance.exp();
    orbit.pan = orbit.pan.lerp(orbit.target_pan, blend);

    let anchor = orbit
        .follow
        .map_or(Vec3::ZERO, |id| states.get(id).scene_position);
    let desired = anchor + orbit.pan;
    if orbit.transition < 1.0 {
        orbit.transition = (orbit.transition + dt / TRANSITION_SECONDS).min(1.0);
        let t = orbit.transition;
        let eased = t * t * (3.0 - 2.0 * t);
        orbit.focus = orbit.transition_from.lerp(desired, eased);
    } else {
        // Lock exactly onto the (moving) body once the fly-to completes.
        orbit.focus = desired;
    }

    let rotation = orbit.rotation();
    transform.rotation = rotation;
    transform.translation = orbit.focus + rotation * Vec3::new(0.0, 0.0, orbit.distance);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ray_hits_sphere_in_front_only() {
        let hit = ray_sphere(Vec3::ZERO, Vec3::NEG_Z, Vec3::new(0.0, 0.0, -10.0), 1.0);
        assert!((hit.unwrap() - 9.0).abs() < 1e-4);
        assert!(ray_sphere(Vec3::ZERO, Vec3::Z, Vec3::new(0.0, 0.0, -10.0), 1.0).is_none());
        assert!(ray_sphere(Vec3::ZERO, Vec3::X, Vec3::new(0.0, 5.0, -10.0), 1.0).is_none());
    }

    #[test]
    fn camera_looks_at_focus() {
        let orbit = OrbitCamera::default();
        let rotation = orbit.rotation();
        let position = orbit.focus + rotation * Vec3::new(0.0, 0.0, orbit.distance);
        let forward = rotation * Vec3::NEG_Z;
        let to_focus = (orbit.focus - position).normalize();
        assert!(forward.dot(to_focus) > 0.9999);
        // Positive pitch places the camera above the ecliptic.
        assert!(position.y > 0.0);
    }
}
