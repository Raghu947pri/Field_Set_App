//! Role-based access control.
//!
//! A user's effective permissions are the union of
//!
//! 1. the permissions of their **roles** (board member, CEO, executive, director,
//!    manager, engineer, scientist, researcher, technician, administrator);
//! 2. the permissions attached to the **executive office** they hold (e.g. only
//!    the CQSO may place safety holds; the CFO manages finance records);
//! 3. the permissions attached to their **board seat** (e.g. the Chair manages
//!    board meetings; the Audit and Risk Committee Chair reads the audit log).
//!
//! The defaults below seed the database; at runtime the `role_permissions`,
//! `office_permissions` and `seat_permissions` tables are authoritative and can
//! be changed by administrators (every change is audited).
//!
//! Separation of duties is built into the defaults: administrators manage
//! accounts but cannot approve requests or see financial data.

use std::collections::BTreeSet;

use serde::Serialize;

use orbital_core::text_enum;
use orbital_governance::BoardSeat;
use orbital_organisation::ExecutiveOffice;

text_enum! {
    /// A role granted to a user account.
    pub enum Role {
        /// Member of the Board of Directors.
        BoardMember => ("board_member", "Board member"),
        /// The Chairman and Chief Executive Officer.
        Ceo => ("ceo", "Chief Executive Officer"),
        /// Member of the Executive Leadership Team.
        Executive => ("executive", "Executive"),
        /// Department or division director.
        Director => ("director", "Director"),
        /// Line or programme manager.
        Manager => ("manager", "Manager"),
        /// Engineer.
        Engineer => ("engineer", "Engineer"),
        /// Scientist.
        Scientist => ("scientist", "Scientist"),
        /// Researcher.
        Researcher => ("researcher", "Researcher"),
        /// Technician.
        Technician => ("technician", "Technician"),
        /// Platform administrator.
        Administrator => ("administrator", "Administrator"),
    }
}

text_enum! {
    /// A permission checked by the server before every protected action.
    pub enum Permission {
        /// View departments, divisions, the employee directory, the org chart and facilities.
        OrgRead => ("org.read", "View the organisation"),
        /// Create and change employees, reporting lines and organisational units.
        OrgManage => ("org.manage", "Manage the organisation"),
        /// Read board papers, meetings, resolutions, declarations and decisions.
        GovernanceRead => ("governance.read", "Read governance records"),
        /// Schedule meetings, manage agendas, record and approve minutes, draft resolutions.
        GovernanceManage => ("governance.manage", "Manage board business"),
        /// Cast votes on board resolutions.
        GovernanceVote => ("governance.vote", "Vote on resolutions"),
        /// Declare conflicts of interest.
        GovernanceDeclare => ("governance.declare", "Declare conflicts of interest"),
        /// View one's own executive dashboard.
        DashboardOwn => ("dashboard.own", "View own executive dashboard"),
        /// View every executive dashboard and the consolidated CEO dashboard.
        DashboardAll => ("dashboard.all", "View all executive dashboards"),
        /// Submit approval requests.
        ApprovalsRequest => ("approvals.request", "Submit approval requests"),
        /// Decide approval steps assigned to one's office.
        ApprovalsDecide => ("approvals.decide", "Decide approval steps"),
        /// View every approval request (others see only their own).
        ApprovalsReadAll => ("approvals.read_all", "View all approval requests"),
        /// View budgets, expenditure and revenue.
        FinanceRead => ("finance.read", "View financial information"),
        /// Record budget lines, expenditure and revenue.
        FinanceManage => ("finance.manage", "Manage financial records"),
        /// View programmes, projects, milestones and risks.
        ProjectsRead => ("projects.read", "View projects"),
        /// Update project progress, milestones and risks.
        ProjectsManage => ("projects.manage", "Manage projects"),
        /// Place and release CQSO safety holds.
        SafetyHold => ("safety.hold", "Place and release safety holds"),
        /// View simulation models and results.
        SimulationRead => ("simulation.read", "View simulations"),
        /// Run simulations and save results.
        SimulationRun => ("simulation.run", "Run simulations"),
        /// Send internal messages.
        CommunicationsSend => ("communications.send", "Send internal messages"),
        /// Write and finalise performance reviews.
        ReviewsManage => ("reviews.manage", "Manage performance reviews"),
        /// Submit periodic executive reports.
        ReportsSubmit => ("reports.submit", "Submit executive reports"),
        /// Create, disable and unlock user accounts.
        UsersManage => ("security.users", "Manage user accounts"),
        /// Grant and revoke roles and permissions.
        RolesManage => ("security.roles", "Manage roles and permissions"),
        /// Read the audit log and verify its integrity.
        AuditRead => ("audit.read", "Read the audit log"),
    }
}

/// A set of permissions.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct PermissionSet(BTreeSet<Permission>);

impl PermissionSet {
    /// An empty set.
    pub fn new() -> Self {
        Self::default()
    }

    /// Whether the set grants `permission`.
    pub fn has(&self, permission: Permission) -> bool {
        self.0.contains(&permission)
    }

    /// Adds permissions.
    pub fn extend<I: IntoIterator<Item = Permission>>(&mut self, permissions: I) {
        self.0.extend(permissions);
    }

    /// Iterates in a stable order.
    pub fn iter(&self) -> impl Iterator<Item = Permission> + '_ {
        self.0.iter().copied()
    }

    /// Number of permissions.
    pub fn len(&self) -> usize {
        self.0.len()
    }

    /// Whether the set is empty.
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl FromIterator<Permission> for PermissionSet {
    fn from_iter<T: IntoIterator<Item = Permission>>(iter: T) -> Self {
        Self(iter.into_iter().collect())
    }
}

use Permission as P;

