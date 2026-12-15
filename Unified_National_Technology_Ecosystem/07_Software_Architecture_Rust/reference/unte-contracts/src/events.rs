//! Cross-division events: naming rule, catalogue and envelope (UADR-004).
//!
//! Event types are named `<domain>.<aggregate>.<event>.v<major>`, for example
//! `semi.part_lot.released.v1`. The domain names the producing division.

use std::fmt;

use crate::actors::ActorKind;
use crate::codes::BusinessDivision;
use crate::status::Provenance;

/// A registered cross-division event type.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EventType {
    /// Full name, e.g. `semi.part_lot.released.v1`.
    pub name: &'static str,
    /// Producing division; must match the name's domain.
    pub producer: BusinessDivision,
    /// One-line meaning.
    pub meaning: &'static str,
}

macro_rules! ev {
    ($name:literal, $producer:ident, $meaning:literal) => {
        EventType {
            name: $name,
            producer: BusinessDivision::$producer,
            meaning: $meaning,
        }
    };
}

/// The first-release cross-division event catalogue (Rust architecture section 7.4 and the
/// dependency register section 2.2).
pub const EVENT_TYPES: &[EventType] = &[
    ev!(
        "semi.part_lot.released.v1",
        C,
        "A part lot passed screening and was released by a human"
    ),
    ev!(
        "semi.part_lot.qualification_updated.v1",
        C,
        "New qualification or radiation evidence for a part lot or design"
    ),
    ev!(
        "semi.lot.fab_out.v1",
        C,
        "A wafer lot completed WAT and left the fab"
    ),
    ev!(
        "isro.launch_manifest.updated.v1",
        A,
        "The launch manifest changed"
    ),
    ev!(
        "isro.launch.campaign_completed.v1",
        A,
        "A launch campaign ended (success or not)"
    ),
    ev!(
        "isro.mission_data.product_available.v1",
        A,
        "A mission data product was published"
    ),
    ev!(
        "isro.anomaly.reported.v1",
        A,
        "An in-flight anomaly was reported"
    ),
    ev!(
        "isro.spacecraft.status_changed.v1",
        A,
        "An operated spacecraft changed status"
    ),
    ev!(
        "isro.transport.flight_scheduled.v1",
        A,
        "A crew or cargo flight was scheduled"
    ),
    ev!(
        "isro.exploration.survey_published.v1",
        A,
        "An exploration site survey was published"
    ),
    ev!(
        "orbital.compute.allocation_granted.v1",
        B,
        "HPC or data-centre capacity was allocated"
    ),
    ev!(
        "orbital.ground_pass.scheduled.v1",
        B,
        "A ground-station pass was scheduled"
    ),
    ev!(
        "orbital.asset.state_changed.v1",
        B,
        "An infrastructure asset changed state"
    ),
    ev!(
        "orbital.conjunction.alert_raised.v1",
        B,
        "A conjunction alert was raised"
    ),
    ev!(
        "orbital.transport_slot.allocated.v1",
        B,
        "An orbital transport slot was allocated"
    ),
    ev!(
        "orbital.facility_booking.confirmed.v1",
        B,
        "A laboratory or test-facility booking was confirmed"
    ),
    ev!(
        "orbital.shipment.delivered.v1",
        B,
        "A logistics shipment was delivered"
    ),
    ev!(
        "grp.safety_hold.placed.v1",
        Group,
        "The CQSO placed a safety hold"
    ),
    ev!(
        "grp.safety_hold.released.v1",
        Group,
        "The CQSO released a safety hold"
    ),
    ev!(
        "grp.demand_forecast.published.v1",
        Group,
        "A demand forecast was published to suppliers"
    ),
    ev!(
        "grp.intercompany.invoice_issued.v1",
        Group,
        "An intercompany invoice was issued"
    ),
    ev!(
        "grp.approval.decided.v1",
        Group,
        "An approval step was decided by a human"
    ),
    ev!(
        "grp.purchase_order.issued.v1",
        Group,
        "A purchase order was issued"
    ),
];

/// Looks an event type up by name.
pub fn event_type(name: &str) -> Option<&'static EventType> {
    EVENT_TYPES.iter().find(|e| e.name == name)
}

/// Why an event type name is malformed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EventNameError {
    /// Not exactly four dot-separated parts.
    WrongPartCount(usize),
    /// Domain is not `grp`, `isro`, `orbital` or `semi`.
    UnknownDomain(String),
    /// Aggregate or event part is not lower snake case.
    NotSnakeCase(String),
    /// Version part is not `v` followed by a positive integer without leading zero.
    BadVersion(String),
}

