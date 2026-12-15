//! # orbital-governance
//!
//! Board-level governance of ORBITAL:
//!
//! * [`board`] — the board seats, their powers and responsibilities, and the
//!   three board committees;
//! * [`meetings`] — meeting lifecycle, agendas, attendance, minutes and action items;
//! * [`resolutions`] — resolution lifecycle, voting eligibility, quorum and tallying;
//! * [`declarations`] — conflict-of-interest declarations and recusal;
//! * [`decisions`] — the decision register: every decision has a record, a
//!   responsible person, a date, a status and supporting documentation.
//!
//! Governance model: the Board of Directors is non-executive. The Chairman and
//! CEO leads the organisation and reports to the Board, attending board
//! meetings ex officio without a vote.

pub mod board;
pub mod decisions;
pub mod declarations;
pub mod meetings;
pub mod resolutions;

pub use board::{BoardSeat, CommitteeSpec, SeatCharter};
pub use decisions::{DecisionBody, DecisionStatus, DocumentType};
pub use meetings::{MeetingBody, MeetingStatus};
pub use resolutions::{ResolutionStatus, Tally, VoteChoice};
