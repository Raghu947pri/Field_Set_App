//! `bevy_egui` HUD: bottom time bar, left navigation & visual toggles,
//! right telemetry inspector, performance overlay and 3D-projected labels.

use bevy::diagnostic::{DiagnosticsStore, FrameTimeDiagnosticsPlugin};
use bevy::prelude::*;
use bevy_egui::egui::{self, Align, Align2, Color32, FontId, Layout, RichText};
use bevy_egui::EguiContexts;

use crate::camera::{FocusBody, MainCamera, ResetCamera, FIELD_OF_VIEW};
use crate::data::{BodyData, BodyId, AU_KM, SPEED_OF_LIGHT_KM_S};
use crate::physics::{BodyState, BodyStates, SimClock, MAX_DAYS_PER_SECOND};
use crate::procedural::TextureProgress;
use crate::{AppSet, Selection, UiCapture, VisualSettings};

pub struct UiPlugin;

impl Plugin for UiPlugin {
    fn build(&self, app: &mut App) {
        app.add_systems(Update, hud.in_set(AppSet::Ui))
            .add_systems(Update, body_labels.in_set(AppSet::Overlay));
    }
}

const ACCENT: Color32 = Color32::from_rgb(255, 196, 92);
const MUTED: Color32 = Color32::from_rgb(150, 160, 182);
const LEFT_PANEL_WIDTH: f32 = 218.0;
const RIGHT_PANEL_WIDTH: f32 = 304.0;

/// Time-scale presets shown in the time bar (Earth days per second).
const SPEED_PRESETS: [(&str, f64); 4] = [
    ("1 hr/s", 1.0 / 24.0),
    ("1 day/s", 1.0),
    ("10 days/s", 10.0),
    ("100 days/s", 100.0),
];

fn body_color32(id: BodyId) -> Color32 {
    let [r, g, b] = id.data().color;
    Color32::from_rgb((r * 255.0) as u8, (g * 255.0) as u8, (b * 255.0) as u8)
}

fn apply_theme(ctx: &egui::Context) {
    ctx.set_theme(egui::Theme::Dark);
    let mut visuals = egui::Visuals::dark();
    visuals.panel_fill = Color32::from_rgba_unmultiplied(10, 12, 20, 218);
    visuals.window_fill = Color32::from_rgba_unmultiplied(10, 12, 20, 230);
    visuals.extreme_bg_color = Color32::from_rgb(18, 21, 32);
    visuals.faint_bg_color = Color32::from_rgba_unmultiplied(255, 255, 255, 8);
    visuals.selection.bg_fill = Color32::from_rgb(92, 72, 30);
    visuals.selection.stroke = egui::Stroke::new(1.0_f32, ACCENT);
    visuals.widgets.hovered.weak_bg_fill = Color32::from_rgb(48, 52, 70);
    visuals.widgets.inactive.weak_bg_fill = Color32::from_rgb(30, 34, 48);
    visuals.slider_trailing_fill = true;
    ctx.set_visuals_of(egui::Theme::Dark, visuals);
    ctx.style_mut_of(egui::Theme::Dark, |style| {
        style.spacing.item_spacing = egui::vec2(8.0, 5.0);
        style.spacing.slider_width = 190.0;
    });
}

fn section(title: &str) -> RichText {
    RichText::new(title).size(11.5).strong().color(MUTED)
}

fn color_dot(ui: &mut egui::Ui, color: Color32, radius: f32) {
    let (rect, _) = ui.allocate_exact_size(
        egui::vec2(radius * 2.0 + 2.0, radius * 2.0 + 2.0),
        egui::Sense::hover(),
    );
    ui.painter().circle_filled(rect.center(), radius, color);
}

