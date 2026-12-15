//! # orbital-approvals
//!
//! The approval workflow engine that connects ORBITAL's executives, the Board
//! and the CQSO's independent safety oversight.
//!
//! * [`model`] — request kinds, statuses, step kinds and approvers;
//! * [`routing`] — builds the ordered review chain for a request from the
//!   delegation-of-authority matrix (who must assess, concur and approve);
//! * [`engine`] — applies decisions step by step and derives the request status;
//! * [`safety`] — CQSO safety holds.
//!
//! Rules enforced here (and tested):
//!
//! 1. Steps are decided strictly in order; only the holder of the step's office
//!    may decide it. Board steps are decided only by a Board resolution.
//! 2. Only human users decide. Service accounts and AI components may attach
//!    recommendations but can never approve or reject.
//! 3. Nobody gives final approval or concurrence to their own request; routing
//!    escalates the final approval to the requester's superior.
//! 4. Amounts above an office's delegated limit escalate: office → CFO → CEO → Board.
//! 5. Safety-critical requests always require CQSO concurrence; while a CQSO
//!    safety hold is active on the request or its subject, the request cannot
//!    progress or become approved — no budget or schedule approval overrides it.

pub mod engine;
pub mod model;
pub mod routing;
pub mod safety;

pub use engine::{DecisionActor, Progress, StepDecision, StepState};
pub use model::{Approver, PlannedStep, RequestKind, RequestStatus, StepKind, StepStatus};
pub use routing::{RoutingInput, plan_route};
