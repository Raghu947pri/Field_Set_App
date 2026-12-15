//! Organisation: departments, divisions, employees, facilities and the
//! executive directory.

use chrono::NaiveDate;
use serde::Serialize;
use sqlx::Row;
use uuid::Uuid;

use orbital_core::audit::AuditEntry;
use orbital_core::ids::EmployeeId;
use orbital_core::paging::{Page, PageRequest};
use orbital_core::{DomainError, text_enum};
use orbital_organisation::hierarchy::validate_reporting_line;
use orbital_organisation::{
    EmploymentStatus, ExecutiveOffice, FacilityKind, HierarchyLevel, JobFamily, OperatingStatus,
};
use orbital_security::Permission;

use crate::{Actor, Store, StoreResult, audit, parse};

/// A department with headline figures.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct DepartmentSummary {
    /// Id.
    pub id: Uuid,
    /// Letter code.
    pub code: String,
    /// Name.
    pub name: String,
    /// Mission.
    pub mission: String,
    /// Office the director reports to.
    #[sqlx(try_from = "String")]
    pub line_office: ExecutiveOffice,
    /// Whether the department extends the base specification.
    pub is_extension: bool,
    /// Director's employee number.
    pub director_number: Option<String>,
    /// Director's name.
    pub director_name: Option<String>,
    /// Active employees.
    pub headcount: i64,
    /// Sum of division authorised headcounts.
    pub authorised_headcount: i64,
    /// Number of divisions.
    pub division_count: i64,
}

/// A division with headline figures.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct DivisionSummary {
    /// Id.
    pub id: Uuid,
    /// Code, e.g. `A3`.
    pub code: String,
    /// Name.
    pub name: String,
    /// Mandate.
    pub mandate: String,
    /// Department letter code.
    pub department_code: String,
    /// Accountable executive office.
    #[sqlx(try_from = "String")]
    pub accountable_office: ExecutiveOffice,
    /// Head's employee number.
    pub head_number: Option<String>,
    /// Head's name.
    pub head_name: Option<String>,
    /// Active employees.
    pub headcount: i64,
    /// Authorised headcount.
    pub authorised_headcount: i32,
}

/// An employee record for listings and profiles.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct EmployeeView {
    /// Id.
    pub id: Uuid,
    /// Employee number.
    pub employee_number: String,
    /// Given name.
    pub given_name: String,
    /// Family name.
    pub family_name: String,
    /// Job title.
    pub job_title: String,
    /// Hierarchy level.
    #[sqlx(try_from = "String")]
    pub hierarchy_level: HierarchyLevel,
    /// Job family.
    #[sqlx(try_from = "String")]
    pub job_family: JobFamily,
    /// Employment status.
    #[sqlx(try_from = "String")]
    pub status: EmploymentStatus,
    /// Department code.
    pub department_code: Option<String>,
    /// Department name.
    pub department_name: Option<String>,
    /// Division code.
    pub division_code: Option<String>,
    /// Division name.
    pub division_name: Option<String>,
    /// Facility code.
    pub facility_code: Option<String>,
    /// Manager's employee number.
    pub manager_number: Option<String>,
    /// Manager's name.
    pub manager_name: Option<String>,
    /// Work e-mail.
    pub email: String,
    /// Hire date.
    pub hire_date: NaiveDate,
}

impl EmployeeView {
    /// Given and family name.
    pub fn full_name(&self) -> String {
        format!("{} {}", self.given_name, self.family_name)
    }
}

/// A short employee reference.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct EmployeeBrief {
    /// Id.
    pub id: Uuid,
    /// Employee number.
    pub employee_number: String,
    /// Full name.
    pub name: String,
    /// Job title.
    pub job_title: String,
    /// Hierarchy level.
    #[sqlx(try_from = "String")]
    pub hierarchy_level: HierarchyLevel,
}

/// An employee with reporting relationships.
#[derive(Clone, Debug, Serialize)]
pub struct EmployeeProfile {
    /// The employee.
    pub employee: EmployeeView,
    /// Executive office held, if any.
    pub office: Option<ExecutiveOffice>,
    /// Managers from the line manager up to the Chief Executive.
    pub chain: Vec<EmployeeBrief>,
    /// Direct reports.
    pub direct_reports: Vec<EmployeeBrief>,
    /// Projects the employee is assigned to: (code, name, role, allocation %).
    pub projects: Vec<(String, String, String, i16)>,
}

