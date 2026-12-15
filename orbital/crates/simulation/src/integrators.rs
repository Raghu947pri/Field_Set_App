//! Numerical integrators for systems of ordinary differential equations
//! `dy/dt = f(t, y)` with `y` a `nalgebra` static vector.
//!
//! * [`rk4_step`] / [`integrate_rk4`] — classical fourth-order Runge–Kutta with a
//!   fixed maximum step. Global error scales as `h⁴` (verified empirically in
//!   the tests by an order-of-convergence experiment).
//! * [`integrate_dopri45`] — the Dormand–Prince 5(4) embedded pair (Dormand &
//!   Prince 1980) with local extrapolation, first-same-as-last reuse of the
//!   final stage, Hairer's initial step-size heuristic and the standard
//!   step-size controller `h_new = h · clamp(0.9 · err^(−1/5), 0.2, 5)`
//!   (Hairer, Nørsett & Wanner, *Solving ODEs I*, §II.4).
//!
//! Both integrators report the state exactly at the requested output times:
//! RK4 subdivides each output interval into equal steps no longer than the
//! maximum step; DOPRI45 shortens steps so that they land on output times.

use nalgebra::SVector;
use serde::Serialize;

use crate::error::{SimResult, SimulationError};

/// Default limit on the number of integration steps.
pub const DEFAULT_MAX_STEPS: usize = 2_000_000;

/// Work statistics of an integration.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct IntegratorStats {
    /// Steps accepted.
    pub steps_accepted: usize,
    /// Steps rejected by error control (always 0 for RK4).
    pub steps_rejected: usize,
    /// Evaluations of the right-hand side `f`.
    pub function_evaluations: usize,
}

/// States at the requested output times.
#[derive(Clone, Debug, PartialEq)]
pub struct Solution<const N: usize> {
    /// Output times.
    pub times: Vec<f64>,
    /// States at `times`.
    pub states: Vec<SVector<f64, N>>,
    /// Work statistics.
    pub stats: IntegratorStats,
}

/// One classical RK4 step of size `h` from `(t, y)`.
pub fn rk4_step<F, const N: usize>(
    f: &mut F,
    t: f64,
    y: &SVector<f64, N>,
    h: f64,
) -> SVector<f64, N>
where
    F: FnMut(f64, &SVector<f64, N>) -> SVector<f64, N>,
{
    let half = 0.5 * h;
    let k1 = f(t, y);
    let k2 = f(t + half, &(y + k1 * half));
    let k3 = f(t + half, &(y + k2 * half));
    let k4 = f(t + h, &(y + k3 * h));
    y + (k1 + k2 * 2.0 + k3 * 2.0 + k4) * (h / 6.0)
}

fn check_inputs<const N: usize>(
    t0: f64,
    y0: &SVector<f64, N>,
    output_times: &[f64],
) -> SimResult<()> {
    if !t0.is_finite() {
        return Err(SimulationError::invalid("t0", "must be finite"));
    }
    if y0.iter().any(|v| !v.is_finite()) {
        return Err(SimulationError::invalid(
            "y0",
            "all components must be finite",
        ));
    }
    if output_times.is_empty() {
        return Err(SimulationError::invalid(
            "output_times",
            "at least one output time is required",
        ));
    }
    let mut previous = t0;
    for (i, &t) in output_times.iter().enumerate() {
        let ok = t.is_finite() && if i == 0 { t >= t0 } else { t > previous };
        if !ok {
            return Err(SimulationError::invalid(
                "output_times",
                "must be finite, not before t0, and strictly increasing",
            ));
        }
        previous = t;
    }
    Ok(())
}

fn finite_state<const N: usize>(y: &SVector<f64, N>, context: &'static str) -> SimResult<()> {
    if y.iter().all(|v| v.is_finite()) {
        Ok(())
    } else {
        Err(SimulationError::NonFinite { context })
    }
}

