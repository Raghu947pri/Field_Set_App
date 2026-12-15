//! Resolutions, voting and quorum.
//!
//! Voting rules (the board charter implemented by ORBITAL):
//!
//! 1. Only active, voting board members may vote, once per resolution, while the
//!    resolution is open.
//! 2. A member with an open or managed conflict-of-interest declaration linked
//!    to the resolution is **recused**: they cannot vote and are excluded from
//!    the eligible count.
//! 3. Quorum is a majority of eligible members: `floor(eligible / 2) + 1`
//!    ballots (abstentions count towards quorum).
//! 4. A resolution passes when quorum is met and votes *for* exceed votes
//!    *against*; a tie fails (the Chair has no casting vote). Without quorum the
//!    resolution lapses.

use serde::Serialize;

use orbital_core::validate::{long_text, short_text};
use orbital_core::{DomainError, DomainResult, text_enum};

text_enum! {
    /// Resolution lifecycle status.
    pub enum ResolutionStatus {
        /// Being drafted.
        Draft => ("draft", "Draft"),
        /// Open for voting.
        Open => ("open", "Open for voting"),
        /// Carried.
        Passed => ("passed", "Passed"),
        /// Defeated.
        Rejected => ("rejected", "Rejected"),
        /// Closed without quorum.
        Lapsed => ("lapsed", "Lapsed (no quorum)"),
        /// Withdrawn before voting closed.
        Withdrawn => ("withdrawn", "Withdrawn"),
    }
}

impl ResolutionStatus {
    /// Whether the status is final.
    pub const fn is_final(self) -> bool {
        matches!(
            self,
            ResolutionStatus::Passed
                | ResolutionStatus::Rejected
                | ResolutionStatus::Lapsed
                | ResolutionStatus::Withdrawn
        )
    }
}

text_enum! {
    /// A ballot choice.
    pub enum VoteChoice {
        /// In favour.
        For => ("for", "For"),
        /// Against.
        Against => ("against", "Against"),
        /// Abstain (counts towards quorum only).
        Abstain => ("abstain", "Abstain"),
    }
}

/// Number of ballots needed for quorum: a majority of eligible members.
pub const fn quorum_for(eligible: u32) -> u32 {
    eligible / 2 + 1
}

/// Vote counts for a resolution.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Tally {
    /// Votes in favour.
    pub votes_for: u32,
    /// Votes against.
    pub votes_against: u32,
    /// Abstentions.
    pub abstentions: u32,
    /// Members eligible to vote (voting members minus recused members).
    pub eligible: u32,
}

impl Tally {
    /// Counts ballots for `eligible` voters.
    pub fn count<I: IntoIterator<Item = VoteChoice>>(eligible: u32, ballots: I) -> Self {
        ballots.into_iter().fold(
            Tally {
                eligible,
                ..Tally::default()
            },
            |mut t, choice| {
                match choice {
                    VoteChoice::For => t.votes_for += 1,
                    VoteChoice::Against => t.votes_against += 1,
                    VoteChoice::Abstain => t.abstentions += 1,
                }
                t
            },
        )
    }

    /// Ballots cast.
    pub const fn cast(&self) -> u32 {
        self.votes_for + self.votes_against + self.abstentions
    }

    /// Ballots required for quorum.
    pub const fn quorum(&self) -> u32 {
        quorum_for(self.eligible)
    }

    /// Whether quorum has been reached.
    pub const fn quorum_met(&self) -> bool {
        self.cast() >= self.quorum()
    }

    /// The outcome if voting closed now.
    pub const fn outcome(&self) -> ResolutionStatus {
        if !self.quorum_met() {
            ResolutionStatus::Lapsed
        } else if self.votes_for > self.votes_against {
            ResolutionStatus::Passed
        } else {
            ResolutionStatus::Rejected
        }
    }
}

/// Facts needed to decide whether a member may cast a ballot.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BallotContext {
    /// Current resolution status.
    pub status: ResolutionStatus,
    /// Whether the member holds a voting seat and has not departed.
    pub member_is_active_voter: bool,
    /// Whether the member is recused by a conflict-of-interest declaration.
    pub member_is_recused: bool,
    /// Whether the member has already voted.
    pub already_voted: bool,
}

