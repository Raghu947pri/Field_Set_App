//! # orbital-propulsion
//!
//! Educational propulsion and launch-vehicle performance models:
//!
//! * [`rocket_equation`] — the Tsiolkovsky rocket equation and its inverse;
//! * [`kinds`] — liquid, solid, cryogenic and electric propulsion with
//!   indicative performance ranges;
//! * [`staging`] — serial-staging analysis of a launch vehicle (per-stage and
//!   total Δv, burn times, thrust-to-weight, mass fractions) and payload
//!   capacity for a required Δv;
//! * [`examples`] — two fictional ORBITAL launch vehicles used as defaults in
//!   the engineering dashboards.
//!
//! All Δv figures are **ideal vacuum** values: gravity, drag and steering
//! losses are not modelled. Reaching low Earth orbit typically requires an
//! ideal Δv of roughly 9.3–10 km/s once those losses are accounted for.
//!
//! **Not certified.** See [`orbital_simulation::CERTIFICATION_NOTICE`].

pub mod examples;
pub mod kinds;
pub mod rocket_equation;
pub mod staging;

mod cards;

pub use cards::model_cards;
pub use kinds::PropulsionKind;
pub use rocket_equation::{
    STANDARD_GRAVITY_M_S2, effective_exhaust_velocity_m_s, ideal_delta_v_m_s,
    propellant_for_delta_v_kg,
};
pub use staging::{
    Stage, StageReport, StagingReport, VehicleConfig, analyse_vehicle, max_payload_for_delta_v_kg,
};