#[allow(clippy::too_many_arguments)]
fn hud(
    mut contexts: EguiContexts,
    mut clock: ResMut<SimClock>,
    mut settings: ResMut<VisualSettings>,
    mut selection: ResMut<Selection>,
    mut capture: ResMut<UiCapture>,
    states: Res<BodyStates>,
    diagnostics: Res<DiagnosticsStore>,
    textures: Res<TextureProgress>,
    mut focus_events: EventWriter<FocusBody>,
    mut reset_events: EventWriter<ResetCamera>,
    mut theme_applied: Local<bool>,
) {
    let ctx = contexts.ctx_mut();
    if !*theme_applied {
        apply_theme(ctx);
        *theme_applied = true;
    }

    if settings.show_hud {
        time_bar(ctx, &mut clock, &mut selection, &mut reset_events);
        navigator(ctx, &mut settings, &mut selection, &mut focus_events);
        inspector(ctx, selection.body, &states, &clock);
        performance_overlay(ctx, &diagnostics, &textures);
    }

    capture.pointer = ctx.wants_pointer_input() || ctx.is_pointer_over_area();
    capture.keyboard = ctx.wants_keyboard_input();
}

// ---------------------------------------------------------------------------
// Bottom time bar
// ---------------------------------------------------------------------------

fn time_bar(
    ctx: &egui::Context,
    clock: &mut SimClock,
    selection: &mut Selection,
    reset_events: &mut EventWriter<ResetCamera>,
) {
    egui::TopBottomPanel::bottom("time_bar")
        .resizable(false)
        .show(ctx, |ui| {
            ui.add_space(5.0);
            ui.horizontal_wrapped(|ui| {
                let play = if clock.paused { "▶  Play" } else { "⏸  Pause" };
                if ui
                    .add_sized([92.0, 26.0], egui::Button::new(RichText::new(play).strong()))
                    .on_hover_text("Play / pause the simulation  [Space]")
                    .clicked()
                {
                    clock.paused = !clock.paused;
                }
                let direction = if clock.reverse {
                    "◀  Reverse"
                } else {
                    "▶  Forward"
                };
                if ui
                    .add_sized(
                        [104.0, 26.0],
                        egui::SelectableLabel::new(clock.reverse, direction),
                    )
                    .on_hover_text("Toggle the direction of time  [Backspace]")
                    .clicked()
                {
                    clock.reverse = !clock.reverse;
                }
                ui.separator();

                ui.label(RichText::new("Speed").color(MUTED));
                let mut rate = clock.days_per_second;
                let slider = egui::Slider::new(&mut rate, 0.0..=MAX_DAYS_PER_SECOND)
                    .logarithmic(true)
                    .smallest_positive(1.0 / 86_400.0)
                    .show_value(false);
                if ui
                    .add(slider)
                    .on_hover_text("Time scale: 0× (frozen) to 500 Earth days per second  [ / ]")
                    .changed()
                {
                    clock.set_rate(rate);
                }
                ui.add_sized(
                    [190.0, 20.0],
                    egui::Label::new(
                        RichText::new(format_rate(clock.days_per_second))
                            .monospace()
                            .strong(),
                    ),
                );
                for (label, preset) in SPEED_PRESETS {
                    let active = (clock.days_per_second - preset).abs() < preset * 1e-6;
                    if ui.selectable_label(active, label).clicked() {
                        clock.set_rate(preset);
                        clock.paused = false;
                    }
                }
                ui.separator();

                let date = clock.calendar();
                ui.label(
                    RichText::new(format!("{date}"))
                        .monospace()
                        .size(15.0)
                        .color(ACCENT),
                )
                .on_hover_text(format!("Julian Date {:.4}", clock.jd));
                if ui
                    .button("Now")
                    .on_hover_text("Jump to the current real-world date")
                    .clicked()
                {
                    clock.jump_to_now();
                }
                ui.separator();
                if ui
                    .button("Reset Camera")
                    .on_hover_text("Return to the Sun overview  [R]")
                    .clicked()
                {
                    selection.body = BodyId::Sun;
                    reset_events.send(ResetCamera);
                }
            });
            ui.add_space(5.0);
        });
}

