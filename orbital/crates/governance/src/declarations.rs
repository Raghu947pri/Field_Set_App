//! Conflict-of-interest declarations.

use orbital_core::validate::{long_text, short_text};
use orbital_core::{DomainError, DomainResult, text_enum};

text_enum! {
    /// Who made a declaration.
    pub enum DeclarantKind {
        /// A board member.
        BoardMember => ("board_member", "Board member"),
        /// An executive.
        Executive => ("executive", "Executive"),
    }
}

text_enum! {
    /// Declaration status.
    pub enum DeclarationStatus {
        /// Declared; the declarant is recused from linked decisions.
        Open => ("open", "Open (recused)"),
        /// Mitigation agreed; recusal continues for linked decisions.
        Managed => ("managed", "Managed (recused)"),
        /// No longer relevant.
        Closed => ("closed", "Closed"),
    }
}

impl DeclarationStatus {
    /// Whether the declarant must be recused from linked decisions.
    pub const fn requires_recusal(self) -> bool {
        matches!(self, DeclarationStatus::Open | DeclarationStatus::Managed)
    }
}

/// Validates declaration content.
pub fn validate(subject: &str, description: &str) -> DomainResult<(String, String)> {
    Ok((
        short_text("subject", subject, 200)?,
        long_text("description", description, 4000)?,
    ))
}

/// Validates a status change.
pub fn transition(from: DeclarationStatus, to: DeclarationStatus) -> DomainResult<()> {
    use DeclarationStatus::*;
    match (from, to) {
        (Open, Managed) | (Open, Closed) | (Managed, Closed) => Ok(()),
        _ => Err(DomainError::conflict(format!(
            "a declaration cannot move from '{}' to '{}'",
            from.label(),
            to.label()
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recusal_and_transitions() {
        assert!(DeclarationStatus::Open.requires_recusal());
        assert!(DeclarationStatus::Managed.requires_recusal());
        assert!(!DeclarationStatus::Closed.requires_recusal());
        assert!(transition(DeclarationStatus::Open, DeclarationStatus::Managed).is_ok());
        assert!(transition(DeclarationStatus::Closed, DeclarationStatus::Open).is_err());
        assert!(validate("Supplier shareholding", "Holds shares in a bidder").is_ok());
        assert!(validate("", "x").is_err());
    }
}