const STAFF_BASE: &[Permission] = &[P::OrgRead, P::ProjectsRead, P::SimulationRead];

/// Default permissions of a role.
pub fn role_permissions(role: Role) -> Vec<Permission> {
    let specific: &[Permission] = match role {
        Role::BoardMember => &[
            P::GovernanceRead,
            P::GovernanceVote,
            P::GovernanceDeclare,
            P::DashboardAll,
            P::ApprovalsReadAll,
            P::FinanceRead,
            P::CommunicationsSend,
        ],
        Role::Ceo => &[
            P::GovernanceRead,
            P::GovernanceDeclare,
            P::DashboardOwn,
            P::DashboardAll,
            P::ApprovalsRequest,
            P::ApprovalsDecide,
            P::ApprovalsReadAll,
            P::FinanceRead,
            P::ProjectsManage,
            P::SimulationRun,
            P::CommunicationsSend,
            P::ReviewsManage,
            P::ReportsSubmit,
            P::OrgManage,
        ],
        Role::Executive => &[
            P::GovernanceRead,
            P::GovernanceDeclare,
            P::DashboardOwn,
            P::ApprovalsRequest,
            P::ApprovalsDecide,
            P::ApprovalsReadAll,
            P::FinanceRead,
            P::ProjectsManage,
            P::SimulationRun,
            P::CommunicationsSend,
            P::ReportsSubmit,
        ],
        Role::Director => &[
            P::ApprovalsRequest,
            P::FinanceRead,
            P::ProjectsManage,
            P::SimulationRun,
            P::CommunicationsSend,
        ],
        Role::Manager => &[
            P::ApprovalsRequest,
            P::ProjectsManage,
            P::SimulationRun,
            P::CommunicationsSend,
        ],
        Role::Engineer | Role::Scientist | Role::Researcher => &[P::SimulationRun],
        Role::Technician => &[],
        Role::Administrator => &[
            P::OrgManage,
            P::GovernanceRead,
            P::GovernanceManage,
            P::UsersManage,
            P::RolesManage,
            P::AuditRead,
        ],
    };
    STAFF_BASE.iter().chain(specific).copied().collect()
}

/// Additional permissions attached to an executive office.
pub fn office_permissions(office: ExecutiveOffice) -> Vec<Permission> {
    use ExecutiveOffice as O;
    match office {
        O::Cfo => vec![P::FinanceManage],
        O::Cqso => vec![P::SafetyHold, P::AuditRead],
        O::Ciso => vec![P::AuditRead, P::RolesManage],
        O::Chro => vec![P::OrgManage, P::ReviewsManage],
        O::Clrao => vec![P::GovernanceManage],
        _ => Vec::new(),
    }
}

/// Additional permissions attached to a board seat.
pub fn seat_permissions(seat: BoardSeat) -> Vec<Permission> {
    match seat {
        BoardSeat::Chair => vec![P::GovernanceManage, P::ReviewsManage],
        BoardSeat::AuditRiskChair => vec![P::AuditRead],
        _ => Vec::new(),
    }
}

/// Effective permissions from defaults (used for seeding and tests; the
/// server computes the same union from the database tables).
pub fn effective_permissions(
    roles: &[Role],
    office: Option<ExecutiveOffice>,
    seat: Option<BoardSeat>,
) -> PermissionSet {
    let mut set: PermissionSet = roles.iter().flat_map(|r| role_permissions(*r)).collect();
    if let Some(o) = office {
        set.extend(office_permissions(o));
    }
    if let Some(s) = seat {
        set.extend(seat_permissions(s));
    }
    set
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everyone_can_see_the_organisation() {
        for role in Role::ALL {
            assert!(role_permissions(*role).contains(&P::OrgRead), "{role:?}");
        }
    }

    #[test]
    fn separation_of_duties() {
        let admin = effective_permissions(&[Role::Administrator], None, None);
        assert!(admin.has(P::UsersManage));
        assert!(
            !admin.has(P::ApprovalsDecide),
            "administrators cannot approve"
        );
        assert!(
            !admin.has(P::FinanceRead),
            "administrators cannot see finance"
        );
        let ceo = effective_permissions(&[Role::Ceo], Some(ExecutiveOffice::Ceo), None);
        assert!(
            !ceo.has(P::SafetyHold),
            "the CEO cannot place or release safety holds"
        );
        assert!(!ceo.has(P::UsersManage));
    }

    #[test]
    fn office_and_seat_grants() {
        let cqso = effective_permissions(&[Role::Executive], Some(ExecutiveOffice::Cqso), None);
        assert!(cqso.has(P::SafetyHold));
        let cto = effective_permissions(&[Role::Executive], Some(ExecutiveOffice::Cto), None);
        assert!(!cto.has(P::SafetyHold));
        assert!(!cto.has(P::FinanceManage));
        let chair = effective_permissions(&[Role::BoardMember], None, Some(BoardSeat::Chair));
        assert!(chair.has(P::GovernanceManage) && chair.has(P::GovernanceVote));
        let member =
            effective_permissions(&[Role::BoardMember], None, Some(BoardSeat::Institutional));
        assert!(!member.has(P::GovernanceManage));
        assert!(
            !member.has(P::ApprovalsDecide),
            "board members decide only by resolution"
        );
    }

    #[test]
    fn staff_roles_are_least_privileged() {
        let tech = effective_permissions(&[Role::Technician], None, None);
        assert!(!tech.has(P::SimulationRun));
        assert!(!tech.has(P::GovernanceRead));
        let eng = effective_permissions(&[Role::Engineer], None, None);
        assert!(eng.has(P::SimulationRun));
        assert!(!eng.has(P::FinanceRead));
        assert!(!eng.has(P::DashboardOwn));
    }
}
