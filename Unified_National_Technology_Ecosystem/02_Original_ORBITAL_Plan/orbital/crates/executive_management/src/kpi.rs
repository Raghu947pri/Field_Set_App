//! Executive performance indicators.
//!
//! Each [`KpiDefinition`] states what is measured, its unit and direction, and
//! the database source. Values are computed by `orbital-store` from live data;
//! no indicator is ever a hard-coded number. Indicators that would need a
//! module not yet built (manufacturing lines, missions, suppliers) are not
//! defined here; dashboards show an explicit "module not yet available" notice
//! instead.

use serde::Serialize;

use orbital_core::text_enum;
use orbital_organisation::ExecutiveOffice;

text_enum! {
    /// Unit of a KPI value.
    pub enum KpiUnit {
        /// A count.
        Count => ("count", "Count"),
        /// A percentage.
        Percent => ("percent", "Percent"),
        /// A monetary amount in the reporting currency.
        Money => ("money", "Money"),
        /// A number of days.
        Days => ("days", "Days"),
        /// A dimensionless ratio or score.
        Ratio => ("ratio", "Ratio"),
    }
}

text_enum! {
    /// Whether larger values are better.
    pub enum KpiDirection {
        /// Larger is better.
        HigherIsBetter => ("higher_is_better", "Higher is better"),
        /// Smaller is better.
        LowerIsBetter => ("lower_is_better", "Lower is better"),
        /// Context only; no target direction.
        Informational => ("informational", "Informational"),
    }
}

/// Which dashboards show an indicator.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum KpiScope {
    /// Shown for every executive, computed over that executive's portfolio.
    EveryOffice,
    /// Shown only for one office.
    Office(ExecutiveOffice),
}

/// Definition of a performance indicator.
#[derive(Debug, Serialize)]
pub struct KpiDefinition {
    /// Stable code, e.g. `portfolio.headcount`.
    pub code: &'static str,
    /// Dashboards showing the indicator.
    pub scope: KpiScope,
    /// Display name.
    pub name: &'static str,
    /// Unit.
    pub unit: KpiUnit,
    /// Direction.
    pub direction: KpiDirection,
    /// How the value is computed.
    pub definition: &'static str,
    /// Database tables the value is derived from.
    pub source: &'static str,
}

macro_rules! kpi {
    ($code:literal, $scope:expr, $name:literal, $unit:ident, $dir:ident, $def:literal, $src:literal) => {
        KpiDefinition {
            code: $code,
            scope: $scope,
            name: $name,
            unit: KpiUnit::$unit,
            direction: KpiDirection::$dir,
            definition: $def,
            source: $src,
        }
    };
}

use ExecutiveOffice as O;
use KpiScope::{EveryOffice as ALL, Office};

