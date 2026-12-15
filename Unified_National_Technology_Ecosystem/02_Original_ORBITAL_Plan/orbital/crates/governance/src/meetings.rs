//! Meetings, agendas, attendance, minutes and action items.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use orbital_core::ids::CommitteeId;
use orbital_core::validate::{int_in_range, long_text, short_text};
use orbital_core::{DomainError, DomainResult, text_enum};

text_enum! {
    /// The body holding a meeting.
    pub enum MeetingBody {
        /// The full Board of Directors.
        Board => ("board", "Board of Directors"),
        /// A board committee.
        Committee => ("committee", "Board committee"),
        /// The Executive Leadership Team.
        ExecutiveLeadershipTeam => ("executive_leadership_team", "Executive Leadership Team"),
    }
}

text_enum! {
    /// Meeting lifecycle status.
    pub enum MeetingStatus {
        /// Scheduled, not yet started.
        Scheduled => ("scheduled", "Scheduled"),
        /// In session.
        InProgress => ("in_progress", "In progress"),
        /// Closed; minutes may be recorded and approved.
        Completed => ("completed", "Completed"),
        /// Cancelled before it started.
        Cancelled => ("cancelled", "Cancelled"),
    }
}

text_enum! {
    /// Purpose of an agenda item.
    pub enum AgendaItemType {
        /// For information only.
        Information => ("information", "For information"),
        /// For discussion.
        Discussion => ("discussion", "For discussion"),
        /// For decision (normally linked to a resolution).
        Decision => ("decision", "For decision"),
    }
}

text_enum! {
    /// Minutes status.
    pub enum MinutesStatus {
        /// Recorded but not yet approved.
        Draft => ("draft", "Draft"),
        /// Approved and signed.
        Approved => ("approved", "Approved"),
    }
}

text_enum! {
    /// Action item status.
    pub enum ActionStatus {
        /// Outstanding.
        Open => ("open", "Open"),
        /// Completed.
        Done => ("done", "Done"),
        /// No longer required.
        Cancelled => ("cancelled", "Cancelled"),
    }
}

text_enum! {
    /// Role of an attendee at a meeting.
    pub enum AttendeeRole {
        /// Member of the meeting body.
        Member => ("member", "Member"),
        /// Invited to present an item.
        Presenter => ("presenter", "Presenter"),
        /// Records the minutes.
        Secretary => ("secretary", "Secretary"),
        /// Attends without participating.
        Observer => ("observer", "Observer"),
    }
}

/// Validates a meeting status transition.
pub fn transition(from: MeetingStatus, to: MeetingStatus) -> DomainResult<()> {
    use MeetingStatus::*;
    match (from, to) {
        (Scheduled, InProgress) | (Scheduled, Cancelled) | (InProgress, Completed) => Ok(()),
        _ => Err(DomainError::conflict(format!(
            "a meeting cannot move from '{}' to '{}'",
            from.label(),
            to.label()
        ))),
    }
}

/// Whether minutes may be recorded or edited for a meeting in `status`.
pub fn minutes_can_be_recorded(
    status: MeetingStatus,
    minutes: Option<MinutesStatus>,
) -> DomainResult<()> {
    if minutes == Some(MinutesStatus::Approved) {
        return Err(DomainError::conflict("approved minutes cannot be changed"));
    }
    match status {
        MeetingStatus::InProgress | MeetingStatus::Completed => Ok(()),
        _ => Err(DomainError::conflict(
            "minutes can only be recorded for a meeting that has started",
        )),
    }
}

/// Whether minutes may be approved.
pub fn minutes_can_be_approved(
    status: MeetingStatus,
    minutes: Option<MinutesStatus>,
) -> DomainResult<()> {
    match (status, minutes) {
        (MeetingStatus::Completed, Some(MinutesStatus::Draft)) => Ok(()),
        (_, None) => Err(DomainError::conflict("there are no minutes to approve")),
        (_, Some(MinutesStatus::Approved)) => {
            Err(DomainError::conflict("minutes are already approved"))
        }
        _ => Err(DomainError::conflict(
            "minutes can only be approved after the meeting closes",
        )),
    }
}

