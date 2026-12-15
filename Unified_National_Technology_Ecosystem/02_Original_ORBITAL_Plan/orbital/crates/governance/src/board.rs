//! Board seats and committees.

use orbital_core::text_enum;

text_enum! {
    /// A seat on the Board of Directors.
    pub enum BoardSeat {
        /// Chairperson of the Board (non-executive).
        Chair => ("chair", "Chairperson of the Board"),
        /// Independent Director (two seats).
        IndependentDirector => ("independent_director", "Independent Director"),
        /// Scientific Advisory Representative.
        ScientificAdvisory => ("scientific_advisory", "Scientific Advisory Representative"),
        /// Industry Advisory Representative.
        IndustryAdvisory => ("industry_advisory", "Industry Advisory Representative"),
        /// Institutional Representative.
        Institutional => ("institutional", "Institutional Representative"),
        /// Audit and Risk Committee Chair.
        AuditRiskChair => ("audit_risk_chair", "Audit and Risk Committee Chair"),
        /// Technology and Innovation Committee Chair.
        TechnologyInnovationChair => ("technology_innovation_chair", "Technology and Innovation Committee Chair"),
    }
}

/// Powers and responsibilities attached to a board seat.
#[derive(Debug)]
pub struct SeatCharter {
    /// The seat.
    pub seat: BoardSeat,
    /// Maximum number of concurrent holders.
    pub max_holders: u8,
    /// Whether the seat must be held by an independent director.
    pub independent: bool,
    /// Whether the seat carries a vote on resolutions.
    pub voting: bool,
    /// Powers specific to the seat.
    pub powers: &'static [&'static str],
    /// Responsibilities specific to the seat.
    pub responsibilities: &'static [&'static str],
}

/// Powers held by every voting board member.
pub const COMMON_POWERS: &[&str] = &[
    "Vote on board resolutions",
    "Access organisational performance, financial reports and major programme progress",
    "Access safety reports, risk registers and executive performance",
    "Review strategic decisions and major investment proposals",
    "Require any executive to report to the Board",
];

/// Responsibilities shared by every board member.
pub const COMMON_RESPONSIBILITIES: &[&str] = &[
    "Act in the long-term interest of the organisation",
    "Declare any conflict of interest and recuse from affected decisions",
    "Hold the executive leadership accountable for performance and safety",
];

/// Charters of all seats, in [`BoardSeat::ALL`] order.
pub static SEAT_CHARTERS: [SeatCharter; 7] = [
    SeatCharter {
        seat: BoardSeat::Chair,
        max_holders: 1,
        independent: true,
        voting: true,
        powers: &[
            "Convene and preside over board meetings",
            "Approve board agendas and sign approved minutes",
            "Lead the annual performance review of the Chairman and CEO",
            "Chair the Nominations and Remuneration Committee",
        ],
        responsibilities: &[
            "Ensure the Board receives accurate, timely information",
            "Maintain the boundary between governance and executive management",
        ],
    },
    SeatCharter {
        seat: BoardSeat::IndependentDirector,
        max_holders: 2,
        independent: true,
        voting: true,
        powers: &["Serve on the Audit and Risk and the Nominations and Remuneration committees"],
        responsibilities: &["Provide independent challenge to executive proposals"],
    },
    SeatCharter {
        seat: BoardSeat::ScientificAdvisory,
        max_holders: 1,
        independent: false,
        voting: true,
        powers: &["Serve on the Technology and Innovation Committee"],
        responsibilities: &[
            "Advise on scientific priorities and the scientific merit of programmes",
        ],
    },
    SeatCharter {
        seat: BoardSeat::IndustryAdvisory,
        max_holders: 1,
        independent: false,
        voting: true,
        powers: &["Serve on the Technology and Innovation Committee"],
        responsibilities: &["Advise on the industrial base, commercial strategy and supply chains"],
    },
    SeatCharter {
        seat: BoardSeat::Institutional,
        max_holders: 1,
        independent: false,
        voting: true,
        powers: &["Serve on the Nominations and Remuneration Committee"],
        responsibilities: &[
            "Represent the sponsoring institution's policy objectives",
            "Oversee public accountability for appropriated funds",
        ],
    },
    SeatCharter {
        seat: BoardSeat::AuditRiskChair,
        max_holders: 1,
        independent: true,
        voting: true,
        powers: &[
            "Chair the Audit and Risk Committee",
            "Commission internal and external audits",
            "Receive independent escalations from the Chief Quality and Safety Officer",
            "Read the platform audit log",
        ],
        responsibilities: &["Oversee audit reports, risk registers and internal controls"],
    },
    SeatCharter {
        seat: BoardSeat::TechnologyInnovationChair,
        max_holders: 1,
        independent: true,
        voting: true,
        powers: &["Chair the Technology and Innovation Committee"],
        responsibilities: &["Oversee the technology roadmap and major technical reviews"],
    },
];

impl BoardSeat {
    /// The seat's charter.
    pub fn charter(self) -> &'static SeatCharter {
        &SEAT_CHARTERS[self as usize]
    }
}

/// Static definition of a board committee.
#[derive(Debug)]
pub struct CommitteeSpec {
    /// Committee code, e.g. `ARC`.
    pub code: &'static str,
    /// Committee name.
    pub name: &'static str,
    /// Terms of reference.
    pub charter: &'static str,
    /// Seat whose holder chairs the committee.
    pub chair_seat: BoardSeat,
    /// Seats whose holders are members (in addition to the chair).
    pub member_seats: &'static [BoardSeat],
}

/// The board committees.
pub static COMMITTEES: [CommitteeSpec; 3] = [
    CommitteeSpec {
        code: "ARC",
        name: "Audit and Risk Committee",
        charter: "Oversees financial reporting integrity, internal and external audit, the enterprise risk register, internal controls and safety escalations from the CQSO.",
        chair_seat: BoardSeat::AuditRiskChair,
        member_seats: &[BoardSeat::IndependentDirector],
    },
    CommitteeSpec {
        code: "TIC",
        name: "Technology and Innovation Committee",
        charter: "Oversees the technology roadmap, major technical and scientific reviews, and research and development investment.",
        chair_seat: BoardSeat::TechnologyInnovationChair,
        member_seats: &[BoardSeat::ScientificAdvisory, BoardSeat::IndustryAdvisory],
    },
    CommitteeSpec {
        code: "NRC",
        name: "Nominations and Remuneration Committee",
        charter: "Oversees executive appointments, succession, executive performance reviews and remuneration policy.",
        chair_seat: BoardSeat::Chair,
        member_seats: &[BoardSeat::IndependentDirector, BoardSeat::Institutional],
    },
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn charters_align_with_seats() {
        for seat in BoardSeat::ALL {
            assert_eq!(seat.charter().seat, *seat);
            assert!(!seat.charter().powers.is_empty());
        }
        let total_seats: u32 = SEAT_CHARTERS.iter().map(|c| u32::from(c.max_holders)).sum();
        assert_eq!(total_seats, 8);
    }

    #[test]
    fn committees_are_chaired_by_their_designated_seats() {
        assert_eq!(COMMITTEES[0].chair_seat, BoardSeat::AuditRiskChair);
        for committee in &COMMITTEES {
            assert!(!committee.member_seats.contains(&committee.chair_seat));
        }
    }
}
