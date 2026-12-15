//! Audit trail entries.
//!
//! Every state-changing operation in ORBITAL writes an [`AuditEntry`] in the
//! same database transaction as the change itself. The store appends entries
//! to a hash-chained, append-only table (see `database/migrations`).

use serde::Serialize;

/// A description of one auditable change. The acting user is supplied by the
/// persistence layer from the authenticated request context.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AuditEntry {
    /// Dotted action name, e.g. `governance.resolution.vote`.
    pub action: String,
    /// Entity kind, e.g. `resolution`.
    pub entity_type: String,
    /// Entity identifier or human-readable code.
    pub entity_id: String,
    /// One-line human-readable summary.
    pub summary: String,
    /// Structured details (before/after values, amounts, reasons).
    pub details: serde_json::Value,
}

impl AuditEntry {
    /// Creates an entry with empty details.
    pub fn new(
        action: impl Into<String>,
        entity_type: impl Into<String>,
        entity_id: impl Into<String>,
        summary: impl Into<String>,
    ) -> Self {
        Self {
            action: action.into(),
            entity_type: entity_type.into(),
            entity_id: entity_id.into(),
            summary: summary.into(),
            details: serde_json::Value::Object(serde_json::Map::new()),
        }
    }

    /// Attaches structured details.
    pub fn with_details(mut self, details: serde_json::Value) -> Self {
        self.details = details;
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builder() {
        let e = AuditEntry::new("x.y", "resolution", "RES-1", "Opened voting")
            .with_details(serde_json::json!({"eligible": 7}));
        assert_eq!(e.details["eligible"], 7);
        assert_eq!(e.entity_type, "resolution");
    }
}
