//! Governance: board, committees, meetings, resolutions, declarations,
//! decisions and documents.

use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::Serialize;
use sqlx::{PgConnection, Row};
use uuid::Uuid;

use orbital_core::DomainError;
use orbital_core::audit::AuditEntry;
use orbital_core::ids::{DocumentId, EmployeeId};
use orbital_core::paging::{Page, PageRequest};
use orbital_core::validate::{long_text, short_text};
use orbital_governance::decisions::{
    self as decision_rules, DecisionBody, DecisionStatus, DocumentType,
};
use orbital_governance::declarations::{self, DeclarationStatus};
use orbital_governance::meetings::{
    self as meeting_rules, ActionStatus, AgendaItemType, MinutesStatus, NewAgendaItem, NewMeeting,
};
use orbital_governance::resolutions::{
    self as resolution_rules, BallotContext, ResolutionStatus, Tally, VoteChoice,
};
use orbital_governance::{BoardSeat, MeetingBody, MeetingStatus};
use orbital_organisation::ExecutiveOffice;
use orbital_security::Permission;

use crate::{Actor, Store, StoreResult, approvals, audit, parse};

/// A board member.
#[derive(Clone, Debug, Serialize)]
pub struct BoardMemberView {
    /// Id.
    pub id: Uuid,
    /// Code, e.g. `BRD-01`.
    pub code: String,
    /// Full name.
    pub full_name: String,
    /// Seat.
    pub seat: BoardSeat,
    /// Independent director.
    pub is_independent: bool,
    /// Holds a vote.
    pub is_voting: bool,
    /// Biography.
    pub biography: String,
    /// Appointment date.
    pub appointed_on: NaiveDate,
    /// Term end.
    pub term_ends_on: NaiveDate,
    /// Committee codes.
    pub committees: Vec<String>,
}

/// A committee with its members.
#[derive(Clone, Debug, Serialize)]
pub struct CommitteeView {
    /// Code.
    pub code: String,
    /// Name.
    pub name: String,
    /// Terms of reference.
    pub charter: String,
    /// Chair's name.
    pub chair: Option<String>,
    /// Members' names.
    pub members: Vec<String>,
}

/// A meeting in a listing.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct MeetingSummary {
    /// Id.
    pub id: Uuid,
    /// Code, e.g. `BM-2026-04`.
    pub code: String,
    /// Body.
    #[sqlx(try_from = "String")]
    pub body: MeetingBody,
    /// Committee code.
    pub committee_code: Option<String>,
    /// Title.
    pub title: String,
    /// Start.
    pub scheduled_start: DateTime<Utc>,
    /// Duration in minutes.
    pub duration_minutes: i32,
    /// Location.
    pub location: String,
    /// Status.
    #[sqlx(try_from = "String")]
    pub status: MeetingStatus,
    /// Number of agenda items.
    pub agenda_items: i64,
    /// Minutes status, if minutes exist.
    pub minutes_status: Option<String>,
}

/// An agenda item.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct AgendaItemView {
    /// Position.
    pub position: i16,
    /// Title.
    pub title: String,
    /// Description.
    pub description: String,
    /// Purpose.
    #[sqlx(try_from = "String")]
    pub item_type: AgendaItemType,
    /// Presenter name.
    pub presenter: Option<String>,
    /// Linked resolution code.
    pub resolution_code: Option<String>,
}

/// An attendee.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct AttendeeView {
    /// Name.
    pub name: String,
    /// Board member, employee or other.
    pub affiliation: String,
    /// Role at the meeting.
    pub role: String,
    /// Whether they attended (unknown before the meeting).
    pub attended: Option<bool>,
}

/// An action item.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct ActionItemView {
    /// Code.
    pub code: String,
    /// Meeting code.
    pub meeting_code: Option<String>,
    /// Title.
    pub title: String,
    /// Owner's name.
    pub owner: String,
    /// Owner's employee number.
    pub owner_number: String,
    /// Due date.
    pub due_on: NaiveDate,
    /// Status.
    #[sqlx(try_from = "String")]
    pub status: ActionStatus,
}

/// Minutes of a meeting.
#[derive(Clone, Debug, Serialize)]
pub struct MinutesView {
    /// Status.
    pub status: MinutesStatus,
    /// Text.
    pub body: String,
    /// Document code.
    pub document_code: String,
    /// Approval time.
    pub approved_at: Option<DateTime<Utc>>,
}

/// A meeting with its agenda, attendance, minutes, actions and resolutions.
#[derive(Clone, Debug, Serialize)]
pub struct MeetingDetail {
    /// Summary.
    pub summary: MeetingSummary,
    /// Agenda.
    pub agenda: Vec<AgendaItemView>,
    /// Attendees.
    pub attendees: Vec<AttendeeView>,
    /// Minutes.
    pub minutes: Option<MinutesView>,
    /// Action items.
    pub actions: Vec<ActionItemView>,
    /// Resolutions tabled at the meeting.
    pub resolutions: Vec<ResolutionSummary>,
}

/// A resolution in a listing.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct ResolutionSummary {
    /// Id.
    pub id: Uuid,
    /// Code.
    pub code: String,
    /// Title.
    pub title: String,
    /// Status.
    #[sqlx(try_from = "String")]
    pub status: ResolutionStatus,
    /// Meeting code.
    pub meeting_code: Option<String>,
    /// Linked approval request code.
    pub approval_request_code: Option<String>,
    /// Opened.
    pub opened_at: Option<DateTime<Utc>>,
    /// Closed.
    pub closed_at: Option<DateTime<Utc>>,
    /// Final votes for.
    pub votes_for: Option<i32>,
    /// Final votes against.
    pub votes_against: Option<i32>,
    /// Final abstentions.
    pub abstentions: Option<i32>,
    /// Eligible voters at close.
    pub eligible_voters: Option<i32>,
}

/// A member's position on a resolution.
#[derive(Clone, Debug, Serialize)]
pub struct VoterView {
    /// Board member id.
    pub member_id: Uuid,
    /// Name.
    pub name: String,
    /// Seat.
    pub seat: BoardSeat,
    /// Holds a vote.
    pub active_voter: bool,
    /// Recused by a conflict declaration.
    pub recused: bool,
    /// Ballot, if cast.
    pub choice: Option<VoteChoice>,
    /// When it was cast.
    pub cast_at: Option<DateTime<Utc>>,
}

