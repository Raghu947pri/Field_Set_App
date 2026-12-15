//! # unte-contracts (reference version)
//!
//! The shared vocabulary that lets the three business divisions of the Unified National
//! Technology Ecosystem (UNTE) refer to each other's things in one way:
//!
//! * [`codes`]: business divisions and division-qualified codes (`ORB-FAC-20`, `SEMI-Z_LITHO`);
//! * [`status`]: the implementation-status tags (EV, ED, ES, P, B) and provenance classes;
//! * [`actors`]: who may recommend, execute and decide (humans decide; AI never does);
//! * [`events`]: event naming, the cross-division event catalogue and the envelope;
//! * [`interfaces`]: the catalogue of the 37 cross-division interfaces of the dependency register.
//!
//! **Status: PROPOSED.** This crate holds types and catalogue data only. Nothing in it connects
//! to a division, and no interface in [`interfaces::INTERFACES`] is implemented. Its test
//! `register_sync` keeps the catalogue identical to the interface index in
//! `10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md`.

#![forbid(unsafe_code)]

pub mod actors;
pub mod codes;
pub mod events;
pub mod interfaces;
pub mod status;

pub use actors::ActorKind;
pub use codes::{BusinessDivision, CodeError, QualifiedCode};
pub use events::{EVENT_TYPES, EventEnvelope, EventNameError, EventType, validate_event_name};
pub use interfaces::{Endpoint, INTERFACES, InterfaceSpec, interface};
pub use status::{ImplementationStatus, Provenance};
