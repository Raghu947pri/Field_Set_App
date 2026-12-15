//! Departments and divisions.
//!
//! Departments A–K are the major departments from the ORBITAL specification.
//! Department L (Infrastructure and Facilities) is an **extension**: the
//! specification gives the CIFO responsibility for headquarters, campuses,
//! manufacturing facilities, launch infrastructure, utilities and maintenance
//! but no department, and every executive must have staff. It is flagged with
//! [`DepartmentSpec::is_extension`] so the interface can label it.
//!
//! Each department has a *line office* (the executive its director reports to).
//! A division may instead have a *reporting office*: its head then reports
//! directly to that executive. This models corporate functions such as Finance
//! (in Corporate Services, led by the COO) reporting to the CFO.

use crate::offices::ExecutiveOffice;

/// A division within a department.
#[derive(Debug)]
pub struct DivisionSpec {
    /// Division code, e.g. `A3`.
    pub code: &'static str,
    /// Division name.
    pub name: &'static str,
    /// One-line mandate.
    pub mandate: &'static str,
    /// Executive the division head reports to directly, if different from the
    /// department's line office.
    pub reporting_office: Option<ExecutiveOffice>,
}

/// A department.
#[derive(Debug)]
pub struct DepartmentSpec {
    /// Department letter code, e.g. `A`.
    pub code: &'static str,
    /// Department name.
    pub name: &'static str,
    /// Mission statement.
    pub mission: &'static str,
    /// Executive office the department director reports to.
    pub line_office: ExecutiveOffice,
    /// Whether the department extends the base specification.
    pub is_extension: bool,
    /// Divisions of the department.
    pub divisions: &'static [DivisionSpec],
}

impl DepartmentSpec {
    /// The executive office accountable for a division of this department.
    pub fn accountable_office(&self, division: &DivisionSpec) -> ExecutiveOffice {
        division.reporting_office.unwrap_or(self.line_office)
    }
}

macro_rules! div {
    ($code:literal, $name:literal, $mandate:literal) => {
        DivisionSpec {
            code: $code,
            name: $name,
            mandate: $mandate,
            reporting_office: None,
        }
    };
    ($code:literal, $name:literal, $mandate:literal, $office:ident) => {
        DivisionSpec {
            code: $code,
            name: $name,
            mandate: $mandate,
            reporting_office: Some(ExecutiveOffice::$office),
        }
    };
}

use ExecutiveOffice as O;

