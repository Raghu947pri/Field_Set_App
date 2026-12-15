//! The twenty facilities of the ORBITAL industrial campus.
//!
//! Increment 1 stores each facility's identity, director, assigned department,
//! operating status, size and workforce. Equipment, production capacity,
//! maintenance records and facility budgets are scheduled for Phase 4
//! (see `documentation/ROADMAP.md`).

use orbital_core::text_enum;

text_enum! {
    /// Kind of facility.
    pub enum FacilityKind {
        /// Main headquarters.
        Headquarters => ("headquarters", "Headquarters"),
        /// Administrative building.
        Administration => ("administration", "Administration"),
        /// Factory or production complex.
        Manufacturing => ("manufacturing", "Manufacturing"),
        /// Spacecraft or vehicle integration facility.
        Integration => ("integration", "Integration"),
        /// Research centre.
        Research => ("research", "Research"),
        /// Laboratory.
        Laboratory => ("laboratory", "Laboratory"),
        /// Operations centre (mission, satellite or communications).
        Operations => ("operations", "Operations"),
        /// Data centre.
        Digital => ("digital", "Digital"),
        /// Test facility.
        Testing => ("testing", "Testing"),
        /// Employee campus.
        Campus => ("campus", "Campus"),
        /// Logistics and warehousing.
        Logistics => ("logistics", "Logistics"),
        /// Training and simulation.
        Training => ("training", "Training"),
        /// Launch infrastructure.
        Launch => ("launch", "Launch"),
    }
}

text_enum! {
    /// Operating status of a facility.
    pub enum OperatingStatus {
        /// In normal operation.
        Operational => ("operational", "Operational"),
        /// Being commissioned.
        Commissioning => ("commissioning", "Commissioning"),
        /// Operating with reduced capability for maintenance.
        UnderMaintenance => ("under_maintenance", "Under maintenance"),
        /// Under construction.
        UnderConstruction => ("under_construction", "Under construction"),
        /// No longer in service.
        Decommissioned => ("decommissioned", "Decommissioned"),
    }
}

/// Static definition of a facility.
#[derive(Debug)]
pub struct FacilitySpec {
    /// Facility identifier, e.g. `FAC-01`.
    pub code: &'static str,
    /// Facility name.
    pub name: &'static str,
    /// Kind of facility.
    pub kind: FacilityKind,
    /// Letter code of the assigned department.
    pub department_code: &'static str,
    /// Campus zone.
    pub campus_zone: &'static str,
    /// Gross floor area in square metres.
    pub gross_floor_area_m2: u32,
    /// Year the facility entered service.
    pub commissioned_year: u16,
    /// Initial operating status.
    pub status: OperatingStatus,
    /// Short description.
    pub description: &'static str,
}

macro_rules! facility {
    ($code:literal, $name:literal, $kind:ident, $dept:literal, $zone:literal, $area:literal,
     $year:literal, $status:ident, $desc:literal) => {
        FacilitySpec {
            code: $code,
            name: $name,
            kind: FacilityKind::$kind,
            department_code: $dept,
            campus_zone: $zone,
            gross_floor_area_m2: $area,
            commissioned_year: $year,
            status: OperatingStatus::$status,
            description: $desc,
        }
    };
}