/// A facility with its workforce.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct FacilityView {
    /// Facility id code.
    pub code: String,
    /// Name.
    pub name: String,
    /// Kind.
    #[sqlx(try_from = "String")]
    pub kind: FacilityKind,
    /// Assigned department code.
    pub department_code: String,
    /// Assigned department name.
    pub department_name: String,
    /// Director's employee number.
    pub director_number: Option<String>,
    /// Director's name.
    pub director_name: Option<String>,
    /// Operating status.
    #[sqlx(try_from = "String")]
    pub operating_status: OperatingStatus,
    /// Campus zone.
    pub campus_zone: String,
    /// Gross floor area, m².
    pub gross_floor_area_m2: i32,
    /// Year commissioned.
    pub commissioned_year: i16,
    /// Description.
    pub description: String,
    /// Active employees based at the facility.
    pub workforce: i64,
}

/// One row of the executive directory.
#[derive(Clone, Debug, Serialize)]
pub struct ExecutiveEntry {
    /// The office.
    pub office: ExecutiveOffice,
    /// Executive id code, e.g. `EXE-05`.
    pub executive_code: String,
    /// Current holder.
    pub holder: Option<EmployeeBrief>,
    /// Appointment date.
    pub appointed_on: Option<NaiveDate>,
    /// Term end.
    pub term_ends_on: Option<NaiveDate>,
    /// Active employees in the office's portfolio.
    pub portfolio_headcount: i64,
}

/// Filter for the employee directory.
#[derive(Clone, Debug, Default)]
pub struct EmployeeFilter {
    /// Free text matched against name, employee number and job title.
    pub query: Option<String>,
    /// Department letter code.
    pub department: Option<String>,
    /// Hierarchy level.
    pub level: Option<HierarchyLevel>,
}

text_enum! {
    /// Headcount breakdown dimension.
    pub enum HeadcountDimension {
        /// By hierarchy level.
        Level => ("level", "Hierarchy level"),
        /// By job family.
        Family => ("family", "Job family"),
        /// By department.
        Department => ("department", "Department"),
    }
}

impl Store {
    /// All departments with headline figures.
    pub async fn departments(&self) -> StoreResult<Vec<DepartmentSummary>> {
        Ok(sqlx::query_as::<_, DepartmentSummary>(
            "SELECT d.id, d.code, d.name, d.mission, d.line_office, d.is_extension,
                    dir.employee_number AS director_number,
                    dir.given_name || ' ' || dir.family_name AS director_name,
                    (SELECT count(*) FROM employees e WHERE e.department_id = d.id AND e.status <> 'separated') AS headcount,
                    (SELECT coalesce(sum(v.authorised_headcount), 0) FROM divisions v WHERE v.department_id = d.id)::bigint AS authorised_headcount,
                    (SELECT count(*) FROM divisions v WHERE v.department_id = d.id) AS division_count
               FROM departments d LEFT JOIN employees dir ON dir.id = d.director_id
              ORDER BY d.code",
        )
        .fetch_all(&self.pool)
        .await?)
    }

    /// One department.
    pub async fn department(&self, code: &str) -> StoreResult<DepartmentSummary> {
        self.departments()
            .await?
            .into_iter()
            .find(|d| d.code == code)
            .ok_or_else(|| DomainError::not_found("department", code).into())
    }

    /// Divisions, optionally of one department.
    pub async fn divisions(
        &self,
        department_code: Option<&str>,
    ) -> StoreResult<Vec<DivisionSummary>> {
        Ok(sqlx::query_as::<_, DivisionSummary>(
            "SELECT v.id, v.code, v.name, v.mandate, d.code AS department_code,
                    p.office_code AS accountable_office,
                    h.employee_number AS head_number, h.given_name || ' ' || h.family_name AS head_name,
                    (SELECT count(*) FROM employees e WHERE e.division_id = v.id AND e.status <> 'separated') AS headcount,
                    v.authorised_headcount
               FROM divisions v
               JOIN departments d ON d.id = v.department_id
               JOIN division_portfolio p ON p.division_id = v.id
               LEFT JOIN employees h ON h.id = v.head_id
              WHERE ($1::text IS NULL OR d.code = $1)
              ORDER BY d.code, length(v.code), v.code",
        )
        .bind(department_code)
        .fetch_all(&self.pool)
        .await?)
    }

