//! Approval vocabulary.

use serde::Serialize;

use orbital_core::text_enum;
use orbital_organisation::ExecutiveOffice;

text_enum! {
    /// What is being approved.
    pub enum RequestKind {
        /// A new programme (the cross-executive review chain of the specification, section 20).
        ProgrammeProposal => ("programme_proposal", "Programme proposal"),
        /// A new or changed budget allocation.
        BudgetAllocation => ("budget_allocation", "Budget allocation"),
        /// Spending against an approved budget.
        Expenditure => ("expenditure", "Expenditure"),
        /// A change to an engineering baseline.
        TechnicalChange => ("technical_change", "Technical baseline change"),
        /// A deviation from a safety requirement (CQSO authority only).
        SafetyWaiver => ("safety_waiver", "Safety waiver"),
        /// An organisational policy.
        Policy => ("policy", "Policy"),
    }
}

impl RequestKind {
    /// Whether the kind requires a monetary amount.
    pub const fn requires_amount(self) -> bool {
        matches!(
            self,
            RequestKind::ProgrammeProposal
                | RequestKind::BudgetAllocation
                | RequestKind::Expenditure
        )
    }
}

text_enum! {
    /// Status of an approval request.
    pub enum RequestStatus {
        /// Moving through its review chain.
        InReview => ("in_review", "In review"),
        /// Paused by an active CQSO safety hold.
        OnHold => ("on_hold", "On safety hold"),
        /// Every step approved and no safety hold active.
        Approved => ("approved", "Approved"),
        /// Rejected at some step.
        Rejected => ("rejected", "Rejected"),
        /// Withdrawn by the requester.
        Withdrawn => ("withdrawn", "Withdrawn"),
    }
}

impl RequestStatus {
    /// Whether no further decisions can be taken.
    pub const fn is_final(self) -> bool {
        matches!(
            self,
            RequestStatus::Approved | RequestStatus::Rejected | RequestStatus::Withdrawn
        )
    }
}

text_enum! {
    /// Nature of a review step.
    pub enum StepKind {
        /// Evaluate and endorse (or reject) within the reviewer's domain.
        Assessment => ("assessment", "Assessment"),
        /// Mandatory agreement of a control function (CFO financial, CQSO safety).
        Concurrence => ("concurrence", "Concurrence"),
        /// Final decision by the authority holding sufficient delegated power.
        Approval => ("approval", "Approval"),
        /// Decision of the Board of Directors by resolution.
        BoardResolution => ("board_resolution", "Board resolution"),
    }
}

impl StepKind {
    /// Relative strength used when merging duplicate consecutive steps.
    const fn strength(self) -> u8 {
        match self {
            StepKind::Assessment => 0,
            StepKind::Concurrence => 1,
            StepKind::Approval => 2,
            StepKind::BoardResolution => 3,
        }
    }

    /// The stronger of two kinds.
    pub const fn stronger(self, other: StepKind) -> StepKind {
        if self.strength() >= other.strength() {
            self
        } else {
            other
        }
    }
}

text_enum! {
    /// Status of a review step.
    pub enum StepStatus {
        /// Earlier steps are still open.
        Waiting => ("waiting", "Waiting"),
        /// Awaiting this step's decision.
        Pending => ("pending", "Pending"),
        /// Approved (endorsed, concurred, approved or carried).
        Approved => ("approved", "Approved"),
        /// Rejected.
        Rejected => ("rejected", "Rejected"),
        /// Not reached because the request was rejected or withdrawn.
        Cancelled => ("cancelled", "Cancelled"),
    }
}

/// Who decides a step.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
pub enum Approver {
    /// The holder of an executive office.
    Office(ExecutiveOffice),
    /// The Board of Directors, by resolution.
    Board,
}

impl Approver {
    /// Display label.
    pub fn label(&self) -> String {
        match self {
            Approver::Office(o) => o.abbreviation().to_owned(),
            Approver::Board => "Board of Directors".to_owned(),
        }
    }
}

/// A step produced by routing.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PlannedStep {
    /// Position in the chain, starting at 1.
    pub sequence: u16,
    /// Nature of the step.
    pub kind: StepKind,
    /// Who decides it.
    pub approver: Approver,
    /// What the approver is asked to do.
    pub purpose: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kind_strength_ordering() {
        assert_eq!(
            StepKind::Assessment.stronger(StepKind::Approval),
            StepKind::Approval
        );
        assert_eq!(
            StepKind::Concurrence.stronger(StepKind::Assessment),
            StepKind::Concurrence
        );
        assert!(RequestKind::Expenditure.requires_amount());
        assert!(!RequestKind::SafetyWaiver.requires_amount());
        assert!(RequestStatus::Approved.is_final());
        assert!(!RequestStatus::OnHold.is_final());
        assert_eq!(Approver::Office(ExecutiveOffice::Cfo).label(), "CFO");
    }
}
