//! Fiscal years.

use chrono::{Datelike, Months, NaiveDate};
use serde::Serialize;

use orbital_core::{DomainError, DomainResult};

/// A fiscal year: twelve months starting on the first day of `start_month`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct FiscalYear {
    start: NaiveDate,
    end: NaiveDate,
}

impl FiscalYear {
    /// The fiscal year that begins in `start_month` of `year`.
    pub fn starting_in(year: i32, start_month: u32) -> DomainResult<Self> {
        let start = NaiveDate::from_ymd_opt(year, start_month, 1)
            .ok_or_else(|| DomainError::validation("invalid fiscal year start"))?;
        let next = start
            .checked_add_months(Months::new(12))
            .ok_or_else(|| DomainError::validation("fiscal year out of range"))?;
        let end = next
            .pred_opt()
            .ok_or_else(|| DomainError::validation("fiscal year out of range"))?;
        Ok(Self { start, end })
    }

    /// The fiscal year containing `date`.
    pub fn containing(date: NaiveDate, start_month: u32) -> DomainResult<Self> {
        if !(1..=12).contains(&start_month) {
            return Err(DomainError::validation(
                "fiscal year start month must be 1-12",
            ));
        }
        let year = if date.month() >= start_month {
            date.year()
        } else {
            date.year() - 1
        };
        Self::starting_in(year, start_month)
    }

    /// First day.
    pub const fn start(&self) -> NaiveDate {
        self.start
    }

    /// Last day (inclusive).
    pub const fn end(&self) -> NaiveDate {
        self.end
    }

    /// Label such as `FY2026-27`, or `FY2026` for calendar-year fiscal years.
    pub fn label(&self) -> String {
        if self.start.month() == 1 {
            format!("FY{}", self.start.year())
        } else {
            format!("FY{}-{:02}", self.start.year(), (self.end.year()) % 100)
        }
    }

    /// Number of days in the year.
    pub fn days(&self) -> i64 {
        (self.end - self.start).num_days() + 1
    }

    /// Whether `date` falls in the year.
    pub fn contains(&self, date: NaiveDate) -> bool {
        self.start <= date && date <= self.end
    }

    /// Fraction of the year elapsed by the end of `as_of`, clamped to `[0, 1]`.
    pub fn elapsed_fraction(&self, as_of: NaiveDate) -> f64 {
        if as_of < self.start {
            0.0
        } else if as_of >= self.end {
            1.0
        } else {
            ((as_of - self.start).num_days() + 1) as f64 / self.days() as f64
        }
    }

    /// Quarter (1–4) containing `date`, if the date is in the year.
    pub fn quarter_of(&self, date: NaiveDate) -> Option<u8> {
        if !self.contains(date) {
            return None;
        }
        let months = (date.year() - self.start.year()) * 12 + date.month() as i32
            - self.start.month() as i32;
        u8::try_from(months / 3 + 1).ok()
    }

    /// First and last day of quarter `q` (1–4).
    pub fn quarter_bounds(&self, q: u8) -> DomainResult<(NaiveDate, NaiveDate)> {
        if !(1..=4).contains(&q) {
            return Err(DomainError::validation("quarters are numbered 1-4"));
        }
        let start = self
            .start
            .checked_add_months(Months::new(3 * u32::from(q - 1)))
            .ok_or_else(|| DomainError::validation("quarter out of range"))?;
        let end = start
            .checked_add_months(Months::new(3))
            .and_then(|d| d.pred_opt())
            .ok_or_else(|| DomainError::validation("quarter out of range"))?;
        Ok((start, end))
    }

    /// The following fiscal year.
    pub fn next(&self) -> DomainResult<Self> {
        Self::starting_in(self.start.year() + 1, self.start.month())
    }

    /// The preceding fiscal year.
    pub fn previous(&self) -> DomainResult<Self> {
        Self::starting_in(self.start.year() - 1, self.start.month())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn april_fiscal_year() {
        let fy = FiscalYear::containing(d(2026, 12, 15), 4).unwrap();
        assert_eq!(fy.label(), "FY2026-27");
        assert_eq!(fy.start(), d(2026, 4, 1));
        assert_eq!(fy.end(), d(2027, 3, 31));
        assert_eq!(fy.days(), 365);
        assert_eq!(FiscalYear::containing(d(2027, 2, 1), 4).unwrap(), fy);
        assert_eq!(
            FiscalYear::containing(d(2026, 3, 31), 4).unwrap().label(),
            "FY2025-26"
        );
        assert_eq!(fy.quarter_of(d(2026, 12, 15)), Some(3));
        assert_eq!(fy.quarter_of(d(2027, 3, 31)), Some(4));
        assert_eq!(fy.quarter_of(d(2027, 4, 1)), None);
        assert_eq!(
            fy.quarter_bounds(3).unwrap(),
            (d(2026, 10, 1), d(2026, 12, 31))
        );
        assert_eq!(fy.next().unwrap().label(), "FY2027-28");
        assert_eq!(fy.previous().unwrap().label(), "FY2025-26");
    }

    #[test]
    fn calendar_fiscal_year_and_leap_years() {
        let fy = FiscalYear::containing(d(2028, 6, 1), 1).unwrap();
        assert_eq!(fy.label(), "FY2028");
        assert_eq!(fy.days(), 366);
        assert!(FiscalYear::containing(d(2028, 6, 1), 13).is_err());
    }

    #[test]
    fn elapsed_fraction() {
        let fy = FiscalYear::starting_in(2026, 4).unwrap();
        assert_eq!(fy.elapsed_fraction(d(2026, 3, 1)), 0.0);
        assert_eq!(fy.elapsed_fraction(d(2027, 6, 1)), 1.0);
        assert!((fy.elapsed_fraction(d(2026, 4, 1)) - 1.0 / 365.0).abs() < 1e-12);
        assert!((fy.elapsed_fraction(d(2026, 9, 30)) - 183.0 / 365.0).abs() < 1e-12);
    }
}