/// A resolution with its text, voters and live tally.
#[derive(Clone, Debug, Serialize)]
pub struct ResolutionDetail {
    /// Summary.
    pub summary: ResolutionSummary,
    /// Resolution text.
    pub text: String,
    /// Person responsible for implementation.
    pub responsible: String,
    /// Voters.
    pub voters: Vec<VoterView>,
    /// Live tally over eligible voters.
    pub tally: Tally,
    /// Decision recorded when it passed.
    pub decision_code: Option<String>,
}

/// A conflict-of-interest declaration.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct DeclarationView {
    /// Code.
    pub code: String,
    /// Declarant's name.
    pub declarant: String,
    /// Board member or executive.
    pub declarant_kind: String,
    /// Subject.
    pub subject: String,
    /// Description.
    pub description: String,
    /// Linked resolution code.
    pub resolution_code: Option<String>,
    /// Linked approval request code.
    pub approval_request_code: Option<String>,
    /// Status.
    #[sqlx(try_from = "String")]
    pub status: DeclarationStatus,
    /// Agreed mitigation.
    pub mitigation: Option<String>,
    /// When declared.
    pub declared_at: DateTime<Utc>,
}

/// A recorded decision.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct DecisionView {
    /// Code.
    pub code: String,
    /// Title.
    pub title: String,
    /// Deciding body.
    #[sqlx(try_from = "String")]
    pub decision_body: DecisionBody,
    /// Deciding office, for executive decisions.
    pub office_code: Option<String>,
    /// Date.
    pub decided_on: NaiveDate,
    /// Responsible person.
    pub responsible: String,
    /// Responsible person's employee number.
    pub responsible_number: String,
    /// Status.
    #[sqlx(try_from = "String")]
    pub status: DecisionStatus,
    /// Rationale.
    pub rationale: String,
    /// Source resolution.
    pub resolution_code: Option<String>,
    /// Source approval request.
    pub approval_request_code: Option<String>,
    /// Supporting document codes.
    pub documents: Vec<String>,
}

/// A stored document.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct DocumentView {
    /// Code.
    pub code: String,
    /// Title.
    pub title: String,
    /// Type.
    #[sqlx(try_from = "String")]
    pub doc_type: DocumentType,
    /// Content.
    pub body: String,
    /// SHA-256 of the content, hex.
    pub sha256_hex: String,
    /// Created.
    pub created_at: DateTime<Utc>,
}

/// Data for a new resolution.
#[derive(Clone, Debug)]
pub struct NewResolution {
    /// Title.
    pub title: String,
    /// Resolution text.
    pub text: String,
    /// Meeting code at which it is tabled.
    pub meeting_code: Option<String>,
    /// Employee number of the person responsible for implementation.
    pub responsible_number: String,
}

/// Inserts a document and returns its id and code.
pub(crate) async fn create_document(
    conn: &mut PgConnection,
    actor: &Actor,
    title: &str,
    doc_type: DocumentType,
    body: &str,
    year: i32,
) -> StoreResult<(DocumentId, String)> {
    let title = short_text("document title", title, 300)?;
    let body = long_text("document body", body, 200_000)?;
    let id = DocumentId::new();
    let code: String = sqlx::query_scalar(
        "INSERT INTO documents (id, code, title, doc_type, body, content_sha256, created_by)
         VALUES ($1, next_code('DOC', $2, 5), $3, $4, $5, sha256(convert_to($5, 'UTF8')), $6)
         RETURNING code",
    )
    .bind(id.0)
    .bind(year)
    .bind(&title)
    .bind(doc_type.as_str())
    .bind(&body)
    .bind(actor.user_id.map(|u| u.0))
    .fetch_one(&mut *conn)
    .await?;
    Ok((id, code))
}

/// Where a decision came from.
pub(crate) struct DecisionSource {
    pub body: DecisionBody,
    pub office: Option<ExecutiveOffice>,
    pub resolution_id: Option<Uuid>,
    pub approval_request_id: Option<Uuid>,
}

/// Records a decision with its supporting documents.
// Internal transactional helper: every argument is required context.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn record_decision(
    conn: &mut PgConnection,
    actor: &Actor,
    title: &str,
    rationale: &str,
    decided_on: NaiveDate,
    responsible: EmployeeId,
    source: DecisionSource,
    documents: &[DocumentId],
) -> StoreResult<String> {
    decision_rules::NewDecision {
        title: title.to_owned(),
        body: source.body,
        decided_on,
        responsible,
        rationale: rationale.to_owned(),
        supporting_documents: documents.to_vec(),
    }
    .validate()?;
    let id = Uuid::now_v7();
    let code: String = sqlx::query_scalar(
        "INSERT INTO decisions (id, code, title, decision_body, office_code, decided_on, decided_by_user,
                                responsible_employee_id, rationale, resolution_id, approval_request_id)
         VALUES ($1, next_code('DEC', $2, 4), $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING code",
    )
    .bind(id)
    .bind(decided_on.year())
    .bind(title)
    .bind(source.body.as_str())
    .bind(source.office.map(|o| o.as_str()))
    .bind(decided_on)
    .bind(actor.user_id.map(|u| u.0))
    .bind(responsible.0)
    .bind(rationale)
    .bind(source.resolution_id)
    .bind(source.approval_request_id)
    .fetch_one(&mut *conn)
    .await?;
    for doc in documents {
        sqlx::query("INSERT INTO decision_documents (decision_id, document_id) VALUES ($1, $2)")
            .bind(id)
            .bind(doc.0)
            .execute(&mut *conn)
            .await?;
    }
    audit::append(
        conn,
        actor,
        AuditEntry::new(
            "governance.decision.record",
            "decision",
            &code,
            format!("Recorded decision: {title}"),
        ),
    )
    .await?;
    Ok(code)
}

/// Inserts a draft resolution (no permission check; callers check).
// Internal transactional helper: every argument is required context.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn insert_resolution(
    conn: &mut PgConnection,
    actor: &Actor,
    title: &str,
    text: &str,
    meeting_id: Option<Uuid>,
    responsible: Uuid,
    approval_request_id: Option<Uuid>,
    year: i32,
) -> StoreResult<(Uuid, String)> {
    let (title, text) = resolution_rules::validate_text(title, text)?;
    let id = Uuid::now_v7();
    let code: String = sqlx::query_scalar(
        "INSERT INTO resolutions (id, code, title, text, meeting_id, responsible_employee_id,
                                  approval_request_id, created_by)
         VALUES ($1, next_code('RES', $2, 3), $3, $4, $5, $6, $7, $8) RETURNING code",
    )
    .bind(id)
    .bind(year)
    .bind(&title)
    .bind(&text)
    .bind(meeting_id)
    .bind(responsible)
    .bind(approval_request_id)
    .bind(actor.user_id.map(|u| u.0))
    .fetch_one(&mut *conn)
    .await?;
    audit::append(
        conn,
        actor,
        AuditEntry::new(
            "governance.resolution.draft",
            "resolution",
            &code,
            format!("Drafted resolution: {title}"),
        ),
    )
    .await?;
    Ok((id, code))
}

