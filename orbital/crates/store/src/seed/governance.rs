//! Board, committees, governance history, executive reporting and reviews.

use chrono::{Datelike, Duration, NaiveDate, TimeZone, Utc, Weekday};
use sqlx::PgConnection;
use uuid::Uuid;

use orbital_core::ids::{BoardMemberId, CommitteeId, EmployeeId};
use orbital_executive::reporting::PerformanceRating;
use orbital_finance::FiscalYear;
use orbital_governance::board::COMMITTEES;
use orbital_governance::decisions::{DecisionBody, DecisionStatus, DocumentType};
use orbital_governance::{BoardSeat, MeetingBody};
use orbital_organisation::ExecutiveOffice;

use super::SeedContext;
use super::names::BOARD;
use crate::governance::{DecisionSource, create_document, record_decision};
use crate::{Actor, StoreResult};

fn biography(seat: BoardSeat) -> &'static str {
    match seat {
        BoardSeat::Chair => {
            "Former head of a national research council with three decades of experience in public research governance. (Fictional profile.)"
        }
        BoardSeat::IndependentDirector => {
            "Experienced non-executive director with a background in infrastructure finance and public-sector audit. (Fictional profile.)"
        }
        BoardSeat::ScientificAdvisory => {
            "Professor of planetary science and former principal investigator of several space-science instruments. (Fictional profile.)"
        }
        BoardSeat::IndustryAdvisory => {
            "Former chief executive of an aerospace components manufacturer. (Fictional profile.)"
        }
        BoardSeat::Institutional => {
            "Senior official representing the sponsoring institution's science and technology policy. (Fictional profile.)"
        }
        BoardSeat::AuditRiskChair => {
            "Chartered accountant and former partner in an audit practice, specialising in risk and controls. (Fictional profile.)"
        }
        BoardSeat::TechnologyInnovationChair => {
            "Systems engineer and former chief technologist of a satellite operator. (Fictional profile.)"
        }
    }
}

/// The last Friday on or before `date`.
fn friday_before(date: NaiveDate) -> NaiveDate {
    let mut d = date;
    while d.weekday() != Weekday::Fri {
        d -= Duration::days(1);
    }
    d
}

/// Inserts board members, committees and memberships.
pub(crate) async fn insert_board(
    conn: &mut PgConnection,
    ctx: &mut SeedContext,
) -> StoreResult<()> {
    for (i, (given, family, seat_code)) in BOARD.iter().enumerate() {
        let seat: BoardSeat = seat_code.parse()?;
        let code = format!("BRD-{:02}", i + 1);
        let id = BoardMemberId::deterministic(&code).0;
        let appointed = ctx.reference_date - Duration::days(365 + 200 * i as i64);
        sqlx::query(
            "INSERT INTO board_members (id, code, full_name, seat, is_independent, is_voting, biography, appointed_on, term_ends_on)
             VALUES ($1, $2, $3, $4, $5, TRUE, $6, $7, $8)",
        )
        .bind(id)
        .bind(&code)
        .bind(format!("{given} {family}"))
        .bind(seat.as_str())
        .bind(seat.charter().independent)
        .bind(biography(seat))
        .bind(appointed)
        .bind(appointed + Duration::days(365 * 4))
        .execute(&mut *conn)
        .await?;
        ctx.board_members.push((
            id,
            seat,
            format!("{given} {family}"),
            (*given).to_owned(),
            (*family).to_owned(),
        ));
    }
    for committee in &COMMITTEES {
        let id = CommitteeId::deterministic(committee.code).0;
        let chair = ctx
            .board_members
            .iter()
            .find(|m| m.1 == committee.chair_seat)
            .map(|m| m.0);
        sqlx::query("INSERT INTO committees (id, code, name, charter, chair_member_id) VALUES ($1, $2, $3, $4, $5)")
            .bind(id)
            .bind(committee.code)
            .bind(committee.name)
            .bind(committee.charter)
            .bind(chair)
            .execute(&mut *conn)
            .await?;
        for member in ctx
            .board_members
            .iter()
            .filter(|m| m.1 == committee.chair_seat || committee.member_seats.contains(&m.1))
        {
            sqlx::query("INSERT INTO committee_members VALUES ($1, $2)")
                .bind(id)
                .bind(member.0)
                .execute(&mut *conn)
                .await?;
        }
        ctx.committees.insert(committee.code, id);
    }
    Ok(())
}

