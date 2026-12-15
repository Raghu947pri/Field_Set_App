//! Financial management: fiscal years, budget positions, expenditure and revenue.

use chrono::{Datelike, NaiveDate};
use serde::Serialize;
use sqlx::{PgConnection, Row};
use uuid::Uuid;

use orbital_core::audit::AuditEntry;
use orbital_core::{Currency, DomainError, Money};
use orbital_finance::ledger::{validate_expenditure, validate_revenue};
use orbital_finance::{BudgetCategory, BudgetPosition, FiscalYear, RevenueSource};
use orbital_organisation::ExecutiveOffice;
use orbital_security::Permission;

use crate::{Actor, Store, StoreResult, audit, parse};

/// A fiscal year record.
#[derive(Clone, Debug, Serialize)]
pub struct FiscalYearView {
    /// Label, e.g. `FY2026-27`.
    pub label: String,
    /// First day.
    pub starts_on: NaiveDate,
    /// Last day.
    pub ends_on: NaiveDate,
    /// `planning`, `active` or `closed`.
    pub status: String,
    /// Appropriated funding.
    pub appropriation: Money,
}

impl FiscalYearView {
    /// The domain fiscal year.
    pub fn fiscal_year(&self) -> StoreResult<FiscalYear> {
        Ok(FiscalYear::starting_in(
            self.starts_on.year(),
            self.starts_on.month(),
        )?)
    }
}

/// Budget position of a department.
#[derive(Clone, Debug, Serialize)]
pub struct DepartmentBudget {
    /// Department code.
    pub code: String,
    /// Department name.
    pub name: String,
    /// Line office.
    pub line_office: ExecutiveOffice,
    /// Position.
    pub position: BudgetPosition,
}

/// Organisation-wide financial summary.
#[derive(Clone, Debug, Serialize)]
pub struct FinanceSummary {
    /// Fiscal year.
    pub fiscal_year: FiscalYearView,
    /// As-of date.
    pub as_of: NaiveDate,
    /// Organisation-wide position.
    pub position: BudgetPosition,
    /// Appropriation not allocated to budget lines.
    pub unallocated: Money,
    /// Revenue recognised to date.
    pub revenue: Money,
    /// Revenue by source.
    pub revenue_by_source: Vec<(RevenueSource, Money)>,
    /// Positions by department.
    pub by_department: Vec<DepartmentBudget>,
    /// Allocation and spend by category.
    pub by_category: Vec<(BudgetCategory, Money, Money)>,
    /// Projects with the largest spend this year: (code, name, spend).
    pub top_projects: Vec<(String, String, Money)>,
    /// Spend per calendar month: (YYYY-MM, amount).
    pub monthly_spend: Vec<(String, Money)>,
}

/// Data for recording an expenditure directly (CFO office).
#[derive(Clone, Debug)]
pub struct NewExpenditure {
    /// Division code.
    pub division_code: String,
    /// Budget category.
    pub category: BudgetCategory,
    /// Project code, if project spend.
    pub project_code: Option<String>,
    /// Amount in minor units.
    pub amount_minor: i64,
    /// Description.
    pub description: String,
    /// Date incurred.
    pub incurred_on: NaiveDate,
}

/// Data for recording revenue (CFO office).
#[derive(Clone, Debug)]
pub struct NewRevenue {
    /// Source.
    pub source: RevenueSource,
    /// Amount in minor units.
    pub amount_minor: i64,
    /// Description.
    pub description: String,
    /// Date recognised.
    pub recognised_on: NaiveDate,
}

async fn currency(conn: &mut PgConnection) -> StoreResult<Currency> {
    let code: String =
        sqlx::query_scalar("SELECT reporting_currency FROM organisation_profile WHERE id = 1")
            .fetch_one(&mut *conn)
            .await?;
    Ok(Currency::new(&code)?)
}

async fn active_fy(conn: &mut PgConnection) -> StoreResult<FiscalYearView> {
    let r = sqlx::query("SELECT label, starts_on, ends_on, status, appropriation_minor, currency FROM fiscal_years WHERE status = 'active'")
        .fetch_optional(&mut *conn)
        .await?
        .ok_or_else(|| DomainError::not_found("fiscal year", "active"))?;
    Ok(FiscalYearView {
        label: r.try_get("label")?,
        starts_on: r.try_get("starts_on")?,
        ends_on: r.try_get("ends_on")?,
        status: r.try_get("status")?,
        appropriation: Money::new(
            r.try_get("appropriation_minor")?,
            Currency::new(&r.try_get::<String, _>("currency")?)?,
        ),
    })
}

