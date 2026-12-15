//! Technology readiness levels (TRL 1–9).
//!
//! Short descriptions follow the widely used nine-level scale (as in ISO
//! 16290:2013 and agency TRL handbooks), paraphrased.

/// Short description of a technology readiness level.
pub fn description(level: u8) -> Option<&'static str> {
    Some(match level {
        1 => "Basic principles observed and reported",
        2 => "Technology concept and application formulated",
        3 => "Analytical and experimental proof of concept",
        4 => "Component validated in a laboratory environment",
        5 => "Component validated in a relevant environment",
        6 => "System or subsystem demonstrated in a relevant environment",
        7 => "System prototype demonstrated in an operational (space) environment",
        8 => "Actual system completed and qualified through test and demonstration",
        9 => "Actual system proven through successful mission operations",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nine_levels() {
        assert!((1..=9).all(|l| description(l).is_some()));
        assert!(description(0).is_none() && description(10).is_none());
    }
}
