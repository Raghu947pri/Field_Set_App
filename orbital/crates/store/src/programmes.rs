//! Programmes, projects, milestones and the risk register.

use chrono::{DateTime, Datelike, Months, NaiveDate, Utc};
use serde::Serialize;
use sqlx::{PgConnection, Row};
use uuid::Uuid;

use orbital_core::audit::AuditEntry;
use orbital_core::validate::{long_text, short_text};
use orbital_core::{Currency, DomainError, Money, Percent};
use orbital_organisation::{ExecutiveOffice, HierarchyLevel};
use orbital_programmes::evm::{EarnedValue, earned_value};
use orbital_programmes::health::{HealthInputs, assess};
use orbital_programmes::model::{MilestoneStatus, schedule_slip_days};
use orbital_programmes::proposal::ProgrammeProposal;
use orbital_programmes::risk::{self, escalation_target};
use orbital_programmes::{
    Health, MilestoneKind, ProgrammeCategory, ProgrammeStatus, ProjectStatus, RiskBand,
    RiskCategory, RiskScore, RiskStatus,
};
use orbital_security::Permission;

use crate::approvals::HoldView;
use crate::{Actor, Store, StoreResult, audit, parse};

/// A programme.
#[derive(Clone, Debug, Serialize)]
pub struct ProgrammeView {
    /// Code.
    pub code: String,
    /// Name.
    pub name: String,
    /// Category.
    pub category: ProgrammeCategory,
    /// Sponsor office.
    pub sponsor_office: ExecutiveOffice,
    /// Status.
    pub status: ProgrammeStatus,
    /// Objectives.
    pub objectives: String,
    /// Number of projects.
    pub project_count: i64,
    /// Total project budget.
    pub budget_total: Money,
    /// Approval request that created it.
    pub approval_request_code: Option<String>,
}

/// A project with computed performance.
#[derive(Clone, Debug, Serialize)]
pub struct ProjectSummary {
    /// Id.
    pub id: Uuid,
    /// Code.
    pub code: String,
    /// Name.
    pub name: String,
    /// Programme code.
    pub programme_code: Option<String>,
    /// Executive sponsor.
    pub sponsor_office: ExecutiveOffice,
    /// Responsible department code.
    pub department_code: String,
    /// Project director's name.
    pub director_name: String,
    /// Project director's employee number.
    pub director_number: String,
    /// Budget at completion.
    pub budget: Money,
    /// Actual cost recorded to date.
    pub actual_cost: Money,
    /// Start.
    pub start_date: NaiveDate,
    /// Planned end.
    pub planned_end_date: NaiveDate,
    /// Forecast end.
    pub forecast_end_date: NaiveDate,
    /// Status.
    pub status: ProjectStatus,
    /// Progress.
    pub progress_percent: i16,
    /// Technology readiness level.
    pub technology_readiness_level: Option<i16>,
    /// International partner.
    pub international_partner: Option<String>,
    /// Forecast slip in days.
    pub slip_days: i64,
    /// Highest live risk score.
    pub max_risk_score: i16,
    /// Whether a CQSO safety hold is active.
    pub safety_hold: bool,
    /// Earned value indicators.
    pub evm: EarnedValue,
    /// Health.
    pub health: Health,
    /// Number of people assigned.
    pub team_size: i64,
}

/// A milestone.
#[derive(Clone, Debug, Serialize)]
pub struct MilestoneView {
    /// Id.
    pub id: Uuid,
    /// Name.
    pub name: String,
    /// Kind.
    pub kind: MilestoneKind,
    /// Planned date.
    pub planned_date: NaiveDate,
    /// Forecast date.
    pub forecast_date: NaiveDate,
    /// Achieved date.
    pub achieved_on: Option<NaiveDate>,
    /// Status.
    pub status: MilestoneStatus,
    /// Planned date passed without achievement.
    pub overdue: bool,
}

/// A risk register entry.
#[derive(Clone, Debug, Serialize)]
pub struct RiskView {
    /// Code.
    pub code: String,
    /// Project code.
    pub project_code: Option<String>,
    /// Project name.
    pub project_name: Option<String>,
    /// Title.
    pub title: String,
    /// Description.
    pub description: String,
    /// Category.
    pub category: RiskCategory,
    /// Likelihood 1–5.
    pub likelihood: i16,
    /// Impact 1–5.
    pub impact: i16,
    /// Score 1–25.
    pub score: i16,
    /// Band.
    pub band: RiskBand,
    /// Status.
    pub status: RiskStatus,
    /// Owner's name.
    pub owner: String,
    /// Mitigation.
    pub mitigation: Option<String>,
    /// Raised.
    pub raised_on: NaiveDate,
    /// Escalated to.
    pub escalated_to: Option<ExecutiveOffice>,
}

