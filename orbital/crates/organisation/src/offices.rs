//! The eighteen executive offices of ORBITAL.
//!
//! An *office* (for example the Chief Financial Officer) is distinct from the
//! *person* holding it. Authority, budgets and approval steps attach to the
//! office; an executive appointment links an employee to an office for a term.

use orbital_core::text_enum;

text_enum! {
    /// One of the eighteen executive offices.
    pub enum ExecutiveOffice {
        /// 01 — Chairman and Chief Executive Officer.
        Ceo => ("ceo", "Chairman and Chief Executive Officer"),
        /// 02 — Chief Operating Officer.
        Coo => ("coo", "Chief Operating Officer"),
        /// 03 — Chief Technology Officer.
        Cto => ("cto", "Chief Technology Officer"),
        /// 04 — Chief Scientific Officer.
        Cso => ("cso", "Chief Scientific Officer"),
        /// 05 — Chief Financial Officer.
        Cfo => ("cfo", "Chief Financial Officer"),
        /// 06 — Chief Research and Development Officer.
        Crdo => ("crdo", "Chief Research and Development Officer"),
        /// 07 — Chief Mission Operations Officer.
        Cmoo => ("cmoo", "Chief Mission Operations Officer"),
        /// 08 — Chief Manufacturing and Industrial Officer.
        Cmio => ("cmio", "Chief Manufacturing and Industrial Officer"),
        /// 09 — Chief Quality and Safety Officer.
        Cqso => ("cqso", "Chief Quality and Safety Officer"),
        /// 10 — Chief Information Officer.
        Cio => ("cio", "Chief Information Officer"),
        /// 11 — Chief Information Security Officer.
        Ciso => ("ciso", "Chief Information Security Officer"),
        /// 12 — Chief Human Resources Officer.
        Chro => ("chro", "Chief Human Resources Officer"),
        /// 13 — Chief Procurement and Supply Chain Officer.
        Cpsco => ("cpsco", "Chief Procurement and Supply Chain Officer"),
        /// 14 — Chief Strategy and Business Development Officer.
        Csbdo => ("csbdo", "Chief Strategy and Business Development Officer"),
        /// 15 — Chief Legal and Regulatory Affairs Officer.
        Clrao => ("clrao", "Chief Legal and Regulatory Affairs Officer"),
        /// 16 — Chief International Cooperation Officer.
        Cico => ("cico", "Chief International Cooperation Officer"),
        /// 17 — Chief Infrastructure and Facilities Officer.
        Cifo => ("cifo", "Chief Infrastructure and Facilities Officer"),
        /// 18 — Chief Data and Artificial Intelligence Officer.
        Cdaio => ("cdaio", "Chief Data and Artificial Intelligence Officer"),
    }
}

/// Static description of an executive office.
#[derive(Debug)]
pub struct OfficeProfile {
    /// The office.
    pub office: ExecutiveOffice,
    /// Position 1–18 in the executive leadership structure.
    pub ordinal: u8,
    /// Unique executive identifier, e.g. `EXE-05`.
    pub executive_code: &'static str,
    /// Abbreviation, e.g. `CFO`.
    pub abbreviation: &'static str,
    /// One-sentence mandate.
    pub mandate: &'static str,
    /// Responsibilities.
    pub responsibilities: &'static [&'static str],
    /// The office this office reports to; `None` means the Board of Directors.
    pub reports_to: Option<ExecutiveOffice>,
    /// Whether the office has an independent escalation route to the Board
    /// that does not pass through the CEO (true for the CQSO).
    pub independent_escalation: bool,
}

macro_rules! profile {
    ($office:ident, $ord:literal, $code:literal, $abbr:literal, $mandate:literal,
     [$($resp:literal),+ $(,)?], $reports:expr, $indep:literal) => {
        OfficeProfile {
            office: ExecutiveOffice::$office,
            ordinal: $ord,
            executive_code: $code,
            abbreviation: $abbr,
            mandate: $mandate,
            responsibilities: &[$($resp),+],
            reports_to: $reports,
            independent_escalation: $indep,
        }
    };
}

const CEO: Option<ExecutiveOffice> = Some(ExecutiveOffice::Ceo);

