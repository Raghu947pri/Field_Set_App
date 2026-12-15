//! Keplerian elements and Cartesian state vectors.
//!
//! **Singular-orbit convention.** For circular orbits (e < 1e-10) the argument
//! of periapsis is set to 0 and the "true anomaly" is the argument of latitude
//! (angle from the ascending node). For equatorial orbits (sin i < 1e-10) the
//! RAAN is set to 0 and the node line is taken along the x-axis, so the
//! argument of periapsis becomes the longitude of periapsis. For circular
//! equatorial orbits the "true anomaly" is the true longitude. With these
//! conventions `elements_to_state(state_to_elements(s)) == s` holds for every
//! elliptic state, including the singular ones (verified in the tests).

use nalgebra::{Matrix3, Vector3};
use serde::{Deserialize, Serialize};

use orbital_simulation::units::wrap_two_pi;
use orbital_simulation::validate::{finite, finite_vector3, in_range, positive};
use orbital_simulation::{SimResult, SimulationError};

/// Eccentricity below which an orbit is treated as circular.
pub const CIRCULAR_EPS: f64 = 1e-10;
/// `sin i` below which an orbit is treated as equatorial.
pub const EQUATORIAL_EPS: f64 = 1e-10;

/// Classical orbital elements of an elliptic orbit.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct KeplerianElements {
    /// Semi-major axis, m.
    pub semi_major_axis_m: f64,
    /// Eccentricity, 0 ≤ e < 1.
    pub eccentricity: f64,
    /// Inclination, rad, 0 ≤ i ≤ π.
    pub inclination_rad: f64,
    /// Right ascension of the ascending node, rad.
    pub raan_rad: f64,
    /// Argument of periapsis, rad.
    pub arg_periapsis_rad: f64,
    /// True anomaly, rad.
    pub true_anomaly_rad: f64,
}

/// Cartesian position and velocity in the body-centred inertial frame.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct StateVector {
    /// Position, m.
    #[serde(with = "orbital_simulation::serde_vector3")]
    pub position_m: Vector3<f64>,
    /// Velocity, m/s.
    #[serde(with = "orbital_simulation::serde_vector3")]
    pub velocity_m_s: Vector3<f64>,
}

impl KeplerianElements {
    /// Validates the elements (elliptic orbit, physical ranges).
    pub fn validate(&self) -> SimResult<()> {
        positive("semi_major_axis_m", self.semi_major_axis_m)?;
        let e = self.eccentricity;
        if !(e.is_finite() && (0.0..1.0).contains(&e)) {
            return Err(SimulationError::invalid(
                "eccentricity",
                format!("must satisfy 0 <= e < 1, got {e}"),
            ));
        }
        in_range(
            "inclination_rad",
            self.inclination_rad,
            0.0,
            std::f64::consts::PI,
        )?;
        finite("raan_rad", self.raan_rad)?;
        finite("arg_periapsis_rad", self.arg_periapsis_rad)?;
        finite("true_anomaly_rad", self.true_anomaly_rad)?;
        Ok(())
    }

    /// Semi-latus rectum `p = a (1 − e²)`, m.
    pub fn semi_latus_rectum_m(&self) -> f64 {
        self.semi_major_axis_m * (1.0 - self.eccentricity * self.eccentricity)
    }

    /// Periapsis radius, m.
    pub fn periapsis_radius_m(&self) -> f64 {
        self.semi_major_axis_m * (1.0 - self.eccentricity)
    }

    /// Apoapsis radius, m.
    pub fn apoapsis_radius_m(&self) -> f64 {
        self.semi_major_axis_m * (1.0 + self.eccentricity)
    }
}

/// Rotation from the perifocal (PQW) frame to the inertial frame:
/// `R3(−Ω) · R1(−i) · R3(−ω)`.
pub fn perifocal_to_inertial(raan: f64, inclination: f64, arg_periapsis: f64) -> Matrix3<f64> {
    let (so, co) = raan.sin_cos();
    let (si, ci) = inclination.sin_cos();
    let (sw, cw) = arg_periapsis.sin_cos();
    Matrix3::new(
        co * cw - so * sw * ci,
        -co * sw - so * cw * ci,
        so * si,
        so * cw + co * sw * ci,
        -so * sw + co * cw * ci,
        -co * si,
        sw * si,
        cw * si,
        ci,
    )
}

