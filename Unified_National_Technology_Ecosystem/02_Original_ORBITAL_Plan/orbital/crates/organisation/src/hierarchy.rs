//! Hierarchy levels and reporting-line rules.
//!
//! The organisation is a tree rooted at the Chief Executive, who reports to the
//! Board of Directors (board members are not employees). The single invariant
//! enforced everywhere — here, in the store and by a database trigger — is:
//!
//! > every employee except the Chief Executive has exactly one manager, and the
//! > manager's level is strictly senior to the employee's level.
//!
//! Because seniority strictly increases along every reporting edge, this
//! invariant also rules out reporting cycles.

use std::collections::{HashMap, HashSet};

use orbital_core::ids::EmployeeId;
use orbital_core::{DomainError, DomainResult, text_enum};

text_enum! {
    /// Position in the organisational hierarchy, most senior first.
    pub enum HierarchyLevel {
        /// Board of Directors (governance level; not an employee level).
        Board => ("board", "Board of Directors"),
        /// The Chairman and Chief Executive Officer.
        ChiefExecutive => ("chief_executive", "Chief Executive"),
        /// Member of the Executive Leadership Team.
        Executive => ("executive", "Executive Leadership Team"),
        /// Head of a department.
        DepartmentDirector => ("department_director", "Department Director"),
        /// Deputy head of a department.
        DeputyDirector => ("deputy_director", "Deputy Director"),
        /// Head of a division.
        DivisionHead => ("division_head", "Division Head"),
        /// General manager.
        GeneralManager => ("general_manager", "General Manager"),
        /// Senior manager.
        SeniorManager => ("senior_manager", "Senior Manager"),
        /// Manager.
        Manager => ("manager", "Manager"),
        /// Team leader.
        TeamLeader => ("team_leader", "Team Leader"),
        /// Engineers, scientists, researchers, technicians and specialists.
        Staff => ("staff", "Engineers, Scientists, Researchers and Technicians"),
    }
}

impl HierarchyLevel {
    /// Seniority rank: 0 is the Board, 10 is staff. Lower is more senior.
    pub const fn rank(self) -> u8 {
        match self {
            HierarchyLevel::Board => 0,
            HierarchyLevel::ChiefExecutive => 1,
            HierarchyLevel::Executive => 2,
            HierarchyLevel::DepartmentDirector => 3,
            HierarchyLevel::DeputyDirector => 4,
            HierarchyLevel::DivisionHead => 5,
            HierarchyLevel::GeneralManager => 6,
            HierarchyLevel::SeniorManager => 7,
            HierarchyLevel::Manager => 8,
            HierarchyLevel::TeamLeader => 9,
            HierarchyLevel::Staff => 10,
        }
    }

    /// True when `self` is strictly more senior than `other`.
    pub const fn is_senior_to(self, other: HierarchyLevel) -> bool {
        self.rank() < other.rank()
    }

    /// Whether employees may hold this level (the Board is not an employee level).
    pub const fn is_employee_level(self) -> bool {
        !matches!(self, HierarchyLevel::Board)
    }

    /// Levels from Department Director to Team Leader.
    pub const fn is_line_management(self) -> bool {
        self.rank() >= 3 && self.rank() <= 9
    }
}

text_enum! {
    /// Professional family, used for workforce distribution reporting.
    pub enum JobFamily {
        /// Executive and departmental leadership.
        Leadership => ("leadership", "Leadership"),
        /// Line and programme management.
        Management => ("management", "Management"),
        /// Aerospace, systems and manufacturing engineering.
        Engineering => ("engineering", "Engineering"),
        /// Space and Earth science.
        Science => ("science", "Science"),
        /// Applied research and development.
        Research => ("research", "Research"),
        /// Technicians and test operators.
        Technical => ("technical", "Technical"),
        /// Finance, HR, legal, procurement and administration specialists.
        Corporate => ("corporate", "Corporate Services"),
        /// Software, data, cloud and security specialists.
        Digital => ("digital", "Digital Technology"),
    }
}

text_enum! {
    /// Employment status.
    pub enum EmploymentStatus {
        /// Currently employed and working.
        Active => ("active", "Active"),
        /// Employed but on leave.
        OnLeave => ("on_leave", "On leave"),
        /// No longer employed (kept for history).
        Separated => ("separated", "Separated"),
    }
}

/// Checks one reporting relationship.
///
/// `manager_level` is `None` when the employee has no manager.
pub fn validate_reporting_line(
    employee_level: HierarchyLevel,
    manager_level: Option<HierarchyLevel>,
) -> DomainResult<()> {
    if !employee_level.is_employee_level() {
        return Err(DomainError::invariant(
            "board members are not employees and cannot be placed in the reporting tree",
        ));
    }
    match (employee_level, manager_level) {
        (HierarchyLevel::ChiefExecutive, None) => Ok(()),
        (HierarchyLevel::ChiefExecutive, Some(_)) => Err(DomainError::invariant(
            "the Chief Executive reports to the Board of Directors, not to an employee",
        )),
        (level, None) => Err(DomainError::invariant(format!(
            "a {} must report to a manager",
            level.label()
        ))),
        (level, Some(manager)) if manager.is_senior_to(level) => Ok(()),
        (level, Some(manager)) => Err(DomainError::invariant(format!(
            "a {} cannot report to a {}: managers must be more senior",
            level.label(),
            manager.label()
        ))),
    }
}

/// One node of the reporting graph, used for whole-organisation validation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReportingNode {
    /// The employee.
    pub employee: EmployeeId,
    /// The employee's level.
    pub level: HierarchyLevel,
    /// The employee's manager, if any.
    pub manager: Option<EmployeeId>,
}

