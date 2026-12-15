//! The catalogue of cross-division interfaces.
//!
//! Mirrors section 2 of `10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md`. The test
//! `tests/register_sync.rs` fails if the index table there and [`INTERFACES`] disagree, so the
//! two are changed together (register section 6).

use crate::codes::BusinessDivision;
use crate::status::ImplementationStatus;

/// Where an interface delivers to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Endpoint {
    /// One division.
    Division(BusinessDivision),
    /// Every division (group shared services).
    All,
}

impl Endpoint {
    /// Code used in the register: a division letter or `ALL`.
    pub const fn code(self) -> &'static str {
        match self {
            Self::Division(d) => d.letter(),
            Self::All => "ALL",
        }
    }
}

/// One cross-division interface.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct InterfaceSpec {
    /// Identifier such as `IF-CA-01` (from C to A) or `IF-G-05` (group-wide).
    pub id: &'static str,
    /// Providing division.
    pub from: BusinessDivision,
    /// Consuming division or all divisions.
    pub to: Endpoint,
    /// Name, exactly as in the register.
    pub name: &'static str,
    /// Implementation status. Only `ExistingVerified` once both sides pass contract tests.
    pub status: ImplementationStatus,
    /// Event types the interface publishes or consumes.
    pub events: &'static [&'static str],
    /// Dependencies (`DEP-nnn`) from register section 3.
    pub depends_on: &'static [&'static str],
}

impl InterfaceSpec {
    /// Whether the identifier encodes the same direction as `from` and `to`.
    pub fn id_matches_direction(&self) -> bool {
        let Some(rest) = self.id.strip_prefix("IF-") else {
            return false;
        };
        let Some((dir, number)) = rest.split_once('-') else {
            return false;
        };
        let number_ok = number.len() == 2 && number.chars().all(|c| c.is_ascii_digit());
        let dir_ok = match (self.from, self.to) {
            (BusinessDivision::Group, Endpoint::All) => dir == "G",
            (from, Endpoint::Division(to)) if from != BusinessDivision::Group && from != to => {
                dir.len() == 2 && dir[..1] == *from.letter() && dir[1..] == *to.letter()
            }
            _ => false,
        };
        number_ok && dir_ok
    }
}

use BusinessDivision::{A, B, C, Group};
use ImplementationStatus::Proposed as P;

const fn div(d: BusinessDivision) -> Endpoint {
    Endpoint::Division(d)
}

const PART_LOT: &[&str] = &[
    "semi.part_lot.released.v1",
    "semi.part_lot.qualification_updated.v1",
];

