//! Routing: which offices review a request, in which order.
//!
//! Segregation of duties: submitting a request counts as the requester's own
//! endorsement, so generic endorsement steps for the requester's office are
//! omitted; the requester never holds an approval or concurrence step on their
//! own request (such steps become a recorded "own sign-off" assessment and an
//! independent authority decides); and when the CQSO requests something
//! safety-critical — leaving no independent safety authority in the
//! executive — the Board decides.

use orbital_core::{DomainError, DomainResult, Money};
use orbital_executive::AuthorityMatrix;
use orbital_organisation::ExecutiveOffice;

use crate::model::{Approver, PlannedStep, RequestKind, StepKind};

/// Facts that determine a request's review chain.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RoutingInput {
    /// Kind of request.
    pub kind: RequestKind,
    /// Executive office whose portfolio the request belongs to.
    pub portfolio_office: ExecutiveOffice,
    /// Office held by the requester, if any (used to prevent self-approval).
    pub requester_office: Option<ExecutiveOffice>,
    /// Amount, required for financial kinds.
    pub amount: Option<Money>,
    /// Whether the request affects safety (adds CQSO concurrence).
    pub safety_critical: bool,
    /// Whether the Board must decide regardless of amount.
    pub board_required: bool,
}

/// The executive review chain for programme proposals (specification
/// section 20); the CEO's final review is added by the escalation rules.
pub const PROGRAMME_REVIEW_CHAIN: [(ExecutiveOffice, StepKind, &str); 7] = [
    (
        ExecutiveOffice::Cso,
        StepKind::Assessment,
        "Define and assess the scientific objectives",
    ),
    (
        ExecutiveOffice::Cto,
        StepKind::Assessment,
        "Evaluate the technical requirements",
    ),
    (
        ExecutiveOffice::Cmoo,
        StepKind::Assessment,
        "Evaluate mission operations",
    ),
    (
        ExecutiveOffice::Cmio,
        StepKind::Assessment,
        "Evaluate manufacturing capacity",
    ),
    (
        ExecutiveOffice::Cfo,
        StepKind::Concurrence,
        "Evaluate the budget",
    ),
    (
        ExecutiveOffice::Cpsco,
        StepKind::Assessment,
        "Evaluate procurement requirements",
    ),
    (
        ExecutiveOffice::Cqso,
        StepKind::Concurrence,
        "Evaluate quality and safety requirements",
    ),
];

struct Route<'a> {
    input: &'a RoutingInput,
    authority: &'a AuthorityMatrix,
    steps: Vec<(StepKind, Approver, String)>,
}

impl<'a> Route<'a> {
    fn push(&mut self, kind: StepKind, approver: Approver, purpose: &str) {
        // Merge with an identical consecutive approver, keeping the stronger kind.
        if let Some(last) = self.steps.last_mut()
            && last.1 == approver
        {
            last.0 = last.0.stronger(kind);
            last.2 = format!("{}; {}", last.2, purpose);
            return;
        }
        self.steps.push((kind, approver, purpose.to_owned()));
    }

    fn office(&mut self, kind: StepKind, office: ExecutiveOffice, purpose: &str) {
        self.push(kind, Approver::Office(office), purpose);
    }

    fn is_requester(&self, office: ExecutiveOffice) -> bool {
        self.input.requester_office == Some(office)
    }

    /// Generic endorsement by an office; omitted when that office submitted the request.
    fn endorse(&mut self, office: ExecutiveOffice, purpose: &str) {
        if !self.is_requester(office) {
            self.office(StepKind::Assessment, office, purpose);
        }
    }

    fn within(&self, office: ExecutiveOffice) -> bool {
        self.input
            .amount
            .is_none_or(|a| self.authority.within(office, a))
    }

    fn has(&self, approver: Approver) -> bool {
        self.steps.iter().any(|s| s.1 == approver)
    }

    /// CQSO concurrence for safety-critical requests (once).
    fn safety_concurrence(&mut self) {
        if self.input.safety_critical && !self.has(Approver::Office(ExecutiveOffice::Cqso)) {
            self.office(
                StepKind::Concurrence,
                ExecutiveOffice::Cqso,
                "Concur that safety requirements are met",
            );
        }
    }

