//! Astronomical datasets: orbital elements, physical properties and
//! presentation metadata for every simulated body.
//!
//! Planetary elements are the J2000 values of JPL's "Keplerian Elements for
//! Approximate Positions of the Major Planets" (E. M. Standish), converted to
//! the classical set (a, e, i, Ω, ω, M₀). Rotation poles are IAU WGCCRE
//! right ascension / declination values. Physical data follows the NASA
//! planetary fact sheets.

/// Kilometres per astronomical unit.
pub const AU_KM: f64 = 149_597_870.7;
/// Julian date of the J2000.0 epoch (2000-01-01 12:00 TT).
pub const J2000_JD: f64 = 2_451_545.0;
/// Seconds per day.
pub const SECONDS_PER_DAY: f64 = 86_400.0;
/// Mean obliquity of the ecliptic at J2000 (degrees).
pub const OBLIQUITY_J2000_DEG: f64 = 23.439_281_1;
/// Speed of light in km/s.
pub const SPEED_OF_LIGHT_KM_S: f64 = 299_792.458;
/// Converts AU/day into km/s.
pub const AU_PER_DAY_TO_KM_S: f64 = AU_KM / SECONDS_PER_DAY;

/// Identifier of every simulated body. The discriminant doubles as an index
/// into [`BODIES`] and into per-body state arrays.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum BodyId {
    Sun,
    Mercury,
    Venus,
    Earth,
    Moon,
    Mars,
    Jupiter,
    Saturn,
    Uranus,
    Neptune,
}

/// Number of simulated bodies.
pub const BODY_COUNT: usize = 10;

impl BodyId {
    /// All bodies in display order (the Moon follows its parent).
    pub const ALL: [BodyId; BODY_COUNT] = [
        BodyId::Sun,
        BodyId::Mercury,
        BodyId::Venus,
        BodyId::Earth,
        BodyId::Moon,
        BodyId::Mars,
        BodyId::Jupiter,
        BodyId::Saturn,
        BodyId::Uranus,
        BodyId::Neptune,
    ];

    /// Bodies bound to the number keys `1`–`9` (Sun through Neptune).
    pub const HOTKEY_ORDER: [BodyId; 9] = [
        BodyId::Sun,
        BodyId::Mercury,
        BodyId::Venus,
        BodyId::Earth,
        BodyId::Mars,
        BodyId::Jupiter,
        BodyId::Saturn,
        BodyId::Uranus,
        BodyId::Neptune,
    ];

    pub const fn index(self) -> usize {
        self as usize
    }

    pub fn data(self) -> &'static BodyData {
        &BODIES[self.index()]
    }

    pub fn name(self) -> &'static str {
        self.data().name
    }

    /// The number key (1–9) that focuses this body, if any.
    pub fn hotkey(self) -> Option<usize> {
        Self::HOTKEY_ORDER.iter().position(|&b| b == self).map(|i| i + 1)
    }
}

/// Broad physical category of a body.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BodyKind {
    Star,
    Terrestrial,
    GasGiant,
    IceGiant,
    Satellite,
}

/// Classical Keplerian orbital elements at the J2000 epoch, referred to the
/// mean ecliptic and equinox of J2000 (heliocentric for planets,
/// geocentric for the Moon).
#[derive(Clone, Copy, Debug)]
pub struct OrbitalElements {
    /// Semi-major axis `a` (AU).
    pub semi_major_axis_au: f64,
    /// Eccentricity `e`.
    pub eccentricity: f64,
    /// Inclination `i` to the ecliptic (degrees).
    pub inclination_deg: f64,
    /// Longitude of the ascending node `Ω` (degrees).
    pub ascending_node_deg: f64,
    /// Argument of periapsis `ω` (degrees).
    pub arg_periapsis_deg: f64,
    /// Mean anomaly `M₀` at J2000 (degrees).
    pub mean_anomaly_deg: f64,
    /// Period over which the mean anomaly advances 360° (days). Equal to the
    /// sidereal period for planets; the anomalistic month for the Moon.
    pub anomalistic_period_days: f64,
    /// Secular drift of `Ω` (degrees per day). Non-zero for the Moon only.
    pub node_rate_deg_per_day: f64,
    /// Secular drift of `ω` (degrees per day). Non-zero for the Moon only.
    pub periapsis_rate_deg_per_day: f64,
}

