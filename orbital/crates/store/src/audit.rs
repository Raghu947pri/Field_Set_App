//! The audit trail.

use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::PgConnection;

use orbital_core::audit::AuditEntry;
use orbital_core::paging::{Page, PageRequest};
use orbital_security::Permission;

use crate::{Actor, Store, StoreResult};

/// Appends an audit entry inside the caller's transaction.
pub(crate) async fn append(
    conn: &mut PgConnection,
    actor: &Actor,
    entry: AuditEntry,
) -> StoreResult<()> {
    sqlx::query(
        "INSERT INTO audit_log (actor_user_id, actor_label, action, entity_type, entity_id, summary, details)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(actor.user_id.map(|u| u.0))
    .bind(&actor.label)
    .bind(&entry.action)
    .bind(&entry.entity_type)
    .bind(&entry.entity_id)
    .bind(&entry.summary)
    .bind(&entry.details)
    .execute(conn)
    .await?;
    Ok(())
}

/// An audit log row.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct AuditRecord {
    /// Position in the hash chain.
    pub chain_seq: i64,
    /// When it happened.
    pub occurred_at: DateTime<Utc>,
    /// Who did it.
    pub actor_label: String,
    /// Action name.
    pub action: String,
    /// Entity kind.
    pub entity_type: String,
    /// Entity identifier.
    pub entity_id: String,
    /// Summary.
    pub summary: String,
    /// Structured details.
    pub details: serde_json::Value,
}

impl Store {
    /// A page of the audit log, newest first, optionally filtered by entity type.
    pub async fn audit_page(
        &self,
        actor: &Actor,
        entity_type: Option<&str>,
        page: PageRequest,
    ) -> StoreResult<Page<AuditRecord>> {
        actor.require(Permission::AuditRead)?;
        let total: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM audit_log WHERE ($1::text IS NULL OR entity_type = $1)",
        )
        .bind(entity_type)
        .fetch_one(&self.pool)
        .await?;
        let items = sqlx::query_as::<_, AuditRecord>(
            "SELECT chain_seq, occurred_at, actor_label, action, entity_type, entity_id, summary, details
               FROM audit_log
              WHERE ($1::text IS NULL OR entity_type = $1)
              ORDER BY chain_seq DESC
              LIMIT $2 OFFSET $3",
        )
        .bind(entity_type)
        .bind(page.limit())
        .bind(page.offset())
        .fetch_all(&self.pool)
        .await?;
        Ok(Page::new(items, u64::try_from(total).unwrap_or(0), page))
    }

    /// Audit entries for one entity, oldest first.
    pub async fn audit_for_entity(
        &self,
        entity_type: &str,
        entity_id: &str,
    ) -> StoreResult<Vec<AuditRecord>> {
        Ok(sqlx::query_as::<_, AuditRecord>(
            "SELECT chain_seq, occurred_at, actor_label, action, entity_type, entity_id, summary, details
               FROM audit_log WHERE entity_type = $1 AND entity_id = $2 ORDER BY chain_seq",
        )
        .bind(entity_type)
        .bind(entity_id)
        .fetch_all(&self.pool)
        .await?)
    }

    /// Verifies the hash chain. Returns `None` when intact, or the sequence
    /// number of the first broken link.
    pub async fn verify_audit_chain(&self) -> StoreResult<Option<i64>> {
        Ok(
            sqlx::query_scalar::<_, Option<i64>>("SELECT audit_log_first_broken_link()")
                .fetch_one(&self.pool)
                .await?,
        )
    }

    /// Number of audit entries.
    pub async fn audit_count(&self) -> StoreResult<i64> {
        Ok(sqlx::query_scalar("SELECT count(*) FROM audit_log")
            .fetch_one(&self.pool)
            .await?)
    }
}