/// A violation found by [`validate_hierarchy`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HierarchyViolation {
    /// The employee whose reporting line is invalid.
    pub employee: EmployeeId,
    /// Explanation.
    pub reason: String,
}

/// Validates an entire reporting graph and returns every violation found:
/// exactly one Chief Executive, every manager present, and seniority strictly
/// increasing along every reporting line (which also guarantees no cycles).
pub fn validate_hierarchy(nodes: &[ReportingNode]) -> Vec<HierarchyViolation> {
    let levels: HashMap<EmployeeId, HierarchyLevel> =
        nodes.iter().map(|n| (n.employee, n.level)).collect();
    let mut violations = Vec::new();
    let chiefs: Vec<_> = nodes
        .iter()
        .filter(|n| n.level == HierarchyLevel::ChiefExecutive)
        .collect();
    if chiefs.len() != 1 {
        violations.push(HierarchyViolation {
            employee: chiefs
                .first()
                .map_or(EmployeeId::from_uuid(uuid::Uuid::nil()), |n| n.employee),
            reason: format!(
                "expected exactly one Chief Executive, found {}",
                chiefs.len()
            ),
        });
    }
    for node in nodes {
        let manager_level = match node.manager {
            None => None,
            Some(manager) => match levels.get(&manager) {
                Some(level) => Some(*level),
                None => {
                    violations.push(HierarchyViolation {
                        employee: node.employee,
                        reason: format!("manager {manager} does not exist"),
                    });
                    continue;
                }
            },
        };
        if let Err(err) = validate_reporting_line(node.level, manager_level) {
            violations.push(HierarchyViolation {
                employee: node.employee,
                reason: err.to_string(),
            });
        }
    }
    violations
}

/// Walks from `employee` up to the root and returns the chain of managers,
/// nearest first. Stops (without looping) if a cycle is encountered.
pub fn reporting_chain(
    employee: EmployeeId,
    managers: &HashMap<EmployeeId, Option<EmployeeId>>,
) -> Vec<EmployeeId> {
    let mut chain = Vec::new();
    let mut seen = HashSet::from([employee]);
    let mut current = employee;
    while let Some(Some(manager)) = managers.get(&current) {
        if !seen.insert(*manager) {
            break;
        }
        chain.push(*manager);
        current = *manager;
    }
    chain
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(level: HierarchyLevel, manager: Option<EmployeeId>) -> ReportingNode {
        ReportingNode {
            employee: EmployeeId::new(),
            level,
            manager,
        }
    }

    #[test]
    fn ranks_are_strictly_ordered() {
        for pair in HierarchyLevel::ALL.windows(2) {
            assert!(pair[0].is_senior_to(pair[1]));
        }
        assert!(!HierarchyLevel::Board.is_employee_level());
        assert!(HierarchyLevel::Manager.is_line_management());
        assert!(!HierarchyLevel::Staff.is_line_management());
    }

    #[test]
    fn single_reporting_line_rules() {
        use HierarchyLevel::*;
        assert!(validate_reporting_line(ChiefExecutive, None).is_ok());
        assert!(validate_reporting_line(ChiefExecutive, Some(Executive)).is_err());
        assert!(validate_reporting_line(Executive, Some(ChiefExecutive)).is_ok());
        assert!(validate_reporting_line(Staff, Some(TeamLeader)).is_ok());
        assert!(
            validate_reporting_line(Staff, Some(Executive)).is_ok(),
            "skip-level is allowed"
        );
        assert!(
            validate_reporting_line(Manager, Some(Manager)).is_err(),
            "peers cannot manage"
        );
        assert!(validate_reporting_line(Manager, Some(Staff)).is_err());
        assert!(validate_reporting_line(Staff, None).is_err());
        assert!(validate_reporting_line(Board, None).is_err());
    }

    #[test]
    fn whole_hierarchy_validation() {
        let ceo = node(HierarchyLevel::ChiefExecutive, None);
        let cto = node(HierarchyLevel::Executive, Some(ceo.employee));
        let director = node(HierarchyLevel::DepartmentDirector, Some(cto.employee));
        let engineer = node(HierarchyLevel::Staff, Some(director.employee));
        let valid = vec![ceo, cto, director, engineer];
        assert!(validate_hierarchy(&valid).is_empty());

        // A second chief executive is rejected.
        let mut two_chiefs = valid.clone();
        two_chiefs.push(node(HierarchyLevel::ChiefExecutive, None));
        assert_eq!(validate_hierarchy(&two_chiefs).len(), 1);

        // Dangling manager reference.
        let mut dangling = valid.clone();
        dangling.push(node(HierarchyLevel::Staff, Some(EmployeeId::new())));
        assert!(
            validate_hierarchy(&dangling)[0]
                .reason
                .contains("does not exist")
        );

        // An attempted cycle necessarily breaks seniority ordering somewhere.
        let mut cyclic = valid;
        cyclic[1].manager = Some(cyclic[3].employee);
        assert!(!validate_hierarchy(&cyclic).is_empty());
    }

    #[test]
    fn chain_walk_terminates_on_cycles() {
        let a = EmployeeId::new();
        let b = EmployeeId::new();
        let c = EmployeeId::new();
        let managers = HashMap::from([(a, Some(b)), (b, Some(c)), (c, None)]);
        assert_eq!(reporting_chain(a, &managers), vec![b, c]);
        let cyclic = HashMap::from([(a, Some(b)), (b, Some(a))]);
        assert_eq!(reporting_chain(a, &cyclic), vec![b]);
    }
}
