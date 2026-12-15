//! Test support: throwaway databases for integration and end-to-end tests.
//!
//! Set `ORBITAL_TEST_DATABASE_URL` to a PostgreSQL URL whose role may create
//! databases (see `scripts/dev-db.sh`). Each [`TestDb`] creates a uniquely
//! named database, applies the migrations and drops the database again in
//! [`TestDb::cleanup`]. When the variable is not set, [`TestDb::create`]
//! returns `None` and prints an explicit skip notice.

use sqlx::{AssertSqlSafe, PgPool};

use crate::{Store, StoreResult};

/// Environment variable naming the test server.
pub const TEST_DATABASE_ENV: &str = "ORBITAL_TEST_DATABASE_URL";

/// A throwaway, migrated database.
pub struct TestDb {
    /// Store connected to the database.
    pub store: Store,
    /// Connection URL of the database.
    pub url: String,
    name: String,
    admin_url: String,
}

fn with_database(url: &str, name: &str) -> String {
    let (base, query) = match url.split_once('?') {
        Some((b, q)) => (b, Some(q)),
        None => (url, None),
    };
    let prefix = base.rsplit_once('/').map_or(base, |(p, _)| p);
    match query {
        Some(q) => format!("{prefix}/{name}?{q}"),
        None => format!("{prefix}/{name}"),
    }
}

impl TestDb {
    /// Creates and migrates a fresh database, or returns `None` (with a
    /// notice) when no test server is configured.
    pub async fn create() -> StoreResult<Option<TestDb>> {
        let Ok(admin_url) = std::env::var(TEST_DATABASE_ENV) else {
            eprintln!(
                "SKIPPED: set {TEST_DATABASE_ENV} to run database tests (see scripts/dev-db.sh)"
            );
            return Ok(None);
        };
        let name = format!("orbital_test_{}", uuid::Uuid::new_v4().simple());
        let admin = PgPool::connect(&admin_url).await?;
        // The name is generated from hexadecimal digits only.
        sqlx::query(AssertSqlSafe(format!("CREATE DATABASE {name}")))
            .execute(&admin)
            .await?;
        admin.close().await;
        let url = with_database(&admin_url, &name);
        let store = Store::connect(&url, 8).await?;
        store.migrate().await?;
        Ok(Some(TestDb {
            store,
            url,
            name,
            admin_url,
        }))
    }

    /// Drops the database.
    pub async fn cleanup(self) -> StoreResult<()> {
        self.store.pool().close().await;
        let admin = PgPool::connect(&self.admin_url).await?;
        sqlx::query(AssertSqlSafe(format!(
            "DROP DATABASE IF EXISTS {} WITH (FORCE)",
            self.name
        )))
        .execute(&admin)
        .await?;
        admin.close().await;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn database_name_substitution() {
        assert_eq!(
            with_database("postgres://u:p@h:5432/orbital", "t1"),
            "postgres://u:p@h:5432/t1"
        );
        assert_eq!(
            with_database("postgres://u:p@h/orbital?sslmode=disable", "t2"),
            "postgres://u:p@h/t2?sslmode=disable"
        );
    }
}
