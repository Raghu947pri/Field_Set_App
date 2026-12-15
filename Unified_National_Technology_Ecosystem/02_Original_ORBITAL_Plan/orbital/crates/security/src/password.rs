//! Password hashing (Argon2id) and the password policy.
//!
//! Parameters follow the OWASP Password Storage Cheat Sheet baseline for
//! Argon2id: 19 MiB memory, 2 iterations, 1 degree of parallelism. Hashes are
//! stored as PHC strings, so parameters can be raised later without breaking
//! existing hashes. The policy follows NIST SP 800-63B: length over
//! composition rules, a block list of common passwords, and no password that
//! contains the username.

use argon2::{Algorithm, Argon2, Params, PasswordHasher, PasswordVerifier, Version};

use orbital_core::{DomainError, DomainResult};

use crate::{SecurityError, random_bytes};

/// Minimum password length in characters.
pub const MIN_LENGTH: usize = 12;
/// Maximum password length in characters (bounds hashing cost).
pub const MAX_LENGTH: usize = 128;

const COMMON_PASSWORDS: &[&str] = &[
    "password",
    "password123",
    "passw0rd",
    "123456789012",
    "qwertyuiop",
    "letmein123",
    "administrator",
    "welcome12345",
    "iloveyou1234",
    "orbital12345",
    "changeme1234",
    "qwerty123456",
    "111111111111",
    "abc123456789",
    "trustno1trustno1",
];

fn argon2() -> Result<Argon2<'static>, SecurityError> {
    let params =
        Params::new(19 * 1024, 2, 1, None).map_err(|e| SecurityError::Hashing(e.to_string()))?;
    Ok(Argon2::new(Algorithm::Argon2id, Version::V0x13, params))
}

/// Checks a candidate password against the policy.
pub fn check_policy(password: &str, username: &str) -> DomainResult<()> {
    let length = password.chars().count();
    if length < MIN_LENGTH {
        return Err(DomainError::validation(format!(
            "passwords must be at least {MIN_LENGTH} characters"
        )));
    }
    if length > MAX_LENGTH {
        return Err(DomainError::validation(format!(
            "passwords must be at most {MAX_LENGTH} characters"
        )));
    }
    let lower = password.to_lowercase();
    if COMMON_PASSWORDS.contains(&lower.as_str()) {
        return Err(DomainError::validation("this password is too common"));
    }
    if !username.is_empty() && lower.contains(&username.to_lowercase()) {
        return Err(DomainError::validation(
            "passwords must not contain the username",
        ));
    }
    if password
        .chars()
        .collect::<std::collections::HashSet<_>>()
        .len()
        < 4
    {
        return Err(DomainError::validation(
            "passwords must use at least four different characters",
        ));
    }
    Ok(())
}

/// Hashes a password with a fresh 16-byte random salt.
pub fn hash_password(password: &str) -> Result<String, SecurityError> {
    let mut salt = [0_u8; 16];
    random_bytes(&mut salt)?;
    let hash = argon2()?
        .hash_password_with_salt(password.as_bytes(), &salt)
        .map_err(|e| SecurityError::Hashing(e.to_string()))?;
    Ok(hash.to_string())
}

/// Verifies a password against a stored PHC hash. Malformed hashes never verify.
pub fn verify_password(password: &str, stored_hash: &str) -> bool {
    match argon2() {
        Ok(a) => a.verify_password(password.as_bytes(), stored_hash).is_ok(),
        Err(_) => false,
    }
}

/// Spends the same effort as a real verification so that responses for
/// unknown usernames take as long as responses for wrong passwords.
pub fn verify_dummy(password: &str) {
    static DUMMY: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| {
        // A real hash (same parameters) of a random password that is then discarded.
        let mut throwaway = [0_u8; 32];
        let _ = random_bytes(&mut throwaway);
        let text: String = throwaway.iter().map(|b| format!("{b:02x}")).collect();
        hash_password(&text).unwrap_or_default()
    });
    let _ = verify_password(password, &DUMMY);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_and_verify() {
        let hash = hash_password("correct horse battery staple").unwrap();
        assert!(hash.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"));
        assert!(verify_password("correct horse battery staple", &hash));
        assert!(!verify_password("correct horse battery stapler", &hash));
        assert!(!verify_password("anything", "not-a-phc-string"));
        let again = hash_password("correct horse battery staple").unwrap();
        assert_ne!(hash, again, "salts must differ");
    }

    #[test]
    fn policy() {
        assert!(check_policy("short", "ana").is_err());
        assert!(check_policy("Password123", "ana").is_err());
        assert!(
            check_policy("password123", "x").is_err(),
            "too short and common"
        );
        assert!(
            check_policy("Orbital12345", "x").is_err(),
            "common list is case-insensitive"
        );
        assert!(check_policy("my-name-is-ana.rao-ok", "ana.rao").is_err());
        assert!(check_policy("aaaaaaaaaaaaaaa", "x").is_err());
        assert!(check_policy(&"x".repeat(200), "y").is_err());
        assert!(check_policy("lunar-gateway-42-sextant", "ana.rao").is_ok());
    }

    #[test]
    fn dummy_verification_runs_a_full_hash() {
        let start = std::time::Instant::now();
        verify_dummy("whatever");
        verify_dummy("whatever");
        // Two verifications at 19 MiB / t=2 cannot complete in under a millisecond
        // unless the dummy hash failed to parse and short-circuited.
        assert!(start.elapsed() > std::time::Duration::from_millis(1));
    }
}