    /// Adds the final decision, starting with `office` and escalating
    /// (any office → CEO → Board) while the candidate lacks authority or is the
    /// requester. Offices passed over on authority grounds record a concurrence.
    fn final_decision(&mut self, office: ExecutiveOffice) {
        self.safety_concurrence();
        let mut candidate = office;
        let decider = loop {
            if self.within(candidate) && !self.is_requester(candidate) {
                break Approver::Office(candidate);
            }
            if !self.is_requester(candidate) {
                let purpose = if candidate == ExecutiveOffice::Ceo {
                    "Recommend to the Board"
                } else {
                    "Concur before escalation"
                };
                self.office(StepKind::Concurrence, candidate, purpose);
            }
            if candidate == ExecutiveOffice::Ceo {
                break Approver::Board;
            }
            candidate = ExecutiveOffice::Ceo;
        };
        match decider {
            Approver::Board => self.push(
                StepKind::BoardResolution,
                Approver::Board,
                "Board decision by resolution",
            ),
            Approver::Office(o) => {
                self.office(StepKind::Approval, o, "Final approval");
                if self.input.board_required {
                    self.push(
                        StepKind::BoardResolution,
                        Approver::Board,
                        "Board decision required",
                    );
                }
            }
        }
    }

    /// CFO approval within the CFO's authority, otherwise CFO concurrence and
    /// escalation to the CEO (and the Board above the CEO's authority).
    fn financial_escalation(&mut self) {
        let cfo = ExecutiveOffice::Cfo;
        if self.within(cfo) && !self.is_requester(cfo) {
            self.final_decision(cfo);
            return;
        }
        if !self.is_requester(cfo) {
            self.office(StepKind::Concurrence, cfo, "Financial concurrence");
        }
        self.final_decision(ExecutiveOffice::Ceo);
    }

    /// Segregation of duties: the requester's own concurrence or approval
    /// steps become recorded sign-offs, and a CQSO-requested safety-critical
    /// request goes to the Board.
    fn segregate(&mut self) {
        let Some(requester) = self.input.requester_office else {
            return;
        };
        let mut cqso_self_review = false;
        for step in &mut self.steps {
            if step.1 == Approver::Office(requester)
                && matches!(step.0, StepKind::Concurrence | StepKind::Approval)
            {
                step.0 = StepKind::Assessment;
                step.2 = format!("Requester's own sign-off (not independent): {}", step.2);
                cqso_self_review |= requester == ExecutiveOffice::Cqso;
            }
        }
        if cqso_self_review && !self.has(Approver::Board) {
            self.push(
                StepKind::BoardResolution,
                Approver::Board,
                "Independent safety decision: the CQSO is the requester",
            );
        }
    }

    fn finish(mut self) -> Vec<PlannedStep> {
        self.segregate();
        self.steps
            .into_iter()
            .enumerate()
            .map(|(i, (kind, approver, purpose))| PlannedStep {
                sequence: u16::try_from(i + 1).unwrap_or(u16::MAX),
                kind,
                approver,
                purpose,
            })
            .collect()
    }
}

/// Builds the review chain for a request.
///
/// Errors when a financial kind lacks a positive amount, when the amount is
/// not in the reporting currency, or when the CQSO requests a safety waiver.
pub fn plan_route(
    input: &RoutingInput,
    authority: &AuthorityMatrix,
) -> DomainResult<Vec<PlannedStep>> {
    validate_amount(input, authority)?;
    let mut r = Route {
        input,
        authority,
        steps: Vec::new(),
    };
    let portfolio = input.portfolio_office;

    match input.kind {
        RequestKind::ProgrammeProposal => {
            if !PROGRAMME_REVIEW_CHAIN
                .iter()
                .any(|(o, _, _)| *o == portfolio)
                && portfolio != ExecutiveOffice::Ceo
            {
                r.endorse(portfolio, "Sponsor endorsement");
            }
            for (office, kind, purpose) in PROGRAMME_REVIEW_CHAIN {
                r.office(kind, office, purpose);
            }
            r.final_decision(ExecutiveOffice::Ceo);
        }
        RequestKind::BudgetAllocation => {
            r.endorse(portfolio, "Budget-holder endorsement");
            r.financial_escalation();
        }
        RequestKind::Expenditure => {
            if r.within(portfolio) && !r.is_requester(portfolio) {
                r.final_decision(portfolio);
            } else {
                r.endorse(portfolio, "Budget-holder endorsement");
                r.financial_escalation();
            }
        }
        RequestKind::TechnicalChange => {
            if portfolio != ExecutiveOffice::Cto {
                r.endorse(portfolio, "Sponsor endorsement");
            }
            if input.amount.is_some_and(|a| a.minor() > 0) && !r.is_requester(ExecutiveOffice::Cfo)
            {
                r.office(
                    StepKind::Concurrence,
                    ExecutiveOffice::Cfo,
                    "Concur with the cost impact",
                );
            }
            r.final_decision(ExecutiveOffice::Cto);
        }
        RequestKind::SafetyWaiver => {
            // The CQSO is the sole authority for safety waivers: no escalation,
            // no override, and the CQSO may not waive a requirement they requested.
            if r.is_requester(ExecutiveOffice::Cqso) {
                return Err(DomainError::forbidden(
                    "the CQSO cannot decide a safety waiver they requested; it must be raised by the responsible programme",
                ));
            }
            if portfolio != ExecutiveOffice::Cqso {
                r.endorse(portfolio, "Sponsor endorsement");
            }
            r.office(
                StepKind::Approval,
                ExecutiveOffice::Cqso,
                "Decide the safety waiver",
            );
        }
        RequestKind::Policy => {
            if portfolio != ExecutiveOffice::Ceo {
                r.endorse(portfolio, "Policy owner endorsement");
            }
            r.final_decision(ExecutiveOffice::Ceo);
        }
    }
    Ok(r.finish())
}