/// The departments of ORBITAL (A–K from the specification, L as an extension).
pub static DEPARTMENTS: [DepartmentSpec; 12] = [
    DepartmentSpec {
        code: "A",
        name: "Aerospace Engineering Department",
        mission: "Provide the engineering disciplines that every vehicle, satellite and spacecraft programme draws on.",
        line_office: O::Cto,
        is_extension: false,
        divisions: &[
            div!(
                "A1",
                "Aerodynamics Division",
                "Aerodynamic design, wind-tunnel and CFD analysis of launch and re-entry vehicles."
            ),
            div!(
                "A2",
                "Flight Mechanics Division",
                "Trajectory design, ascent performance and vehicle flight-mechanics analysis."
            ),
            div!(
                "A3",
                "Structural Engineering Division",
                "Primary structures, loads analysis, fatigue and fracture control."
            ),
            div!(
                "A4",
                "Thermal Engineering Division",
                "Thermal control, thermal protection and heat-load analysis."
            ),
            div!(
                "A5",
                "Propulsion Engineering Division",
                "Engine and motor design, combustion and feed-system engineering."
            ),
            div!(
                "A6",
                "Avionics Division",
                "Flight computers, power electronics, harnesses and onboard data handling."
            ),
            div!(
                "A7",
                "Guidance, Navigation and Control Division",
                "Navigation sensors, guidance laws and attitude and orbit control."
            ),
        ],
    },
    DepartmentSpec {
        code: "B",
        name: "Launch Vehicle Department",
        mission: "Design, develop, qualify and deliver ORBITAL's family of launch vehicles.",
        line_office: O::Cto,
        is_extension: false,
        divisions: &[
            div!(
                "B1",
                "Launch Vehicle Design Division",
                "Vehicle architecture, configuration control and system engineering."
            ),
            div!(
                "B2",
                "Rocket Stage Development Division",
                "Stage design, tankage and stage-level development."
            ),
            div!(
                "B3",
                "Propulsion Integration Division",
                "Integration of engines and motors into stages and vehicles."
            ),
            div!(
                "B4",
                "Vehicle Assembly Division",
                "Stage stacking, vehicle assembly and launch campaign integration."
            ),
            div!(
                "B5",
                "Launch Vehicle Testing Division",
                "Static fires, stage tests and integrated vehicle testing."
            ),
            div!(
                "B6",
                "Flight Qualification Division",
                "Qualification programmes and flight-readiness evidence."
            ),
        ],
    },
    DepartmentSpec {
        code: "C",
        name: "Satellite Systems Department",
        mission: "Deliver satellites across communication, observation, navigation and science missions.",
        line_office: O::Cto,
        is_extension: false,
        divisions: &[
            div!(
                "C1",
                "Satellite Design Division",
                "Satellite bus architecture and platform engineering."
            ),
            div!(
                "C2",
                "Communication Satellites Division",
                "Communication payloads and geostationary platforms."
            ),
            div!(
                "C3",
                "Earth Observation Satellites Division",
                "Optical, radar and multispectral observation missions."
            ),
            div!(
                "C4",
                "Navigation Satellites Division",
                "Navigation payloads, timing and constellation design."
            ),
            div!(
                "C5",
                "Scientific Satellites Division",
                "Platforms for science and astronomy instruments."
            ),
            div!(
                "C6",
                "Satellite Integration and Testing Division",
                "Satellite assembly, integration and environmental testing."
            ),
        ],
    },
    DepartmentSpec {
        code: "D",
        name: "Spacecraft Department",
        mission: "Develop crewed, cargo, robotic and deep-space spacecraft and habitats.",
        line_office: O::Cto,
        is_extension: false,
        divisions: &[
            div!(
                "D1",
                "Crew Vehicles Division",
                "Crew transportation vehicles and crew safety systems."
            ),
            div!(
                "D2",
                "Cargo Spacecraft Division",
                "Uncrewed cargo transport vehicles."
            ),
            div!(
                "D3",
                "Orbital Modules Division",
                "Pressurised and unpressurised orbital modules."
            ),
            div!(
                "D4",
                "Space Habitats Division",
                "Habitat architecture and life-support integration."
            ),
            div!(
                "D5",
                "Robotic Spacecraft Division",
                "Landers, rovers and robotic explorers."
            ),
            div!(
                "D6",
                "Deep-Space Vehicles Division",
                "Interplanetary spacecraft and deep-space propulsion stages."
            ),
        ],
    },
    DepartmentSpec {
        code: "E",
        name: "Space Science Department",
        mission: "Set and pursue ORBITAL's scientific objectives in space and Earth science.",
        line_office: O::Cso,
        is_extension: false,
        divisions: &[
            div!(
                "E1",
                "Astronomy Division",
                "Observational astronomy and instrument science."
            ),
            div!(
                "E2",
                "Astrophysics Division",
                "High-energy and theoretical astrophysics."
            ),
            div!(
                "E3",
                "Solar Physics Division",
                "Solar observation, the corona and the solar wind."
            ),
            div!(
                "E4",
                "Planetary Science Division",
                "Lunar, Martian and small-body science."
            ),
            div!(
                "E5",
                "Space Weather Division",
                "Space-weather research and forecasting models."
            ),
            div!(
                "E6",
                "Earth Sciences Division",
                "Earth-system science from orbital data."
            ),
            div!(
                "E7",
                "Cosmology Division",
                "Large-scale structure and early-universe research."
            ),
        ],
    },
    DepartmentSpec {
        code: "F",
        name: "Research and Development Department",
        mission: "Mature the advanced technologies that future programmes will depend on.",
        line_office: O::Crdo,
        is_extension: false,
        divisions: &[
            div!(
                "F1",
                "Advanced Propulsion Research Division",
                "Next-generation chemical and electric propulsion research."
            ),
            div!(
                "F2",
                "Materials Science Division",
                "Composites, alloys and high-temperature materials."
            ),
            div!(
                "F3",
                "Robotics Division",
                "Autonomous systems and space robotics."
            ),
            div!(
                "F4",
                "Artificial Intelligence Division",
                "AI research for autonomy, operations and engineering."
            ),
            div!(
                "F5",
                "Quantum Technology Research Division",
                "Quantum sensing, timing and communication research."
            ),
            div!(
                "F6",
                "Advanced Manufacturing Division",
                "Additive manufacturing and novel production processes."
            ),
            div!(
                "F7",
                "Experimental Systems Division",
                "Technology demonstrators and experimental testbeds."
            ),
        ],
    },
    DepartmentSpec {
        code: "G",
        name: "Mission Operations Department",
        mission: "Plan, launch, operate and communicate with ORBITAL missions.",
        line_office: O::Cmoo,
        is_extension: false,
        divisions: &[
            div!(
                "G1",
                "Mission Control Division",
                "Real-time mission control and flight operations."
            ),
            div!(
                "G2",
                "Flight Dynamics Division",
                "Orbit determination, manoeuvre planning and conjunction analysis."
            ),
            div!(
                "G3",
                "Ground Station Operations Division",
                "Operation of the ground-station network."
            ),
            div!(
                "G4",
                "Satellite Control Division",
                "Spacecraft health monitoring and commanding."
            ),
            div!(
                "G5",
                "Mission Planning Division",
                "Mission timelines, launch windows and operations planning."
            ),
            div!(
                "G6",
                "Telemetry and Tracking Division",
                "Telemetry processing and tracking services."
            ),
            div!(
                "G7",
                "Deep-Space Communications Division",
                "Deep-space links and communication scheduling."
            ),
        ],
    },
    DepartmentSpec {
        code: "H",
        name: "Manufacturing Department",
        mission: "Produce launch vehicles, satellites and spacecraft to specification and schedule.",
        line_office: O::Cmio,
        is_extension: false,
        divisions: &[
            div!(
                "H1",
                "Rocket Production Division",
                "Series production of stages and motors."
            ),
            div!(
                "H2",
                "Satellite Production Division",
                "Satellite bus and payload production."
            ),
            div!(
                "H3",
                "Spacecraft Production Division",
                "Spacecraft and module production."
            ),
            div!(
                "H4",
                "Materials Processing Division",
                "Heat treatment, composites curing and surface processing."
            ),
            div!(
                "H5",
                "Precision Manufacturing Division",
                "Precision machining and fine assemblies."
            ),
            div!(
                "H6",
                "Assembly and Integration Division",
                "Final assembly and integration in production."
            ),
            div!(
                "H7",
                "Industrial Automation Division",
                "Automation, robotics and digital manufacturing systems."
            ),
        ],
    },
    DepartmentSpec {
        code: "I",
        name: "Quality and Safety Department",
        mission: "Provide independent assurance that ORBITAL products and operations are safe and conforming.",
        line_office: O::Cqso,
        is_extension: false,
        divisions: &[
            div!(
                "I1",
                "Quality Assurance Division",
                "Quality system, process assurance and supplier quality."
            ),
            div!(
                "I2",
                "Quality Control Division",
                "Inspection, measurement and acceptance."
            ),
            div!(
                "I3",
                "Product Verification Division",
                "Independent verification of requirements and test evidence."
            ),
            div!(
                "I4",
                "Configuration Management Division",
                "Baselines, change control and configuration audits."
            ),
            div!(
                "I5",
                "Risk Management Division",
                "Enterprise and programme risk methodology."
            ),
            div!(
                "I6",
                "Safety Engineering Division",
                "Hazard analysis, range safety and safety cases."
            ),
            div!(
                "I7",
                "Audit and Compliance Division",
                "Internal audit and compliance programmes."
            ),
        ],
    },
    DepartmentSpec {
        code: "J",
        name: "Corporate Services",
        mission: "Run the corporate functions that enable the organisation to operate.",
        line_office: O::Coo,
        is_extension: false,
        divisions: &[
            div!(
                "J1",
                "Finance Division",
                "Budgeting, accounting, treasury and financial reporting.",
                Cfo
            ),
            div!(
                "J2",
                "Human Resources Division",
                "Recruitment, development, workforce planning and employee relations.",
                Chro
            ),
            div!(
                "J3",
                "Procurement Division",
                "Sourcing, contracts, inventory and logistics.",
                Cpsco
            ),
            div!(
                "J4",
                "Legal Affairs Division",
                "Legal advice, contracts, licensing and regulatory filings.",
                Clrao
            ),
            div!(
                "J5",
                "Strategy Division",
                "Strategic planning, market research and business development.",
                Csbdo
            ),
            div!(
                "J6",
                "International Relations Division",
                "International partnerships and cooperation agreements.",
                Cico
            ),
            div!(
                "J7",
                "Administration Division",
                "Corporate administration and the Board secretariat."
            ),
        ],
    },
    DepartmentSpec {
        code: "K",
        name: "Digital Technology Department",
        mission: "Build and run the digital systems, data and security that the organisation depends on.",
        line_office: O::Cio,
        is_extension: false,
        divisions: &[
            div!(
                "K1",
                "Software Engineering Division",
                "Enterprise and engineering software development."
            ),
            div!(
                "K2",
                "Cloud Infrastructure Division",
                "Compute, storage, networks and platform operations."
            ),
            div!(
                "K3",
                "Database Engineering Division",
                "Data architecture, databases and data platforms.",
                Cdaio
            ),
            div!(
                "K4",
                "Cybersecurity Division",
                "Security architecture, monitoring and incident response.",
                Ciso
            ),
            div!(
                "K5",
                "AI and Machine Learning Division",
                "Applied machine learning and model operations.",
                Cdaio
            ),
            div!(
                "K6",
                "Simulation Technology Division",
                "Simulation platforms and digital-engineering tools."
            ),
            div!(
                "K7",
                "Data Science Division",
                "Analytics, data products and data quality.",
                Cdaio
            ),
        ],
    },
    DepartmentSpec {
        code: "L",
        name: "Infrastructure and Facilities Department",
        mission: "Build, operate and maintain ORBITAL's campuses, factories, utilities and launch infrastructure.",
        line_office: O::Cifo,
        is_extension: true,
        divisions: &[
            div!(
                "L1",
                "Facilities Management Division",
                "Operation of headquarters, campuses and buildings."
            ),
            div!(
                "L2",
                "Launch Complex Infrastructure Division",
                "Launch pads, propellant farms and range infrastructure."
            ),
            div!(
                "L3",
                "Utilities and Energy Division",
                "Power, water, cryogenic gases and energy management."
            ),
            div!(
                "L4",
                "Maintenance Engineering Division",
                "Planned and corrective maintenance of facilities and plant."
            ),
            div!(
                "L5",
                "Construction and Capital Works Division",
                "New construction and major refurbishment projects."
            ),
            div!(
                "L6",
                "Campus Services and Physical Security Division",
                "Campus services, access control and physical security."
            ),
        ],
    },
];

