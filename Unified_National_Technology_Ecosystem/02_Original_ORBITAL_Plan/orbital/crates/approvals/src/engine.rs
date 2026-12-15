//! Applying decisions to a request's review chain.

use serde::Serialize;

use orbital_core::ids::UserId;
use orbital_core::{DomainError, DomainResult, text_enum};
use orbital_governance::ResolutionStatus;
use orbital_organisation::ExecutiveOffice;

use crate::model::{Approver, PlannedStep, RequestStatus, StepKind, StepStatus};

/// Current state of one step.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct StepState {
    /// Position in the chain.
    pub sequence: u16,
    /// Nature of the step.
    pub kind: StepKind,
    /// Who decides it.
    pub approver: Approver,
    /// Current status.
    pub status: StepStatus,
}

/// The person attempting to decide a step.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DecisionActor {
    /// The user account.
    pub user: UserId,
    /// The executive office the user currently holds, if any.
    pub office: Option<ExecutiveOffice>,
    /// False for service accounts and AI components, which may never decide.
    pub is_human: bool,
    /// Whether the user submitted the request.
    pub is_requester: bool,
}

text_enum! {
    /// A reviewer's decision.
    pub enum StepDecision {
        /// Approve, endorse or concur.
        Approve => ("approve", "Approve"),
        /// Reject.
        Reject => ("reject", "Reject"),
    }
}

/// The effect of a decision on the request.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Progress {
    /// The chain moved on; `next_sequence` is now pending.
    Advanced {
        /// The newly pending step.
        next_sequence: u16,
    },
    /// Every step is approved.
    Completed,
    /// The request was rejected.
    Rejected,
}

/// Initial states: the first step pending, the rest waiting.
pub fn initial_states(planned: &[PlannedStep]) -> Vec<StepState> {
    planned
        .iter()
        .enumerate()
        .map(|(i, p)| StepState {
            sequence: p.sequence,
            kind: p.kind,
            approver: p.approver,
            status: if i == 0 {
                StepStatus::Pending
            } else {
                StepStatus::Waiting
            },
        })
        .collect()
}

/// The step awaiting a decision, if any.
pub fn pending_step(steps: &[StepState]) -> Option<&StepState> {
    steps.iter().find(|s| s.status == StepStatus::Pending)
}

/// Applies a decision by an individual.
///
/// While a safety hold is active only the CQSO may decide (so that the CQSO
/// can, for example, reject a request under hold); everyone else is blocked.
pub fn decide(
    steps: &mut [StepState],
    sequence: u16,
    actor: &DecisionActor,
    decision: StepDecision,
    hold_active: bool,
) -> DomainResult<Progress> {
    if !actor.is_human {
        return Err(DomainError::forbidden(
            "automated and AI actors may recommend but never decide approvals",
        ));
    }
    if hold_active && actor.office != Some(ExecutiveOffice::Cqso) {
        return Err(DomainError::conflict(
            "the request is under a CQSO safety hold; no approval can proceed until the CQSO releases it",
        ));
    }
    let index = position(steps, sequence)?;
    let step = steps[index];
    if step.status != StepStatus::Pending {
        return Err(DomainError::conflict(format!(
            "step {sequence} is not awaiting a decision (it is {})",
            step.status.label()
        )));
    }
    match step.approver {
        Approver::Board => {
            return Err(DomainError::forbidden(
                "this step is decided by the Board of Directors through a resolution",
            ));
        }
        Approver::Office(office) if actor.office != Some(office) => {
            return Err(DomainError::forbidden(format!(
                "step {sequence} must be decided by the {}",
                office.label()
            )));
        }
        Approver::Office(_) => {}
    }
    if actor.is_requester && matches!(step.kind, StepKind::Approval | StepKind::Concurrence) {
        return Err(DomainError::forbidden(
            "you cannot approve or concur with your own request",
        ));
    }
    Ok(apply(steps, index, decision))
}

/// Applies the outcome of a Board resolution to a board step.
pub fn decide_by_board(
    steps: &mut [StepState],
    sequence: u16,
    outcome: ResolutionStatus,
) -> DomainResult<Progress> {
    let index = position(steps, sequence)?;
    let step = steps[index];
    if step.approver != Approver::Board || step.status != StepStatus::Pending {
        return Err(DomainError::conflict(format!(
            "step {sequence} is not a pending Board step"
        )));
    }
    let decision = match outcome {
        ResolutionStatus::Passed => StepDecision::Approve,
        ResolutionStatus::Rejected | ResolutionStatus::Lapsed => StepDecision::Reject,
        other => {
            return Err(DomainError::conflict(format!(
                "a resolution that is {} has not decided the step",
                other.label()
            )));
        }
    };
    Ok(apply(steps, index, decision))
}