/// Static description of a body: real astronomical values (shown in the UI)
/// and presentation hints (colours).
#[derive(Clone, Copy, Debug)]
pub struct BodyData {
    pub id: BodyId,
    pub name: &'static str,
    pub kind: BodyKind,
    pub classification: &'static str,
    /// Body this one orbits (`None` = heliocentric or the Sun itself).
    pub parent: Option<BodyId>,
    pub orbit: Option<OrbitalElements>,
    /// Sidereal orbital period shown in the UI (days).
    pub orbital_period_days: f64,
    /// Mean radius (km).
    pub radius_km: f64,
    /// Mass (kg).
    pub mass_kg: f64,
    /// Obliquity: angle between the spin axis and the orbit normal (degrees).
    pub axial_tilt_deg: f64,
    /// Sidereal rotation period (hours). Negative means retrograde rotation.
    pub sidereal_rotation_hours: f64,
    /// Mean solar day (hours).
    pub solar_day_hours: f64,
    /// Right ascension of the north rotational pole (J2000, degrees).
    pub pole_ra_deg: f64,
    /// Declination of the north rotational pole (J2000, degrees).
    pub pole_dec_deg: f64,
    /// Prime-meridian angle `W₀` at J2000 (degrees).
    pub prime_meridian_deg: f64,
    /// Mean surface (or 1-bar level) temperature (°C).
    pub mean_temp_c: f64,
    /// Surface temperature range (°C), where meaningful.
    pub temp_range_c: Option<(f64, f64)>,
    /// Number of known natural satellites (2025).
    pub moons: u32,
    /// Accent colour for orbit lines, labels and UI swatches (sRGB).
    pub color: [f32; 3],
    /// One-line description shown in the inspector.
    pub summary: &'static str,
}

impl BodyData {
    pub fn diameter_km(&self) -> f64 {
        self.radius_km * 2.0
    }

    /// Mean surface gravity (m/s²) from mass and radius.
    pub fn surface_gravity(&self) -> f64 {
        const G: f64 = 6.674_30e-11;
        let r_m = self.radius_km * 1000.0;
        G * self.mass_kg / (r_m * r_m)
    }

    /// Escape velocity (km/s).
    pub fn escape_velocity_km_s(&self) -> f64 {
        const G: f64 = 6.674_30e-11;
        let r_m = self.radius_km * 1000.0;
        (2.0 * G * self.mass_kg / r_m).sqrt() / 1000.0
    }
}

const fn planet_orbit(
    a: f64,
    e: f64,
    i: f64,
    node: f64,
    peri: f64,
    mean_anomaly: f64,
    period: f64,
) -> Option<OrbitalElements> {
    Some(OrbitalElements {
        semi_major_axis_au: a,
        eccentricity: e,
        inclination_deg: i,
        ascending_node_deg: node,
        arg_periapsis_deg: peri,
        mean_anomaly_deg: mean_anomaly,
        anomalistic_period_days: period,
        node_rate_deg_per_day: 0.0,
        periapsis_rate_deg_per_day: 0.0,
    })
}

/// Mean Earth–Moon distance (km).
pub const MOON_SEMI_MAJOR_AXIS_KM: f64 = 384_399.0;