    /// One division.
    pub async fn division(&self, code: &str) -> StoreResult<DivisionSummary> {
        let dept = code.get(..1).unwrap_or_default().to_owned();
        self.divisions(Some(&dept))
            .await?
            .into_iter()
            .find(|v| v.code == code)
            .ok_or_else(|| DomainError::not_found("division", code).into())
    }

    /// A page of the employee directory.
    pub async fn employees(
        &self,
        filter: &EmployeeFilter,
        page: PageRequest,
    ) -> StoreResult<Page<EmployeeView>> {
        let pattern = filter
            .query
            .as_deref()
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(|q| {
                format!(
                    "%{}%",
                    q.replace('\\', "\\\\")
                        .replace('%', "\\%")
                        .replace('_', "\\_")
                )
            });
        let level = filter.level.map(|l| l.as_str());
        let total: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM employees e LEFT JOIN departments d ON d.id = e.department_id
              WHERE ($1::text IS NULL OR e.given_name || ' ' || e.family_name ILIKE $1
                     OR e.employee_number ILIKE $1 OR e.job_title ILIKE $1)
                AND ($2::text IS NULL OR d.code = $2)
                AND ($3::text IS NULL OR e.hierarchy_level = $3)",
        )
        .bind(&pattern)
        .bind(&filter.department)
        .bind(level)
        .fetch_one(&self.pool)
        .await?;
        let items = sqlx::query_as::<_, EmployeeView>(
            "SELECT e.id, e.employee_number, e.given_name, e.family_name, e.job_title, e.hierarchy_level,
                    e.job_family, e.status, d.code AS department_code, d.name AS department_name,
                    v.code AS division_code, v.name AS division_name, f.code AS facility_code,
                    m.employee_number AS manager_number, m.given_name || ' ' || m.family_name AS manager_name,
                    e.email, e.hire_date
               FROM employees e
               LEFT JOIN departments d ON d.id = e.department_id
               LEFT JOIN divisions v ON v.id = e.division_id
               LEFT JOIN facilities f ON f.id = e.facility_id
               LEFT JOIN employees m ON m.id = e.manager_id
              WHERE ($1::text IS NULL OR e.given_name || ' ' || e.family_name ILIKE $1
                     OR e.employee_number ILIKE $1 OR e.job_title ILIKE $1)
                AND ($2::text IS NULL OR d.code = $2)
                AND ($3::text IS NULL OR e.hierarchy_level = $3)
              ORDER BY hierarchy_rank(e.hierarchy_level), e.family_name, e.given_name, e.employee_number
              LIMIT $4 OFFSET $5",
        )
        .bind(&pattern)
        .bind(&filter.department)
        .bind(level)
        .bind(page.limit())
        .bind(page.offset())
        .fetch_all(&self.pool)
        .await?;
        Ok(Page::new(items, u64::try_from(total).unwrap_or(0), page))
    }

    async fn employee_view(&self, number: &str) -> StoreResult<EmployeeView> {
        sqlx::query_as::<_, EmployeeView>(
            "SELECT e.id, e.employee_number, e.given_name, e.family_name, e.job_title, e.hierarchy_level,
                    e.job_family, e.status, d.code AS department_code, d.name AS department_name,
                    v.code AS division_code, v.name AS division_name, f.code AS facility_code,
                    m.employee_number AS manager_number, m.given_name || ' ' || m.family_name AS manager_name,
                    e.email, e.hire_date
               FROM employees e
               LEFT JOIN departments d ON d.id = e.department_id
               LEFT JOIN divisions v ON v.id = e.division_id
               LEFT JOIN facilities f ON f.id = e.facility_id
               LEFT JOIN employees m ON m.id = e.manager_id
              WHERE e.employee_number = $1",
        )
        .bind(number)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| DomainError::not_found("employee", number).into())
    }

    /// Direct reports of an employee.
    pub async fn direct_reports(&self, employee: Uuid) -> StoreResult<Vec<EmployeeBrief>> {
        Ok(sqlx::query_as::<_, EmployeeBrief>(
            "SELECT id, employee_number, given_name || ' ' || family_name AS name, job_title, hierarchy_level
               FROM employees WHERE manager_id = $1 AND status <> 'separated'
              ORDER BY hierarchy_rank(hierarchy_level), family_name, given_name",
        )
        .bind(employee)
        .fetch_all(&self.pool)
        .await?)
    }

    /// An employee with reporting chain, direct reports and project assignments.
    pub async fn employee_profile(&self, number: &str) -> StoreResult<EmployeeProfile> {
        let employee = self.employee_view(number).await?;
        let chain = sqlx::query_as::<_, EmployeeBrief>(
            "WITH RECURSIVE chain AS (
                 SELECT id, manager_id, 0 AS depth FROM employees WHERE id = $1
                 UNION ALL
                 SELECT e.id, e.manager_id, c.depth + 1 FROM employees e JOIN chain c ON e.id = c.manager_id
                  WHERE c.depth < 20)
             SELECT e.id, e.employee_number, e.given_name || ' ' || e.family_name AS name, e.job_title, e.hierarchy_level
               FROM chain c JOIN employees e ON e.id = c.id
              WHERE c.depth > 0 ORDER BY c.depth",
        )
        .bind(employee.id)
        .fetch_all(&self.pool)
        .await?;
        let direct_reports = self.direct_reports(employee.id).await?;
        let office = sqlx::query_scalar::<_, String>(
            "SELECT office_code FROM executive_appointments WHERE employee_id = $1 AND ended_on IS NULL",
        )
        .bind(employee.id)
        .fetch_optional(&self.pool)
        .await?
        .map(|o| parse(&o))
        .transpose()?;
        let projects = sqlx::query(
            "SELECT p.code, p.name, a.role, a.allocation_percent FROM project_assignments a
               JOIN projects p ON p.id = a.project_id WHERE a.employee_id = $1 ORDER BY p.code",
        )
        .bind(employee.id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|r| {
            Ok((
                r.try_get("code")?,
                r.try_get("name")?,
                r.try_get("role")?,
                r.try_get("allocation_percent")?,
            ))
        })
        .collect::<StoreResult<Vec<_>>>()?;
        Ok(EmployeeProfile {
            employee,
            office,
            chain,
            direct_reports,
            projects,
        })
    }

    /// All facilities with workforce counts.
    pub async fn facilities(&self) -> StoreResult<Vec<FacilityView>> {
        Ok(sqlx::query_as::<_, FacilityView>(
            "SELECT f.code, f.name, f.kind, d.code AS department_code, d.name AS department_name,
                    dir.employee_number AS director_number, dir.given_name || ' ' || dir.family_name AS director_name,
                    f.operating_status, f.campus_zone, f.gross_floor_area_m2, f.commissioned_year, f.description,
                    (SELECT count(*) FROM employees e WHERE e.facility_id = f.id AND e.status <> 'separated') AS workforce
               FROM facilities f
               JOIN departments d ON d.id = f.department_id
               LEFT JOIN employees dir ON dir.id = f.director_id
              ORDER BY f.code",
        )
        .fetch_all(&self.pool)
        .await?)
    }

    /// The eighteen executive offices with their current holders.
    pub async fn executive_directory(&self) -> StoreResult<Vec<ExecutiveEntry>> {
        let rows = sqlx::query(
            "SELECT o.code, o.executive_code, e.id AS employee_id, e.employee_number,
                    e.given_name || ' ' || e.family_name AS name, e.job_title, e.hierarchy_level,
                    a.appointed_on, a.term_ends_on,
                    CASE WHEN o.code = 'ceo'
                         THEN (SELECT count(*) FROM employees WHERE status <> 'separated')
                         ELSE (SELECT count(*) FROM employee_portfolio p WHERE p.office_code = o.code) END AS headcount
               FROM executive_offices o
               LEFT JOIN executive_appointments a ON a.office_code = o.code AND a.ended_on IS NULL
               LEFT JOIN employees e ON e.id = a.employee_id
              ORDER BY o.ordinal",
        )
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter()
            .map(|r| {
                let holder = match r.try_get::<Option<Uuid>, _>("employee_id")? {
                    Some(id) => Some(EmployeeBrief {
                        id,
                        employee_number: r.try_get("employee_number")?,
                        name: r.try_get("name")?,
                        job_title: r.try_get("job_title")?,
                        hierarchy_level: parse(&r.try_get::<String, _>("hierarchy_level")?)?,
                    }),
                    None => None,
                };
                Ok(ExecutiveEntry {
                    office: parse(&r.try_get::<String, _>("code")?)?,
                    executive_code: r.try_get("executive_code")?,
                    holder,
                    appointed_on: r.try_get("appointed_on")?,
                    term_ends_on: r.try_get("term_ends_on")?,
                    portfolio_headcount: r.try_get("headcount")?,
                })
            })
            .collect()
    }

    /// The employee currently holding an office.
    pub async fn office_holder(&self, office: ExecutiveOffice) -> StoreResult<Option<EmployeeId>> {
        Ok(sqlx::query_scalar::<_, Uuid>(
            "SELECT employee_id FROM executive_appointments WHERE office_code = $1 AND ended_on IS NULL",
        )
        .bind(office.as_str())
        .fetch_optional(&self.pool)
        .await?
        .map(EmployeeId::from_uuid))
    }

    /// Headcount by a dimension, optionally limited to an office's portfolio.
    pub async fn headcount_breakdown(
        &self,
        dimension: HeadcountDimension,
        office: Option<ExecutiveOffice>,
    ) -> StoreResult<Vec<(String, i64)>> {
        let rows = sqlx::query(
            "SELECT CASE $1 WHEN 'level' THEN e.hierarchy_level
                            WHEN 'family' THEN e.job_family
                            ELSE coalesce(d.code, 'Executive') END AS bucket,
                    count(*) AS n
               FROM employees e
               LEFT JOIN departments d ON d.id = e.department_id
               LEFT JOIN employee_portfolio p ON p.employee_id = e.id
              WHERE e.status <> 'separated' AND ($2::text IS NULL OR p.office_code = $2)
              GROUP BY 1
              ORDER BY CASE WHEN $1 = 'level' THEN hierarchy_rank(min(e.hierarchy_level)) ELSE 0 END, 1",
        )
        .bind(dimension.as_str())
        .bind(office.filter(|o| *o != ExecutiveOffice::Ceo).map(|o| o.as_str()))
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter()
            .map(|r| Ok((r.try_get("bucket")?, r.try_get("n")?)))
            .collect()
    }

    /// Moves an employee to a new line manager, enforcing the reporting-line
    /// rule (requires `org.manage`).
    pub async fn reassign_manager(
        &self,
        actor: &Actor,
        employee_number: &str,
        manager_number: &str,
    ) -> StoreResult<()> {
        actor.require(Permission::OrgManage)?;
        let mut tx = self.pool.begin().await?;
        let rows = sqlx::query(
            "SELECT employee_number, id, hierarchy_level FROM employees WHERE employee_number IN ($1, $2) FOR UPDATE",
        )
        .bind(employee_number)
        .bind(manager_number)
        .fetch_all(&mut *tx)
        .await?;
        let find = |n: &str| -> StoreResult<(Uuid, HierarchyLevel)> {
            let row = rows
                .iter()
                .find(|r| r.try_get::<String, _>("employee_number").ok().as_deref() == Some(n))
                .ok_or_else(|| DomainError::not_found("employee", n))?;
            Ok((
                row.try_get("id")?,
                parse(&row.try_get::<String, _>("hierarchy_level")?)?,
            ))
        };
        let (employee_id, level) = find(employee_number)?;
        let (manager_id, manager_level) = find(manager_number)?;
        if employee_id == manager_id {
            return Err(DomainError::invariant("an employee cannot manage themselves").into());
        }
        validate_reporting_line(level, Some(manager_level))?;
        sqlx::query("UPDATE employees SET manager_id = $2 WHERE id = $1")
            .bind(employee_id)
            .bind(manager_id)
            .execute(&mut *tx)
            .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "org.employee.reassign",
                "employee",
                employee_number,
                format!("{employee_number} now reports to {manager_number}"),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
