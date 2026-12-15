//! Model cards for the orbital mechanics models.

use orbital_simulation::{CERTIFICATION_NOTICE, ModelCard, QuantitySpec, ValidationStatus};

const BATE: &str =
    "Bate, R. R., Mueller, D. D. & White, J. E., Fundamentals of Astrodynamics, Dover.";
const CURTIS: &str =
    "Curtis, H. D., Orbital Mechanics for Engineering Students, Butterworth-Heinemann.";
const VALLADO: &str =
    "Vallado, D. A., Fundamentals of Astrodynamics and Applications, Microcosm Press.";

/// Model cards for every model in this crate.
pub fn model_cards() -> Vec<ModelCard> {
    vec![
        ModelCard {
            id: "orbital.element_conversion",
            name: "Keplerian elements and state vectors",
            version: "1.0.0",
            domain: "Orbital mechanics",
            summary: "Converts between classical orbital elements and inertial position and velocity for elliptic orbits.",
            inputs: vec![
                QuantitySpec::new("semi_major_axis_m", "a", "m", "Semi-major axis.")
                    .with_range(1.0, 1.0e12),
                QuantitySpec::new(
                    "eccentricity",
                    "e",
                    "1",
                    "Eccentricity (elliptic orbits only).",
                )
                .with_range(0.0, 0.999_999),
                QuantitySpec::new("inclination_rad", "i", "rad", "Inclination.")
                    .with_range(0.0, std::f64::consts::PI),
                QuantitySpec::new(
                    "raan_rad",
                    "Ω",
                    "rad",
                    "Right ascension of the ascending node.",
                ),
                QuantitySpec::new("arg_periapsis_rad", "ω", "rad", "Argument of periapsis."),
                QuantitySpec::new("true_anomaly_rad", "ν", "rad", "True anomaly."),
                QuantitySpec::new(
                    "mu_m3_s2",
                    "μ",
                    "m^3/s^2",
                    "Gravitational parameter of the central body.",
                ),
            ],
            outputs: vec![
                QuantitySpec::new("position_m", "r", "m", "Inertial position."),
                QuantitySpec::new("velocity_m_s", "v", "m/s", "Inertial velocity."),
            ],
            assumptions: vec![
                "Two-body motion about a point mass.",
                "Circular orbits (e < 1e-10): ω = 0 and ν is the argument of latitude.",
                "Equatorial orbits (sin i < 1e-10): Ω = 0 and the node line is the x-axis.",
            ],
            mathematical_model: "Perifocal position r = p/(1 + e cos ν)[cos ν, sin ν, 0], velocity √(μ/p)[−sin ν, e + cos ν, 0], rotated by R3(−Ω) R1(−i) R3(−ω); the inverse uses the angular momentum, node and eccentricity vectors.",
            numerical_method: "Closed-form evaluation; angles from atan2 for full-quadrant robustness.",
            error_estimate: "Round-trip errors at the 1e-9 relative level (double precision), verified by property tests.",
            validation_status: ValidationStatus::VerifiedAnalytic,
            validation_evidence: vec![
                "elements::tests::elements_round_trip (property test)",
                "elements::tests::singular_orbits_round_trip_through_state",
                "elements::tests::angular_momentum_matches_semi_latus_rectum (property test)",
                "elements::tests::circular_equatorial_orbit_has_circular_speed",
            ],
            limitations: vec![
                "Parabolic and hyperbolic trajectories are rejected.",
                "Elements are osculating, not mean elements.",
            ],
            references: vec![BATE, CURTIS, VALLADO],
            certification_notice: CERTIFICATION_NOTICE,
        },
        ModelCard {
            id: "orbital.kepler_equation",
            name: "Kepler's equation solver",
            version: "1.0.0",
            domain: "Orbital mechanics",
            summary: "Solves M = E − e sin E for the eccentric anomaly and converts between mean, eccentric and true anomalies.",
            inputs: vec![
                QuantitySpec::new("mean_anomaly_rad", "M", "rad", "Mean anomaly."),
                QuantitySpec::new("eccentricity", "e", "1", "Eccentricity.")
                    .with_range(0.0, 0.999_999),
            ],
            outputs: vec![QuantitySpec::new(
                "eccentric_anomaly_rad",
                "E",
                "rad",
                "Eccentric anomaly in [0, 2π).",
            )],
            assumptions: vec!["Elliptic orbit."],
            mathematical_model: "M = E − e sin E; tan(ν/2) = √((1+e)/(1−e)) tan(E/2).",
            numerical_method: "Newton iteration on M reduced to [0, π] by symmetry, Danby start E0 = M + 0.85e, at most 50 iterations.",
            error_estimate: "Residual |E − e sin E − M| below 1e-12 rad over 0 ≤ e < 0.999 (property test).",
            validation_status: ValidationStatus::VerifiedAnalytic,
            validation_evidence: vec![
                "kepler::tests::kepler_residual_is_tiny (property test)",
                "kepler::tests::anomaly_round_trips (property test)",
            ],
            limitations: vec!["Convergence slows as e approaches 1; e >= 1 is rejected."],
            references: vec![
                VALLADO,
                "Danby, J. M. A., Fundamentals of Celestial Mechanics, Willmann-Bell.",
            ],
            certification_notice: CERTIFICATION_NOTICE,
        },
        ModelCard {
            id: "orbital.hohmann_transfer",
            name: "Hohmann transfer",
            version: "1.0.0",
            domain: "Mission design",
            summary: "Velocity changes and time of flight for a two-impulse transfer between coplanar circular orbits.",
            inputs: vec![
                QuantitySpec::new("r1_m", "r1", "m", "Radius of the initial circular orbit."),
                QuantitySpec::new("r2_m", "r2", "m", "Radius of the final circular orbit."),
                QuantitySpec::new("mu_m3_s2", "μ", "m^3/s^2", "Gravitational parameter."),
            ],
            outputs: vec![
                QuantitySpec::new("dv1_m_s", "Δv1", "m/s", "Departure burn."),
                QuantitySpec::new("dv2_m_s", "Δv2", "m/s", "Arrival burn."),
                QuantitySpec::new("total_dv_m_s", "Δv", "m/s", "Total velocity change."),
                QuantitySpec::new("transfer_time_s", "t", "s", "Time of flight."),
            ],
            assumptions: vec![
                "Impulsive burns.",
                "Coplanar circular orbits.",
                "Two-body dynamics; no losses.",
            ],
            mathematical_model: "a_t = (r1 + r2)/2; Δv1 = |√(μ(2/r1 − 1/a_t)) − √(μ/r1)|; Δv2 = |√(μ/r2) − √(μ(2/r2 − 1/a_t))|; t = π√(a_t³/μ).",
            numerical_method: "Closed-form evaluation.",
            error_estimate: "Exact within the model; real transfers need finite-burn and plane-change corrections.",
            validation_status: ValidationStatus::VerifiedAnalytic,
            validation_evidence: vec![
                "transfers::tests::leo_to_geo_matches_independent_vis_viva_computation (about 3.9 km/s)",
                "transfers::tests::symmetric_and_degenerate_cases",
            ],
            limitations: vec![
                "No inclination change.",
                "Not optimal for radius ratios above about 11.94 (bi-elliptic transfers can be cheaper).",
            ],
            references: vec![CURTIS, VALLADO],
            certification_notice: CERTIFICATION_NOTICE,
        },
        ModelCard {
            id: "orbital.numerical_propagation",
            name: "Numerical orbit propagation (two-body and J2)",
            version: "1.0.0",
            domain: "Flight dynamics",
            summary: "Integrates the equations of motion under point-mass gravity, optionally with the J2 oblateness term, and reports samples, energy drift and surface impact.",
            inputs: vec![
                QuantitySpec::new("initial", "r0, v0", "m, m/s", "Initial inertial state."),
                QuantitySpec::new("force_model", "-", "1", "two_body or two_body_j2."),
                QuantitySpec::new("duration_s", "T", "s", "Propagation span.")
                    .with_range(1e-3, 3.0e7),
                QuantitySpec::new(
                    "output_step_s",
                    "Δt",
                    "s",
                    "Output sample spacing (at most 20 000 samples).",
                ),
                QuantitySpec::new(
                    "integrator",
                    "-",
                    "1",
                    "RK4 with a step, or Dormand-Prince 5(4) with tolerances.",
                ),
            ],
            outputs: vec![
                QuantitySpec::new("samples", "r(t), v(t)", "m, m/s", "States at output times."),
                QuantitySpec::new(
                    "relative_energy_drift",
                    "δE/E",
                    "1",
                    "Drift of the conserved specific energy.",
                ),
                QuantitySpec::new(
                    "surface_impact_s",
                    "t_impact",
                    "s",
                    "First sample below the reference ellipsoid, if any.",
                ),
            ],
            assumptions: vec![
                "Inertial frame aligned with the body's spin axis; precession and nutation neglected.",
                "No drag, solar radiation pressure, third bodies or higher harmonics.",
            ],
            mathematical_model: "r'' = −μr/r³ + a_J2, a_J2 = −(3/2) J2 μ R²/r⁵ [x(1 − 5z²/r²), y(1 − 5z²/r²), z(3 − 5z²/r²)].",
            numerical_method: "RK4 (fixed step) or Dormand-Prince 5(4) (adaptive) from orbital-simulation.",
            error_estimate: "With rel_tol 1e-12, position agrees with the analytic Kepler solution to better than 1 m over five orbits and energy drift is below 1e-10.",
            validation_status: ValidationStatus::VerifiedAnalytic,
            validation_evidence: vec![
                "propagation::tests::numerical_two_body_agrees_with_kepler_and_conserves_invariants",
                "propagation::tests::j2_conserves_energy_and_drives_nodal_regression_at_the_analytic_rate (within 2 %)",
                "propagation::tests::rk4_two_body_is_accurate_with_small_steps",
                "propagation::tests::surface_impact_is_detected_and_samples_truncated",
            ],
            limitations: vec![
                "Not suitable for re-entry, low-altitude drag decay or long-term precision ephemerides.",
                "Surface impact is resolved only to one output step.",
            ],
            references: vec![VALLADO, CURTIS],
            certification_notice: CERTIFICATION_NOTICE,
        },
        ModelCard {
            id: "orbital.ground_track",
            name: "Ground track (GMST and WGS-84 geodetic)",
            version: "1.0.0",
            domain: "Flight dynamics",
            summary: "Latitude, longitude and altitude of a propagated Earth orbit using IAU-82 Greenwich mean sidereal time and the WGS-84 ellipsoid.",
            inputs: vec![
                QuantitySpec::new("request", "-", "-", "Propagation request about Earth."),
                QuantitySpec::new(
                    "epoch_jd_utc",
                    "JD",
                    "day",
                    "UTC Julian date of t = 0 (1901-2099).",
                ),
            ],
            outputs: vec![
                QuantitySpec::new("latitude_deg", "φ", "deg", "Geodetic latitude."),
                QuantitySpec::new("longitude_deg", "λ", "deg", "Longitude in [-180, 180)."),
                QuantitySpec::new("altitude_m", "h", "m", "Height above the WGS-84 ellipsoid."),
            ],
            assumptions: vec![
                "UT1 approximated by UTC (error under 0.9 s, about 0.004° of longitude).",
                "Rotation about the z-axis by GMST only; polar motion, precession and nutation neglected.",
            ],
            mathematical_model: "GMST(s) = 67310.54841 + (876600 h + 8640184.812866) T + 0.093104 T² − 6.2e-6 T³; r_ECEF = R3(GMST) r_ECI; geodetic latitude by fixed-point iteration on the ellipsoid.",
            numerical_method: "Closed form for GMST; latitude iteration to 1e-14 rad.",
            error_estimate: "Geodetic round trips agree to 1e-10 rad and 0.1 mm; GMST matches published values to 1e-5 degrees.",
            validation_status: ValidationStatus::VerifiedReference,
            validation_evidence: vec![
                "frames::tests::julian_dates (J2000.0 and Vallado Example 3-5)",
                "frames::tests::gmst_reference_values (J2000.0 and Vallado Example 3-5)",
                "frames::tests::wgs84_reference_points and bodies::tests::wgs84_derived_values",
                "frames::tests::geodetic_round_trip (property test)",
                "frames::tests::ground_track_of_an_inclined_leo",
            ],
            limitations: vec![
                "Earth only.",
                "Not suitable for precise pointing or geolocation.",
            ],
            references: vec![
                VALLADO,
                "NIMA TR8350.2, Department of Defense World Geodetic System 1984.",
            ],
            certification_notice: CERTIFICATION_NOTICE,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cards_are_complete() {
        for card in model_cards() {
            assert!(
                card.is_complete(),
                "{}: {:?}",
                card.id,
                card.completeness_issues()
            );
        }
    }
}
