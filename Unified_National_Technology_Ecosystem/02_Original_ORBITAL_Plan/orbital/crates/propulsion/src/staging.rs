//! Serial-staging analysis.
//!
//! Stages burn one after another, first stage first; each stage is dropped
//! at burnout. Every stage is evaluated with its vacuum specific impulse.

use serde::{Deserialize, Serialize};

use orbital_simulation::validate::{non_negative, positive};
use orbital_simulation::{SimResult, SimulationError};

use crate::kinds::PropulsionKind;
use crate::rocket_equation::{STANDARD_GRAVITY_M_S2, ideal_delta_v_m_s};

/// Maximum number of stages accepted.
pub const MAX_STAGES: usize = 6;

/// One stage of a launch vehicle.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Stage {
    /// Stage name.
    pub name: String,
    /// Propulsion class.
    pub propulsion: PropulsionKind,
    /// Dry (structure, engines, avionics) mass, kg.
    pub dry_mass_kg: f64,
    /// Usable propellant mass, kg.
    pub propellant_mass_kg: f64,
    /// Vacuum specific impulse, s.
    pub specific_impulse_vac_s: f64,
    /// Vacuum thrust, N.
    pub thrust_vac_n: f64,
}

/// A launch vehicle configuration.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct VehicleConfig {
    /// Vehicle name.
    pub name: String,
    /// Stages, first stage first.
    pub stages: Vec<Stage>,
    /// Payload mass, kg.
    pub payload_mass_kg: f64,
}

/// Performance of one stage.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct StageReport {
    /// Stage name.
    pub name: String,
    /// Mass at stage ignition (this and all upper stages plus payload), kg.
    pub ignition_mass_kg: f64,
    /// Mass at stage burnout, kg.
    pub burnout_mass_kg: f64,
    /// Ignition mass ÷ burnout mass.
    pub mass_ratio: f64,
    /// Dry mass ÷ (dry + propellant) mass.
    pub structural_coefficient: f64,
    /// Ideal vacuum Δv, m/s.
    pub delta_v_m_s: f64,
    /// Burn time at constant thrust, s.
    pub burn_time_s: f64,
    /// Thrust ÷ weight at ignition (weight evaluated with g₀).
    pub thrust_to_weight_at_ignition: f64,
    /// Whether the stage's Isp lies in its class's indicative range.
    pub isp_typical_for_class: bool,
}

/// Performance of a whole vehicle.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct StagingReport {
    /// Per-stage results, first stage first.
    pub stages: Vec<StageReport>,
    /// Sum of stage Δv, m/s.
    pub total_delta_v_m_s: f64,
    /// Gross lift-off mass, kg.
    pub gross_liftoff_mass_kg: f64,
    /// Total propellant, kg.
    pub total_propellant_mass_kg: f64,
    /// Payload ÷ gross lift-off mass.
    pub payload_fraction: f64,
    /// First-stage thrust ÷ lift-off weight.
    pub liftoff_thrust_to_weight: f64,
}

impl VehicleConfig {
    /// Validates the configuration.
    pub fn validate(&self) -> SimResult<()> {
        if self.name.trim().is_empty() {
            return Err(SimulationError::invalid("name", "must not be empty"));
        }
        if self.stages.is_empty() || self.stages.len() > MAX_STAGES {
            return Err(SimulationError::invalid(
                "stages",
                format!("a vehicle needs between 1 and {MAX_STAGES} stages"),
            ));
        }
        non_negative("payload_mass_kg", self.payload_mass_kg)?;
        for stage in &self.stages {
            if stage.name.trim().is_empty() {
                return Err(SimulationError::invalid("stage.name", "must not be empty"));
            }
            positive("stage.dry_mass_kg", stage.dry_mass_kg)?;
            positive("stage.propellant_mass_kg", stage.propellant_mass_kg)?;
            positive("stage.thrust_vac_n", stage.thrust_vac_n)?;
            let isp = positive("stage.specific_impulse_vac_s", stage.specific_impulse_vac_s)?;
            if !(100.0..=10_000.0).contains(&isp) {
                return Err(SimulationError::invalid(
                    "stage.specific_impulse_vac_s",
                    "must lie between 100 s and 10 000 s",
                ));
            }
        }
        Ok(())
    }