/// The full dataset, indexed by [`BodyId::index`].
pub static BODIES: [BodyData; BODY_COUNT] = [
    BodyData {
        id: BodyId::Sun,
        name: "Sun",
        kind: BodyKind::Star,
        classification: "G2V main-sequence star",
        parent: None,
        orbit: None,
        orbital_period_days: 0.0,
        radius_km: 695_700.0,
        mass_kg: 1.988_47e30,
        axial_tilt_deg: 7.25,
        sidereal_rotation_hours: 609.12,
        solar_day_hours: 609.12,
        pole_ra_deg: 286.13,
        pole_dec_deg: 63.87,
        prime_meridian_deg: 84.176,
        mean_temp_c: 5_499.0,
        temp_range_c: None,
        moons: 0,
        color: [1.0, 0.78, 0.36],
        summary: "Our star: 99.86% of the Solar System's mass, fusing 600 Mt of hydrogen every second.",
    },
    BodyData {
        id: BodyId::Mercury,
        name: "Mercury",
        kind: BodyKind::Terrestrial,
        classification: "Terrestrial planet",
        parent: None,
        orbit: planet_orbit(
            0.387_099_27,
            0.205_635_93,
            7.004_979_02,
            48.330_765_93,
            29.127_030_35,
            174.792_527_22,
            87.969_1,
        ),
        orbital_period_days: 87.969_1,
        radius_km: 2_439.7,
        mass_kg: 3.301_1e23,
        axial_tilt_deg: 0.034,
        sidereal_rotation_hours: 1_407.6,
        solar_day_hours: 4_222.6,
        pole_ra_deg: 281.010_3,
        pole_dec_deg: 61.415_5,
        prime_meridian_deg: 329.598_8,
        mean_temp_c: 167.0,
        temp_range_c: Some((-173.0, 427.0)),
        moons: 0,
        color: [0.66, 0.64, 0.62],
        summary: "Smallest planet; a heavily cratered iron-rich world in a 3:2 spin-orbit resonance.",
    },
    BodyData {
        id: BodyId::Venus,
        name: "Venus",
        kind: BodyKind::Terrestrial,
        classification: "Terrestrial planet",
        parent: None,
        orbit: planet_orbit(
            0.723_335_66,
            0.006_776_72,
            3.394_676_05,
            76.679_842_55,
            54.922_624_63,
            50.376_632_32,
            224.701,
        ),
        orbital_period_days: 224.701,
        radius_km: 6_051.8,
        mass_kg: 4.867_5e24,
        axial_tilt_deg: 177.36,
        sidereal_rotation_hours: -5_832.6,
        solar_day_hours: 2_802.0,
        pole_ra_deg: 272.76,
        pole_dec_deg: 67.16,
        prime_meridian_deg: 160.20,
        mean_temp_c: 464.0,
        temp_range_c: None,
        moons: 0,
        color: [0.95, 0.82, 0.55],
        summary: "Hottest planet; a runaway greenhouse wrapped in sulfuric-acid clouds, spinning backwards.",
    },
    BodyData {
        id: BodyId::Earth,
        name: "Earth",
        kind: BodyKind::Terrestrial,
        classification: "Terrestrial planet",
        parent: None,
        orbit: planet_orbit(
            1.000_002_61,
            0.016_711_23,
            -0.000_015_31,
            0.0,
            102.937_681_93,
            -2.473_110_27,
            365.256_363,
        ),
        orbital_period_days: 365.256_363,
        radius_km: 6_371.0,
        mass_kg: 5.972_2e24,
        axial_tilt_deg: 23.44,
        sidereal_rotation_hours: 23.934_5,
        solar_day_hours: 24.0,
        pole_ra_deg: 0.0,
        pole_dec_deg: 90.0,
        prime_meridian_deg: 190.147,
        mean_temp_c: 15.0,
        temp_range_c: Some((-89.0, 57.0)),
        moons: 1,
        color: [0.36, 0.62, 1.0],
        summary: "The only known world with surface liquid water, plate tectonics and life.",
    },
    BodyData {
        id: BodyId::Moon,
        name: "Moon",
        kind: BodyKind::Satellite,
        classification: "Natural satellite of Earth",
        parent: Some(BodyId::Earth),
        orbit: Some(OrbitalElements {
            semi_major_axis_au: MOON_SEMI_MAJOR_AXIS_KM / AU_KM,
            eccentricity: 0.0549,
            inclination_deg: 5.145,
            ascending_node_deg: 125.044_547_9,
            arg_periapsis_deg: 318.308_7,
            mean_anomaly_deg: 134.963_396_4,
            // Anomalistic month: perigee to perigee.
            anomalistic_period_days: 27.554_550,
            // Nodal regression (18.6 yr) and apsidal precession (8.85 yr).
            node_rate_deg_per_day: -0.052_953_8,
            periapsis_rate_deg_per_day: 0.164_321_0,
        }),
        orbital_period_days: 27.321_661,
        radius_km: 1_737.4,
        mass_kg: 7.342e22,
        axial_tilt_deg: 6.687,
        sidereal_rotation_hours: 655.728,
        solar_day_hours: 708.734,
        pole_ra_deg: 269.994_9,
        pole_dec_deg: 66.539_2,
        prime_meridian_deg: 38.321_3,
        mean_temp_c: -20.0,
        temp_range_c: Some((-173.0, 127.0)),
        moons: 0,
        color: [0.80, 0.80, 0.82],
        summary: "Tidally locked companion; its gravity drives Earth's tides and stabilises its tilt.",
    },
    BodyData {
        id: BodyId::Mars,
        name: "Mars",
        kind: BodyKind::Terrestrial,
        classification: "Terrestrial planet",
        parent: None,
        orbit: planet_orbit(
            1.523_710_34,
            0.093_394_10,
            1.849_691_42,
            49.559_538_91,
            286.496_831_50,
            19.390_197_54,
            686.980,
        ),
        orbital_period_days: 686.980,
        radius_km: 3_389.5,
        mass_kg: 6.417_1e23,
        axial_tilt_deg: 25.19,
        sidereal_rotation_hours: 24.622_9,
        solar_day_hours: 24.659_7,
        pole_ra_deg: 317.681_43,
        pole_dec_deg: 52.886_50,
        prime_meridian_deg: 176.630,
        mean_temp_c: -65.0,
        temp_range_c: Some((-153.0, 20.0)),
        moons: 2,
        color: [0.95, 0.47, 0.30],
        summary: "The rust-red desert world with the tallest volcano and deepest canyon known.",
    },
    BodyData {
        id: BodyId::Jupiter,
        name: "Jupiter",
        kind: BodyKind::GasGiant,
        classification: "Gas giant",
        parent: None,
        orbit: planet_orbit(
            5.202_887_00,
            0.048_386_24,
            1.304_396_95,
            100.473_909_09,
            274.254_570_74,
            19.667_960_68,
            4_332.589,
        ),
        orbital_period_days: 4_332.589,
        radius_km: 69_911.0,
        mass_kg: 1.898_13e27,
        axial_tilt_deg: 3.13,
        sidereal_rotation_hours: 9.925_0,
        solar_day_hours: 9.925_9,
        pole_ra_deg: 268.056_595,
        pole_dec_deg: 64.495_303,
        prime_meridian_deg: 284.95,
        mean_temp_c: -110.0,
        temp_range_c: None,
        moons: 95,
        color: [0.90, 0.74, 0.55],
        summary: "Largest planet: 2.5× the mass of all others combined, home of the Great Red Spot.",
    },
    BodyData {
        id: BodyId::Saturn,
        name: "Saturn",
        kind: BodyKind::GasGiant,
        classification: "Gas giant",
        parent: None,
        orbit: planet_orbit(
            9.536_675_94,
            0.053_861_79,
            2.485_991_87,
            113.662_424_48,
            338.936_453_83,
            317.355_365_92,
            10_759.22,
        ),
        orbital_period_days: 10_759.22,
        radius_km: 58_232.0,
        mass_kg: 5.683_4e26,
        axial_tilt_deg: 26.73,
        sidereal_rotation_hours: 10.656,
        solar_day_hours: 10.656,
        pole_ra_deg: 40.589,
        pole_dec_deg: 83.537,
        prime_meridian_deg: 38.90,
        mean_temp_c: -140.0,
        temp_range_c: None,
        moons: 274,
        color: [0.95, 0.85, 0.62],
        summary: "Less dense than water, girdled by a 280,000 km wide system of icy rings.",
    },
    BodyData {
        id: BodyId::Uranus,
        name: "Uranus",
        kind: BodyKind::IceGiant,
        classification: "Ice giant",
        parent: None,
        orbit: planet_orbit(
            19.189_164_64,
            0.047_257_44,
            0.772_637_83,
            74.016_925_03,
            96.937_351_27,
            142.283_828_21,
            30_685.4,
        ),
        orbital_period_days: 30_685.4,
        radius_km: 25_362.0,
        mass_kg: 8.681_0e25,
        axial_tilt_deg: 97.77,
        sidereal_rotation_hours: -17.24,
        solar_day_hours: 17.24,
        pole_ra_deg: 257.311,
        pole_dec_deg: -15.175,
        prime_meridian_deg: 203.81,
        mean_temp_c: -195.0,
        temp_range_c: None,
        moons: 29,
        color: [0.62, 0.90, 0.93],
        summary: "Knocked onto its side: its poles take turns facing the Sun for 42 years each.",
    },
    BodyData {
        id: BodyId::Neptune,
        name: "Neptune",
        kind: BodyKind::IceGiant,
        classification: "Ice giant",
        parent: None,
        orbit: planet_orbit(
            30.069_922_76,
            0.008_590_48,
            1.770_043_47,
            131.784_225_74,
            273.180_536_53,
            259.915_208_04,
            60_189.0,
        ),
        orbital_period_days: 60_189.0,
        radius_km: 24_622.0,
        mass_kg: 1.024_13e26,
        axial_tilt_deg: 28.32,
        sidereal_rotation_hours: 16.11,
        solar_day_hours: 16.11,
        pole_ra_deg: 299.36,
        pole_dec_deg: 43.46,
        prime_meridian_deg: 249.978,
        mean_temp_c: -200.0,
        temp_range_c: None,
        moons: 16,
        color: [0.40, 0.55, 1.0],
        summary: "The windiest world: supersonic methane-tinted storms at 2,100 km/h.",
    },
];

/// Asteroid-belt population parameters (real units).
pub mod belt {
    /// Inner edge of the main belt (AU).
    pub const INNER_AU: f64 = 2.06;
    /// Outer edge of the main belt (AU).
    pub const OUTER_AU: f64 = 3.30;
    /// Kirkwood gaps (centre AU, half-width AU) carved by Jupiter resonances
    /// 3:1, 5:2, 7:3 and 2:1.
    pub const KIRKWOOD_GAPS: [(f64, f64); 4] =
        [(2.502, 0.035), (2.825, 0.030), (2.958, 0.022), (3.279, 0.030)];
    /// Number of rendered asteroids.
    pub const COUNT: usize = 2_600;
}
