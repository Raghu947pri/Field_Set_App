//! # ORBITAL simulation framework
//!
//! Shared foundations for every ORBITAL engineering and scientific model:
//!
//! * [`ModelCard`] — the documentation record that must accompany each model: inputs and
//!   outputs with units, assumptions, the mathematical model, the numerical method, an error
//!   estimate, the validation status and the evidence behind it, limitations and references;
//! * [`SimulationError`] — the error vocabulary shared by all ORBITAL simulation crates;
//! * [`integrators`] — a fixed-step classical Runge–Kutta (RK4) integrator and an adaptive
//!   Dormand–Prince 5(4) integrator over `nalgebra` static vectors;
//! * [`units`] and [`validate`] — unit conversions, angle wrapping and input validation;
//! * [`serde_vector3`] — serde helpers that serialise `nalgebra::Vector3<f64>` as `[x, y, z]`.
//!
//! ## Certification notice
//!
//! **No model in ORBITAL is certified engineering software.** Every model is an educational and
//! research implementation of textbook methods. Results must not be used for flight,
//! safety-critical or operational decisions without independent verification and validation.
//! The same statement is available programmatically as [`CERTIFICATION_NOTICE`] and is carried
//! inside every [`ModelCard`].
//!
//! ## Conventions
//!
//! * SI base units internally: metres, seconds, kilograms, radians. Units appear in field and
//!   parameter names (for example `semi_major_axis_m`, `specific_impulse_vac_s`).
//! * Invalid input is reported as [`SimulationError::InvalidInput`]; functions do not panic on
//!   bad input.

pub mod error;
pub mod integrators;
pub mod model_card;
pub mod serde_vector3;
pub mod units;
pub mod validate;

mod cards;

pub use cards::model_cards;
pub use error::{SimResult, SimulationError};
pub use integrators::{
    DEFAULT_MAX_STEPS, Dopri45Options, IntegratorStats, Solution, integrate_dopri45, integrate_rk4,
    rk4_step,
};
pub use model_card::{CERTIFICATION_NOTICE, ModelCard, QuantitySpec, ValidationStatus};