struct VoterRow {
    member_id: Uuid,
    name: String,
    seat: BoardSeat,
    active_voter: bool,
    recused: bool,
    choice: Option<VoteChoice>,
    cast_at: Option<DateTime<Utc>>,
}

async fn voters(
    conn: &mut PgConnection,
    resolution_id: Uuid,
    approval_request_id: Option<Uuid>,
) -> StoreResult<Vec<VoterRow>> {
    let rows = sqlx::query(
        "SELECT b.id, b.full_name, b.seat, b.is_voting AS active_voter,
                EXISTS (SELECT 1 FROM interest_declarations d
                         WHERE d.board_member_id = b.id AND d.status IN ('open', 'managed')
                           AND (d.resolution_id = $1
                                OR ($2::uuid IS NOT NULL AND d.approval_request_id = $2))) AS recused,
                v.choice, v.cast_at
           FROM board_members b
           LEFT JOIN resolution_votes v ON v.member_id = b.id AND v.resolution_id = $1
          WHERE b.departed_on IS NULL
          ORDER BY b.code",
    )
    .bind(resolution_id)
    .bind(approval_request_id)
    .fetch_all(&mut *conn)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(VoterRow {
                member_id: r.try_get("id")?,
                name: r.try_get("full_name")?,
                seat: parse(&r.try_get::<String, _>("seat")?)?,
                active_voter: r.try_get("active_voter")?,
                recused: r.try_get("recused")?,
                choice: r
                    .try_get::<Option<String>, _>("choice")?
                    .map(|c| parse(&c))
                    .transpose()?,
                cast_at: r.try_get("cast_at")?,
            })
        })
        .collect()
}

fn tally_of(voters: &[VoterRow]) -> Tally {
    let eligible: Vec<&VoterRow> = voters
        .iter()
        .filter(|v| v.active_voter && !v.recused)
        .collect();
    Tally::count(
        u32::try_from(eligible.len()).unwrap_or(0),
        eligible.iter().filter_map(|v| v.choice),
    )
}

/// Closes an open resolution (inside the caller's transaction): records the
/// tally, records a decision if it passed, and feeds the outcome to a linked
/// approval request.
async fn close_in_tx(
    conn: &mut PgConnection,
    actor: &Actor,
    resolution_id: Uuid,
    today: NaiveDate,
) -> StoreResult<ResolutionStatus> {
    let row = sqlx::query(
        "SELECT code, title, text, status, approval_request_id, responsible_employee_id
           FROM resolutions WHERE id = $1 FOR UPDATE",
    )
    .bind(resolution_id)
    .fetch_one(&mut *conn)
    .await?;
    let status: ResolutionStatus = parse(&row.try_get::<String, _>("status")?)?;
    let code: String = row.try_get("code")?;
    let title: String = row.try_get("title")?;
    let text: String = row.try_get("text")?;
    let request_id: Option<Uuid> = row.try_get("approval_request_id")?;
    let responsible: Uuid = row.try_get("responsible_employee_id")?;
    let voters = voters(conn, resolution_id, request_id).await?;
    let tally = tally_of(&voters);
    let outcome = resolution_rules::close(status, &tally)?;
    sqlx::query(
        "UPDATE resolutions SET status = $2, closed_at = now(), eligible_voters = $3, votes_for = $4,
                votes_against = $5, abstentions = $6 WHERE id = $1",
    )
    .bind(resolution_id)
    .bind(outcome.as_str())
    .bind(i32::try_from(tally.eligible).unwrap_or(i32::MAX))
    .bind(i32::try_from(tally.votes_for).unwrap_or(i32::MAX))
    .bind(i32::try_from(tally.votes_against).unwrap_or(i32::MAX))
    .bind(i32::try_from(tally.abstentions).unwrap_or(i32::MAX))
    .execute(&mut *conn)
    .await?;
    audit::append(
        conn,
        actor,
        AuditEntry::new(
            "governance.resolution.close",
            "resolution",
            &code,
            format!("{code} closed: {}", outcome.label()),
        )
        .with_details(serde_json::to_value(tally).unwrap_or_default()),
    )
    .await?;
    if outcome == ResolutionStatus::Passed {
        let record = format!(
            "{text}\n\nCarried by the Board of Directors: {} for, {} against, {} abstaining, of {} eligible members.",
            tally.votes_for, tally.votes_against, tally.abstentions, tally.eligible
        );
        let (doc, _) = create_document(
            conn,
            actor,
            &format!("Resolution {code}: {title}"),
            DocumentType::Resolution,
            &record,
            today.year(),
        )
        .await?;
        record_decision(
            conn,
            actor,
            &title,
            &text,
            today,
            EmployeeId::from_uuid(responsible),
            DecisionSource {
                body: DecisionBody::Board,
                office: None,
                resolution_id: Some(resolution_id),
                approval_request_id: request_id,
            },
            &[doc],
        )
        .await?;
    }
    if let Some(request) = request_id {
        approvals::apply_board_outcome(conn, actor, request, resolution_id, outcome, today).await?;
    }
    Ok(outcome)
}

impl Store {
    /// Current board members.
    pub async fn board_members(&self) -> StoreResult<Vec<BoardMemberView>> {
        let rows = sqlx::query(
            "SELECT b.id, b.code, b.full_name, b.seat, b.is_independent, b.is_voting, b.biography,
                    b.appointed_on, b.term_ends_on,
                    coalesce((SELECT array_agg(c.code ORDER BY c.code) FROM committee_members m
                               JOIN committees c ON c.id = m.committee_id WHERE m.member_id = b.id), '{}') AS committees
               FROM board_members b WHERE b.departed_on IS NULL ORDER BY b.code",
        )
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter()
            .map(|r| {
                Ok(BoardMemberView {
                    id: r.try_get("id")?,
                    code: r.try_get("code")?,
                    full_name: r.try_get("full_name")?,
                    seat: parse(&r.try_get::<String, _>("seat")?)?,
                    is_independent: r.try_get("is_independent")?,
                    is_voting: r.try_get("is_voting")?,
                    biography: r.try_get("biography")?,
                    appointed_on: r.try_get("appointed_on")?,
                    term_ends_on: r.try_get("term_ends_on")?,
                    committees: r.try_get("committees")?,
                })
            })
            .collect()
    }

