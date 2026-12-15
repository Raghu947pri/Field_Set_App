//! Risk scoring and escalation.
//!
//! Risks are scored on a 5×5 matrix (likelihood × impact, 1–25) and banded:
//! Low 1–4, Medium 5–9, High 10–14, Critical 15–25. High and critical risks
//! escalate to the project's executive sponsor; safety risks scoring 10 or
//! more escalate to the CQSO regardless of sponsor, preserving the CQSO's
//! independent oversight.

use serde::Serialize;

use orbital_core::validate::int_in_range;
use orbital_core::{DomainError, DomainResult, text_enum};
use orbital_organisation::ExecutiveOffice;

text_enum! {
    /// Risk category.
    pub enum RiskCategory {
        /// Technical performance.
        Technical => ("technical", "Technical"),
        /// Schedule.
        Schedule => ("schedule", "Schedule"),
        /// Cost.
        Cost => ("cost", "Cost"),
        /// Safety.
        Safety => ("safety", "Safety"),
        /// Programmatic (scope, dependencies, governance).
        Programmatic => ("programmatic", "Programmatic"),
        /// Information security.
        Security => ("security", "Security"),
        /// Scientific return.
        Scientific => ("scientific", "Scientific"),
        /// Supply chain.
        Supply => ("supply", "Supply chain"),
    }
}

text_enum! {
    /// Risk status.
    pub enum RiskStatus {
        /// Identified, no mitigation under way.
        Open => ("open", "Open"),
        /// Mitigation in progress.
        Mitigating => ("mitigating", "Mitigating"),
        /// Escalated to an executive.
        Escalated => ("escalated", "Escalated"),
        /// Retired.
        Closed => ("closed", "Closed"),
    }
}

impl RiskStatus {
    /// Whether the risk is still live.
    pub const fn is_live(self) -> bool {
        !matches!(self, RiskStatus::Closed)
    }
}

text_enum! {
    /// Risk band from the 5×5 matrix.
    pub enum RiskBand {
        /// Score 1–4.
        Low => ("low", "Low"),
        /// Score 5–9.
        Medium => ("medium", "Medium"),
        /// Score 10–14.
        High => ("high", "High"),
        /// Score 15–25.
        Critical => ("critical", "Critical"),
    }
}

/// Likelihood and impact, each 1–5.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct RiskScore {
    likelihood: u8,
    impact: u8,
}

impl RiskScore {
    /// Validates likelihood and impact.
    pub fn new(likelihood: i64, impact: i64) -> DomainResult<Self> {
        Ok(Self {
            likelihood: int_in_range("likelihood", likelihood, 1, 5)? as u8,
            impact: int_in_range("impact", impact, 1, 5)? as u8,
        })
    }

    /// Likelihood (1–5).
    pub const fn likelihood(&self) -> u8 {
        self.likelihood
    }

    /// Impact (1–5).
    pub const fn impact(&self) -> u8 {
        self.impact
    }

    /// Score 1–25.
    pub const fn score(&self) -> u8 {
        self.likelihood * self.impact
    }

    /// Band.
    pub const fn band(&self) -> RiskBand {
        match self.score() {
            0..=4 => RiskBand::Low,
            5..=9 => RiskBand::Medium,
            10..=14 => RiskBand::High,
            _ => RiskBand::Critical,
        }
    }
}

/// Where a risk must be escalated, if anywhere.
pub fn escalation_target(
    category: RiskCategory,
    score: RiskScore,
    sponsor: ExecutiveOffice,
) -> Option<ExecutiveOffice> {
    if category == RiskCategory::Safety && score.score() >= 10 {
        Some(ExecutiveOffice::Cqso)
    } else if matches!(score.band(), RiskBand::High | RiskBand::Critical) {
        Some(sponsor)
    } else {
        None
    }
}

/// Validates a risk status change.
pub fn transition(from: RiskStatus, to: RiskStatus) -> DomainResult<()> {
    use RiskStatus::*;
    match (from, to) {
        (Open, Mitigating)
        | (Open, Escalated)
        | (Mitigating, Escalated)
        | (Escalated, Mitigating) => Ok(()),
        (Open | Mitigating | Escalated, Closed) => Ok(()),
        _ => Err(DomainError::conflict(format!(
            "a risk cannot move from '{}' to '{}'",
            from.label(),
            to.label()
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bands_cover_the_matrix() {
        let band = |l, i| RiskScore::new(l, i).unwrap().band();
        assert_eq!(band(1, 4), RiskBand::Low);
        assert_eq!(band(1, 5), RiskBand::Medium);
        assert_eq!(band(3, 3), RiskBand::Medium);
        assert_eq!(band(2, 5), RiskBand::High);
        assert_eq!(band(3, 5), RiskBand::Critical);
        assert_eq!(band(5, 5), RiskBand::Critical);
        assert!(RiskScore::new(0, 3).is_err());
        assert!(RiskScore::new(3, 6).is_err());
    }

    #[test]
    fn escalation_routes() {
        let s = |l, i| RiskScore::new(l, i).unwrap();
        assert_eq!(
            escalation_target(RiskCategory::Technical, s(2, 2), ExecutiveOffice::Cto),
            None
        );
        assert_eq!(
            escalation_target(RiskCategory::Technical, s(3, 4), ExecutiveOffice::Cto),
            Some(ExecutiveOffice::Cto)
        );
        assert_eq!(
            escalation_target(RiskCategory::Safety, s(2, 5), ExecutiveOffice::Cto),
            Some(ExecutiveOffice::Cqso)
        );
        assert_eq!(
            escalation_target(RiskCategory::Safety, s(3, 3), ExecutiveOffice::Cto),
            None
        );
    }

    #[test]
    fn lifecycle() {
        assert!(transition(RiskStatus::Open, RiskStatus::Escalated).is_ok());
        assert!(transition(RiskStatus::Closed, RiskStatus::Open).is_err());
        assert!(!RiskStatus::Closed.is_live());
    }
}
