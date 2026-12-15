//! Authenticated encryption of secrets at rest (XChaCha20-Poly1305).
//!
//! Used for MFA seeds, which must be readable by the server (to verify codes)
//! but must not be usable from a database dump alone. The key is supplied in
//! the `ORBITAL_MASTER_KEY` environment variable as 32 bytes of base64 and is
//! never stored in the database. A fresh random 24-byte nonce is generated per
//! message; the stored form is `nonce || ciphertext || tag`.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{Key, XChaCha20Poly1305, XNonce};

use crate::{SecurityError, random_bytes};

const NONCE_LEN: usize = 24;

/// A sealing key.
#[derive(Clone)]
pub struct SecretBox {
    cipher: XChaCha20Poly1305,
}

impl SecretBox {
    /// Creates a box from a 32-byte key.
    pub fn new(key: [u8; 32]) -> Self {
        Self {
            cipher: XChaCha20Poly1305::new(&Key::from(key)),
        }
    }

    /// Parses a base64-encoded 32-byte key.
    pub fn from_base64(encoded: &str) -> Result<Self, SecurityError> {
        let bytes = STANDARD
            .decode(encoded.trim())
            .map_err(|_| SecurityError::Malformed("master key is not valid base64".into()))?;
        let key: [u8; 32] = bytes
            .try_into()
            .map_err(|_| SecurityError::Malformed("master key must be exactly 32 bytes".into()))?;
        Ok(Self::new(key))
    }

    /// Generates a new random key, base64-encoded (for `orbital-admin generate-key`).
    pub fn generate_key_base64() -> Result<String, SecurityError> {
        let mut key = [0_u8; 32];
        random_bytes(&mut key)?;
        Ok(STANDARD.encode(key))
    }

    /// Encrypts and authenticates `plaintext`.
    pub fn seal(&self, plaintext: &[u8]) -> Result<Vec<u8>, SecurityError> {
        let mut nonce = [0_u8; NONCE_LEN];
        random_bytes(&mut nonce)?;
        let ciphertext = self
            .cipher
            .encrypt(&XNonce::from(nonce), plaintext)
            .map_err(|_| SecurityError::Decryption)?;
        let mut sealed = Vec::with_capacity(NONCE_LEN + ciphertext.len());
        sealed.extend_from_slice(&nonce);
        sealed.extend_from_slice(&ciphertext);
        Ok(sealed)
    }

    /// Decrypts data produced by [`SecretBox::seal`], rejecting anything tampered with.
    pub fn open(&self, sealed: &[u8]) -> Result<Vec<u8>, SecurityError> {
        if sealed.len() < NONCE_LEN + 16 {
            return Err(SecurityError::Decryption);
        }
        let (nonce, ciphertext) = sealed.split_at(NONCE_LEN);
        let nonce: [u8; NONCE_LEN] = nonce.try_into().map_err(|_| SecurityError::Decryption)?;
        self.cipher
            .decrypt(&XNonce::from(nonce), ciphertext)
            .map_err(|_| SecurityError::Decryption)
    }
}

impl core::fmt::Debug for SecretBox {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str("SecretBox(<key redacted>)")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seal_open_and_tamper_detection() {
        let key = SecretBox::generate_key_base64().unwrap();
        let sb = SecretBox::from_base64(&key).unwrap();
        let sealed = sb.seal(b"totp-seed").unwrap();
        assert_eq!(sb.open(&sealed).unwrap(), b"totp-seed");
        assert_ne!(sb.seal(b"totp-seed").unwrap(), sealed, "nonces differ");

        let mut tampered = sealed.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 1;
        assert!(sb.open(&tampered).is_err());

        let other = SecretBox::new([7; 32]);
        assert!(other.open(&sealed).is_err(), "wrong key");
        assert!(sb.open(&sealed[..10]).is_err());
    }

    #[test]
    fn key_parsing() {
        assert!(SecretBox::from_base64("not base64!").is_err());
        assert!(SecretBox::from_base64("c2hvcnQ=").is_err());
        assert_eq!(
            format!("{:?}", SecretBox::new([0; 32])),
            "SecretBox(<key redacted>)"
        );
    }
}