    /// Board committees.
    pub async fn committees(&self) -> StoreResult<Vec<CommitteeView>> {
        let rows = sqlx::query(
            "SELECT c.code, c.name, c.charter, ch.full_name AS chair,
                    coalesce((SELECT array_agg(b.full_name ORDER BY b.code) FROM committee_members m
                               JOIN board_members b ON b.id = m.member_id WHERE m.committee_id = c.id), '{}') AS members
               FROM committees c LEFT JOIN board_members ch ON ch.id = c.chair_member_id ORDER BY c.code",
        )
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter()
            .map(|r| {
                Ok(CommitteeView {
                    code: r.try_get("code")?,
                    name: r.try_get("name")?,
                    charter: r.try_get("charter")?,
                    chair: r.try_get("chair")?,
                    members: r.try_get("members")?,
                })
            })
            .collect()
    }

    /// Meetings, newest first, optionally only upcoming ones (from `from`).
    pub async fn meetings(
        &self,
        upcoming_from: Option<DateTime<Utc>>,
        limit: i64,
    ) -> StoreResult<Vec<MeetingSummary>> {
        Ok(sqlx::query_as::<_, MeetingSummary>(
            "SELECT m.id, m.code, m.body, c.code AS committee_code, m.title, m.scheduled_start, m.duration_minutes,
                    m.location, m.status,
                    (SELECT count(*) FROM agenda_items a WHERE a.meeting_id = m.id) AS agenda_items,
                    (SELECT mm.status FROM meeting_minutes mm WHERE mm.meeting_id = m.id) AS minutes_status
               FROM meetings m LEFT JOIN committees c ON c.id = m.committee_id
              WHERE ($1::timestamptz IS NULL OR (m.scheduled_start >= $1 AND m.status IN ('scheduled', 'in_progress')))
              ORDER BY CASE WHEN $1::timestamptz IS NULL THEN 0 ELSE 1 END,
                       CASE WHEN $1::timestamptz IS NULL THEN m.scheduled_start END DESC,
                       m.scheduled_start
              LIMIT $2",
        )
        .bind(upcoming_from)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?)
    }