/// Human-readable time scale, e.g. `1.0 days/s  (×86,400)`.
fn format_rate(days_per_second: f64) -> String {
    if days_per_second <= 0.0 {
        return "0.0×  (frozen)".to_string();
    }
    let seconds_per_second = days_per_second * 86_400.0;
    let scale = if days_per_second < 1.0 / 1_440.0 {
        format!("{seconds_per_second:.1} s/s")
    } else if days_per_second < 1.0 / 24.0 - 1e-9 {
        format!("{:.1} min/s", days_per_second * 1_440.0)
    } else if days_per_second < 1.0 - 1e-9 {
        format!("{:.2} hr/s", days_per_second * 24.0)
    } else {
        format!("{days_per_second:.1} days/s")
    };
    format!("{scale}  (×{})", group_digits(seconds_per_second.round()))
}

// ---------------------------------------------------------------------------
// Left navigation & visuals panel
// ---------------------------------------------------------------------------

fn navigator(
    ctx: &egui::Context,
    settings: &mut ResMut<VisualSettings>,
    selection: &mut Selection,
    focus_events: &mut EventWriter<FocusBody>,
) {
    egui::SidePanel::left("navigator")
        .resizable(false)
        .exact_width(LEFT_PANEL_WIDTH)
        .show(ctx, |ui| {
            egui::ScrollArea::vertical()
                .show(ui, |ui| navigator_contents(ui, settings, selection, focus_events));
        });
}

fn navigator_contents(
    ui: &mut egui::Ui,
    settings: &mut ResMut<VisualSettings>,
    selection: &mut Selection,
    focus_events: &mut EventWriter<FocusBody>,
) {
    ui.add_space(8.0);
    ui.label(RichText::new("SOLAR SYSTEM").size(19.0).strong().color(ACCENT));
    ui.label(
        RichText::new("Keplerian real-time simulation")
            .small()
            .color(MUTED),
    );
    ui.separator();

    ui.label(section("BODIES"));
    for id in BodyId::ALL {
        ui.horizontal(|ui| {
            if id == BodyId::Moon {
                ui.add_space(16.0);
            }
            color_dot(ui, body_color32(id), 4.5);
            let selected = selection.body == id;
            let text = RichText::new(id.name()).size(14.5);
            let text = if selected {
                text.strong().color(Color32::WHITE)
            } else {
                text
            };
            if ui.selectable_label(selected, text).clicked() {
                selection.body = id;
                focus_events.send(FocusBody(id));
            }
            let key = id.hotkey().map_or_else(|| "M".to_string(), |k| k.to_string());
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.label(RichText::new(key).monospace().color(MUTED));
            });
        });
    }
    ui.separator();

    ui.label(section("VISUALS"));
    let mut changed = false;
    {
        // Edit without tripping change detection every frame; only
        // flag the resource when a checkbox actually toggles.
        let values = settings.bypass_change_detection();
        changed |= ui
            .checkbox(&mut values.show_orbits, "Orbit lines   [O]")
            .changed();
        changed |= ui
            .checkbox(&mut values.show_labels, "Floating labels   [L]")
            .changed();
        changed |= ui.checkbox(&mut values.show_asteroids, "Asteroid belt").changed();
        changed |= ui.checkbox(&mut values.show_axes, "Axial tilt lines").changed();
        changed |= ui.checkbox(&mut values.bloom, "Bloom").changed();
        changed |= ui.checkbox(&mut values.show_starfield, "Starfield").changed();
    }
    if changed {
        settings.set_changed();
    }
    ui.separator();

    egui::CollapsingHeader::new(section("CONTROLS"))
        .default_open(true)
        .show(ui, |ui| {
            egui::Grid::new("controls")
                .num_columns(2)
                .spacing([10.0, 2.0])
                .show(ui, |ui| {
                    for (input, action) in [
                        ("Left drag", "Orbit"),
                        ("Right drag", "Pan"),
                        ("Wheel", "Zoom"),
                        ("Click body", "Select & follow"),
                        ("1 – 9", "Sun … Neptune"),
                        ("M", "Moon"),
                        ("Space", "Play / pause"),
                        ("Backspace", "Reverse time"),
                        ("[  ]", "Slower / faster"),
                        ("R", "Reset camera"),
                        ("O / L", "Orbits / labels"),
                        ("H", "Hide HUD"),
                    ] {
                        ui.label(RichText::new(input).monospace().color(ACCENT).small());
                        ui.label(RichText::new(action).small());
                        ui.end_row();
                    }
                });
        });
}