/// Checks whether a ballot may be cast.
pub fn check_ballot(ctx: BallotContext) -> DomainResult<()> {
    if ctx.status != ResolutionStatus::Open {
        return Err(DomainError::conflict(format!(
            "voting is not open (resolution is {})",
            ctx.status.label()
        )));
    }
    if !ctx.member_is_active_voter {
        return Err(DomainError::forbidden(
            "only active voting board members may vote",
        ));
    }
    if ctx.member_is_recused {
        return Err(DomainError::forbidden(
            "the member has declared a conflict of interest and is recused from this resolution",
        ));
    }
    if ctx.already_voted {
        return Err(DomainError::conflict(
            "the member has already voted on this resolution",
        ));
    }
    Ok(())
}

/// Checks that a draft resolution can be opened for voting.
pub fn check_open(status: ResolutionStatus, eligible: u32) -> DomainResult<()> {
    if status != ResolutionStatus::Draft {
        return Err(DomainError::conflict(
            "only draft resolutions can be opened for voting",
        ));
    }
    if eligible == 0 {
        return Err(DomainError::invariant(
            "no board members are eligible to vote",
        ));
    }
    Ok(())
}

/// Closes voting and returns the final status.
pub fn close(status: ResolutionStatus, tally: &Tally) -> DomainResult<ResolutionStatus> {
    if status != ResolutionStatus::Open {
        return Err(DomainError::conflict("only open resolutions can be closed"));
    }
    Ok(tally.outcome())
}

/// Checks that a resolution can be withdrawn.
pub fn check_withdraw(status: ResolutionStatus) -> DomainResult<()> {
    if status.is_final() {
        Err(DomainError::conflict(
            "a decided resolution cannot be withdrawn",
        ))
    } else {
        Ok(())
    }
}

/// Validates resolution title and text.
pub fn validate_text(title: &str, text: &str) -> DomainResult<(String, String)> {
    Ok((
        short_text("title", title, 200)?,
        long_text("resolution text", text, 8000)?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use VoteChoice::*;

    #[test]
    fn quorum_is_a_majority_of_eligible_members() {
        assert_eq!(quorum_for(8), 5);
        assert_eq!(quorum_for(7), 4);
        assert_eq!(quorum_for(1), 1);
    }

    #[test]
    fn outcomes() {
        assert_eq!(
            Tally::count(8, [For, For, For, Against, Abstain]).outcome(),
            ResolutionStatus::Passed
        );
        assert_eq!(
            Tally::count(8, [For, For, Against, Against, Abstain]).outcome(),
            ResolutionStatus::Rejected,
            "tie fails"
        );
        assert_eq!(
            Tally::count(8, [For, For, For, For]).outcome(),
            ResolutionStatus::Lapsed,
            "4 of 8 is not quorum"
        );
        assert_eq!(
            Tally::count(8, [Abstain; 5]).outcome(),
            ResolutionStatus::Rejected
        );
    }

    #[test]
    fn recusal_shrinks_the_eligible_pool() {
        // Eight members, one recused: seven eligible, quorum four.
        let t = Tally::count(7, [For, For, For, Against]);
        assert!(t.quorum_met());
        assert_eq!(t.outcome(), ResolutionStatus::Passed);
    }

    #[test]
    fn ballot_rules() {
        let ok = BallotContext {
            status: ResolutionStatus::Open,
            member_is_active_voter: true,
            member_is_recused: false,
            already_voted: false,
        };
        assert!(check_ballot(ok).is_ok());
        assert!(
            check_ballot(BallotContext {
                status: ResolutionStatus::Draft,
                ..ok
            })
            .is_err()
        );
        assert!(matches!(
            check_ballot(BallotContext {
                member_is_recused: true,
                ..ok
            }),
            Err(DomainError::Forbidden(_))
        ));
        assert!(
            check_ballot(BallotContext {
                already_voted: true,
                ..ok
            })
            .is_err()
        );
        assert!(
            check_ballot(BallotContext {
                member_is_active_voter: false,
                ..ok
            })
            .is_err()
        );
    }

    #[test]
    fn lifecycle() {
        assert!(check_open(ResolutionStatus::Draft, 8).is_ok());
        assert!(check_open(ResolutionStatus::Draft, 0).is_err());
        assert!(check_open(ResolutionStatus::Open, 8).is_err());
        let tally = Tally::count(8, [For; 6]);
        assert_eq!(
            close(ResolutionStatus::Open, &tally).unwrap(),
            ResolutionStatus::Passed
        );
        assert!(close(ResolutionStatus::Passed, &tally).is_err());
        assert!(check_withdraw(ResolutionStatus::Open).is_ok());
        assert!(check_withdraw(ResolutionStatus::Passed).is_err());
    }
}
