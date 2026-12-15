//! The error type shared by ORBITAL simulation crates.

use thiserror::Error;

/// Result alias used throughout the ORBITAL simulation crates.
pub type SimResult<T> = Result<T, SimulationError>;

/// Errors raised by ORBITAL simulation models.
#[derive(Debug, Clone, PartialEq, Error)]
pub enum SimulationError {
    /// An input parameter is outside the model's domain of validity.
    #[error("invalid input `{parameter}`: {reason}")]
    InvalidInput {
        /// Name of the offending parameter.
        parameter: &'static str,
        /// Human-readable explanation of why the value was rejected.
        reason: String,
    },
    /// A non-finite (NaN or infinite) value appeared during a computation.
    #[error("non-finite value encountered in {context}")]
    NonFinite {
        /// Where the non-finite value was detected.
        context: &'static str,
    },
    /// An iterative solver failed to converge.
    #[error(
        "{method} did not converge after {iterations} iterations (last correction {residual:e})"
    )]
    NoConvergence {
        /// Name of the iterative method.
        method: &'static str,
        /// Number of iterations performed.
        iterations: u32,
        /// Magnitude of the last correction or residual.
        residual: f64,
    },
    /// The adaptive step size became too small to make progress.
    #[error("step size underflow at t = {t} (step {step:e}); the problem may be stiff or singular")]
    StepSizeUnderflow {
        /// Independent variable value where the integrator stalled.
        t: f64,
        /// The rejected step size.
        step: f64,
    },
    /// The integration needed more steps than the configured limit.
    #[error("exceeded the limit of {max_steps} integration steps (stopped at t = {t})")]
    TooManySteps {
        /// The configured step limit.
        max_steps: usize,
        /// Independent variable value reached when the limit was hit.
        t: f64,
    },
    /// The requested output would contain more samples than permitted.
    #[error("requested output of {requested} samples exceeds the limit of {limit}")]
    TooManySamples {
        /// Number of samples the request implies.
        requested: usize,
        /// The maximum number of samples allowed.
        limit: usize,
    },
    /// The request is well formed but outside what the model supports.
    #[error("unsupported: {0}")]
    Unsupported(String),
}

impl SimulationError {
    /// Convenience constructor for [`SimulationError::InvalidInput`].
    pub fn invalid(parameter: &'static str, reason: impl Into<String>) -> Self {
        Self::InvalidInput {
            parameter,
            reason: reason.into(),
        }
    }
}