    /// Gross lift-off mass, kg.
    pub fn gross_liftoff_mass_kg(&self) -> f64 {
        self.payload_mass_kg
            + self
                .stages
                .iter()
                .map(|s| s.dry_mass_kg + s.propellant_mass_kg)
                .sum::<f64>()
    }
}

/// Analyses a vehicle under serial staging with vacuum performance.
pub fn analyse_vehicle(vehicle: &VehicleConfig) -> SimResult<StagingReport> {
    vehicle.validate()?;
    let glow = vehicle.gross_liftoff_mass_kg();
    let mut mass = glow;
    let mut reports = Vec::with_capacity(vehicle.stages.len());
    for stage in &vehicle.stages {
        let ignition = mass;
        let burnout = ignition - stage.propellant_mass_kg;
        let delta_v = ideal_delta_v_m_s(stage.specific_impulse_vac_s, ignition, burnout)?;
        let exhaust = stage.specific_impulse_vac_s * STANDARD_GRAVITY_M_S2;
        reports.push(StageReport {
            name: stage.name.clone(),
            ignition_mass_kg: ignition,
            burnout_mass_kg: burnout,
            mass_ratio: ignition / burnout,
            structural_coefficient: stage.dry_mass_kg
                / (stage.dry_mass_kg + stage.propellant_mass_kg),
            delta_v_m_s: delta_v,
            burn_time_s: stage.propellant_mass_kg * exhaust / stage.thrust_vac_n,
            thrust_to_weight_at_ignition: stage.thrust_vac_n / (ignition * STANDARD_GRAVITY_M_S2),
            isp_typical_for_class: stage
                .propulsion
                .isp_is_typical(stage.specific_impulse_vac_s),
        });
        mass = burnout - stage.dry_mass_kg;
    }
    Ok(StagingReport {
        total_delta_v_m_s: reports.iter().map(|r| r.delta_v_m_s).sum(),
        gross_liftoff_mass_kg: glow,
        total_propellant_mass_kg: vehicle.stages.iter().map(|s| s.propellant_mass_kg).sum(),
        payload_fraction: vehicle.payload_mass_kg / glow,
        liftoff_thrust_to_weight: reports[0].thrust_to_weight_at_ignition,
        stages: reports,
    })
}

