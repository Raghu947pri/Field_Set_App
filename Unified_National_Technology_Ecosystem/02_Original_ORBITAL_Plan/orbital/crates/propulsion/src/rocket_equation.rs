//! The Tsiolkovsky rocket equation.

use orbital_simulation::validate::{non_negative, positive};
use orbital_simulation::{SimResult, SimulationError};

/// Standard gravity g₀, m/s² (exact by definition).
pub const STANDARD_GRAVITY_M_S2: f64 = 9.806_65;

/// Effective exhaust velocity `v_e = Isp · g₀`, m/s.
pub fn effective_exhaust_velocity_m_s(specific_impulse_s: f64) -> SimResult<f64> {
    Ok(positive("specific_impulse_s", specific_impulse_s)? * STANDARD_GRAVITY_M_S2)
}

/// Ideal velocity change `Δv = Isp · g₀ · ln(m₀ / m_f)`, m/s.
pub fn ideal_delta_v_m_s(
    specific_impulse_s: f64,
    initial_mass_kg: f64,
    final_mass_kg: f64,
) -> SimResult<f64> {
    let ve = effective_exhaust_velocity_m_s(specific_impulse_s)?;
    let m0 = positive("initial_mass_kg", initial_mass_kg)?;
    let mf = positive("final_mass_kg", final_mass_kg)?;
    if mf > m0 {
        return Err(SimulationError::invalid(
            "final_mass_kg",
            "cannot exceed the initial mass",
        ));
    }
    Ok(ve * (m0 / mf).ln())
}

/// Propellant needed to give a final (burnout) mass `final_mass_kg` a velocity
/// change `delta_v_m_s`: `m_p = m_f (e^{Δv/v_e} − 1)`, kg.
pub fn propellant_for_delta_v_kg(
    specific_impulse_s: f64,
    final_mass_kg: f64,
    delta_v_m_s: f64,
) -> SimResult<f64> {
    let ve = effective_exhaust_velocity_m_s(specific_impulse_s)?;
    let mf = positive("final_mass_kg", final_mass_kg)?;
    let dv = non_negative("delta_v_m_s", delta_v_m_s)?;
    let propellant = mf * ((dv / ve).exp() - 1.0);
    if propellant.is_finite() {
        Ok(propellant)
    } else {
        Err(SimulationError::NonFinite {
            context: "propellant mass (Δv far beyond the exhaust velocity)",
        })
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    #[test]
    fn closed_form_values() {
        // Isp 300 s halving the mass: 300 × 9.80665 × ln 2 = 2 039.2355 m/s.
        assert!((ideal_delta_v_m_s(300.0, 1_000.0, 500.0).unwrap() - 2_039.235_539).abs() < 1e-5);
        assert_eq!(ideal_delta_v_m_s(300.0, 1_000.0, 1_000.0).unwrap(), 0.0);
        assert!(ideal_delta_v_m_s(300.0, 500.0, 1_000.0).is_err());
        assert!(ideal_delta_v_m_s(-1.0, 1_000.0, 500.0).is_err());
        assert!(propellant_for_delta_v_kg(300.0, 1.0, 1e9).is_err());
    }

    proptest! {
        #[test]
        fn inverse_round_trip(isp in 150.0f64..5_000.0, mf in 1.0f64..1e6, dv in 0.0f64..12_000.0) {
            let mp = propellant_for_delta_v_kg(isp, mf, dv).unwrap();
            let back = ideal_delta_v_m_s(isp, mf + mp, mf).unwrap();
            prop_assert!((back - dv).abs() < 1e-6 * dv.max(1.0));
        }
    }
}
