//! Executive and Board dashboards.
//!
//! Every value on a dashboard is computed here from the central database at
//! request time. Indicators that cannot be computed yet (for example
//! reporting compliance before any report falls due) are returned as
//! [`KpiValue::Unavailable`] with the reason, never as a placeholder number.
//! Capabilities whose modules are scheduled for later phases are listed as
//! [`PendingModule`]s instead of being simulated.

use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::Serialize;
use sqlx::Row;
use uuid::Uuid;

use orbital_core::{Currency, Money};
use orbital_executive::kpi::{KpiDefinition, kpis_for};
use orbital_executive::{KpiDirection, KpiUnit};
use orbital_finance::BudgetPosition;
use orbital_organisation::ExecutiveOffice;
use orbital_programmes::Health;
use orbital_security::Permission;

use crate::approvals::{HoldView, RequestSummary};
use crate::executive::{ExecutiveProfile, ReportView, ReviewView, StepHistory};
use crate::governance::{ActionItemView, DecisionView, MeetingSummary, ResolutionSummary};
use crate::organisation::HeadcountDimension;
use crate::programmes::{ProgrammeView, ProjectFilter, ProjectSummary, RiskView};
use crate::{Actor, Store, StoreResult};

/// A computed indicator value.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
pub enum KpiValue {
    /// A count.
    Count(i64),
    /// A percentage (0–100).
    Percent(f64),
    /// An amount.
    Money(Money),
    /// Days.
    Days(f64),
    /// A ratio or score.
    Ratio(f64),
    /// Not computable yet, with the reason.
    Unavailable(String),
}

impl KpiValue {
    /// Display text.
    pub fn display(&self) -> String {
        match self {
            KpiValue::Count(n) => group(*n),
            KpiValue::Percent(p) => format!("{p:.1}%"),
            KpiValue::Money(m) => m.format_compact(),
            KpiValue::Days(d) => format!("{d:.1} d"),
            KpiValue::Ratio(r) => format!("{r:.2}"),
            KpiValue::Unavailable(_) => "n/a".to_owned(),
        }
    }
}

fn group(n: i64) -> String {
    let raw = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, ch) in raw.chars().enumerate() {
        if i > 0 && (raw.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(ch);
    }
    if n < 0 { format!("-{out}") } else { out }
}

/// An indicator with its definition.
#[derive(Clone, Debug, Serialize)]
pub struct KpiReading {
    /// Code.
    pub code: &'static str,
    /// Name.
    pub name: &'static str,
    /// Unit.
    pub unit: KpiUnit,
    /// Direction.
    pub direction: KpiDirection,
    /// How it is computed.
    pub definition: &'static str,
    /// Data source.
    pub source: &'static str,
    /// Value.
    pub value: KpiValue,
}

/// A capability not yet implemented, shown instead of invented numbers.
#[derive(Clone, Debug, Serialize)]
pub struct PendingModule {
    /// Capability.
    pub name: &'static str,
    /// Roadmap phase that delivers it.
    pub phase: &'static str,
}

/// A generic table panel.
#[derive(Clone, Debug, Serialize)]
pub struct Panel {
    /// Title.
    pub title: String,
    /// Column headings.
    pub columns: Vec<String>,
    /// Rows of cells.
    pub rows: Vec<Vec<String>>,
    /// Source note.
    pub source: String,
}

impl Panel {
    fn new(title: &str, columns: &[&str], source: &str) -> Self {
        Self {
            title: title.to_owned(),
            columns: columns.iter().map(|c| (*c).to_owned()).collect(),
            rows: Vec::new(),
            source: source.to_owned(),
        }
    }
}

/// A complete executive dashboard.
#[derive(Clone, Debug, Serialize)]
pub struct ExecutiveDashboard {
    /// Office profile, holder and organisation.
    pub profile: ExecutiveProfile,
    /// As-of date.
    pub as_of: NaiveDate,
    /// Active fiscal year label.
    pub fiscal_year: String,
    /// Indicators.
    pub kpis: Vec<KpiReading>,
    /// Portfolio budget position.
    pub budget: BudgetPosition,
    /// Sponsored live projects.
    pub sponsored_projects: Vec<ProjectSummary>,
    /// Requests awaiting the office.
    pub approval_queue: Vec<RequestSummary>,
    /// Recent decisions by the office.
    pub approval_history: Vec<StepHistory>,
    /// Upcoming meetings.
    pub upcoming_meetings: Vec<MeetingSummary>,
    /// Open action items owned by the holder.
    pub action_items: Vec<ActionItemView>,
    /// Periodic reports.
    pub reports: Vec<ReportView>,
    /// Performance reviews of the holder.
    pub reviews: Vec<ReviewView>,
    /// Unread messages of the viewer.
    pub unread_messages: i64,
    /// Office-specific panels.
    pub panels: Vec<Panel>,
    /// Capabilities scheduled for later phases.
    pub pending_modules: Vec<PendingModule>,
}

/// The Board's oversight dashboard.
#[derive(Clone, Debug, Serialize)]
pub struct BoardDashboard {
    /// As-of date.
    pub as_of: NaiveDate,
    /// Fiscal year label.
    pub fiscal_year: String,
    /// Organisation-level indicators.
    pub kpis: Vec<KpiReading>,
    /// Organisation-wide budget position.
    pub budget: BudgetPosition,
    /// Revenue to date.
    pub revenue: Money,
    /// Programmes.
    pub programmes: Vec<ProgrammeView>,
    /// Projects that are amber or red.
    pub projects_at_risk: Vec<ProjectSummary>,
    /// Risks scoring 15 or more.
    pub critical_risks: Vec<RiskView>,
    /// Active safety holds.
    pub safety_holds: Vec<HoldView>,
    /// Resolutions open for voting.
    pub open_resolutions: Vec<ResolutionSummary>,
    /// Upcoming board and committee meetings.
    pub upcoming_meetings: Vec<MeetingSummary>,
    /// Recent decisions.
    pub recent_decisions: Vec<DecisionView>,
    /// Executive performance and reporting overview.
    pub executive_performance: Panel,
}