/// Every indicator ORBITAL computes.
pub static KPIS: &[KpiDefinition] = &[
    // Common indicators, computed over the office's portfolio.
    kpi!(
        "portfolio.headcount",
        ALL,
        "Portfolio headcount",
        Count,
        Informational,
        "Active employees in divisions and departments accountable to the office.",
        "employees, divisions, departments"
    ),
    kpi!(
        "portfolio.vacancies",
        ALL,
        "Vacancies",
        Count,
        LowerIsBetter,
        "Authorised headcount minus active headcount across the office's divisions.",
        "divisions, employees"
    ),
    kpi!(
        "portfolio.budget_utilisation",
        ALL,
        "Budget utilisation",
        Percent,
        Informational,
        "Fiscal-year expenditure divided by fiscal-year allocation for the office's divisions.",
        "budget_lines, expenditures"
    ),
    kpi!(
        "portfolio.forecast_variance",
        ALL,
        "Forecast variance",
        Money,
        LowerIsBetter,
        "Run-rate year-end forecast minus allocation (positive means a projected overspend).",
        "budget_lines, expenditures"
    ),
    kpi!(
        "projects.sponsored_active",
        ALL,
        "Active sponsored projects",
        Count,
        Informational,
        "Active projects for which the office is the executive sponsor.",
        "projects"
    ),
    kpi!(
        "projects.at_risk",
        ALL,
        "Sponsored projects at risk",
        Count,
        LowerIsBetter,
        "Active sponsored projects whose health is amber or red.",
        "projects, milestones, risks, expenditures, safety_holds"
    ),
    kpi!(
        "approvals.pending",
        ALL,
        "Approvals awaiting decision",
        Count,
        LowerIsBetter,
        "Approval steps currently pending with the office.",
        "approval_steps"
    ),
    kpi!(
        "approvals.mean_cycle_days",
        ALL,
        "Mean approval cycle time",
        Days,
        LowerIsBetter,
        "Mean days between a step becoming pending and the office deciding it, over the fiscal year.",
        "approval_steps"
    ),
    kpi!(
        "governance.actions_overdue",
        ALL,
        "Overdue action items",
        Count,
        LowerIsBetter,
        "Open meeting action items owned by the office holder and past their due date.",
        "action_items"
    ),
    kpi!(
        "reporting.compliance",
        ALL,
        "Reporting compliance",
        Percent,
        HigherIsBetter,
        "Periodic executive reports submitted by their due date, as a share of reports due so far this fiscal year.",
        "executive_reports"
    ),
    // Chairman and CEO.
    kpi!(
        "org.workforce_total",
        Office(O::Ceo),
        "Total workforce",
        Count,
        Informational,
        "All active employees.",
        "employees"
    ),
    kpi!(
        "org.programmes_active",
        Office(O::Ceo),
        "Active programmes",
        Count,
        Informational,
        "Programmes with status active.",
        "programmes"
    ),
    kpi!(
        "org.critical_risks",
        Office(O::Ceo),
        "Critical risks",
        Count,
        LowerIsBetter,
        "Open, mitigating or escalated risks scoring 15 or more (likelihood x impact).",
        "risks"
    ),
    kpi!(
        "org.pending_decisions",
        Office(O::Ceo),
        "Pending decisions",
        Count,
        LowerIsBetter,
        "Approval steps pending with the CEO plus board resolutions open for voting.",
        "approval_steps, resolutions"
    ),
    // COO.
    kpi!(
        "ops.projects_delayed",
        Office(O::Coo),
        "Delayed projects",
        Count,
        LowerIsBetter,
        "Active projects whose forecast end date is later than the planned end date.",
        "projects"
    ),
    kpi!(
        "ops.mean_slip_days",
        Office(O::Coo),
        "Mean schedule slip",
        Days,
        LowerIsBetter,
        "Mean days of forecast slip across delayed active projects.",
        "projects"
    ),
    kpi!(
        "ops.staff_on_projects",
        Office(O::Coo),
        "Staff assigned to projects",
        Percent,
        Informational,
        "Share of active employees assigned to at least one active project.",
        "project_assignments, employees"
    ),
    // CTO.
    kpi!(
        "eng.reviews_due_90d",
        Office(O::Cto),
        "Technical reviews due (90 days)",
        Count,
        Informational,
        "SRR, PDR, CDR, QR, TRR and FRR milestones planned in the next 90 days and not yet achieved.",
        "milestones"
    ),
    kpi!(
        "eng.reviews_overdue",
        Office(O::Cto),
        "Overdue technical reviews",
        Count,
        LowerIsBetter,
        "Technical review milestones planned before today and not achieved.",
        "milestones"
    ),
    kpi!(
        "eng.technical_risks",
        Office(O::Cto),
        "Open technical risks",
        Count,
        LowerIsBetter,
        "Open, mitigating or escalated risks in the technical category.",
        "risks"
    ),
    // CSO.
    kpi!(
        "sci.milestones_fy",
        Office(O::Cso),
        "Scientific milestones achieved",
        Count,
        HigherIsBetter,
        "Milestones achieved this fiscal year on projects sponsored by the CSO.",
        "milestones, projects"
    ),
    // CFO.
    kpi!(
        "fin.appropriation",
        Office(O::Cfo),
        "Annual appropriation",
        Money,
        Informational,
        "Funding appropriated for the active fiscal year.",
        "fiscal_years"
    ),
    kpi!(
        "fin.spent_fy",
        Office(O::Cfo),
        "Expenditure to date",
        Money,
        Informational,
        "All expenditure recorded in the active fiscal year.",
        "expenditures"
    ),
    kpi!(
        "fin.revenue_fy",
        Office(O::Cfo),
        "Revenue to date",
        Money,
        HigherIsBetter,
        "Revenue recognised in the active fiscal year.",
        "revenues"
    ),
    kpi!(
        "fin.forecast_year_end",
        Office(O::Cfo),
        "Year-end forecast",
        Money,
        Informational,
        "Run-rate projection of total expenditure at fiscal year end.",
        "expenditures, fiscal_years"
    ),
    kpi!(
        "fin.procurement_spend_fy",
        Office(O::Cfo),
        "Procurement spend",
        Money,
        Informational,
        "Expenditure against procurement budget lines this fiscal year.",
        "expenditures, budget_lines"
    ),
    // CRDO.
    kpi!(
        "rnd.mean_trl",
        Office(O::Crdo),
        "Mean technology readiness",
        Ratio,
        HigherIsBetter,
        "Mean technology readiness level (1-9) of active projects sponsored by the CRDO.",
        "projects"
    ),
    // CQSO.
    kpi!(
        "qs.safety_holds_active",
        Office(O::Cqso),
        "Active safety holds",
        Count,
        Informational,
        "Safety holds placed by the CQSO and not yet released.",
        "safety_holds"
    ),
    kpi!(
        "qs.safety_risks",
        Office(O::Cqso),
        "Open safety risks",
        Count,
        LowerIsBetter,
        "Open, mitigating or escalated risks in the safety category.",
        "risks"
    ),
    kpi!(
        "qs.unmitigated_high_risks",
        Office(O::Cqso),
        "Unmitigated high risks",
        Count,
        LowerIsBetter,
        "Risks scoring 10 or more that are still open without a mitigation in progress.",
        "risks"
    ),
    // CIO.
    kpi!(
        "it.database_size_mb",
        Office(O::Cio),
        "Database size",
        Ratio,
        Informational,
        "Size of the ORBITAL PostgreSQL database in megabytes.",
        "pg_database_size()"
    ),
    kpi!(
        "it.active_sessions",
        Office(O::Cio),
        "Active sessions",
        Count,
        Informational,
        "Unrevoked, unexpired login sessions.",
        "sessions"
    ),
    // CISO.
    kpi!(
        "sec.users_without_mfa",
        Office(O::Ciso),
        "Users without MFA",
        Count,
        LowerIsBetter,
        "Active human accounts that have not enrolled multi-factor authentication.",
        "users"
    ),
    kpi!(
        "sec.failed_logins_24h",
        Office(O::Ciso),
        "Failed logins (24 h)",
        Count,
        LowerIsBetter,
        "Failed password or MFA attempts in the last 24 hours.",
        "login_events"
    ),
    kpi!(
        "sec.locked_accounts",
        Office(O::Ciso),
        "Locked accounts",
        Count,
        LowerIsBetter,
        "Accounts currently locked after repeated failures.",
        "users"
    ),
    kpi!(
        "sec.audit_chain_intact",
        Office(O::Ciso),
        "Audit chain intact",
        Ratio,
        HigherIsBetter,
        "1 when every audit-log hash link verifies, 0 otherwise.",
        "audit_log"
    ),
    // CHRO.
    kpi!(
        "hr.reviews_completed",
        Office(O::Chro),
        "Leadership reviews completed",
        Percent,
        HigherIsBetter,
        "Share of executives with a final performance review for the last completed fiscal year.",
        "performance_reviews, executive_appointments"
    ),
    // CPSCO.
    kpi!(
        "proc.expenditure_pending",
        Office(O::Cpsco),
        "Expenditure approvals in progress",
        Count,
        Informational,
        "Expenditure approval requests still in review.",
        "approval_requests"
    ),
    // CSBDO.
    kpi!(
        "strat.proposals_in_review",
        Office(O::Csbdo),
        "Programme proposals in review",
        Count,
        Informational,
        "Programme proposals moving through the executive review chain.",
        "approval_requests"
    ),
    // CLRAO.
    kpi!(
        "legal.declarations_open",
        Office(O::Clrao),
        "Open conflict declarations",
        Count,
        Informational,
        "Conflict-of-interest declarations that are open or managed.",
        "interest_declarations"
    ),
    kpi!(
        "legal.minutes_approved",
        Office(O::Clrao),
        "Minutes approved",
        Percent,
        HigherIsBetter,
        "Completed board and committee meetings whose minutes are approved.",
        "meetings, meeting_minutes"
    ),
    // CICO.
    kpi!(
        "intl.partnered_projects",
        Office(O::Cico),
        "Internationally partnered projects",
        Count,
        HigherIsBetter,
        "Active projects with an international partner organisation.",
        "projects"
    ),
    // CIFO.
    kpi!(
        "fac.operational",
        Office(O::Cifo),
        "Facilities operational",
        Count,
        HigherIsBetter,
        "Facilities with operating status operational.",
        "facilities"
    ),
    kpi!(
        "fac.degraded",
        Office(O::Cifo),
        "Facilities not fully operational",
        Count,
        LowerIsBetter,
        "Facilities under maintenance, commissioning or construction.",
        "facilities"
    ),
    // CDAIO.
    kpi!(
        "data.quality_score",
        Office(O::Cdaio),
        "Data quality score",
        Percent,
        HigherIsBetter,
        "Share of automated integrity checks that pass.",
        "integrity checks over the whole schema"
    ),
];

