//! Programmes, projects and milestones.

use chrono::NaiveDate;

use orbital_core::validate::{long_text, short_text};
use orbital_core::{DomainError, DomainResult, Money, text_enum};

text_enum! {
    /// Programme category.
    pub enum ProgrammeCategory {
        /// Launch vehicles and propulsion.
        LaunchVehicles => ("launch_vehicles", "Launch vehicles"),
        /// Satellites.
        Satellites => ("satellites", "Satellites"),
        /// Spacecraft.
        Spacecraft => ("spacecraft", "Spacecraft"),
        /// Lunar exploration.
        Lunar => ("lunar", "Lunar exploration"),
        /// Mars exploration.
        Mars => ("mars", "Mars exploration"),
        /// Solar research.
        Solar => ("solar", "Solar research"),
        /// Deep-space exploration.
        DeepSpace => ("deep_space", "Deep-space exploration"),
        /// Human spaceflight.
        HumanSpaceflight => ("human_spaceflight", "Human spaceflight"),
        /// Research and technology.
        Research => ("research", "Research and technology"),
        /// Infrastructure and facilities.
        Infrastructure => ("infrastructure", "Infrastructure"),
        /// Digital transformation.
        Digital => ("digital", "Digital"),
        /// Corporate capability.
        Corporate => ("corporate", "Corporate"),
    }
}

text_enum! {
    /// Programme status.
    pub enum ProgrammeStatus {
        /// Under review in the approval chain.
        Proposed => ("proposed", "Proposed"),
        /// Approved and running.
        Active => ("active", "Active"),
        /// Paused.
        OnHold => ("on_hold", "On hold"),
        /// Finished.
        Completed => ("completed", "Completed"),
        /// Stopped.
        Cancelled => ("cancelled", "Cancelled"),
    }
}

text_enum! {
    /// Project status.
    pub enum ProjectStatus {
        /// Defined but not started.
        Proposed => ("proposed", "Proposed"),
        /// In execution.
        Active => ("active", "Active"),
        /// Paused (for example by a CQSO safety hold).
        OnHold => ("on_hold", "On hold"),
        /// Closed after delivery.
        Completed => ("completed", "Completed"),
        /// Stopped before completion.
        Cancelled => ("cancelled", "Cancelled"),
    }
}

impl ProjectStatus {
    /// Whether the project is closed.
    pub const fn is_closed(self) -> bool {
        matches!(self, ProjectStatus::Completed | ProjectStatus::Cancelled)
    }
}

/// Validates a project status change.
pub fn project_transition(from: ProjectStatus, to: ProjectStatus) -> DomainResult<()> {
    use ProjectStatus::*;
    match (from, to) {
        (Proposed, Active) | (Active, OnHold) | (OnHold, Active) | (Active, Completed) => Ok(()),
        (Proposed | Active | OnHold, Cancelled) => Ok(()),
        _ => Err(DomainError::conflict(format!(
            "a project cannot move from '{}' to '{}'",
            from.label(),
            to.label()
        ))),
    }
}

/// Checks that a project may be closed as completed: every milestone achieved
/// (or cancelled) and progress at 100 %.
pub fn check_closure(progress_percent: u8, open_milestones: usize) -> DomainResult<()> {
    if progress_percent < 100 {
        return Err(DomainError::conflict(
            "a project can only be completed at 100 % progress",
        ));
    }
    if open_milestones > 0 {
        return Err(DomainError::conflict(format!(
            "{open_milestones} milestone(s) are still open"
        )));
    }
    Ok(())
}

text_enum! {
    /// Milestone kind, including the standard engineering review gates.
    pub enum MilestoneKind {
        /// System Requirements Review.
        SystemRequirementsReview => ("srr", "System Requirements Review"),
        /// Preliminary Design Review.
        PreliminaryDesignReview => ("pdr", "Preliminary Design Review"),
        /// Critical Design Review.
        CriticalDesignReview => ("cdr", "Critical Design Review"),
        /// Qualification Review.
        QualificationReview => ("qr", "Qualification Review"),
        /// Test Readiness Review.
        TestReadinessReview => ("trr", "Test Readiness Review"),
        /// Flight Readiness Review.
        FlightReadinessReview => ("frr", "Flight Readiness Review"),
        /// Delivery of a product.
        Delivery => ("delivery", "Delivery"),
        /// Any other milestone.
        Other => ("other", "Milestone"),
    }
}