// ---------------------------------------------------------------------------
// Right telemetry inspector
// ---------------------------------------------------------------------------

fn inspector(ctx: &egui::Context, id: BodyId, states: &BodyStates, clock: &SimClock) {
    let data = id.data();
    let state = states.get(id);
    egui::SidePanel::right("inspector")
        .resizable(false)
        .exact_width(RIGHT_PANEL_WIDTH)
        .show(ctx, |ui| {
            egui::ScrollArea::vertical().show(ui, |ui| {
                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    color_dot(ui, body_color32(id), 8.0);
                    ui.label(RichText::new(data.name).size(24.0).strong().color(body_color32(id)));
                });
                ui.label(RichText::new(data.classification).italics().color(MUTED));
                ui.add_space(2.0);
                ui.label(RichText::new(data.summary).small());
                ui.separator();

                ui.label(section("PHYSICAL CHARACTERISTICS"));
                physical_grid(ui, data);
                ui.separator();

                ui.label(section("ORBIT (REAL VALUES)"));
                orbit_grid(ui, data);
                ui.separator();

                ui.label(section("LIVE TELEMETRY"));
                live_grid(ui, id, state, states, clock);
                ui.add_space(6.0);
                ui.label(
                    RichText::new("Scene distances and radii are compressed for navigation; all figures shown are true values.")
                        .small()
                        .color(MUTED),
                );
            });
        });
}

fn row(ui: &mut egui::Ui, label: &str, value: impl Into<RichText>) {
    ui.label(RichText::new(label).color(MUTED));
    ui.label(value.into());
    ui.end_row();
}

fn physical_grid(ui: &mut egui::Ui, data: &BodyData) {
    let earth = BodyId::Earth.data();
    egui::Grid::new("physical")
        .num_columns(2)
        .spacing([10.0, 3.0])
        .striped(true)
        .show(ui, |ui| {
            row(ui, "Classification", data.classification);
            row(
                ui,
                "Diameter",
                format!("{} km", group_digits(data.diameter_km().round())),
            );
            row(ui, "Mass", format!("{} kg", scientific(data.mass_kg)));
            if data.id != BodyId::Earth {
                row(
                    ui,
                    "Mass (Earth = 1)",
                    format_significant(data.mass_kg / earth.mass_kg),
                );
            }
            row(
                ui,
                "Surface gravity",
                format!("{:.2} m/s²", data.surface_gravity()),
            );
            row(
                ui,
                "Escape velocity",
                format!("{:.2} km/s", data.escape_velocity_km_s()),
            );
            let temperature = match data.temp_range_c {
                Some((low, high)) => format!("{:.0} °C  ({:.0} to {:.0})", data.mean_temp_c, low, high),
                None => format!("{:.0} °C", data.mean_temp_c),
            };
            row(ui, "Mean temperature", temperature);
            row(ui, "Axial tilt", format!("{:.2}°", data.axial_tilt_deg));
            let retrograde = if data.sidereal_rotation_hours < 0.0 {
                "  retrograde"
            } else {
                ""
            };
            row(
                ui,
                "Sidereal rotation",
                format!("{}{retrograde}", format_hours(data.sidereal_rotation_hours.abs())),
            );
            row(ui, "Day length (solar)", format_hours(data.solar_day_hours));
            let moons = if data.id == BodyId::Sun {
                "8 planets".to_string()
            } else {
                data.moons.to_string()
            };
            row(
                ui,
                if data.id == BodyId::Sun {
                    "Orbited by"
                } else {
                    "Known moons"
                },
                moons,
            );
        });
}

