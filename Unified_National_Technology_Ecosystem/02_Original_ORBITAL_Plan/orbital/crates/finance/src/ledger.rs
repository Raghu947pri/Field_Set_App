//! Budget categories, revenue sources and ledger record validation.

use chrono::NaiveDate;

use orbital_core::validate::short_text;
use orbital_core::{DomainError, DomainResult, Money, text_enum};

use crate::fiscal::FiscalYear;

text_enum! {
    /// Category of a budget line.
    pub enum BudgetCategory {
        /// Salaries and benefits.
        Personnel => ("personnel", "Personnel"),
        /// Day-to-day operating costs.
        Operations => ("operations", "Operations"),
        /// Capital equipment and infrastructure.
        Capital => ("capital", "Capital"),
        /// Research grants and studies.
        Research => ("research", "Research"),
        /// Externally procured goods and services.
        Procurement => ("procurement", "Procurement"),
        /// Facility running costs.
        Facilities => ("facilities", "Facilities"),
    }
}

text_enum! {
    /// Source of revenue.
    pub enum RevenueSource {
        /// Commercial launch services.
        CommercialLaunch => ("commercial_launch", "Commercial launch services"),
        /// Satellite capacity and services.
        SatelliteServices => ("satellite_services", "Satellite services"),
        /// Earth-observation and science data products.
        DataProducts => ("data_products", "Data products"),
        /// Technology licensing and transfer.
        TechnologyLicensing => ("technology_licensing", "Technology licensing"),
        /// Contributions from international partners.
        InternationalContributions => ("international_contributions", "International contributions"),
    }
}

/// Validates an expenditure record against its fiscal year.
pub fn validate_expenditure(
    amount: Money,
    incurred_on: NaiveDate,
    fiscal_year: &FiscalYear,
    description: &str,
) -> DomainResult<String> {
    if amount.minor() <= 0 {
        return Err(DomainError::validation(
            "expenditure must be a positive amount",
        ));
    }
    if !fiscal_year.contains(incurred_on) {
        return Err(DomainError::validation(format!(
            "{incurred_on} is outside {}",
            fiscal_year.label()
        )));
    }
    short_text("description", description, 300)
}

/// Validates a revenue record against its fiscal year.
pub fn validate_revenue(
    amount: Money,
    recognised_on: NaiveDate,
    fiscal_year: &FiscalYear,
    description: &str,
) -> DomainResult<String> {
    if amount.minor() <= 0 {
        return Err(DomainError::validation("revenue must be a positive amount"));
    }
    if !fiscal_year.contains(recognised_on) {
        return Err(DomainError::validation(format!(
            "{recognised_on} is outside {}",
            fiscal_year.label()
        )));
    }
    short_text("description", description, 300)
}

#[cfg(test)]
mod tests {
    use orbital_core::Currency;

    use super::*;

    #[test]
    fn expenditure_rules() {
        let fy = FiscalYear::starting_in(2026, 4).unwrap();
        let inside = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        let outside = NaiveDate::from_ymd_opt(2027, 6, 1).unwrap();
        let amount = Money::from_major(1_000, Currency::USD).unwrap();
        assert!(validate_expenditure(amount, inside, &fy, "Valves").is_ok());
        assert!(validate_expenditure(amount, outside, &fy, "Valves").is_err());
        assert!(validate_expenditure(Money::zero(Currency::USD), inside, &fy, "Valves").is_err());
        assert!(validate_revenue(amount, inside, &fy, "").is_err());
        assert!(validate_revenue(amount, inside, &fy, "Launch contract milestone").is_ok());
    }
}