/// Cancels every open step of a request being withdrawn.
pub fn withdraw(steps: &mut [StepState]) -> DomainResult<()> {
    if derive_status(steps, false, false).is_final() {
        return Err(DomainError::conflict(
            "a decided request cannot be withdrawn",
        ));
    }
    for s in steps.iter_mut() {
        if matches!(s.status, StepStatus::Pending | StepStatus::Waiting) {
            s.status = StepStatus::Cancelled;
        }
    }
    Ok(())
}

/// Derives the request status from its steps and safety holds.
pub fn derive_status(steps: &[StepState], hold_active: bool, withdrawn: bool) -> RequestStatus {
    if withdrawn {
        RequestStatus::Withdrawn
    } else if steps.iter().any(|s| s.status == StepStatus::Rejected) {
        RequestStatus::Rejected
    } else if hold_active {
        RequestStatus::OnHold
    } else if !steps.is_empty() && steps.iter().all(|s| s.status == StepStatus::Approved) {
        RequestStatus::Approved
    } else {
        RequestStatus::InReview
    }
}

fn position(steps: &[StepState], sequence: u16) -> DomainResult<usize> {
    steps
        .iter()
        .position(|s| s.sequence == sequence)
        .ok_or_else(|| DomainError::not_found("approval step", sequence.to_string()))
}

fn apply(steps: &mut [StepState], index: usize, decision: StepDecision) -> Progress {
    match decision {
        StepDecision::Approve => {
            steps[index].status = StepStatus::Approved;
            match steps.get_mut(index + 1) {
                Some(next) => {
                    next.status = StepStatus::Pending;
                    Progress::Advanced {
                        next_sequence: next.sequence,
                    }
                }
                None => Progress::Completed,
            }
        }
        StepDecision::Reject => {
            steps[index].status = StepStatus::Rejected;
            for later in steps.iter_mut().skip(index + 1) {
                later.status = StepStatus::Cancelled;
            }
            Progress::Rejected
        }
    }
}

#[cfg(test)]
mod tests {
    use orbital_core::{Currency, Money};
    use orbital_executive::AuthorityMatrix;

    use super::*;
    use crate::model::RequestKind;
    use crate::routing::{RoutingInput, plan_route};

    fn actor(office: ExecutiveOffice) -> DecisionActor {
        DecisionActor {
            user: UserId::new(),
            office: Some(office),
            is_human: true,
            is_requester: false,
        }
    }

    fn lunar_programme() -> Vec<StepState> {
        let input = RoutingInput {
            kind: RequestKind::ProgrammeProposal,
            portfolio_office: ExecutiveOffice::Cso,
            requester_office: Some(ExecutiveOffice::Cso),
            amount: Some(Money::from_major(420_000_000, Currency::USD).unwrap()),
            safety_critical: true,
            board_required: false,
        };
        initial_states(&plan_route(&input, &AuthorityMatrix::defaults(Currency::USD)).unwrap())
    }

    #[test]
    fn full_programme_chain_to_board_approval() {
        use ExecutiveOffice::*;
        let mut steps = lunar_programme();
        for (seq, office) in [
            (1, Cso),
            (2, Cto),
            (3, Cmoo),
            (4, Cmio),
            (5, Cfo),
            (6, Cpsco),
            (7, Cqso),
            (8, Ceo),
        ] {
            let mut who = actor(office);
            who.is_requester = office == Cso; // the CSO's own assessment step is allowed
            let progress = decide(&mut steps, seq, &who, StepDecision::Approve, false).unwrap();
            assert_eq!(
                progress,
                Progress::Advanced {
                    next_sequence: seq + 1
                }
            );
        }
        assert_eq!(derive_status(&steps, false, false), RequestStatus::InReview);
        // Nobody can decide the Board step individually, not even the CEO.
        assert!(decide(&mut steps, 9, &actor(Ceo), StepDecision::Approve, false).is_err());
        assert_eq!(
            decide_by_board(&mut steps, 9, ResolutionStatus::Passed).unwrap(),
            Progress::Completed
        );
        assert_eq!(derive_status(&steps, false, false), RequestStatus::Approved);
    }