fn orbit_grid(ui: &mut egui::Ui, data: &BodyData) {
    egui::Grid::new("orbit")
        .num_columns(2)
        .spacing([10.0, 3.0])
        .striped(true)
        .show(ui, |ui| {
            let Some(orbit) = data.orbit else {
                row(ui, "Galactic orbit", "≈ 230 million years");
                row(ui, "From galactic centre", "≈ 26,000 light-years");
                row(ui, "Galactic speed", "≈ 230 km/s");
                return;
            };
            let a = orbit.semi_major_axis_au;
            if data.parent.is_some() {
                row(
                    ui,
                    "Distance from Earth",
                    format!("{} km (mean)", group_digits((a * AU_KM).round())),
                );
                row(
                    ui,
                    "Perigee / apogee",
                    format!(
                        "{} / {} km",
                        group_digits((orbit.periapsis_au() * AU_KM).round()),
                        group_digits((orbit.apoapsis_au() * AU_KM).round())
                    ),
                );
            } else {
                row(
                    ui,
                    "Distance from Sun",
                    format!("{a:.3} AU ({:.1} M km)", a * AU_KM / 1e6),
                );
                row(
                    ui,
                    "Perihelion / aphelion",
                    format!("{:.3} / {:.3} AU", orbit.periapsis_au(), orbit.apoapsis_au()),
                );
            }
            row(ui, "Eccentricity", format!("{:.4}", orbit.eccentricity));
            row(ui, "Inclination", format!("{:.3}°", orbit.inclination_deg));
            row(ui, "Orbital period", format_period(data.orbital_period_days));
            let mean_speed = std::f64::consts::TAU * a * AU_KM / (data.orbital_period_days * 86_400.0);
            row(ui, "Mean orbital speed", format!("{mean_speed:.2} km/s"));
        });
}

fn live_grid(ui: &mut egui::Ui, id: BodyId, state: &BodyState, states: &BodyStates, clock: &SimClock) {
    let earth = states.get(BodyId::Earth);
    egui::Grid::new("live")
        .num_columns(2)
        .spacing([10.0, 3.0])
        .striped(true)
        .show(ui, |ui| {
            let live = |text: String| RichText::new(text).monospace().color(ACCENT);
            if id == BodyId::Sun {
                let distance = earth.solar_distance_au();
                row(ui, "Distance to Earth", live(format!("{distance:.5} AU")));
                row(
                    ui,
                    "",
                    live(format!("{} km", group_digits((distance * AU_KM).round()))),
                );
                row(
                    ui,
                    "Light time to Earth",
                    live(format_light_time(distance * AU_KM)),
                );
            } else {
                let solar = state.solar_distance_au();
                row(ui, "Distance from Sun", live(format!("{solar:.5} AU")));
                row(ui, "", live(format!("{:.3} million km", solar * AU_KM / 1e6)));
                if id == BodyId::Moon {
                    let from_earth = state.orbit_position_au.length() * AU_KM;
                    row(
                        ui,
                        "Distance from Earth",
                        live(format!("{} km", group_digits(from_earth.round()))),
                    );
                    row(
                        ui,
                        "Orbital speed (Earth)",
                        live(format!("{:.3} km/s", state.orbital_speed_km_s())),
                    );
                    row(
                        ui,
                        "Heliocentric speed",
                        live(format!("{:.3} km/s", state.heliocentric_speed_km_s())),
                    );
                } else {
                    row(
                        ui,
                        "Orbital speed",
                        live(format!("{:.3} km/s", state.orbital_speed_km_s())),
                    );
                    if id != BodyId::Earth {
                        let from_earth = (state.helio_position_au - earth.helio_position_au).length();
                        row(ui, "Distance from Earth", live(format!("{from_earth:.4} AU")));
                    }
                }
                row(ui, "Sunlight travel time", live(format_light_time(solar * AU_KM)));
                row(
                    ui,
                    "True anomaly",
                    live(format!(
                        "{:.2}°",
                        state.true_anomaly_rad.to_degrees().rem_euclid(360.0)
                    )),
                );
                let progress =
                    state.mean_anomaly_rad.rem_euclid(std::f64::consts::TAU) / std::f64::consts::TAU * 100.0;
                row(ui, "Orbit since periapsis", live(format!("{progress:.1} %")));
            }
            row(
                ui,
                "Rotation angle (W)",
                live(format!("{:.1}°", state.true_rotation_deg.rem_euclid(360.0))),
            );
            row(ui, "Simulation rate", live(format_rate(clock.days_per_second)));
        });
}

