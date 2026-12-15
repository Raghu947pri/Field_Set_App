//! Employee records and their validation.

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use orbital_core::ids::{DepartmentId, DivisionId, EmployeeId, FacilityId};
use orbital_core::validate::short_text;
use orbital_core::{DomainError, DomainResult};

use crate::hierarchy::{HierarchyLevel, JobFamily};

/// Formats a sequence number as an employee number, e.g. `E000042`.
pub fn employee_number(sequence: u32) -> String {
    format!("E{sequence:06}")
}

/// Validates an employee number of the form `E` followed by six digits.
pub fn validate_employee_number(number: &str) -> DomainResult<()> {
    let ok = number.len() == 7
        && number.starts_with('E')
        && number[1..].bytes().all(|b| b.is_ascii_digit());
    if ok {
        Ok(())
    } else {
        Err(DomainError::validation(format!(
            "'{number}' is not an employee number (expected E followed by six digits)"
        )))
    }
}

/// Minimal structural e-mail validation (one `@`, non-empty local part and a
/// dotted domain, no whitespace). Deliverability is not checked.
pub fn validate_email(email: &str) -> DomainResult<()> {
    let mut parts = email.split('@');
    let (Some(local), Some(domain), None) = (parts.next(), parts.next(), parts.next()) else {
        return Err(DomainError::validation(format!(
            "'{email}' is not an e-mail address"
        )));
    };
    let valid = !local.is_empty()
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && email.len() <= 254
        && !email.chars().any(char::is_whitespace);
    if valid {
        Ok(())
    } else {
        Err(DomainError::validation(format!(
            "'{email}' is not an e-mail address"
        )))
    }
}

/// Data required to create an employee.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NewEmployee {
    /// Given name.
    pub given_name: String,
    /// Family name.
    pub family_name: String,
    /// Job title.
    pub job_title: String,
    /// Hierarchy level.
    pub level: HierarchyLevel,
    /// Professional family.
    pub job_family: JobFamily,
    /// Department, if any (executives sit above departments).
    pub department: Option<DepartmentId>,
    /// Division, if any; requires a department.
    pub division: Option<DivisionId>,
    /// Facility where the employee is based.
    pub facility: Option<FacilityId>,
    /// Line manager (required for everyone except the Chief Executive).
    pub manager: Option<EmployeeId>,
    /// Work e-mail address.
    pub email: String,
    /// Date of hire.
    pub hire_date: NaiveDate,
}

impl NewEmployee {
    /// Validates field formats and structural rules that do not need the
    /// database. Reporting-line seniority is checked separately with
    /// [`crate::hierarchy::validate_reporting_line`] once the manager's level is known.
    pub fn validate(&self) -> DomainResult<()> {
        short_text("given name", &self.given_name, 80)?;
        short_text("family name", &self.family_name, 80)?;
        short_text("job title", &self.job_title, 120)?;
        validate_email(&self.email)?;
        if !self.level.is_employee_level() {
            return Err(DomainError::invariant("board members are not employees"));
        }
        if self.division.is_some() && self.department.is_none() {
            return Err(DomainError::validation("a division requires a department"));
        }
        let needs_manager = self.level != HierarchyLevel::ChiefExecutive;
        if needs_manager != self.manager.is_some() {
            return Err(DomainError::invariant(if needs_manager {
                "every employee except the Chief Executive needs a manager"
            } else {
                "the Chief Executive reports to the Board, not to a manager"
            }));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> NewEmployee {
        NewEmployee {
            given_name: "Asha".into(),
            family_name: "Varma".into(),
            job_title: "Propulsion Engineer".into(),
            level: HierarchyLevel::Staff,
            job_family: JobFamily::Engineering,
            department: Some(DepartmentId::new()),
            division: Some(DivisionId::new()),
            facility: None,
            manager: Some(EmployeeId::new()),
            email: "asha.varma@orbital.example".into(),
            hire_date: NaiveDate::from_ymd_opt(2020, 1, 6).unwrap(),
        }
    }

    #[test]
    fn numbers_and_emails() {
        assert_eq!(employee_number(42), "E000042");
        assert!(validate_employee_number("E000042").is_ok());
        assert!(validate_employee_number("X000042").is_err());
        assert!(validate_employee_number("E00042").is_err());
        assert!(validate_email("a.b@orbital.example").is_ok());
        for bad in ["no-at", "a@b", "a@@b.c", "@b.c", "a b@c.d", "a@.c"] {
            assert!(validate_email(bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn structural_rules() {
        assert!(sample().validate().is_ok());
        let mut e = sample();
        e.department = None;
        assert!(e.validate().is_err(), "division without department");
        let mut e = sample();
        e.manager = None;
        assert!(e.validate().is_err(), "staff without manager");
        let mut e = sample();
        e.level = HierarchyLevel::ChiefExecutive;
        assert!(e.validate().is_err(), "chief executive with manager");
        e.manager = None;
        assert!(e.validate().is_ok());
        e.level = HierarchyLevel::Board;
        assert!(e.validate().is_err());
    }
}
