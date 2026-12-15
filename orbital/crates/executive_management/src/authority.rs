//! Delegation of authority.
//!
//! The Board delegates financial authority to the CEO, who sub-delegates to
//! the other executives. Each office has a limit in the reporting currency;
//! amounts above an office's limit escalate (office → CFO → CEO → Board) in the
//! approval engine. The limits below are the defaults loaded by the seed; the
//! live values are stored in the `authority_limits` table and can only be
//! changed by Board resolution.

use std::collections::BTreeMap;

use serde::Serialize;

use orbital_core::{Currency, DomainError, DomainResult, Money, text_enum};
use orbital_organisation::ExecutiveOffice;

text_enum! {
    /// A domain in which an office takes decisions.
    pub enum DecisionDomain {
        /// Organisation-wide strategy and major programmes.
        Strategic => ("strategic", "Strategic"),
        /// Day-to-day operations and resource allocation.
        Operational => ("operational", "Operational"),
        /// Technical engineering direction.
        Technical => ("technical", "Technical"),
        /// Scientific direction.
        Scientific => ("scientific", "Scientific"),
        /// Financial approvals within delegated limits.
        Financial => ("financial", "Financial"),
        /// Safety (independent; cannot be overridden by budget or schedule approvals).
        Safety => ("safety", "Safety"),
        /// Quality and verification.
        Quality => ("quality", "Quality"),
        /// Workforce.
        Workforce => ("workforce", "Workforce"),
        /// Procurement and supply chain.
        Procurement => ("procurement", "Procurement"),
        /// Legal and regulatory.
        Legal => ("legal", "Legal and regulatory"),
        /// International cooperation.
        International => ("international", "International"),
        /// Physical infrastructure.
        Infrastructure => ("infrastructure", "Infrastructure"),
        /// Information technology.
        Digital => ("digital", "Information technology"),
        /// Cybersecurity.
        Security => ("security", "Cybersecurity"),
        /// Data and artificial intelligence.
        Data => ("data", "Data and AI"),
        /// Mission operations.
        Missions => ("missions", "Mission operations"),
        /// Manufacturing and industrial production.
        Manufacturing => ("manufacturing", "Manufacturing"),
        /// Research and development.
        Research => ("research", "Research and development"),
    }
}

/// Decision domains of an office.
pub fn decision_domains(office: ExecutiveOffice) -> &'static [DecisionDomain] {
    use DecisionDomain as D;
    use ExecutiveOffice as O;
    match office {
        O::Ceo => &[D::Strategic, D::Operational, D::Financial],
        O::Coo => &[D::Operational],
        O::Cto => &[D::Technical],
        O::Cso => &[D::Scientific],
        O::Cfo => &[D::Financial],
        O::Crdo => &[D::Research],
        O::Cmoo => &[D::Missions],
        O::Cmio => &[D::Manufacturing],
        O::Cqso => &[D::Safety, D::Quality],
        O::Cio => &[D::Digital],
        O::Ciso => &[D::Security],
        O::Chro => &[D::Workforce],
        O::Cpsco => &[D::Procurement],
        O::Csbdo => &[D::Strategic],
        O::Clrao => &[D::Legal],
        O::Cico => &[D::International],
        O::Cifo => &[D::Infrastructure],
        O::Cdaio => &[D::Data],
    }
}

/// Default delegated budget authority in whole units of the reporting currency.
pub const fn default_limit_major(office: ExecutiveOffice) -> i64 {
    use ExecutiveOffice as O;
    match office {
        O::Ceo => 250_000_000,
        O::Cfo => 50_000_000,
        O::Coo => 25_000_000,
        O::Cto => 20_000_000,
        O::Cmio | O::Cifo => 15_000_000,
        O::Cso | O::Crdo | O::Cmoo | O::Cio | O::Cpsco => 10_000_000,
        O::Cqso | O::Ciso | O::Chro | O::Csbdo | O::Clrao | O::Cico | O::Cdaio => 5_000_000,
    }
}

/// The live delegation-of-authority matrix.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AuthorityMatrix {
    currency: Currency,
    limits: BTreeMap<ExecutiveOffice, Money>,
}