/// Capabilities that later phases deliver, per office.
pub fn pending_modules(office: ExecutiveOffice) -> Vec<PendingModule> {
    use ExecutiveOffice as O;
    let m = |name, phase| PendingModule { name, phase };
    match office {
        O::Ceo => vec![
            m("Mission status (mission control)", "Phase 6"),
            m("Manufacturing capacity", "Phase 5"),
        ],
        O::Coo => vec![m("Production schedules", "Phase 5")],
        O::Cto => vec![m("Engineering verification matrices", "Phase 5")],
        O::Cso => vec![m("Publications and experiment tracking", "Phase 7")],
        O::Cfo => vec![m("Multi-year financial planning", "Phase 3")],
        O::Crdo => vec![m(
            "Research partnerships and technology transfer register",
            "Phase 7",
        )],
        O::Cmoo => vec![
            m(
                "Active missions, telemetry and ground-station status",
                "Phase 6",
            ),
            m("Launch operations", "Phase 6"),
        ],
        O::Cmio => vec![m(
            "Factory capacity, production lines and equipment utilisation",
            "Phase 5",
        )],
        O::Cqso => vec![m(
            "Non-conformance reports and corrective/preventive actions",
            "Phase 3",
        )],
        O::Cio => vec![m("Infrastructure availability monitoring", "Phase 8")],
        O::Ciso => vec![m("Threat monitoring and incident response", "Phase 8")],
        O::Chro => vec![m("Recruitment and training", "Phase 3")],
        O::Cpsco => vec![m("Suppliers, contracts and inventory", "Phase 3")],
        O::Csbdo => vec![m("Market research and commercial pipeline", "Phase 9")],
        O::Clrao => vec![m("Licensing and regulatory filings register", "Phase 3")],
        O::Cico => vec![m("International agreements register", "Phase 7")],
        O::Cifo => vec![
            m(
                "Equipment, maintenance records and facility budgets",
                "Phase 4",
            ),
            m("3D campus view", "Phase 4"),
        ],
        O::Cdaio => vec![m(
            "AI services, model registry and AI governance records",
            "Phase 8",
        )],
    }
}

/// Prefixes KPI SQL with a `ctx` CTE naming the seven bind parameters, so
/// each query uses only what it needs: `office_filter` (NULL = whole
/// organisation), `as_of`, `fy_label`, `holder` (employee id), `office`,
/// `fy_start` and `previous_fy`.
macro_rules! kpi_sql {
    ($body:literal) => {
        concat!(
            "WITH ctx AS (SELECT $1::text AS office_filter, $2::date AS as_of, $3::text AS fy_label, ",
            "$4::uuid AS holder, $5::text AS office, $6::date AS fy_start, $7::text AS previous_fy) ",
            $body
        )
    };
}

struct Ctx {
    office: ExecutiveOffice,
    office_filter: Option<&'static str>,
    as_of: NaiveDate,
    fy_label: String,
    fy_start: NaiveDate,
    previous_fy_label: String,
    currency: Currency,
    holder: Option<Uuid>,
    position: BudgetPosition,
    projects: Vec<ProjectSummary>,
}

impl Store {
    async fn count(&self, sql: &'static str, ctx: &Ctx) -> StoreResult<i64> {
        Ok(sqlx::query_scalar::<_, i64>(sql)
            .bind(ctx.office_filter)
            .bind(ctx.as_of)
            .bind(&ctx.fy_label)
            .bind(ctx.holder)
            .bind(ctx.office.as_str())
            .bind(ctx.fy_start)
            .bind(&ctx.previous_fy_label)
            .fetch_one(&self.pool)
            .await?)
    }

    async fn float(&self, sql: &'static str, ctx: &Ctx) -> StoreResult<Option<f64>> {
        Ok(sqlx::query_scalar::<_, Option<f64>>(sql)
            .bind(ctx.office_filter)
            .bind(ctx.as_of)
            .bind(&ctx.fy_label)
            .bind(ctx.holder)
            .bind(ctx.office.as_str())
            .bind(ctx.fy_start)
            .bind(&ctx.previous_fy_label)
            .fetch_one(&self.pool)
            .await?)
    }

