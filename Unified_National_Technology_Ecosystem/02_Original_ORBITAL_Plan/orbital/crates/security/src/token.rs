//! Session and CSRF tokens.
//!
//! Session tokens are 256-bit random values sent to the browser in an
//! `HttpOnly; Secure; SameSite=Strict` cookie (or as a bearer token for API
//! clients). Only their SHA-256 hash is stored, so a database leak does not
//! reveal usable sessions. CSRF tokens are separate 256-bit values bound to a
//! session and compared in constant time.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::{SecurityError, random_bytes};

/// A freshly issued secret token (session or CSRF).
#[derive(Clone, PartialEq, Eq)]
pub struct SecretToken(String);

impl SecretToken {
    /// Generates a new 256-bit token encoded as unpadded base64url (43 characters).
    pub fn generate() -> Result<Self, SecurityError> {
        let mut bytes = [0_u8; 32];
        random_bytes(&mut bytes)?;
        Ok(Self(URL_SAFE_NO_PAD.encode(bytes)))
    }

    /// The token text to hand to the client.
    pub fn expose(&self) -> &str {
        &self.0
    }

    /// SHA-256 of the token, the only form persisted server-side.
    pub fn hash(&self) -> [u8; 32] {
        hash_token(&self.0)
    }
}

impl core::fmt::Debug for SecretToken {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str("SecretToken(<redacted>)")
    }
}

/// SHA-256 hash of a presented token.
pub fn hash_token(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

/// Whether a presented token has the shape of an ORBITAL token (cheap
/// pre-check before touching the database).
pub fn looks_like_token(token: &str) -> bool {
    token.len() == 43
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Constant-time comparison of two strings.
pub fn constant_time_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && bool::from(a.as_bytes().ct_eq(b.as_bytes()))
}

/// Hex encoding of SHA-256 over arbitrary bytes (used for document integrity).
pub fn sha256_hex(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_random_well_formed_and_redacted() {
        let a = SecretToken::generate().unwrap();
        let b = SecretToken::generate().unwrap();
        assert_ne!(a, b);
        assert!(looks_like_token(a.expose()));
        assert_eq!(a.hash(), hash_token(a.expose()));
        assert_eq!(format!("{a:?}"), "SecretToken(<redacted>)");
        assert!(!looks_like_token("short"));
        assert!(!looks_like_token(&"!".repeat(43)));
    }

    #[test]
    fn hashing_and_comparison() {
        // SHA-256("abc") from FIPS 180-2.
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(constant_time_eq("same", "same"));
        assert!(!constant_time_eq("same", "diff"));
        assert!(!constant_time_eq("same", "same-but-longer"));
    }
}
