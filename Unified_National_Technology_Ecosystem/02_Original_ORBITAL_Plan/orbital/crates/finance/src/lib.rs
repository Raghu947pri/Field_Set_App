//! # orbital-finance
//!
//! Financial management for ORBITAL:
//!
//! * [`fiscal`] — fiscal years (configurable start month; the seed uses April)
//!   and their quarters;
//! * [`ledger`] — budget categories, revenue sources and record validation;
//! * [`forecast`] — budget position, run-rate year-end forecast and variance.
//!
//! All amounts are exact [`orbital_core::Money`] values. Forecasts are simple,
//! documented run-rate projections, not statistical models.

pub mod fiscal;
pub mod forecast;
pub mod ledger;

pub use fiscal::FiscalYear;
pub use forecast::BudgetPosition;
pub use ledger::{BudgetCategory, RevenueSource};