/// A team member.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct AssignmentView {
    /// Employee number.
    pub employee_number: String,
    /// Name.
    pub name: String,
    /// Job title.
    pub job_title: String,
    /// Role on the project.
    pub role: String,
    /// Allocation percentage.
    pub allocation_percent: i16,
}

/// A progress report.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct UpdateView {
    /// Reporter.
    pub reported_by: Option<String>,
    /// When.
    pub reported_at: DateTime<Utc>,
    /// Progress.
    pub progress_percent: i16,
    /// Forecast end.
    pub forecast_end_date: NaiveDate,
    /// Note.
    pub note: String,
}

/// A project with milestones, risks, team, dependencies and history.
#[derive(Clone, Debug, Serialize)]
pub struct ProjectDetail {
    /// Summary with performance.
    pub summary: ProjectSummary,
    /// Description.
    pub description: String,
    /// Milestones.
    pub milestones: Vec<MilestoneView>,
    /// Risks.
    pub risks: Vec<RiskView>,
    /// Team.
    pub team: Vec<AssignmentView>,
    /// Dependencies: (code, name, description).
    pub dependencies: Vec<(String, String, String)>,
    /// Progress history.
    pub updates: Vec<UpdateView>,
    /// Safety holds.
    pub holds: Vec<HoldView>,
}

/// Filter for project listings.
#[derive(Clone, Debug, Default)]
pub struct ProjectFilter {
    /// Sponsor office.
    pub sponsor: Option<ExecutiveOffice>,
    /// Department code.
    pub department: Option<String>,
    /// Programme code.
    pub programme: Option<String>,
    /// Only active and on-hold projects.
    pub live_only: bool,
}

/// Data for a new risk.
#[derive(Clone, Debug)]
pub struct NewRisk {
    /// Title.
    pub title: String,
    /// Description.
    pub description: String,
    /// Category.
    pub category: RiskCategory,
    /// Likelihood 1–5.
    pub likelihood: i64,
    /// Impact 1–5.
    pub impact: i64,
    /// Owner's employee number.
    pub owner_number: String,
    /// Mitigation plan.
    pub mitigation: Option<String>,
}

fn money(minor: i64, currency: &str) -> StoreResult<Money> {
    Ok(Money::new(minor, Currency::new(currency)?))
}

fn summarise(r: &sqlx::postgres::PgRow, as_of: NaiveDate) -> StoreResult<ProjectSummary> {
    let currency: String = r.try_get("currency")?;
    let budget = money(r.try_get("budget_minor")?, &currency)?;
    let actual = money(r.try_get("actual_minor")?, &currency)?;
    let start: NaiveDate = r.try_get("start_date")?;
    let planned_end: NaiveDate = r.try_get("planned_end_date")?;
    let forecast_end: NaiveDate = r.try_get("forecast_end_date")?;
    let progress: i16 = r.try_get("progress_percent")?;
    let evm = earned_value(
        budget,
        start,
        planned_end,
        as_of,
        Percent::new(i64::from(progress))?,
        actual,
    )?;
    let slip = schedule_slip_days(planned_end, forecast_end);
    let max_risk: i16 = r.try_get("max_risk")?;
    let hold: bool = r.try_get("safety_hold")?;
    let status: ProjectStatus = parse(&r.try_get::<String, _>("status")?)?;
    let health = if status.is_closed() {
        Health::Green
    } else {
        assess(&HealthInputs {
            schedule_slip_days: slip,
            cost_performance_index: evm.cost_performance_index,
            schedule_performance_index: evm.schedule_performance_index,
            max_live_risk_score: u8::try_from(max_risk).unwrap_or(0),
            safety_hold: hold,
        })
    };
    Ok(ProjectSummary {
        id: r.try_get("id")?,
        code: r.try_get("code")?,
        name: r.try_get("name")?,
        programme_code: r.try_get("programme_code")?,
        sponsor_office: parse(&r.try_get::<String, _>("sponsor_office")?)?,
        department_code: r.try_get("department_code")?,
        director_name: r.try_get("director_name")?,
        director_number: r.try_get("director_number")?,
        budget,
        actual_cost: actual,
        start_date: start,
        planned_end_date: planned_end,
        forecast_end_date: forecast_end,
        status,
        progress_percent: progress,
        technology_readiness_level: r.try_get("technology_readiness_level")?,
        international_partner: r.try_get("international_partner")?,
        slip_days: slip,
        max_risk_score: max_risk,
        safety_hold: hold,
        evm,
        health,
        team_size: r.try_get("team_size")?,
    })
}