struct MeetingPlan {
    body: MeetingBody,
    committee: Option<&'static str>,
    title: String,
    date: NaiveDate,
    completed: bool,
}

/// Inserts past and upcoming meetings, agendas, attendance, minutes, resolutions,
/// decisions, action items and audit reports.
pub(crate) async fn insert_history(
    conn: &mut PgConnection,
    ctx: &mut SeedContext,
) -> StoreResult<()> {
    let r = ctx.reference_date;
    let mut plans = vec![
        MeetingPlan {
            body: MeetingBody::Committee,
            committee: Some("NRC"),
            title: "Nominations and Remuneration Committee".into(),
            date: friday_before(r - Duration::days(200)),
            completed: true,
        },
        MeetingPlan {
            body: MeetingBody::Committee,
            committee: Some("TIC"),
            title: "Technology and Innovation Committee".into(),
            date: friday_before(r - Duration::days(120)),
            completed: true,
        },
        MeetingPlan {
            body: MeetingBody::Committee,
            committee: Some("ARC"),
            title: "Audit and Risk Committee".into(),
            date: friday_before(r - Duration::days(100)),
            completed: true,
        },
        MeetingPlan {
            body: MeetingBody::Committee,
            committee: Some("ARC"),
            title: "Audit and Risk Committee".into(),
            date: friday_before(r - Duration::days(12)),
            completed: true,
        },
        MeetingPlan {
            body: MeetingBody::Committee,
            committee: Some("ARC"),
            title: "Audit and Risk Committee".into(),
            date: friday_before(r + Duration::days(30)),
            completed: false,
        },
        MeetingPlan {
            body: MeetingBody::Committee,
            committee: Some("TIC"),
            title: "Technology and Innovation Committee".into(),
            date: friday_before(r + Duration::days(45)),
            completed: false,
        },
    ];
    for days in [330_i64, 240, 150, 60] {
        plans.push(MeetingPlan {
            body: MeetingBody::Board,
            committee: None,
            title: "Quarterly meeting of the Board of Directors".into(),
            date: friday_before(r - Duration::days(days)),
            completed: true,
        });
    }
    plans.push(MeetingPlan {
        body: MeetingBody::Board,
        committee: None,
        title: "Quarterly meeting of the Board of Directors".into(),
        date: friday_before(r + Duration::days(38)),
        completed: false,
    });
    for days in [90_i64, 60, 30] {
        plans.push(MeetingPlan {
            body: MeetingBody::ExecutiveLeadershipTeam,
            committee: None,
            title: "Executive Leadership Team meeting".into(),
            date: r - Duration::days(days),
            completed: true,
        });
    }
    plans.push(MeetingPlan {
        body: MeetingBody::ExecutiveLeadershipTeam,
        committee: None,
        title: "Executive Leadership Team meeting".into(),
        date: r + Duration::days(7),
        completed: false,
    });
    plans.sort_by_key(|p| p.date);

    let system = Actor::system();
    let holder = |o: ExecutiveOffice| ctx.office_holders[&o];
    let secretary = ctx.division_heads["J7"];
    let current_fy = FiscalYear::containing(r, ctx.fy_start_month)?;
    let mut board_meetings: Vec<(Uuid, NaiveDate)> = Vec::new();
    let mut arc_meetings: Vec<(Uuid, NaiveDate)> = Vec::new();

    for plan in &plans {
        let id = Uuid::now_v7();
        let prefix = match plan.body {
            MeetingBody::Board => "BM",
            MeetingBody::ExecutiveLeadershipTeam => "ELT",
            MeetingBody::Committee => plan.committee.unwrap_or("COM"),
        };
        let start = Utc.from_utc_datetime(&plan.date.and_hms_opt(9, 30, 0).unwrap_or_default());
        let location = match plan.body {
            MeetingBody::ExecutiveLeadershipTeam => "Main Headquarters, Executive Suite",
            _ => "Main Headquarters, Board Room",
        };
        sqlx::query(
            "INSERT INTO meetings (id, code, body, committee_id, title, scheduled_start, duration_minutes, location, status)
             VALUES ($1, next_code($2, $3, 2), $4, $5, $6, $7, $8, $9, $10)",
        )
        .bind(id)
        .bind(prefix)
        .bind(plan.date.year())
        .bind(plan.body.as_str())
        .bind(plan.committee.map(|c| ctx.committees[c]))
        .bind(&plan.title)
        .bind(start)
        .bind(if plan.body == MeetingBody::Board { 180 } else { 120 })
        .bind(location)
        .bind(if plan.completed { "completed" } else { "scheduled" })
        .execute(&mut *conn)
        .await?;

        // Attendance.
        let members: Vec<Uuid> = match plan.body {
            MeetingBody::Board => ctx.board_members.iter().map(|m| m.0).collect(),
            MeetingBody::Committee => {
                let spec = COMMITTEES.iter().find(|c| Some(c.code) == plan.committee);
                ctx.board_members
                    .iter()
                    .filter(|m| {
                        spec.is_some_and(|s| s.chair_seat == m.1 || s.member_seats.contains(&m.1))
                    })
                    .map(|m| m.0)
                    .collect()
            }
            MeetingBody::ExecutiveLeadershipTeam => Vec::new(),
        };
        for member in &members {
            sqlx::query("INSERT INTO meeting_attendees (id, meeting_id, board_member_id, role, attended) VALUES ($1, $2, $3, 'member', $4)")
                .bind(Uuid::now_v7())
                .bind(id)
                .bind(member)
                .bind(plan.completed.then_some(true))
                .execute(&mut *conn)
                .await?;
        }
        let presenters: Vec<ExecutiveOffice> = match (plan.body, plan.committee) {
            (MeetingBody::Board, _) => vec![
                ExecutiveOffice::Ceo,
                ExecutiveOffice::Cfo,
                ExecutiveOffice::Cqso,
                ExecutiveOffice::Cto,
            ],
            (MeetingBody::Committee, Some("ARC")) => vec![
                ExecutiveOffice::Cfo,
                ExecutiveOffice::Cqso,
                ExecutiveOffice::Ciso,
            ],
            (MeetingBody::Committee, Some("TIC")) => vec![
                ExecutiveOffice::Cto,
                ExecutiveOffice::Crdo,
                ExecutiveOffice::Cso,
            ],
            (MeetingBody::Committee, _) => vec![ExecutiveOffice::Chro],
            (MeetingBody::ExecutiveLeadershipTeam, _) => ExecutiveOffice::ALL.to_vec(),
        };
        let role = if plan.body == MeetingBody::ExecutiveLeadershipTeam {
            "member"
        } else {
            "presenter"
        };
        for office in &presenters {
            sqlx::query("INSERT INTO meeting_attendees (id, meeting_id, employee_id, role, attended) VALUES ($1, $2, $3, $4, $5)")
                .bind(Uuid::now_v7())
                .bind(id)
                .bind(holder(*office))
                .bind(role)
                .bind(plan.completed.then_some(true))
                .execute(&mut *conn)
                .await?;
        }
        if plan.body != MeetingBody::ExecutiveLeadershipTeam {
            sqlx::query("INSERT INTO meeting_attendees (id, meeting_id, employee_id, role, attended) VALUES ($1, $2, $3, 'secretary', $4)")
                .bind(Uuid::now_v7())
                .bind(id)
                .bind(secretary)
                .bind(plan.completed.then_some(true))
                .execute(&mut *conn)
                .await?;
        }

        // Standing agenda.
        let agenda: Vec<(&str, &str, Option<ExecutiveOffice>)> = match (plan.body, plan.committee) {
            (MeetingBody::Board, _) => vec![
                (
                    "Chairman and CEO's report",
                    "information",
                    Some(ExecutiveOffice::Ceo),
                ),
                (
                    "Financial position and forecast",
                    "information",
                    Some(ExecutiveOffice::Cfo),
                ),
                (
                    "Programme portfolio and risk review",
                    "discussion",
                    Some(ExecutiveOffice::Cto),
                ),
                (
                    "Safety and quality report",
                    "information",
                    Some(ExecutiveOffice::Cqso),
                ),
            ],
            (MeetingBody::Committee, Some("ARC")) => vec![
                (
                    "Internal audit reports",
                    "discussion",
                    Some(ExecutiveOffice::Cfo),
                ),
                (
                    "Enterprise risk register",
                    "discussion",
                    Some(ExecutiveOffice::Cqso),
                ),
                (
                    "Information security posture",
                    "information",
                    Some(ExecutiveOffice::Ciso),
                ),
            ],
            (MeetingBody::Committee, Some("TIC")) => vec![
                (
                    "Technology roadmap review",
                    "discussion",
                    Some(ExecutiveOffice::Cto),
                ),
                (
                    "Research portfolio readiness",
                    "discussion",
                    Some(ExecutiveOffice::Crdo),
                ),
            ],
            (MeetingBody::Committee, _) => vec![(
                "Executive succession and performance",
                "discussion",
                Some(ExecutiveOffice::Chro),
            )],
            (MeetingBody::ExecutiveLeadershipTeam, _) => vec![
                (
                    "Operational performance review",
                    "discussion",
                    Some(ExecutiveOffice::Coo),
                ),
                (
                    "Approvals and budget position",
                    "information",
                    Some(ExecutiveOffice::Cfo),
                ),
                (
                    "Programme and safety exceptions",
                    "discussion",
                    Some(ExecutiveOffice::Cqso),
                ),
            ],
        };
        for (position, (title, kind, presenter)) in agenda.iter().enumerate() {
            sqlx::query(
                "INSERT INTO agenda_items (id, meeting_id, position, title, description, item_type, presenter_employee_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)",
            )
            .bind(Uuid::now_v7())
            .bind(id)
            .bind(i16::try_from(position + 1).unwrap_or(1))
            .bind(*title)
            .bind(format!("{title} — paper circulated to members in advance."))
            .bind(*kind)
            .bind(presenter.map(holder))
            .execute(&mut *conn)
            .await?;
        }

        // Minutes for completed meetings (the latest ARC minutes are still a draft).
        if plan.completed {
            let latest_arc = plan.committee == Some("ARC") && plan.date > r - Duration::days(30);
            let body = format!(
                "Minutes of the {} held on {}.\n\nPresent: members as recorded in the attendance register.\n\nItems:\n{}\n\nThe meeting closed at {}.",
                plan.title,
                plan.date.format("%e %B %Y").to_string().trim(),
                agenda
                    .iter()
                    .enumerate()
                    .map(|(i, a)| format!("{}. {} — noted.", i + 1, a.0))
                    .collect::<Vec<_>>()
                    .join("\n"),
                if plan.body == MeetingBody::Board {
                    "12:30"
                } else {
                    "11:30"
                },
            );
            let (doc, _) = create_document(
                conn,
                &system,
                &format!("Minutes: {} ({})", plan.title, plan.date),
                DocumentType::Minutes,
                &body,
                plan.date.year(),
            )
            .await?;
            let approver = match plan.body {
                MeetingBody::Board => ctx.user_for_board_seat(BoardSeat::Chair),
                MeetingBody::Committee => {
                    let seat = COMMITTEES
                        .iter()
                        .find(|c| Some(c.code) == plan.committee)
                        .map(|c| c.chair_seat)
                        .unwrap_or(BoardSeat::Chair);
                    ctx.user_for_board_seat(seat)
                }
                MeetingBody::ExecutiveLeadershipTeam => {
                    ctx.office_users.get(&ExecutiveOffice::Ceo).copied()
                }
            };
            sqlx::query(
                "INSERT INTO meeting_minutes (meeting_id, document_id, status, recorded_by, approved_by, approved_at)
                 VALUES ($1, $2, $3, $4, $5, $6)",
            )
            .bind(id)
            .bind(doc.0)
            .bind(if latest_arc { "draft" } else { "approved" })
            .bind(ctx.admin_user)
            .bind(if latest_arc { None } else { approver })
            .bind((!latest_arc).then(|| start + Duration::days(14)))
            .execute(&mut *conn)
            .await?;
        }
        match plan.body {
            MeetingBody::Board if plan.completed => board_meetings.push((id, plan.date)),
            MeetingBody::Committee if plan.committee == Some("ARC") && plan.completed => {
                arc_meetings.push((id, plan.date))
            }
            _ => {}
        }
        ctx.meetings
            .push((id, plan.body, plan.date, plan.completed));
    }

    // Board resolutions carried at past meetings, with votes, documents and decisions.
    let fy_label = current_fy.label();
    let resolutions: Vec<(usize, String, String, ExecutiveOffice, DecisionStatus, Option<usize>)> = vec![
        (0, format!("Approve the {fy_label} budget and appropriation plan"), format!("RESOLVED that the Board approves the {fy_label} budget and appropriation plan as presented by the Chief Financial Officer."), ExecutiveOffice::Cfo, DecisionStatus::Implemented, None),
        (0, "Approve the delegation of authority matrix".into(), "RESOLVED that the Board approves the delegation of financial authority to the Chairman and CEO and the executive offices as set out in the delegation-of-authority matrix.".into(), ExecutiveOffice::Ceo, DecisionStatus::Implemented, None),
        (1, format!("Approve the external audit plan for {fy_label}"), "RESOLVED that the Board approves the external audit plan recommended by the Audit and Risk Committee.".into(), ExecutiveOffice::Cfo, DecisionStatus::Implemented, None),
        (2, "Approve the Navigation Augmentation Constellation baseline".into(), "RESOLVED that the Board approves the cost, schedule and technical baseline of the Navigation Augmentation Constellation.".into(), ExecutiveOffice::Cto, DecisionStatus::InImplementation, Some(5)),
        (3, "Endorse the annual safety assurance report".into(), "RESOLVED that the Board endorses the Chief Quality and Safety Officer's annual safety assurance report.".into(), ExecutiveOffice::Cqso, DecisionStatus::Recorded, Some(6)),
        (3, "Approve the Data Centre Expansion business case".into(), "RESOLVED that the Board approves the business case for the Data Centre Expansion project.".into(), ExecutiveOffice::Cifo, DecisionStatus::InImplementation, None),
    ];
    for (meeting_index, title, text, responsible, status, dissent) in resolutions {
        let Some((meeting_id, date)) = board_meetings.get(meeting_index).copied() else {
            continue;
        };
        let id = Uuid::now_v7();
        let opened = Utc.from_utc_datetime(&date.and_hms_opt(10, 0, 0).unwrap_or_default());
        let mut votes = Vec::new();
        for (i, member) in ctx.board_members.iter().enumerate() {
            let choice = match dissent {
                Some(d) if d == i && meeting_index == 2 => "against",
                Some(d) if d == i => "abstain",
                _ => "for",
            };
            votes.push((member.0, choice));
        }
        let votes_for = votes.iter().filter(|v| v.1 == "for").count() as i32;
        let votes_against = votes.iter().filter(|v| v.1 == "against").count() as i32;
        let abstentions = votes.iter().filter(|v| v.1 == "abstain").count() as i32;
        let code: String = sqlx::query_scalar(
            "INSERT INTO resolutions (id, code, title, text, meeting_id, status, proposed_by_member_id, responsible_employee_id,
                                      opened_at, closed_at, eligible_voters, votes_for, votes_against, abstentions, created_at)
             VALUES ($1, next_code('RES', $2, 3), $3, $4, $5, 'passed', $6, $7, $8, $9, $10, $11, $12, $13, $8) RETURNING code",
        )
        .bind(id)
        .bind(date.year())
        .bind(&title)
        .bind(&text)
        .bind(meeting_id)
        .bind(ctx.board_members[0].0)
        .bind(holder(responsible))
        .bind(opened)
        .bind(opened + Duration::minutes(25))
        .bind(votes.len() as i32)
        .bind(votes_for)
        .bind(votes_against)
        .bind(abstentions)
        .fetch_one(&mut *conn)
        .await?;
        for (member, choice) in &votes {
            sqlx::query("INSERT INTO resolution_votes (resolution_id, member_id, choice, cast_at) VALUES ($1, $2, $3, $4)")
                .bind(id)
                .bind(member)
                .bind(*choice)
                .bind(opened + Duration::minutes(20))
                .execute(&mut *conn)
                .await?;
        }
        sqlx::query(
            "INSERT INTO agenda_items (id, meeting_id, position, title, description, item_type, resolution_id)
             VALUES ($1, $2, (SELECT coalesce(max(position), 0) + 1 FROM agenda_items WHERE meeting_id = $2), $3, 'Resolution for decision', 'decision', $4)",
        )
        .bind(Uuid::now_v7())
        .bind(meeting_id)
        .bind(&title)
        .bind(id)
        .execute(&mut *conn)
        .await?;
        let record = format!(
            "{text}\n\nCarried: {votes_for} for, {votes_against} against, {abstentions} abstaining."
        );
        let (doc, _) = create_document(
            conn,
            &system,
            &format!("Resolution {code}: {title}"),
            DocumentType::Resolution,
            &record,
            date.year(),
        )
        .await?;
        let decision = record_decision(
            conn,
            &system,
            &title,
            &text,
            date,
            EmployeeId::from_uuid(holder(responsible)),
            DecisionSource {
                body: DecisionBody::Board,
                office: None,
                resolution_id: Some(id),
                approval_request_id: None,
            },
            &[doc],
        )
        .await?;
        sqlx::query("UPDATE decisions SET status = $2 WHERE code = $1")
            .bind(&decision)
            .bind(status.as_str())
            .execute(&mut *conn)
            .await?;
        if title == "Approve the delegation of authority matrix" {
            sqlx::query(
                "UPDATE authority_limits SET approved_by_resolution = $1, effective_from = $2",
            )
            .bind(id)
            .bind(date)
            .execute(&mut *conn)
            .await?;
        }
    }

    // Audit reports tabled at the Audit and Risk Committee.
    for ((meeting, date), (title, body)) in arc_meetings.iter().zip([
        ("Internal audit: procurement controls", "Scope: purchase-to-pay controls in the Procurement Division.\nRating: satisfactory with two medium findings (segregation of duties in vendor master changes; late goods-receipt matching).\nManagement actions agreed with the CPSCO."),
        ("Internal audit: access management", "Scope: joiner-mover-leaver process and privileged access.\nRating: needs improvement; three findings including incomplete multi-factor authentication coverage.\nActions owned by the CISO."),
    ]) {
        let (doc, _) = create_document(conn, &system, title, DocumentType::AuditReport, body, date.year()).await?;
        sqlx::query(
            "INSERT INTO agenda_items (id, meeting_id, position, title, description, item_type, document_id)
             VALUES ($1, $2, (SELECT coalesce(max(position), 0) + 1 FROM agenda_items WHERE meeting_id = $2), $3, 'Audit report', 'discussion', $4)",
        )
        .bind(Uuid::now_v7())
        .bind(meeting)
        .bind(title)
        .bind(doc.0)
        .execute(&mut *conn)
        .await?;
    }

    // Action items.
    let actions: Vec<(Option<usize>, &str, ExecutiveOffice, i64, &str)> = vec![
        (
            Some(1),
            "Present the external audit findings to the Audit and Risk Committee",
            ExecutiveOffice::Cfo,
            -100,
            "done",
        ),
        (
            Some(2),
            "Report on the semi-cryogenic engine recovery plan",
            ExecutiveOffice::Cto,
            -20,
            "open",
        ),
        (
            Some(3),
            "Submit the Launch Pad 2 recovery schedule",
            ExecutiveOffice::Cifo,
            20,
            "open",
        ),
        (
            None,
            "Close the access-management audit findings",
            ExecutiveOffice::Ciso,
            45,
            "open",
        ),
        (
            None,
            "Consolidate the fiscal-year budget reforecast",
            ExecutiveOffice::Cfo,
            -5,
            "open",
        ),
        (
            None,
            "Publish the workforce plan",
            ExecutiveOffice::Chro,
            -30,
            "done",
        ),
    ];
    for (meeting_index, title, owner, due_in, status) in actions {
        let meeting = meeting_index.and_then(|i| board_meetings.get(i).map(|m| m.0));
        let due = r + Duration::days(due_in);
        sqlx::query(
            "INSERT INTO action_items (id, code, meeting_id, title, owner_employee_id, due_on, status, completed_at)
             VALUES ($1, next_code('ACT', $2, 4), $3, $4, $5, $6, $7, $8)",
        )
        .bind(Uuid::now_v7())
        .bind(due.year())
        .bind(meeting)
        .bind(title)
        .bind(holder(owner))
        .bind(due)
        .bind(status)
        .bind((status == "done").then(|| Utc.from_utc_datetime(&(due - Duration::days(3)).and_hms_opt(12, 0, 0).unwrap_or_default())))
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

/// Inserts quarterly executive reports, last year's performance reviews and a few messages.
pub(crate) async fn insert_reporting(
    conn: &mut PgConnection,
    ctx: &mut SeedContext,
) -> StoreResult<()> {
    let r = ctx.reference_date;
    let system = Actor::system();
    let fy = FiscalYear::containing(r, ctx.fy_start_month)?;
    let late = [
        ExecutiveOffice::Cmio,
        ExecutiveOffice::Csbdo,
        ExecutiveOffice::Cifo,
    ];
    for office in ExecutiveOffice::ALL {
        for quarter in 1..=4_u8 {
            let (_, quarter_end) = fy.quarter_bounds(quarter)?;
            let due = quarter_end + Duration::days(15);
            let label = format!("{} Q{quarter}", fy.label());
            let missing = *office == ExecutiveOffice::Cico && quarter == 2;
            let submitted = if due <= r && !missing {
                let offset = if late.contains(office) && quarter == 2 {
                    6
                } else {
                    -2 - ctx.rng.range_inclusive(0, 4)
                };
                Some(due + Duration::days(offset))
            } else {
                None
            };
            let document = match submitted {
                Some(day) => {
                    let body = format!(
                        "{} quarterly report for {label}.\n\nHighlights, programme status, budget position, risks and safety matters for the portfolio of the {}.",
                        office.abbreviation(),
                        office.label()
                    );
                    Some(
                        create_document(
                            conn,
                            &system,
                            &format!("{} report {label}", office.abbreviation()),
                            DocumentType::ExecutiveReport,
                            &body,
                            day.year(),
                        )
                        .await?
                        .0,
                    )
                }
                None => None,
            };
            sqlx::query(
                "INSERT INTO executive_reports (id, office_code, period_label, due_on, status, submitted_at, document_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)",
            )
            .bind(Uuid::now_v7())
            .bind(office.as_str())
            .bind(&label)
            .bind(due)
            .bind(if submitted.is_some() { "accepted" } else { "due" })
            .bind(submitted.map(|d| Utc.from_utc_datetime(&d.and_hms_opt(17, 0, 0).unwrap_or_default())))
            .bind(document.map(|d| d.0))
            .execute(&mut *conn)
            .await?;
        }
        // Last fiscal year's review: final for most, a draft for the CDAIO, none for the CICO.
        if *office == ExecutiveOffice::Cico {
            continue;
        }
        let previous = fy.previous()?;
        let rating = PerformanceRating::new(ctx.rng.range_inclusive(3, 5))?;
        let final_review = *office != ExecutiveOffice::Cdaio;
        let (reviewer_employee, reviewer_member) = if *office == ExecutiveOffice::Ceo {
            (
                None,
                ctx.board_members
                    .iter()
                    .find(|m| m.1 == BoardSeat::Chair)
                    .map(|m| m.0),
            )
        } else {
            (Some(ctx.office_holders[&ExecutiveOffice::Ceo]), None)
        };
        sqlx::query(
            "INSERT INTO performance_reviews (id, subject_employee_id, reviewer_employee_id, reviewer_member_id, period_label,
                                              rating, summary, status, completed_on)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(Uuid::now_v7())
        .bind(ctx.office_holders[office])
        .bind(reviewer_employee)
        .bind(reviewer_member)
        .bind(previous.label())
        .bind(i16::from(rating.value()))
        .bind(format!("{} — objectives for the portfolio largely delivered; see the annual objectives record.", rating.label()))
        .bind(if final_review { "final" } else { "draft" })
        .bind(final_review.then(|| previous.end() + Duration::days(45)))
        .execute(&mut *conn)
        .await?;
    }
    for (from, to, subject, body) in [
        (
            ExecutiveOffice::Ceo,
            ExecutiveOffice::Coo,
            "Executive Leadership Team offsite",
            "Please circulate the draft agenda for the offsite by Friday, including the programme exceptions review.",
        ),
        (
            ExecutiveOffice::Cfo,
            ExecutiveOffice::Ceo,
            "Run-rate forecast",
            "The run-rate forecast shows pressure in launch infrastructure and propulsion. I will bring options to the next ELT.",
        ),
        (
            ExecutiveOffice::Cto,
            ExecutiveOffice::Cmio,
            "Composite layup line capacity",
            "Can we confirm when the automated layup line will support the Production Line 2 build rate?",
        ),
    ] {
        if let (Some(sender), Some(recipient)) =
            (ctx.office_users.get(&from), ctx.office_users.get(&to))
        {
            sqlx::query("INSERT INTO messages (id, sender_user_id, recipient_user_id, subject, body, sent_at) VALUES ($1, $2, $3, $4, $5, $6)")
                .bind(Uuid::now_v7())
                .bind(sender)
                .bind(recipient)
                .bind(subject)
                .bind(body)
                .bind(Utc.from_utc_datetime(&(r - Duration::days(3)).and_hms_opt(8, 15, 0).unwrap_or_default()))
                .execute(&mut *conn)
                .await?;
        }
    }
    Ok(())
}
