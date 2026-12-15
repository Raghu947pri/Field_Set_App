//! Central bodies.
//!
//! Earth values are the WGS-84 defining constants (GM, equatorial radius,
//! flattening, rotation rate) with the EGM-96 second zonal harmonic J2.
//! Moon and Mars values are rounded published reference values (IAU/JPL) and
//! are adequate for educational mission analysis only.

use serde::Serialize;

/// Gravitational and shape parameters of a central body.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct CentralBody {
    /// Name.
    pub name: &'static str,
    /// Gravitational parameter GM, m³/s².
    pub mu_m3_s2: f64,
    /// Equatorial radius, m.
    pub equatorial_radius_m: f64,
    /// Second zonal harmonic J2 (dimensionless).
    pub j2: f64,
    /// Sidereal rotation rate, rad/s.
    pub rotation_rate_rad_s: f64,
    /// Flattening of the reference ellipsoid (dimensionless).
    pub flattening: f64,
}

/// Earth (WGS-84 defining constants; J2 from EGM-96).
pub const EARTH: CentralBody = CentralBody {
    name: "Earth",
    mu_m3_s2: 3.986_004_418e14,
    equatorial_radius_m: 6_378_137.0,
    j2: 1.082_626_68e-3,
    rotation_rate_rad_s: 7.292_115e-5,
    flattening: 1.0 / 298.257_223_563,
};

/// The Moon (approximate reference values).
pub const MOON: CentralBody = CentralBody {
    name: "Moon",
    mu_m3_s2: 4.902_800e12,
    equatorial_radius_m: 1_738_100.0,
    j2: 2.033e-4,
    rotation_rate_rad_s: 2.661_7e-6,
    flattening: 0.0012,
};

/// Mars (approximate reference values).
pub const MARS: CentralBody = CentralBody {
    name: "Mars",
    mu_m3_s2: 4.282_837e13,
    equatorial_radius_m: 3_396_190.0,
    j2: 1.960_45e-3,
    rotation_rate_rad_s: 7.088_218e-5,
    flattening: 0.005_89,
};

/// Looks a body up by name (case-insensitive).
pub fn by_name(name: &str) -> Option<CentralBody> {
    [EARTH, MOON, MARS]
        .into_iter()
        .find(|b| b.name.eq_ignore_ascii_case(name))
}

impl CentralBody {
    /// Eccentricity squared of the reference ellipsoid, `f (2 − f)`.
    pub fn ellipsoid_eccentricity_sq(&self) -> f64 {
        self.flattening * (2.0 - self.flattening)
    }

    /// Polar radius, m.
    pub fn polar_radius_m(&self) -> f64 {
        self.equatorial_radius_m * (1.0 - self.flattening)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wgs84_derived_values() {
        // WGS-84 semi-minor axis is 6 356 752.3142 m.
        assert!((EARTH.polar_radius_m() - 6_356_752.314_200).abs() < 1e-3);
        // WGS-84 first eccentricity squared is 6.694 379 990 14e-3.
        assert!((EARTH.ellipsoid_eccentricity_sq() - 6.694_379_990_14e-3).abs() < 1e-12);
        assert_eq!(by_name("mars").unwrap().name, "Mars");
        assert!(by_name("Pluto").is_none());
    }
}