impl AuthorityMatrix {
    /// The default matrix in `currency`.
    pub fn defaults(currency: Currency) -> Self {
        let limits = ExecutiveOffice::ALL
            .iter()
            .map(|o| {
                let minor = default_limit_major(*o) * currency.minor_per_major();
                (*o, Money::new(minor, currency))
            })
            .collect();
        Self { currency, limits }
    }

    /// Builds a matrix from stored limits, validating completeness, currency,
    /// non-negativity and that no office exceeds the CEO.
    pub fn from_limits<I>(currency: Currency, limits: I) -> DomainResult<Self>
    where
        I: IntoIterator<Item = (ExecutiveOffice, Money)>,
    {
        let limits: BTreeMap<_, _> = limits.into_iter().collect();
        for office in ExecutiveOffice::ALL {
            let Some(limit) = limits.get(office) else {
                return Err(DomainError::invariant(format!(
                    "no delegated authority recorded for {}",
                    office.abbreviation()
                )));
            };
            if limit.currency() != currency {
                return Err(DomainError::invariant(
                    "authority limits must use the reporting currency",
                ));
            }
            if limit.is_negative() {
                return Err(DomainError::invariant(
                    "authority limits cannot be negative",
                ));
            }
        }
        let ceo = limits[&ExecutiveOffice::Ceo];
        if let Some((office, _)) = limits.iter().find(|(_, l)| l.minor() > ceo.minor()) {
            return Err(DomainError::invariant(format!(
                "{} cannot have more delegated authority than the CEO",
                office.abbreviation()
            )));
        }
        Ok(Self { currency, limits })
    }

    /// Reporting currency.
    pub fn currency(&self) -> Currency {
        self.currency
    }

    /// The limit of an office.
    pub fn limit(&self, office: ExecutiveOffice) -> Money {
        self.limits
            .get(&office)
            .copied()
            .unwrap_or(Money::zero(self.currency))
    }

    /// Whether `amount` is within the office's delegated authority.
    pub fn within(&self, office: ExecutiveOffice, amount: Money) -> bool {
        amount.currency() == self.currency && amount.minor() <= self.limit(office).minor()
    }

    /// All limits, ordered by office.
    pub fn iter(&self) -> impl Iterator<Item = (ExecutiveOffice, Money)> + '_ {
        self.limits.iter().map(|(o, m)| (*o, *m))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_are_complete_and_ceo_is_highest() {
        let m = AuthorityMatrix::defaults(Currency::USD);
        assert_eq!(m.iter().count(), 18);
        let ceo = m.limit(ExecutiveOffice::Ceo);
        assert!(m.iter().all(|(_, l)| l.minor() <= ceo.minor()));
        assert_eq!(m.limit(ExecutiveOffice::Cfo).to_major_f64(), 50_000_000.0);
        let rebuilt = AuthorityMatrix::from_limits(Currency::USD, m.iter()).unwrap();
        assert_eq!(rebuilt, m);
    }

    #[test]
    fn within_limits() {
        let m = AuthorityMatrix::defaults(Currency::USD);
        let ten_m = Money::from_major(10_000_000, Currency::USD).unwrap();
        assert!(m.within(ExecutiveOffice::Cso, ten_m));
        assert!(!m.within(ExecutiveOffice::Chro, ten_m));
        assert!(!m.within(ExecutiveOffice::Ceo, Money::new(1, Currency::EUR)));
    }

    #[test]
    fn invalid_matrices_are_rejected() {
        let m = AuthorityMatrix::defaults(Currency::USD);
        let missing: Vec<_> = m.iter().skip(1).collect();
        assert!(AuthorityMatrix::from_limits(Currency::USD, missing).is_err());
        let mut above_ceo: Vec<_> = m.iter().collect();
        above_ceo[4].1 = Money::from_major(900_000_000, Currency::USD).unwrap();
        assert!(AuthorityMatrix::from_limits(Currency::USD, above_ceo).is_err());
        let wrong_currency: Vec<_> = m
            .iter()
            .map(|(o, l)| (o, Money::new(l.minor(), Currency::EUR)))
            .collect();
        assert!(AuthorityMatrix::from_limits(Currency::USD, wrong_currency).is_err());
    }

    #[test]
    fn every_office_has_a_domain() {
        for office in ExecutiveOffice::ALL {
            assert!(!decision_domains(*office).is_empty());
        }
        assert!(decision_domains(ExecutiveOffice::Cqso).contains(&DecisionDomain::Safety));
    }
}