impl fmt::Display for EventNameError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::WrongPartCount(n) => write!(f, "expected 4 dot-separated parts, found {n}"),
            Self::UnknownDomain(d) => write!(f, "unknown event domain {d:?}"),
            Self::NotSnakeCase(p) => write!(f, "{p:?} is not lower snake case"),
            Self::BadVersion(v) => write!(f, "{v:?} is not a version like v1"),
        }
    }
}

impl std::error::Error for EventNameError {}

fn is_snake_case(part: &str) -> bool {
    !part.is_empty()
        && part.starts_with(|c: char| c.is_ascii_lowercase())
        && part
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        && !part.ends_with('_')
        && !part.contains("__")
}

/// Checks the naming rule `<domain>.<aggregate>.<event>.v<major>` and returns the producing
/// division.
pub fn validate_event_name(name: &str) -> Result<BusinessDivision, EventNameError> {
    let parts: Vec<&str> = name.split('.').collect();
    let [domain, aggregate, event, version] = parts[..] else {
        return Err(EventNameError::WrongPartCount(parts.len()));
    };
    let division = BusinessDivision::from_event_domain(domain)
        .ok_or_else(|| EventNameError::UnknownDomain(domain.to_owned()))?;
    for part in [aggregate, event] {
        if !is_snake_case(part) {
            return Err(EventNameError::NotSnakeCase(part.to_owned()));
        }
    }
    let digits = version
        .strip_prefix('v')
        .ok_or_else(|| EventNameError::BadVersion(version.to_owned()))?;
    if digits.is_empty() || digits.starts_with('0') || !digits.chars().all(|c| c.is_ascii_digit()) {
        return Err(EventNameError::BadVersion(version.to_owned()));
    }
    Ok(division)
}

/// Data classification carried by every event (Rust architecture section 8.3).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Classification {
    /// Visible to all group employees with the base permission.
    Internal,
    /// Visible to named roles or scopes only.
    Restricted,
    /// Requires an explicit export-control attribute.
    ExportControlled,
}

/// Reference to the actor that caused an event.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ActorRef {
    /// Actor kind.
    pub kind: ActorKind,
    /// Actor identifier (a UUID in the production crate).
    pub id: u128,
}

/// The envelope of every cross-division event.
///
/// This reference version uses `u128` for identifiers and Unix microseconds for time so that it
/// has no dependencies; the production crate uses `uuid::Uuid` (v7) and `chrono::DateTime<Utc>`.
#[derive(Clone, Debug, PartialEq)]
pub struct EventEnvelope<T> {
    /// Event identifier.
    pub id: u128,
    /// Registered event type name.
    pub event_type: &'static str,
    /// Producing division.
    pub source: BusinessDivision,
    /// When it happened (Unix microseconds, UTC).
    pub occurred_at_unix_us: i64,
    /// Simulation time in seconds when produced inside a simulation run.
    pub sim_time_s: Option<f64>,
    /// End-to-end flow identifier, e.g. one launch campaign.
    pub correlation_id: u128,
    /// The event or command that caused this one.
    pub causation_id: Option<u128>,
    /// Who caused it.
    pub actor: ActorRef,
    /// Data classification.
    pub classification: Classification,
    /// Provenance class of the payload's content.
    pub provenance: Provenance,
    /// The payload.
    pub payload: T,
}

impl<T> EventEnvelope<T> {
    /// Checks that the type is registered and that the source matches its producer.
    pub fn is_well_formed(&self) -> bool {
        event_type(self.event_type).is_some_and(|e| e.producer == self.source)
    }
}

/// Payload of `semi.part_lot.released.v1` (IF-CA-01 to -04, IF-CB-*).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PartLotReleased {
    /// Qualified part-lot code, e.g. `SEMI-PL-000123`.
    pub part_lot: String,
    /// Qualified item code, e.g. `SEMI-PRD-RH-CPU`.
    pub item: String,
    /// Number of released units.
    pub quantity: u32,
    /// Certificate of conformance document reference.
    pub certificate_of_conformance: String,
    /// Wafer lots the parts came from (genealogy).
    pub wafer_lots: Vec<String>,
}

/// What a safety hold applies to (ORBITAL's subjects plus the material-lot subject of UADR-013).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HoldSubject {
    /// An approval request (ORBITAL, existing).
    ApprovalRequest(String),
    /// A project (ORBITAL, existing).
    Project(String),
    /// A material lot, propagated to every product built from it (new).
    MaterialLot(String),
}

/// Payload of `grp.safety_hold.placed.v1` (IF-G-06).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SafetyHoldPlaced {
    /// Hold identifier.
    pub hold: String,
    /// What is held.
    pub subject: HoldSubject,
    /// Written rationale (20–4000 characters, ORBITAL rule).
    pub rationale: String,
}