/// Integrates with fixed RK4 steps no longer than `max_step`, returning the
/// state at each output time.
pub fn integrate_rk4<F, const N: usize>(
    mut f: F,
    t0: f64,
    y0: SVector<f64, N>,
    output_times: &[f64],
    max_step: f64,
    max_steps: usize,
) -> SimResult<Solution<N>>
where
    F: FnMut(f64, &SVector<f64, N>) -> SVector<f64, N>,
{
    check_inputs(t0, &y0, output_times)?;
    if !(max_step.is_finite() && max_step > 0.0) {
        return Err(SimulationError::invalid(
            "max_step",
            "must be finite and positive",
        ));
    }
    let mut stats = IntegratorStats::default();
    let mut t = t0;
    let mut y = y0;
    let mut times = Vec::with_capacity(output_times.len());
    let mut states = Vec::with_capacity(output_times.len());
    for &t_out in output_times {
        let span = t_out - t;
        if span > 0.0 {
            let n = (span / max_step).ceil().max(1.0);
            if stats.steps_accepted as f64 + n > max_steps as f64 {
                return Err(SimulationError::TooManySteps { max_steps, t });
            }
            let n = n as usize;
            let h = span / n as f64;
            for i in 0..n {
                y = rk4_step(&mut f, t + i as f64 * h, &y, h);
            }
            stats.steps_accepted += n;
            stats.function_evaluations += 4 * n;
            finite_state(&y, "RK4 integration")?;
            t = t_out;
        }
        times.push(t_out);
        states.push(y);
    }
    Ok(Solution {
        times,
        states,
        stats,
    })
}

/// Options for [`integrate_dopri45`].
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Dopri45Options {
    /// Relative tolerance (≥ 1e-14).
    pub rel_tol: f64,
    /// Absolute tolerance, in the units of the state components.
    pub abs_tol: f64,
    /// Optional initial step; chosen automatically when `None`.
    pub initial_step: Option<f64>,
    /// Optional upper bound on the step size.
    pub max_step: Option<f64>,
    /// Maximum number of attempted steps.
    pub max_steps: usize,
}

impl Default for Dopri45Options {
    fn default() -> Self {
        Self {
            rel_tol: 1e-9,
            abs_tol: 1e-9,
            initial_step: None,
            max_step: None,
            max_steps: DEFAULT_MAX_STEPS,
        }
    }
}

// Dormand–Prince 5(4) coefficients.
const C2: f64 = 1.0 / 5.0;
const C3: f64 = 3.0 / 10.0;
const C4: f64 = 4.0 / 5.0;
const C5: f64 = 8.0 / 9.0;
const A21: f64 = 1.0 / 5.0;
const A31: f64 = 3.0 / 40.0;
const A32: f64 = 9.0 / 40.0;
const A41: f64 = 44.0 / 45.0;
const A42: f64 = -56.0 / 15.0;
const A43: f64 = 32.0 / 9.0;
const A51: f64 = 19372.0 / 6561.0;
const A52: f64 = -25360.0 / 2187.0;
const A53: f64 = 64448.0 / 6561.0;
const A54: f64 = -212.0 / 729.0;
const A61: f64 = 9017.0 / 3168.0;
const A62: f64 = -355.0 / 33.0;
const A63: f64 = 46732.0 / 5247.0;
const A64: f64 = 49.0 / 176.0;
const A65: f64 = -5103.0 / 18656.0;
const A71: f64 = 35.0 / 384.0;
const A73: f64 = 500.0 / 1113.0;
const A74: f64 = 125.0 / 192.0;
const A75: f64 = -2187.0 / 6784.0;
const A76: f64 = 11.0 / 84.0;
// Error coefficients e = b(5th order) − b*(4th order).
const E1: f64 = 71.0 / 57600.0;
const E3: f64 = -71.0 / 16695.0;
const E4: f64 = 71.0 / 1920.0;
const E5: f64 = -17253.0 / 339200.0;
const E6: f64 = 22.0 / 525.0;
const E7: f64 = -1.0 / 40.0;

