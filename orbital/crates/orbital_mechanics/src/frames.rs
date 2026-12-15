//! Time scales and reference frames.
//!
//! * Julian dates from calendar dates (valid 1901–2099);
//! * Greenwich mean sidereal time with the IAU-82 expression;
//! * rotation from the inertial frame to the Earth-fixed frame about the
//!   z-axis by GMST (precession, nutation and polar motion neglected; UT1 is
//!   approximated by UTC, an error below 0.9 s, i.e. under 0.004° of longitude);
//! * geodetic latitude, longitude and height on an ellipsoid (WGS-84 for Earth);
//! * ground tracks.

use std::f64::consts::{FRAC_PI_2, TAU};

use nalgebra::Vector3;
use serde::Serialize;

use orbital_simulation::units::wrap_degrees_180;
use orbital_simulation::validate::finite_vector3;
use orbital_simulation::{SimResult, SimulationError};

use crate::bodies::{CentralBody, EARTH};
use crate::propagation::{PropagationRequest, propagate};

/// Julian date of the J2000.0 epoch (2000-01-01 12:00:00 TT).
pub const J2000_JD: f64 = 2_451_545.0;

/// Julian date of a UTC calendar date and time (Vallado, Algorithm 14),
/// valid from 1901 to 2099.
pub fn julian_date_utc(
    year: i32,
    month: u32,
    day: u32,
    hour: u32,
    minute: u32,
    second: f64,
) -> SimResult<f64> {
    if !(1901..=2099).contains(&year) {
        return Err(SimulationError::invalid(
            "year",
            "must be between 1901 and 2099",
        ));
    }
    let valid_date =
        chrono_like_days_in_month(year, month).is_some_and(|days| (1..=days).contains(&day));
    if !valid_date {
        return Err(SimulationError::invalid(
            "day",
            "is not a valid calendar date",
        ));
    }
    if hour > 23 || minute > 59 || !(0.0..61.0).contains(&second) {
        return Err(SimulationError::invalid(
            "time",
            "hour 0-23, minute 0-59, second 0-60.999",
        ));
    }
    let (y, m, d) = (f64::from(year), f64::from(month), f64::from(day));
    let jd = 367.0 * y - (7.0 * (y + ((m + 9.0) / 12.0).floor()) / 4.0).floor()
        + (275.0 * m / 9.0).floor()
        + d
        + 1_721_013.5
        + ((second / 60.0 + f64::from(minute)) / 60.0 + f64::from(hour)) / 24.0;
    Ok(jd)
}

fn chrono_like_days_in_month(year: i32, month: u32) -> Option<u32> {
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => Some(31),
        4 | 6 | 9 | 11 => Some(30),
        2 => Some(if leap { 29 } else { 28 }),
        _ => None,
    }
}

/// Greenwich mean sidereal time (IAU-82), radians in `[0, 2π)`.
pub fn gmst_rad(jd_ut1: f64) -> f64 {
    let t = (jd_ut1 - J2000_JD) / 36_525.0;
    let seconds = 67_310.548_41 + (876_600.0 * 3_600.0 + 8_640_184.812_866) * t + 0.093_104 * t * t
        - 6.2e-6 * t * t * t;
    (seconds.rem_euclid(86_400.0) / 86_400.0) * TAU
}

/// Rotates an inertial position into the Earth-fixed frame.
pub fn eci_to_ecef(r_eci: &Vector3<f64>, gmst_rad: f64) -> Vector3<f64> {
    let (s, c) = gmst_rad.sin_cos();
    Vector3::new(
        c * r_eci.x + s * r_eci.y,
        -s * r_eci.x + c * r_eci.y,
        r_eci.z,
    )
}

/// Rotates an Earth-fixed position into the inertial frame.
pub fn ecef_to_eci(r_ecef: &Vector3<f64>, gmst_rad: f64) -> Vector3<f64> {
    eci_to_ecef(r_ecef, -gmst_rad)
}

/// Geodetic coordinates.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Geodetic {
    /// Geodetic latitude, rad.
    pub latitude_rad: f64,
    /// Longitude, rad, in `[-π, π)`.
    pub longitude_rad: f64,
    /// Height above the ellipsoid, m.
    pub altitude_m: f64,
}

