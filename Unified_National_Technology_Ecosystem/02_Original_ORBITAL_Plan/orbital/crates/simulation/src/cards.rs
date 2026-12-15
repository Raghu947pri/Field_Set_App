//! Model cards for the framework's own numerical methods.

use crate::model_card::{CERTIFICATION_NOTICE, ModelCard, QuantitySpec, ValidationStatus};

/// Model cards for the integrators provided by this crate.
pub fn model_cards() -> Vec<ModelCard> {
    vec![
        ModelCard {
            id: "numerics.rk4",
            name: "Classical Runge-Kutta (RK4) integrator",
            version: "1.0.0",
            domain: "Numerical integration",
            summary: "Fixed-step fourth-order Runge-Kutta integration of first-order ODE systems, reporting the state at requested output times.",
            inputs: vec![
                QuantitySpec::new("t0", "t0", "s", "Initial time."),
                QuantitySpec::new("y0", "y0", "state units", "Initial state vector."),
                QuantitySpec::new(
                    "output_times",
                    "t_k",
                    "s",
                    "Strictly increasing output times.",
                ),
                QuantitySpec::new(
                    "max_step",
                    "h",
                    "s",
                    "Maximum step; each output interval is split into equal steps no longer than this.",
                ),
            ],
            outputs: vec![QuantitySpec::new(
                "states",
                "y(t_k)",
                "state units",
                "State at each output time.",
            )],
            assumptions: vec![
                "The right-hand side is smooth (at least four times continuously differentiable) over the interval.",
            ],
            mathematical_model: "dy/dt = f(t, y); y_{n+1} = y_n + h/6 (k1 + 2k2 + 2k3 + k4).",
            numerical_method: "Explicit four-stage Runge-Kutta, fixed step.",
            error_estimate: "Global error O(h^4); no internal error estimate. The test suite measures an observed order between 3.8 and 4.2.",
            validation_status: ValidationStatus::VerifiedAnalytic,
            validation_evidence: vec![
                "integrators::tests::rk4_exponential_decay (error < 1e-10 against e^-t)",
                "integrators::tests::rk4_order_of_convergence_is_four",
            ],
            limitations: vec![
                "No error control: accuracy depends entirely on the chosen step.",
                "Unsuitable for stiff problems.",
            ],
            references: vec![
                "Butcher, J. C., Numerical Methods for Ordinary Differential Equations, Wiley.",
            ],
            certification_notice: CERTIFICATION_NOTICE,
        },
        ModelCard {
            id: "numerics.dopri45",
            name: "Dormand-Prince 5(4) adaptive integrator",
            version: "1.0.0",
            domain: "Numerical integration",
            summary: "Adaptive-step embedded Runge-Kutta 5(4) integration with error control, first-same-as-last stage reuse and exact landing on output times.",
            inputs: vec![
                QuantitySpec::new("rel_tol", "rtol", "1", "Relative tolerance.")
                    .with_range(1e-14, 1.0),
                QuantitySpec::new("abs_tol", "atol", "state units", "Absolute tolerance."),
                QuantitySpec::new(
                    "output_times",
                    "t_k",
                    "s",
                    "Strictly increasing output times.",
                ),
            ],
            outputs: vec![
                QuantitySpec::new(
                    "states",
                    "y(t_k)",
                    "state units",
                    "State at each output time.",
                ),
                QuantitySpec::new(
                    "stats",
                    "-",
                    "1",
                    "Accepted and rejected steps, function evaluations.",
                ),
            ],
            assumptions: vec!["The right-hand side is smooth; the problem is non-stiff."],
            mathematical_model: "dy/dt = f(t, y); fifth-order solution propagated, fourth-order embedded solution used for the local error estimate.",
            numerical_method: "Dormand-Prince RK5(4)7M with step-size control h_new = h * clamp(0.9 err^(-1/5), 0.2, 5) and Hairer's initial-step heuristic.",
            error_estimate: "Local error per step kept below abs_tol + rel_tol * |y| in the RMS norm; global error typically a small multiple of the tolerance times the number of steps.",
            validation_status: ValidationStatus::VerifiedAnalytic,
            validation_evidence: vec![
                "integrators::tests::dopri45_matches_analytic_solutions (decay and ten oscillator periods)",
                "integrators::tests::dopri45_error_shrinks_with_tolerance",
                "integrators::tests::blow_up_is_reported_not_returned",
            ],
            limitations: vec![
                "Inefficient or failing on stiff problems.",
                "Output times are hit by shortening steps rather than dense output.",
            ],
            references: vec![
                "Dormand, J. R. & Prince, P. J. (1980), A family of embedded Runge-Kutta formulae, J. Comput. Appl. Math. 6(1).",
                "Hairer, E., Norsett, S. P. & Wanner, G., Solving Ordinary Differential Equations I, Springer, section II.4.",
            ],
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
