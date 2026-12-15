//! The shared domain error type.

/// Errors raised by ORBITAL domain logic.
///
/// The server maps each variant to an HTTP status (validation → 422,
/// not found → 404, conflict → 409, forbidden → 403, invariant → 409).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum DomainError {
    /// Input failed validation.
    #[error("validation failed: {0}")]
    Validation(String),
    /// A referenced entity does not exist.
    #[error("{entity} '{key}' was not found")]
    NotFound {
        /// Kind of entity, e.g. `"employee"`.
        entity: &'static str,
        /// The key that was looked up.
        key: String,
    },
    /// The operation conflicts with the current state (e.g. voting twice).
    #[error("conflict: {0}")]
    Conflict(String),
    /// The actor lacks the authority or permission for the operation.
    #[error("forbidden: {0}")]
    Forbidden(String),
    /// An organisational rule would be broken (e.g. a reporting-line cycle).
    #[error("rule violated: {0}")]
    Invariant(String),
}

impl DomainError {
    /// Convenience constructor for [`DomainError::Validation`].
    pub fn validation(message: impl Into<String>) -> Self {
        Self::Validation(message.into())
    }

    /// Convenience constructor for [`DomainError::NotFound`].
    pub fn not_found(entity: &'static str, key: impl Into<String>) -> Self {
        Self::NotFound {
            entity,
            key: key.into(),
        }
    }

    /// Convenience constructor for [`DomainError::Conflict`].
    pub fn conflict(message: impl Into<String>) -> Self {
        Self::Conflict(message.into())
    }

    /// Convenience constructor for [`DomainError::Forbidden`].
    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::Forbidden(message.into())
    }

    /// Convenience constructor for [`DomainError::Invariant`].
    pub fn invariant(message: impl Into<String>) -> Self {
        Self::Invariant(message.into())
    }
}

/// Result alias used throughout the domain crates.
pub type DomainResult<T> = Result<T, DomainError>;
