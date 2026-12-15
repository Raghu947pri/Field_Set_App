//! Model cards: the mandatory documentation record for every ORBITAL simulation model.
//!
//! A model is not considered complete in ORBITAL unless it has defined inputs (with units),
//! assumptions, a mathematical model, a numerical method, an error estimate, a validation
//! status and the evidence for that status. [`ModelCard::completeness_issues`] checks this
//! mechanically and every crate's test suite runs it over its own cards.

use serde::{Deserialize, Serialize};

/// Statement attached to every model: ORBITAL models are educational, not certified.
pub const CERTIFICATION_NOTICE: &str = "Educational and research model. Not certified engineering \
software: results must not be used for flight, safety-critical or operational decisions without \
independent verification and validation.";

/// How thoroughly a model implementation has been checked.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ValidationStatus {
    /// No systematic verification has been performed yet.
    Unverified,
    /// Checked against closed-form solutions, identities and conservation laws.
    VerifiedAnalytic,
    /// Checked against published worked examples or reference data.
    VerifiedReference,
}

impl ValidationStatus {
    /// Short human-readable label.
    pub const fn label(self) -> &'static str {
        match self {
            Self::Unverified => "Unverified",
            Self::VerifiedAnalytic => "Verified (analytic)",
            Self::VerifiedReference => "Verified (reference cases)",
        }
    }

    /// Stable machine-readable code (matches the serde representation).
    pub const fn code(self) -> &'static str {
        match self {
            Self::Unverified => "unverified",
            Self::VerifiedAnalytic => "verified_analytic",
            Self::VerifiedReference => "verified_reference",
        }
    }

    /// One-sentence explanation of what the status means.
    pub const fn description(self) -> &'static str {
        match self {
            Self::Unverified => "The implementation has not yet been systematically verified.",
            Self::VerifiedAnalytic => {
                "Automated tests check the implementation against closed-form solutions, \
                 mathematical identities and conservation laws."
            }
            Self::VerifiedReference => {
                "Automated tests reproduce published worked examples or reference data, in \
                 addition to analytic checks."
            }
        }
    }
}

/// Description of one model input or output quantity.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct QuantitySpec {
    /// Parameter name as used in code (for example `semi_major_axis_m`).
    pub name: &'static str,
    /// Conventional mathematical symbol (for example `a`).
    pub symbol: &'static str,
    /// Unit of measure (`m`, `m/s`, `rad`, `kg`, `s`, `1` for dimensionless).
    pub unit: &'static str,
    /// Plain-language description.
    pub description: &'static str,
    /// Inclusive domain of validity, when one is enforced or recommended.
    pub valid_range: Option<(f64, f64)>,
}

impl QuantitySpec {
    /// Creates a quantity specification without a range.
    pub const fn new(
        name: &'static str,
        symbol: &'static str,
        unit: &'static str,
        description: &'static str,
    ) -> Self {
        Self {
            name,
            symbol,
            unit,
            description,
            valid_range: None,
        }
    }

    /// Returns a copy with an inclusive valid range.
    pub const fn with_range(mut self, min: f64, max: f64) -> Self {
        self.valid_range = Some((min, max));
        self
    }

    /// Whether `value` lies inside the valid range (always true when no range is declared).
    pub fn contains(&self, value: f64) -> bool {
        match self.valid_range {
            Some((min, max)) => (min..=max).contains(&value),
            None => value.is_finite(),
        }
    }
}

/// The documentation record that accompanies every ORBITAL model.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ModelCard {
    /// Stable identifier, lowercase dotted (for example `orbital.hohmann_transfer`).
    pub id: &'static str,
    /// Human-readable model name.
    pub name: &'static str,
    /// Semantic version of the model implementation.
    pub version: &'static str,
    /// Engineering or scientific domain.
    pub domain: &'static str,
    /// One-paragraph summary of what the model computes.
    pub summary: &'static str,
    /// Input quantities with units and validity ranges.
    pub inputs: Vec<QuantitySpec>,
    /// Output quantities with units.
    pub outputs: Vec<QuantitySpec>,
    /// Modelling assumptions.
    pub assumptions: Vec<&'static str>,
    /// Governing equations in plain text.
    pub mathematical_model: &'static str,
    /// Numerical method used to evaluate the model.
    pub numerical_method: &'static str,
    /// Statement of expected numerical and modelling error.
    pub error_estimate: &'static str,
    /// How thoroughly the implementation has been verified.
    pub validation_status: ValidationStatus,
    /// Tests and reference cases that support the validation status.
    pub validation_evidence: Vec<&'static str>,
    /// Known limitations and situations where the model must not be used.
    pub limitations: Vec<&'static str>,
    /// Literature references.
    pub references: Vec<&'static str>,
    /// The certification notice ([`CERTIFICATION_NOTICE`]).
    pub certification_notice: &'static str,
}