async fn budget_line(
    conn: &mut PgConnection,
    fy: &str,
    division_code: &str,
    category: BudgetCategory,
) -> StoreResult<Uuid> {
    sqlx::query_scalar(
        "SELECT b.id FROM budget_lines b JOIN divisions v ON v.id = b.division_id
          WHERE b.fiscal_year = $1 AND v.code = $2 AND b.category = $3",
    )
    .bind(fy)
    .bind(division_code)
    .bind(category.as_str())
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(|| {
        DomainError::invariant(format!(
            "no {} budget line for division {division_code} in {fy}",
            category.label()
        ))
        .into()
    })
}

fn payload_str<'a>(payload: &'a serde_json::Value, key: &str) -> Option<&'a str> {
    payload
        .get(key)
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

/// Adds an approved allocation to the budget line named in the payload
/// (`division_code`, `category`). Payloads without a division do not touch
/// the ledger.
pub(crate) async fn apply_budget_allocation(
    conn: &mut PgConnection,
    actor: &Actor,
    request_id: Uuid,
    payload: &serde_json::Value,
    amount: Money,
    _today: NaiveDate,
) -> StoreResult<()> {
    let Some(division) = payload_str(payload, "division_code") else {
        return Ok(());
    };
    let category: BudgetCategory = parse(payload_str(payload, "category").unwrap_or("operations"))?;
    let fy = active_fy(conn).await?;
    let division_id: Uuid = sqlx::query_scalar("SELECT id FROM divisions WHERE code = $1")
        .bind(division)
        .fetch_optional(&mut *conn)
        .await?
        .ok_or_else(|| DomainError::not_found("division", division))?;
    sqlx::query(
        "INSERT INTO budget_lines (id, fiscal_year, division_id, category, allocated_minor, currency, approval_request_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (fiscal_year, division_id, category) DO UPDATE
            SET allocated_minor = budget_lines.allocated_minor + EXCLUDED.allocated_minor,
                approval_request_id = EXCLUDED.approval_request_id",
    )
    .bind(Uuid::now_v7())
    .bind(&fy.label)
    .bind(division_id)
    .bind(category.as_str())
    .bind(amount.minor())
    .bind(amount.currency().code())
    .bind(request_id)
    .execute(&mut *conn)
    .await?;
    audit::append(
        conn,
        actor,
        AuditEntry::new(
            "finance.budget.allocate",
            "budget_line",
            format!("{}/{division}/{}", fy.label, category.as_str()),
            format!(
                "Allocated {} to {division} {}",
                amount.format_full(),
                category.label()
            ),
        ),
    )
    .await?;
    Ok(())
}

