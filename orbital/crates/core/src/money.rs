//! Exact monetary amounts.
//!
//! Amounts are stored as signed 64-bit integers in the currency's minor unit
//! (cents for USD). Floating point is only used for ratios and display, never
//! for stored values. ORBITAL reports in a single currency (configured on the
//! organisation profile); arithmetic across currencies is rejected rather than
//! silently converted.

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::{DomainError, DomainResult};

/// An ISO 4217 currency code supported by ORBITAL.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Currency([u8; 3]);

impl Currency {
    /// United States dollar.
    pub const USD: Currency = Currency(*b"USD");
    /// Euro.
    pub const EUR: Currency = Currency(*b"EUR");
    /// Indian rupee.
    pub const INR: Currency = Currency(*b"INR");
    /// Japanese yen (no minor unit).
    pub const JPY: Currency = Currency(*b"JPY");
    /// Pound sterling.
    pub const GBP: Currency = Currency(*b"GBP");

    /// Currencies ORBITAL knows the minor-unit exponent for.
    pub const SUPPORTED: [Currency; 5] = [
        Currency::USD,
        Currency::EUR,
        Currency::INR,
        Currency::JPY,
        Currency::GBP,
    ];

    /// Parses a supported ISO 4217 code such as `"USD"`.
    pub fn new(code: &str) -> DomainResult<Self> {
        let bytes = code.as_bytes();
        if bytes.len() != 3 || !bytes.iter().all(u8::is_ascii_uppercase) {
            return Err(DomainError::validation(format!(
                "'{code}' is not a three-letter ISO 4217 currency code"
            )));
        }
        let candidate = Currency([bytes[0], bytes[1], bytes[2]]);
        if Self::SUPPORTED.contains(&candidate) {
            Ok(candidate)
        } else {
            Err(DomainError::validation(format!(
                "currency '{code}' is not supported"
            )))
        }
    }

    /// The three-letter code.
    pub fn code(&self) -> &str {
        // Construction guarantees ASCII uppercase letters.
        core::str::from_utf8(&self.0).unwrap_or("???")
    }

    /// Number of decimal digits in the minor unit (2 for USD, 0 for JPY).
    pub fn minor_digits(&self) -> u32 {
        if *self == Currency::JPY { 0 } else { 2 }
    }

    /// `10^minor_digits`.
    pub fn minor_per_major(&self) -> i64 {
        10_i64.pow(self.minor_digits())
    }
}

impl core::fmt::Display for Currency {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str(self.code())
    }
}

impl core::str::FromStr for Currency {
    type Err = DomainError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Currency::new(s)
    }
}

impl Serialize for Currency {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.code())
    }
}

impl<'de> Deserialize<'de> for Currency {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let code = String::deserialize(deserializer)?;
        Currency::new(&code).map_err(serde::de::Error::custom)
    }
}

/// A monetary amount in minor units of a currency.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Money {
    minor: i64,
    currency: Currency,
}

impl Money {
    /// Creates an amount from minor units (e.g. cents).
    pub const fn new(minor: i64, currency: Currency) -> Self {
        Self { minor, currency }
    }

    /// Creates an amount from whole major units (e.g. dollars), checking for overflow.
    pub fn from_major(major: i64, currency: Currency) -> DomainResult<Self> {
        major
            .checked_mul(currency.minor_per_major())
            .map(|minor| Self::new(minor, currency))
            .ok_or_else(|| DomainError::validation("monetary amount is out of range"))
    }

    /// Zero in the given currency.
    pub const fn zero(currency: Currency) -> Self {
        Self::new(0, currency)
    }

    /// Amount in minor units.
    pub const fn minor(&self) -> i64 {
        self.minor
    }

    /// Currency of the amount.
    pub const fn currency(&self) -> Currency {
        self.currency
    }

    /// True when the amount is below zero.
    pub const fn is_negative(&self) -> bool {
        self.minor < 0
    }

    /// True when the amount is exactly zero.
    pub const fn is_zero(&self) -> bool {
        self.minor == 0
    }

    fn same_currency(&self, other: &Money) -> DomainResult<()> {
        if self.currency == other.currency {
            Ok(())
        } else {
            Err(DomainError::validation(format!(
                "cannot combine {} with {}",
                self.currency, other.currency
            )))
        }
    }

    /// Adds two amounts of the same currency.
    pub fn checked_add(self, other: Money) -> DomainResult<Money> {
        self.same_currency(&other)?;
        self.minor
            .checked_add(other.minor)
            .map(|minor| Money::new(minor, self.currency))
            .ok_or_else(|| DomainError::invariant("monetary overflow"))
    }

    /// Subtracts an amount of the same currency.
    pub fn checked_sub(self, other: Money) -> DomainResult<Money> {
        self.same_currency(&other)?;
        self.minor
            .checked_sub(other.minor)
            .map(|minor| Money::new(minor, self.currency))
            .ok_or_else(|| DomainError::invariant("monetary overflow"))
    }

    /// Sums amounts, all of which must be in `currency`.
    pub fn sum<I: IntoIterator<Item = Money>>(currency: Currency, items: I) -> DomainResult<Money> {
        items
            .into_iter()
            .try_fold(Money::zero(currency), Money::checked_add)
    }

    /// Scales by a real factor, rounding half away from zero. Used for
    /// forecasts; the result is validated to be finite and in range.
    pub fn scale(self, factor: f64) -> DomainResult<Money> {
        let scaled = (self.minor as f64 * factor).round();
        if !scaled.is_finite() || scaled.abs() >= 9.0e18 {
            return Err(DomainError::invariant(
                "scaled monetary amount is out of range",
            ));
        }
        Ok(Money::new(scaled as i64, self.currency))
    }

