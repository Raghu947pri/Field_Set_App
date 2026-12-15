//! # orbital-core
//!
//! Shared building blocks for every ORBITAL crate:
//!
//! * [`ids`] — strongly typed UUID identifiers so that, for example, an
//!   [`ids::EmployeeId`] can never be passed where a [`ids::ProjectId`] is expected;
//! * [`money`] — exact, integer minor-unit monetary amounts with currency checks;
//! * [`error`] — the shared [`DomainError`] used by all domain crates;
//! * [`text_enum!`] — a macro for string-backed enumerations that are stored in
//!   PostgreSQL as `TEXT` with `CHECK` constraints and exposed through the API;
//! * [`rng`] — a small deterministic generator used for reproducible seed data;
//! * [`validate`], [`paging`], [`audit`] and [`percent`] helpers.
//!
//! ORBITAL is a fictional organisation. Nothing in this workspace represents a
//! real government agency or company.

pub mod audit;
pub mod error;
pub mod ids;
pub mod money;
pub mod paging;
pub mod percent;
pub mod rng;
pub mod validate;

mod enums;

pub use error::{DomainError, DomainResult};
pub use money::{Currency, Money};
pub use percent::Percent;

/// Statement attached to every user-facing surface of the platform.
pub const FICTION_DISCLAIMER: &str = "ORBITAL is a fictional, independent organisation created for \
simulation, training and research purposes. It does not represent any real government agency \
or company, and its people, programmes and figures are invented.";

#[doc(hidden)]
pub mod __private {
    //! Re-exports used by exported macros; not part of the public API.
    pub use serde;
}
