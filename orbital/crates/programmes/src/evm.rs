//! Earned value management.
//!
//! **Baseline assumption.** The planned value curve is linear between the
//! project start and planned end (a straight-line baseline). Earned value is
//! progress × budget at completion. This is the standard simplified EVM used
//! when no detailed time-phased baseline exists; detailed work-package
//! baselines are a later increment.

use chrono::NaiveDate;
use serde::Serialize;

use orbital_core::{DomainError, DomainResult, Money, Percent};

/// Earned value indicators.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct EarnedValue {
    /// Budget at completion.
    pub budget_at_completion: Money,
    /// Planned value (BCWS).
    pub planned_value: Money,
    /// Earned value (BCWP).
    pub earned_value: Money,
    /// Actual cost (ACWP).
    pub actual_cost: Money,
    /// EV − PV.
    pub schedule_variance: Money,
    /// EV − AC.
    pub cost_variance: Money,
    /// EV ÷ PV, when PV > 0.
    pub schedule_performance_index: Option<f64>,
    /// EV ÷ AC, when AC > 0.
    pub cost_performance_index: Option<f64>,
    /// BAC ÷ CPI, when CPI > 0.
    pub estimate_at_completion: Option<Money>,
}

/// Fraction of the baseline schedule elapsed on `as_of`.
pub fn planned_fraction(start: NaiveDate, planned_end: NaiveDate, as_of: NaiveDate) -> f64 {
    let total = (planned_end - start).num_days();
    if total <= 0 {
        return 1.0;
    }
    ((as_of - start).num_days() as f64 / total as f64).clamp(0.0, 1.0)
}

/// Computes earned value indicators.
pub fn earned_value(
    budget_at_completion: Money,
    start: NaiveDate,
    planned_end: NaiveDate,
    as_of: NaiveDate,
    progress: Percent,
    actual_cost: Money,
) -> DomainResult<EarnedValue> {
    if budget_at_completion.currency() != actual_cost.currency() {
        return Err(DomainError::validation(
            "budget and actual cost must share a currency",
        ));
    }
    if budget_at_completion.minor() <= 0 {
        return Err(DomainError::validation(
            "budget at completion must be positive",
        ));
    }
    let planned_value = budget_at_completion.scale(planned_fraction(start, planned_end, as_of))?;
    let earned = budget_at_completion.scale(progress.as_fraction())?;
    let spi =
        (planned_value.minor() > 0).then(|| earned.minor() as f64 / planned_value.minor() as f64);
    let cpi = (actual_cost.minor() > 0).then(|| earned.minor() as f64 / actual_cost.minor() as f64);
    let eac = match cpi {
        Some(c) if c > 0.0 => Some(budget_at_completion.scale(1.0 / c)?),
        _ => None,
    };
    Ok(EarnedValue {
        budget_at_completion,
        planned_value,
        earned_value: earned,
        actual_cost,
        schedule_variance: earned.checked_sub(planned_value)?,
        cost_variance: earned.checked_sub(actual_cost)?,
        schedule_performance_index: spi,
        cost_performance_index: cpi,
        estimate_at_completion: eac,
    })
}

#[cfg(test)]
mod tests {
    use orbital_core::Currency;

    use super::*;

    fn usd(major: i64) -> Money {
        Money::from_major(major, Currency::USD).unwrap()
    }

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn textbook_example() {
        // Halfway through the schedule, 40 % complete, having spent 50 % of budget.
        let ev = earned_value(
            usd(1_000),
            d(2026, 1, 1),
            d(2026, 12, 31),
            d(2026, 7, 2),
            Percent::new(40).unwrap(),
            usd(500),
        )
        .unwrap();
        let pv_fraction = planned_fraction(d(2026, 1, 1), d(2026, 12, 31), d(2026, 7, 2));
        assert!((pv_fraction - 182.0 / 364.0).abs() < 1e-12);
        assert_eq!(ev.planned_value, usd(500));
        assert_eq!(ev.earned_value, usd(400));
        assert_eq!(ev.schedule_variance, usd(-100));
        assert_eq!(ev.cost_variance, usd(-100));
        assert!((ev.schedule_performance_index.unwrap() - 0.8).abs() < 1e-12);
        assert!((ev.cost_performance_index.unwrap() - 0.8).abs() < 1e-12);
        assert_eq!(ev.estimate_at_completion.unwrap(), usd(1_250));
    }

    #[test]
    fn edge_cases() {
        let before = earned_value(
            usd(100),
            d(2027, 1, 1),
            d(2027, 12, 31),
            d(2026, 6, 1),
            Percent::ZERO,
            Money::zero(Currency::USD),
        )
        .unwrap();
        assert_eq!(before.planned_value.minor(), 0);
        assert!(before.schedule_performance_index.is_none());
        assert!(before.cost_performance_index.is_none());
        assert!(before.estimate_at_completion.is_none());
        assert_eq!(
            planned_fraction(d(2026, 1, 1), d(2026, 1, 1), d(2025, 1, 1)),
            1.0
        );
        assert!(
            earned_value(
                usd(0),
                d(2026, 1, 1),
                d(2026, 2, 1),
                d(2026, 1, 15),
                Percent::ZERO,
                usd(1)
            )
            .is_err()
        );
    }
}
