//! Fictional ORBITAL launch vehicles used as defaults in the interface.
//!
//! These are invented configurations with plausible educational values. They
//! do not describe any real launch vehicle.

use crate::kinds::PropulsionKind;
use crate::staging::{Stage, VehicleConfig};

fn stage(
    name: &str,
    propulsion: PropulsionKind,
    dry: f64,
    propellant: f64,
    isp: f64,
    thrust: f64,
) -> Stage {
    Stage {
        name: name.to_owned(),
        propulsion,
        dry_mass_kg: dry,
        propellant_mass_kg: propellant,
        specific_impulse_vac_s: isp,
        thrust_vac_n: thrust,
    }
}

/// OLV-1: a fictional three-stage light launcher (solid, solid, storable liquid).
pub fn olv_1() -> VehicleConfig {
    VehicleConfig {
        name: "OLV-1 light launcher (fictional)".to_owned(),
        stages: vec![
            stage(
                "OLV-1 stage 1",
                PropulsionKind::Solid,
                3_000.0,
                30_000.0,
                285.0,
                900_000.0,
            ),
            stage(
                "OLV-1 stage 2",
                PropulsionKind::Solid,
                1_000.0,
                9_000.0,
                295.0,
                250_000.0,
            ),
            stage(
                "OLV-1 stage 3",
                PropulsionKind::LiquidStorable,
                300.0,
                2_000.0,
                320.0,
                25_000.0,
            ),
        ],
        payload_mass_kg: 500.0,
    }
}

/// OMV-2: a fictional two-stage medium launcher (LOX/hydrocarbon, cryogenic).
pub fn omv_2() -> VehicleConfig {
    VehicleConfig {
        name: "OMV-2 medium launcher (fictional)".to_owned(),
        stages: vec![
            stage(
                "OMV-2 stage 1",
                PropulsionKind::LiquidHydrocarbon,
                22_000.0,
                280_000.0,
                311.0,
                4_500_000.0,
            ),
            stage(
                "OMV-2 stage 2",
                PropulsionKind::Cryogenic,
                4_500.0,
                28_000.0,
                450.0,
                110_000.0,
            ),
        ],
        payload_mass_kg: 8_000.0,
    }
}

/// All example vehicles.
pub fn all() -> Vec<VehicleConfig> {
    vec![olv_1(), omv_2()]
}