    #[test]
    fn steps_must_be_decided_in_order_by_the_right_office() {
        let mut steps = lunar_programme();
        let err = decide(
            &mut steps,
            2,
            &actor(ExecutiveOffice::Cto),
            StepDecision::Approve,
            false,
        )
        .unwrap_err();
        assert!(
            matches!(err, DomainError::Conflict(_)),
            "out of order: {err}"
        );
        let err = decide(
            &mut steps,
            1,
            &actor(ExecutiveOffice::Cto),
            StepDecision::Approve,
            false,
        )
        .unwrap_err();
        assert!(
            matches!(err, DomainError::Forbidden(_)),
            "wrong office: {err}"
        );
        let mut no_office = actor(ExecutiveOffice::Cso);
        no_office.office = None;
        assert!(decide(&mut steps, 1, &no_office, StepDecision::Approve, false).is_err());
        assert!(
            decide(
                &mut steps,
                42,
                &actor(ExecutiveOffice::Cso),
                StepDecision::Approve,
                false
            )
            .is_err()
        );
    }

    #[test]
    fn ai_and_service_accounts_cannot_decide() {
        let mut steps = lunar_programme();
        let mut bot = actor(ExecutiveOffice::Cso);
        bot.is_human = false;
        let err = decide(&mut steps, 1, &bot, StepDecision::Approve, false).unwrap_err();
        assert!(matches!(err, DomainError::Forbidden(_)));
    }

    #[test]
    fn rejection_cancels_remaining_steps() {
        let mut steps = lunar_programme();
        decide(
            &mut steps,
            1,
            &actor(ExecutiveOffice::Cso),
            StepDecision::Approve,
            false,
        )
        .unwrap();
        assert_eq!(
            decide(
                &mut steps,
                2,
                &actor(ExecutiveOffice::Cto),
                StepDecision::Reject,
                false
            )
            .unwrap(),
            Progress::Rejected
        );
        assert!(steps[2..].iter().all(|s| s.status == StepStatus::Cancelled));
        assert_eq!(derive_status(&steps, false, false), RequestStatus::Rejected);
        assert!(withdraw(&mut steps).is_err());
    }

    #[test]
    fn safety_hold_blocks_everyone_but_the_cqso_and_prevents_approval() {
        use ExecutiveOffice::*;
        let mut steps = lunar_programme();
        for (seq, office) in [
            (1, Cso),
            (2, Cto),
            (3, Cmoo),
            (4, Cmio),
            (5, Cfo),
            (6, Cpsco),
        ] {
            decide(
                &mut steps,
                seq,
                &actor(office),
                StepDecision::Approve,
                false,
            )
            .unwrap();
        }
        // CQSO places a hold: the CEO and CFO are blocked even for their own steps.
        assert!(decide(&mut steps, 7, &actor(Ceo), StepDecision::Approve, true).is_err());
        assert_eq!(derive_status(&steps, true, false), RequestStatus::OnHold);
        // The CQSO may still decide during the hold.
        decide(&mut steps, 7, &actor(Cqso), StepDecision::Approve, true).unwrap();
        let err = decide(&mut steps, 8, &actor(Ceo), StepDecision::Approve, true).unwrap_err();
        assert!(err.to_string().contains("safety hold"));
        // After release the chain continues.
        decide(&mut steps, 8, &actor(Ceo), StepDecision::Approve, false).unwrap();
        decide_by_board(&mut steps, 9, ResolutionStatus::Passed).unwrap();
        // Even with every step approved, an active hold keeps the request on hold.
        assert_eq!(derive_status(&steps, true, false), RequestStatus::OnHold);
        assert_eq!(derive_status(&steps, false, false), RequestStatus::Approved);
    }

    #[test]
    fn board_outcomes_and_withdrawal() {
        let mut steps = lunar_programme();
        for s in steps.iter_mut().take(8) {
            s.status = StepStatus::Approved;
        }
        steps[8].status = StepStatus::Pending;
        assert!(decide_by_board(&mut steps, 9, ResolutionStatus::Open).is_err());
        assert_eq!(
            decide_by_board(&mut steps, 9, ResolutionStatus::Lapsed).unwrap(),
            Progress::Rejected
        );

        let mut fresh = lunar_programme();
        withdraw(&mut fresh).unwrap();
        assert!(fresh.iter().all(|s| s.status == StepStatus::Cancelled));
        assert_eq!(derive_status(&fresh, false, true), RequestStatus::Withdrawn);
    }

    #[test]
    fn requester_cannot_concur_with_own_request() {
        let mut steps = vec![StepState {
            sequence: 1,
            kind: StepKind::Concurrence,
            approver: Approver::Office(ExecutiveOffice::Cfo),
            status: StepStatus::Pending,
        }];
        let mut cfo = actor(ExecutiveOffice::Cfo);
        cfo.is_requester = true;
        assert!(matches!(
            decide(&mut steps, 1, &cfo, StepDecision::Approve, false),
            Err(DomainError::Forbidden(_))
        ));
    }
}
