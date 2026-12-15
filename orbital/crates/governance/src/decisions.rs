//! The decision register and supporting documents.
//!
//! Every decision recorded by ORBITAL carries a record, a responsible person,
//! a date, a status and at least one supporting document. The database also
//! enforces the documentation rule with a deferred constraint trigger.

use chrono::NaiveDate;

use orbital_core::ids::{DocumentId, EmployeeId};
use orbital_core::validate::{long_text, short_text};
use orbital_core::{DomainError, DomainResult, text_enum};

text_enum! {
    /// The body that took a decision.
    pub enum DecisionBody {
        /// The Board of Directors (by resolution).
        Board => ("board", "Board of Directors"),
        /// A board committee.
        Committee => ("committee", "Board committee"),
        /// An executive office acting within delegated authority.
        Executive => ("executive", "Executive office"),
    }
}

text_enum! {
    /// Implementation status of a decision.
    pub enum DecisionStatus {
        /// Recorded; implementation not yet started.
        Recorded => ("recorded", "Recorded"),
        /// Being implemented.
        InImplementation => ("in_implementation", "In implementation"),
        /// Fully implemented.
        Implemented => ("implemented", "Implemented"),
        /// Replaced by a later decision.
        Superseded => ("superseded", "Superseded"),
    }
}

text_enum! {
    /// Classification of stored documents.
    pub enum DocumentType {
        /// Paper submitted to the Board.
        BoardPaper => ("board_paper", "Board paper"),
        /// Meeting minutes.
        Minutes => ("minutes", "Minutes"),
        /// Text of a resolution.
        Resolution => ("resolution", "Resolution"),
        /// Generated record of an approval or decision trail.
        DecisionDossier => ("decision_dossier", "Decision dossier"),
        /// Executive assessment within an approval.
        Assessment => ("assessment", "Assessment"),
        /// Audit report.
        AuditReport => ("audit_report", "Audit report"),
        /// Strategic review.
        StrategicReview => ("strategic_review", "Strategic review"),
        /// Periodic executive report.
        ExecutiveReport => ("executive_report", "Executive report"),
        /// Proposal.
        Proposal => ("proposal", "Proposal"),
        /// Policy.
        Policy => ("policy", "Policy"),
        /// Anything else.
        Other => ("other", "Other"),
    }
}

/// Data required to record a decision.
#[derive(Clone, Debug, PartialEq)]
pub struct NewDecision {
    /// Title.
    pub title: String,
    /// Deciding body.
    pub body: DecisionBody,
    /// Date of the decision.
    pub decided_on: NaiveDate,
    /// Employee responsible for implementation.
    pub responsible: EmployeeId,
    /// Rationale.
    pub rationale: String,
    /// Supporting documents (at least one).
    pub supporting_documents: Vec<DocumentId>,
}

impl NewDecision {
    /// Validates the record.
    pub fn validate(&self) -> DomainResult<()> {
        short_text("title", &self.title, 200)?;
        long_text("rationale", &self.rationale, 8000)?;
        if self.supporting_documents.is_empty() {
            return Err(DomainError::validation(
                "a decision needs at least one supporting document",
            ));
        }
        Ok(())
    }
}

/// Validates a decision status change.
pub fn transition(from: DecisionStatus, to: DecisionStatus) -> DomainResult<()> {
    use DecisionStatus::*;
    match (from, to) {
        (Recorded, InImplementation)
        | (InImplementation, Implemented)
        | (Recorded, Implemented) => Ok(()),
        (from, Superseded) if from != Superseded => Ok(()),
        _ => Err(DomainError::conflict(format!(
            "a decision cannot move from '{}' to '{}'",
            from.label(),
            to.label()
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decisions_need_documents() {
        let mut d = NewDecision {
            title: "Approve FY2026-27 budget".into(),
            body: DecisionBody::Board,
            decided_on: NaiveDate::from_ymd_opt(2026, 3, 20).unwrap(),
            responsible: EmployeeId::new(),
            rationale: "Balanced plan within appropriation.".into(),
            supporting_documents: vec![],
        };
        assert!(d.validate().is_err());
        d.supporting_documents.push(DocumentId::new());
        assert!(d.validate().is_ok());
    }

    #[test]
    fn status_transitions() {
        use DecisionStatus::*;
        assert!(transition(Recorded, InImplementation).is_ok());
        assert!(transition(InImplementation, Implemented).is_ok());
        assert!(transition(Implemented, Superseded).is_ok());
        assert!(transition(Superseded, Recorded).is_err());
        assert!(transition(Implemented, Recorded).is_err());
    }
}
