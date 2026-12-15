//! The acting user.

use serde::Serialize;

use orbital_core::DomainError;
use orbital_core::ids::{BoardMemberId, EmployeeId, UserId};
use orbital_governance::BoardSeat;
use orbital_organisation::ExecutiveOffice;
use orbital_security::{Permission, PermissionSet, Role};

use crate::StoreResult;

/// Who is performing an operation, with their effective authority.
#[derive(Clone, Debug, Serialize)]
pub struct Actor {
    /// User account (`None` for the system, e.g. while seeding).
    pub user_id: Option<UserId>,
    /// Username or `system`.
    pub label: String,
    /// Display name.
    pub display_name: String,
    /// Linked employee, if any.
    pub employee_id: Option<EmployeeId>,
    /// Linked board member, if any.
    pub board_member_id: Option<BoardMemberId>,
    /// Executive office currently held, if any.
    pub office: Option<ExecutiveOffice>,
    /// Board seat held, if any.
    pub seat: Option<BoardSeat>,
    /// Roles granted to the account.
    pub roles: Vec<Role>,
    /// False for service accounts.
    pub is_human: bool,
    /// Effective permissions (roles ∪ office ∪ seat).
    pub permissions: PermissionSet,
}

impl Actor {
    /// The system actor used by the seed and administrative commands. It holds
    /// every permission but is not human, so it can never decide approvals.
    pub fn system() -> Self {
        Self {
            user_id: None,
            label: "system".into(),
            display_name: "ORBITAL system".into(),
            employee_id: None,
            board_member_id: None,
            office: None,
            seat: None,
            roles: Vec::new(),
            is_human: false,
            permissions: Permission::ALL.iter().copied().collect(),
        }
    }

    /// Whether the actor holds `permission`.
    pub fn can(&self, permission: Permission) -> bool {
        self.permissions.has(permission)
    }

    /// Fails with [`DomainError::Forbidden`] unless the actor holds `permission`.
    pub fn require(&self, permission: Permission) -> StoreResult<()> {
        if self.can(permission) {
            Ok(())
        } else {
            Err(DomainError::forbidden(format!(
                "this action requires the '{}' permission",
                permission.label()
            ))
            .into())
        }
    }

    /// Whether the actor currently holds `office`.
    pub fn holds(&self, office: ExecutiveOffice) -> bool {
        self.office == Some(office)
    }
}