/// Largest payload (kg) for which the vehicle still achieves
/// `required_delta_v_m_s`, found by bisection (total Δv decreases
/// monotonically with payload). Errors when even zero payload falls short.
pub fn max_payload_for_delta_v_kg(
    vehicle: &VehicleConfig,
    required_delta_v_m_s: f64,
) -> SimResult<f64> {
    let required = positive("required_delta_v_m_s", required_delta_v_m_s)?;
    let with = |payload: f64| -> SimResult<f64> {
        analyse_vehicle(&VehicleConfig {
            payload_mass_kg: payload,
            ..vehicle.clone()
        })
        .map(|r| r.total_delta_v_m_s)
    };
    let empty_dv = with(0.0)?;
    if empty_dv < required {
        return Err(SimulationError::Unsupported(format!(
            "the vehicle reaches only {empty_dv:.0} m/s with no payload; {required:.0} m/s is out of reach"
        )));
    }
    let mut low = 0.0;
    let mut high = vehicle.gross_liftoff_mass_kg().max(1.0);
    while with(high)? >= required {
        high *= 2.0;
        if high > 1e12 {
            return Err(SimulationError::NoConvergence {
                method: "payload bracket expansion",
                iterations: 64,
                residual: high,
            });
        }
    }
    for _ in 0..200 {
        let mid = 0.5 * (low + high);
        if with(mid)? >= required {
            low = mid;
        } else {
            high = mid;
        }
        if high - low < 1e-6 {
            break;
        }
    }
    Ok(low)
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;
    use crate::examples;

    #[test]
    fn example_vehicles_match_independent_calculation() {
        // Reference values computed independently (Python, double precision).
        let olv = analyse_vehicle(&examples::olv_1()).unwrap();
        assert!(
            (olv.total_delta_v_m_s - 10_419.2).abs() < 0.1,
            "{}",
            olv.total_delta_v_m_s
        );
        assert!((olv.stages[0].delta_v_m_s - 2_974.5).abs() < 0.1);
        assert!((olv.stages[2].burn_time_s - 251.1).abs() < 0.1);
        assert!((olv.liftoff_thrust_to_weight - 2.00).abs() < 0.01);
        assert!((olv.payload_fraction - 0.0109).abs() < 1e-4);
        let omv = analyse_vehicle(&examples::omv_2()).unwrap();
        assert!((omv.total_delta_v_m_s - 10_375.9).abs() < 0.1);
        assert!((omv.gross_liftoff_mass_kg - 342_500.0).abs() < 1e-9);
        assert!(omv.stages.iter().all(|s| s.isp_typical_for_class));
    }

    #[test]
    fn single_stage_equals_rocket_equation() {
        let v = VehicleConfig {
            name: "Test".into(),
            stages: vec![Stage {
                name: "S1".into(),
                propulsion: PropulsionKind::Cryogenic,
                dry_mass_kg: 1_000.0,
                propellant_mass_kg: 9_000.0,
                specific_impulse_vac_s: 450.0,
                thrust_vac_n: 200_000.0,
            }],
            payload_mass_kg: 500.0,
        };
        let r = analyse_vehicle(&v).unwrap();
        let expected = ideal_delta_v_m_s(450.0, 10_500.0, 1_500.0).unwrap();
        assert!((r.total_delta_v_m_s - expected).abs() < 1e-9);
        assert!((r.stages[0].structural_coefficient - 0.1).abs() < 1e-12);
    }

    #[test]
    fn payload_capacity_bisection_is_consistent() {
        let v = examples::olv_1();
        let payload = max_payload_for_delta_v_kg(&v, 9_500.0).unwrap();
        let at = analyse_vehicle(&VehicleConfig {
            payload_mass_kg: payload,
            ..v.clone()
        })
        .unwrap();
        assert!(
            (at.total_delta_v_m_s - 9_500.0).abs() < 1e-3,
            "{}",
            at.total_delta_v_m_s
        );
        assert!(
            payload > v.payload_mass_kg,
            "the example carries margin at 9.5 km/s"
        );
        assert!(matches!(
            max_payload_for_delta_v_kg(&v, 50_000.0),
            Err(SimulationError::Unsupported(_))
        ));
    }

    #[test]
    fn validation() {
        let mut v = examples::olv_1();
        v.stages.clear();
        assert!(analyse_vehicle(&v).is_err());
        let mut v = examples::olv_1();
        v.stages[0].dry_mass_kg = 0.0;
        assert!(analyse_vehicle(&v).is_err());
        let mut v = examples::olv_1();
        v.stages[1].specific_impulse_vac_s = 50.0;
        assert!(analyse_vehicle(&v).is_err());
        let mut v = examples::olv_1();
        v.payload_mass_kg = -1.0;
        assert!(analyse_vehicle(&v).is_err());
    }

    proptest! {
        #[test]
        fn more_payload_means_less_delta_v(extra in 1.0f64..50_000.0) {
            let v = examples::olv_1();
            let base = analyse_vehicle(&v).unwrap().total_delta_v_m_s;
            let heavier = analyse_vehicle(&VehicleConfig { payload_mass_kg: v.payload_mass_kg + extra, ..v }).unwrap().total_delta_v_m_s;
            prop_assert!(heavier < base);
        }
    }
}
