//! # orbital-mechanics
//!
//! Educational orbital mechanics for ORBITAL mission planning:
//!
//! * [`bodies`] — gravitational and shape constants of Earth, the Moon and Mars;
//! * [`elements`] — classical Keplerian elements and Cartesian state vectors,
//!   with conversions in both directions;
//! * [`kepler`] — Kepler's equation and anomaly conversions;
//! * [`two_body`] — closed-form two-body relations and analytic propagation;
//! * [`transfers`] — Hohmann transfers;
//! * [`propagation`] — numerical propagation under two-body or two-body + J2
//!   gravity with RK4 or Dormand–Prince 5(4);
//! * [`frames`] — Julian dates, Greenwich mean sidereal time, inertial-to-
//!   Earth-fixed rotation, WGS-84 geodetic coordinates and ground tracks.
//!
//! **Conventions.** SI units throughout (m, s, kg, rad). The inertial frame is
//! a body-centred frame whose z-axis is the body's spin axis (for Earth this is
//! treated as the mean equator and equinox; precession, nutation and polar
//! motion are neglected). Only elliptic orbits (eccentricity < 1) are
//! supported; hyperbolic and parabolic trajectories are rejected with an error.
//!
//! **Not certified.** See [`orbital_simulation::CERTIFICATION_NOTICE`].

pub mod bodies;
pub mod elements;
pub mod frames;
pub mod kepler;
pub mod propagation;
pub mod transfers;
pub mod two_body;

mod cards;

pub use bodies::{CentralBody, EARTH, MARS, MOON};
pub use cards::model_cards;
pub use elements::{KeplerianElements, StateVector, elements_to_state, state_to_elements};
pub use frames::{GroundTrackPoint, ground_track};
pub use kepler::solve_kepler_elliptic;
pub use propagation::{
    ForceModel, IntegratorChoice, PropagationRequest, PropagationResult, TrajectorySample,
    propagate,
};
pub use transfers::{HohmannTransfer, hohmann_transfer};
pub use two_body::{
    circular_speed_m_s, orbital_period_s, propagate_kepler, specific_energy, vis_viva_speed_m_s,
};
