//! CQSO safety holds.
//!
//! A safety hold is the CQSO's instrument of independent oversight. While a
//! hold is active on an approval request — or on the project that request
//! concerns — the request cannot progress or become approved, whatever budget
//! or schedule approvals it has collected. Only the CQSO can place or release
//! a hold, and both actions require a written rationale.

use orbital_core::validate::long_text;
use orbital_core::{DomainError, DomainResult, text_enum};
use orbital_organisation::ExecutiveOffice;

text_enum! {
    /// What a safety hold applies to.
    pub enum HoldSubject {
        /// An approval request.
        ApprovalRequest => ("approval_request", "Approval request"),
        /// A project (blocks every request concerning the project).
        Project => ("project", "Project"),
    }
}

/// Checks that the actor may place or release safety holds.
pub fn authorise(actor_office: Option<ExecutiveOffice>, is_human: bool) -> DomainResult<()> {
    if !is_human {
        return Err(DomainError::forbidden(
            "automated actors cannot place or release safety holds",
        ));
    }
    if actor_office != Some(ExecutiveOffice::Cqso) {
        return Err(DomainError::forbidden(
            "only the Chief Quality and Safety Officer can place or release safety holds",
        ));
    }
    Ok(())
}

/// Validates the written rationale for placing or releasing a hold (20–4000 characters).
pub fn validate_rationale(text: &str) -> DomainResult<String> {
    let text = long_text("rationale", text, 4000)?;
    if text.chars().count() < 20 {
        return Err(DomainError::validation(
            "a safety hold rationale must explain the hazard (at least 20 characters)",
        ));
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_human_cqso_controls_holds() {
        assert!(authorise(Some(ExecutiveOffice::Cqso), true).is_ok());
        assert!(authorise(Some(ExecutiveOffice::Ceo), true).is_err());
        assert!(authorise(None, true).is_err());
        assert!(authorise(Some(ExecutiveOffice::Cqso), false).is_err());
    }

    #[test]
    fn rationale_is_required() {
        assert!(validate_rationale("too short").is_err());
        assert!(
            validate_rationale("Proof-test data for the tank shows weld porosity above limits.")
                .is_ok()
        );
    }
}