fn error_norm<const N: usize>(
    err: &SVector<f64, N>,
    y: &SVector<f64, N>,
    y_new: &SVector<f64, N>,
    o: &Dopri45Options,
) -> f64 {
    let sum: f64 = (0..N)
        .map(|i| {
            let scale = o.abs_tol + o.rel_tol * y[i].abs().max(y_new[i].abs());
            (err[i] / scale).powi(2)
        })
        .sum();
    (sum / N.max(1) as f64).sqrt()
}

fn rms_scaled<const N: usize>(v: &SVector<f64, N>, y: &SVector<f64, N>, o: &Dopri45Options) -> f64 {
    let sum: f64 = (0..N)
        .map(|i| (v[i] / (o.abs_tol + o.rel_tol * y[i].abs())).powi(2))
        .sum();
    (sum / N.max(1) as f64).sqrt()
}

/// Hairer's starting step heuristic (*Solving ODEs I*, §II.4).
fn initial_step<F, const N: usize>(
    f: &mut F,
    t0: f64,
    y0: &SVector<f64, N>,
    f0: &SVector<f64, N>,
    o: &Dopri45Options,
    stats: &mut IntegratorStats,
) -> f64
where
    F: FnMut(f64, &SVector<f64, N>) -> SVector<f64, N>,
{
    let d0 = rms_scaled(y0, y0, o);
    let d1 = rms_scaled(f0, y0, o);
    let h0 = if d0 < 1e-5 || d1 < 1e-5 {
        1e-6
    } else {
        0.01 * d0 / d1
    };
    let y1 = y0 + f0 * h0;
    let f1 = f(t0 + h0, &y1);
    stats.function_evaluations += 1;
    let d2 = rms_scaled(&(f1 - f0), y0, o) / h0;
    let h1 = if d1.max(d2) <= 1e-15 {
        (h0 * 1e-3).max(1e-6)
    } else {
        (0.01 / d1.max(d2)).powf(1.0 / 5.0)
    };
    (100.0 * h0).min(h1)
}