/// Converts body-fixed Cartesian coordinates to geodetic coordinates on the
/// body's reference ellipsoid by fixed-point iteration on the latitude.
pub fn ecef_to_geodetic(r: &Vector3<f64>, body: &CentralBody) -> SimResult<Geodetic> {
    finite_vector3("position_m", r)?;
    let a = body.equatorial_radius_m;
    let e2 = body.ellipsoid_eccentricity_sq();
    let p = r.x.hypot(r.y);
    let longitude = r.y.atan2(r.x);
    if p < 1e-9 * a {
        let latitude = if r.z >= 0.0 { FRAC_PI_2 } else { -FRAC_PI_2 };
        return Ok(Geodetic {
            latitude_rad: latitude,
            longitude_rad: 0.0,
            altitude_m: r.z.abs() - body.polar_radius_m(),
        });
    }
    let mut latitude = r.z.atan2(p * (1.0 - e2));
    for _ in 0..50 {
        let s = latitude.sin();
        let n = a / (1.0 - e2 * s * s).sqrt();
        let h = p / latitude.cos() - n;
        let next = r.z.atan2(p * (1.0 - e2 * n / (n + h)));
        let done = (next - latitude).abs() < 1e-14;
        latitude = next;
        if done {
            let s = latitude.sin();
            let n = a / (1.0 - e2 * s * s).sqrt();
            let altitude = if latitude.cos().abs() > 1e-6 {
                p / latitude.cos() - n
            } else {
                r.z.abs() / s.abs() - n * (1.0 - e2)
            };
            return Ok(Geodetic {
                latitude_rad: latitude,
                longitude_rad: longitude,
                altitude_m: altitude,
            });
        }
    }
    Err(SimulationError::NoConvergence {
        method: "geodetic latitude iteration",
        iterations: 50,
        residual: f64::NAN,
    })
}

/// WGS-84 geodetic coordinates of an Earth-fixed position.
pub fn ecef_to_geodetic_wgs84(r: &Vector3<f64>) -> SimResult<Geodetic> {
    ecef_to_geodetic(r, &EARTH)
}

/// Body-fixed Cartesian coordinates of a geodetic position.
pub fn geodetic_to_ecef(g: &Geodetic, body: &CentralBody) -> Vector3<f64> {
    let a = body.equatorial_radius_m;
    let e2 = body.ellipsoid_eccentricity_sq();
    let (sl, cl) = g.latitude_rad.sin_cos();
    let (so, co) = g.longitude_rad.sin_cos();
    let n = a / (1.0 - e2 * sl * sl).sqrt();
    Vector3::new(
        (n + g.altitude_m) * cl * co,
        (n + g.altitude_m) * cl * so,
        (n * (1.0 - e2) + g.altitude_m) * sl,
    )
}

/// One point of a ground track.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct GroundTrackPoint {
    /// Time since epoch, s.
    pub t_s: f64,
    /// Geodetic latitude, degrees.
    pub latitude_deg: f64,
    /// Longitude, degrees in `[-180, 180)`.
    pub longitude_deg: f64,
    /// Height above the WGS-84 ellipsoid, m.
    pub altitude_m: f64,
}

