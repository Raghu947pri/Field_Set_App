//! Actor kinds and the human-in-the-loop rule (UADR-011).
//!
//! Inherited from ORBITAL's approval engine ("only human users decide; service accounts and AI
//! components may attach recommendations but can never approve or reject") and extended to every
//! division.

/// Who performs an action.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ActorKind {
    /// A person with an identity.
    Human,
    /// Operational automation such as the fab MES dispatcher or the AMHS vehicle assigner.
    Service,
    /// An AI-assisted operations component (`unte-ai`).
    Ai,
    /// A persona inside a simulation run.
    Simulated,
}

impl ActorKind {
    /// Every actor may attach a recommendation (AI recommendations carry an explanation and a
    /// model card).
    pub const fn may_recommend(self) -> bool {
        true
    }

    /// Whether the actor may execute operational automation within approved limits
    /// (dispatching, transport, alarms). AI components may not.
    pub const fn may_execute_within_limits(self) -> bool {
        !matches!(self, Self::Ai)
    }

    /// Whether the actor may approve, release, waive or decide go/no-go.
    ///
    /// Only humans decide in operations. A simulated persona decides only inside a simulation
    /// run, where the decision is recorded as simulated.
    pub const fn may_decide(self, in_simulation_run: bool) -> bool {
        match self {
            Self::Human => true,
            Self::Simulated => in_simulation_run,
            Self::Service | Self::Ai => false,
        }
    }
}
