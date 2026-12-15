//! Propulsion types with indicative performance.
//!
//! The vacuum specific-impulse ranges are **indicative** educational ranges
//! for flight-proven engine classes, used only to flag stage inputs that fall
//! outside typical values. They are not design data.

use serde::{Deserialize, Serialize};

/// Class of propulsion system.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PropulsionKind {
    /// Solid rocket motor.
    Solid,
    /// Storable liquid bipropellant (e.g. hypergolic hydrazine derivatives with N2O4).
    LiquidStorable,
    /// Liquid oxygen with a hydrocarbon fuel (kerosene or methane).
    LiquidHydrocarbon,
    /// Cryogenic liquid oxygen and liquid hydrogen.
    Cryogenic,
    /// Electric propulsion (Hall-effect or gridded ion thrusters).
    Electric,
}

impl PropulsionKind {
    /// All kinds.
    pub const ALL: [PropulsionKind; 5] = [
        PropulsionKind::Solid,
        PropulsionKind::LiquidStorable,
        PropulsionKind::LiquidHydrocarbon,
        PropulsionKind::Cryogenic,
        PropulsionKind::Electric,
    ];

    /// Machine code.
    pub const fn code(self) -> &'static str {
        match self {
            PropulsionKind::Solid => "solid",
            PropulsionKind::LiquidStorable => "liquid_storable",
            PropulsionKind::LiquidHydrocarbon => "liquid_hydrocarbon",
            PropulsionKind::Cryogenic => "cryogenic",
            PropulsionKind::Electric => "electric",
        }
    }

    /// Parses a machine code.
    pub fn from_code(code: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.code() == code)
    }

    /// Display label.
    pub const fn label(self) -> &'static str {
        match self {
            PropulsionKind::Solid => "Solid",
            PropulsionKind::LiquidStorable => "Liquid (storable)",
            PropulsionKind::LiquidHydrocarbon => "Liquid (LOX/hydrocarbon)",
            PropulsionKind::Cryogenic => "Cryogenic (LOX/LH2)",
            PropulsionKind::Electric => "Electric",
        }
    }

    /// Short educational description.
    pub const fn description(self) -> &'static str {
        match self {
            PropulsionKind::Solid => {
                "Cast propellant grain; simple and storable with high thrust, but cannot be throttled or restarted once ignited."
            }
            PropulsionKind::LiquidStorable => {
                "Propellants stay liquid at room temperature and often ignite on contact; restartable and well suited to upper stages and spacecraft."
            }
            PropulsionKind::LiquidHydrocarbon => {
                "Dense, relatively cheap propellants with good thrust, widely used in first stages."
            }
            PropulsionKind::Cryogenic => {
                "The highest specific impulse of common chemical propulsion, at the cost of low propellant density and cryogenic handling."
            }
            PropulsionKind::Electric => {
                "Very high specific impulse at very low thrust; used for station keeping, orbit raising and deep-space cruise, not for launch."
            }
        }
    }

    /// Indicative vacuum specific-impulse range for the class, s.
    pub const fn indicative_vacuum_isp_range_s(self) -> (f64, f64) {
        match self {
            PropulsionKind::Solid => (250.0, 300.0),
            PropulsionKind::LiquidStorable => (280.0, 340.0),
            PropulsionKind::LiquidHydrocarbon => (300.0, 380.0),
            PropulsionKind::Cryogenic => (420.0, 465.0),
            PropulsionKind::Electric => (1_000.0, 5_000.0),
        }
    }

    /// Whether `isp_s` lies within the indicative range.
    pub fn isp_is_typical(self, isp_s: f64) -> bool {
        let (lo, hi) = self.indicative_vacuum_isp_range_s();
        (lo..=hi).contains(&isp_s)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges_are_ordered_and_codes_round_trip() {
        for kind in PropulsionKind::ALL {
            let (lo, hi) = kind.indicative_vacuum_isp_range_s();
            assert!(lo < hi);
            assert_eq!(PropulsionKind::from_code(kind.code()), Some(kind));
            assert!(!kind.description().is_empty());
        }
        assert!(PropulsionKind::Cryogenic.isp_is_typical(450.0));
        assert!(!PropulsionKind::Solid.isp_is_typical(450.0));
        assert_eq!(
            serde_json::to_string(&PropulsionKind::LiquidHydrocarbon).unwrap(),
            "\"liquid_hydrocarbon\""
        );
    }
}
