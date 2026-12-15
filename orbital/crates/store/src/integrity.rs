//! Automated data-quality and integrity checks.
//!
//! These checks back the CDAIO's data-quality indicator and the
//! `orbital-admin check-integrity` command. Each check counts violations and
//! returns a few examples.

use serde::Serialize;
use sqlx::Row;
use uuid::Uuid;

use orbital_approvals::engine::{StepState, derive_status};
use orbital_approvals::{Approver, RequestStatus};
use orbital_core::ids::EmployeeId;
use orbital_organisation::hierarchy::{ReportingNode, validate_hierarchy};

use crate::{Store, StoreResult, parse};

/// The result of one check.
#[derive(Clone, Debug, Serialize)]
pub struct IntegrityCheck {
    /// Stable code.
    pub code: &'static str,
    /// What is checked.
    pub description: &'static str,
    /// Number of violations.
    pub violations: i64,
    /// Up to five examples.
    pub examples: Vec<String>,
}

const SQL_CHECKS: &[(&str, &str, &str)] = &[
    ("separated_managers", "Active employees whose manager has left",
     "SELECT e.employee_number FROM employees e JOIN employees m ON m.id = e.manager_id
       WHERE e.status <> 'separated' AND m.status = 'separated'"),
    ("offices_without_holder", "Executive offices without a current holder",
     "SELECT o.abbreviation FROM executive_offices o
       WHERE NOT EXISTS (SELECT 1 FROM executive_appointments a WHERE a.office_code = o.code AND a.ended_on IS NULL)"),
    ("departments_without_director", "Departments without a director at director level",
     "SELECT d.code FROM departments d LEFT JOIN employees e ON e.id = d.director_id
       WHERE e.id IS NULL OR e.hierarchy_level <> 'department_director' OR e.status = 'separated'"),
    ("divisions_without_head", "Divisions without a head at division-head level",
     "SELECT v.code FROM divisions v LEFT JOIN employees e ON e.id = v.head_id
       WHERE e.id IS NULL OR e.hierarchy_level <> 'division_head' OR e.status = 'separated'"),
    ("facilities_without_director", "Facilities without an active director",
     "SELECT f.code FROM facilities f LEFT JOIN employees e ON e.id = f.director_id
       WHERE e.id IS NULL OR e.status = 'separated'"),
    ("projects_without_milestones", "Live projects without any milestone",
     "SELECT p.code FROM projects p WHERE p.status IN ('active', 'on_hold')
         AND NOT EXISTS (SELECT 1 FROM milestones m WHERE m.project_id = p.id)"),
    ("risks_with_departed_owner", "Live risks owned by someone who has left",
     "SELECT r.code FROM risks r JOIN employees e ON e.id = r.owner_employee_id
       WHERE r.status <> 'closed' AND e.status = 'separated'"),
    ("decisions_without_documents", "Decisions without supporting documents",
     "SELECT d.code FROM decisions d WHERE NOT EXISTS (SELECT 1 FROM decision_documents x WHERE x.decision_id = d.id)"),
    ("ledger_currency", "Ledger records not in the reporting currency",
     "SELECT 'budget line ' || b.id FROM budget_lines b, organisation_profile o WHERE b.currency <> o.reporting_currency
      UNION ALL SELECT 'expenditure ' || x.id FROM expenditures x, organisation_profile o WHERE x.currency <> o.reporting_currency
      UNION ALL SELECT 'project ' || p.code FROM projects p, organisation_profile o WHERE p.currency <> o.reporting_currency"),
    ("active_users_of_departed_staff", "Active accounts linked to employees who have left",
     "SELECT u.username FROM users u JOIN employees e ON e.id = u.employee_id WHERE u.is_active AND e.status = 'separated'"),
    ("employees_without_facility", "Active employees in a department but without a facility",
     "SELECT e.employee_number FROM employees e
       WHERE e.status <> 'separated' AND e.department_id IS NOT NULL AND e.facility_id IS NULL"),
];

impl Store {
    /// Runs every integrity check.
    pub async fn integrity_report(&self) -> StoreResult<Vec<IntegrityCheck>> {
        let mut checks = Vec::new();

        let nodes: Vec<ReportingNode> = sqlx::query(
            "SELECT id, hierarchy_level, manager_id FROM employees WHERE status <> 'separated'",
        )
        .fetch_all(&self.pool)
        .await?
        .iter()
        .map(|r| {
            Ok(ReportingNode {
                employee: EmployeeId::from_uuid(r.try_get("id")?),
                level: parse(&r.try_get::<String, _>("hierarchy_level")?)?,
                manager: r
                    .try_get::<Option<Uuid>, _>("manager_id")?
                    .map(EmployeeId::from_uuid),
            })
        })
        .collect::<StoreResult<_>>()?;
        let violations = validate_hierarchy(&nodes);
        checks.push(IntegrityCheck {
            code: "reporting_lines",
            description: "Reporting tree: one Chief Executive, every manager present and more senior",
            violations: violations.len() as i64,
            examples: violations.iter().take(5).map(|v| v.reason.clone()).collect(),
        });

        for (code, description, sql) in SQL_CHECKS {
            let examples: Vec<String> = sqlx::query_scalar(*sql).fetch_all(&self.pool).await?;
            checks.push(IntegrityCheck {
                code,
                description,
                violations: examples.len() as i64,
                examples: examples.into_iter().take(5).collect(),
            });
        }

        let authority_ok = self.authority_matrix().await.is_ok();
        checks.push(IntegrityCheck {
            code: "authority_matrix",
            description: "Delegation-of-authority matrix complete and consistent",
            violations: i64::from(!authority_ok),
            examples: if authority_ok {
                vec![]
            } else {
                vec!["authority_limits".into()]
            },
        });

        let broken = self.verify_audit_chain().await?;
        checks.push(IntegrityCheck {
            code: "audit_chain",
            description: "Audit log hash chain verifies end to end",
            violations: i64::from(broken.is_some()),
            examples: broken
                .map(|s| vec![format!("first broken link at entry {s}")])
                .unwrap_or_default(),
        });

        let requests = sqlx::query("SELECT id, code, status, subject_id FROM approval_requests WHERE status IN ('in_review', 'on_hold', 'approved', 'rejected')")
            .fetch_all(&self.pool)
            .await?;
        let mut inconsistent = Vec::new();
        for r in &requests {
            let id: Uuid = r.try_get("id")?;
            let stored: RequestStatus = parse(&r.try_get::<String, _>("status")?)?;
            let steps: Vec<StepState> = sqlx::query("SELECT sequence, kind, office_code, status FROM approval_steps WHERE request_id = $1 ORDER BY sequence")
                .bind(id)
                .fetch_all(&self.pool)
                .await?
                .iter()
                .map(|s| {
                    Ok(StepState {
                        sequence: u16::try_from(s.try_get::<i16, _>("sequence")?).unwrap_or(0),
                        kind: parse(&s.try_get::<String, _>("kind")?)?,
                        approver: match s.try_get::<Option<String>, _>("office_code")? {
                            Some(o) => Approver::Office(parse(&o)?),
                            None => Approver::Board,
                        },
                        status: parse(&s.try_get::<String, _>("status")?)?,
                    })
                })
                .collect::<StoreResult<_>>()?;
            let held: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM safety_holds WHERE released_at IS NULL AND
                    ((subject_type = 'approval_request' AND subject_id = $1) OR (subject_type = 'project' AND subject_id = $2)))",
            )
            .bind(id)
            .bind(r.try_get::<Option<Uuid>, _>("subject_id")?)
            .fetch_one(&self.pool)
            .await?;
            // Approved requests stay approved even if a project hold is placed later.
            let derived = derive_status(&steps, held && !stored.is_final(), false);
            if derived != stored {
                inconsistent.push(r.try_get::<String, _>("code")?);
            }
        }
        checks.push(IntegrityCheck {
            code: "approval_status",
            description: "Approval request statuses match their review steps and safety holds",
            violations: inconsistent.len() as i64,
            examples: inconsistent.into_iter().take(5).collect(),
        });
        Ok(checks)
    }
}
