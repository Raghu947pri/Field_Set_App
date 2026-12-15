//! Input validation helpers shared by the domain crates.

use crate::{DomainError, DomainResult};

/// Trims `value` and checks it is a non-empty single-line string of at most
/// `max_chars` characters without control characters.
pub fn short_text(field: &str, value: &str, max_chars: usize) -> DomainResult<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(DomainError::validation(format!(
            "{field} must not be empty"
        )));
    }
    if trimmed.chars().count() > max_chars {
        return Err(DomainError::validation(format!(
            "{field} must be at most {max_chars} characters"
        )));
    }
    if trimmed.chars().any(char::is_control) {
        return Err(DomainError::validation(format!(
            "{field} must not contain control characters"
        )));
    }
    Ok(trimmed.to_owned())
}

/// Like [`short_text`] but allows newlines and tabs (for descriptions, minutes
/// and messages).
pub fn long_text(field: &str, value: &str, max_chars: usize) -> DomainResult<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(DomainError::validation(format!(
            "{field} must not be empty"
        )));
    }
    if trimmed.chars().count() > max_chars {
        return Err(DomainError::validation(format!(
            "{field} must be at most {max_chars} characters"
        )));
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
    {
        return Err(DomainError::validation(format!(
            "{field} must not contain control characters"
        )));
    }
    Ok(trimmed.replace("\r\n", "\n"))
}

/// Checks that an integer lies in `[low, high]`.
pub fn int_in_range(field: &str, value: i64, low: i64, high: i64) -> DomainResult<i64> {
    if (low..=high).contains(&value) {
        Ok(value)
    } else {
        Err(DomainError::validation(format!(
            "{field} must be between {low} and {high}"
        )))
    }
}

/// Checks that a float is finite.
pub fn finite(field: &str, value: f64) -> DomainResult<f64> {
    if value.is_finite() {
        Ok(value)
    } else {
        Err(DomainError::validation(format!(
            "{field} must be a finite number"
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_text_rules() {
        assert_eq!(short_text("title", "  Lunar  ", 10).unwrap(), "Lunar");
        assert!(short_text("title", "   ", 10).is_err());
        assert!(short_text("title", "abcdefghijk", 10).is_err());
        assert!(short_text("title", "a\nb", 10).is_err());
    }

    #[test]
    fn long_text_rules() {
        assert_eq!(long_text("body", "a\r\nb\tc", 20).unwrap(), "a\nb\tc");
        assert!(long_text("body", "a\u{0007}b", 20).is_err());
    }

    #[test]
    fn numeric_rules() {
        assert!(int_in_range("likelihood", 6, 1, 5).is_err());
        assert_eq!(int_in_range("likelihood", 5, 1, 5).unwrap(), 5);
        assert!(finite("x", f64::INFINITY).is_err());
    }
}
