//! Kepler's equation and anomaly conversions for elliptic orbits.

use std::f64::consts::{PI, TAU};

use orbital_simulation::units::wrap_two_pi;
use orbital_simulation::{SimResult, SimulationError};

/// Maximum Newton iterations for Kepler's equation.
pub const MAX_ITERATIONS: u32 = 50;

fn check_elliptic(e: f64) -> SimResult<()> {
    if e.is_finite() && (0.0..1.0).contains(&e) {
        Ok(())
    } else {
        Err(SimulationError::invalid(
            "eccentricity",
            format!("must satisfy 0 <= e < 1 for elliptic orbits, got {e}"),
        ))
    }
}

/// Solves Kepler's equation `M = E − e sin E` for the eccentric anomaly `E`
/// (radians, in `[0, 2π)`), using Newton's method.
///
/// The mean anomaly is reduced to `[0, π]` by symmetry; the start value is
/// Danby's `E₀ = M + 0.85 e`, from which Newton iteration converges for every
/// `M ∈ [0, π]` and `0 ≤ e < 1`. Iteration stops when the correction is below
/// `1e-15 · max(1, |E|)`.
pub fn solve_kepler_elliptic(mean_anomaly_rad: f64, e: f64) -> SimResult<f64> {
    check_elliptic(e)?;
    if !mean_anomaly_rad.is_finite() {
        return Err(SimulationError::invalid(
            "mean_anomaly_rad",
            "must be finite",
        ));
    }
    let m = wrap_two_pi(mean_anomaly_rad);
    let (m_half, mirrored) = if m > PI { (TAU - m, true) } else { (m, false) };
    let mut ecc_anomaly = (m_half + 0.85 * e).min(PI);
    let mut last = f64::INFINITY;
    for _ in 0..MAX_ITERATIONS {
        let f = ecc_anomaly - e * ecc_anomaly.sin() - m_half;
        let fp = 1.0 - e * ecc_anomaly.cos();
        let delta = f / fp;
        ecc_anomaly -= delta;
        last = delta.abs();
        if last <= 1e-15 * ecc_anomaly.abs().max(1.0) {
            let solved = if mirrored {
                TAU - ecc_anomaly
            } else {
                ecc_anomaly
            };
            return Ok(wrap_two_pi(solved));
        }
    }
    Err(SimulationError::NoConvergence {
        method: "Newton iteration for Kepler's equation",
        iterations: MAX_ITERATIONS,
        residual: last,
    })
}

/// Eccentric anomaly to true anomaly (radians, `[0, 2π)`).
pub fn eccentric_to_true(eccentric_anomaly_rad: f64, e: f64) -> SimResult<f64> {
    check_elliptic(e)?;
    let half = 0.5 * eccentric_anomaly_rad;
    Ok(wrap_two_pi(
        2.0 * ((1.0 + e).sqrt() * half.sin()).atan2((1.0 - e).sqrt() * half.cos()),
    ))
}

/// True anomaly to eccentric anomaly (radians, `[0, 2π)`).
pub fn true_to_eccentric(true_anomaly_rad: f64, e: f64) -> SimResult<f64> {
    check_elliptic(e)?;
    let half = 0.5 * true_anomaly_rad;
    Ok(wrap_two_pi(
        2.0 * ((1.0 - e).sqrt() * half.sin()).atan2((1.0 + e).sqrt() * half.cos()),
    ))
}

/// Eccentric anomaly to mean anomaly (radians, `[0, 2π)`).
pub fn eccentric_to_mean(eccentric_anomaly_rad: f64, e: f64) -> SimResult<f64> {
    check_elliptic(e)?;
    Ok(wrap_two_pi(
        eccentric_anomaly_rad - e * eccentric_anomaly_rad.sin(),
    ))
}

/// True anomaly to mean anomaly.
pub fn true_to_mean(true_anomaly_rad: f64, e: f64) -> SimResult<f64> {
    eccentric_to_mean(true_to_eccentric(true_anomaly_rad, e)?, e)
}

/// Mean anomaly to true anomaly.
pub fn mean_to_true(mean_anomaly_rad: f64, e: f64) -> SimResult<f64> {
    eccentric_to_true(solve_kepler_elliptic(mean_anomaly_rad, e)?, e)
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    #[test]
    fn circular_orbit_anomalies_coincide() {
        for m in [0.0, 1.0, 3.0, 6.0] {
            let e_anom = solve_kepler_elliptic(m, 0.0).unwrap();
            assert!((e_anom - m).abs() < 1e-15);
            assert!((eccentric_to_true(e_anom, 0.0).unwrap() - m).abs() < 1e-14);
        }
    }

    #[test]
    fn rejects_non_elliptic_or_non_finite() {
        assert!(solve_kepler_elliptic(1.0, 1.0).is_err());
        assert!(solve_kepler_elliptic(1.0, -0.1).is_err());
        assert!(solve_kepler_elliptic(f64::NAN, 0.1).is_err());
    }

    #[test]
    fn known_value_e_half() {
        // M = E − e sin E evaluated forward for E = 1 rad, e = 0.5.
        let m = 1.0 - 0.5 * 1.0_f64.sin();
        assert!((solve_kepler_elliptic(m, 0.5).unwrap() - 1.0).abs() < 1e-14);
    }

    proptest! {
        #[test]
        fn kepler_residual_is_tiny(m in -20.0f64..20.0, e in 0.0f64..0.999) {
            let ecc = solve_kepler_elliptic(m, e).unwrap();
            let residual = wrap_two_pi(ecc - e * ecc.sin()) - wrap_two_pi(m);
            let residual = (residual + PI).rem_euclid(TAU) - PI;
            prop_assert!(residual.abs() < 1e-12, "residual {residual:e}");
        }

        #[test]
        fn anomaly_round_trips(nu in 0.0f64..TAU, e in 0.0f64..0.95) {
            let m = true_to_mean(nu, e).unwrap();
            let back = mean_to_true(m, e).unwrap();
            let diff = (back - nu + PI).rem_euclid(TAU) - PI;
            prop_assert!(diff.abs() < 1e-9, "diff {diff:e}");
        }
    }
}
