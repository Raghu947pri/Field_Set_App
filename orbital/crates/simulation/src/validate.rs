//! Input validation helpers that turn bad values into [`SimulationError::InvalidInput`].

use nalgebra::Vector3;

use crate::error::{SimResult, SimulationError};

/// Returns `value` if it is finite (not NaN or infinite).
pub fn finite(parameter: &'static str, value: f64) -> SimResult<f64> {
    if value.is_finite() {
        Ok(value)
    } else {
        Err(SimulationError::invalid(
            parameter,
            format!("must be a finite number, got {value}"),
        ))
    }
}

/// Returns `value` if it is finite and strictly positive.
pub fn positive(parameter: &'static str, value: f64) -> SimResult<f64> {
    finite(parameter, value)?;
    if value > 0.0 {
        Ok(value)
    } else {
        Err(SimulationError::invalid(
            parameter,
            format!("must be strictly positive, got {value}"),
        ))
    }
}

/// Returns `value` if it is finite and not negative.
pub fn non_negative(parameter: &'static str, value: f64) -> SimResult<f64> {
    finite(parameter, value)?;
    if value >= 0.0 {
        Ok(value)
    } else {
        Err(SimulationError::invalid(
            parameter,
            format!("must not be negative, got {value}"),
        ))
    }
}

/// Returns `value` if it is finite and inside the closed interval `[min, max]`.
pub fn in_range(parameter: &'static str, value: f64, min: f64, max: f64) -> SimResult<f64> {
    finite(parameter, value)?;
    if (min..=max).contains(&value) {
        Ok(value)
    } else {
        Err(SimulationError::invalid(
            parameter,
            format!("must lie in [{min}, {max}], got {value}"),
        ))
    }
}

/// Checks that every component of a 3-vector is finite.
pub fn finite_vector3(parameter: &'static str, value: &Vector3<f64>) -> SimResult<()> {
    if value.iter().all(|c| c.is_finite()) {
        Ok(())
    } else {
        Err(SimulationError::invalid(
            parameter,
            "all components must be finite numbers",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_finite_and_out_of_range_values() {
        assert!(finite("x", f64::NAN).is_err());
        assert!(finite("x", f64::INFINITY).is_err());
        assert!(positive("x", 0.0).is_err());
        assert!(positive("x", -1.0).is_err());
        assert_eq!(positive("x", 2.0), Ok(2.0));
        assert!(non_negative("x", -1e-300).is_err());
        assert_eq!(non_negative("x", 0.0), Ok(0.0));
        assert!(in_range("x", 1.5, 0.0, 1.0).is_err());
        assert_eq!(in_range("x", 1.0, 0.0, 1.0), Ok(1.0));
        assert!(finite_vector3("v", &Vector3::new(0.0, f64::NAN, 1.0)).is_err());
        assert!(finite_vector3("v", &Vector3::new(0.0, 2.0, 1.0)).is_ok());
    }

    #[test]
    fn error_messages_name_the_parameter() {
        let err = positive("dry_mass_kg", -3.0).unwrap_err();
        assert!(err.to_string().contains("dry_mass_kg"));
    }
}
