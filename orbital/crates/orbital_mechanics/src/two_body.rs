//! Closed-form two-body relations and analytic (Keplerian) propagation.

use std::f64::consts::TAU;

use orbital_simulation::SimResult;
use orbital_simulation::validate::{finite, positive};

use crate::elements::{KeplerianElements, StateVector, elements_to_state, state_to_elements};
use crate::kepler::{mean_to_true, true_to_mean};

/// Orbital period `T = 2π √(a³/μ)`, s.
pub fn orbital_period_s(semi_major_axis_m: f64, mu_m3_s2: f64) -> SimResult<f64> {
    let a = positive("semi_major_axis_m", semi_major_axis_m)?;
    let mu = positive("mu_m3_s2", mu_m3_s2)?;
    Ok(TAU * (a.powi(3) / mu).sqrt())
}

/// Speed from the vis-viva equation `v = √(μ (2/r − 1/a))`, m/s.
pub fn vis_viva_speed_m_s(radius_m: f64, semi_major_axis_m: f64, mu_m3_s2: f64) -> SimResult<f64> {
    let r = positive("radius_m", radius_m)?;
    let a = positive("semi_major_axis_m", semi_major_axis_m)?;
    let mu = positive("mu_m3_s2", mu_m3_s2)?;
    let v2 = mu * (2.0 / r - 1.0 / a);
    if v2 < 0.0 {
        return Err(orbital_simulation::SimulationError::invalid(
            "radius_m",
            "radius beyond apoapsis (r > 2a) is unreachable on this orbit",
        ));
    }
    Ok(v2.sqrt())
}

/// Circular orbital speed `√(μ/r)`, m/s.
pub fn circular_speed_m_s(radius_m: f64, mu_m3_s2: f64) -> SimResult<f64> {
    Ok((positive("mu_m3_s2", mu_m3_s2)? / positive("radius_m", radius_m)?).sqrt())
}

/// Specific orbital energy `v²/2 − μ/r`, J/kg.
pub fn specific_energy(state: &StateVector, mu_m3_s2: f64) -> f64 {
    0.5 * state.velocity_m_s.norm_squared() - mu_m3_s2 / state.position_m.norm()
}

/// Propagates an elliptic orbit analytically by `dt_s` seconds (positive or
/// negative) by advancing the mean anomaly: `M(t) = M₀ + n t`, `n = √(μ/a³)`.
pub fn propagate_kepler(state: &StateVector, mu_m3_s2: f64, dt_s: f64) -> SimResult<StateVector> {
    finite("dt_s", dt_s)?;
    let el = state_to_elements(state, mu_m3_s2)?;
    let n = (mu_m3_s2 / el.semi_major_axis_m.powi(3)).sqrt();
    let m0 = true_to_mean(el.true_anomaly_rad, el.eccentricity)?;
    let m = (m0 + n * dt_s).rem_euclid(TAU);
    let nu = mean_to_true(m, el.eccentricity)?;
    elements_to_state(
        &KeplerianElements {
            true_anomaly_rad: nu,
            ..el
        },
        mu_m3_s2,
    )
}

#[cfg(test)]
mod tests {
    use nalgebra::Vector3;

    use super::*;
    use crate::bodies::EARTH;

    const MU: f64 = EARTH.mu_m3_s2;

    #[test]
    fn geostationary_period_is_one_sidereal_day() {
        // A circular orbit of radius 42 164.17 km has a period of one sidereal
        // day (86 164.09 s) — the definition of the geostationary radius.
        let t = orbital_period_s(42_164_170.0, MU).unwrap();
        assert!((t - 86_164.09).abs() < 1.0, "period {t}");
    }

    #[test]
    fn vis_viva_reduces_to_circular_speed() {
        let r = 7_000_000.0;
        assert!(
            (vis_viva_speed_m_s(r, r, MU).unwrap() - circular_speed_m_s(r, MU).unwrap()).abs()
                < 1e-9
        );
        assert!(vis_viva_speed_m_s(3.0 * r, r, MU).is_err());
        assert!(orbital_period_s(-1.0, MU).is_err());
    }

    #[test]
    fn kepler_propagation_returns_after_one_period_and_conserves_energy() {
        let el = KeplerianElements {
            semi_major_axis_m: 9_000_000.0,
            eccentricity: 0.2,
            inclination_rad: 0.9,
            raan_rad: 0.3,
            arg_periapsis_rad: 1.2,
            true_anomaly_rad: 0.4,
        };
        let s0 = elements_to_state(&el, MU).unwrap();
        let period = orbital_period_s(el.semi_major_axis_m, MU).unwrap();
        let s1 = propagate_kepler(&s0, MU, period).unwrap();
        assert!(
            (s1.position_m - s0.position_m).norm() < 1e-3,
            "returned within 1 mm"
        );
        let half = propagate_kepler(&s0, MU, 0.5 * period).unwrap();
        let e0 = specific_energy(&s0, MU);
        assert!(((specific_energy(&half, MU) - e0) / e0).abs() < 1e-12);
        let back = propagate_kepler(&half, MU, -0.5 * period).unwrap();
        assert!((back.position_m - s0.position_m).norm() < 1e-3);
        let _ = Vector3::<f64>::zeros();
    }
}
