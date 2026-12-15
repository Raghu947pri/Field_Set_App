//! Numerical orbit propagation.
//!
//! Equations of motion in the body-centred inertial frame:
//!
//! * two-body: `a = −μ r / |r|³`;
//! * two-body + J2: adds
//!   `a_J2 = −(3/2) J2 μ R² / r⁵ · [x (1 − 5z²/r²), y (1 − 5z²/r²), z (3 − 5z²/r²)]`.
//!
//! The total specific energy `v²/2 + V(r)` with
//! `V = −μ/r + (μ J2 R² / 2r³)(3z²/r² − 1)` is conserved by both models and is
//! reported as a relative drift — a direct check on integration accuracy.

use nalgebra::{Vector3, Vector6};
use serde::{Deserialize, Serialize};

use orbital_simulation::integrators::{
    Dopri45Options, IntegratorStats, integrate_dopri45, integrate_rk4,
};
use orbital_simulation::validate::{finite_vector3, positive};
use orbital_simulation::{DEFAULT_MAX_STEPS, SimResult, SimulationError};

use crate::bodies::CentralBody;
use crate::elements::StateVector;

/// Maximum number of output samples per propagation.
pub const MAX_SAMPLES: usize = 20_000;
/// Maximum propagation span, s (about 347 days).
pub const MAX_DURATION_S: f64 = 3.0e7;

/// Gravity model.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ForceModel {
    /// Point-mass gravity.
    TwoBody,
    /// Point mass plus the J2 oblateness term.
    TwoBodyJ2,
}

impl ForceModel {
    /// Display label.
    pub const fn label(self) -> &'static str {
        match self {
            ForceModel::TwoBody => "Two-body",
            ForceModel::TwoBodyJ2 => "Two-body + J2",
        }
    }
}

/// Integration method.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "method", rename_all = "snake_case")]
pub enum IntegratorChoice {
    /// Fixed-step RK4 with the given maximum step.
    Rk4 {
        /// Maximum step, s.
        step_s: f64,
    },
    /// Adaptive Dormand–Prince 5(4).
    DormandPrince45 {
        /// Relative tolerance.
        rel_tol: f64,
        /// Absolute tolerance (m and m/s).
        abs_tol: f64,
    },
}

/// A propagation request.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct PropagationRequest {
    /// Initial state at t = 0.
    pub initial: StateVector,
    /// Central body.
    pub body: CentralBody,
    /// Gravity model.
    pub force_model: ForceModel,
    /// Integrator.
    pub integrator: IntegratorChoice,
    /// Span to propagate, s.
    pub duration_s: f64,
    /// Spacing of output samples, s.
    pub output_step_s: f64,
}

/// One output sample.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct TrajectorySample {
    /// Time since the initial state, s.
    pub t_s: f64,
    /// State at `t_s`.
    pub state: StateVector,
}

/// Result of a propagation.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PropagationResult {
    /// Samples from t = 0, truncated at surface impact if one occurs.
    pub samples: Vec<TrajectorySample>,
    /// `(E_end − E_0) / |E_0|` of the conserved specific energy.
    pub relative_energy_drift: f64,
    /// Integrator work statistics.
    pub integrator_stats: IntegratorStats,
    /// Time of the first sample found below the body's surface, if any
    /// (resolution: one output step).
    pub surface_impact_s: Option<f64>,
}

/// Gravitational acceleration at position `r` (m) for the given model, m/s².
pub fn acceleration(r: &Vector3<f64>, body: &CentralBody, model: ForceModel) -> Vector3<f64> {
    let r2 = r.norm_squared();
    let r1 = r2.sqrt();
    let mut a = -body.mu_m3_s2 / (r2 * r1) * r;
    if model == ForceModel::TwoBodyJ2 {
        let z2_r2 = r.z * r.z / r2;
        let k = -1.5 * body.j2 * body.mu_m3_s2 * body.equatorial_radius_m.powi(2) / (r2 * r2 * r1);
        a += k * Vector3::new(
            r.x * (1.0 - 5.0 * z2_r2),
            r.y * (1.0 - 5.0 * z2_r2),
            r.z * (3.0 - 5.0 * z2_r2),
        );
    }
    a
}

