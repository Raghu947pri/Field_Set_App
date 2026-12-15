//! # orbital-security
//!
//! Authentication and authorisation primitives for ORBITAL:
//!
//! * [`password`] — Argon2id password hashing and the password policy;
//! * [`totp`] — RFC 6238 time-based one-time passwords for multi-factor
//!   authentication, with replay protection;
//! * [`base32`] — RFC 4648 base32 used for authenticator-app secrets;
//! * [`token`] — session and CSRF tokens (256-bit, stored only as SHA-256 hashes);
//! * [`secretbox`] — XChaCha20-Poly1305 encryption of secrets at rest (MFA seeds);
//! * [`rbac`] — roles, permissions and the grants attached to executive offices
//!   and board seats;
//! * [`policy`] — session lifetime and account lockout rules.
//!
//! All randomness comes from the operating system via `getrandom`.

pub mod base32;
pub mod password;
pub mod policy;
pub mod rbac;
pub mod secretbox;
pub mod token;
pub mod totp;

pub use rbac::{Permission, PermissionSet, Role};

/// Errors from security primitives.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SecurityError {
    /// The operating system random number generator failed.
    #[error("secure random number generation failed")]
    Randomness,
    /// Password hashing failed.
    #[error("password hashing failed: {0}")]
    Hashing(String),
    /// Encrypted data could not be decrypted or authenticated.
    #[error("decryption failed: the data or key is invalid")]
    Decryption,
    /// A key or encoded value was malformed.
    #[error("malformed input: {0}")]
    Malformed(String),
}

/// Fills `buf` with cryptographically secure random bytes.
pub fn random_bytes(buf: &mut [u8]) -> Result<(), SecurityError> {
    getrandom::fill(buf).map_err(|_| SecurityError::Randomness)
}