/// Request to schedule a meeting.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NewMeeting {
    /// Body holding the meeting.
    pub body: MeetingBody,
    /// Committee, required when `body` is [`MeetingBody::Committee`].
    pub committee: Option<CommitteeId>,
    /// Title.
    pub title: String,
    /// Scheduled start.
    pub scheduled_start: DateTime<Utc>,
    /// Planned duration in minutes (15–600).
    pub duration_minutes: i32,
    /// Location or video-conference reference.
    pub location: String,
}

impl NewMeeting {
    /// Validates the request.
    pub fn validate(&self) -> DomainResult<()> {
        short_text("title", &self.title, 200)?;
        short_text("location", &self.location, 200)?;
        int_in_range("duration", i64::from(self.duration_minutes), 15, 600)?;
        if (self.body == MeetingBody::Committee) != self.committee.is_some() {
            return Err(DomainError::validation(
                "a committee must be given for committee meetings and only for them",
            ));
        }
        Ok(())
    }
}

/// Request to add an agenda item.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NewAgendaItem {
    /// Title.
    pub title: String,
    /// Description or paper summary.
    pub description: String,
    /// Purpose.
    pub item_type: AgendaItemType,
}

impl NewAgendaItem {
    /// Validates the request; items can only be added before the meeting closes.
    pub fn validate(&self, meeting: MeetingStatus) -> DomainResult<()> {
        short_text("title", &self.title, 200)?;
        long_text("description", &self.description, 4000)?;
        match meeting {
            MeetingStatus::Scheduled | MeetingStatus::InProgress => Ok(()),
            _ => Err(DomainError::conflict(
                "agenda items can only be added to scheduled or running meetings",
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lifecycle() {
        use MeetingStatus::*;
        assert!(transition(Scheduled, InProgress).is_ok());
        assert!(transition(InProgress, Completed).is_ok());
        assert!(transition(Scheduled, Cancelled).is_ok());
        assert!(transition(Completed, InProgress).is_err());
        assert!(transition(Cancelled, Scheduled).is_err());
        assert!(transition(Scheduled, Completed).is_err());
    }

    #[test]
    fn minutes_rules() {
        use MeetingStatus::*;
        assert!(minutes_can_be_recorded(Scheduled, None).is_err());
        assert!(minutes_can_be_recorded(InProgress, None).is_ok());
        assert!(minutes_can_be_recorded(Completed, Some(MinutesStatus::Approved)).is_err());
        assert!(minutes_can_be_approved(InProgress, Some(MinutesStatus::Draft)).is_err());
        assert!(minutes_can_be_approved(Completed, Some(MinutesStatus::Draft)).is_ok());
        assert!(minutes_can_be_approved(Completed, None).is_err());
    }

    #[test]
    fn meeting_validation() {
        let mut m = NewMeeting {
            body: MeetingBody::Board,
            committee: None,
            title: "Quarterly board meeting".into(),
            scheduled_start: Utc::now(),
            duration_minutes: 180,
            location: "Main Headquarters, Board Room".into(),
        };
        assert!(m.validate().is_ok());
        m.body = MeetingBody::Committee;
        assert!(m.validate().is_err());
        m.committee = Some(CommitteeId::new());
        assert!(m.validate().is_ok());
        m.duration_minutes = 5;
        assert!(m.validate().is_err());
    }

    #[test]
    fn agenda_items_only_before_close() {
        let item = NewAgendaItem {
            title: "Approve FY budget".into(),
            description: "Paper BP-12".into(),
            item_type: AgendaItemType::Decision,
        };
        assert!(item.validate(MeetingStatus::Scheduled).is_ok());
        assert!(item.validate(MeetingStatus::Completed).is_err());
    }
}