    async fn meeting_row(&self, code: &str) -> StoreResult<MeetingSummary> {
        sqlx::query_as::<_, MeetingSummary>(
            "SELECT m.id, m.code, m.body, c.code AS committee_code, m.title, m.scheduled_start, m.duration_minutes,
                    m.location, m.status,
                    (SELECT count(*) FROM agenda_items a WHERE a.meeting_id = m.id) AS agenda_items,
                    (SELECT mm.status FROM meeting_minutes mm WHERE mm.meeting_id = m.id) AS minutes_status
               FROM meetings m LEFT JOIN committees c ON c.id = m.committee_id WHERE m.code = $1",
        )
        .bind(code)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| DomainError::not_found("meeting", code).into())
    }

    /// A meeting with agenda, attendance, minutes, actions and resolutions.
    pub async fn meeting(&self, code: &str) -> StoreResult<MeetingDetail> {
        let summary = self.meeting_row(code).await?;
        let agenda = sqlx::query_as::<_, AgendaItemView>(
            "SELECT a.position, a.title, a.description, a.item_type,
                    e.given_name || ' ' || e.family_name AS presenter, r.code AS resolution_code
               FROM agenda_items a LEFT JOIN employees e ON e.id = a.presenter_employee_id
               LEFT JOIN resolutions r ON r.id = a.resolution_id
              WHERE a.meeting_id = $1 ORDER BY a.position",
        )
        .bind(summary.id)
        .fetch_all(&self.pool)
        .await?;
        let attendees = sqlx::query_as::<_, AttendeeView>(
            "SELECT coalesce(b.full_name, e.given_name || ' ' || e.family_name) AS name,
                    CASE WHEN b.id IS NOT NULL THEN 'Board member' ELSE e.job_title END AS affiliation,
                    a.role, a.attended
               FROM meeting_attendees a
               LEFT JOIN board_members b ON b.id = a.board_member_id
               LEFT JOIN employees e ON e.id = a.employee_id
              WHERE a.meeting_id = $1 ORDER BY a.role, name",
        )
        .bind(summary.id)
        .fetch_all(&self.pool)
        .await?;
        let minutes = sqlx::query(
            "SELECT mm.status, d.body, d.code, mm.approved_at FROM meeting_minutes mm
               JOIN documents d ON d.id = mm.document_id WHERE mm.meeting_id = $1",
        )
        .bind(summary.id)
        .fetch_optional(&self.pool)
        .await?
        .map(|r| {
            Ok::<_, crate::StoreError>(MinutesView {
                status: parse(&r.try_get::<String, _>("status")?)?,
                body: r.try_get("body")?,
                document_code: r.try_get("code")?,
                approved_at: r.try_get("approved_at")?,
            })
        })
        .transpose()?;
        let actions = self.action_items(Some(summary.id), None).await?;
        let resolutions = self.resolutions_where(Some(summary.id), None).await?;
        Ok(MeetingDetail {
            summary,
            agenda,
            attendees,
            minutes,
            actions,
            resolutions,
        })
    }

    /// Action items, optionally for a meeting or an owner.
    pub async fn action_items(
        &self,
        meeting: Option<Uuid>,
        owner: Option<EmployeeId>,
    ) -> StoreResult<Vec<ActionItemView>> {
        Ok(sqlx::query_as::<_, ActionItemView>(
            "SELECT a.code, m.code AS meeting_code, a.title, e.given_name || ' ' || e.family_name AS owner,
                    e.employee_number AS owner_number, a.due_on, a.status
               FROM action_items a JOIN employees e ON e.id = a.owner_employee_id
               LEFT JOIN meetings m ON m.id = a.meeting_id
              WHERE ($1::uuid IS NULL OR a.meeting_id = $1) AND ($2::uuid IS NULL OR a.owner_employee_id = $2)
              ORDER BY a.status = 'open' DESC, a.due_on",
        )
        .bind(meeting)
        .bind(owner.map(|o| o.0))
        .fetch_all(&self.pool)
        .await?)
    }

    async fn resolutions_where(
        &self,
        meeting: Option<Uuid>,
        status: Option<ResolutionStatus>,
    ) -> StoreResult<Vec<ResolutionSummary>> {
        Ok(sqlx::query_as::<_, ResolutionSummary>(
            "SELECT r.id, r.code, r.title, r.status, m.code AS meeting_code, q.code AS approval_request_code,
                    r.opened_at, r.closed_at, r.votes_for, r.votes_against, r.abstentions, r.eligible_voters
               FROM resolutions r LEFT JOIN meetings m ON m.id = r.meeting_id
               LEFT JOIN approval_requests q ON q.id = r.approval_request_id
              WHERE ($1::uuid IS NULL OR r.meeting_id = $1) AND ($2::text IS NULL OR r.status = $2)
              ORDER BY r.created_at DESC",
        )
        .bind(meeting)
        .bind(status.map(|s| s.as_str()))
        .fetch_all(&self.pool)
        .await?)
    }

    /// Resolutions, optionally filtered by status.
    pub async fn resolutions(
        &self,
        status: Option<ResolutionStatus>,
    ) -> StoreResult<Vec<ResolutionSummary>> {
        self.resolutions_where(None, status).await
    }

    /// A resolution with voters and live tally.
    pub async fn resolution(&self, code: &str) -> StoreResult<ResolutionDetail> {
        let summary = sqlx::query_as::<_, ResolutionSummary>(
            "SELECT r.id, r.code, r.title, r.status, m.code AS meeting_code, q.code AS approval_request_code,
                    r.opened_at, r.closed_at, r.votes_for, r.votes_against, r.abstentions, r.eligible_voters
               FROM resolutions r LEFT JOIN meetings m ON m.id = r.meeting_id
               LEFT JOIN approval_requests q ON q.id = r.approval_request_id WHERE r.code = $1",
        )
        .bind(code)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| DomainError::not_found("resolution", code))?;
        let row = sqlx::query(
            "SELECT r.text, r.approval_request_id, e.given_name || ' ' || e.family_name AS responsible,
                    (SELECT d.code FROM decisions d WHERE d.resolution_id = r.id LIMIT 1) AS decision_code
               FROM resolutions r JOIN employees e ON e.id = r.responsible_employee_id WHERE r.id = $1",
        )
        .bind(summary.id)
        .fetch_one(&self.pool)
        .await?;
        let mut conn = self.pool.acquire().await?;
        let voter_rows = voters(&mut conn, summary.id, row.try_get("approval_request_id")?).await?;
        let tally = tally_of(&voter_rows);
        Ok(ResolutionDetail {
            text: row.try_get("text")?,
            responsible: row.try_get("responsible")?,
            decision_code: row.try_get("decision_code")?,
            tally,
            voters: voter_rows
                .into_iter()
                .map(|v| VoterView {
                    member_id: v.member_id,
                    name: v.name,
                    seat: v.seat,
                    active_voter: v.active_voter,
                    recused: v.recused,
                    choice: v.choice,
                    cast_at: v.cast_at,
                })
                .collect(),
            summary,
        })
    }

    /// Schedules a meeting (requires `governance.manage`). Returns its code.
    pub async fn schedule_meeting(
        &self,
        actor: &Actor,
        meeting: NewMeeting,
        committee_code: Option<&str>,
    ) -> StoreResult<String> {
        actor.require(Permission::GovernanceManage)?;
        let committee = match committee_code {
            Some(code) => Some(
                sqlx::query_scalar::<_, Uuid>("SELECT id FROM committees WHERE code = $1")
                    .bind(code)
                    .fetch_optional(&self.pool)
                    .await?
                    .ok_or_else(|| DomainError::not_found("committee", code))?,
            ),
            None => None,
        };
        let meeting = NewMeeting {
            committee: committee.map(orbital_core::ids::CommitteeId::from_uuid),
            ..meeting
        };
        meeting.validate()?;
        let prefix = match meeting.body {
            MeetingBody::Board => "BM".to_owned(),
            MeetingBody::ExecutiveLeadershipTeam => "ELT".to_owned(),
            MeetingBody::Committee => committee_code.unwrap_or("COM").to_owned(),
        };
        let mut tx = self.pool.begin().await?;
        let code: String = sqlx::query_scalar(
            "INSERT INTO meetings (id, code, body, committee_id, title, scheduled_start, duration_minutes, location, convened_by)
             VALUES ($1, next_code($2, $3, 2), $4, $5, $6, $7, $8, $9, $10) RETURNING code",
        )
        .bind(Uuid::now_v7())
        .bind(&prefix)
        .bind(meeting.scheduled_start.year())
        .bind(meeting.body.as_str())
        .bind(committee)
        .bind(meeting.title.trim())
        .bind(meeting.scheduled_start)
        .bind(meeting.duration_minutes)
        .bind(meeting.location.trim())
        .bind(actor.user_id.map(|u| u.0))
        .fetch_one(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.meeting.schedule",
                "meeting",
                &code,
                format!("Scheduled {}", meeting.title.trim()),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(code)
    }

    /// Adds an agenda item (requires `governance.manage`).
    pub async fn add_agenda_item(
        &self,
        actor: &Actor,
        meeting_code: &str,
        item: NewAgendaItem,
        presenter_number: Option<&str>,
    ) -> StoreResult<()> {
        actor.require(Permission::GovernanceManage)?;
        let meeting = self.meeting_row(meeting_code).await?;
        item.validate(meeting.status)?;
        let presenter = match presenter_number.filter(|p| !p.trim().is_empty()) {
            Some(n) => Some(
                sqlx::query_scalar::<_, Uuid>(
                    "SELECT id FROM employees WHERE employee_number = $1",
                )
                .bind(n.trim())
                .fetch_optional(&self.pool)
                .await?
                .ok_or_else(|| DomainError::not_found("employee", n))?,
            ),
            None => None,
        };
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "INSERT INTO agenda_items (id, meeting_id, position, title, description, item_type, presenter_employee_id)
             VALUES ($1, $2, (SELECT coalesce(max(position), 0) + 1 FROM agenda_items WHERE meeting_id = $2), $3, $4, $5, $6)",
        )
        .bind(Uuid::now_v7())
        .bind(meeting.id)
        .bind(item.title.trim())
        .bind(item.description.trim())
        .bind(item.item_type.as_str())
        .bind(presenter)
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.meeting.agenda_add",
                "meeting",
                meeting_code,
                format!("Added agenda item: {}", item.title.trim()),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Moves a meeting through its lifecycle (requires `governance.manage`).
    pub async fn set_meeting_status(
        &self,
        actor: &Actor,
        meeting_code: &str,
        to: MeetingStatus,
    ) -> StoreResult<()> {
        actor.require(Permission::GovernanceManage)?;
        let mut tx = self.pool.begin().await?;
        let from: String =
            sqlx::query_scalar("SELECT status FROM meetings WHERE code = $1 FOR UPDATE")
                .bind(meeting_code)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| DomainError::not_found("meeting", meeting_code))?;
        meeting_rules::transition(parse(&from)?, to)?;
        sqlx::query("UPDATE meetings SET status = $2 WHERE code = $1")
            .bind(meeting_code)
            .bind(to.as_str())
            .execute(&mut *tx)
            .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.meeting.status",
                "meeting",
                meeting_code,
                format!("Meeting {meeting_code} is now {}", to.label()),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Records or replaces draft minutes (requires `governance.manage`).
    pub async fn record_minutes(
        &self,
        actor: &Actor,
        meeting_code: &str,
        body: &str,
        today: NaiveDate,
    ) -> StoreResult<()> {
        actor.require(Permission::GovernanceManage)?;
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query(
            "SELECT m.id, m.title, m.status, mm.status AS minutes_status FROM meetings m
               LEFT JOIN meeting_minutes mm ON mm.meeting_id = m.id WHERE m.code = $1 FOR UPDATE OF m",
        )
        .bind(meeting_code)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| DomainError::not_found("meeting", meeting_code))?;
        let minutes_status: Option<MinutesStatus> = row
            .try_get::<Option<String>, _>("minutes_status")?
            .map(|s| parse(&s))
            .transpose()?;
        meeting_rules::minutes_can_be_recorded(
            parse(&row.try_get::<String, _>("status")?)?,
            minutes_status,
        )?;
        let title: String = row.try_get("title")?;
        let (doc, _) = create_document(
            &mut tx,
            actor,
            &format!("Minutes: {title}"),
            DocumentType::Minutes,
            body,
            today.year(),
        )
        .await?;
        sqlx::query(
            "INSERT INTO meeting_minutes (meeting_id, document_id, status, recorded_by) VALUES ($1, $2, 'draft', $3)
             ON CONFLICT (meeting_id) DO UPDATE SET document_id = EXCLUDED.document_id, recorded_by = EXCLUDED.recorded_by",
        )
        .bind(row.try_get::<Uuid, _>("id")?)
        .bind(doc.0)
        .bind(actor.user_id.map(|u| u.0))
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.minutes.record",
                "meeting",
                meeting_code,
                "Recorded draft minutes",
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Approves minutes. Only the presiding authority may approve: the Chair
    /// for board meetings, the committee chair for committee meetings and the
    /// CEO for Executive Leadership Team meetings.
    pub async fn approve_minutes(&self, actor: &Actor, meeting_code: &str) -> StoreResult<()> {
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query(
            "SELECT m.id, m.body, m.status, c.chair_member_id, mm.status AS minutes_status
               FROM meetings m LEFT JOIN committees c ON c.id = m.committee_id
               LEFT JOIN meeting_minutes mm ON mm.meeting_id = m.id WHERE m.code = $1 FOR UPDATE OF m",
        )
        .bind(meeting_code)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| DomainError::not_found("meeting", meeting_code))?;
        let body: MeetingBody = parse(&row.try_get::<String, _>("body")?)?;
        let presiding = match body {
            MeetingBody::Board => actor.seat == Some(BoardSeat::Chair),
            MeetingBody::Committee => {
                actor.board_member_id.map(|b| b.0)
                    == row.try_get::<Option<Uuid>, _>("chair_member_id")?
            }
            MeetingBody::ExecutiveLeadershipTeam => actor.holds(ExecutiveOffice::Ceo),
        };
        if !presiding || !actor.is_human {
            return Err(DomainError::forbidden(
                "only the presiding chair can approve these minutes",
            )
            .into());
        }
        let minutes: Option<MinutesStatus> = row
            .try_get::<Option<String>, _>("minutes_status")?
            .map(|s| parse(&s))
            .transpose()?;
        meeting_rules::minutes_can_be_approved(
            parse(&row.try_get::<String, _>("status")?)?,
            minutes,
        )?;
        sqlx::query("UPDATE meeting_minutes SET status = 'approved', approved_by = $2, approved_at = now() WHERE meeting_id = $1")
            .bind(row.try_get::<Uuid, _>("id")?)
            .bind(actor.user_id.map(|u| u.0))
            .execute(&mut *tx)
            .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.minutes.approve",
                "meeting",
                meeting_code,
                "Approved minutes",
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Adds an action item (requires `governance.manage`). Returns its code.
    pub async fn add_action_item(
        &self,
        actor: &Actor,
        meeting_code: Option<&str>,
        title: &str,
        owner_number: &str,
        due_on: NaiveDate,
    ) -> StoreResult<String> {
        actor.require(Permission::GovernanceManage)?;
        let title = short_text("action title", title, 200)?;
        let mut tx = self.pool.begin().await?;
        let meeting: Option<Uuid> = match meeting_code {
            Some(code) => Some(
                sqlx::query_scalar("SELECT id FROM meetings WHERE code = $1")
                    .bind(code)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| DomainError::not_found("meeting", code))?,
            ),
            None => None,
        };
        let owner: Uuid = sqlx::query_scalar("SELECT id FROM employees WHERE employee_number = $1")
            .bind(owner_number)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| DomainError::not_found("employee", owner_number))?;
        let code: String = sqlx::query_scalar(
            "INSERT INTO action_items (id, code, meeting_id, title, owner_employee_id, due_on)
             VALUES ($1, next_code('ACT', $2, 4), $3, $4, $5, $6) RETURNING code",
        )
        .bind(Uuid::now_v7())
        .bind(due_on.year())
        .bind(meeting)
        .bind(&title)
        .bind(owner)
        .bind(due_on)
        .fetch_one(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.action.create",
                "action_item",
                &code,
                format!("Action for {owner_number}: {title}"),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(code)
    }

    /// Completes an action item (its owner or a governance manager).
    pub async fn complete_action_item(&self, actor: &Actor, code: &str) -> StoreResult<()> {
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query(
            "SELECT owner_employee_id, status FROM action_items WHERE code = $1 FOR UPDATE",
        )
        .bind(code)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| DomainError::not_found("action item", code))?;
        let owner: Uuid = row.try_get("owner_employee_id")?;
        if actor.employee_id.map(|e| e.0) != Some(owner) && !actor.can(Permission::GovernanceManage)
        {
            return Err(DomainError::forbidden("only the owner can complete this action").into());
        }
        if row.try_get::<String, _>("status")? != "open" {
            return Err(DomainError::conflict("the action is not open").into());
        }
        sqlx::query(
            "UPDATE action_items SET status = 'done', completed_at = now() WHERE code = $1",
        )
        .bind(code)
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.action.complete",
                "action_item",
                code,
                "Completed action",
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Drafts a resolution (requires `governance.manage`). Returns its code.
    pub async fn draft_resolution(
        &self,
        actor: &Actor,
        resolution: NewResolution,
        today: NaiveDate,
    ) -> StoreResult<String> {
        actor.require(Permission::GovernanceManage)?;
        let mut tx = self.pool.begin().await?;
        let meeting: Option<Uuid> =
            match resolution.meeting_code.as_deref().filter(|m| !m.is_empty()) {
                Some(code) => Some(
                    sqlx::query_scalar("SELECT id FROM meetings WHERE code = $1")
                        .bind(code)
                        .fetch_optional(&mut *tx)
                        .await?
                        .ok_or_else(|| DomainError::not_found("meeting", code))?,
                ),
                None => None,
            };
        let responsible: Uuid =
            sqlx::query_scalar("SELECT id FROM employees WHERE employee_number = $1")
                .bind(resolution.responsible_number.trim())
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| {
                    DomainError::not_found("employee", resolution.responsible_number.clone())
                })?;
        let (id, code) = insert_resolution(
            &mut tx,
            actor,
            &resolution.title,
            &resolution.text,
            meeting,
            responsible,
            None,
            today.year(),
        )
        .await?;
        if let Some(meeting) = meeting {
            sqlx::query(
                "INSERT INTO agenda_items (id, meeting_id, position, title, description, item_type, resolution_id)
                 VALUES ($1, $2, (SELECT coalesce(max(position), 0) + 1 FROM agenda_items WHERE meeting_id = $2),
                         $3, 'Resolution for decision', 'decision', $4)",
            )
            .bind(Uuid::now_v7())
            .bind(meeting)
            .bind(resolution.title.trim())
            .bind(id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(code)
    }

    /// Opens a draft resolution for voting (requires `governance.manage`).
    pub async fn open_resolution(&self, actor: &Actor, code: &str) -> StoreResult<()> {
        actor.require(Permission::GovernanceManage)?;
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query(
            "SELECT id, status, approval_request_id FROM resolutions WHERE code = $1 FOR UPDATE",
        )
        .bind(code)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| DomainError::not_found("resolution", code))?;
        let id: Uuid = row.try_get("id")?;
        let voter_rows = voters(&mut tx, id, row.try_get("approval_request_id")?).await?;
        let eligible = tally_of(&voter_rows).eligible;
        resolution_rules::check_open(parse(&row.try_get::<String, _>("status")?)?, eligible)?;
        sqlx::query("UPDATE resolutions SET status = 'open', opened_at = now() WHERE id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.resolution.open",
                "resolution",
                code,
                format!("Opened {code} for voting ({eligible} eligible)"),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Casts the actor's vote. When every eligible member has voted the
    /// resolution closes automatically. Returns the status afterwards.
    pub async fn cast_vote(
        &self,
        actor: &Actor,
        code: &str,
        choice: VoteChoice,
        today: NaiveDate,
    ) -> StoreResult<ResolutionStatus> {
        actor.require(Permission::GovernanceVote)?;
        let member = actor
            .board_member_id
            .ok_or_else(|| DomainError::forbidden("only board members vote"))?;
        if !actor.is_human {
            return Err(DomainError::forbidden("automated actors cannot vote").into());
        }
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query(
            "SELECT id, status, approval_request_id FROM resolutions WHERE code = $1 FOR UPDATE",
        )
        .bind(code)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| DomainError::not_found("resolution", code))?;
        let id: Uuid = row.try_get("id")?;
        let status: ResolutionStatus = parse(&row.try_get::<String, _>("status")?)?;
        let voter_rows = voters(&mut tx, id, row.try_get("approval_request_id")?).await?;
        let me = voter_rows.iter().find(|v| v.member_id == member.0);
        resolution_rules::check_ballot(BallotContext {
            status,
            member_is_active_voter: me.is_some_and(|v| v.active_voter),
            member_is_recused: me.is_some_and(|v| v.recused),
            already_voted: me.is_some_and(|v| v.choice.is_some()),
        })?;
        sqlx::query(
            "INSERT INTO resolution_votes (resolution_id, member_id, choice) VALUES ($1, $2, $3)",
        )
        .bind(id)
        .bind(member.0)
        .bind(choice.as_str())
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.resolution.vote",
                "resolution",
                code,
                format!("Vote cast on {code}"),
            )
            .with_details(serde_json::json!({"choice": choice.as_str()})),
        )
        .await?;
        let after = voters(&mut tx, id, row.try_get("approval_request_id")?).await?;
        let tally = tally_of(&after);
        let outcome = if tally.cast() == tally.eligible {
            close_in_tx(&mut tx, actor, id, today).await?
        } else {
            ResolutionStatus::Open
        };
        tx.commit().await?;
        Ok(outcome)
    }

    /// Closes voting (requires `governance.manage`). Returns the outcome.
    pub async fn close_resolution(
        &self,
        actor: &Actor,
        code: &str,
        today: NaiveDate,
    ) -> StoreResult<ResolutionStatus> {
        actor.require(Permission::GovernanceManage)?;
        let mut tx = self.pool.begin().await?;
        let id: Uuid = sqlx::query_scalar("SELECT id FROM resolutions WHERE code = $1")
            .bind(code)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| DomainError::not_found("resolution", code))?;
        let outcome = close_in_tx(&mut tx, actor, id, today).await?;
        tx.commit().await?;
        Ok(outcome)
    }

    /// Withdraws an undecided resolution (requires `governance.manage`).
    pub async fn withdraw_resolution(&self, actor: &Actor, code: &str) -> StoreResult<()> {
        actor.require(Permission::GovernanceManage)?;
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query(
            "SELECT status, approval_request_id FROM resolutions WHERE code = $1 FOR UPDATE",
        )
        .bind(code)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| DomainError::not_found("resolution", code))?;
        resolution_rules::check_withdraw(parse(&row.try_get::<String, _>("status")?)?)?;
        if row
            .try_get::<Option<Uuid>, _>("approval_request_id")?
            .is_some()
        {
            return Err(DomainError::conflict(
                "resolutions created by an approval workflow cannot be withdrawn; vote instead",
            )
            .into());
        }
        sqlx::query(
            "UPDATE resolutions SET status = 'withdrawn', closed_at = now() WHERE code = $1",
        )
        .bind(code)
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.resolution.withdraw",
                "resolution",
                code,
                "Withdrew resolution",
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Declares a conflict of interest for the actor (board member or executive).
    pub async fn declare_interest(
        &self,
        actor: &Actor,
        subject: &str,
        description: &str,
        resolution_code: Option<&str>,
        request_code: Option<&str>,
    ) -> StoreResult<String> {
        actor.require(Permission::GovernanceDeclare)?;
        let (subject, description) = declarations::validate(subject, description)?;
        let (kind, member, employee) = match (actor.board_member_id, actor.employee_id) {
            (Some(b), _) => ("board_member", Some(b.0), None),
            (None, Some(e)) if actor.office.is_some() => ("executive", None, Some(e.0)),
            _ => {
                return Err(DomainError::forbidden(
                    "only board members and executives declare interests",
                )
                .into());
            }
        };
        let mut tx = self.pool.begin().await?;
        let resolution: Option<Uuid> = match resolution_code.filter(|c| !c.is_empty()) {
            Some(c) => Some(
                sqlx::query_scalar("SELECT id FROM resolutions WHERE code = $1")
                    .bind(c)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| DomainError::not_found("resolution", c))?,
            ),
            None => None,
        };
        let request: Option<Uuid> = match request_code.filter(|c| !c.is_empty()) {
            Some(c) => Some(
                sqlx::query_scalar("SELECT id FROM approval_requests WHERE code = $1")
                    .bind(c)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| DomainError::not_found("approval request", c))?,
            ),
            None => None,
        };
        let code: String = sqlx::query_scalar(
            "INSERT INTO interest_declarations (id, code, declarant_kind, board_member_id, employee_id, subject,
                                               description, resolution_id, approval_request_id)
             VALUES ($1, next_code('COI', extract(year FROM now())::int, 3), $2, $3, $4, $5, $6, $7, $8) RETURNING code",
        )
        .bind(Uuid::now_v7())
        .bind(kind)
        .bind(member)
        .bind(employee)
        .bind(&subject)
        .bind(&description)
        .bind(resolution)
        .bind(request)
        .fetch_one(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.declaration.create",
                "declaration",
                &code,
                format!("Declared interest: {subject}"),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(code)
    }

    /// Changes a declaration's status (requires `governance.manage`).
    pub async fn set_declaration_status(
        &self,
        actor: &Actor,
        code: &str,
        to: DeclarationStatus,
        mitigation: Option<&str>,
    ) -> StoreResult<()> {
        actor.require(Permission::GovernanceManage)?;
        let mut tx = self.pool.begin().await?;
        let from: String = sqlx::query_scalar(
            "SELECT status FROM interest_declarations WHERE code = $1 FOR UPDATE",
        )
        .bind(code)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| DomainError::not_found("declaration", code))?;
        declarations::transition(parse(&from)?, to)?;
        sqlx::query("UPDATE interest_declarations SET status = $2, mitigation = coalesce($3, mitigation) WHERE code = $1")
            .bind(code)
            .bind(to.as_str())
            .bind(mitigation.map(str::trim).filter(|m| !m.is_empty()))
            .execute(&mut *tx)
            .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.declaration.status",
                "declaration",
                code,
                format!("Declaration is now {}", to.label()),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// All declarations.
    pub async fn declarations(&self) -> StoreResult<Vec<DeclarationView>> {
        Ok(sqlx::query_as::<_, DeclarationView>(
            "SELECT d.code, coalesce(b.full_name, e.given_name || ' ' || e.family_name) AS declarant,
                    d.declarant_kind, d.subject, d.description, r.code AS resolution_code,
                    q.code AS approval_request_code, d.status, d.mitigation, d.declared_at
               FROM interest_declarations d
               LEFT JOIN board_members b ON b.id = d.board_member_id
               LEFT JOIN employees e ON e.id = d.employee_id
               LEFT JOIN resolutions r ON r.id = d.resolution_id
               LEFT JOIN approval_requests q ON q.id = d.approval_request_id
              ORDER BY d.declared_at DESC",
        )
        .fetch_all(&self.pool)
        .await?)
    }

    /// A page of the decision register, newest first.
    pub async fn decisions(&self, page: PageRequest) -> StoreResult<Page<DecisionView>> {
        let total: i64 = sqlx::query_scalar("SELECT count(*) FROM decisions")
            .fetch_one(&self.pool)
            .await?;
        let items = sqlx::query_as::<_, DecisionView>(
            "SELECT d.code, d.title, d.decision_body, d.office_code, d.decided_on,
                    e.given_name || ' ' || e.family_name AS responsible, e.employee_number AS responsible_number,
                    d.status, d.rationale, r.code AS resolution_code, q.code AS approval_request_code,
                    coalesce((SELECT array_agg(doc.code ORDER BY doc.code) FROM decision_documents dd
                               JOIN documents doc ON doc.id = dd.document_id WHERE dd.decision_id = d.id), '{}') AS documents
               FROM decisions d JOIN employees e ON e.id = d.responsible_employee_id
               LEFT JOIN resolutions r ON r.id = d.resolution_id
               LEFT JOIN approval_requests q ON q.id = d.approval_request_id
              ORDER BY d.decided_on DESC, d.code DESC LIMIT $1 OFFSET $2",
        )
        .bind(page.limit())
        .bind(page.offset())
        .fetch_all(&self.pool)
        .await?;
        Ok(Page::new(items, u64::try_from(total).unwrap_or(0), page))
    }

    /// Updates a decision's implementation status (its responsible person or a
    /// governance manager).
    pub async fn set_decision_status(
        &self,
        actor: &Actor,
        code: &str,
        to: DecisionStatus,
    ) -> StoreResult<()> {
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query(
            "SELECT status, responsible_employee_id FROM decisions WHERE code = $1 FOR UPDATE",
        )
        .bind(code)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| DomainError::not_found("decision", code))?;
        let responsible: Uuid = row.try_get("responsible_employee_id")?;
        if actor.employee_id.map(|e| e.0) != Some(responsible)
            && !actor.can(Permission::GovernanceManage)
        {
            return Err(DomainError::forbidden(
                "only the responsible person can update this decision",
            )
            .into());
        }
        decision_rules::transition(parse(&row.try_get::<String, _>("status")?)?, to)?;
        sqlx::query("UPDATE decisions SET status = $2 WHERE code = $1")
            .bind(code)
            .bind(to.as_str())
            .execute(&mut *tx)
            .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "governance.decision.status",
                "decision",
                code,
                format!("Decision is now {}", to.label()),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// A document by code.
    pub async fn document(&self, code: &str) -> StoreResult<DocumentView> {
        sqlx::query_as::<_, DocumentView>(
            "SELECT code, title, doc_type, body, encode(content_sha256, 'hex') AS sha256_hex, created_at
               FROM documents WHERE code = $1",
        )
        .bind(code)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| DomainError::not_found("document", code).into())
    }
}