/// The twenty facilities from the specification.
pub static FACILITIES: [FacilitySpec; 20] = [
    facility!(
        "FAC-01",
        "Main Headquarters",
        Headquarters,
        "J",
        "Central Campus",
        42_000,
        1998,
        Operational,
        "Seat of the Board and the Executive Leadership Team."
    ),
    facility!(
        "FAC-02",
        "Executive Administration Building",
        Administration,
        "J",
        "Central Campus",
        18_500,
        2004,
        Operational,
        "Corporate services, the Board secretariat and administration."
    ),
    facility!(
        "FAC-03",
        "Rocket Manufacturing Complex",
        Manufacturing,
        "H",
        "Industrial Zone",
        96_000,
        2006,
        Operational,
        "Stage and motor production lines."
    ),
    facility!(
        "FAC-04",
        "Satellite Manufacturing Complex",
        Manufacturing,
        "H",
        "Industrial Zone",
        54_000,
        2009,
        Operational,
        "Satellite bus and payload production."
    ),
    facility!(
        "FAC-05",
        "Spacecraft Integration Facility",
        Integration,
        "D",
        "Industrial Zone",
        38_000,
        2014,
        Operational,
        "Clean-room integration of spacecraft and modules."
    ),
    facility!(
        "FAC-06",
        "Propulsion Research Centre",
        Research,
        "F",
        "Research Park",
        26_000,
        2003,
        Operational,
        "Propulsion research, test cells and combustion laboratories."
    ),
    facility!(
        "FAC-07",
        "Materials Research Laboratory",
        Laboratory,
        "F",
        "Research Park",
        9_800,
        2011,
        Operational,
        "Composites, alloys and high-temperature materials research."
    ),
    facility!(
        "FAC-08",
        "Aerodynamics Research Centre",
        Research,
        "A",
        "Research Park",
        21_000,
        2001,
        UnderMaintenance,
        "Wind tunnels and computational aerodynamics."
    ),
    facility!(
        "FAC-09",
        "Avionics Laboratory",
        Laboratory,
        "A",
        "Research Park",
        7_200,
        2012,
        Operational,
        "Flight computer, harness and hardware-in-the-loop laboratories."
    ),
    facility!(
        "FAC-10",
        "Robotics Development Centre",
        Research,
        "F",
        "Research Park",
        11_500,
        2018,
        Operational,
        "Rover, manipulator and autonomy development."
    ),
    facility!(
        "FAC-11",
        "Mission Control Centre",
        Operations,
        "G",
        "Operations Zone",
        15_000,
        2005,
        Operational,
        "Flight control rooms and mission support areas."
    ),
    facility!(
        "FAC-12",
        "Satellite Control Centre",
        Operations,
        "G",
        "Operations Zone",
        12_000,
        2008,
        Operational,
        "Satellite fleet monitoring and commanding."
    ),
    facility!(
        "FAC-13",
        "Deep-Space Communication Centre",
        Operations,
        "G",
        "Remote Antenna Site",
        6_400,
        2013,
        Operational,
        "Large-aperture antennas for deep-space links."
    ),
    facility!(
        "FAC-14",
        "Scientific Research Campus",
        Research,
        "E",
        "Research Park",
        33_000,
        2007,
        Operational,
        "Science departments, instrument laboratories and data analysis."
    ),
    facility!(
        "FAC-15",
        "Data Centre",
        Digital,
        "K",
        "Operations Zone",
        8_800,
        2016,
        Operational,
        "Enterprise, engineering and science computing."
    ),
    facility!(
        "FAC-16",
        "Testing Facilities",
        Testing,
        "B",
        "Test Range",
        48_000,
        2002,
        Operational,
        "Static-fire stands, vibration, acoustic and thermal-vacuum test facilities."
    ),
    facility!(
        "FAC-17",
        "Employee Campus",
        Campus,
        "L",
        "Central Campus",
        64_000,
        1999,
        Operational,
        "Housing, canteens, medical centre and amenities."
    ),
    facility!(
        "FAC-18",
        "Logistics and Warehouse Complex",
        Logistics,
        "J",
        "Industrial Zone",
        72_000,
        2010,
        Operational,
        "Central stores, bonded warehouses and transport."
    ),
    facility!(
        "FAC-19",
        "Training and Simulation Centre",
        Training,
        "G",
        "Operations Zone",
        13_500,
        2019,
        Commissioning,
        "Mission simulators and astronaut and controller training."
    ),
    facility!(
        "FAC-20",
        "Launch Infrastructure",
        Launch,
        "L",
        "Coastal Launch Complex",
        120_000,
        2000,
        Operational,
        "Launch pads, vehicle assembly buildings and propellant farms."
    ),
];

/// Looks up a facility by code.
pub fn facility(code: &str) -> Option<&'static FacilitySpec> {
    FACILITIES.iter().find(|f| f.code == code)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::structure;

    #[test]
    fn twenty_facilities_with_valid_departments() {
        assert_eq!(FACILITIES.len(), 20);
        for (i, f) in FACILITIES.iter().enumerate() {
            assert_eq!(f.code, format!("FAC-{:02}", i + 1));
            assert!(
                structure::department(f.department_code).is_some(),
                "{} references unknown department",
                f.code
            );
            assert!(f.gross_floor_area_m2 > 0);
        }
        assert_eq!(facility("FAC-11").unwrap().kind, FacilityKind::Operations);
        assert!(facility("FAC-99").is_none());
    }
}