fn validate_amount(input: &RoutingInput, authority: &AuthorityMatrix) -> DomainResult<()> {
    match input.amount {
        Some(a) if a.currency() != authority.currency() => Err(DomainError::validation(format!(
            "amounts must be in the reporting currency {}",
            authority.currency()
        ))),
        Some(a) if a.is_negative() => Err(DomainError::validation("amounts cannot be negative")),
        Some(a) if a.is_zero() && input.kind.requires_amount() => {
            Err(DomainError::validation("a positive amount is required"))
        }
        None if input.kind.requires_amount() => Err(DomainError::validation(format!(
            "a {} needs an amount",
            input.kind.label()
        ))),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use orbital_core::Currency;

    use super::*;

    fn usd(major: i64) -> Option<Money> {
        Some(Money::from_major(major, Currency::USD).unwrap())
    }

    fn input(kind: RequestKind, portfolio: ExecutiveOffice, amount: Option<Money>) -> RoutingInput {
        RoutingInput {
            kind,
            portfolio_office: portfolio,
            requester_office: None,
            amount,
            safety_critical: false,
            board_required: false,
        }
    }

    fn labels(steps: &[PlannedStep]) -> Vec<String> {
        steps.iter().map(|s| s.approver.label()).collect()
    }

    fn kinds(steps: &[PlannedStep]) -> Vec<StepKind> {
        steps.iter().map(|s| s.kind).collect()
    }

    fn matrix() -> AuthorityMatrix {
        AuthorityMatrix::defaults(Currency::USD)
    }

    const BOARD: &str = "Board of Directors";

    #[test]
    fn programme_proposal_follows_section_20_chain_and_board_above_ceo_limit() {
        let steps = plan_route(
            &input(
                RequestKind::ProgrammeProposal,
                ExecutiveOffice::Cso,
                usd(420_000_000),
            ),
            &matrix(),
        )
        .unwrap();
        assert_eq!(
            labels(&steps),
            [
                "CSO", "CTO", "CMOO", "CMIO", "CFO", "CPSCO", "CQSO", "CEO", BOARD
            ]
        );
        assert_eq!(
            steps[7].kind,
            StepKind::Concurrence,
            "CEO recommends to the Board"
        );
        assert_eq!(steps[8].kind, StepKind::BoardResolution);
        assert!(
            steps
                .iter()
                .enumerate()
                .all(|(i, s)| usize::from(s.sequence) == i + 1)
        );
    }

    #[test]
    fn programme_within_ceo_authority_is_approved_by_ceo() {
        let steps = plan_route(
            &input(
                RequestKind::ProgrammeProposal,
                ExecutiveOffice::Cso,
                usd(80_000_000),
            ),
            &matrix(),
        )
        .unwrap();
        assert_eq!(labels(&steps).last().unwrap(), "CEO");
        assert_eq!(steps.last().unwrap().kind, StepKind::Approval);
    }

    #[test]
    fn programme_sponsored_outside_chain_gets_sponsor_endorsement_first() {
        let steps = plan_route(
            &input(
                RequestKind::ProgrammeProposal,
                ExecutiveOffice::Cico,
                usd(30_000_000),
            ),
            &matrix(),
        )
        .unwrap();
        assert_eq!(labels(&steps)[0], "CICO");
        assert_eq!(steps.len(), 9);
    }

    #[test]
    fn programme_requested_by_cfo_keeps_independent_final_decision() {
        let mut i = input(
            RequestKind::ProgrammeProposal,
            ExecutiveOffice::Cso,
            usd(40_000_000),
        );
        i.requester_office = Some(ExecutiveOffice::Cfo);
        let steps = plan_route(&i, &matrix()).unwrap();
        assert_eq!(steps[4].approver.label(), "CFO");
        assert_eq!(
            steps[4].kind,
            StepKind::Assessment,
            "own sign-off is not a concurrence"
        );
        assert_eq!(steps.last().unwrap().approver.label(), "CEO");
        assert_eq!(steps.last().unwrap().kind, StepKind::Approval);
    }

    #[test]
    fn expenditure_within_portfolio_limit_is_approved_by_budget_holder() {
        let steps = plan_route(
            &input(
                RequestKind::Expenditure,
                ExecutiveOffice::Cmio,
                usd(12_000_000),
            ),
            &matrix(),
        )
        .unwrap();
        assert_eq!(labels(&steps), ["CMIO"]);
        assert_eq!(kinds(&steps), [StepKind::Approval]);
    }

    #[test]
    fn expenditure_above_portfolio_limit_escalates_to_cfo_then_ceo_then_board() {
        let m = matrix();
        let steps = plan_route(
            &input(
                RequestKind::Expenditure,
                ExecutiveOffice::Chro,
                usd(8_000_000),
            ),
            &m,
        )
        .unwrap();
        assert_eq!(labels(&steps), ["CHRO", "CFO"]);
        assert_eq!(kinds(&steps), [StepKind::Assessment, StepKind::Approval]);
        let steps = plan_route(
            &input(
                RequestKind::Expenditure,
                ExecutiveOffice::Cto,
                usd(75_000_000),
            ),
            &m,
        )
        .unwrap();
        assert_eq!(labels(&steps), ["CTO", "CFO", "CEO"]);
        assert_eq!(
            kinds(&steps),
            [
                StepKind::Assessment,
                StepKind::Concurrence,
                StepKind::Approval
            ]
        );
        let steps = plan_route(
            &input(
                RequestKind::Expenditure,
                ExecutiveOffice::Cto,
                usd(300_000_000),
            ),
            &m,
        )
        .unwrap();
        assert_eq!(labels(&steps), ["CTO", "CFO", "CEO", BOARD]);
        assert_eq!(steps[2].kind, StepKind::Concurrence);
    }

    #[test]
    fn no_self_approval() {
        let m = matrix();
        // Own expenditure within own limit goes to the CFO.
        let mut i = input(
            RequestKind::Expenditure,
            ExecutiveOffice::Cmio,
            usd(1_000_000),
        );
        i.requester_office = Some(ExecutiveOffice::Cmio);
        let steps = plan_route(&i, &m).unwrap();
        assert_eq!(labels(&steps), ["CFO"]);
        assert_eq!(kinds(&steps), [StepKind::Approval]);
        // The CFO's own expenditure goes to the CEO.
        let mut i = input(
            RequestKind::Expenditure,
            ExecutiveOffice::Cfo,
            usd(1_000_000),
        );
        i.requester_office = Some(ExecutiveOffice::Cfo);
        assert_eq!(labels(&plan_route(&i, &m).unwrap()), ["CEO"]);
        // The CEO's own policy goes to the Board.
        let mut i = input(RequestKind::Policy, ExecutiveOffice::Ceo, None);
        i.requester_office = Some(ExecutiveOffice::Ceo);
        let steps = plan_route(&i, &m).unwrap();
        assert_eq!(labels(&steps), [BOARD]);
        // Nobody ever holds an approval or concurrence on their own request.
        for kind in RequestKind::ALL {
            for office in ExecutiveOffice::ALL {
                let mut i = input(
                    *kind,
                    *office,
                    if kind.requires_amount() {
                        usd(30_000_000)
                    } else {
                        None
                    },
                );
                i.requester_office = Some(*office);
                i.safety_critical = true;
                if let Ok(steps) = plan_route(&i, &m) {
                    assert!(
                        steps.iter().all(|s| s.approver != Approver::Office(*office)
                            || s.kind == StepKind::Assessment),
                        "{kind:?} by {office:?}: {steps:?}"
                    );
                    let last = steps.last().unwrap();
                    assert!(matches!(
                        last.kind,
                        StepKind::Approval | StepKind::BoardResolution
                    ));
                }
            }
        }
    }

    #[test]
    fn budget_allocation_escalation() {
        let m = matrix();
        let steps = plan_route(
            &input(
                RequestKind::BudgetAllocation,
                ExecutiveOffice::Cifo,
                usd(60_000_000),
            ),
            &m,
        )
        .unwrap();
        assert_eq!(labels(&steps), ["CIFO", "CFO", "CEO"]);
        let steps = plan_route(
            &input(
                RequestKind::BudgetAllocation,
                ExecutiveOffice::Cifo,
                usd(20_000_000),
            ),
            &m,
        )
        .unwrap();
        assert_eq!(labels(&steps), ["CIFO", "CFO"]);
        assert_eq!(steps[1].kind, StepKind::Approval);
    }

    #[test]
    fn safety_critical_requests_always_include_cqso_before_final_decision() {
        let m = matrix();
        let mut i = input(RequestKind::TechnicalChange, ExecutiveOffice::Cto, None);
        i.safety_critical = true;
        let steps = plan_route(&i, &m).unwrap();
        assert_eq!(labels(&steps), ["CQSO", "CTO"]);
        assert_eq!(steps[0].kind, StepKind::Concurrence);

        let mut i = input(
            RequestKind::Expenditure,
            ExecutiveOffice::Cmio,
            usd(2_000_000),
        );
        i.safety_critical = true;
        assert_eq!(labels(&plan_route(&i, &m).unwrap()), ["CQSO", "CMIO"]);

        let mut i = input(
            RequestKind::BudgetAllocation,
            ExecutiveOffice::Cto,
            usd(90_000_000),
        );
        i.safety_critical = true;
        assert_eq!(
            labels(&plan_route(&i, &m).unwrap()),
            ["CTO", "CFO", "CQSO", "CEO"]
        );

        // When the CQSO is the requester there is no independent safety
        // authority in the executive, so the Board decides.
        let mut i = input(
            RequestKind::Expenditure,
            ExecutiveOffice::Cqso,
            usd(1_000_000),
        );
        i.safety_critical = true;
        i.requester_office = Some(ExecutiveOffice::Cqso);
        let steps = plan_route(&i, &m).unwrap();
        assert_eq!(steps.last().unwrap().kind, StepKind::BoardResolution);
    }

    #[test]
    fn technical_change_with_cost_needs_cfo_and_escalates_above_cto_limit() {
        let m = matrix();
        let steps = plan_route(
            &input(
                RequestKind::TechnicalChange,
                ExecutiveOffice::Cmio,
                usd(5_000_000),
            ),
            &m,
        )
        .unwrap();
        assert_eq!(labels(&steps), ["CMIO", "CFO", "CTO"]);
        let steps = plan_route(
            &input(
                RequestKind::TechnicalChange,
                ExecutiveOffice::Cto,
                usd(40_000_000),
            ),
            &m,
        )
        .unwrap();
        assert_eq!(labels(&steps), ["CFO", "CTO", "CEO"]);
        assert_eq!(steps[1].kind, StepKind::Concurrence);
    }

    #[test]
    fn safety_waivers_are_decided_only_by_the_cqso() {
        let m = matrix();
        let steps = plan_route(
            &input(RequestKind::SafetyWaiver, ExecutiveOffice::Cmio, None),
            &m,
        )
        .unwrap();
        assert_eq!(labels(&steps), ["CMIO", "CQSO"]);
        assert_eq!(steps[1].kind, StepKind::Approval);
        let mut own = input(RequestKind::SafetyWaiver, ExecutiveOffice::Cmio, None);
        own.requester_office = Some(ExecutiveOffice::Cqso);
        assert!(plan_route(&own, &m).is_err());
    }

    #[test]
    fn amount_validation() {
        let m = matrix();
        assert!(
            plan_route(
                &input(RequestKind::Expenditure, ExecutiveOffice::Cto, None),
                &m
            )
            .is_err()
        );
        assert!(
            plan_route(
                &input(RequestKind::Expenditure, ExecutiveOffice::Cto, usd(0)),
                &m
            )
            .is_err()
        );
        let eur = Some(Money::new(100, Currency::EUR));
        assert!(
            plan_route(
                &input(RequestKind::Expenditure, ExecutiveOffice::Cto, eur),
                &m
            )
            .is_err()
        );
    }

    #[test]
    fn board_required_flag_adds_board_after_final_approval() {
        let mut i = input(RequestKind::Policy, ExecutiveOffice::Clrao, None);
        i.board_required = true;
        let steps = plan_route(&i, &matrix()).unwrap();
        assert_eq!(labels(&steps), ["CLRAO", "CEO", BOARD]);
    }
}