/// Profiles of all eighteen offices, in ordinal order.
pub static OFFICE_PROFILES: [OfficeProfile; 18] = [
    profile!(
        Ceo,
        1,
        "EXE-01",
        "CEO",
        "Overall executive leader of ORBITAL, accountable to the Board of Directors.",
        [
            "Organisational strategy",
            "Corporate direction",
            "Executive coordination",
            "Major programme approvals",
            "Board communication",
            "Institutional performance"
        ],
        None,
        false
    ),
    profile!(
        Coo,
        2,
        "EXE-02",
        "COO",
        "Responsible for daily organisational operations.",
        [
            "Operational coordination",
            "Department performance",
            "Project execution",
            "Operational planning",
            "Resource allocation"
        ],
        CEO,
        false
    ),
    profile!(
        Cto,
        3,
        "EXE-03",
        "CTO",
        "Responsible for engineering technology and technical architecture; controls technical engineering direction.",
        [
            "Aerospace engineering",
            "Technical standards",
            "Engineering architecture",
            "Technology development",
            "Technical reviews"
        ],
        CEO,
        false
    ),
    profile!(
        Cso,
        4,
        "EXE-04",
        "CSO",
        "Responsible for scientific programmes; controls scientific direction.",
        [
            "Space science",
            "Planetary research",
            "Astronomy",
            "Astrophysics",
            "Scientific research strategy"
        ],
        CEO,
        false
    ),
    profile!(
        Cfo,
        5,
        "EXE-05",
        "CFO",
        "Responsible for financial management; controls financial approvals within delegated limits.",
        [
            "Annual budgets",
            "Financial planning",
            "Cost accounting",
            "Investment management",
            "Financial reporting",
            "Programme expenditure"
        ],
        CEO,
        false
    ),
    profile!(
        Crdo,
        6,
        "EXE-06",
        "CRDO",
        "Responsible for research and innovation.",
        [
            "Research programmes",
            "Advanced technologies",
            "Experimental development",
            "Research partnerships",
            "Technology transfer"
        ],
        CEO,
        false
    ),
    profile!(
        Cmoo,
        7,
        "EXE-07",
        "CMOO",
        "Responsible for mission execution.",
        [
            "Launch operations",
            "Mission control",
            "Satellite operations",
            "Ground stations",
            "Mission performance"
        ],
        CEO,
        false
    ),
    profile!(
        Cmio,
        8,
        "EXE-08",
        "CMIO",
        "Responsible for industrial production.",
        [
            "Rocket factories",
            "Satellite factories",
            "Spacecraft production",
            "Manufacturing quality",
            "Production capacity"
        ],
        CEO,
        false
    ),
    profile!(
        Cqso,
        9,
        "EXE-09",
        "CQSO",
        "Responsible for independent quality and safety oversight; critical safety decisions cannot be overridden by schedule or budget approvals.",
        [
            "Quality management",
            "Engineering verification",
            "Safety management",
            "Non-conformance management",
            "Corrective and preventive action",
            "Independent escalation"
        ],
        CEO,
        true
    ),
    profile!(
        Cio,
        10,
        "EXE-10",
        "CIO",
        "Responsible for information technology.",
        [
            "IT infrastructure",
            "Internal applications",
            "Enterprise systems",
            "Network management",
            "Digital transformation"
        ],
        CEO,
        false
    ),
    profile!(
        Ciso,
        11,
        "EXE-11",
        "CISO",
        "Responsible for cybersecurity.",
        [
            "Security architecture",
            "Access control",
            "Threat monitoring",
            "Incident response",
            "Data protection"
        ],
        CEO,
        false
    ),
    profile!(
        Chro,
        12,
        "EXE-12",
        "CHRO",
        "Responsible for workforce management.",
        [
            "Recruitment",
            "Employee development",
            "Workforce planning",
            "Performance management",
            "Organisational culture"
        ],
        CEO,
        false
    ),
    profile!(
        Cpsco,
        13,
        "EXE-13",
        "CPSCO",
        "Responsible for procurement and supply chains.",
        [
            "Supplier management",
            "Procurement",
            "Inventory",
            "Logistics",
            "Contract management"
        ],
        CEO,
        false
    ),
    profile!(
        Csbdo,
        14,
        "EXE-14",
        "CSBDO",
        "Responsible for long-term organisational growth.",
        [
            "Strategic planning",
            "Commercial opportunities",
            "Market research",
            "Business development",
            "New programme evaluation"
        ],
        CEO,
        false
    ),
    profile!(
        Clrao,
        15,
        "EXE-15",
        "CLRAO",
        "Responsible for legal and regulatory matters.",
        [
            "Legal compliance",
            "Contract review",
            "Licensing",
            "Regulatory documentation",
            "International legal obligations"
        ],
        CEO,
        false
    ),
    profile!(
        Cico,
        16,
        "EXE-16",
        "CICO",
        "Responsible for international relationships.",
        [
            "International partnerships",
            "Research cooperation",
            "Space agency relationships",
            "Scientific collaboration",
            "International programmes"
        ],
        CEO,
        false
    ),
    profile!(
        Cifo,
        17,
        "EXE-17",
        "CIFO",
        "Responsible for physical infrastructure.",
        [
            "Headquarters",
            "Research campuses",
            "Manufacturing facilities",
            "Launch infrastructure",
            "Utilities",
            "Facilities maintenance"
        ],
        CEO,
        false
    ),
    profile!(
        Cdaio,
        18,
        "EXE-18",
        "CDAIO",
        "Responsible for data and AI strategy.",
        [
            "Data architecture",
            "AI research",
            "Machine learning",
            "Data governance",
            "Predictive analytics",
            "Enterprise intelligence"
        ],
        CEO,
        false
    ),
];