/// Conserved specific energy (kinetic plus the model's potential), J/kg.
pub fn conserved_energy(state: &StateVector, body: &CentralBody, model: ForceModel) -> f64 {
    let r = state.position_m.norm();
    let mut potential = -body.mu_m3_s2 / r;
    if model == ForceModel::TwoBodyJ2 {
        let z2_r2 = state.position_m.z.powi(2) / (r * r);
        potential += body.mu_m3_s2 * body.j2 * body.equatorial_radius_m.powi(2) / (2.0 * r.powi(3))
            * (3.0 * z2_r2 - 1.0);
    }
    0.5 * state.velocity_m_s.norm_squared() + potential
}

/// Radius of the reference ellipsoid at the geocentric latitude of `r`.
pub fn surface_radius_m(r: &Vector3<f64>, body: &CentralBody) -> f64 {
    let a = body.equatorial_radius_m;
    let b = body.polar_radius_m();
    let sin_lat = (r.z / r.norm()).clamp(-1.0, 1.0);
    let cos_lat = (1.0 - sin_lat * sin_lat).sqrt();
    a * b / ((b * cos_lat).powi(2) + (a * sin_lat).powi(2)).sqrt()
}

fn output_times(duration: f64, step: f64) -> SimResult<Vec<f64>> {
    let full = (duration / step).floor();
    let needs_tail = duration - full * step > 1e-9 * duration;
    let count = full as usize + 1 + usize::from(needs_tail);
    if count > MAX_SAMPLES {
        return Err(SimulationError::TooManySamples {
            requested: count,
            limit: MAX_SAMPLES,
        });
    }
    let mut times: Vec<f64> = (0..=full as usize).map(|k| k as f64 * step).collect();
    if needs_tail {
        times.push(duration);
    }
    Ok(times)
}

/// Propagates an orbit numerically.
pub fn propagate(request: &PropagationRequest) -> SimResult<PropagationResult> {
    let body = request.body;
    positive("mu_m3_s2", body.mu_m3_s2)?;
    positive("duration_s", request.duration_s)?;
    positive("output_step_s", request.output_step_s)?;
    if request.duration_s > MAX_DURATION_S {
        return Err(SimulationError::invalid(
            "duration_s",
            format!("must not exceed {MAX_DURATION_S} s"),
        ));
    }
    finite_vector3("initial.position_m", &request.initial.position_m)?;
    finite_vector3("initial.velocity_m_s", &request.initial.velocity_m_s)?;
    let r0 = request.initial.position_m;
    if r0.norm() <= surface_radius_m(&r0, &body) {
        return Err(SimulationError::invalid(
            "initial.position_m",
            "the initial position is below the surface of the central body",
        ));
    }
    let times = output_times(request.duration_s, request.output_step_s)?;
    let model = request.force_model;
    let rhs = |_t: f64, y: &Vector6<f64>| {
        let r = Vector3::new(y[0], y[1], y[2]);
        let a = acceleration(&r, &body, model);
        Vector6::new(y[3], y[4], y[5], a.x, a.y, a.z)
    };
    let v0 = request.initial.velocity_m_s;
    let y0 = Vector6::new(r0.x, r0.y, r0.z, v0.x, v0.y, v0.z);
    let solution = match request.integrator {
        IntegratorChoice::Rk4 { step_s } => {
            positive("step_s", step_s)?;
            integrate_rk4(rhs, 0.0, y0, &times, step_s, DEFAULT_MAX_STEPS)?
        }
        IntegratorChoice::DormandPrince45 { rel_tol, abs_tol } => integrate_dopri45(
            rhs,
            0.0,
            y0,
            &times,
            Dopri45Options {
                rel_tol,
                abs_tol,
                ..Dopri45Options::default()
            },
        )?,
    };

    let mut samples = Vec::with_capacity(solution.times.len());
    let mut surface_impact_s = None;
    for (t, y) in solution.times.iter().zip(&solution.states) {
        let state = StateVector {
            position_m: Vector3::new(y[0], y[1], y[2]),
            velocity_m_s: Vector3::new(y[3], y[4], y[5]),
        };
        if state.position_m.norm() < surface_radius_m(&state.position_m, &body) {
            surface_impact_s = Some(*t);
            break;
        }
        samples.push(TrajectorySample { t_s: *t, state });
    }
    let e0 = conserved_energy(&request.initial, &body, model);
    let e1 = samples
        .last()
        .map_or(e0, |s| conserved_energy(&s.state, &body, model));
    Ok(PropagationResult {
        samples,
        relative_energy_drift: (e1 - e0) / e0.abs(),
        integrator_stats: solution.stats,
        surface_impact_s,
    })
}

