//! Implementation-status tags and provenance classes
//! (`11_Technical_Documentation/CONVENTIONS_AND_NAMING.md`, sections 1 and 2).

use std::fmt;

/// How real a capability, interface or module is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ImplementationStatus {
    /// Exists in an original plan's code and its tests passed in the baseline run.
    ExistingVerified,
    /// Described in an original plan but not implemented, or implemented without a passing test.
    ExistingDocumented,
    /// A placeholder with no behaviour exists in an original plan.
    ExistingStub,
    /// New in the integration; exists only on paper.
    Proposed,
    /// Cannot be specified until a missing input arrives (chiefly the ISRO plan).
    Blocked,
}

impl ImplementationStatus {
    /// All statuses, in the order of the conventions table.
    pub const ALL: [ImplementationStatus; 5] = [
        Self::ExistingVerified,
        Self::ExistingDocumented,
        Self::ExistingStub,
        Self::Proposed,
        Self::Blocked,
    ];

    /// Short tag used in every document: `EV`, `ED`, `ES`, `P` or `B`.
    pub const fn tag(self) -> &'static str {
        match self {
            Self::ExistingVerified => "EV",
            Self::ExistingDocumented => "ED",
            Self::ExistingStub => "ES",
            Self::Proposed => "P",
            Self::Blocked => "B",
        }
    }

    /// Parses a tag.
    pub fn from_tag(tag: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.tag() == tag)
    }

    /// Only verified capabilities may be described as working.
    pub const fn may_be_described_as_working(self) -> bool {
        matches!(self, Self::ExistingVerified)
    }
}

impl fmt::Display for ImplementationStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.tag())
    }
}

/// Provenance class of a number (adopted from the Semiconductor plan's policy).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Provenance {
    /// Physical constant, standard value or published parameter; must cite a reference.
    Real,
    /// Engineering estimate consistent with public information.
    Estimated,
    /// A modelling assumption, listed in an assumptions register.
    Simplified,
    /// Invented demonstration data; never presented as real.
    Fictional,
}

impl Provenance {
    /// One-letter code used in master data tuples: `R`, `E`, `S` or `F`.
    pub const fn code(self) -> &'static str {
        match self {
            Self::Real => "R",
            Self::Estimated => "E",
            Self::Simplified => "S",
            Self::Fictional => "F",
        }
    }

    /// Whether a value of this class must cite a reference.
    pub const fn requires_reference(self) -> bool {
        matches!(self, Self::Real)
    }
}
