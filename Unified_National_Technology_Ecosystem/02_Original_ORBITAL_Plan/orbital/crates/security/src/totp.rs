//! Time-based one-time passwords (RFC 6238 over RFC 4226 HOTP, HMAC-SHA-1).
//!
//! Defaults match authenticator apps: 6 digits, 30-second steps. Verification
//! accepts the previous, current and next step to tolerate clock skew, and
//! rejects any step at or before the last step already used, so a code cannot
//! be replayed.

use hmac::{Hmac, KeyInit, Mac};
use sha1::Sha1;

use crate::{SecurityError, base32, random_bytes};

/// Length of generated secrets in bytes (160 bits, as recommended by RFC 4226).
pub const SECRET_LEN: usize = 20;
/// Step length in seconds.
pub const STEP_SECONDS: i64 = 30;
/// Code length in digits.
pub const DIGITS: u32 = 6;
/// Accepted clock skew in steps either side of the current step.
pub const SKEW_STEPS: i64 = 1;

/// Generates a new random secret.
pub fn generate_secret() -> Result<[u8; SECRET_LEN], SecurityError> {
    let mut secret = [0_u8; SECRET_LEN];
    random_bytes(&mut secret)?;
    Ok(secret)
}

/// RFC 4226 HOTP value for `counter` with `digits` digits.
pub fn hotp(secret: &[u8], counter: u64, digits: u32) -> u32 {
    let mut mac =
        <Hmac<Sha1> as KeyInit>::new_from_slice(secret).expect("HMAC accepts keys of any length");
    mac.update(&counter.to_be_bytes());
    let digest = mac.finalize().into_bytes();
    let offset = usize::from(digest[digest.len() - 1] & 0x0F);
    let binary = (u32::from(digest[offset] & 0x7F) << 24)
        | (u32::from(digest[offset + 1]) << 16)
        | (u32::from(digest[offset + 2]) << 8)
        | u32::from(digest[offset + 3]);
    binary % 10_u32.pow(digits)
}

/// The time step containing `unix_seconds`.
pub fn step_at(unix_seconds: i64) -> i64 {
    unix_seconds.div_euclid(STEP_SECONDS)
}

/// The code for `unix_seconds`, zero-padded to [`DIGITS`].
pub fn code_at(secret: &[u8], unix_seconds: i64) -> String {
    let counter = u64::try_from(step_at(unix_seconds)).unwrap_or(0);
    format!(
        "{:0width$}",
        hotp(secret, counter, DIGITS),
        width = DIGITS as usize
    )
}

/// Verifies a submitted code. Returns the matched step on success; the caller
/// must store it and pass it back as `last_used_step` to prevent replay.
pub fn verify(
    secret: &[u8],
    submitted: &str,
    unix_seconds: i64,
    last_used_step: Option<i64>,
) -> Option<i64> {
    let submitted: String = submitted.chars().filter(|c| !c.is_whitespace()).collect();
    if submitted.len() != DIGITS as usize || !submitted.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let current = step_at(unix_seconds);
    (current - SKEW_STEPS..=current + SKEW_STEPS)
        .filter(|step| *step >= 0 && last_used_step.is_none_or(|last| *step > last))
        .find(|step| {
            let expected = format!(
                "{:0width$}",
                hotp(secret, *step as u64, DIGITS),
                width = DIGITS as usize
            );
            constant_time_eq(expected.as_bytes(), submitted.as_bytes())
        })
}

/// `otpauth://` provisioning URI for authenticator apps.
pub fn provisioning_uri(issuer: &str, account: &str, secret: &[u8]) -> String {
    format!(
        "otpauth://totp/{}:{}?secret={}&issuer={}&algorithm=SHA1&digits={}&period={}",
        percent_encode(issuer),
        percent_encode(account),
        base32::encode(secret),
        percent_encode(issuer),
        DIGITS,
        STEP_SECONDS
    )
}

fn percent_encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (b as char).to_string()
            }
            other => format!("%{other:02X}"),
        })
        .collect()
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    use subtle::ConstantTimeEq;
    a.len() == b.len() && bool::from(a.ct_eq(b))
}

#[cfg(test)]
mod tests {
    use super::*;

    const RFC_SECRET: &[u8] = b"12345678901234567890";

    #[test]
    fn rfc4226_appendix_d_hotp_vectors() {
        let expected = [
            755_224, 287_082, 359_152, 969_429, 338_314, 254_676, 287_922, 162_583, 399_871,
            520_489,
        ];
        for (counter, value) in expected.iter().enumerate() {
            assert_eq!(
                hotp(RFC_SECRET, counter as u64, 6),
                *value,
                "counter {counter}"
            );
        }
    }

    #[test]
    fn rfc6238_appendix_b_sha1_vectors() {
        let cases: [(i64, u32); 6] = [
            (59, 94_287_082),
            (1_111_111_109, 7_081_804),
            (1_111_111_111, 14_050_471),
            (1_234_567_890, 89_005_924),
            (2_000_000_000, 69_279_037),
            (20_000_000_000, 65_353_130),
        ];
        for (time, value) in cases {
            assert_eq!(
                hotp(RFC_SECRET, step_at(time) as u64, 8),
                value,
                "T = {time}"
            );
        }
    }

    #[test]
    fn verification_skew_and_replay_protection() {
        let secret = generate_secret().unwrap();
        let now = 1_700_000_000;
        let code = code_at(&secret, now);
        let step = verify(&secret, &code, now, None).expect("current code verifies");
        assert_eq!(step, step_at(now));
        assert!(
            verify(&secret, &code, now, Some(step)).is_none(),
            "replay rejected"
        );
        assert!(
            verify(&secret, &code_at(&secret, now - 30), now, None).is_some(),
            "one step of skew"
        );
        assert!(
            verify(&secret, &code_at(&secret, now - 90), now, None).is_none(),
            "too old"
        );
        assert!(verify(&secret, "12345", now, None).is_none());
        assert!(verify(&secret, "abcdef", now, None).is_none());
        let spaced = format!("{} {}", &code[..3], &code[3..]);
        assert!(verify(&secret, &spaced, now, None).is_some());
    }

    #[test]
    fn provisioning_uri_format() {
        let uri = provisioning_uri("ORBITAL", "ana.rao", RFC_SECRET);
        assert_eq!(
            uri,
            "otpauth://totp/ORBITAL:ana.rao?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=ORBITAL&algorithm=SHA1&digits=6&period=30"
        );
    }
}