    // KPI SQL is written with `kpi_sql!`, which binds the context parameters.
    async fn kpi_value(&self, def: &KpiDefinition, ctx: &Ctx) -> StoreResult<KpiValue> {
        let unavailable = |reason: &str| KpiValue::Unavailable(reason.to_owned());
        let value = match def.code {
            "portfolio.headcount" => KpiValue::Count(self.count(
                kpi_sql!("SELECT count(*) FROM employees e LEFT JOIN employee_portfolio p ON p.employee_id = e.id CROSS JOIN ctx
                  WHERE e.status <> 'separated' AND (ctx.office_filter IS NULL OR p.office_code = ctx.office_filter)"), ctx).await?),
            "portfolio.vacancies" => KpiValue::Count(self.count(
                kpi_sql!("SELECT coalesce(sum(greatest(v.authorised_headcount - (SELECT count(*) FROM employees e
                          WHERE e.division_id = v.id AND e.status <> 'separated'), 0)), 0)::bigint
                   FROM divisions v JOIN division_portfolio p ON p.division_id = v.id CROSS JOIN ctx
                  WHERE ctx.office_filter IS NULL OR p.office_code = ctx.office_filter"), ctx).await?),
            "portfolio.budget_utilisation" => {
                if ctx.position.allocated.is_zero() {
                    unavailable("no budget allocated to this portfolio")
                } else {
                    KpiValue::Percent(ctx.position.utilisation * 100.0)
                }
            }
            "portfolio.forecast_variance" => KpiValue::Money(ctx.position.forecast_variance),
            "projects.sponsored_active" => KpiValue::Count(ctx.projects.len() as i64),
            "projects.at_risk" => KpiValue::Count(ctx.projects.iter().filter(|p| p.health != Health::Green).count() as i64),
            "approvals.pending" => KpiValue::Count(self.count(
                kpi_sql!("SELECT count(*) FROM approval_steps s CROSS JOIN ctx WHERE s.status = 'pending' AND s.office_code = ctx.office"), ctx).await?),
            "approvals.mean_cycle_days" => match self.float(
                kpi_sql!("SELECT avg(extract(epoch FROM s.decided_at - s.pending_since) / 86400.0)::float8
                   FROM approval_steps s CROSS JOIN ctx
                  WHERE s.office_code = ctx.office AND s.status IN ('approved', 'rejected') AND s.decided_at IS NOT NULL
                    AND s.pending_since IS NOT NULL AND s.decided_at::date >= ctx.fy_start"), ctx).await? {
                Some(days) => KpiValue::Days(days),
                None => unavailable("no steps decided this fiscal year"),
            },
            "governance.actions_overdue" => KpiValue::Count(self.count(
                kpi_sql!("SELECT count(*) FROM action_items a CROSS JOIN ctx
                  WHERE a.status = 'open' AND a.owner_employee_id = ctx.holder AND a.due_on < ctx.as_of"), ctx).await?),
            "reporting.compliance" => {
                let due = self.count(
                    kpi_sql!("SELECT count(*) FROM executive_reports r CROSS JOIN ctx
                      WHERE r.office_code = ctx.office AND r.due_on <= ctx.as_of AND r.due_on >= ctx.fy_start"), ctx).await?;
                let on_time = self.count(
                    kpi_sql!("SELECT count(*) FROM executive_reports r CROSS JOIN ctx
                      WHERE r.office_code = ctx.office AND r.due_on <= ctx.as_of AND r.due_on >= ctx.fy_start
                        AND r.submitted_at IS NOT NULL AND r.submitted_at::date <= r.due_on"), ctx).await?;
                if due == 0 {
                    unavailable("no reports have fallen due this fiscal year")
                } else {
                    KpiValue::Percent(on_time as f64 * 100.0 / due as f64)
                }
            }
            "org.workforce_total" => KpiValue::Count(sqlx::query_scalar("SELECT count(*) FROM employees WHERE status <> 'separated'").fetch_one(&self.pool).await?),
            "org.programmes_active" => KpiValue::Count(sqlx::query_scalar("SELECT count(*) FROM programmes WHERE status = 'active'").fetch_one(&self.pool).await?),
            "org.critical_risks" => KpiValue::Count(sqlx::query_scalar("SELECT count(*) FROM risks WHERE status <> 'closed' AND likelihood * impact >= 15").fetch_one(&self.pool).await?),
            "org.pending_decisions" => KpiValue::Count(sqlx::query_scalar(
                "SELECT (SELECT count(*) FROM approval_steps WHERE status = 'pending' AND office_code = 'ceo')
                      + (SELECT count(*) FROM resolutions WHERE status IN ('draft', 'open'))").fetch_one(&self.pool).await?),
            "ops.projects_delayed" => KpiValue::Count(ctx.projects.iter().filter(|p| p.slip_days > 0).count() as i64),
            "ops.mean_slip_days" => {
                let delayed: Vec<i64> = ctx.projects.iter().filter(|p| p.slip_days > 0).map(|p| p.slip_days).collect();
                if delayed.is_empty() {
                    unavailable("no delayed projects")
                } else {
                    KpiValue::Days(delayed.iter().sum::<i64>() as f64 / delayed.len() as f64)
                }
            }
            "ops.staff_on_projects" => match self.float(
                kpi_sql!("SELECT (SELECT count(DISTINCT a.employee_id) FROM project_assignments a JOIN projects p ON p.id = a.project_id
                          JOIN employees e ON e.id = a.employee_id WHERE p.status IN ('active', 'on_hold') AND e.status <> 'separated')::float8
                        * 100.0 / nullif((SELECT count(*) FROM employees WHERE status <> 'separated'), 0)
                   FROM ctx"), ctx).await? {
                Some(p) => KpiValue::Percent(p),
                None => unavailable("no employees"),
            },
            "eng.reviews_due_90d" => KpiValue::Count(self.count(
                kpi_sql!("SELECT count(*) FROM milestones m JOIN projects p ON p.id = m.project_id CROSS JOIN ctx
                  WHERE m.status = 'planned' AND m.kind IN ('srr', 'pdr', 'cdr', 'qr', 'trr', 'frr')
                    AND p.status IN ('active', 'on_hold') AND m.planned_date >= ctx.as_of AND m.planned_date < ctx.as_of + 90"), ctx).await?),
            "eng.reviews_overdue" => KpiValue::Count(self.count(
                kpi_sql!("SELECT count(*) FROM milestones m JOIN projects p ON p.id = m.project_id CROSS JOIN ctx
                  WHERE m.status = 'planned' AND m.kind IN ('srr', 'pdr', 'cdr', 'qr', 'trr', 'frr')
                    AND p.status IN ('active', 'on_hold') AND m.planned_date < ctx.as_of"), ctx).await?),
            "eng.technical_risks" => KpiValue::Count(sqlx::query_scalar("SELECT count(*) FROM risks WHERE status <> 'closed' AND category = 'technical'").fetch_one(&self.pool).await?),
            "sci.milestones_fy" => KpiValue::Count(self.count(
                kpi_sql!("SELECT count(*) FROM milestones m JOIN projects p ON p.id = m.project_id CROSS JOIN ctx
                  WHERE p.sponsor_office = 'cso' AND m.status = 'achieved' AND m.achieved_on BETWEEN ctx.fy_start AND ctx.as_of"), ctx).await?),
            "fin.appropriation" => KpiValue::Money(Money::new(
                sqlx::query_scalar("SELECT appropriation_minor FROM fiscal_years WHERE label = $1").bind(&ctx.fy_label).fetch_one(&self.pool).await?,
                ctx.currency)),
            "fin.spent_fy" => KpiValue::Money(ctx.position.spent),
            "fin.revenue_fy" => KpiValue::Money(Money::new(
                sqlx::query_scalar("SELECT coalesce(sum(amount_minor), 0)::bigint FROM revenues WHERE fiscal_year = $1 AND recognised_on <= $2")
                    .bind(&ctx.fy_label).bind(ctx.as_of).fetch_one(&self.pool).await?, ctx.currency)),
            "fin.forecast_year_end" => KpiValue::Money(ctx.position.forecast),
            "fin.procurement_spend_fy" => KpiValue::Money(Money::new(
                sqlx::query_scalar("SELECT coalesce(sum(x.amount_minor), 0)::bigint FROM expenditures x JOIN budget_lines b ON b.id = x.budget_line_id
                                     WHERE b.fiscal_year = $1 AND b.category = 'procurement' AND x.incurred_on <= $2")
                    .bind(&ctx.fy_label).bind(ctx.as_of).fetch_one(&self.pool).await?, ctx.currency)),
            "rnd.mean_trl" => {
                let trls: Vec<f64> = ctx.projects.iter().filter_map(|p| p.technology_readiness_level).map(f64::from).collect();
                if trls.is_empty() {
                    unavailable("no active projects with a TRL")
                } else {
                    KpiValue::Ratio(trls.iter().sum::<f64>() / trls.len() as f64)
                }
            }
            "qs.safety_holds_active" => KpiValue::Count(sqlx::query_scalar("SELECT count(*) FROM safety_holds WHERE released_at IS NULL").fetch_one(&self.pool).await?),
            "qs.safety_risks" => KpiValue::Count(sqlx::query_scalar("SELECT count(*) FROM risks WHERE status <> 'closed' AND category = 'safety'").fetch_one(&self.pool).await?),
            "qs.unmitigated_high_risks" => KpiValue::Count(sqlx::query_scalar("SELECT count(*) FROM risks WHERE status = 'open' AND likelihood * impact >= 10").fetch_one(&self.pool).await?),
            "it.database_size_mb" => KpiValue::Ratio(sqlx::query_scalar::<_, i64>("SELECT pg_database_size(current_database())").fetch_one(&self.pool).await? as f64 / 1.0e6),
            "it.active_sessions" => KpiValue::Count(sqlx::query_scalar(
                "SELECT count(*) FROM sessions WHERE revoked_at IS NULL AND last_seen_at > now() - interval '60 minutes'").fetch_one(&self.pool).await?),
            "sec.users_without_mfa" => KpiValue::Count(sqlx::query_scalar(
                "SELECT count(*) FROM users WHERE is_active AND kind = 'human' AND NOT mfa_enabled").fetch_one(&self.pool).await?),
            "sec.failed_logins_24h" => KpiValue::Count(sqlx::query_scalar(
                "SELECT count(*) FROM login_events WHERE occurred_at > now() - interval '24 hours'
                   AND outcome IN ('bad_password', 'unknown_user', 'locked', 'mfa_failed', 'inactive')").fetch_one(&self.pool).await?),
            "sec.locked_accounts" => KpiValue::Count(sqlx::query_scalar("SELECT count(*) FROM users WHERE locked_until > now()").fetch_one(&self.pool).await?),
            "sec.audit_chain_intact" => KpiValue::Ratio(if self.verify_audit_chain().await?.is_none() { 1.0 } else { 0.0 }),
            "hr.reviews_completed" => {
                let execs: i64 = sqlx::query_scalar("SELECT count(*) FROM executive_appointments WHERE ended_on IS NULL").fetch_one(&self.pool).await?;
                let done = self.count(
                    kpi_sql!("SELECT count(*) FROM performance_reviews r JOIN executive_appointments a
                         ON a.employee_id = r.subject_employee_id AND a.ended_on IS NULL CROSS JOIN ctx
                      WHERE r.period_label = ctx.previous_fy AND r.status = 'final'"), ctx).await?;
                if execs == 0 { unavailable("no executives appointed") } else { KpiValue::Percent(done as f64 * 100.0 / execs as f64) }
            }
            "proc.expenditure_pending" => KpiValue::Count(sqlx::query_scalar(
                "SELECT count(*) FROM approval_requests WHERE kind = 'expenditure' AND status IN ('in_review', 'on_hold')").fetch_one(&self.pool).await?),
            "strat.proposals_in_review" => KpiValue::Count(sqlx::query_scalar(
                "SELECT count(*) FROM approval_requests WHERE kind = 'programme_proposal' AND status IN ('in_review', 'on_hold')").fetch_one(&self.pool).await?),
            "legal.declarations_open" => KpiValue::Count(sqlx::query_scalar(
                "SELECT count(*) FROM interest_declarations WHERE status IN ('open', 'managed')").fetch_one(&self.pool).await?),
            "legal.minutes_approved" => {
                let row = sqlx::query(
                    "SELECT count(*) AS completed, count(*) FILTER (WHERE mm.status = 'approved') AS approved
                       FROM meetings m LEFT JOIN meeting_minutes mm ON mm.meeting_id = m.id
                      WHERE m.status = 'completed' AND m.body IN ('board', 'committee')",
                )
                .fetch_one(&self.pool)
                .await?;
                let completed: i64 = row.try_get("completed")?;
                let approved: i64 = row.try_get("approved")?;
                if completed == 0 { unavailable("no completed meetings") } else { KpiValue::Percent(approved as f64 * 100.0 / completed as f64) }
            }
            "intl.partnered_projects" => KpiValue::Count(sqlx::query_scalar(
                "SELECT count(*) FROM projects WHERE status IN ('active', 'on_hold') AND international_partner IS NOT NULL").fetch_one(&self.pool).await?),
            "fac.operational" => KpiValue::Count(sqlx::query_scalar("SELECT count(*) FROM facilities WHERE operating_status = 'operational'").fetch_one(&self.pool).await?),
            "fac.degraded" => KpiValue::Count(sqlx::query_scalar(
                "SELECT count(*) FROM facilities WHERE operating_status IN ('under_maintenance', 'commissioning', 'under_construction')").fetch_one(&self.pool).await?),
            "data.quality_score" => {
                let checks = self.integrity_report().await?;
                if checks.is_empty() {
                    unavailable("no checks defined")
                } else {
                    KpiValue::Percent(checks.iter().filter(|c| c.violations == 0).count() as f64 * 100.0 / checks.len() as f64)
                }
            }
            other => unavailable(&format!("indicator {other} is not implemented")),
        };
        Ok(value)
    }

    async fn context(&self, office: ExecutiveOffice, as_of: NaiveDate) -> StoreResult<Ctx> {
        let fy = self.active_fiscal_year().await?;
        let domain_fy = fy.fiscal_year()?;
        let previous_fy_label = domain_fy.previous()?.label();
        let holder = self.office_holder(office).await?.map(|e| e.0);
        let filter = ProjectFilter {
            sponsor: (office != ExecutiveOffice::Ceo).then_some(office),
            live_only: true,
            ..ProjectFilter::default()
        };
        Ok(Ctx {
            office,
            office_filter: (office != ExecutiveOffice::Ceo).then_some(office.as_str()),
            as_of,
            fy_start: fy.starts_on,
            fy_label: fy.label.clone(),
            previous_fy_label,
            currency: fy.appropriation.currency(),
            holder,
            position: self.portfolio_position(office, as_of).await?,
            projects: self.projects(&filter, as_of).await?,
        })
    }

    /// Indicators for an office.
    pub async fn kpis(
        &self,
        office: ExecutiveOffice,
        as_of: NaiveDate,
    ) -> StoreResult<Vec<KpiReading>> {
        let ctx = self.context(office, as_of).await?;
        self.kpis_with(office, &ctx).await
    }

    async fn kpis_with(&self, office: ExecutiveOffice, ctx: &Ctx) -> StoreResult<Vec<KpiReading>> {
        let mut out = Vec::new();
        for def in kpis_for(office) {
            out.push(KpiReading {
                code: def.code,
                name: def.name,
                unit: def.unit,
                direction: def.direction,
                definition: def.definition,
                source: def.source,
                value: self.kpi_value(def, ctx).await?,
            });
        }
        Ok(out)
    }

    /// The dashboard of an office. Viewers need `dashboard.all`, or
    /// `dashboard.own` while holding the office.
    pub async fn executive_dashboard(
        &self,
        actor: &Actor,
        office: ExecutiveOffice,
        as_of: NaiveDate,
        now: DateTime<Utc>,
    ) -> StoreResult<ExecutiveDashboard> {
        if !(actor.can(Permission::DashboardAll)
            || (actor.can(Permission::DashboardOwn) && actor.holds(office)))
        {
            return Err(orbital_core::DomainError::forbidden(
                "you may only view your own executive dashboard",
            )
            .into());
        }
        let ctx = self.context(office, as_of).await?;
        let kpis = self.kpis_with(office, &ctx).await?;
        let profile = self.executive_profile(office).await?;
        let holder = ctx.holder.map(orbital_core::ids::EmployeeId::from_uuid);
        let action_items = match holder {
            Some(h) => self
                .action_items(None, Some(h))
                .await?
                .into_iter()
                .filter(|a| a.status == orbital_governance::meetings::ActionStatus::Open)
                .collect(),
            None => Vec::new(),
        };
        let mut sponsored = ctx.projects.clone();
        sponsored.sort_by_key(|p| (std::cmp::Reverse(p.health), std::cmp::Reverse(p.slip_days)));
        sponsored.truncate(12);
        Ok(ExecutiveDashboard {
            fiscal_year: ctx.fy_label.clone(),
            budget: ctx.position,
            approval_queue: self.approval_queue(office).await?,
            approval_history: self.approval_history(office, 10).await?,
            upcoming_meetings: self.executive_calendar(office, now, 6).await?,
            action_items,
            reports: self.executive_reports(office, as_of).await?,
            reviews: self.performance_reviews_for(office).await?,
            unread_messages: self.unread_count(actor).await?,
            panels: self.office_panels(office, as_of, &ctx).await?,
            pending_modules: pending_modules(office),
            sponsored_projects: sponsored,
            profile,
            kpis,
            as_of,
        })
    }

    async fn office_panels(
        &self,
        office: ExecutiveOffice,
        as_of: NaiveDate,
        ctx: &Ctx,
    ) -> StoreResult<Vec<Panel>> {
        use ExecutiveOffice as O;
        let mut panels = Vec::new();
        match office {
            O::Ceo => {
                panels.push(self.executive_overview_panel(as_of).await?);
                panels.push(self.departments_panel(as_of).await?);
                panels.push(
                    self.risks_panel("Critical risks (score 15 or more)", 15)
                        .await?,
                );
            }
            O::Coo => {
                let mut p = Panel::new(
                    "Delayed projects",
                    &[
                        "Project",
                        "Sponsor",
                        "Dept",
                        "Slip (days)",
                        "Progress",
                        "Health",
                    ],
                    "projects (forecast vs planned end)",
                );
                for pr in ctx.projects.iter().filter(|p| p.slip_days > 0) {
                    p.rows.push(vec![
                        format!("{} {}", pr.code, pr.name),
                        pr.sponsor_office.abbreviation().into(),
                        pr.department_code.clone(),
                        pr.slip_days.to_string(),
                        format!("{}%", pr.progress_percent),
                        pr.health.label().into(),
                    ]);
                }
                panels.push(p);
                panels.push(self.workload_panel().await?);
            }
            O::Cto | O::Cmio | O::Cmoo => {
                panels.push(self.reviews_panel(as_of).await?);
                panels.push(self.risks_by_category_panel("technical").await?);
            }
            O::Cso | O::Crdo => {
                let mut p = Panel::new(
                    "Research projects",
                    &["Project", "TRL", "Progress", "Spend to date", "Health"],
                    "projects, expenditures",
                );
                for pr in &ctx.projects {
                    p.rows.push(vec![
                        format!("{} {}", pr.code, pr.name),
                        pr.technology_readiness_level
                            .map(|t| t.to_string())
                            .unwrap_or_else(|| "-".into()),
                        format!("{}%", pr.progress_percent),
                        pr.actual_cost.format_compact(),
                        pr.health.label().into(),
                    ]);
                }
                panels.push(p);
            }
            O::Cfo => {
                panels.push(self.departments_panel(as_of).await?);
            }
            O::Cqso => {
                let mut p = Panel::new(
                    "Active safety holds",
                    &["Hold", "Subject", "Placed", "Reason"],
                    "safety_holds",
                );
                for h in self.safety_holds(true).await? {
                    p.rows.push(vec![
                        h.code,
                        h.subject_code.unwrap_or_default(),
                        h.placed_at.date_naive().to_string(),
                        h.reason,
                    ]);
                }
                panels.push(p);
                panels.push(self.risks_by_category_panel("safety").await?);
            }
            O::Cio | O::Ciso => {
                panels.push(self.security_panel().await?);
            }
            O::Chro => {
                for (title, dim) in [
                    ("Workforce by level", HeadcountDimension::Level),
                    ("Workforce by job family", HeadcountDimension::Family),
                    ("Workforce by department", HeadcountDimension::Department),
                ] {
                    let mut p = Panel::new(title, &["Group", "Headcount"], "employees");
                    for (bucket, n) in self.headcount_breakdown(dim, None).await? {
                        p.rows.push(vec![bucket, group(n)]);
                    }
                    panels.push(p);
                }
            }
            O::Cpsco | O::Csbdo => {
                let mut p = Panel::new(
                    "Approval pipeline",
                    &["Request", "Kind", "Status", "Amount", "Waiting on"],
                    "approval_requests, approval_steps",
                );
                let rows = sqlx::query(
                    "SELECT r.code, r.title, r.kind, r.status, r.amount_minor, r.currency,
                            coalesce(o.abbreviation, CASE WHEN s.id IS NOT NULL THEN 'Board' END) AS waiting
                       FROM approval_requests r LEFT JOIN approval_steps s ON s.request_id = r.id AND s.status = 'pending'
                       LEFT JOIN executive_offices o ON o.code = s.office_code
                      WHERE r.status IN ('in_review', 'on_hold') ORDER BY r.submitted_at",
                ).fetch_all(&self.pool).await?;
                for r in rows {
                    let amount = match (
                        r.try_get::<Option<i64>, _>("amount_minor")?,
                        r.try_get::<Option<String>, _>("currency")?,
                    ) {
                        (Some(m), Some(c)) => Money::new(m, Currency::new(&c)?).format_compact(),
                        _ => "-".into(),
                    };
                    p.rows.push(vec![
                        format!(
                            "{} {}",
                            r.try_get::<String, _>("code")?,
                            r.try_get::<String, _>("title")?
                        ),
                        r.try_get("kind")?,
                        r.try_get("status")?,
                        amount,
                        r.try_get::<Option<String>, _>("waiting")?
                            .unwrap_or_default(),
                    ]);
                }
                panels.push(p);
            }
            O::Clrao => {
                let mut p = Panel::new(
                    "Conflict-of-interest declarations",
                    &["Code", "Declarant", "Subject", "Status"],
                    "interest_declarations",
                );
                for d in self.declarations().await? {
                    p.rows.push(vec![
                        d.code,
                        d.declarant,
                        d.subject,
                        d.status.label().into(),
                    ]);
                }
                panels.push(p);
            }
            O::Cico => {
                let mut p = Panel::new(
                    "Internationally partnered projects",
                    &["Project", "Partner", "Progress", "Health"],
                    "projects",
                );
                for pr in self
                    .projects(
                        &ProjectFilter {
                            live_only: true,
                            ..ProjectFilter::default()
                        },
                        as_of,
                    )
                    .await?
                    .into_iter()
                    .filter(|p| p.international_partner.is_some())
                {
                    p.rows.push(vec![
                        format!("{} {}", pr.code, pr.name),
                        pr.international_partner.clone().unwrap_or_default(),
                        format!("{}%", pr.progress_percent),
                        pr.health.label().into(),
                    ]);
                }
                panels.push(p);
            }
            O::Cifo => {
                let mut p = Panel::new(
                    "Facilities",
                    &[
                        "Facility",
                        "Status",
                        "Department",
                        "Workforce",
                        "Floor area (m²)",
                    ],
                    "facilities, employees",
                );
                for f in self.facilities().await? {
                    p.rows.push(vec![
                        format!("{} {}", f.code, f.name),
                        f.operating_status.label().into(),
                        f.department_code,
                        group(f.workforce),
                        group(i64::from(f.gross_floor_area_m2)),
                    ]);
                }
                panels.push(p);
            }
            O::Cdaio => {
                let mut p = Panel::new(
                    "Automated data-quality checks",
                    &["Check", "Violations", "Examples"],
                    "integrity checks over the schema",
                );
                for c in self.integrity_report().await? {
                    p.rows.push(vec![
                        c.description.to_owned(),
                        c.violations.to_string(),
                        c.examples.join(", "),
                    ]);
                }
                panels.push(p);
            }
        }
        Ok(panels)
    }

    async fn executive_overview_panel(&self, as_of: NaiveDate) -> StoreResult<Panel> {
        let mut p = Panel::new(
            "Executive Leadership Team overview",
            &[
                "Office",
                "Holder",
                "Pending approvals",
                "Live projects",
                "At risk",
                "Budget utilisation",
                "Reports on time",
            ],
            "executive_appointments, approval_steps, projects, budget_lines, expenditures, executive_reports",
        );
        let directory = self.executive_directory().await?;
        let all_projects = self
            .projects(
                &ProjectFilter {
                    live_only: true,
                    ..ProjectFilter::default()
                },
                as_of,
            )
            .await?;
        for entry in directory {
            let office = entry.office;
            let pending: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM approval_steps WHERE status = 'pending' AND office_code = $1",
            )
            .bind(office.as_str())
            .fetch_one(&self.pool)
            .await?;
            let sponsored: Vec<&ProjectSummary> = all_projects
                .iter()
                .filter(|p| office == ExecutiveOffice::Ceo || p.sponsor_office == office)
                .collect();
            let at_risk = sponsored
                .iter()
                .filter(|p| p.health != Health::Green)
                .count();
            let position = self.portfolio_position(office, as_of).await?;
            let reports = self.executive_reports(office, as_of).await?;
            let due: Vec<&ReportView> = reports.iter().filter(|r| r.due_on <= as_of).collect();
            let on_time = due
                .iter()
                .filter(|r| r.submitted_at.is_some() && !r.late)
                .count();
            p.rows.push(vec![
                format!("{} {}", entry.executive_code, office.abbreviation()),
                entry
                    .holder
                    .map(|h| h.name)
                    .unwrap_or_else(|| "Vacant".into()),
                pending.to_string(),
                sponsored.len().to_string(),
                at_risk.to_string(),
                if position.allocated.is_zero() {
                    "-".into()
                } else {
                    format!("{:.1}%", position.utilisation * 100.0)
                },
                if due.is_empty() {
                    "-".into()
                } else {
                    format!("{on_time}/{}", due.len())
                },
            ]);
        }
        Ok(p)
    }

    async fn departments_panel(&self, as_of: NaiveDate) -> StoreResult<Panel> {
        let mut p = Panel::new(
            "Departments",
            &[
                "Department",
                "Line office",
                "Headcount",
                "Allocated",
                "Spent",
                "Utilisation",
                "Run-rate variance",
            ],
            "departments, employees, budget_lines, expenditures",
        );
        let summary = self.finance_summary(&Actor::system(), as_of).await?;
        let departments = self.departments().await?;
        for d in summary.by_department {
            let headcount = departments
                .iter()
                .find(|x| x.code == d.code)
                .map_or(0, |x| x.headcount);
            p.rows.push(vec![
                format!("{} {}", d.code, d.name),
                d.line_office.abbreviation().into(),
                group(headcount),
                d.position.allocated.format_compact(),
                d.position.spent.format_compact(),
                format!("{:.1}%", d.position.utilisation * 100.0),
                d.position.forecast_variance.format_compact(),
            ]);
        }
        Ok(p)
    }

    async fn risks_panel(&self, title: &str, min_score: i16) -> StoreResult<Panel> {
        let mut p = Panel::new(
            title,
            &["Risk", "Project", "Category", "Score", "Status", "Owner"],
            "risks",
        );
        for r in self.risks(Some(min_score)).await? {
            p.rows.push(vec![
                format!("{} {}", r.code, r.title),
                r.project_code.unwrap_or_default(),
                r.category.label().into(),
                r.score.to_string(),
                r.status.label().into(),
                r.owner,
            ]);
        }
        Ok(p)
    }

    async fn risks_by_category_panel(&self, category: &str) -> StoreResult<Panel> {
        let mut p = Panel::new(
            &format!("Live {category} risks"),
            &["Risk", "Project", "Score", "Band", "Status"],
            "risks",
        );
        for r in self
            .risks(None)
            .await?
            .into_iter()
            .filter(|r| r.category.as_str() == category)
        {
            p.rows.push(vec![
                format!("{} {}", r.code, r.title),
                r.project_code.unwrap_or_default(),
                r.score.to_string(),
                r.band.label().into(),
                r.status.label().into(),
            ]);
        }
        Ok(p)
    }

    async fn reviews_panel(&self, as_of: NaiveDate) -> StoreResult<Panel> {
        let mut p = Panel::new(
            "Technical review gates (next 180 days and overdue)",
            &["Project", "Review", "Planned", "Forecast", "State"],
            "milestones",
        );
        let rows = sqlx::query(
            "SELECT p.code, p.name, m.kind, m.planned_date, m.forecast_date FROM milestones m JOIN projects p ON p.id = m.project_id
              WHERE m.status = 'planned' AND m.kind IN ('srr', 'pdr', 'cdr', 'qr', 'trr', 'frr')
                AND p.status IN ('active', 'on_hold') AND m.planned_date < $1 + 180
              ORDER BY m.planned_date",
        ).bind(as_of).fetch_all(&self.pool).await?;
        for r in rows {
            let planned: NaiveDate = r.try_get("planned_date")?;
            let kind: orbital_programmes::MilestoneKind =
                crate::parse(&r.try_get::<String, _>("kind")?)?;
            p.rows.push(vec![
                format!(
                    "{} {}",
                    r.try_get::<String, _>("code")?,
                    r.try_get::<String, _>("name")?
                ),
                kind.label().into(),
                planned.to_string(),
                r.try_get::<NaiveDate, _>("forecast_date")?.to_string(),
                if planned < as_of {
                    "Overdue".into()
                } else {
                    "Upcoming".into()
                },
            ]);
        }
        Ok(p)
    }

    async fn workload_panel(&self) -> StoreResult<Panel> {
        let mut p = Panel::new(
            "Department workloads",
            &[
                "Department",
                "Live projects",
                "Staff assigned",
                "Headcount",
                "Assigned share",
            ],
            "projects, project_assignments, employees",
        );
        let rows = sqlx::query(
            "SELECT d.code, d.name,
                    (SELECT count(*) FROM projects p WHERE p.department_id = d.id AND p.status IN ('active', 'on_hold')) AS live,
                    (SELECT count(DISTINCT a.employee_id) FROM project_assignments a JOIN employees e ON e.id = a.employee_id
                      JOIN projects p ON p.id = a.project_id WHERE e.department_id = d.id AND p.status IN ('active', 'on_hold')) AS assigned,
                    (SELECT count(*) FROM employees e WHERE e.department_id = d.id AND e.status <> 'separated') AS headcount
               FROM departments d ORDER BY d.code",
        ).fetch_all(&self.pool).await?;
        for r in rows {
            let assigned: i64 = r.try_get("assigned")?;
            let headcount: i64 = r.try_get("headcount")?;
            p.rows.push(vec![
                format!(
                    "{} {}",
                    r.try_get::<String, _>("code")?,
                    r.try_get::<String, _>("name")?
                ),
                r.try_get::<i64, _>("live")?.to_string(),
                group(assigned),
                group(headcount),
                if headcount == 0 {
                    "-".into()
                } else {
                    format!("{:.0}%", assigned as f64 * 100.0 / headcount as f64)
                },
            ]);
        }
        Ok(p)
    }

    async fn security_panel(&self) -> StoreResult<Panel> {
        let mut p = Panel::new(
            "Platform security and health",
            &["Measure", "Value"],
            "users, sessions, login_events, audit_log, _sqlx_migrations",
        );
        let row = sqlx::query(
            "SELECT (SELECT count(*) FROM users WHERE is_active) AS active_users,
                    (SELECT count(*) FROM users WHERE is_active AND mfa_enabled) AS mfa_users,
                    (SELECT count(*) FROM user_roles WHERE role_code IN ('administrator', 'ceo', 'executive', 'board_member')) AS privileged,
                    (SELECT count(*) FROM login_events WHERE occurred_at > now() - interval '7 days' AND outcome = 'success') AS logins_7d,
                    (SELECT count(*) FROM login_events WHERE occurred_at > now() - interval '7 days' AND outcome <> 'success' AND outcome <> 'mfa_success') AS failures_7d,
                    (SELECT count(*) FROM audit_log) AS audit_entries",
        ).fetch_one(&self.pool).await?;
        let broken = self.verify_audit_chain().await?;
        for (label, value) in [
            (
                "Active accounts",
                row.try_get::<i64, _>("active_users")?.to_string(),
            ),
            (
                "Accounts with MFA",
                row.try_get::<i64, _>("mfa_users")?.to_string(),
            ),
            (
                "Privileged role grants",
                row.try_get::<i64, _>("privileged")?.to_string(),
            ),
            (
                "Successful logins (7 days)",
                row.try_get::<i64, _>("logins_7d")?.to_string(),
            ),
            (
                "Failed attempts (7 days)",
                row.try_get::<i64, _>("failures_7d")?.to_string(),
            ),
            (
                "Audit entries",
                group(row.try_get::<i64, _>("audit_entries")?),
            ),
            (
                "Audit hash chain",
                broken.map_or_else(|| "Intact".to_owned(), |s| format!("BROKEN at entry {s}")),
            ),
            (
                "Schema migrations applied",
                self.schema_version().await?.to_string(),
            ),
        ] {
            p.rows.push(vec![label.to_owned(), value]);
        }
        Ok(p)
    }

    /// The Board's oversight dashboard (requires `governance.read`).
    pub async fn board_dashboard(
        &self,
        actor: &Actor,
        as_of: NaiveDate,
        now: DateTime<Utc>,
    ) -> StoreResult<BoardDashboard> {
        actor.require(Permission::GovernanceRead)?;
        let ctx = self.context(ExecutiveOffice::Ceo, as_of).await?;
        let mut kpis = Vec::new();
        for code in [
            "org.workforce_total",
            "org.programmes_active",
            "org.critical_risks",
            "org.pending_decisions",
            "portfolio.budget_utilisation",
            "fin.revenue_fy",
        ] {
            if let Some(def) = orbital_executive::kpi::kpi(code) {
                kpis.push(KpiReading {
                    code: def.code,
                    name: def.name,
                    unit: def.unit,
                    direction: def.direction,
                    definition: def.definition,
                    source: def.source,
                    value: self.kpi_value(def, &ctx).await?,
                });
            }
        }
        let revenue = match kpis
            .iter()
            .find(|k| k.code == "fin.revenue_fy")
            .map(|k| &k.value)
        {
            Some(KpiValue::Money(m)) => *m,
            _ => Money::zero(ctx.currency),
        };
        let upcoming: Vec<MeetingSummary> = self
            .meetings(Some(now - Duration::hours(1)), 20)
            .await?
            .into_iter()
            .filter(|m| m.body != orbital_governance::MeetingBody::ExecutiveLeadershipTeam)
            .take(6)
            .collect();
        let mut performance = Panel::new(
            "Executive performance and reporting",
            &[
                "Office",
                "Holder",
                "Latest review",
                "Rating",
                "Reports on time",
            ],
            "performance_reviews, executive_reports",
        );
        for entry in self.executive_directory().await? {
            let reviews = self.performance_reviews_for(entry.office).await?;
            let latest = reviews
                .iter()
                .find(|r| r.status == orbital_executive::reporting::ReviewStatus::Final);
            let reports = self.executive_reports(entry.office, as_of).await?;
            let due: Vec<&ReportView> = reports.iter().filter(|r| r.due_on <= as_of).collect();
            let on_time = due
                .iter()
                .filter(|r| r.submitted_at.is_some() && !r.late)
                .count();
            performance.rows.push(vec![
                entry.office.abbreviation().into(),
                entry
                    .holder
                    .map(|h| h.name)
                    .unwrap_or_else(|| "Vacant".into()),
                latest
                    .map(|r| r.period_label.clone())
                    .unwrap_or_else(|| "None".into()),
                latest.and_then(|r| r.rating_label).unwrap_or("-").into(),
                if due.is_empty() {
                    "-".into()
                } else {
                    format!("{on_time}/{}", due.len())
                },
            ]);
        }
        Ok(BoardDashboard {
            as_of,
            fiscal_year: ctx.fy_label.clone(),
            budget: ctx.position,
            revenue,
            programmes: self.programmes().await?,
            projects_at_risk: ctx
                .projects
                .iter()
                .filter(|p| p.health != Health::Green)
                .cloned()
                .collect(),
            critical_risks: self.risks(Some(15)).await?,
            safety_holds: self.safety_holds(true).await?,
            open_resolutions: self
                .resolutions(Some(orbital_governance::ResolutionStatus::Open))
                .await?,
            upcoming_meetings: upcoming,
            recent_decisions: self
                .decisions(orbital_core::paging::PageRequest::new(Some(1), Some(5)))
                .await?
                .items,
            executive_performance: performance,
            kpis,
        })
    }
}