impl ExecutiveOffice {
    /// Static profile of the office.
    pub fn profile(self) -> &'static OfficeProfile {
        // OFFICE_PROFILES is declared in the same order as the enum.
        &OFFICE_PROFILES[self as usize]
    }

    /// Abbreviation, e.g. `CFO`.
    pub fn abbreviation(self) -> &'static str {
        self.profile().abbreviation
    }

    /// Executive identifier, e.g. `EXE-05`.
    pub fn executive_code(self) -> &'static str {
        self.profile().executive_code
    }

    /// Ordinal 1–18.
    pub fn ordinal(self) -> u8 {
        self.profile().ordinal
    }

    /// The office this office reports to (`None` = the Board).
    pub fn reports_to(self) -> Option<ExecutiveOffice> {
        self.profile().reports_to
    }

    /// Looks an office up by its abbreviation (case-insensitive).
    pub fn from_abbreviation(abbreviation: &str) -> Option<Self> {
        Self::ALL
            .iter()
            .copied()
            .find(|o| o.abbreviation().eq_ignore_ascii_case(abbreviation))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eighteen_offices_with_consistent_profiles() {
        assert_eq!(ExecutiveOffice::ALL.len(), 18);
        for (index, office) in ExecutiveOffice::ALL.iter().enumerate() {
            let p = office.profile();
            assert_eq!(p.office, *office, "profile order must match enum order");
            assert_eq!(usize::from(p.ordinal), index + 1);
            assert_eq!(p.executive_code, format!("EXE-{:02}", index + 1));
            assert!(!p.responsibilities.is_empty());
            assert_eq!(
                ExecutiveOffice::from_abbreviation(p.abbreviation),
                Some(*office)
            );
        }
    }

    #[test]
    fn reporting_relationships() {
        assert_eq!(ExecutiveOffice::Ceo.reports_to(), None);
        for office in &ExecutiveOffice::ALL[1..] {
            assert_eq!(office.reports_to(), Some(ExecutiveOffice::Ceo));
        }
        let independent: Vec<_> = ExecutiveOffice::ALL
            .iter()
            .filter(|o| o.profile().independent_escalation)
            .collect();
        assert_eq!(independent, vec![&ExecutiveOffice::Cqso]);
        assert_eq!(
            ExecutiveOffice::from_abbreviation("cfo"),
            Some(ExecutiveOffice::Cfo)
        );
        assert_eq!(ExecutiveOffice::from_abbreviation("XYZ"), None);
    }
}
