//! Orbit transfers.

use std::f64::consts::PI;

use serde::Serialize;

use orbital_simulation::SimResult;
use orbital_simulation::validate::positive;

/// A two-impulse Hohmann transfer between coplanar circular orbits.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct HohmannTransfer {
    /// Semi-major axis of the transfer ellipse, m.
    pub transfer_semi_major_axis_m: f64,
    /// First burn (departure), m/s.
    pub dv1_m_s: f64,
    /// Second burn (arrival), m/s.
    pub dv2_m_s: f64,
    /// Total Δv, m/s.
    pub total_dv_m_s: f64,
    /// Time of flight (half the transfer-orbit period), s.
    pub transfer_time_s: f64,
}

/// Computes a Hohmann transfer from a circular orbit of radius `r1_m` to one
/// of radius `r2_m` (either direction) about a body with parameter `mu_m3_s2`.
///
/// Impulsive burns, coplanar circular orbits, two-body dynamics.
pub fn hohmann_transfer(r1_m: f64, r2_m: f64, mu_m3_s2: f64) -> SimResult<HohmannTransfer> {
    let r1 = positive("r1_m", r1_m)?;
    let r2 = positive("r2_m", r2_m)?;
    let mu = positive("mu_m3_s2", mu_m3_s2)?;
    let a_t = 0.5 * (r1 + r2);
    let v1 = (mu / r1).sqrt();
    let v2 = (mu / r2).sqrt();
    let v_depart = (mu * (2.0 / r1 - 1.0 / a_t)).sqrt();
    let v_arrive = (mu * (2.0 / r2 - 1.0 / a_t)).sqrt();
    let dv1 = (v_depart - v1).abs();
    let dv2 = (v2 - v_arrive).abs();
    Ok(HohmannTransfer {
        transfer_semi_major_axis_m: a_t,
        dv1_m_s: dv1,
        dv2_m_s: dv2,
        total_dv_m_s: dv1 + dv2,
        transfer_time_s: PI * (a_t.powi(3) / mu).sqrt(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bodies::EARTH;
    use crate::two_body::{orbital_period_s, vis_viva_speed_m_s};

    const MU: f64 = EARTH.mu_m3_s2;

    #[test]
    fn leo_to_geo_matches_independent_vis_viva_computation() {
        let r1 = EARTH.equatorial_radius_m + 300_000.0;
        let r2 = 42_164_137.0;
        let t = hohmann_transfer(r1, r2, MU).unwrap();
        let a_t = 0.5 * (r1 + r2);
        let dv1 =
            vis_viva_speed_m_s(r1, a_t, MU).unwrap() - vis_viva_speed_m_s(r1, r1, MU).unwrap();
        let dv2 =
            vis_viva_speed_m_s(r2, r2, MU).unwrap() - vis_viva_speed_m_s(r2, a_t, MU).unwrap();
        assert!((t.dv1_m_s - dv1).abs() < 1e-9);
        assert!((t.dv2_m_s - dv2).abs() < 1e-9);
        // The commonly quoted LEO-to-GEO Hohmann budget is about 3.9 km/s.
        assert!(
            (3_850.0..3_950.0).contains(&t.total_dv_m_s),
            "total {}",
            t.total_dv_m_s
        );
        assert!((t.transfer_time_s - 0.5 * orbital_period_s(a_t, MU).unwrap()).abs() < 1e-6);
        // Roughly five and a quarter hours.
        assert!((18_000.0..20_000.0).contains(&t.transfer_time_s));
    }

    #[test]
    fn symmetric_and_degenerate_cases() {
        let up = hohmann_transfer(7e6, 9e6, MU).unwrap();
        let down = hohmann_transfer(9e6, 7e6, MU).unwrap();
        assert!((up.total_dv_m_s - down.total_dv_m_s).abs() < 1e-9);
        assert!((up.dv1_m_s - down.dv2_m_s).abs() < 1e-9);
        let same = hohmann_transfer(7e6, 7e6, MU).unwrap();
        assert!(same.total_dv_m_s.abs() < 1e-9);
        assert!(hohmann_transfer(0.0, 7e6, MU).is_err());
        assert!(hohmann_transfer(7e6, f64::NAN, MU).is_err());
    }
}