/// Converts elements to a state vector.
pub fn elements_to_state(elements: &KeplerianElements, mu_m3_s2: f64) -> SimResult<StateVector> {
    elements.validate()?;
    positive("mu_m3_s2", mu_m3_s2)?;
    let e = elements.eccentricity;
    let p = elements.semi_latus_rectum_m();
    let (sn, cn) = elements.true_anomaly_rad.sin_cos();
    let r = p / (1.0 + e * cn);
    let r_pqw = Vector3::new(r * cn, r * sn, 0.0);
    let v_pqw = Vector3::new(-sn, e + cn, 0.0) * (mu_m3_s2 / p).sqrt();
    let rot = perifocal_to_inertial(
        elements.raan_rad,
        elements.inclination_rad,
        elements.arg_periapsis_rad,
    );
    Ok(StateVector {
        position_m: rot * r_pqw,
        velocity_m_s: rot * v_pqw,
    })
}

/// Converts a state vector to elements (elliptic orbits only).
pub fn state_to_elements(state: &StateVector, mu_m3_s2: f64) -> SimResult<KeplerianElements> {
    positive("mu_m3_s2", mu_m3_s2)?;
    finite_vector3("position_m", &state.position_m)?;
    finite_vector3("velocity_m_s", &state.velocity_m_s)?;
    let r_vec = state.position_m;
    let v_vec = state.velocity_m_s;
    let r = r_vec.norm();
    if r <= 0.0 {
        return Err(SimulationError::invalid(
            "position_m",
            "must not be the origin",
        ));
    }
    let h_vec = r_vec.cross(&v_vec);
    let h = h_vec.norm();
    if h <= 1e-12 * r * v_vec.norm().max(1.0) {
        return Err(SimulationError::invalid(
            "velocity_m_s",
            "rectilinear (zero angular momentum) trajectories are not supported",
        ));
    }
    let v2 = v_vec.norm_squared();
    let energy = 0.5 * v2 - mu_m3_s2 / r;
    if energy >= 0.0 {
        return Err(SimulationError::Unsupported(
            "the state is on a parabolic or hyperbolic trajectory; only elliptic orbits are supported".into(),
        ));
    }
    let a = -mu_m3_s2 / (2.0 * energy);
    let e_vec = ((v2 - mu_m3_s2 / r) * r_vec - r_vec.dot(&v_vec) * v_vec) / mu_m3_s2;
    let e = e_vec.norm();
    let h_hat = h_vec / h;
    let inclination = h_hat.z.clamp(-1.0, 1.0).acos();

    let node = Vector3::new(-h_vec.y, h_vec.x, 0.0);
    let node_hat = if node.norm() > EQUATORIAL_EPS * h {
        node / node.norm()
    } else {
        Vector3::x()
    };
    let raan = wrap_two_pi(node_hat.y.atan2(node_hat.x));
    let e_ref = if e > CIRCULAR_EPS {
        e_vec / e
    } else {
        node_hat
    };
    let arg_periapsis = wrap_two_pi(
        node_hat
            .cross(&e_ref)
            .dot(&h_hat)
            .atan2(node_hat.dot(&e_ref)),
    );
    let r_hat = r_vec / r;
    let true_anomaly = wrap_two_pi(e_ref.cross(&r_hat).dot(&h_hat).atan2(e_ref.dot(&r_hat)));

    Ok(KeplerianElements {
        semi_major_axis_m: a,
        eccentricity: if e > CIRCULAR_EPS { e } else { 0.0 },
        inclination_rad: inclination,
        raan_rad: raan,
        arg_periapsis_rad: arg_periapsis,
        true_anomaly_rad: true_anomaly,
    })
}

#[cfg(test)]
mod tests {
    use std::f64::consts::{FRAC_PI_2, PI};

    use proptest::prelude::*;

    use super::*;
    use crate::bodies::EARTH;

    const MU: f64 = EARTH.mu_m3_s2;

    fn assert_state_close(a: &StateVector, b: &StateVector) {
        let dr = (a.position_m - b.position_m).norm();
        let dv = (a.velocity_m_s - b.velocity_m_s).norm();
        assert!(
            dr < 1e-6 * a.position_m.norm(),
            "position differs by {dr} m"
        );
        assert!(
            dv < 1e-6 * a.velocity_m_s.norm(),
            "velocity differs by {dv} m/s"
        );
    }

    #[test]
    fn circular_equatorial_orbit_has_circular_speed() {
        let el = KeplerianElements {
            semi_major_axis_m: 7_000_000.0,
            eccentricity: 0.0,
            inclination_rad: 0.0,
            raan_rad: 0.0,
            arg_periapsis_rad: 0.0,
            true_anomaly_rad: 0.0,
        };
        let s = elements_to_state(&el, MU).unwrap();
        assert!((s.position_m - Vector3::new(7_000_000.0, 0.0, 0.0)).norm() < 1e-6);
        let expected = (MU / 7_000_000.0).sqrt();
        assert!((s.velocity_m_s - Vector3::new(0.0, expected, 0.0)).norm() < 1e-9);
    }