/// Looks up a department by letter code.
pub fn department(code: &str) -> Option<&'static DepartmentSpec> {
    DEPARTMENTS.iter().find(|d| d.code == code)
}

/// Looks up a division (and its department) by division code.
pub fn division(code: &str) -> Option<(&'static DepartmentSpec, &'static DivisionSpec)> {
    DEPARTMENTS
        .iter()
        .find_map(|d| d.divisions.iter().find(|v| v.code == code).map(|v| (d, v)))
}

/// All divisions for which `office` is the accountable executive.
pub fn divisions_accountable_to(
    office: ExecutiveOffice,
) -> Vec<(&'static DepartmentSpec, &'static DivisionSpec)> {
    DEPARTMENTS
        .iter()
        .flat_map(|d| d.divisions.iter().map(move |v| (d, v)))
        .filter(|(d, v)| d.accountable_office(v) == office)
        .collect()
}

/// Departments whose director reports to `office`.
pub fn departments_led_by(office: ExecutiveOffice) -> Vec<&'static DepartmentSpec> {
    DEPARTMENTS
        .iter()
        .filter(|d| d.line_office == office)
        .collect()
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    #[test]
    fn codes_are_unique_and_well_formed() {
        let mut seen = HashSet::new();
        for d in &DEPARTMENTS {
            assert!(seen.insert(d.code), "duplicate department {}", d.code);
            for (i, v) in d.divisions.iter().enumerate() {
                assert_eq!(v.code, format!("{}{}", d.code, i + 1));
                assert!(seen.insert(v.code), "duplicate division {}", v.code);
            }
        }
        let total: usize = DEPARTMENTS.iter().map(|d| d.divisions.len()).sum();
        assert_eq!(total, 80);
    }

    #[test]
    fn spec_departments_a_to_k_and_one_extension() {
        let base: Vec<_> = DEPARTMENTS.iter().filter(|d| !d.is_extension).collect();
        assert_eq!(base.len(), 11);
        assert_eq!(
            DEPARTMENTS
                .iter()
                .filter(|d| d.is_extension)
                .map(|d| d.code)
                .collect::<Vec<_>>(),
            vec!["L"]
        );
    }

    #[test]
    fn every_executive_except_the_ceo_has_staff() {
        for office in &ExecutiveOffice::ALL[1..] {
            let accountable = divisions_accountable_to(*office);
            let led = departments_led_by(*office);
            assert!(
                !accountable.is_empty() || !led.is_empty(),
                "{} would have no organisation",
                office.abbreviation()
            );
        }
        assert!(departments_led_by(ExecutiveOffice::Ceo).is_empty());
    }

    #[test]
    fn functional_reporting() {
        let (dept, finance) = division("J1").unwrap();
        assert_eq!(dept.accountable_office(finance), ExecutiveOffice::Cfo);
        let (dept, admin) = division("J7").unwrap();
        assert_eq!(dept.accountable_office(admin), ExecutiveOffice::Coo);
        assert_eq!(divisions_accountable_to(ExecutiveOffice::Cdaio).len(), 3);
        assert_eq!(departments_led_by(ExecutiveOffice::Cto).len(), 4);
        assert!(department("Z").is_none());
    }
}