#[cfg(test)]
mod tests {
    use std::f64::consts::PI;

    use super::*;
    use crate::bodies::EARTH;
    use crate::elements::{KeplerianElements, elements_to_state, state_to_elements};
    use crate::two_body::{orbital_period_s, propagate_kepler};

    fn leo(e: f64, i_deg: f64) -> (KeplerianElements, StateVector) {
        let el = KeplerianElements {
            semi_major_axis_m: 7_000_000.0,
            eccentricity: e,
            inclination_rad: i_deg.to_radians(),
            raan_rad: 0.5,
            arg_periapsis_rad: 0.3,
            true_anomaly_rad: 0.0,
        };
        (el, elements_to_state(&el, EARTH.mu_m3_s2).unwrap())
    }

    fn tight() -> IntegratorChoice {
        IntegratorChoice::DormandPrince45 {
            rel_tol: 1e-12,
            abs_tol: 1e-6,
        }
    }

    #[test]
    fn numerical_two_body_agrees_with_kepler_and_conserves_invariants() {
        let el = KeplerianElements {
            semi_major_axis_m: 8_000_000.0,
            eccentricity: 0.1,
            inclination_rad: 0.6,
            raan_rad: 1.0,
            arg_periapsis_rad: 2.0,
            true_anomaly_rad: 0.5,
        };
        let s0 = elements_to_state(&el, EARTH.mu_m3_s2).unwrap();
        let period = orbital_period_s(el.semi_major_axis_m, EARTH.mu_m3_s2).unwrap();
        let req = PropagationRequest {
            initial: s0,
            body: EARTH,
            force_model: ForceModel::TwoBody,
            integrator: tight(),
            duration_s: 5.0 * period,
            output_step_s: period / 10.0,
        };
        let result = propagate(&req).unwrap();
        assert_eq!(result.samples.len(), 51);
        assert!(
            result.relative_energy_drift.abs() < 1e-10,
            "drift {:e}",
            result.relative_energy_drift
        );
        let h0 = s0.position_m.cross(&s0.velocity_m_s);
        for sample in &result.samples {
            let analytic = propagate_kepler(&s0, EARTH.mu_m3_s2, sample.t_s).unwrap();
            let error = (sample.state.position_m - analytic.position_m).norm();
            assert!(
                error < 1.0,
                "position error {error} m at t = {}",
                sample.t_s
            );
            let h = sample.state.position_m.cross(&sample.state.velocity_m_s);
            assert!((h - h0).norm() / h0.norm() < 1e-10);
        }
    }

    #[test]
    fn rk4_two_body_is_accurate_with_small_steps() {
        let (_, s0) = leo(0.0, 30.0);
        let period = orbital_period_s(7_000_000.0, EARTH.mu_m3_s2).unwrap();
        let req = PropagationRequest {
            initial: s0,
            body: EARTH,
            force_model: ForceModel::TwoBody,
            integrator: IntegratorChoice::Rk4 { step_s: 10.0 },
            duration_s: period,
            output_step_s: period,
        };
        let result = propagate(&req).unwrap();
        let end = result.samples.last().unwrap();
        assert!((end.state.position_m - s0.position_m).norm() < 1.0);
        assert!(result.relative_energy_drift.abs() < 1e-9);
    }

