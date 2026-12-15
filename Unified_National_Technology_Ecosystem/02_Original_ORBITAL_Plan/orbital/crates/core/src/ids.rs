//! Strongly typed identifiers.
//!
//! Every persistent entity has a UUID primary key wrapped in its own newtype.
//! Runtime-created records use time-ordered UUIDv7 (good B-tree locality);
//! canonical seed records use name-based UUIDv5 so that the seeded organisation
//! is reproducible across machines and runs.

use uuid::Uuid;

/// Namespace for deterministic (UUIDv5) ORBITAL identifiers.
pub const ORBITAL_NAMESPACE: Uuid = Uuid::from_u128(0x6f72_6269_7461_4c00_8000_0000_0000_0001);

macro_rules! define_id {
    ($(#[$meta:meta])* $name:ident, $kind:literal) => {
        $(#[$meta])*
        #[derive(
            Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord,
            serde::Serialize, serde::Deserialize,
        )]
        #[serde(transparent)]
        pub struct $name(pub Uuid);

        impl $name {
            /// Entity kind used for deterministic identifiers and messages.
            pub const KIND: &'static str = $kind;

            /// Creates a new time-ordered (UUIDv7) identifier.
            pub fn new() -> Self {
                Self(Uuid::now_v7())
            }

            /// Creates a deterministic identifier from a stable natural key
            /// (for example an employee number). The same key always yields the
            /// same identifier.
            pub fn deterministic(natural_key: &str) -> Self {
                let name = format!("{}:{}", $kind, natural_key);
                Self(Uuid::new_v5(&ORBITAL_NAMESPACE, name.as_bytes()))
            }

            /// Wraps an existing UUID.
            pub const fn from_uuid(uuid: Uuid) -> Self {
                Self(uuid)
            }

            /// Returns the inner UUID.
            pub const fn as_uuid(&self) -> Uuid {
                self.0
            }
        }

        impl Default for $name {
            fn default() -> Self {
                Self::new()
            }
        }

        impl core::fmt::Display for $name {
            fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
                self.0.fmt(f)
            }
        }

        impl core::str::FromStr for $name {
            type Err = crate::DomainError;

            fn from_str(s: &str) -> Result<Self, Self::Err> {
                Uuid::parse_str(s).map(Self).map_err(|_| {
                    crate::DomainError::Validation(format!("'{s}' is not a valid {} id", $kind))
                })
            }
        }

        impl From<Uuid> for $name {
            fn from(value: Uuid) -> Self {
                Self(value)
            }
        }

        impl From<$name> for Uuid {
            fn from(value: $name) -> Self {
                value.0
            }
        }
    };
}

define_id!(
    /// Identifier of a login account.
    UserId,
    "user"
);
define_id!(
    /// Identifier of an employee.
    EmployeeId,
    "employee"
);
define_id!(
    /// Identifier of a department.
    DepartmentId,
    "department"
);
define_id!(
    /// Identifier of a division within a department.
    DivisionId,
    "division"
);
define_id!(
    /// Identifier of a facility on the industrial campus.
    FacilityId,
    "facility"
);
define_id!(
    /// Identifier of an executive appointment (a person holding an office).
    AppointmentId,
    "appointment"
);
define_id!(
    /// Identifier of a member of the board of directors.
    BoardMemberId,
    "board_member"
);
define_id!(
    /// Identifier of a board committee.
    CommitteeId,
    "committee"
);
define_id!(
    /// Identifier of a meeting.
    MeetingId,
    "meeting"
);
define_id!(
    /// Identifier of a meeting agenda item.
    AgendaItemId,
    "agenda_item"
);
define_id!(
    /// Identifier of a meeting action item.
    ActionItemId,
    "action_item"
);
define_id!(
    /// Identifier of a board resolution.
    ResolutionId,
    "resolution"
);
define_id!(
    /// Identifier of a conflict-of-interest declaration.
    DeclarationId,
    "declaration"
);
define_id!(
    /// Identifier of a recorded decision.
    DecisionId,
    "decision"
);
define_id!(
    /// Identifier of a stored document.
    DocumentId,
    "document"
);
define_id!(
    /// Identifier of an approval request.
    ApprovalRequestId,
    "approval_request"
);
define_id!(
    /// Identifier of a step within an approval request.
    ApprovalStepId,
    "approval_step"
);
define_id!(
    /// Identifier of a CQSO safety hold.
    SafetyHoldId,
    "safety_hold"
);
define_id!(
    /// Identifier of a budget line.
    BudgetLineId,
    "budget_line"
);
define_id!(
    /// Identifier of an expenditure record.
    ExpenditureId,
    "expenditure"
);
define_id!(
    /// Identifier of a revenue record.
    RevenueId,
    "revenue"
);
define_id!(
    /// Identifier of a programme.
    ProgrammeId,
    "programme"
);
define_id!(
    /// Identifier of a project.
    ProjectId,
    "project"
);
define_id!(
    /// Identifier of a project milestone.
    MilestoneId,
    "milestone"
);
define_id!(
    /// Identifier of a risk register entry.
    RiskId,
    "risk"
);
define_id!(
    /// Identifier of a login session.
    SessionId,
    "session"
);
define_id!(
    /// Identifier of an internal message.
    MessageId,
    "message"
);
define_id!(
    /// Identifier of a performance review.
    ReviewId,
    "review"
);
define_id!(
    /// Identifier of an executive periodic report.
    ReportId,
    "report"
);
define_id!(
    /// Identifier of a persisted simulation run.
    SimulationRunId,
    "simulation_run"
);
define_id!(
    /// Identifier of a project deliverable.
    DeliverableId,
    "deliverable"
);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deterministic_ids_are_stable_and_kind_scoped() {
        let a = EmployeeId::deterministic("E000001");
        let b = EmployeeId::deterministic("E000001");
        let other_kind = UserId::deterministic("E000001");
        assert_eq!(a, b);
        assert_ne!(a.as_uuid(), other_kind.as_uuid());
        assert_eq!(a.as_uuid().get_version_num(), 5);
    }

    #[test]
    fn new_ids_are_time_ordered_v7() {
        let a = ProjectId::new();
        let b = ProjectId::new();
        assert_eq!(a.as_uuid().get_version_num(), 7);
        assert_ne!(a, b);
    }

    #[test]
    fn parse_rejects_garbage() {
        assert!("not-a-uuid".parse::<RiskId>().is_err());
        let id = RiskId::new();
        assert_eq!(id.to_string().parse::<RiskId>().unwrap(), id);
    }
}
