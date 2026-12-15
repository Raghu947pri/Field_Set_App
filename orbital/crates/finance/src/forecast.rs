//! Budget position and run-rate forecasting.
//!
//! **Model.** Year-end expenditure is projected by straight-line extrapolation
//! of spend to date: `forecast = spent / elapsed_fraction`. This assumes spend
//! accrues evenly through the year. It is a planning indicator, not a
//! prediction: phased programmes (large milestone payments, seasonal
//! campaigns) will deviate, which is why the variance is labelled a
//! *run-rate* variance in the interface.

use chrono::NaiveDate;
use serde::Serialize;

use orbital_core::{DomainError, DomainResult, Money};

use crate::fiscal::FiscalYear;

/// The financial position of a budget (organisation, department or line).
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct BudgetPosition {
    /// Allocated budget for the year.
    pub allocated: Money,
    /// Expenditure to date.
    pub spent: Money,
    /// Allocation minus expenditure.
    pub remaining: Money,
    /// Run-rate projection of year-end expenditure.
    pub forecast: Money,
    /// Forecast minus allocation (positive means projected overspend).
    pub forecast_variance: Money,
    /// Spent ÷ allocated (0 when nothing is allocated).
    pub utilisation: f64,
    /// Fraction of the fiscal year elapsed.
    pub elapsed: f64,
}

impl BudgetPosition {
    /// Computes the position on `as_of`.
    pub fn compute(
        allocated: Money,
        spent: Money,
        fiscal_year: &FiscalYear,
        as_of: NaiveDate,
    ) -> DomainResult<Self> {
        if allocated.currency() != spent.currency() {
            return Err(DomainError::validation(
                "allocation and spend must share a currency",
            ));
        }
        let elapsed = fiscal_year.elapsed_fraction(as_of);
        let forecast = run_rate_forecast(spent, elapsed)?;
        Ok(Self {
            allocated,
            spent,
            remaining: allocated.checked_sub(spent)?,
            forecast,
            forecast_variance: forecast.checked_sub(allocated)?,
            utilisation: spent.ratio_of(&allocated).unwrap_or(0.0),
            elapsed,
        })
    }

    /// Whether spending is ahead of time elapsed by more than `tolerance`
    /// (e.g. 0.05 for five percentage points).
    pub fn burning_ahead_of_plan(&self, tolerance: f64) -> bool {
        self.allocated.minor() > 0 && self.utilisation > self.elapsed + tolerance
    }
}

/// Straight-line year-end projection of `spent` given the elapsed fraction.
/// Before the year starts (fraction 0) the projection is the spend itself.
pub fn run_rate_forecast(spent: Money, elapsed_fraction: f64) -> DomainResult<Money> {
    if !(0.0..=1.0).contains(&elapsed_fraction) {
        return Err(DomainError::validation(
            "elapsed fraction must lie in [0, 1]",
        ));
    }
    if elapsed_fraction == 0.0 {
        Ok(spent)
    } else {
        spent.scale(1.0 / elapsed_fraction)
    }
}

#[cfg(test)]
mod tests {
    use orbital_core::Currency;

    use super::*;

    fn usd(major: i64) -> Money {
        Money::from_major(major, Currency::USD).unwrap()
    }

    #[test]
    fn run_rate() {
        assert_eq!(run_rate_forecast(usd(50), 0.5).unwrap(), usd(100));
        assert_eq!(run_rate_forecast(usd(50), 0.0).unwrap(), usd(50));
        assert!(run_rate_forecast(usd(50), 1.5).is_err());
    }

    #[test]
    fn position_at_half_year() {
        let fy = FiscalYear::starting_in(2026, 4).unwrap();
        // 30 September 2026 is the end of day 183 of 365.
        let as_of = NaiveDate::from_ymd_opt(2026, 9, 30).unwrap();
        let p = BudgetPosition::compute(usd(1_000_000), usd(600_000), &fy, as_of).unwrap();
        assert_eq!(p.remaining, usd(400_000));
        assert!((p.utilisation - 0.6).abs() < 1e-12);
        let expected_forecast = (600_000.0 * 365.0 / 183.0 * 100.0_f64).round() as i64;
        assert_eq!(p.forecast.minor(), expected_forecast);
        assert!(p.forecast_variance.minor() > 0, "projected overspend");
        assert!(p.burning_ahead_of_plan(0.05));
        let mismatched = BudgetPosition::compute(usd(1), Money::new(1, Currency::EUR), &fy, as_of);
        assert!(mismatched.is_err());
    }
}