impl MilestoneKind {
    /// Whether the milestone is a technical review gate (shown to the CTO).
    pub const fn is_technical_review(self) -> bool {
        !matches!(self, MilestoneKind::Delivery | MilestoneKind::Other)
    }
}

text_enum! {
    /// Milestone status.
    pub enum MilestoneStatus {
        /// Not yet achieved.
        Planned => ("planned", "Planned"),
        /// Achieved.
        Achieved => ("achieved", "Achieved"),
        /// No longer required.
        Cancelled => ("cancelled", "Cancelled"),
    }
}

text_enum! {
    /// Deliverable status.
    pub enum DeliverableStatus {
        /// Not yet delivered.
        Planned => ("planned", "Planned"),
        /// Delivered, awaiting acceptance.
        Delivered => ("delivered", "Delivered"),
        /// Accepted by the customer.
        Accepted => ("accepted", "Accepted"),
    }
}

/// Data for a new project.
#[derive(Clone, Debug, PartialEq)]
pub struct NewProjectSpec {
    /// Project name.
    pub name: String,
    /// Description.
    pub description: String,
    /// Budget at completion.
    pub budget: Money,
    /// Start date.
    pub start_date: NaiveDate,
    /// Planned end date.
    pub planned_end_date: NaiveDate,
    /// Technology readiness level, when relevant (1–9).
    pub technology_readiness_level: Option<u8>,
}

impl NewProjectSpec {
    /// Validates the specification.
    pub fn validate(&self) -> DomainResult<()> {
        short_text("project name", &self.name, 200)?;
        long_text("description", &self.description, 4000)?;
        if self.budget.minor() <= 0 {
            return Err(DomainError::validation("a project needs a positive budget"));
        }
        if self.planned_end_date <= self.start_date {
            return Err(DomainError::validation(
                "the planned end must be after the start",
            ));
        }
        if let Some(trl) = self.technology_readiness_level
            && !(1..=9).contains(&trl)
        {
            return Err(DomainError::validation(
                "technology readiness levels are 1-9",
            ));
        }
        Ok(())
    }
}

/// Schedule slip in days (forecast end minus planned end; negative = ahead).
pub fn schedule_slip_days(planned_end: NaiveDate, forecast_end: NaiveDate) -> i64 {
    (forecast_end - planned_end).num_days()
}

#[cfg(test)]
mod tests {
    use orbital_core::Currency;

    use super::*;

    #[test]
    fn project_lifecycle() {
        use ProjectStatus::*;
        assert!(project_transition(Proposed, Active).is_ok());
        assert!(project_transition(Active, OnHold).is_ok());
        assert!(project_transition(OnHold, Active).is_ok());
        assert!(project_transition(Active, Completed).is_ok());
        assert!(project_transition(Completed, Active).is_err());
        assert!(project_transition(Cancelled, Active).is_err());
        assert!(project_transition(Proposed, Completed).is_err());
        assert!(Completed.is_closed() && !OnHold.is_closed());
    }

    #[test]
    fn closure_and_specs() {
        assert!(check_closure(100, 0).is_ok());
        assert!(check_closure(95, 0).is_err());
        assert!(check_closure(100, 2).is_err());
        let d = |m| NaiveDate::from_ymd_opt(2026, m, 1).unwrap();
        let mut spec = NewProjectSpec {
            name: "Lunar orbiter".into(),
            description: "Phase B".into(),
            budget: Money::from_major(10, Currency::USD).unwrap(),
            start_date: d(1),
            planned_end_date: d(6),
            technology_readiness_level: Some(4),
        };
        assert!(spec.validate().is_ok());
        spec.technology_readiness_level = Some(10);
        assert!(spec.validate().is_err());
        spec.technology_readiness_level = None;
        spec.planned_end_date = d(1);
        assert!(spec.validate().is_err());
        assert_eq!(schedule_slip_days(d(6), d(7)), 30);
        assert!(MilestoneKind::CriticalDesignReview.is_technical_review());
        assert!(!MilestoneKind::Delivery.is_technical_review());
    }
}
