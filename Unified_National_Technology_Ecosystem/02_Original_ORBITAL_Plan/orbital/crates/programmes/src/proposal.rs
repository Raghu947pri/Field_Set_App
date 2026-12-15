//! Programme proposals.
//!
//! A proposal travels through the executive review chain as the payload of an
//! approval request. When the request is approved, the programme and its
//! initial projects are created automatically and assigned to the responsible
//! departments — the "department directors execute assigned work" step of the
//! specification's integration workflow.

use serde::{Deserialize, Serialize};

use orbital_core::validate::{int_in_range, long_text, short_text};
use orbital_core::{Currency, DomainError, DomainResult, Money};
use orbital_organisation::{ExecutiveOffice, structure};

use crate::model::ProgrammeCategory;

/// A project proposed as part of a programme.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProposedProject {
    /// Project name.
    pub name: String,
    /// Letter code of the responsible department.
    pub department_code: String,
    /// Budget in whole units of the reporting currency.
    pub budget_major: i64,
    /// Planned duration in months.
    pub duration_months: u16,
}

/// The payload of a programme proposal.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProgrammeProposal {
    /// Programme code, e.g. `PRG-LSE`.
    pub programme_code: String,
    /// Programme name.
    pub name: String,
    /// Category.
    pub category: ProgrammeCategory,
    /// Objectives (defined by the CSO for science programmes).
    pub objectives: String,
    /// Executive sponsor.
    pub sponsor_office: ExecutiveOffice,
    /// Initial projects.
    pub projects: Vec<ProposedProject>,
}

impl ProgrammeProposal {
    /// Validates the proposal and returns its total budget.
    pub fn validate(&self, currency: Currency) -> DomainResult<Money> {
        let code_ok = self.programme_code.len() <= 16
            && self.programme_code.starts_with("PRG-")
            && self.programme_code[4..].len() >= 2
            && self.programme_code[4..]
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
        if !code_ok {
            return Err(DomainError::validation(
                "programme codes look like PRG-ABC (upper-case letters and digits)",
            ));
        }
        short_text("programme name", &self.name, 200)?;
        long_text("objectives", &self.objectives, 8000)?;
        if self.projects.is_empty() || self.projects.len() > 20 {
            return Err(DomainError::validation(
                "a programme proposes between 1 and 20 projects",
            ));
        }
        let mut total = Money::zero(currency);
        for p in &self.projects {
            short_text("project name", &p.name, 200)?;
            if structure::department(&p.department_code).is_none() {
                return Err(DomainError::validation(format!(
                    "unknown department '{}'",
                    p.department_code
                )));
            }
            int_in_range("project budget", p.budget_major, 1, 50_000_000_000)?;
            int_in_range(
                "project duration (months)",
                i64::from(p.duration_months),
                1,
                240,
            )?;
            total = total.checked_add(Money::from_major(p.budget_major, currency)?)?;
        }
        Ok(total)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn proposal() -> ProgrammeProposal {
        ProgrammeProposal {
            programme_code: "PRG-LSE".into(),
            name: "Lunar Surface Exploration Programme".into(),
            category: ProgrammeCategory::Lunar,
            objectives: "Characterise polar volatiles.".into(),
            sponsor_office: ExecutiveOffice::Cso,
            projects: vec![
                ProposedProject {
                    name: "Polar lander".into(),
                    department_code: "D".into(),
                    budget_major: 300_000_000,
                    duration_months: 60,
                },
                ProposedProject {
                    name: "Volatiles science".into(),
                    department_code: "E".into(),
                    budget_major: 120_000_000,
                    duration_months: 72,
                },
            ],
        }
    }

    #[test]
    fn total_budget_and_validation() {
        let total = proposal().validate(Currency::USD).unwrap();
        assert_eq!(
            total,
            Money::from_major(420_000_000, Currency::USD).unwrap()
        );
        let mut bad = proposal();
        bad.programme_code = "LSE".into();
        assert!(bad.validate(Currency::USD).is_err());
        let mut bad = proposal();
        bad.projects[0].department_code = "Z".into();
        assert!(bad.validate(Currency::USD).is_err());
        let mut bad = proposal();
        bad.projects.clear();
        assert!(bad.validate(Currency::USD).is_err());
    }

    #[test]
    fn json_round_trip() {
        let json = serde_json::to_value(proposal()).unwrap();
        assert_eq!(json["category"], "lunar");
        assert_eq!(json["sponsor_office"], "cso");
        let back: ProgrammeProposal = serde_json::from_value(json).unwrap();
        assert_eq!(back, proposal());
    }
}