/// Propagates `request` (Earth only) and converts each sample to latitude,
/// longitude and altitude, with `epoch_jd_utc` the UTC Julian date of t = 0.
pub fn ground_track(
    request: &PropagationRequest,
    epoch_jd_utc: f64,
) -> SimResult<Vec<GroundTrackPoint>> {
    if request.body.name != EARTH.name {
        return Err(SimulationError::Unsupported(
            "ground tracks are only available for Earth (no rotation model for other bodies yet)"
                .into(),
        ));
    }
    if !epoch_jd_utc.is_finite() {
        return Err(SimulationError::invalid("epoch_jd_utc", "must be finite"));
    }
    let result = propagate(request)?;
    result
        .samples
        .iter()
        .map(|s| {
            let gmst = gmst_rad(epoch_jd_utc + s.t_s / 86_400.0);
            let g = ecef_to_geodetic_wgs84(&eci_to_ecef(&s.state.position_m, gmst))?;
            Ok(GroundTrackPoint {
                t_s: s.t_s,
                latitude_deg: g.latitude_rad.to_degrees(),
                longitude_deg: wrap_degrees_180(g.longitude_rad.to_degrees()),
                altitude_m: g.altitude_m,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;
    use crate::elements::{KeplerianElements, elements_to_state};
    use crate::propagation::{ForceModel, IntegratorChoice};
    use crate::two_body::orbital_period_s;

    #[test]
    fn julian_dates() {
        // J2000.0: 2000-01-01 12:00:00 is JD 2 451 545.0.
        assert_eq!(julian_date_utc(2000, 1, 1, 12, 0, 0.0).unwrap(), J2000_JD);
        // Vallado, Fundamentals of Astrodynamics and Applications, Example 3-5:
        // 1992 August 20, 12:14 UT1 is JD 2 448 855.009 722.
        assert!(
            (julian_date_utc(1992, 8, 20, 12, 14, 0.0).unwrap() - 2_448_855.009_722).abs() < 1e-6
        );
        assert!(julian_date_utc(2023, 2, 29, 0, 0, 0.0).is_err());
        assert!(julian_date_utc(2024, 2, 29, 0, 0, 0.0).is_ok());
        assert!(julian_date_utc(1850, 1, 1, 0, 0, 0.0).is_err());
        assert!(julian_date_utc(2024, 1, 1, 24, 0, 0.0).is_err());
    }

    #[test]
    fn gmst_reference_values() {
        // At J2000.0 the IAU-82 expression gives 67 310.548 41 s = 280.460 618 375°.
        assert!((gmst_rad(J2000_JD).to_degrees() - 280.460_618_375).abs() < 1e-9);
        // Vallado Example 3-5: GMST = 152.578 787 810° at 1992-08-20 12:14 UT1.
        let jd = julian_date_utc(1992, 8, 20, 12, 14, 0.0).unwrap();
        assert!(
            (gmst_rad(jd).to_degrees() - 152.578_787_810).abs() < 1e-5,
            "gmst {}",
            gmst_rad(jd).to_degrees()
        );
    }

    #[test]
    fn wgs84_reference_points() {
        let on_equator = ecef_to_geodetic_wgs84(&Vector3::new(6_378_137.0, 0.0, 0.0)).unwrap();
        assert!(on_equator.latitude_rad.abs() < 1e-12 && on_equator.altitude_m.abs() < 1e-6);
        let pole = ecef_to_geodetic_wgs84(&Vector3::new(0.0, 0.0, 6_356_752.314_200)).unwrap();
        assert!((pole.latitude_rad - FRAC_PI_2).abs() < 1e-12 && pole.altitude_m.abs() < 1e-3);
    }

    #[test]
    fn rotation_round_trip() {
        let r = Vector3::new(1.0e7, -2.0e6, 3.0e6);
        let back = ecef_to_eci(&eci_to_ecef(&r, 1.234), 1.234);
        assert!((back - r).norm() < 1e-6);
    }

    #[test]
    fn ground_track_of_an_inclined_leo() {
        let el = KeplerianElements {
            semi_major_axis_m: EARTH.equatorial_radius_m + 420_000.0,
            eccentricity: 0.0,
            inclination_rad: 51.6_f64.to_radians(),
            raan_rad: 0.0,
            arg_periapsis_rad: 0.0,
            true_anomaly_rad: 0.0,
        };
        let s0 = elements_to_state(&el, EARTH.mu_m3_s2).unwrap();
        let period = orbital_period_s(el.semi_major_axis_m, EARTH.mu_m3_s2).unwrap();
        let req = PropagationRequest {
            initial: s0,
            body: EARTH,
            force_model: ForceModel::TwoBody,
            integrator: IntegratorChoice::DormandPrince45 {
                rel_tol: 1e-10,
                abs_tol: 1e-4,
            },
            duration_s: period,
            output_step_s: 30.0,
        };
        let epoch = julian_date_utc(2026, 12, 15, 0, 0, 0.0).unwrap();
        let track = ground_track(&req, epoch).unwrap();
        let max_lat = track
            .iter()
            .map(|p| p.latitude_deg)
            .fold(f64::MIN, f64::max);
        let min_lat = track
            .iter()
            .map(|p| p.latitude_deg)
            .fold(f64::MAX, f64::min);
        // Geodetic latitude peaks slightly above the 51.6° inclination.
        assert!((51.55..52.0).contains(&max_lat), "max latitude {max_lat}");
        assert!((-52.0..-51.55).contains(&min_lat), "min latitude {min_lat}");
        // After one orbit the track has shifted west by Earth's rotation during the period.
        let first = track.first().unwrap();
        let last = track.last().unwrap();
        let shift = wrap_degrees_180(last.longitude_deg - first.longitude_deg);
        let expected = -(EARTH.rotation_rate_rad_s * period).to_degrees();
        assert!(
            (shift - expected).abs() < 0.5,
            "shift {shift}, expected {expected}"
        );
        assert!(
            track
                .iter()
                .all(|p| (p.altitude_m - 420_000.0).abs() < 30_000.0)
        );
        let moon_req = PropagationRequest {
            body: crate::bodies::MOON,
            ..req
        };
        assert!(ground_track(&moon_req, epoch).is_err());
    }

    proptest! {
        #[test]
        fn geodetic_round_trip(lat in -89.9f64..89.9, lon in -179.9f64..179.9, h in 0.0f64..4.0e7) {
            let g = Geodetic { latitude_rad: lat.to_radians(), longitude_rad: lon.to_radians(), altitude_m: h };
            let back = ecef_to_geodetic(&geodetic_to_ecef(&g, &EARTH), &EARTH).unwrap();
            prop_assert!((back.latitude_rad - g.latitude_rad).abs() < 1e-10);
            prop_assert!((back.longitude_rad - g.longitude_rad).abs() < 1e-12);
            prop_assert!((back.altitude_m - h).abs() < 1e-4);
        }
    }
}