// ---------------------------------------------------------------------------
// Performance overlay
// ---------------------------------------------------------------------------

fn performance_overlay(ctx: &egui::Context, diagnostics: &DiagnosticsStore, textures: &TextureProgress) {
    let fps = diagnostics
        .get(&FrameTimeDiagnosticsPlugin::FPS)
        .and_then(|d| d.smoothed())
        .unwrap_or(0.0);
    let frame_ms = diagnostics
        .get(&FrameTimeDiagnosticsPlugin::FRAME_TIME)
        .and_then(|d| d.smoothed())
        .unwrap_or(0.0);
    let color = if fps >= 55.0 {
        Color32::from_rgb(120, 230, 140)
    } else if fps >= 30.0 {
        Color32::from_rgb(250, 210, 90)
    } else {
        Color32::from_rgb(250, 110, 100)
    };
    let area = ctx.available_rect();
    egui::Area::new(egui::Id::new("performance_overlay"))
        .order(egui::Order::Foreground)
        .interactable(false)
        .fixed_pos(egui::pos2(area.right() - 214.0, area.top() + 10.0))
        .show(ctx, |ui| {
            egui::Frame::popup(ui.style())
                .fill(Color32::from_rgba_unmultiplied(8, 10, 16, 200))
                .show(ui, |ui| {
                    ui.add(
                        egui::Label::new(
                            RichText::new(format!("{fps:5.1} FPS  {frame_ms:6.2} ms"))
                                .monospace()
                                .color(color),
                        )
                        .wrap_mode(egui::TextWrapMode::Extend),
                    );
                    if !textures.is_complete() {
                        ui.add(
                            egui::Label::new(
                                RichText::new(format!(
                                    "textures {}/{}  {:.1} s",
                                    textures.completed, textures.total, textures.elapsed_secs
                                ))
                                .monospace()
                                .small()
                                .color(MUTED),
                            )
                            .wrap_mode(egui::TextWrapMode::Extend),
                        );
                    }
                });
        });
}

// ---------------------------------------------------------------------------
// 3D-projected floating labels
// ---------------------------------------------------------------------------

fn body_labels(
    mut contexts: EguiContexts,
    settings: Res<VisualSettings>,
    selection: Res<Selection>,
    states: Res<BodyStates>,
    cameras: Query<(&Camera, &Transform, &Projection), With<MainCamera>>,
) {
    if !settings.show_labels {
        return;
    }
    let Ok((camera, transform, projection)) = cameras.get_single() else {
        return;
    };
    let Some(viewport) = camera.logical_viewport_size() else {
        return;
    };
    let ctx = contexts.ctx_mut();
    let painter = ctx
        .layer_painter(egui::LayerId::new(
            egui::Order::Background,
            egui::Id::new("body_labels"),
        ))
        .with_clip_rect(ctx.available_rect());
    // The camera moved this frame; build its global transform directly.
    let camera_transform = GlobalTransform::from(*transform);
    let fov = match projection {
        Projection::Perspective(perspective) => perspective.fov,
        Projection::Orthographic(_) => FIELD_OF_VIEW,
    };
    let pixels_per_unit = viewport.y * 0.5 / (fov * 0.5).tan();
    let forward = transform.forward();
    let project = |position: Vec3| -> Option<(Vec2, f32)> {
        let depth = (position - transform.translation).dot(*forward);
        if depth <= 0.0 {
            return None;
        }
        camera
            .world_to_viewport(&camera_transform, position)
            .ok()
            .map(|screen| (screen, depth))
    };
    let earth_screen = project(states.get(BodyId::Earth).scene_position).map(|(screen, _)| screen);

    for id in BodyId::ALL {
        let state = states.get(id);
        let Some((screen, depth)) = project(state.scene_position) else {
            continue;
        };
        // Keep the Moon's label from colliding with Earth's at a distance.
        if id == BodyId::Moon && earth_screen.is_some_and(|earth| earth.distance(screen) < 26.0) {
            continue;
        }
        let radius_px = state.scene_radius / depth * pixels_per_unit;
        let selected = selection.body == id;
        let color = body_color32(id);
        let center = egui::pos2(screen.x, screen.y);
        if radius_px < 4.0 {
            let ring = if selected {
                Color32::WHITE
            } else {
                color.gamma_multiply(0.7)
            };
            painter.circle_stroke(center, 6.5, egui::Stroke::new(1.2_f32, ring));
        }
        let anchor = center + egui::vec2(radius_px.max(6.5) + 6.0, 0.0);
        let font = FontId::proportional(if selected { 15.5 } else { 13.5 });
        let text_color = if selected { Color32::WHITE } else { color };
        painter.text(
            anchor + egui::vec2(1.0, 1.0),
            Align2::LEFT_CENTER,
            id.name(),
            font.clone(),
            Color32::from_black_alpha(210),
        );
        painter.text(anchor, Align2::LEFT_CENTER, id.name(), font, text_color);
    }
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

/// Formats an integer-valued float with thousands separators.
fn group_digits(value: f64) -> String {
    let negative = value < 0.0;
    let digits = format!("{:.0}", value.abs());
    let mut grouped = String::with_capacity(digits.len() + digits.len() / 3 + 1);
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(ch);
    }
    if negative {
        format!("-{grouped}")
    } else {
        grouped
    }
}

