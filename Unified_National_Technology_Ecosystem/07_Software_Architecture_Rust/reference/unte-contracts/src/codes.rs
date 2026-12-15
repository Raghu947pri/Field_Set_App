//! Business divisions and division-qualified codes (UADR-012).
//!
//! ORBITAL uses single letters A–L for its departments, while the integration directive names
//! its business divisions A, B and C. Every code is therefore qualified by a prefix, and the
//! original local code is kept verbatim after it: `ORB-B4` is ORBITAL's Vehicle Assembly
//! division, `SEMI-Z_LITHO` is VF-1's lithography zone.

use std::fmt;

/// A top-level unit of the group.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum BusinessDivision {
    /// Group holding and shared services.
    Group,
    /// Division A: ISRO (space agency). Internal structure blocked on the original plan.
    A,
    /// Division B: ORBITAL (space infrastructure and the central platform).
    B,
    /// Division C: Semiconductor Manufacturing Complex (VF-1 campus).
    C,
}

impl BusinessDivision {
    /// All divisions.
    pub const ALL: [BusinessDivision; 4] = [Self::Group, Self::A, Self::B, Self::C];

    /// Letter used in interface identifiers (`G`, `A`, `B`, `C`).
    pub const fn letter(self) -> &'static str {
        match self {
            Self::Group => "G",
            Self::A => "A",
            Self::B => "B",
            Self::C => "C",
        }
    }

    /// Prefix of qualified codes (`GRP`, `ISRO`, `ORB`, `SEMI`).
    pub const fn code_prefix(self) -> &'static str {
        match self {
            Self::Group => "GRP",
            Self::A => "ISRO",
            Self::B => "ORB",
            Self::C => "SEMI",
        }
    }

    /// Domain used in event type names (`grp`, `isro`, `orbital`, `semi`).
    pub const fn event_domain(self) -> &'static str {
        match self {
            Self::Group => "grp",
            Self::A => "isro",
            Self::B => "orbital",
            Self::C => "semi",
        }
    }

    /// Human-readable name.
    pub const fn name(self) -> &'static str {
        match self {
            Self::Group => "Group shared services",
            Self::A => "Division A: ISRO (space agency)",
            Self::B => "Division B: ORBITAL (space infrastructure and central platform)",
            Self::C => "Division C: Semiconductor Manufacturing Complex (VF-1)",
        }
    }

    /// Looks a division up by interface letter.
    pub fn from_letter(letter: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|d| d.letter() == letter)
    }

    /// Looks a division up by code prefix.
    pub fn from_prefix(prefix: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|d| d.code_prefix() == prefix)
    }

    /// Looks a division up by event domain.
    pub fn from_event_domain(domain: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|d| d.event_domain() == domain)
    }
}

/// Why a qualified code was rejected.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CodeError {
    /// No `-` separating prefix and local code.
    MissingPrefix,
    /// The prefix is not one of `GRP`, `ISRO`, `ORB`, `SEMI`.
    UnknownPrefix(String),
    /// Nothing after the prefix.
    EmptyLocal,
    /// A character outside `A–Z a–z 0–9 - _`.
    InvalidCharacter(char),
}

impl fmt::Display for CodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MissingPrefix => f.write_str("code has no division prefix"),
            Self::UnknownPrefix(p) => write!(f, "unknown division prefix {p:?}"),
            Self::EmptyLocal => f.write_str("code has no local part"),
            Self::InvalidCharacter(c) => write!(f, "invalid character {c:?} in code"),
        }
    }
}

impl std::error::Error for CodeError {}

/// A code qualified by its division prefix, such as `ORB-FAC-20` or `SEMI-LITHO-EUV-07`.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct QualifiedCode {
    division: BusinessDivision,
    local: String,
}

impl QualifiedCode {
    /// Builds a code from a division and an original local code.
    pub fn new(division: BusinessDivision, local: &str) -> Result<Self, CodeError> {
        if local.is_empty() {
            return Err(CodeError::EmptyLocal);
        }
        if let Some(c) = local
            .chars()
            .find(|c| !(c.is_ascii_alphanumeric() || *c == '-' || *c == '_'))
        {
            return Err(CodeError::InvalidCharacter(c));
        }
        Ok(Self {
            division,
            local: local.to_owned(),
        })
    }

    /// Parses `PREFIX-LOCAL`; the prefix ends at the first `-`.
    pub fn parse(text: &str) -> Result<Self, CodeError> {
        let (prefix, local) = text.split_once('-').ok_or(CodeError::MissingPrefix)?;
        let division = BusinessDivision::from_prefix(prefix)
            .ok_or_else(|| CodeError::UnknownPrefix(prefix.to_owned()))?;
        Self::new(division, local)
    }

    /// The owning division.
    pub fn division(&self) -> BusinessDivision {
        self.division
    }

    /// The original local code, exactly as written in the source plan.
    pub fn local(&self) -> &str {
        &self.local
    }
}

impl fmt::Display for QualifiedCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}-{}", self.division.code_prefix(), self.local)
    }
}
