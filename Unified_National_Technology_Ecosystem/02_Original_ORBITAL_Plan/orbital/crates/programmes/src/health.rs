//! Project health (green / amber / red).
//!
//! | Condition                          | Amber   | Red     |
//! |------------------------------------|---------|---------|
//! | Schedule slip (forecast vs plan)   | > 30 d  | > 90 d  |
//! | Cost performance index             | < 0.95  | < 0.85  |
//! | Schedule performance index         | < 0.90  | < 0.80  |
//! | Highest live risk score            | ≥ 15    | ≥ 20    |
//! | Active CQSO safety hold            |         | always  |
//!
//! The worst condition determines the health. Indices are ignored when they
//! cannot be computed (no planned value or no cost yet).

use serde::Serialize;

use orbital_core::text_enum;

text_enum! {
    /// Project health.
    pub enum Health {
        /// On track.
        Green => ("green", "On track"),
        /// At risk.
        Amber => ("amber", "At risk"),
        /// In trouble.
        Red => ("red", "Off track"),
    }
}

/// Inputs to the health rule.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct HealthInputs {
    /// Forecast end minus planned end, in days.
    pub schedule_slip_days: i64,
    /// Cost performance index, if computable.
    pub cost_performance_index: Option<f64>,
    /// Schedule performance index, if computable.
    pub schedule_performance_index: Option<f64>,
    /// Highest score among live risks (0 when none).
    pub max_live_risk_score: u8,
    /// Whether an active CQSO safety hold applies.
    pub safety_hold: bool,
}

/// Applies the health rule.
pub fn assess(inputs: &HealthInputs) -> Health {
    let red = inputs.safety_hold
        || inputs.schedule_slip_days > 90
        || inputs.cost_performance_index.is_some_and(|c| c < 0.85)
        || inputs.schedule_performance_index.is_some_and(|s| s < 0.80)
        || inputs.max_live_risk_score >= 20;
    if red {
        return Health::Red;
    }
    let amber = inputs.schedule_slip_days > 30
        || inputs.cost_performance_index.is_some_and(|c| c < 0.95)
        || inputs.schedule_performance_index.is_some_and(|s| s < 0.90)
        || inputs.max_live_risk_score >= 15;
    if amber { Health::Amber } else { Health::Green }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> HealthInputs {
        HealthInputs {
            schedule_slip_days: 0,
            cost_performance_index: Some(1.0),
            schedule_performance_index: Some(1.0),
            max_live_risk_score: 6,
            safety_hold: false,
        }
    }

    #[test]
    fn thresholds() {
        assert_eq!(assess(&base()), Health::Green);
        assert_eq!(
            assess(&HealthInputs {
                schedule_slip_days: 31,
                ..base()
            }),
            Health::Amber
        );
        assert_eq!(
            assess(&HealthInputs {
                schedule_slip_days: 91,
                ..base()
            }),
            Health::Red
        );
        assert_eq!(
            assess(&HealthInputs {
                cost_performance_index: Some(0.9),
                ..base()
            }),
            Health::Amber
        );
        assert_eq!(
            assess(&HealthInputs {
                cost_performance_index: Some(0.8),
                ..base()
            }),
            Health::Red
        );
        assert_eq!(
            assess(&HealthInputs {
                schedule_performance_index: Some(0.85),
                ..base()
            }),
            Health::Amber
        );
        assert_eq!(
            assess(&HealthInputs {
                max_live_risk_score: 16,
                ..base()
            }),
            Health::Amber
        );
        assert_eq!(
            assess(&HealthInputs {
                max_live_risk_score: 20,
                ..base()
            }),
            Health::Red
        );
        assert_eq!(
            assess(&HealthInputs {
                safety_hold: true,
                ..base()
            }),
            Health::Red
        );
        assert_eq!(
            assess(&HealthInputs {
                cost_performance_index: None,
                schedule_performance_index: None,
                ..base()
            }),
            Health::Green
        );
    }
}