/// Indicators shown on an office's dashboard: common ones first, then its own.
pub fn kpis_for(office: ExecutiveOffice) -> Vec<&'static KpiDefinition> {
    KPIS.iter()
        .filter(|k| match k.scope {
            KpiScope::EveryOffice => true,
            KpiScope::Office(o) => o == office,
        })
        .collect()
}

/// Looks up an indicator by code.
pub fn kpi(code: &str) -> Option<&'static KpiDefinition> {
    KPIS.iter().find(|k| k.code == code)
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    #[test]
    fn codes_are_unique() {
        let mut seen = HashSet::new();
        for k in KPIS {
            assert!(seen.insert(k.code), "duplicate KPI {}", k.code);
            assert!(!k.definition.is_empty() && !k.source.is_empty());
        }
    }

    #[test]
    fn every_office_gets_common_indicators_and_most_get_their_own() {
        let common = KPIS
            .iter()
            .filter(|k| k.scope == KpiScope::EveryOffice)
            .count();
        for office in ExecutiveOffice::ALL {
            assert!(kpis_for(*office).len() >= common);
        }
        assert!(
            kpis_for(ExecutiveOffice::Cfo)
                .iter()
                .any(|k| k.code == "fin.revenue_fy")
        );
        assert!(
            !kpis_for(ExecutiveOffice::Cto)
                .iter()
                .any(|k| k.code == "fin.revenue_fy")
        );
        assert_eq!(
            kpi("org.critical_risks").unwrap().direction,
            KpiDirection::LowerIsBetter
        );
    }
}