/// All 37 interfaces, in register order. **None is implemented.**
pub static INTERFACES: [InterfaceSpec; 37] = [
    InterfaceSpec {
        id: "IF-CA-01",
        from: C,
        to: div(A),
        name: "Space-grade integrated circuits",
        status: P,
        events: PART_LOT,
        depends_on: &["DEP-014", "DEP-016", "DEP-001"],
    },
    InterfaceSpec {
        id: "IF-CA-02",
        from: C,
        to: div(A),
        name: "Onboard computing components",
        status: P,
        events: PART_LOT,
        depends_on: &["DEP-016"],
    },
    InterfaceSpec {
        id: "IF-CA-03",
        from: C,
        to: div(A),
        name: "Communication and navigation electronics",
        status: P,
        events: PART_LOT,
        depends_on: &["DEP-016"],
    },
    InterfaceSpec {
        id: "IF-CA-04",
        from: C,
        to: div(A),
        name: "Sensor and control electronics",
        status: P,
        events: PART_LOT,
        depends_on: &["DEP-016"],
    },
    InterfaceSpec {
        id: "IF-CA-05",
        from: C,
        to: div(A),
        name: "Qualification and radiation evidence",
        status: P,
        events: &["semi.part_lot.qualification_updated.v1"],
        depends_on: &["DEP-017"],
    },
    InterfaceSpec {
        id: "IF-AC-01",
        from: A,
        to: div(C),
        name: "Flight requirements, demand and in-orbit feedback",
        status: P,
        events: &[
            "grp.demand_forecast.published.v1",
            "isro.anomaly.reported.v1",
        ],
        depends_on: &["DEP-001", "DEP-014"],
    },
    InterfaceSpec {
        id: "IF-CB-01",
        from: C,
        to: div(B),
        name: "Data-centre computing hardware",
        status: P,
        events: &["semi.part_lot.released.v1"],
        depends_on: &["DEP-014"],
    },
    InterfaceSpec {
        id: "IF-CB-02",
        from: C,
        to: div(B),
        name: "Robotics electronics",
        status: P,
        events: &["semi.part_lot.released.v1"],
        depends_on: &["DEP-014"],
    },
    InterfaceSpec {
        id: "IF-CB-03",
        from: C,
        to: div(B),
        name: "Communication and control hardware for infrastructure",
        status: P,
        events: &["semi.part_lot.released.v1"],
        depends_on: &["DEP-014"],
    },
    InterfaceSpec {
        id: "IF-CB-04",
        from: C,
        to: div(B),
        name: "Space-qualified computing for orbital and lunar infrastructure",
        status: P,
        events: PART_LOT,
        depends_on: &["DEP-016"],
    },
    InterfaceSpec {
        id: "IF-BC-01",
        from: B,
        to: div(C),
        name: "HPC and AI compute for semiconductor engineering",
        status: P,
        events: &["orbital.compute.allocation_granted.v1"],
        depends_on: &["DEP-018"],
    },
    InterfaceSpec {
        id: "IF-BC-02",
        from: B,
        to: div(C),
        name: "Supply chain and logistics services",
        status: P,
        events: &[
            "grp.purchase_order.issued.v1",
            "orbital.shipment.delivered.v1",
        ],
        depends_on: &["DEP-013"],
    },
    InterfaceSpec {
        id: "IF-BC-03",
        from: B,
        to: div(C),
        name: "Industrial data platform",
        status: P,
        events: &[],
        depends_on: &["DEP-015"],
    },
    InterfaceSpec {
        id: "IF-BC-04",
        from: B,
        to: div(C),
        name: "Infrastructure electronics demand forecast",
        status: P,
        events: &["grp.demand_forecast.published.v1"],
        depends_on: &["DEP-014"],
    },
    InterfaceSpec {
        id: "IF-AB-01",
        from: A,
        to: div(B),
        name: "Launch services",
        status: P,
        events: &[
            "isro.launch_manifest.updated.v1",
            "isro.launch.campaign_completed.v1",
        ],
        depends_on: &["DEP-001", "DEP-020"],
    },
    InterfaceSpec {
        id: "IF-AB-02",
        from: A,
        to: div(B),
        name: "Mission operations for ORBITAL space assets",
        status: P,
        events: &["isro.spacecraft.status_changed.v1"],
        depends_on: &["DEP-001", "DEP-019"],
    },
    InterfaceSpec {
        id: "IF-AB-03",
        from: A,
        to: div(B),
        name: "Mission data products",
        status: P,
        events: &["isro.mission_data.product_available.v1"],
        depends_on: &["DEP-001", "DEP-009"],
    },
    InterfaceSpec {
        id: "IF-AB-04",
        from: A,
        to: div(B),
        name: "Space transportation",
        status: P,
        events: &["isro.transport.flight_scheduled.v1"],
        depends_on: &["DEP-001"],
    },
    InterfaceSpec {
        id: "IF-AB-05",
        from: A,
        to: div(B),
        name: "Exploration mission support",
        status: P,
        events: &["isro.exploration.survey_published.v1"],
        depends_on: &["DEP-001"],
    },
    InterfaceSpec {
        id: "IF-BA-01",
        from: B,
        to: div(A),
        name: "Mission planning infrastructure",
        status: P,
        events: &["orbital.conjunction.alert_raised.v1"],
        depends_on: &["DEP-009"],
    },
    InterfaceSpec {
        id: "IF-BA-02",
        from: B,
        to: div(A),
        name: "Computational resources",
        status: P,
        events: &["orbital.compute.allocation_granted.v1"],
        depends_on: &["DEP-018"],
    },
    InterfaceSpec {
        id: "IF-BA-03",
        from: B,
        to: div(A),
        name: "Ground communications",
        status: P,
        events: &["orbital.ground_pass.scheduled.v1"],
        depends_on: &["DEP-019"],
    },
    InterfaceSpec {
        id: "IF-BA-04",
        from: B,
        to: div(A),
        name: "Orbital logistics and simulation",
        status: P,
        events: &["orbital.transport_slot.allocated.v1"],
        depends_on: &["DEP-021"],
    },
    InterfaceSpec {
        id: "IF-BA-05",
        from: B,
        to: div(A),
        name: "Research and engineering operations support",
        status: P,
        events: &["orbital.facility_booking.confirmed.v1"],
        depends_on: &["DEP-020"],
    },
    InterfaceSpec {
        id: "IF-BA-06",
        from: B,
        to: div(A),
        name: "Spaceport and launch infrastructure",
        status: P,
        events: &["orbital.asset.state_changed.v1"],
        depends_on: &["DEP-020"],
    },
    InterfaceSpec {
        id: "IF-G-01",
        from: Group,
        to: Endpoint::All,
        name: "Identity and access",
        status: P,
        events: &[],
        depends_on: &["DEP-011"],
    },
    InterfaceSpec {
        id: "IF-G-02",
        from: Group,
        to: Endpoint::All,
        name: "Finance: budgets, intercompany and consolidation",
        status: P,
        events: &["grp.intercompany.invoice_issued.v1", "semi.lot.fab_out.v1"],
        depends_on: &["DEP-005", "DEP-013"],
    },
    InterfaceSpec {
        id: "IF-G-03",
        from: Group,
        to: Endpoint::All,
        name: "Workforce",
        status: P,
        events: &[],
        depends_on: &["DEP-012"],
    },
    InterfaceSpec {
        id: "IF-G-04",
        from: Group,
        to: Endpoint::All,
        name: "Procurement and supplier master",
        status: P,
        events: &["grp.purchase_order.issued.v1"],
        depends_on: &["DEP-013"],
    },
    InterfaceSpec {
        id: "IF-G-05",
        from: Group,
        to: Endpoint::All,
        name: "Governance and approvals",
        status: P,
        events: &["grp.approval.decided.v1"],
        depends_on: &["DEP-007", "DEP-012"],
    },
    InterfaceSpec {
        id: "IF-G-06",
        from: Group,
        to: Endpoint::All,
        name: "Quality and safety holds",
        status: P,
        events: &["grp.safety_hold.placed.v1", "grp.safety_hold.released.v1"],
        depends_on: &["DEP-014"],
    },
    InterfaceSpec {
        id: "IF-G-07",
        from: Group,
        to: Endpoint::All,
        name: "Executive dashboards and KPIs",
        status: P,
        events: &[],
        depends_on: &["DEP-010", "DEP-015"],
    },
    InterfaceSpec {
        id: "IF-G-08",
        from: Group,
        to: Endpoint::All,
        name: "Event backbone and data platform",
        status: P,
        events: &[],
        depends_on: &["DEP-009"],
    },
    InterfaceSpec {
        id: "IF-G-09",
        from: Group,
        to: Endpoint::All,
        name: "Simulation federation",
        status: P,
        events: &[],
        depends_on: &["DEP-021"],
    },
    InterfaceSpec {
        id: "IF-G-10",
        from: Group,
        to: Endpoint::All,
        name: "Security operations",
        status: P,
        events: &[],
        depends_on: &["DEP-011"],
    },
    InterfaceSpec {
        id: "IF-G-11",
        from: Group,
        to: Endpoint::All,
        name: "Facilities, utilities and energy",
        status: P,
        events: &[],
        depends_on: &["DEP-012"],
    },
    InterfaceSpec {
        id: "IF-G-12",
        from: Group,
        to: Endpoint::All,
        name: "Unified 3D environment feed",
        status: P,
        events: &[],
        depends_on: &["DEP-021", "DEP-022"],
    },
];

/// Looks an interface up by identifier.
pub fn interface(id: &str) -> Option<&'static InterfaceSpec> {
    INTERFACES.iter().find(|i| i.id == id)
}