    #[test]
    fn j2_conserves_energy_and_drives_nodal_regression_at_the_analytic_rate() {
        let (el, s0) = leo(0.001, 50.0);
        let mu = EARTH.mu_m3_s2;
        let req = PropagationRequest {
            initial: s0,
            body: EARTH,
            force_model: ForceModel::TwoBodyJ2,
            integrator: tight(),
            duration_s: 3.0 * 86_400.0,
            output_step_s: 60.0,
        };
        let result = propagate(&req).unwrap();
        assert!(
            result.relative_energy_drift.abs() < 1e-9,
            "drift {:e}",
            result.relative_energy_drift
        );

        // Least-squares slope of the unwrapped osculating RAAN. Short-period J2
        // terms average out over ~45 orbits; the first-order secular rate
        // −(3/2) n J2 (R/p)² cos i neglects O(J2²) and mean-versus-osculating
        // differences of order 1e-3, so a 2 % tolerance is conservative.
        let mut raan: Vec<(f64, f64)> = Vec::new();
        let mut offset = 0.0;
        let mut previous: Option<f64> = None;
        for s in &result.samples {
            let r = state_to_elements(&s.state, mu).unwrap().raan_rad;
            if let Some(p) = previous {
                if r - p > PI {
                    offset -= 2.0 * PI;
                } else if p - r > PI {
                    offset += 2.0 * PI;
                }
            }
            previous = Some(r);
            raan.push((s.t_s, r + offset));
        }
        let n = raan.len() as f64;
        let mean_t = raan.iter().map(|p| p.0).sum::<f64>() / n;
        let mean_r = raan.iter().map(|p| p.1).sum::<f64>() / n;
        let slope = raan
            .iter()
            .map(|p| (p.0 - mean_t) * (p.1 - mean_r))
            .sum::<f64>()
            / raan.iter().map(|p| (p.0 - mean_t).powi(2)).sum::<f64>();
        let mean_motion = (mu / el.semi_major_axis_m.powi(3)).sqrt();
        let p = el.semi_latus_rectum_m();
        let expected = -1.5
            * mean_motion
            * EARTH.j2
            * (EARTH.equatorial_radius_m / p).powi(2)
            * el.inclination_rad.cos();
        assert!(
            ((slope - expected) / expected).abs() < 0.02,
            "slope {slope:e}, expected {expected:e}"
        );
    }

    #[test]
    fn surface_impact_is_detected_and_samples_truncated() {
        // Apoapsis at 7 000 km, periapsis below the surface.
        let el = KeplerianElements {
            semi_major_axis_m: 6_000_000.0,
            eccentricity: 0.1666,
            inclination_rad: 0.2,
            raan_rad: 0.0,
            arg_periapsis_rad: 0.0,
            true_anomaly_rad: PI,
        };
        let s0 = elements_to_state(&el, EARTH.mu_m3_s2).unwrap();
        let req = PropagationRequest {
            initial: s0,
            body: EARTH,
            force_model: ForceModel::TwoBody,
            integrator: tight(),
            duration_s: 4_000.0,
            output_step_s: 30.0,
        };
        let result = propagate(&req).unwrap();
        let impact = result.surface_impact_s.expect("impact expected");
        assert!(result.samples.iter().all(|s| s.t_s < impact));
    }

    #[test]
    fn request_validation() {
        let (_, s0) = leo(0.0, 10.0);
        let mut req = PropagationRequest {
            initial: s0,
            body: EARTH,
            force_model: ForceModel::TwoBody,
            integrator: tight(),
            duration_s: 1.0e6,
            output_step_s: 1.0,
        };
        assert!(matches!(
            propagate(&req),
            Err(SimulationError::TooManySamples { .. })
        ));
        req.output_step_s = -1.0;
        assert!(propagate(&req).is_err());
        req.output_step_s = 100.0;
        req.duration_s = 1e9;
        assert!(propagate(&req).is_err());
        req.duration_s = 1000.0;
        req.initial.position_m = Vector3::new(6_000_000.0, 0.0, 0.0);
        assert!(propagate(&req).is_err(), "start below the surface");
        req.initial = s0;
        req.integrator = IntegratorChoice::Rk4 { step_s: 0.0 };
        assert!(propagate(&req).is_err());
    }

    #[test]
    fn output_times_include_the_tail() {
        assert_eq!(output_times(10.0, 4.0).unwrap(), vec![0.0, 4.0, 8.0, 10.0]);
        assert_eq!(output_times(8.0, 4.0).unwrap(), vec![0.0, 4.0, 8.0]);
    }
}