fn risk_view(r: &sqlx::postgres::PgRow) -> StoreResult<RiskView> {
    let likelihood: i16 = r.try_get("likelihood")?;
    let impact: i16 = r.try_get("impact")?;
    let score = RiskScore::new(i64::from(likelihood), i64::from(impact))?;
    Ok(RiskView {
        code: r.try_get("code")?,
        project_code: r.try_get("project_code")?,
        project_name: r.try_get("project_name")?,
        title: r.try_get("title")?,
        description: r.try_get("description")?,
        category: parse(&r.try_get::<String, _>("category")?)?,
        likelihood,
        impact,
        score: i16::from(score.score()),
        band: score.band(),
        status: parse(&r.try_get::<String, _>("status")?)?,
        owner: r.try_get("owner")?,
        mitigation: r.try_get("mitigation")?,
        raised_on: r.try_get("raised_on")?,
        escalated_to: r
            .try_get::<Option<String>, _>("escalated_to_office")?
            .map(|o| parse(&o))
            .transpose()?,
    })
}

/// Creates the programme and initial projects of an approved proposal.
pub(crate) async fn create_from_proposal(
    conn: &mut PgConnection,
    actor: &Actor,
    request_id: Uuid,
    proposal: &ProgrammeProposal,
    today: NaiveDate,
) -> StoreResult<String> {
    let currency: String =
        sqlx::query_scalar("SELECT reporting_currency FROM organisation_profile WHERE id = 1")
            .fetch_one(&mut *conn)
            .await?;
    let programme_id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO programmes (id, code, name, category, sponsor_office, status, objectives, approval_request_id)
         VALUES ($1, $2, $3, $4, $5, 'active', $6, $7)",
    )
    .bind(programme_id)
    .bind(&proposal.programme_code)
    .bind(&proposal.name)
    .bind(proposal.category.as_str())
    .bind(proposal.sponsor_office.as_str())
    .bind(&proposal.objectives)
    .bind(request_id)
    .execute(&mut *conn)
    .await?;
    for p in &proposal.projects {
        let row = sqlx::query("SELECT id, director_id FROM departments WHERE code = $1")
            .bind(&p.department_code)
            .fetch_optional(&mut *conn)
            .await?
            .ok_or_else(|| DomainError::not_found("department", p.department_code.clone()))?;
        let director: Option<Uuid> = row.try_get("director_id")?;
        let director = director.ok_or_else(|| {
            DomainError::invariant(format!(
                "department {} has no director to run the project",
                p.department_code
            ))
        })?;
        let end = today
            .checked_add_months(Months::new(u32::from(p.duration_months)))
            .ok_or_else(|| DomainError::validation("project end date out of range"))?;
        let project_id = Uuid::now_v7();
        let code: String = sqlx::query_scalar(
            "INSERT INTO projects (id, code, name, programme_id, sponsor_office, department_id, director_employee_id,
                                   budget_minor, currency, start_date, planned_end_date, forecast_end_date, status,
                                   progress_percent, description)
             VALUES ($1, next_code('PRJ', $2, 4), $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, 'active', 0, $12)
             RETURNING code",
        )
        .bind(project_id)
        .bind(today.year())
        .bind(&p.name)
        .bind(programme_id)
        .bind(proposal.sponsor_office.as_str())
        .bind(row.try_get::<Uuid, _>("id")?)
        .bind(director)
        .bind(p.budget_major.saturating_mul(Currency::new(&currency)?.minor_per_major()))
        .bind(&currency)
        .bind(today)
        .bind(end)
        .bind(format!("Initial project of {} ({}).", proposal.name, proposal.programme_code))
        .fetch_one(&mut *conn)
        .await?;
        for (kind, months) in [
            (MilestoneKind::SystemRequirementsReview, 3_u32),
            (MilestoneKind::PreliminaryDesignReview, 9),
        ] {
            if let Some(date) = today
                .checked_add_months(Months::new(months))
                .filter(|d| *d < end)
            {
                sqlx::query(
                    "INSERT INTO milestones (id, project_id, name, kind, planned_date, forecast_date)
                     VALUES ($1, $2, $3, $4, $5, $5)",
                )
                .bind(Uuid::now_v7())
                .bind(project_id)
                .bind(kind.label())
                .bind(kind.as_str())
                .bind(date)
                .execute(&mut *conn)
                .await?;
            }
        }
        audit::append(
            conn,
            actor,
            AuditEntry::new(
                "programmes.project.create",
                "project",
                &code,
                format!("Created project {code}: {}", p.name),
            ),
        )
        .await?;
    }
    audit::append(
        conn,
        actor,
        AuditEntry::new(
            "programmes.programme.create",
            "programme",
            &proposal.programme_code,
            format!("Created programme {}", proposal.name),
        ),
    )
    .await?;
    Ok(proposal.programme_code.clone())
}

