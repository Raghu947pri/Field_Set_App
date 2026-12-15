//! Unit conversions and angle wrapping.
//!
//! ORBITAL simulation code works in SI base units internally (m, s, kg, rad). These helpers are
//! used at the boundaries, for example when a user enters degrees or kilometres.

use std::f64::consts::{PI, TAU};

/// Metres in one kilometre.
pub const METRES_PER_KILOMETRE: f64 = 1_000.0;
/// Seconds in one mean solar day.
pub const SECONDS_PER_DAY: f64 = 86_400.0;
/// Seconds in one hour.
pub const SECONDS_PER_HOUR: f64 = 3_600.0;

/// Converts degrees to radians.
pub fn deg_to_rad(degrees: f64) -> f64 {
    degrees.to_radians()
}

/// Converts radians to degrees.
pub fn rad_to_deg(radians: f64) -> f64 {
    radians.to_degrees()
}

/// Converts kilometres to metres.
pub fn km_to_m(kilometres: f64) -> f64 {
    kilometres * METRES_PER_KILOMETRE
}

/// Converts metres to kilometres.
pub fn m_to_km(metres: f64) -> f64 {
    metres / METRES_PER_KILOMETRE
}

/// Wraps an angle into `[0, 2π)`.
pub fn wrap_two_pi(angle_rad: f64) -> f64 {
    let wrapped = angle_rad.rem_euclid(TAU);
    // `rem_euclid` can round up to exactly 2π for tiny negative inputs.
    if wrapped >= TAU { 0.0 } else { wrapped }
}

/// Wraps an angle into `[-π, π)`.
pub fn wrap_pi(angle_rad: f64) -> f64 {
    wrap_two_pi(angle_rad + PI) - PI
}

/// Wraps an angle in degrees into `[-180, 180)`.
pub fn wrap_degrees_180(angle_deg: f64) -> f64 {
    let wrapped = (angle_deg + 180.0).rem_euclid(360.0);
    let wrapped = if wrapped >= 360.0 { 0.0 } else { wrapped };
    wrapped - 180.0
}

/// Smallest signed difference `a − b` between two angles, wrapped into `[-π, π)`.
pub fn angle_difference(a_rad: f64, b_rad: f64) -> f64 {
    wrap_pi(a_rad - b_rad)
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn conversions_round_trip() {
        assert!((deg_to_rad(180.0) - PI).abs() < 1e-15);
        assert!((rad_to_deg(PI / 2.0) - 90.0).abs() < 1e-12);
        assert_eq!(km_to_m(6378.137), 6_378_137.0);
        assert_eq!(m_to_km(42_164_000.0), 42_164.0);
    }

    #[test]
    fn wrapping_edges() {
        assert_eq!(wrap_two_pi(TAU), 0.0);
        assert_eq!(wrap_two_pi(-1e-20), 0.0);
        assert!((wrap_two_pi(-PI / 2.0) - 1.5 * PI).abs() < 1e-15);
        assert!((wrap_pi(PI) + PI).abs() < 1e-15);
        assert_eq!(wrap_degrees_180(180.0), -180.0);
        assert!((wrap_degrees_180(190.0) + 170.0).abs() < 1e-12);
        assert!((angle_difference(0.1, TAU - 0.1) - 0.2).abs() < 1e-12);
    }

    proptest! {
        #[test]
        fn wrap_two_pi_is_in_range_and_congruent(angle in -1.0e4f64..1.0e4) {
            let w = wrap_two_pi(angle);
            prop_assert!((0.0..TAU).contains(&w));
            let k = ((angle - w) / TAU).round();
            prop_assert!((angle - w - k * TAU).abs() < 1e-9);
        }

        #[test]
        fn wrap_pi_is_in_range(angle in -1.0e4f64..1.0e4) {
            let w = wrap_pi(angle);
            prop_assert!((-PI..PI).contains(&w));
        }
    }
}