/// Integrates with the adaptive Dormand–Prince 5(4) method, returning the
/// state at each output time.
pub fn integrate_dopri45<F, const N: usize>(
    mut f: F,
    t0: f64,
    y0: SVector<f64, N>,
    output_times: &[f64],
    options: Dopri45Options,
) -> SimResult<Solution<N>>
where
    F: FnMut(f64, &SVector<f64, N>) -> SVector<f64, N>,
{
    check_inputs(t0, &y0, output_times)?;
    let o = options;
    if !(o.rel_tol.is_finite() && o.rel_tol >= 1e-14) {
        return Err(SimulationError::invalid(
            "rel_tol",
            "must be at least 1e-14",
        ));
    }
    if !(o.abs_tol.is_finite() && o.abs_tol > 0.0) {
        return Err(SimulationError::invalid(
            "abs_tol",
            "must be finite and positive",
        ));
    }
    if let Some(h) = o.initial_step.filter(|h| !(h.is_finite() && *h > 0.0)) {
        return Err(SimulationError::invalid(
            "initial_step",
            format!("must be positive, got {h}"),
        ));
    }
    if let Some(h) = o.max_step.filter(|h| !(h.is_finite() && *h > 0.0)) {
        return Err(SimulationError::invalid(
            "max_step",
            format!("must be positive, got {h}"),
        ));
    }

    let mut stats = IntegratorStats::default();
    let mut t = t0;
    let mut y = y0;
    let mut k1 = f(t, &y);
    stats.function_evaluations += 1;
    finite_state(&k1, "DOPRI45 right-hand side")?;
    let max_step = o.max_step.unwrap_or(f64::INFINITY);
    let mut h = o
        .initial_step
        .unwrap_or_else(|| initial_step(&mut f, t, &y, &k1, &o, &mut stats))
        .min(max_step);
    let mut times = Vec::with_capacity(output_times.len());
    let mut states = Vec::with_capacity(output_times.len());
    let mut last_rejected = false;

    for &t_out in output_times {
        while t < t_out {
            if stats.steps_accepted + stats.steps_rejected >= o.max_steps {
                return Err(SimulationError::TooManySteps {
                    max_steps: o.max_steps,
                    t,
                });
            }
            let remaining = t_out - t;
            // Land exactly on the output time; avoid a sliver of a final step.
            let lands = h >= remaining || h > 0.99 * remaining;
            let step = if lands { remaining } else { h };
            if step <= 1e-14 * t.abs().max(1.0) {
                return Err(SimulationError::StepSizeUnderflow { t, step });
            }

            let k2 = f(t + C2 * step, &(y + k1 * (A21 * step)));
            let k3 = f(t + C3 * step, &(y + (k1 * A31 + k2 * A32) * step));
            let k4 = f(
                t + C4 * step,
                &(y + (k1 * A41 + k2 * A42 + k3 * A43) * step),
            );
            let k5 = f(
                t + C5 * step,
                &(y + (k1 * A51 + k2 * A52 + k3 * A53 + k4 * A54) * step),
            );
            let k6 = f(
                t + step,
                &(y + (k1 * A61 + k2 * A62 + k3 * A63 + k4 * A64 + k5 * A65) * step),
            );
            let y_new = y + (k1 * A71 + k3 * A73 + k4 * A74 + k5 * A75 + k6 * A76) * step;
            let k7 = f(t + step, &y_new);
            stats.function_evaluations += 6;

            let err_vec = (k1 * E1 + k3 * E3 + k4 * E4 + k5 * E5 + k6 * E6 + k7 * E7) * step;
            let err = error_norm(&err_vec, &y, &y_new, &o);
            if !err.is_finite() || y_new.iter().any(|v| !v.is_finite()) {
                // Treat as a failed step and retry smaller.
                stats.steps_rejected += 1;
                h = step * 0.2;
                last_rejected = true;
                continue;
            }
            let factor = if err == 0.0 {
                5.0
            } else {
                (0.9 * err.powf(-0.2)).clamp(0.2, 5.0)
            };
            if err <= 1.0 {
                stats.steps_accepted += 1;
                t = if lands { t_out } else { t + step };
                y = y_new;
                k1 = k7; // first same as last
                let grow = if last_rejected {
                    factor.min(1.0)
                } else {
                    factor
                };
                // Do not let a shortened landing step shrink the next step.
                h = (if lands { h.max(step) } else { step } * grow).min(max_step);
                last_rejected = false;
            } else {
                stats.steps_rejected += 1;
                h = step * factor.min(1.0);
                last_rejected = true;
            }
        }
        times.push(t_out);
        states.push(y);
    }
    Ok(Solution {
        times,
        states,
        stats,
    })
}

#[cfg(test)]
mod tests {
    use nalgebra::{Vector1, Vector2};

    use super::*;

    fn decay(_t: f64, y: &Vector1<f64>) -> Vector1<f64> {
        -y
    }

    fn oscillator(_t: f64, y: &Vector2<f64>) -> Vector2<f64> {
        Vector2::new(y[1], -y[0])
    }

    #[test]
    fn rk4_exponential_decay() {
        let sol = integrate_rk4(
            decay,
            0.0,
            Vector1::new(1.0),
            &[0.5, 1.0],
            0.01,
            DEFAULT_MAX_STEPS,
        )
        .unwrap();
        assert_eq!(sol.times, vec![0.5, 1.0]);
        assert!((sol.states[1][0] - (-1.0_f64).exp()).abs() < 1e-10);
        assert_eq!(sol.stats.steps_accepted, 100);
        assert_eq!(sol.stats.function_evaluations, 400);
    }

    #[test]
    fn rk4_order_of_convergence_is_four() {
        let tau = std::f64::consts::TAU;
        let error = |h: f64| {
            let sol = integrate_rk4(
                oscillator,
                0.0,
                Vector2::new(1.0, 0.0),
                &[tau],
                h,
                DEFAULT_MAX_STEPS,
            )
            .unwrap();
            let y = sol.states[0];
            ((y[0] - 1.0).powi(2) + y[1].powi(2)).sqrt()
        };
        let e1 = error(tau / 50.0);
        let e2 = error(tau / 100.0);
        let order = (e1 / e2).log2();
        assert!((3.8..4.2).contains(&order), "observed order {order}");
    }

