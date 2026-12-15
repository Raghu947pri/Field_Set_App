//! # orbital-organisation
//!
//! The structure of the ORBITAL organisation:
//!
//! * [`hierarchy`] — the eleven hierarchy levels from the Board down to
//!   engineers, scientists, researchers and technicians, and the reporting-line
//!   rules that keep the organisation a single, acyclic tree under the CEO;
//! * [`offices`] — the eighteen executive offices, their mandates,
//!   responsibilities and reporting relationships;
//! * [`structure`] — the departments and divisions, each accountable to an
//!   executive office;
//! * [`facilities`] — the twenty facilities of the industrial campus;
//! * [`employee`] — validation of employee records.
//!
//! The catalogues here are the canonical definition used to seed the database;
//! at runtime the database is the source of truth.

pub mod employee;
pub mod facilities;
pub mod hierarchy;
pub mod offices;
pub mod structure;

pub use facilities::{FacilityKind, FacilitySpec, OperatingStatus};
pub use hierarchy::{EmploymentStatus, HierarchyLevel, JobFamily};
pub use offices::{ExecutiveOffice, OfficeProfile};
pub use structure::{DepartmentSpec, DivisionSpec};
