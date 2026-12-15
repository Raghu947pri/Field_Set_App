//! # orbital-programmes
//!
//! Programme and project management:
//!
//! * [`model`] — programmes, projects, milestones (including the standard
//!   engineering review gates) and their lifecycles;
//! * [`risk`] — the 5×5 risk matrix, bands and escalation routes;
//! * [`evm`] — earned value management (planned/earned value, CPI, SPI, EAC);
//! * [`health`] — the green/amber/red project health rule;
//! * [`proposal`] — the payload of a programme proposal, which becomes a
//!   programme and its projects when the approval chain completes;
//! * [`trl`] — technology readiness levels.

pub mod evm;
pub mod health;
pub mod model;
pub mod proposal;
pub mod risk;
pub mod trl;

pub use health::Health;
pub use model::{MilestoneKind, ProgrammeCategory, ProgrammeStatus, ProjectStatus};
pub use risk::{RiskBand, RiskCategory, RiskScore, RiskStatus};