    #[test]
    fn dopri45_matches_analytic_solutions() {
        let sol = integrate_dopri45(
            decay,
            0.0,
            Vector1::new(1.0),
            &[1.0, 5.0],
            Dopri45Options {
                rel_tol: 1e-12,
                abs_tol: 1e-14,
                ..Default::default()
            },
        )
        .unwrap();
        assert!((sol.states[0][0] - (-1.0_f64).exp()).abs() < 1e-11);
        assert!((sol.states[1][0] - (-5.0_f64).exp()).abs() < 1e-12);

        let tau = std::f64::consts::TAU;
        let outputs: Vec<f64> = (1..=10).map(|k| k as f64 * tau).collect();
        let sol = integrate_dopri45(
            oscillator,
            0.0,
            Vector2::new(1.0, 0.0),
            &outputs,
            Dopri45Options {
                rel_tol: 1e-11,
                abs_tol: 1e-13,
                ..Default::default()
            },
        )
        .unwrap();
        for state in &sol.states {
            assert!(
                (state[0] - 1.0).abs() < 1e-8 && state[1].abs() < 1e-8,
                "{state:?}"
            );
        }
        assert!(sol.stats.steps_accepted > 0);
    }

    #[test]
    fn dopri45_error_shrinks_with_tolerance() {
        let tau = std::f64::consts::TAU;
        let error = |tol: f64| {
            let sol = integrate_dopri45(
                oscillator,
                0.0,
                Vector2::new(1.0, 0.0),
                &[10.0 * tau],
                Dopri45Options {
                    rel_tol: tol,
                    abs_tol: tol,
                    ..Default::default()
                },
            )
            .unwrap();
            ((sol.states[0][0] - 1.0).powi(2) + sol.states[0][1].powi(2)).sqrt()
        };
        let loose = error(1e-6);
        let tight = error(1e-10);
        assert!(tight < loose / 100.0, "loose {loose:e}, tight {tight:e}");
    }

    #[test]
    fn output_at_initial_time_and_validation() {
        let sol = integrate_dopri45(
            decay,
            0.0,
            Vector1::new(2.0),
            &[0.0, 1.0],
            Dopri45Options::default(),
        )
        .unwrap();
        assert_eq!(sol.states[0][0], 2.0);
        assert!(integrate_rk4(decay, 0.0, Vector1::new(1.0), &[1.0, 0.5], 0.1, 100).is_err());
        assert!(integrate_rk4(decay, 0.0, Vector1::new(f64::NAN), &[1.0], 0.1, 100).is_err());
        assert!(integrate_rk4(decay, 0.0, Vector1::new(1.0), &[], 0.1, 100).is_err());
        assert!(integrate_rk4(decay, 0.0, Vector1::new(1.0), &[1.0], 0.0, 100).is_err());
        assert!(matches!(
            integrate_rk4(decay, 0.0, Vector1::new(1.0), &[100.0], 0.01, 100),
            Err(SimulationError::TooManySteps { .. })
        ));
        let bad = Dopri45Options {
            rel_tol: 1e-20,
            ..Default::default()
        };
        assert!(integrate_dopri45(decay, 0.0, Vector1::new(1.0), &[1.0], bad).is_err());
        let few = Dopri45Options {
            max_steps: 3,
            rel_tol: 1e-12,
            abs_tol: 1e-12,
            ..Default::default()
        };
        assert!(matches!(
            integrate_dopri45(oscillator, 0.0, Vector2::new(1.0, 0.0), &[1000.0], few),
            Err(SimulationError::TooManySteps { .. })
        ));
    }

    #[test]
    fn blow_up_is_reported_not_returned() {
        // y' = y² with y(0) = 1 blows up at t = 1.
        let blow_up = |_t: f64, y: &Vector1<f64>| Vector1::new(y[0] * y[0]);
        let result = integrate_dopri45(
            blow_up,
            0.0,
            Vector1::new(1.0),
            &[2.0],
            Dopri45Options::default(),
        );
        assert!(
            result.is_err(),
            "integrating through a singularity must fail"
        );
    }
}
