//! Model cards for the propulsion models.

use orbital_simulation::{CERTIFICATION_NOTICE, ModelCard, QuantitySpec, ValidationStatus};

const SUTTON: &str = "Sutton, G. P. & Biblarz, O., Rocket Propulsion Elements, Wiley.";
const CURTIS: &str = "Curtis, H. D., Orbital Mechanics for Engineering Students, chapter 11 (rocket vehicle dynamics).";

/// Model cards for every model in this crate.
pub fn model_cards() -> Vec<ModelCard> {
    vec![
        ModelCard {
            id: "propulsion.rocket_equation",
            name: "Tsiolkovsky rocket equation",
            version: "1.0.0",
            domain: "Propulsion",
            summary: "Ideal velocity change from specific impulse and mass ratio, and the propellant needed for a given velocity change.",
            inputs: vec![
                QuantitySpec::new("specific_impulse_s", "Isp", "s", "Specific impulse.")
                    .with_range(1.0, 10_000.0),
                QuantitySpec::new("initial_mass_kg", "m0", "kg", "Mass before the burn."),
                QuantitySpec::new("final_mass_kg", "mf", "kg", "Mass after the burn."),
            ],
            outputs: vec![QuantitySpec::new(
                "delta_v_m_s",
                "Δv",
                "m/s",
                "Ideal velocity change.",
            )],
            assumptions: vec![
                "Constant exhaust velocity.",
                "No external forces (gravity, drag) during the burn.",
            ],
            mathematical_model: "Δv = Isp g0 ln(m0/mf), g0 = 9.80665 m/s²; m_p = mf (exp(Δv/(Isp g0)) − 1).",
            numerical_method: "Closed-form evaluation.",
            error_estimate: "Exact within the model.",
            validation_status: ValidationStatus::VerifiedAnalytic,
            validation_evidence: vec![
                "rocket_equation::tests::closed_form_values",
                "rocket_equation::tests::inverse_round_trip (property test)",
            ],
            limitations: vec!["Ignores gravity and drag losses and thrust-vector steering losses."],
            references: vec![SUTTON, CURTIS],
            certification_notice: CERTIFICATION_NOTICE,
        },
        ModelCard {
            id: "propulsion.staging_analysis",
            name: "Serial staging analysis",
            version: "1.0.0",
            domain: "Launch vehicles",
            summary: "Per-stage and total ideal Δv, burn times, thrust-to-weight ratios and mass fractions of a multi-stage launch vehicle.",
            inputs: vec![
                QuantitySpec::new("stages[].dry_mass_kg", "m_s", "kg", "Stage dry mass."),
                QuantitySpec::new(
                    "stages[].propellant_mass_kg",
                    "m_p",
                    "kg",
                    "Stage propellant mass.",
                ),
                QuantitySpec::new(
                    "stages[].specific_impulse_vac_s",
                    "Isp",
                    "s",
                    "Stage vacuum specific impulse.",
                )
                .with_range(100.0, 10_000.0),
                QuantitySpec::new("stages[].thrust_vac_n", "F", "N", "Stage vacuum thrust."),
                QuantitySpec::new("payload_mass_kg", "m_pl", "kg", "Payload mass."),
            ],
            outputs: vec![
                QuantitySpec::new("total_delta_v_m_s", "Δv", "m/s", "Sum of stage Δv."),
                QuantitySpec::new("stages[].burn_time_s", "t_b", "s", "Stage burn time."),
                QuantitySpec::new(
                    "stages[].thrust_to_weight_at_ignition",
                    "T/W",
                    "1",
                    "Thrust-to-weight at ignition.",
                ),
                QuantitySpec::new(
                    "payload_fraction",
                    "λ",
                    "1",
                    "Payload ÷ gross lift-off mass.",
                ),
            ],
            assumptions: vec![
                "Serial staging: stages burn in sequence and are jettisoned at burnout.",
                "Vacuum specific impulse throughout (no sea-level performance correction).",
                "Constant thrust and mass flow per stage.",
            ],
            mathematical_model: "Δv_k = Isp_k g0 ln(m0_k / mf_k) with m0_k = payload + Σ_{j≥k}(m_s,j + m_p,j); t_b = m_p Isp g0 / F; T/W = F / (m0 g0).",
            numerical_method: "Closed-form evaluation per stage.",
            error_estimate: "Exact within the model; ideal Δv overstates achievable performance by the 1.5-2 km/s of gravity, drag and steering losses typical of an ascent to low Earth orbit.",
            validation_status: ValidationStatus::VerifiedAnalytic,
            validation_evidence: vec![
                "staging::tests::single_stage_equals_rocket_equation",
                "staging::tests::example_vehicles_match_independent_calculation",
                "staging::tests::more_payload_means_less_delta_v (property test)",
            ],
            limitations: vec![
                "No trajectory, atmosphere or losses.",
                "Parallel staging (boosters) is not modelled.",
            ],
            references: vec![SUTTON, CURTIS],
            certification_notice: CERTIFICATION_NOTICE,
        },
        ModelCard {
            id: "propulsion.payload_capacity",
            name: "Payload capacity for a required Δv",
            version: "1.0.0",
            domain: "Launch vehicles",
            summary: "Largest payload a vehicle can carry while still achieving a required ideal Δv.",
            inputs: vec![
                QuantitySpec::new(
                    "vehicle",
                    "-",
                    "-",
                    "Vehicle configuration (as for the staging analysis).",
                ),
                QuantitySpec::new(
                    "required_delta_v_m_s",
                    "Δv_req",
                    "m/s",
                    "Required ideal Δv including mission losses.",
                )
                .with_range(1.0, 20_000.0),
            ],
            outputs: vec![QuantitySpec::new(
                "payload_mass_kg",
                "m_pl",
                "kg",
                "Maximum payload.",
            )],
            assumptions: vec![
                "As for the staging analysis; total Δv decreases monotonically with payload mass.",
            ],
            mathematical_model: "Find the largest m_pl with Σ Δv_k(m_pl) ≥ Δv_req.",
            numerical_method: "Bracket expansion by doubling, then bisection to 1e-6 kg.",
            error_estimate: "Payload within 1e-6 kg of the model solution; the resulting Δv matches the requirement to 1e-3 m/s in tests.",
            validation_status: ValidationStatus::VerifiedAnalytic,
            validation_evidence: vec!["staging::tests::payload_capacity_bisection_is_consistent"],
            limitations: vec![
                "Only as meaningful as the chosen Δv requirement, which must include losses for the target orbit.",
            ],
            references: vec![SUTTON],
            certification_notice: CERTIFICATION_NOTICE,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cards_are_complete() {
        for card in model_cards() {
            assert!(
                card.is_complete(),
                "{}: {:?}",
                card.id,
                card.completeness_issues()
            );
        }
    }
}