/// Books an approved expenditure against the line named in the payload
/// (`division_code`, `category`, optional `project_code`).
pub(crate) async fn apply_expenditure(
    conn: &mut PgConnection,
    actor: &Actor,
    request_id: Uuid,
    payload: &serde_json::Value,
    amount: Money,
    today: NaiveDate,
) -> StoreResult<()> {
    let Some(division) = payload_str(payload, "division_code") else {
        return Ok(());
    };
    let category: BudgetCategory =
        parse(payload_str(payload, "category").unwrap_or("procurement"))?;
    let fy = active_fy(conn).await?;
    let description = payload_str(payload, "description")
        .unwrap_or("Approved expenditure")
        .to_owned();
    let description = validate_expenditure(amount, today, &fy.fiscal_year()?, &description)?;
    let line = budget_line(conn, &fy.label, division, category).await?;
    let project: Option<Uuid> = match payload_str(payload, "project_code") {
        Some(code) => Some(
            sqlx::query_scalar("SELECT id FROM projects WHERE code = $1")
                .bind(code)
                .fetch_optional(&mut *conn)
                .await?
                .ok_or_else(|| DomainError::not_found("project", code))?,
        ),
        None => None,
    };
    sqlx::query(
        "INSERT INTO expenditures (id, budget_line_id, project_id, amount_minor, currency, description, incurred_on,
                                   recorded_by, approval_request_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(Uuid::now_v7())
    .bind(line)
    .bind(project)
    .bind(amount.minor())
    .bind(amount.currency().code())
    .bind(&description)
    .bind(today)
    .bind(actor.user_id.map(|u| u.0))
    .bind(request_id)
    .execute(&mut *conn)
    .await?;
    audit::append(
        conn,
        actor,
        AuditEntry::new(
            "finance.expenditure.record",
            "budget_line",
            line.to_string(),
            format!("Booked {} against {division}", amount.format_full()),
        ),
    )
    .await?;
    Ok(())
}

impl Store {
    /// The active fiscal year.
    pub async fn active_fiscal_year(&self) -> StoreResult<FiscalYearView> {
        let mut conn = self.pool.acquire().await?;
        active_fy(&mut conn).await
    }

    /// Budget position of an executive office's portfolio (the CEO's is the
    /// whole organisation).
    pub async fn portfolio_position(
        &self,
        office: ExecutiveOffice,
        as_of: NaiveDate,
    ) -> StoreResult<BudgetPosition> {
        let mut conn = self.pool.acquire().await?;
        let fy = active_fy(&mut conn).await?;
        let office_filter = (office != ExecutiveOffice::Ceo).then_some(office.as_str());
        let row = sqlx::query(
            "SELECT coalesce(sum(b.allocated_minor), 0)::bigint AS allocated,
                    coalesce((SELECT sum(x.amount_minor) FROM expenditures x
                               JOIN budget_lines bl ON bl.id = x.budget_line_id
                               JOIN division_portfolio dp ON dp.division_id = bl.division_id
                              WHERE bl.fiscal_year = $1 AND x.incurred_on <= $3
                                AND ($2::text IS NULL OR dp.office_code = $2)), 0)::bigint AS spent
               FROM budget_lines b JOIN division_portfolio p ON p.division_id = b.division_id
              WHERE b.fiscal_year = $1 AND ($2::text IS NULL OR p.office_code = $2)",
        )
        .bind(&fy.label)
        .bind(office_filter)
        .bind(as_of)
        .fetch_one(&mut *conn)
        .await?;
        let cur = fy.appropriation.currency();
        Ok(BudgetPosition::compute(
            Money::new(row.try_get("allocated")?, cur),
            Money::new(row.try_get("spent")?, cur),
            &fy.fiscal_year()?,
            as_of,
        )?)
    }

    /// The organisation-wide financial summary (requires `finance.read`).
    pub async fn finance_summary(
        &self,
        actor: &Actor,
        as_of: NaiveDate,
    ) -> StoreResult<FinanceSummary> {
        actor.require(Permission::FinanceRead)?;
        let mut conn = self.pool.acquire().await?;
        let fy = active_fy(&mut conn).await?;
        let cur = fy.appropriation.currency();
        let domain_fy = fy.fiscal_year()?;
        let position = self.portfolio_position(ExecutiveOffice::Ceo, as_of).await?;
        let revenue_rows = sqlx::query(
            "SELECT source, sum(amount_minor)::bigint AS total FROM revenues
              WHERE fiscal_year = $1 AND recognised_on <= $2 GROUP BY source ORDER BY total DESC",
        )
        .bind(&fy.label)
        .bind(as_of)
        .fetch_all(&mut *conn)
        .await?;
        let mut revenue_by_source = Vec::new();
        for r in revenue_rows {
            revenue_by_source.push((
                parse(&r.try_get::<String, _>("source")?)?,
                Money::new(r.try_get("total")?, cur),
            ));
        }
        let revenue = Money::sum(cur, revenue_by_source.iter().map(|(_, m)| *m))?;
        let dept_rows = sqlx::query(
            "SELECT d.code, d.name, d.line_office,
                    coalesce((SELECT sum(b.allocated_minor) FROM budget_lines b JOIN divisions v ON v.id = b.division_id
                               WHERE v.department_id = d.id AND b.fiscal_year = $1), 0)::bigint AS allocated,
                    coalesce((SELECT sum(x.amount_minor) FROM expenditures x JOIN budget_lines b ON b.id = x.budget_line_id
                               JOIN divisions v ON v.id = b.division_id
                               WHERE v.department_id = d.id AND b.fiscal_year = $1 AND x.incurred_on <= $2), 0)::bigint AS spent
               FROM departments d ORDER BY d.code",
        )
        .bind(&fy.label)
        .bind(as_of)
        .fetch_all(&mut *conn)
        .await?;
        let mut by_department = Vec::new();
        for r in dept_rows {
            by_department.push(DepartmentBudget {
                code: r.try_get("code")?,
                name: r.try_get("name")?,
                line_office: parse(&r.try_get::<String, _>("line_office")?)?,
                position: BudgetPosition::compute(
                    Money::new(r.try_get("allocated")?, cur),
                    Money::new(r.try_get("spent")?, cur),
                    &domain_fy,
                    as_of,
                )?,
            });
        }
        let cat_rows = sqlx::query(
            "SELECT b.category, sum(b.allocated_minor)::bigint AS allocated,
                    coalesce(sum((SELECT sum(x.amount_minor) FROM expenditures x
                                   WHERE x.budget_line_id = b.id AND x.incurred_on <= $2)), 0)::bigint AS spent
               FROM budget_lines b WHERE b.fiscal_year = $1 GROUP BY b.category ORDER BY allocated DESC",
        )
        .bind(&fy.label)
        .bind(as_of)
        .fetch_all(&mut *conn)
        .await?;
        let mut by_category = Vec::new();
        for r in cat_rows {
            by_category.push((
                parse(&r.try_get::<String, _>("category")?)?,
                Money::new(r.try_get("allocated")?, cur),
                Money::new(r.try_get("spent")?, cur),
            ));
        }
        let top = sqlx::query(
            "SELECT p.code, p.name, sum(x.amount_minor)::bigint AS spent FROM expenditures x
               JOIN projects p ON p.id = x.project_id JOIN budget_lines b ON b.id = x.budget_line_id
              WHERE b.fiscal_year = $1 AND x.incurred_on <= $2
              GROUP BY p.code, p.name ORDER BY spent DESC LIMIT 10",
        )
        .bind(&fy.label)
        .bind(as_of)
        .fetch_all(&mut *conn)
        .await?;
        let top_projects = top
            .into_iter()
            .map(|r| {
                Ok((
                    r.try_get("code")?,
                    r.try_get("name")?,
                    Money::new(r.try_get("spent")?, cur),
                ))
            })
            .collect::<StoreResult<Vec<_>>>()?;
        let monthly = sqlx::query(
            "SELECT to_char(date_trunc('month', x.incurred_on), 'YYYY-MM') AS month, sum(x.amount_minor)::bigint AS spent
               FROM expenditures x JOIN budget_lines b ON b.id = x.budget_line_id
              WHERE b.fiscal_year = $1 AND x.incurred_on <= $2 GROUP BY 1 ORDER BY 1",
        )
        .bind(&fy.label)
        .bind(as_of)
        .fetch_all(&mut *conn)
        .await?;
        let monthly_spend = monthly
            .into_iter()
            .map(|r| Ok((r.try_get("month")?, Money::new(r.try_get("spent")?, cur))))
            .collect::<StoreResult<Vec<_>>>()?;
        Ok(FinanceSummary {
            unallocated: fy.appropriation.checked_sub(position.allocated)?,
            fiscal_year: fy,
            as_of,
            position,
            revenue,
            revenue_by_source,
            by_department,
            by_category,
            top_projects,
            monthly_spend,
        })
    }

    /// Records an expenditure directly (CFO office, `finance.manage`).
    pub async fn record_expenditure(&self, actor: &Actor, e: NewExpenditure) -> StoreResult<()> {
        actor.require(Permission::FinanceManage)?;
        let mut tx = self.pool.begin().await?;
        let cur = currency(&mut tx).await?;
        let fy = active_fy(&mut tx).await?;
        let amount = Money::new(e.amount_minor, cur);
        let description =
            validate_expenditure(amount, e.incurred_on, &fy.fiscal_year()?, &e.description)?;
        let line = budget_line(&mut tx, &fy.label, &e.division_code, e.category).await?;
        let project: Option<Uuid> = match e.project_code.as_deref().filter(|c| !c.is_empty()) {
            Some(code) => Some(
                sqlx::query_scalar("SELECT id FROM projects WHERE code = $1")
                    .bind(code)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| DomainError::not_found("project", code))?,
            ),
            None => None,
        };
        sqlx::query(
            "INSERT INTO expenditures (id, budget_line_id, project_id, amount_minor, currency, description, incurred_on, recorded_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(Uuid::now_v7())
        .bind(line)
        .bind(project)
        .bind(amount.minor())
        .bind(cur.code())
        .bind(&description)
        .bind(e.incurred_on)
        .bind(actor.user_id.map(|u| u.0))
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "finance.expenditure.record",
                "division",
                &e.division_code,
                format!("Recorded {} ({})", amount.format_full(), description),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Records revenue (CFO office, `finance.manage`).
    pub async fn record_revenue(&self, actor: &Actor, r: NewRevenue) -> StoreResult<()> {
        actor.require(Permission::FinanceManage)?;
        let mut tx = self.pool.begin().await?;
        let cur = currency(&mut tx).await?;
        let fy = active_fy(&mut tx).await?;
        let amount = Money::new(r.amount_minor, cur);
        let description =
            validate_revenue(amount, r.recognised_on, &fy.fiscal_year()?, &r.description)?;
        sqlx::query(
            "INSERT INTO revenues (id, fiscal_year, source, amount_minor, currency, description, recognised_on, recorded_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(Uuid::now_v7())
        .bind(&fy.label)
        .bind(r.source.as_str())
        .bind(amount.minor())
        .bind(cur.code())
        .bind(&description)
        .bind(r.recognised_on)
        .bind(actor.user_id.map(|u| u.0))
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "finance.revenue.record",
                "fiscal_year",
                &fy.label,
                format!(
                    "Recognised {} from {}",
                    amount.format_full(),
                    r.source.label()
                ),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
