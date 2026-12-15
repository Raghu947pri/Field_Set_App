//! # orbital-store
//!
//! PostgreSQL persistence and application services for ORBITAL, built on SQLx.
//!
//! The store is the single gateway to the central database. Every state-changing
//! operation:
//!
//! 1. takes an [`Actor`] (the authenticated user and their effective
//!    permissions, executive office and board seat);
//! 2. checks permissions and the relevant domain rules from the domain crates;
//! 3. applies the change in one transaction together with an audit entry in the
//!    hash-chained audit log.
//!
//! All SQL uses static statements with bind parameters (no string-built SQL).
//! Queries are checked at runtime and exercised by the integration test suite
//! against PostgreSQL 16 (see `documentation/adr/0003-runtime-checked-sql.md`).

mod actor;
pub mod approvals;
pub mod audit;
pub mod dashboards;
mod error;
pub mod executive;
pub mod finance;
pub mod governance;
pub mod integrity;
pub mod organisation;
pub mod programmes;
pub mod security;
pub mod seed;
pub mod simulation;
pub mod testing;

use std::time::Duration;

use serde::Serialize;
use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;

pub use actor::Actor;
pub use error::{StoreError, StoreResult};

use orbital_core::{Currency, DomainError};

/// Embedded migrations from `database/migrations`.
pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("../../database/migrations");

/// Handle to the central database.
#[derive(Clone, Debug)]
pub struct Store {
    pool: PgPool,
}

/// The organisation profile row.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct OrganisationProfile {
    /// Full name.
    pub name: String,
    /// Short name.
    pub short_name: String,
    /// Reporting currency code.
    pub reporting_currency: String,
    /// First month of the fiscal year (1–12).
    pub fiscal_year_start_month: i16,
    /// Disclaimer shown on every page.
    pub disclaimer: String,
    /// Reference date used when the database was seeded.
    pub seeded_reference_date: Option<chrono::NaiveDate>,
}

impl OrganisationProfile {
    /// Reporting currency.
    pub fn currency(&self) -> StoreResult<Currency> {
        Ok(Currency::new(&self.reporting_currency)?)
    }

    /// Fiscal year start month as `u32`.
    pub fn fy_start_month(&self) -> u32 {
        u32::try_from(self.fiscal_year_start_month).unwrap_or(4)
    }
}

impl Store {
    /// Connects to PostgreSQL.
    pub async fn connect(url: &str, max_connections: u32) -> StoreResult<Self> {
        let pool = PgPoolOptions::new()
            .max_connections(max_connections)
            .acquire_timeout(Duration::from_secs(10))
            .connect(url)
            .await?;
        Ok(Self { pool })
    }

    /// Wraps an existing pool.
    pub fn from_pool(pool: PgPool) -> Self {
        Self { pool }
    }

    /// The underlying pool.
    pub fn pool(&self) -> &PgPool {
        &self.pool
    }

    /// Applies pending migrations.
    pub async fn migrate(&self) -> StoreResult<()> {
        MIGRATOR.run(&self.pool).await?;
        Ok(())
    }

    /// Checks database connectivity.
    pub async fn health(&self) -> StoreResult<()> {
        sqlx::query("SELECT 1").execute(&self.pool).await?;
        Ok(())
    }

    /// The organisation profile (errors if the database has not been seeded).
    pub async fn profile(&self) -> StoreResult<OrganisationProfile> {
        sqlx::query_as::<_, OrganisationProfile>(
            "SELECT name, short_name, reporting_currency, fiscal_year_start_month, disclaimer,
                    seeded_reference_date
               FROM organisation_profile WHERE id = 1",
        )
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| {
            StoreError::Domain(DomainError::not_found(
                "organisation profile",
                "run `orbital-admin seed` first",
            ))
        })
    }

    /// Number of applied migrations (shown on the CIO dashboard).
    pub async fn schema_version(&self) -> StoreResult<i64> {
        Ok(sqlx::query_scalar::<_, i64>(
            "SELECT coalesce(max(version), 0) FROM _sqlx_migrations WHERE success",
        )
        .fetch_one(&self.pool)
        .await?)
    }
}

/// Parses a text column into a domain enum, mapping errors to [`StoreError`].
pub(crate) fn parse<T>(value: &str) -> StoreResult<T>
where
    T: std::str::FromStr<Err = DomainError>,
{
    Ok(value.parse()?)
}