/// `5.972 × 10^24` style scientific notation.
fn scientific(value: f64) -> String {
    if value == 0.0 {
        return "0".to_string();
    }
    let exponent = value.abs().log10().floor() as i32;
    let mantissa = value / 10f64.powi(exponent);
    format!("{mantissa:.3} × 10^{exponent}")
}

/// Three significant figures without switching to exponent notation for
/// everyday magnitudes.
fn format_significant(value: f64) -> String {
    if value >= 100.0 {
        group_digits(value.round())
    } else if value >= 1.0 {
        format!("{value:.2}")
    } else if value >= 0.001 {
        format!("{value:.4}")
    } else {
        format!("{value:.2e}")
    }
}

fn format_hours(hours: f64) -> String {
    if hours < 48.0 {
        let whole = hours.floor();
        let minutes = ((hours - whole) * 60.0).round();
        format!("{hours:.2} h  ({whole:.0}h {minutes:02.0}m)")
    } else {
        format!("{:.2} days", hours / 24.0)
    }
}

fn format_period(days: f64) -> String {
    if days < 400.0 {
        format!("{days:.2} days")
    } else {
        format!(
            "{:.2} years  ({} days)",
            days / 365.256_363,
            group_digits(days.round())
        )
    }
}

fn format_light_time(distance_km: f64) -> String {
    let seconds = distance_km / SPEED_OF_LIGHT_KM_S;
    if seconds < 120.0 {
        format!("{seconds:.1} s")
    } else if seconds < 7_200.0 {
        format!("{:.1} min", seconds / 60.0)
    } else {
        format!("{:.2} h", seconds / 3_600.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn digit_grouping() {
        assert_eq!(group_digits(0.0), "0");
        assert_eq!(group_digits(999.0), "999");
        assert_eq!(group_digits(12_742.0), "12,742");
        assert_eq!(group_digits(1_392_684.0), "1,392,684");
    }

    #[test]
    fn rate_labels() {
        assert_eq!(format_rate(0.0), "0.0×  (frozen)");
        assert_eq!(format_rate(1.0), "1.0 days/s  (×86,400)");
        assert_eq!(format_rate(1.0 / 24.0), "1.00 hr/s  (×3,600)");
        assert!(format_rate(500.0).starts_with("500.0 days/s"));
    }

    #[test]
    fn scientific_notation() {
        assert_eq!(scientific(5.9722e24), "5.972 × 10^24");
    }
}
