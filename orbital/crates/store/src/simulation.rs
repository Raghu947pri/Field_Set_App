//! Persisted simulation runs.

use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::Serialize;
use uuid::Uuid;

use orbital_core::DomainError;
use orbital_core::audit::AuditEntry;
use orbital_core::validate::short_text;
use orbital_security::Permission;

use crate::{Actor, Store, StoreResult, audit};

/// A simulation run to persist.
#[derive(Clone, Debug)]
pub struct NewSimulationRun {
    /// Model id from its model card.
    pub model_id: String,
    /// Model version from its model card.
    pub model_version: String,
    /// Validation status code at run time.
    pub validation_status: String,
    /// Inputs.
    pub inputs: serde_json::Value,
    /// Outputs.
    pub outputs: serde_json::Value,
    /// One-line summary.
    pub summary: String,
    /// Wall-clock duration in milliseconds.
    pub duration_ms: i32,
    /// Project the run supports, if any.
    pub project_code: Option<String>,
}

/// A stored simulation run.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct SimulationRunView {
    /// Code.
    pub code: String,
    /// Model id.
    pub model_id: String,
    /// Model version.
    pub model_version: String,
    /// Validation status at run time.
    pub validation_status: String,
    /// Inputs.
    pub inputs: serde_json::Value,
    /// Outputs.
    pub outputs: serde_json::Value,
    /// Summary.
    pub summary: String,
    /// Who ran it.
    pub run_by: String,
    /// When.
    pub run_at: DateTime<Utc>,
    /// Duration in milliseconds.
    pub duration_ms: i32,
    /// Project code.
    pub project_code: Option<String>,
}

impl Store {
    /// Persists a run (requires `simulation.run`). Returns its code.
    pub async fn save_simulation_run(
        &self,
        actor: &Actor,
        run: NewSimulationRun,
        today: NaiveDate,
    ) -> StoreResult<String> {
        actor.require(Permission::SimulationRun)?;
        let user = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("runs are recorded against a user"))?;
        let summary = short_text("summary", &run.summary, 300)?;
        let mut tx = self.pool.begin().await?;
        let project: Option<Uuid> = match run.project_code.as_deref().filter(|c| !c.is_empty()) {
            Some(code) => Some(
                sqlx::query_scalar("SELECT id FROM projects WHERE code = $1")
                    .bind(code)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| DomainError::not_found("project", code))?,
            ),
            None => None,
        };
        let code: String = sqlx::query_scalar(
            "INSERT INTO simulation_runs (id, code, model_id, model_version, validation_status, inputs, outputs, summary,
                                          run_by, duration_ms, project_id)
             VALUES ($1, next_code('SIM', $2, 5), $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING code",
        )
        .bind(Uuid::now_v7())
        .bind(today.year())
        .bind(&run.model_id)
        .bind(&run.model_version)
        .bind(&run.validation_status)
        .bind(&run.inputs)
        .bind(&run.outputs)
        .bind(&summary)
        .bind(user.0)
        .bind(run.duration_ms.max(0))
        .bind(project)
        .fetch_one(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "simulation.run.save",
                "simulation_run",
                &code,
                format!("{}: {summary}", run.model_id),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(code)
    }

    /// Recent runs, optionally of one model.
    pub async fn simulation_runs(
        &self,
        model_id: Option<&str>,
        limit: i64,
    ) -> StoreResult<Vec<SimulationRunView>> {
        Ok(sqlx::query_as::<_, SimulationRunView>(
            "SELECT s.code, s.model_id, s.model_version, s.validation_status, s.inputs, s.outputs, s.summary,
                    u.display_name AS run_by, s.run_at, s.duration_ms, p.code AS project_code
               FROM simulation_runs s JOIN users u ON u.id = s.run_by LEFT JOIN projects p ON p.id = s.project_id
              WHERE ($1::text IS NULL OR s.model_id = $1) ORDER BY s.run_at DESC LIMIT $2",
        )
        .bind(model_id)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?)
    }

    /// One run.
    pub async fn simulation_run(&self, code: &str) -> StoreResult<SimulationRunView> {
        sqlx::query_as::<_, SimulationRunView>(
            "SELECT s.code, s.model_id, s.model_version, s.validation_status, s.inputs, s.outputs, s.summary,
                    u.display_name AS run_by, s.run_at, s.duration_ms, p.code AS project_code
               FROM simulation_runs s JOIN users u ON u.id = s.run_by LEFT JOIN projects p ON p.id = s.project_id
              WHERE s.code = $1",
        )
        .bind(code)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| DomainError::not_found("simulation run", code).into())
    }
}