    #[test]
    fn polar_orbit_geometry() {
        let el = KeplerianElements {
            semi_major_axis_m: 7_000_000.0,
            eccentricity: 0.0,
            inclination_rad: FRAC_PI_2,
            raan_rad: 0.0,
            arg_periapsis_rad: 0.0,
            true_anomaly_rad: FRAC_PI_2,
        };
        let s = elements_to_state(&el, MU).unwrap();
        // A quarter orbit after the ascending node on a polar orbit is over the pole.
        assert!(s.position_m.x.abs() < 1e-6 && s.position_m.y.abs() < 1e-6);
        assert!((s.position_m.z - 7_000_000.0).abs() < 1e-6);
    }

    #[test]
    fn singular_orbits_round_trip_through_state() {
        let cases = [
            (0.0, 0.0),   // circular equatorial
            (0.0, 0.9),   // circular inclined
            (0.3, 0.0),   // elliptic equatorial
            (0.3, PI),    // elliptic retrograde equatorial
            (0.0, PI),    // circular retrograde equatorial
            (1e-12, 0.5), // effectively circular
        ];
        for (e, i) in cases {
            let el = KeplerianElements {
                semi_major_axis_m: 8_000_000.0,
                eccentricity: e,
                inclination_rad: i,
                raan_rad: 0.7,
                arg_periapsis_rad: 1.1,
                true_anomaly_rad: 2.3,
            };
            let s = elements_to_state(&el, MU).unwrap();
            let back = elements_to_state(&state_to_elements(&s, MU).unwrap(), MU).unwrap();
            assert_state_close(&s, &back);
        }
    }

    #[test]
    fn rejects_invalid_inputs_and_unbound_states() {
        let mut el = KeplerianElements {
            semi_major_axis_m: 7e6,
            eccentricity: 1.0,
            inclination_rad: 0.1,
            raan_rad: 0.0,
            arg_periapsis_rad: 0.0,
            true_anomaly_rad: 0.0,
        };
        assert!(elements_to_state(&el, MU).is_err());
        el.eccentricity = 0.1;
        el.inclination_rad = 4.0;
        assert!(elements_to_state(&el, MU).is_err());
        let escape = StateVector {
            position_m: Vector3::new(7e6, 0.0, 0.0),
            velocity_m_s: Vector3::new(0.0, 12_000.0, 0.0),
        };
        assert!(matches!(
            state_to_elements(&escape, MU),
            Err(SimulationError::Unsupported(_))
        ));
        let radial = StateVector {
            position_m: Vector3::new(7e6, 0.0, 0.0),
            velocity_m_s: Vector3::new(100.0, 0.0, 0.0),
        };
        assert!(state_to_elements(&radial, MU).is_err());
    }

    proptest! {
        #[test]
        fn elements_round_trip(
            a in 6.6e6f64..4.5e7,
            e in 1e-3f64..0.9,
            i in 0.01f64..(PI - 0.01),
            raan in 0.0f64..std::f64::consts::TAU,
            argp in 0.0f64..std::f64::consts::TAU,
            nu in 0.0f64..std::f64::consts::TAU,
        ) {
            let el = KeplerianElements { semi_major_axis_m: a, eccentricity: e, inclination_rad: i, raan_rad: raan, arg_periapsis_rad: argp, true_anomaly_rad: nu };
            let back = state_to_elements(&elements_to_state(&el, MU).unwrap(), MU).unwrap();
            let ang = |x: f64, y: f64| ((x - y + PI).rem_euclid(2.0 * PI) - PI).abs();
            prop_assert!((back.semi_major_axis_m - a).abs() < 1e-6 * a);
            prop_assert!((back.eccentricity - e).abs() < 1e-9);
            prop_assert!((back.inclination_rad - i).abs() < 1e-9);
            prop_assert!(ang(back.raan_rad, raan) < 1e-8);
            prop_assert!(ang(back.arg_periapsis_rad, argp) < 1e-6);
            prop_assert!(ang(back.true_anomaly_rad, nu) < 1e-6);
        }

        #[test]
        fn angular_momentum_matches_semi_latus_rectum(a in 6.6e6f64..4e7, e in 0.0f64..0.9, nu in 0.0f64..std::f64::consts::TAU) {
            let el = KeplerianElements { semi_major_axis_m: a, eccentricity: e, inclination_rad: 0.5, raan_rad: 1.0, arg_periapsis_rad: 2.0, true_anomaly_rad: nu };
            let s = elements_to_state(&el, MU).unwrap();
            let h = s.position_m.cross(&s.velocity_m_s).norm();
            prop_assert!((h - (MU * el.semi_latus_rectum_m()).sqrt()).abs() < 1e-9 * h);
        }
    }
}
