//! Whole-number percentages (0–100).

use serde::{Deserialize, Deserializer, Serialize};

use crate::{DomainError, DomainResult};

/// A whole-number percentage between 0 and 100 inclusive, e.g. project progress.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Percent(u8);

impl Percent {
    /// 0 %.
    pub const ZERO: Percent = Percent(0);
    /// 100 %.
    pub const FULL: Percent = Percent(100);

    /// Validates a value in `0..=100`.
    pub fn new(value: i64) -> DomainResult<Self> {
        u8::try_from(value)
            .ok()
            .filter(|v| *v <= 100)
            .map(Percent)
            .ok_or_else(|| DomainError::validation(format!("{value} is not a percentage (0-100)")))
    }

    /// The percentage value.
    pub const fn value(self) -> u8 {
        self.0
    }

    /// The value as a fraction in `0.0..=1.0`.
    pub fn as_fraction(self) -> f64 {
        f64::from(self.0) / 100.0
    }
}

impl<'de> Deserialize<'de> for Percent {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let raw = i64::deserialize(deserializer)?;
        Percent::new(raw).map_err(serde::de::Error::custom)
    }
}

impl core::fmt::Display for Percent {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        write!(f, "{}%", self.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounds() {
        assert!(Percent::new(-1).is_err());
        assert!(Percent::new(101).is_err());
        assert_eq!(Percent::new(42).unwrap().value(), 42);
        assert_eq!(Percent::new(25).unwrap().as_fraction(), 0.25);
        assert!(serde_json::from_str::<Percent>("150").is_err());
        assert_eq!(Percent::FULL.to_string(), "100%");
    }
}
