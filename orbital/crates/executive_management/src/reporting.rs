//! Reporting obligations and performance reviews.
//!
//! Each executive owes the CEO a report every fiscal quarter; the CEO reports
//! to the Board. Executives are reviewed annually by the CEO; the CEO is
//! reviewed by the Chairperson of the Board.

use chrono::NaiveDate;
use serde::Serialize;

use orbital_core::{DomainError, DomainResult, text_enum};
use orbital_organisation::ExecutiveOffice;

text_enum! {
    /// Status of a periodic executive report.
    pub enum ReportStatus {
        /// Not yet submitted.
        Due => ("due", "Due"),
        /// Submitted, awaiting acceptance.
        Submitted => ("submitted", "Submitted"),
        /// Accepted by the recipient.
        Accepted => ("accepted", "Accepted"),
    }
}

text_enum! {
    /// Status of a performance review.
    pub enum ReviewStatus {
        /// In preparation.
        Draft => ("draft", "Draft"),
        /// Finalised.
        Final => ("final", "Final"),
    }
}

/// Recipient of an office's periodic report.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum ReportRecipient {
    /// Reported to another office.
    Office(ExecutiveOffice),
    /// Reported to the Board of Directors.
    Board,
}

/// Who receives an office's quarterly report.
pub fn report_recipient(office: ExecutiveOffice) -> ReportRecipient {
    office
        .reports_to()
        .map_or(ReportRecipient::Board, ReportRecipient::Office)
}

/// Whether a report is overdue on `today`.
pub fn is_overdue(status: ReportStatus, due_on: NaiveDate, today: NaiveDate) -> bool {
    status == ReportStatus::Due && today > due_on
}

/// Validates a report status change.
pub fn report_transition(from: ReportStatus, to: ReportStatus) -> DomainResult<()> {
    match (from, to) {
        (ReportStatus::Due, ReportStatus::Submitted)
        | (ReportStatus::Submitted, ReportStatus::Accepted) => Ok(()),
        _ => Err(DomainError::conflict(format!(
            "a report cannot move from '{}' to '{}'",
            from.label(),
            to.label()
        ))),
    }
}

/// A performance rating on a 1–5 scale.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(transparent)]
pub struct PerformanceRating(u8);

impl PerformanceRating {
    /// Validates a rating between 1 and 5.
    pub fn new(value: i64) -> DomainResult<Self> {
        u8::try_from(value)
            .ok()
            .filter(|v| (1..=5).contains(v))
            .map(Self)
            .ok_or_else(|| DomainError::validation("performance ratings are between 1 and 5"))
    }

    /// Numeric value.
    pub const fn value(self) -> u8 {
        self.0
    }

    /// Descriptive label.
    pub const fn label(self) -> &'static str {
        match self.0 {
            1 => "Unsatisfactory",
            2 => "Needs improvement",
            3 => "Meets expectations",
            4 => "Exceeds expectations",
            _ => "Outstanding",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recipients() {
        assert_eq!(
            report_recipient(ExecutiveOffice::Ceo),
            ReportRecipient::Board
        );
        assert_eq!(
            report_recipient(ExecutiveOffice::Cfo),
            ReportRecipient::Office(ExecutiveOffice::Ceo)
        );
    }

    #[test]
    fn overdue_and_transitions() {
        let due = NaiveDate::from_ymd_opt(2026, 10, 15).unwrap();
        let later = NaiveDate::from_ymd_opt(2026, 10, 16).unwrap();
        assert!(is_overdue(ReportStatus::Due, due, later));
        assert!(!is_overdue(ReportStatus::Due, due, due));
        assert!(!is_overdue(ReportStatus::Submitted, due, later));
        assert!(report_transition(ReportStatus::Due, ReportStatus::Submitted).is_ok());
        assert!(report_transition(ReportStatus::Accepted, ReportStatus::Due).is_err());
    }

    #[test]
    fn ratings() {
        assert!(PerformanceRating::new(0).is_err());
        assert!(PerformanceRating::new(6).is_err());
        assert_eq!(
            PerformanceRating::new(3).unwrap().label(),
            "Meets expectations"
        );
    }
}
