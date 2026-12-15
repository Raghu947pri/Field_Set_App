//! Store errors.

use orbital_core::DomainError;
use orbital_security::SecurityError;

/// Errors from the store.
#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    /// A domain rule rejected the operation (validation, permission, conflict, …).
    #[error(transparent)]
    Domain(#[from] DomainError),
    /// An unexpected database error.
    #[error("database error: {0}")]
    Database(sqlx::Error),
    /// A migration failed.
    #[error("migration error: {0}")]
    Migration(#[from] sqlx::migrate::MigrateError),
    /// A security primitive failed.
    #[error("security error: {0}")]
    Security(#[from] SecurityError),
}

/// Result alias for the store.
pub type StoreResult<T> = Result<T, StoreError>;

impl From<sqlx::Error> for StoreError {
    fn from(error: sqlx::Error) -> Self {
        if let sqlx::Error::RowNotFound = error {
            return StoreError::Domain(DomainError::not_found("record", "requested"));
        }
        if let Some(db) = error.as_database_error() {
            let message = db.message().to_owned();
            match db.code().as_deref() {
                // unique_violation
                Some("23505") => {
                    return StoreError::Domain(DomainError::conflict(format!(
                        "a record with the same identity already exists ({})",
                        db.constraint().unwrap_or("unique constraint")
                    )));
                }
                // check_violation and the custom triggers that raise it
                Some("23514") => return StoreError::Domain(DomainError::invariant(message)),
                // foreign_key_violation
                Some("23503") => {
                    return StoreError::Domain(DomainError::validation(format!(
                        "a referenced record does not exist ({})",
                        db.constraint().unwrap_or("foreign key")
                    )));
                }
                // insufficient_privilege raised by the append-only audit log
                Some("42501") => return StoreError::Domain(DomainError::forbidden(message)),
                _ => {}
            }
        }
        StoreError::Database(error)
    }
}

impl StoreError {
    /// The domain error, if this is one.
    pub fn as_domain(&self) -> Option<&DomainError> {
        match self {
            StoreError::Domain(d) => Some(d),
            _ => None,
        }
    }
}