impl ModelCard {
    /// Lists every way in which the card falls short of ORBITAL's documentation standard.
    ///
    /// An empty list means the card is complete.
    pub fn completeness_issues(&self) -> Vec<String> {
        let mut issues = Vec::new();
        let id_ok = !self.id.is_empty()
            && self
                .id
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '_');
        if !id_ok {
            issues.push(format!(
                "id `{}` must be non-empty lowercase dotted text",
                self.id
            ));
        }
        let version_ok = self.version.split('.').count() == 3
            && self
                .version
                .split('.')
                .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()));
        if !version_ok {
            issues.push(format!(
                "version `{}` must be MAJOR.MINOR.PATCH",
                self.version
            ));
        }
        for (field, value) in [
            ("name", self.name),
            ("domain", self.domain),
            ("summary", self.summary),
            ("mathematical_model", self.mathematical_model),
            ("numerical_method", self.numerical_method),
            ("error_estimate", self.error_estimate),
        ] {
            if value.trim().is_empty() {
                issues.push(format!("{field} is empty"));
            }
        }
        if self.inputs.is_empty() {
            issues.push("no inputs documented".into());
        }
        if self.outputs.is_empty() {
            issues.push("no outputs documented".into());
        }
        for spec in self.inputs.iter().chain(&self.outputs) {
            if spec.name.is_empty() || spec.unit.is_empty() || spec.description.is_empty() {
                issues.push(format!(
                    "quantity `{}` lacks a name, unit or description",
                    spec.name
                ));
            }
            if let Some((min, max)) = spec.valid_range
                && !(min.is_finite() && max.is_finite() && min < max)
            {
                issues.push(format!("quantity `{}` has an invalid range", spec.name));
            }
        }
        if self.assumptions.is_empty() {
            issues.push("no assumptions documented".into());
        }
        if self.limitations.is_empty() {
            issues.push("no limitations documented".into());
        }
        if self.references.is_empty() {
            issues.push("no references documented".into());
        }
        if self.validation_status != ValidationStatus::Unverified
            && self.validation_evidence.is_empty()
        {
            issues.push("a verified status requires validation evidence".into());
        }
        if self.certification_notice != CERTIFICATION_NOTICE {
            issues.push("certification notice missing or altered".into());
        }
        issues
    }

    /// Whether the card meets ORBITAL's documentation standard.
    pub fn is_complete(&self) -> bool {
        self.completeness_issues().is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn minimal_card() -> ModelCard {
        ModelCard {
            id: "test.model",
            name: "Test model",
            version: "1.0.0",
            domain: "Testing",
            summary: "A model used in unit tests.",
            inputs: vec![QuantitySpec::new("x_m", "x", "m", "An input.").with_range(0.0, 1.0)],
            outputs: vec![QuantitySpec::new("y_m", "y", "m", "An output.")],
            assumptions: vec!["None."],
            mathematical_model: "y = x",
            numerical_method: "Direct evaluation.",
            error_estimate: "Exact.",
            validation_status: ValidationStatus::VerifiedAnalytic,
            validation_evidence: vec!["model_card::tests"],
            limitations: vec!["Toy model."],
            references: vec!["None."],
            certification_notice: CERTIFICATION_NOTICE,
        }
    }

    #[test]
    fn complete_card_has_no_issues() {
        assert!(
            minimal_card().is_complete(),
            "{:?}",
            minimal_card().completeness_issues()
        );
    }

    #[test]
    fn incomplete_card_is_reported() {
        let mut card = minimal_card();
        card.id = "Bad Id";
        card.version = "1.0";
        card.validation_evidence.clear();
        card.inputs[0].valid_range = Some((1.0, 0.0));
        let issues = card.completeness_issues();
        assert_eq!(issues.len(), 4, "{issues:?}");
    }

    #[test]
    fn quantity_range_check() {
        let spec = QuantitySpec::new("e", "e", "1", "Eccentricity").with_range(0.0, 0.99);
        assert!(spec.contains(0.5));
        assert!(!spec.contains(1.2));
        assert!(QuantitySpec::new("t", "t", "s", "time").contains(1e9));
    }

    #[test]
    fn status_codes_match_serde() {
        for status in [
            ValidationStatus::Unverified,
            ValidationStatus::VerifiedAnalytic,
            ValidationStatus::VerifiedReference,
        ] {
            let json = serde_json::to_string(&status).unwrap();
            assert_eq!(json, format!("\"{}\"", status.code()));
            assert!(!status.label().is_empty() && !status.description().is_empty());
        }
    }
}