impl Store {
    /// Programmes.
    pub async fn programmes(&self) -> StoreResult<Vec<ProgrammeView>> {
        let rows = sqlx::query(
            "SELECT g.code, g.name, g.category, g.sponsor_office, g.status, g.objectives, q.code AS request_code,
                    (SELECT count(*) FROM projects p WHERE p.programme_id = g.id) AS project_count,
                    coalesce((SELECT sum(p.budget_minor) FROM projects p WHERE p.programme_id = g.id), 0)::bigint AS budget,
                    (SELECT reporting_currency FROM organisation_profile WHERE id = 1) AS currency
               FROM programmes g LEFT JOIN approval_requests q ON q.id = g.approval_request_id
              ORDER BY g.code",
        )
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                Ok(ProgrammeView {
                    code: r.try_get("code")?,
                    name: r.try_get("name")?,
                    category: parse(&r.try_get::<String, _>("category")?)?,
                    sponsor_office: parse(&r.try_get::<String, _>("sponsor_office")?)?,
                    status: parse(&r.try_get::<String, _>("status")?)?,
                    objectives: r.try_get("objectives")?,
                    project_count: r.try_get("project_count")?,
                    budget_total: money(
                        r.try_get("budget")?,
                        &r.try_get::<String, _>("currency")?,
                    )?,
                    approval_request_code: r.try_get("request_code")?,
                })
            })
            .collect()
    }

    /// Projects with computed EVM and health.
    pub async fn projects(
        &self,
        filter: &ProjectFilter,
        as_of: NaiveDate,
    ) -> StoreResult<Vec<ProjectSummary>> {
        let rows = sqlx::query(
            "SELECT p.id, p.code, p.name, g.code AS programme_code, p.sponsor_office, d.code AS department_code,
                    e.given_name || ' ' || e.family_name AS director_name, e.employee_number AS director_number,
                    p.budget_minor, p.currency, p.start_date, p.planned_end_date, p.forecast_end_date, p.status,
                    p.progress_percent, p.technology_readiness_level, p.international_partner,
                    coalesce((SELECT sum(x.amount_minor) FROM expenditures x WHERE x.project_id = p.id AND x.incurred_on <= $5), 0)::bigint AS actual_minor,
                    coalesce((SELECT max(r.likelihood * r.impact) FROM risks r WHERE r.project_id = p.id AND r.status <> 'closed'), 0)::smallint AS max_risk,
                    EXISTS (SELECT 1 FROM safety_holds h WHERE h.subject_type = 'project' AND h.subject_id = p.id AND h.released_at IS NULL) AS safety_hold,
                    (SELECT count(*) FROM project_assignments a WHERE a.project_id = p.id) AS team_size
               FROM projects p
               JOIN departments d ON d.id = p.department_id
               JOIN employees e ON e.id = p.director_employee_id
               LEFT JOIN programmes g ON g.id = p.programme_id
              WHERE ($1::text IS NULL OR p.sponsor_office = $1)
                AND ($2::text IS NULL OR d.code = $2)
                AND ($3::text IS NULL OR g.code = $3)
                AND (NOT $4 OR p.status IN ('active', 'on_hold'))
              ORDER BY p.code",
        )
        .bind(filter.sponsor.map(|o| o.as_str()))
        .bind(&filter.department)
        .bind(&filter.programme)
        .bind(filter.live_only)
        .bind(as_of)
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(|r| summarise(r, as_of)).collect()
    }

    /// One project with full detail.
    pub async fn project(&self, code: &str, as_of: NaiveDate) -> StoreResult<ProjectDetail> {
        let summary = self
            .projects(&ProjectFilter::default(), as_of)
            .await?
            .into_iter()
            .find(|p| p.code == code)
            .ok_or_else(|| DomainError::not_found("project", code))?;
        let description: String =
            sqlx::query_scalar("SELECT description FROM projects WHERE id = $1")
                .bind(summary.id)
                .fetch_one(&self.pool)
                .await?;
        let milestones = sqlx::query(
            "SELECT id, name, kind, planned_date, forecast_date, achieved_on, status FROM milestones
              WHERE project_id = $1 ORDER BY planned_date",
        )
        .bind(summary.id)
        .fetch_all(&self.pool)
        .await?
        .iter()
        .map(|r| {
            let status: MilestoneStatus = parse(&r.try_get::<String, _>("status")?)?;
            let planned: NaiveDate = r.try_get("planned_date")?;
            Ok(MilestoneView {
                id: r.try_get("id")?,
                name: r.try_get("name")?,
                kind: parse(&r.try_get::<String, _>("kind")?)?,
                planned_date: planned,
                forecast_date: r.try_get("forecast_date")?,
                achieved_on: r.try_get("achieved_on")?,
                status,
                overdue: status == MilestoneStatus::Planned && planned < as_of,
            })
        })
        .collect::<StoreResult<Vec<_>>>()?;
        let risks = self.risks_where(Some(summary.id), None, false).await?;
        let team = sqlx::query_as::<_, AssignmentView>(
            "SELECT e.employee_number, e.given_name || ' ' || e.family_name AS name, e.job_title, a.role, a.allocation_percent
               FROM project_assignments a JOIN employees e ON e.id = a.employee_id
              WHERE a.project_id = $1 ORDER BY hierarchy_rank(e.hierarchy_level), e.family_name",
        )
        .bind(summary.id)
        .fetch_all(&self.pool)
        .await?;
        let dependencies = sqlx::query(
            "SELECT p.code, p.name, d.description FROM project_dependencies d JOIN projects p ON p.id = d.depends_on_id
              WHERE d.project_id = $1 ORDER BY p.code",
        )
        .bind(summary.id)
        .fetch_all(&self.pool)
        .await?
        .iter()
        .map(|r| Ok((r.try_get("code")?, r.try_get("name")?, r.try_get("description")?)))
        .collect::<StoreResult<Vec<_>>>()?;
        let updates = sqlx::query_as::<_, UpdateView>(
            "SELECT u.display_name AS reported_by, pu.reported_at, pu.progress_percent, pu.forecast_end_date, pu.note
               FROM project_updates pu LEFT JOIN users u ON u.id = pu.reported_by
              WHERE pu.project_id = $1 ORDER BY pu.reported_at DESC LIMIT 20",
        )
        .bind(summary.id)
        .fetch_all(&self.pool)
        .await?;
        let holds = sqlx::query_as::<_, HoldView>(
            "SELECT h.code, h.subject_type, p.code AS subject_code, h.reason, pu.display_name AS placed_by, h.placed_at,
                    ru.display_name AS released_by, h.released_at, h.release_rationale
               FROM safety_holds h JOIN projects p ON p.id = h.subject_id JOIN users pu ON pu.id = h.placed_by
               LEFT JOIN users ru ON ru.id = h.released_by
              WHERE h.subject_type = 'project' AND h.subject_id = $1 ORDER BY h.placed_at DESC",
        )
        .bind(summary.id)
        .fetch_all(&self.pool)
        .await?;
        Ok(ProjectDetail {
            summary,
            description,
            milestones,
            risks,
            team,
            dependencies,
            updates,
            holds,
        })
    }

    async fn risks_where(
        &self,
        project: Option<Uuid>,
        min_score: Option<i16>,
        live_only: bool,
    ) -> StoreResult<Vec<RiskView>> {
        let rows = sqlx::query(
            "SELECT r.code, p.code AS project_code, p.name AS project_name, r.title, r.description, r.category,
                    r.likelihood, r.impact, r.status, e.given_name || ' ' || e.family_name AS owner, r.mitigation,
                    r.raised_on, r.escalated_to_office
               FROM risks r JOIN employees e ON e.id = r.owner_employee_id LEFT JOIN projects p ON p.id = r.project_id
              WHERE ($1::uuid IS NULL OR r.project_id = $1)
                AND ($2::smallint IS NULL OR r.likelihood * r.impact >= $2)
                AND (NOT $3 OR r.status <> 'closed')
              ORDER BY r.likelihood * r.impact DESC, r.code",
        )
        .bind(project)
        .bind(min_score)
        .bind(live_only)
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(risk_view).collect()
    }

    /// Live risks at or above a score.
    pub async fn risks(&self, min_score: Option<i16>) -> StoreResult<Vec<RiskView>> {
        self.risks_where(None, min_score, true).await
    }

    async fn can_manage_project(&self, actor: &Actor, project: Uuid) -> StoreResult<bool> {
        if !actor.can(Permission::ProjectsManage) {
            return Ok(false);
        }
        if actor.holds(ExecutiveOffice::Ceo) {
            return Ok(true);
        }
        let row = sqlx::query("SELECT director_employee_id, sponsor_office, department_id FROM projects WHERE id = $1")
            .bind(project)
            .fetch_one(&self.pool)
            .await?;
        let sponsor: ExecutiveOffice = parse(&row.try_get::<String, _>("sponsor_office")?)?;
        if actor.holds(sponsor)
            || actor.employee_id.map(|e| e.0) == Some(row.try_get("director_employee_id")?)
        {
            return Ok(true);
        }
        let Some(employee) = actor.employee_id else {
            return Ok(false);
        };
        let me = sqlx::query("SELECT department_id, hierarchy_level FROM employees WHERE id = $1")
            .bind(employee.0)
            .fetch_one(&self.pool)
            .await?;
        let level: HierarchyLevel = parse(&me.try_get::<String, _>("hierarchy_level")?)?;
        Ok(
            me.try_get::<Option<Uuid>, _>("department_id")? == Some(row.try_get("department_id")?)
                && level.is_line_management(),
        )
    }

    async fn project_id(&self, code: &str) -> StoreResult<Uuid> {
        sqlx::query_scalar("SELECT id FROM projects WHERE code = $1")
            .bind(code)
            .fetch_optional(&self.pool)
            .await?
            .ok_or_else(|| DomainError::not_found("project", code).into())
    }

    /// Records a progress update (project director, sponsor, CEO or a line
    /// manager of the responsible department).
    pub async fn update_project_progress(
        &self,
        actor: &Actor,
        code: &str,
        progress: Percent,
        forecast_end: NaiveDate,
        note: &str,
    ) -> StoreResult<()> {
        let project = self.project_id(code).await?;
        if !self.can_manage_project(actor, project).await? {
            return Err(DomainError::forbidden("you cannot update this project").into());
        }
        let note = long_text("note", note, 4000)?;
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query(
            "SELECT status, start_date, progress_percent FROM projects WHERE id = $1 FOR UPDATE",
        )
        .bind(project)
        .fetch_one(&mut *tx)
        .await?;
        let status: ProjectStatus = parse(&row.try_get::<String, _>("status")?)?;
        if status.is_closed() {
            return Err(DomainError::conflict("the project is closed").into());
        }
        if forecast_end <= row.try_get::<NaiveDate, _>("start_date")? {
            return Err(DomainError::validation("the forecast end must be after the start").into());
        }
        sqlx::query("UPDATE projects SET progress_percent = $2, forecast_end_date = $3, updated_at = now() WHERE id = $1")
            .bind(project)
            .bind(i16::from(progress.value()))
            .bind(forecast_end)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT INTO project_updates (id, project_id, reported_by, progress_percent, forecast_end_date, note)
             VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(Uuid::now_v7())
        .bind(project)
        .bind(actor.user_id.map(|u| u.0))
        .bind(i16::from(progress.value()))
        .bind(forecast_end)
        .bind(&note)
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "programmes.project.progress",
                "project",
                code,
                format!(
                    "Progress {} (was {}%), forecast end {forecast_end}",
                    progress,
                    row.try_get::<i16, _>("progress_percent")?
                ),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Marks a milestone achieved.
    pub async fn achieve_milestone(
        &self,
        actor: &Actor,
        project_code: &str,
        milestone: Uuid,
        achieved_on: NaiveDate,
    ) -> StoreResult<()> {
        let project = self.project_id(project_code).await?;
        if !self.can_manage_project(actor, project).await? {
            return Err(DomainError::forbidden("you cannot update this project").into());
        }
        let mut tx = self.pool.begin().await?;
        let updated = sqlx::query(
            "UPDATE milestones SET status = 'achieved', achieved_on = $3 WHERE id = $1 AND project_id = $2 AND status = 'planned'",
        )
        .bind(milestone)
        .bind(project)
        .bind(achieved_on)
        .execute(&mut *tx)
        .await?;
        if updated.rows_affected() != 1 {
            return Err(DomainError::conflict("the milestone is not open").into());
        }
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "programmes.milestone.achieve",
                "project",
                project_code,
                format!("Milestone achieved on {achieved_on}"),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Raises a risk; high, critical and serious safety risks are escalated
    /// automatically. Returns the risk code.
    pub async fn raise_risk(
        &self,
        actor: &Actor,
        project_code: &str,
        new_risk: NewRisk,
        today: NaiveDate,
    ) -> StoreResult<String> {
        let project = self.project_id(project_code).await?;
        if !self.can_manage_project(actor, project).await? {
            return Err(DomainError::forbidden("you cannot manage this project's risks").into());
        }
        let title = short_text("title", &new_risk.title, 200)?;
        let description = long_text("description", &new_risk.description, 4000)?;
        let score = RiskScore::new(new_risk.likelihood, new_risk.impact)?;
        let mut tx = self.pool.begin().await?;
        let sponsor: String =
            sqlx::query_scalar("SELECT sponsor_office FROM projects WHERE id = $1")
                .bind(project)
                .fetch_one(&mut *tx)
                .await?;
        let escalate = escalation_target(new_risk.category, score, parse(&sponsor)?);
        let owner: Uuid = sqlx::query_scalar("SELECT id FROM employees WHERE employee_number = $1")
            .bind(new_risk.owner_number.trim())
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| DomainError::not_found("employee", new_risk.owner_number.clone()))?;
        let code: String = sqlx::query_scalar(
            "INSERT INTO risks (id, code, project_id, title, description, category, likelihood, impact, status,
                                owner_employee_id, mitigation, raised_on, escalated_to_office, escalated_at)
             VALUES ($1, next_code('RSK', $2, 4), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                     CASE WHEN $13::text IS NULL THEN NULL ELSE now() END)
             RETURNING code",
        )
        .bind(Uuid::now_v7())
        .bind(today.year())
        .bind(project)
        .bind(&title)
        .bind(&description)
        .bind(new_risk.category.as_str())
        .bind(i16::from(score.likelihood()))
        .bind(i16::from(score.impact()))
        .bind(if escalate.is_some() { "escalated" } else { "open" })
        .bind(owner)
        .bind(new_risk.mitigation.as_deref().map(str::trim).filter(|m| !m.is_empty()))
        .bind(today)
        .bind(escalate.map(|o| o.as_str()))
        .fetch_one(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "programmes.risk.raise",
                "risk",
                &code,
                format!(
                    "Raised {} risk {code} (score {})",
                    score.band().label(),
                    score.score()
                ),
            )
            .with_details(serde_json::json!({"escalated_to": escalate.map(|o| o.as_str())})),
        )
        .await?;
        tx.commit().await?;
        Ok(code)
    }

    /// Changes a risk's status.
    pub async fn set_risk_status(
        &self,
        actor: &Actor,
        code: &str,
        to: RiskStatus,
        today: NaiveDate,
    ) -> StoreResult<()> {
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query("SELECT project_id, status FROM risks WHERE code = $1 FOR UPDATE")
            .bind(code)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| DomainError::not_found("risk", code))?;
        if let Some(project) = row.try_get::<Option<Uuid>, _>("project_id")? {
            if !self.can_manage_project(actor, project).await? {
                return Err(
                    DomainError::forbidden("you cannot manage this project's risks").into(),
                );
            }
        } else {
            actor.require(Permission::ProjectsManage)?;
        }
        risk::transition(parse(&row.try_get::<String, _>("status")?)?, to)?;
        sqlx::query("UPDATE risks SET status = $2, closed_on = CASE WHEN $2 = 'closed' THEN $3 ELSE NULL END WHERE code = $1")
            .bind(code)
            .bind(to.as_str())
            .bind(today)
            .execute(&mut *tx)
            .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "programmes.risk.status",
                "risk",
                code,
                format!("Risk is now {}", to.label()),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
