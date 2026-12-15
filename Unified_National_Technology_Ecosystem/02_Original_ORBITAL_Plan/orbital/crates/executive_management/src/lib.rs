//! # orbital-executive
//!
//! How the eighteen executives manage:
//!
//! * [`authority`] — the delegation-of-authority matrix (budget authority per
//!   office) and each office's decision domains;
//! * [`kpi`] — the performance indicators shown on executive dashboards. Every
//!   indicator is computed from the central database; this crate defines what
//!   each indicator means and where its data comes from;
//! * [`reporting`] — periodic reporting obligations and performance reviews.
//!
//! The offices themselves are defined in [`orbital_organisation::offices`].

pub mod authority;
pub mod kpi;
pub mod reporting;

pub use authority::{AuthorityMatrix, DecisionDomain};
pub use kpi::{KpiDefinition, KpiDirection, KpiUnit};
pub use orbital_organisation::ExecutiveOffice;