    /// Amount in major units as a float, for ratios and charts only.
    pub fn to_major_f64(&self) -> f64 {
        self.minor as f64 / self.currency.minor_per_major() as f64
    }

    /// `self / total`, or `None` when currencies differ or `total` is zero.
    pub fn ratio_of(&self, total: &Money) -> Option<f64> {
        if self.currency != total.currency || total.minor == 0 {
            None
        } else {
            Some(self.minor as f64 / total.minor as f64)
        }
    }

    /// Full representation with thousands separators, e.g. `USD 1,234,567.89`.
    pub fn format_full(&self) -> String {
        let digits = self.currency.minor_digits();
        let per = self.currency.minor_per_major().unsigned_abs();
        let abs = self.minor.unsigned_abs();
        let major = abs / per;
        let minor = abs % per;
        let sign = if self.minor < 0 { "-" } else { "" };
        let grouped = group_thousands(major);
        if digits == 0 {
            format!("{} {sign}{grouped}", self.currency)
        } else {
            format!(
                "{} {sign}{grouped}.{minor:0width$}",
                self.currency,
                width = digits as usize
            )
        }
    }

    /// Compact representation for dashboards, e.g. `USD 1.24 bn`, `USD 456.7 m`.
    pub fn format_compact(&self) -> String {
        let major = self.to_major_f64();
        let abs = major.abs();
        let (value, suffix) = if abs >= 1.0e9 {
            (format!("{:.2}", major / 1.0e9), " bn")
        } else if abs >= 1.0e6 {
            (format!("{:.1}", major / 1.0e6), " m")
        } else if abs >= 1.0e3 {
            (format!("{:.1}", major / 1.0e3), " k")
        } else {
            (format!("{major:.0}"), "")
        };
        format!("{} {value}{suffix}", self.currency)
    }
}

impl core::fmt::Display for Money {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str(&self.format_full())
    }
}

fn group_thousands(value: u64) -> String {
    let raw = value.to_string();
    let mut out = String::with_capacity(raw.len() + raw.len() / 3);
    for (i, ch) in raw.chars().enumerate() {
        if i > 0 && (raw.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(ch);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn currency_validation() {
        assert_eq!(Currency::new("USD").unwrap(), Currency::USD);
        assert!(Currency::new("usd").is_err());
        assert!(Currency::new("XYZ").is_err());
        assert!(Currency::new("US").is_err());
        assert_eq!(Currency::JPY.minor_digits(), 0);
    }

    #[test]
    fn arithmetic_is_exact_and_currency_checked() {
        let a = Money::from_major(1_000_000, Currency::USD).unwrap();
        let b = Money::new(55, Currency::USD);
        assert_eq!(a.checked_add(b).unwrap().minor(), 100_000_055);
        assert_eq!(b.checked_sub(a).unwrap().minor(), -99_999_945);
        let eur = Money::new(1, Currency::EUR);
        assert!(a.checked_add(eur).is_err());
        assert!(Money::new(i64::MAX, Currency::USD).checked_add(b).is_err());
        assert!(Money::from_major(i64::MAX / 10, Currency::USD).is_err());
    }

    #[test]
    fn sum_and_scale() {
        let items = [1, 2, 3].map(|v| Money::new(v, Currency::USD));
        assert_eq!(Money::sum(Currency::USD, items).unwrap().minor(), 6);
        // 0.25 is exactly representable, so 10 * 0.25 = 2.5 exercises half-away-from-zero.
        assert_eq!(
            Money::new(10, Currency::USD).scale(0.25).unwrap().minor(),
            3
        );
        assert_eq!(
            Money::new(-10, Currency::USD).scale(0.25).unwrap().minor(),
            -3
        );
        assert!(Money::new(1, Currency::USD).scale(f64::NAN).is_err());
    }

    #[test]
    fn formatting() {
        assert_eq!(
            Money::new(123_456_789, Currency::USD).format_full(),
            "USD 1,234,567.89"
        );
        assert_eq!(Money::new(-5, Currency::USD).format_full(), "USD -0.05");
        assert_eq!(Money::new(1_234, Currency::JPY).format_full(), "JPY 1,234");
        assert_eq!(
            Money::from_major(1_240_000_000, Currency::USD)
                .unwrap()
                .format_compact(),
            "USD 1.24 bn"
        );
        assert_eq!(
            Money::from_major(456_700_000, Currency::USD)
                .unwrap()
                .format_compact(),
            "USD 456.7 m"
        );
        assert_eq!(
            Money::from_major(950, Currency::USD)
                .unwrap()
                .format_compact(),
            "USD 950"
        );
    }

    #[test]
    fn ratio() {
        let spent = Money::from_major(25, Currency::USD).unwrap();
        let budget = Money::from_major(100, Currency::USD).unwrap();
        assert_eq!(spent.ratio_of(&budget), Some(0.25));
        assert_eq!(spent.ratio_of(&Money::zero(Currency::USD)), None);
    }

    #[test]
    fn serde_round_trip() {
        let m = Money::new(4200, Currency::INR);
        let json = serde_json::to_string(&m).unwrap();
        assert_eq!(json, r#"{"minor":4200,"currency":"INR"}"#);
        assert_eq!(serde_json::from_str::<Money>(&json).unwrap(), m);
        assert!(serde_json::from_str::<Money>(r#"{"minor":1,"currency":"ZZZ"}"#).is_err());
    }
}
