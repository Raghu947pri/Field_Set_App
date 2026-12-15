//! Approval requests, review steps and CQSO safety holds.

use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::Serialize;
use sqlx::{PgConnection, Row};
use uuid::Uuid;

use orbital_approvals::engine::{self, DecisionActor, StepDecision, StepState};
use orbital_approvals::routing::{RoutingInput, plan_route};
use orbital_approvals::safety::{self, HoldSubject};
use orbital_approvals::{Approver, RequestKind, RequestStatus, StepKind, StepStatus};
use orbital_core::audit::AuditEntry;
use orbital_core::ids::{EmployeeId, UserId};
use orbital_core::paging::{Page, PageRequest};
use orbital_core::validate::{long_text, short_text};
use orbital_core::{DomainError, Money};
use orbital_governance::ResolutionStatus;
use orbital_governance::decisions::{DecisionBody, DocumentType};
use orbital_organisation::ExecutiveOffice;
use orbital_programmes::proposal::ProgrammeProposal;
use orbital_security::Permission;

use crate::governance::{DecisionSource, create_document, insert_resolution, record_decision};
use crate::{Actor, Store, StoreResult, audit, finance, parse, programmes};

/// Data for a new approval request.
#[derive(Clone, Debug)]
pub struct NewRequest {
    /// Kind of request.
    pub kind: RequestKind,
    /// Title.
    pub title: String,
    /// Description and justification.
    pub description: String,
    /// Portfolio (budget-holding) office.
    pub portfolio_office: ExecutiveOffice,
    /// Amount in whole units of the reporting currency.
    pub amount_major: Option<i64>,
    /// Whether the request affects safety.
    pub safety_critical: bool,
    /// Whether the Board must decide regardless of amount.
    pub board_required: bool,
    /// Project the request concerns, if any.
    pub subject_project_code: Option<String>,
    /// Kind-specific data (e.g. a programme proposal).
    pub payload: serde_json::Value,
}

/// An approval request in a listing.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct RequestSummary {
    /// Id.
    pub id: Uuid,
    /// Code, e.g. `APR-2026-0007`.
    pub code: String,
    /// Kind.
    #[sqlx(try_from = "String")]
    pub kind: RequestKind,
    /// Title.
    pub title: String,
    /// Status.
    #[sqlx(try_from = "String")]
    pub status: RequestStatus,
    /// Portfolio office.
    #[sqlx(try_from = "String")]
    pub portfolio_office: ExecutiveOffice,
    /// Requester's display name.
    pub requester: String,
    /// Amount in minor units.
    pub amount_minor: Option<i64>,
    /// Currency.
    pub currency: Option<String>,
    /// Safety-critical flag.
    pub safety_critical: bool,
    /// Submitted.
    pub submitted_at: DateTime<Utc>,
    /// Final decision time.
    pub decided_at: Option<DateTime<Utc>>,
    /// Pending step number.
    pub pending_sequence: Option<i16>,
    /// Pending approver: office code or `board`.
    pub pending_approver: Option<String>,
}

impl RequestSummary {
    /// The amount, if any.
    pub fn amount(&self) -> Option<Money> {
        match (self.amount_minor, self.currency.as_deref()) {
            (Some(minor), Some(c)) => orbital_core::Currency::new(c)
                .ok()
                .map(|c| Money::new(minor, c)),
            _ => None,
        }
    }
}

/// A review step.
#[derive(Clone, Debug, Serialize)]
pub struct StepView {
    /// Position.
    pub sequence: i16,
    /// Kind.
    pub kind: StepKind,
    /// Approver.
    pub approver: Approver,
    /// Purpose.
    pub purpose: String,
    /// Status.
    pub status: StepStatus,
    /// Decider's display name.
    pub decided_by: Option<String>,
    /// Decision time.
    pub decided_at: Option<DateTime<Utc>>,
    /// Comment or assessment.
    pub comment: Option<String>,
    /// Linked board resolution.
    pub resolution_code: Option<String>,
    /// When the step became pending.
    pub pending_since: Option<DateTime<Utc>>,
}

/// A safety hold.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct HoldView {
    /// Code.
    pub code: String,
    /// What the hold applies to.
    #[sqlx(try_from = "String")]
    pub subject_type: HoldSubject,
    /// Code of the subject (request or project).
    pub subject_code: Option<String>,
    /// Hazard description.
    pub reason: String,
    /// Who placed it.
    pub placed_by: String,
    /// When.
    pub placed_at: DateTime<Utc>,
    /// Who released it.
    pub released_by: Option<String>,
    /// When it was released.
    pub released_at: Option<DateTime<Utc>>,
    /// Release rationale.
    pub release_rationale: Option<String>,
}

/// A request with its chain, holds and outcome.
#[derive(Clone, Debug, Serialize)]
pub struct RequestDetail {
    /// Summary.
    pub summary: RequestSummary,
    /// Description.
    pub description: String,
    /// Kind-specific data.
    pub payload: serde_json::Value,
    /// Project the request concerns.
    pub subject_project_code: Option<String>,
    /// Review chain.
    pub steps: Vec<StepView>,
    /// Safety holds on the request or its project.
    pub holds: Vec<HoldView>,
    /// Decision recorded at the end, if any.
    pub decision_code: Option<String>,
    /// Programme created on approval, if any.
    pub programme_code: Option<String>,
}

/// Filter for request listings.
#[derive(Clone, Debug, Default)]
pub struct RequestFilter {
    /// Status.
    pub status: Option<RequestStatus>,
    /// Kind.
    pub kind: Option<RequestKind>,
}

/// What a safety hold targets.
#[derive(Clone, Debug)]
pub enum HoldTarget {
    /// An approval request, by code.
    ApprovalRequest(String),
    /// A project, by code.
    Project(String),
}

struct RequestRow {
    id: Uuid,
    code: String,
    kind: RequestKind,
    title: String,
    status: RequestStatus,
    requested_by: Uuid,
    portfolio: ExecutiveOffice,
    amount: Option<Money>,
    subject_id: Option<Uuid>,
    payload: serde_json::Value,
}

async fn lock_request(conn: &mut PgConnection, code: &str) -> StoreResult<RequestRow> {
    let r = sqlx::query(
        "SELECT id, code, kind, title, status, requested_by, portfolio_office, amount_minor, currency,
                subject_id, payload
           FROM approval_requests WHERE code = $1 FOR UPDATE",
    )
    .bind(code)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(|| DomainError::not_found("approval request", code))?;
    request_row(&r)
}

async fn lock_request_by_id(conn: &mut PgConnection, id: Uuid) -> StoreResult<RequestRow> {
    let r = sqlx::query(
        "SELECT id, code, kind, title, status, requested_by, portfolio_office, amount_minor, currency,
                subject_id, payload
           FROM approval_requests WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_one(&mut *conn)
    .await?;
    request_row(&r)
}

fn request_row(r: &sqlx::postgres::PgRow) -> StoreResult<RequestRow> {
    let amount = match (
        r.try_get::<Option<i64>, _>("amount_minor")?,
        r.try_get::<Option<String>, _>("currency")?,
    ) {
        (Some(m), Some(c)) => Some(Money::new(m, orbital_core::Currency::new(&c)?)),
        _ => None,
    };
    Ok(RequestRow {
        id: r.try_get("id")?,
        code: r.try_get("code")?,
        kind: parse(&r.try_get::<String, _>("kind")?)?,
        title: r.try_get("title")?,
        status: parse(&r.try_get::<String, _>("status")?)?,
        requested_by: r.try_get("requested_by")?,
        portfolio: parse(&r.try_get::<String, _>("portfolio_office")?)?,
        amount,
        subject_id: r.try_get("subject_id")?,
        payload: r.try_get("payload")?,
    })
}

async fn load_steps(
    conn: &mut PgConnection,
    request_id: Uuid,
) -> StoreResult<Vec<(Uuid, StepState)>> {
    let rows = sqlx::query(
        "SELECT id, sequence, kind, approver_kind, office_code, status FROM approval_steps
          WHERE request_id = $1 ORDER BY sequence",
    )
    .bind(request_id)
    .fetch_all(&mut *conn)
    .await?;
    rows.into_iter()
        .map(|r| {
            let approver = match r.try_get::<Option<String>, _>("office_code")? {
                Some(o) => Approver::Office(parse(&o)?),
                None => Approver::Board,
            };
            Ok((
                r.try_get("id")?,
                StepState {
                    sequence: u16::try_from(r.try_get::<i16, _>("sequence")?).unwrap_or(0),
                    kind: parse(&r.try_get::<String, _>("kind")?)?,
                    approver,
                    status: parse(&r.try_get::<String, _>("status")?)?,
                },
            ))
        })
        .collect()
}

async fn hold_active(
    conn: &mut PgConnection,
    request_id: Uuid,
    subject_id: Option<Uuid>,
) -> StoreResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM safety_holds WHERE released_at IS NULL
                          AND ((subject_type = 'approval_request' AND subject_id = $1)
                            OR (subject_type = 'project' AND $2::uuid IS NOT NULL AND subject_id = $2)))",
    )
    .bind(request_id)
    .bind(subject_id)
    .fetch_one(&mut *conn)
    .await?)
}

/// The employee responsible for implementing a request's outcome: the
/// requester, else the holder of the portfolio office, else the CEO.
async fn responsible_employee(
    conn: &mut PgConnection,
    request: &RequestRow,
) -> StoreResult<EmployeeId> {
    let id: Option<Uuid> = sqlx::query_scalar(
        "SELECT coalesce(
            (SELECT employee_id FROM users WHERE id = $1),
            (SELECT employee_id FROM executive_appointments WHERE office_code = $2 AND ended_on IS NULL),
            (SELECT employee_id FROM executive_appointments WHERE office_code = 'ceo' AND ended_on IS NULL))",
    )
    .bind(request.requested_by)
    .bind(request.portfolio.as_str())
    .fetch_one(&mut *conn)
    .await?;
    id.map(EmployeeId::from_uuid)
        .ok_or_else(|| DomainError::invariant("no responsible employee can be identified").into())
}

/// Sends a system notification message to the holder of `office`.
async fn notify_office(
    conn: &mut PgConnection,
    sender: Uuid,
    office: ExecutiveOffice,
    subject: &str,
    body: &str,
    code: &str,
) -> StoreResult<()> {
    sqlx::query(
        "INSERT INTO messages (id, sender_user_id, recipient_user_id, subject, body, related_entity_type, related_entity_code)
         SELECT $1, $2, u.id, $3, $4, 'approval_request', $5
           FROM executive_appointments a JOIN users u ON u.employee_id = a.employee_id
          WHERE a.office_code = $6 AND a.ended_on IS NULL AND u.is_active",
    )
    .bind(Uuid::now_v7())
    .bind(sender)
    .bind(subject)
    .bind(body)
    .bind(code)
    .bind(office.as_str())
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Writes step changes, opens a board resolution when the board step becomes
/// pending, and notifies the next approver.
// Internal transactional helper: every argument is required context.
#[allow(clippy::too_many_arguments)]
async fn persist_steps(
    conn: &mut PgConnection,
    actor: &Actor,
    request: &RequestRow,
    before: &[(Uuid, StepState)],
    after: &[StepState],
    decided_sequence: Option<u16>,
    comment: Option<&str>,
    today: NaiveDate,
) -> StoreResult<()> {
    for ((id, old), new) in before.iter().zip(after) {
        if old.status == new.status {
            continue;
        }
        let decided = Some(new.sequence) == decided_sequence;
        sqlx::query(
            "UPDATE approval_steps
                SET status = $2,
                    pending_since = CASE WHEN $2 = 'pending' THEN now() ELSE pending_since END,
                    decided_by = CASE WHEN $3 THEN $4 ELSE decided_by END,
                    decided_at = CASE WHEN $3 OR $2 IN ('approved', 'rejected') THEN now() ELSE decided_at END,
                    comment = CASE WHEN $3 THEN $5 ELSE comment END
              WHERE id = $1",
        )
        .bind(id)
        .bind(new.status.as_str())
        .bind(decided)
        .bind(actor.user_id.map(|u| u.0))
        .bind(comment)
        .execute(&mut *conn)
        .await?;
        if new.status == StepStatus::Pending {
            match new.approver {
                Approver::Office(office) => {
                    notify_office(
                        conn,
                        request.requested_by,
                        office,
                        &format!("Approval required: {} {}", request.code, request.title),
                        &format!(
                            "Step {} of {} is awaiting a decision by the {}.",
                            new.sequence,
                            request.code,
                            office.label()
                        ),
                        &request.code,
                    )
                    .await?;
                }
                Approver::Board => {
                    let responsible = responsible_employee(conn, request).await?;
                    let meeting: Option<Uuid> = sqlx::query_scalar(
                        "SELECT id FROM meetings WHERE body = 'board' AND status = 'scheduled' AND scheduled_start >= now()
                          ORDER BY scheduled_start LIMIT 1",
                    )
                    .fetch_optional(&mut *conn)
                    .await?;
                    let amount = request
                        .amount
                        .map(|m| m.format_full())
                        .unwrap_or_else(|| "no amount".into());
                    let text = format!(
                        "RESOLVED that the Board of Directors approves {} \"{}\" ({}), as recommended by the executive review chain recorded under {}.",
                        request.kind.label().to_lowercase(),
                        request.title,
                        amount,
                        request.code
                    );
                    let (resolution_id, _) = insert_resolution(
                        conn,
                        actor,
                        &format!("Approve {}", request.title),
                        &text,
                        meeting,
                        responsible.0,
                        Some(request.id),
                        today.year(),
                    )
                    .await?;
                    if let Some(meeting) = meeting {
                        sqlx::query(
                            "INSERT INTO agenda_items (id, meeting_id, position, title, description, item_type, resolution_id)
                             VALUES ($1, $2, (SELECT coalesce(max(position), 0) + 1 FROM agenda_items WHERE meeting_id = $2),
                                     $3, $4, 'decision', $5)",
                        )
                        .bind(Uuid::now_v7())
                        .bind(meeting)
                        .bind(format!("Approve {}", request.title))
                        .bind(format!("Board decision required for {}", request.code))
                        .bind(resolution_id)
                        .execute(&mut *conn)
                        .await?;
                    }
                    sqlx::query("UPDATE approval_steps SET resolution_id = $2 WHERE id = $1")
                        .bind(id)
                        .bind(resolution_id)
                        .execute(&mut *conn)
                        .await?;
                }
            }
        }
    }
    Ok(())
}

/// Re-derives the request status from steps and holds, persisting changes and
/// finalising newly approved or rejected requests.
async fn refresh_status(
    conn: &mut PgConnection,
    actor: &Actor,
    request: &RequestRow,
    board_decision_recorded: bool,
    today: NaiveDate,
) -> StoreResult<RequestStatus> {
    let steps: Vec<StepState> = load_steps(conn, request.id)
        .await?
        .into_iter()
        .map(|(_, s)| s)
        .collect();
    let held = hold_active(conn, request.id, request.subject_id).await?;
    let status = engine::derive_status(&steps, held, request.status == RequestStatus::Withdrawn);
    if status != request.status {
        sqlx::query(
            "UPDATE approval_requests SET status = $2,
                    decided_at = CASE WHEN $2 IN ('approved', 'rejected', 'withdrawn') THEN now() ELSE NULL END
              WHERE id = $1",
        )
        .bind(request.id)
        .bind(status.as_str())
        .execute(&mut *conn)
        .await?;
        audit::append(
            conn,
            actor,
            AuditEntry::new(
                "approvals.request.status",
                "approval_request",
                &request.code,
                format!("{} is now {}", request.code, status.label()),
            ),
        )
        .await?;
        if matches!(status, RequestStatus::Approved | RequestStatus::Rejected) {
            finalise(
                conn,
                actor,
                request,
                status,
                &steps,
                board_decision_recorded,
                today,
            )
            .await?;
        }
    }
    Ok(status)
}

async fn finalise(
    conn: &mut PgConnection,
    actor: &Actor,
    request: &RequestRow,
    status: RequestStatus,
    steps: &[StepState],
    board_decision_recorded: bool,
    today: NaiveDate,
) -> StoreResult<()> {
    let deciding = steps
        .iter()
        .rev()
        .find(|s| matches!(s.status, StepStatus::Approved | StepStatus::Rejected))
        .copied();
    let decided_by_board = deciding.is_some_and(|s| s.approver == Approver::Board);
    if !(decided_by_board && board_decision_recorded) {
        let trail = sqlx::query(
            "SELECT s.sequence, s.kind, coalesce(o.abbreviation, 'Board') AS approver, s.status, s.purpose,
                    u.display_name AS decided_by, s.decided_at, s.comment
               FROM approval_steps s LEFT JOIN executive_offices o ON o.code = s.office_code
               LEFT JOIN users u ON u.id = s.decided_by
              WHERE s.request_id = $1 ORDER BY s.sequence",
        )
        .bind(request.id)
        .fetch_all(&mut *conn)
        .await?;
        let mut dossier = format!(
            "Decision dossier for {} — {}\nKind: {}\nAmount: {}\nOutcome: {}\n\nReview trail:\n",
            request.code,
            request.title,
            request.kind.label(),
            request
                .amount
                .map(|m| m.format_full())
                .unwrap_or_else(|| "n/a".into()),
            status.label()
        );
        for r in &trail {
            dossier.push_str(&format!(
                "  {}. {} — {} — {} by {} at {}{}\n",
                r.try_get::<i16, _>("sequence")?,
                r.try_get::<String, _>("approver")?,
                r.try_get::<String, _>("purpose")?,
                r.try_get::<String, _>("status")?,
                r.try_get::<Option<String>, _>("decided_by")?
                    .unwrap_or_else(|| "-".into()),
                r.try_get::<Option<DateTime<Utc>>, _>("decided_at")?
                    .map(|d| d.to_rfc3339())
                    .unwrap_or_else(|| "-".into()),
                r.try_get::<Option<String>, _>("comment")?
                    .map(|c| format!(" — \"{c}\""))
                    .unwrap_or_default(),
            ));
        }
        let (doc, _) = create_document(
            conn,
            actor,
            &format!("Decision dossier {}", request.code),
            DocumentType::DecisionDossier,
            &dossier,
            today.year(),
        )
        .await?;
        let responsible = responsible_employee(conn, request).await?;
        let (body, office) = match deciding.map(|s| s.approver) {
            Some(Approver::Office(o)) => (DecisionBody::Executive, Some(o)),
            _ => (DecisionBody::Board, None),
        };
        let title = if status == RequestStatus::Approved {
            format!("Approved: {}", request.title)
        } else {
            format!("Rejected: {}", request.title)
        };
        record_decision(
            conn,
            actor,
            &title,
            &format!(
                "Outcome of approval request {} ({}).",
                request.code,
                request.kind.label()
            ),
            today,
            responsible,
            DecisionSource {
                body,
                office,
                resolution_id: None,
                approval_request_id: Some(request.id),
            },
            &[doc],
        )
        .await?;
    }
    if status == RequestStatus::Approved {
        let amount = request.amount;
        match request.kind {
            RequestKind::ProgrammeProposal => {
                let proposal: ProgrammeProposal = serde_json::from_value(request.payload.clone())
                    .map_err(|e| {
                    DomainError::validation(format!("invalid programme proposal: {e}"))
                })?;
                programmes::create_from_proposal(conn, actor, request.id, &proposal, today).await?;
            }
            RequestKind::BudgetAllocation => {
                if let Some(amount) = amount {
                    finance::apply_budget_allocation(
                        conn,
                        actor,
                        request.id,
                        &request.payload,
                        amount,
                        today,
                    )
                    .await?;
                }
            }
            RequestKind::Expenditure => {
                if let Some(amount) = amount {
                    finance::apply_expenditure(
                        conn,
                        actor,
                        request.id,
                        &request.payload,
                        amount,
                        today,
                    )
                    .await?;
                }
            }
            RequestKind::TechnicalChange | RequestKind::SafetyWaiver | RequestKind::Policy => {}
        }
    }
    Ok(())
}

/// Applies a closed Board resolution to its approval request.
pub(crate) async fn apply_board_outcome(
    conn: &mut PgConnection,
    actor: &Actor,
    request_id: Uuid,
    resolution_id: Uuid,
    outcome: ResolutionStatus,
    today: NaiveDate,
) -> StoreResult<()> {
    let request = lock_request_by_id(conn, request_id).await?;
    let before = load_steps(conn, request_id).await?;
    let sequence: Option<i16> = sqlx::query_scalar(
        "SELECT sequence FROM approval_steps WHERE request_id = $1 AND resolution_id = $2 AND status = 'pending'",
    )
    .bind(request_id)
    .bind(resolution_id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some(sequence) = sequence else {
        return Ok(());
    };
    let mut after: Vec<StepState> = before.iter().map(|(_, s)| *s).collect();
    let sequence = u16::try_from(sequence).unwrap_or(0);
    engine::decide_by_board(&mut after, sequence, outcome)?;
    persist_steps(
        conn,
        actor,
        &request,
        &before,
        &after,
        Some(sequence),
        Some(&format!("Board resolution {}", outcome.label())),
        today,
    )
    .await?;
    audit::append(
        conn,
        actor,
        AuditEntry::new(
            "approvals.step.board",
            "approval_request",
            &request.code,
            format!("Board decided step {sequence}: {}", outcome.label()),
        ),
    )
    .await?;
    refresh_status(conn, actor, &request, true, today).await?;
    Ok(())
}

impl Store {
    /// Submits a request; routing determines the review chain. Returns its code.
    pub async fn submit_request(
        &self,
        actor: &Actor,
        request: NewRequest,
        today: NaiveDate,
    ) -> StoreResult<String> {
        actor.require(Permission::ApprovalsRequest)?;
        let requester = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("requests must come from a user account"))?;
        let title = short_text("title", &request.title, 200)?;
        let description = long_text("description", &request.description, 8000)?;
        let profile = self.profile().await?;
        let currency = profile.currency()?;
        let authority = self.authority_matrix().await?;
        let amount = match request.amount_major {
            Some(major) => Some(Money::from_major(major, currency)?),
            None => None,
        };
        if request.kind == RequestKind::ProgrammeProposal {
            let proposal: ProgrammeProposal = serde_json::from_value(request.payload.clone())
                .map_err(|e| DomainError::validation(format!("invalid programme proposal: {e}")))?;
            let total = proposal.validate(currency)?;
            if Some(total) != amount {
                return Err(DomainError::validation(format!(
                    "the requested amount must equal the total of the proposed projects ({})",
                    total.format_full()
                ))
                .into());
            }
        }
        let steps = plan_route(
            &RoutingInput {
                kind: request.kind,
                portfolio_office: request.portfolio_office,
                requester_office: actor.office,
                amount,
                safety_critical: request.safety_critical
                    || request.kind == RequestKind::SafetyWaiver,
                board_required: request.board_required,
            },
            &authority,
        )?;
        let mut tx = self.pool.begin().await?;
        let subject: Option<Uuid> = match request
            .subject_project_code
            .as_deref()
            .filter(|c| !c.is_empty())
        {
            Some(code) => Some(
                sqlx::query_scalar("SELECT id FROM projects WHERE code = $1")
                    .bind(code)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| DomainError::not_found("project", code))?,
            ),
            None => None,
        };
        let id = Uuid::now_v7();
        let code: String = sqlx::query_scalar(
            "INSERT INTO approval_requests (id, code, kind, title, description, requested_by, requester_office,
                         portfolio_office, amount_minor, currency, safety_critical, board_required, subject_type,
                         subject_id, payload)
             VALUES ($1, next_code('APR', $2, 4), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
             RETURNING code",
        )
        .bind(id)
        .bind(today.year())
        .bind(request.kind.as_str())
        .bind(&title)
        .bind(&description)
        .bind(requester.0)
        .bind(actor.office.map(|o| o.as_str()))
        .bind(request.portfolio_office.as_str())
        .bind(amount.map(|a| a.minor()))
        .bind(amount.map(|a| a.currency().code().to_owned()))
        .bind(request.safety_critical || request.kind == RequestKind::SafetyWaiver)
        .bind(request.board_required)
        .bind(subject.map(|_| "project"))
        .bind(subject)
        .bind(&request.payload)
        .fetch_one(&mut *tx)
        .await?;
        for step in &steps {
            let (approver_kind, office) = match step.approver {
                Approver::Office(o) => ("office", Some(o.as_str())),
                Approver::Board => ("board", None),
            };
            sqlx::query(
                "INSERT INTO approval_steps (id, request_id, sequence, kind, approver_kind, office_code, purpose, status)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, 'waiting')",
            )
            .bind(Uuid::now_v7())
            .bind(id)
            .bind(i16::try_from(step.sequence).unwrap_or(i16::MAX))
            .bind(step.kind.as_str())
            .bind(approver_kind)
            .bind(office)
            .bind(&step.purpose)
            .execute(&mut *tx)
            .await?;
        }
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new("approvals.request.submit", "approval_request", &code, format!("Submitted {}: {title}", request.kind.label()))
                .with_details(serde_json::json!({
                    "amount_minor": amount.map(|a| a.minor()),
                    "route": steps.iter().map(|s| format!("{} {}", s.approver.label(), s.kind.as_str())).collect::<Vec<_>>(),
                })),
        )
        .await?;
        // Activate the first step (this also notifies or raises a resolution).
        let row = lock_request(&mut tx, &code).await?;
        let before = load_steps(&mut tx, id).await?;
        let after = engine::initial_states(&steps);
        persist_steps(&mut tx, actor, &row, &before, &after, None, None, today).await?;
        let held = hold_active(&mut tx, id, subject).await?;
        if held {
            refresh_status(&mut tx, actor, &row, false, today).await?;
        }
        tx.commit().await?;
        Ok(code)
    }

    /// Decides the pending step `sequence` of a request. Returns the request
    /// status afterwards.
    pub async fn decide_step(
        &self,
        actor: &Actor,
        code: &str,
        sequence: u16,
        decision: StepDecision,
        comment: Option<&str>,
        today: NaiveDate,
    ) -> StoreResult<RequestStatus> {
        actor.require(Permission::ApprovalsDecide)?;
        let user = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("decisions must be taken by a user"))?;
        let comment = comment.map(str::trim).filter(|c| !c.is_empty());
        if let Some(c) = comment {
            long_text("comment", c, 4000)?;
        }
        if decision == StepDecision::Reject && comment.is_none() {
            return Err(DomainError::validation("a rejection must explain the reason").into());
        }
        let mut tx = self.pool.begin().await?;
        let request = lock_request(&mut tx, code).await?;
        if request.status.is_final() {
            return Err(DomainError::conflict(format!(
                "{code} is already {}",
                request.status.label()
            ))
            .into());
        }
        let before = load_steps(&mut tx, request.id).await?;
        let mut after: Vec<StepState> = before.iter().map(|(_, s)| *s).collect();
        let held = hold_active(&mut tx, request.id, request.subject_id).await?;
        engine::decide(
            &mut after,
            sequence,
            &DecisionActor {
                user,
                office: actor.office,
                is_human: actor.is_human,
                is_requester: request.requested_by == user.0,
            },
            decision,
            held,
        )?;
        persist_steps(
            &mut tx,
            actor,
            &request,
            &before,
            &after,
            Some(sequence),
            comment,
            today,
        )
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new("approvals.step.decide", "approval_request", code, format!("Step {sequence} {}", decision.label().to_lowercase()))
                .with_details(serde_json::json!({"sequence": sequence, "decision": decision.as_str(), "comment": comment})),
        )
        .await?;
        let status = refresh_status(&mut tx, actor, &request, false, today).await?;
        tx.commit().await?;
        Ok(status)
    }

    /// Withdraws the actor's own undecided request.
    pub async fn withdraw_request(&self, actor: &Actor, code: &str) -> StoreResult<()> {
        let user = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("not a user account"))?;
        let mut tx = self.pool.begin().await?;
        let request = lock_request(&mut tx, code).await?;
        if request.requested_by != user.0 {
            return Err(DomainError::forbidden("only the requester can withdraw a request").into());
        }
        let before = load_steps(&mut tx, request.id).await?;
        let mut after: Vec<StepState> = before.iter().map(|(_, s)| *s).collect();
        engine::withdraw(&mut after)?;
        for ((id, old), new) in before.iter().zip(&after) {
            if old.status != new.status {
                sqlx::query("UPDATE approval_steps SET status = $2 WHERE id = $1")
                    .bind(id)
                    .bind(new.status.as_str())
                    .execute(&mut *tx)
                    .await?;
            }
        }
        sqlx::query(
            "UPDATE approval_requests SET status = 'withdrawn', decided_at = now() WHERE id = $1",
        )
        .bind(request.id)
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "approvals.request.withdraw",
                "approval_request",
                code,
                "Withdrew request",
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Requests visible to the actor: everything with `approvals.read_all`,
    /// otherwise the actor's own requests and those awaiting their office.
    pub async fn requests(
        &self,
        actor: &Actor,
        filter: &RequestFilter,
        page: PageRequest,
    ) -> StoreResult<Page<RequestSummary>> {
        let all = actor.can(Permission::ApprovalsReadAll);
        let user = actor.user_id.map(|u| u.0);
        let office = actor.office.map(|o| o.as_str());
        let total: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM approval_requests r
              WHERE ($1 OR r.requested_by = $2 OR EXISTS (SELECT 1 FROM approval_steps s WHERE s.request_id = r.id
                                                              AND s.status = 'pending' AND s.office_code = $3))
                AND ($4::text IS NULL OR r.status = $4) AND ($5::text IS NULL OR r.kind = $5)",
        )
        .bind(all)
        .bind(user)
        .bind(office)
        .bind(filter.status.map(|s| s.as_str()))
        .bind(filter.kind.map(|k| k.as_str()))
        .fetch_one(&self.pool)
        .await?;
        let items = sqlx::query_as::<_, RequestSummary>(
            "SELECT r.id, r.code, r.kind, r.title, r.status, r.portfolio_office, u.display_name AS requester,
                    r.amount_minor, r.currency, r.safety_critical, r.submitted_at, r.decided_at,
                    p.sequence AS pending_sequence, coalesce(p.office_code, CASE WHEN p.id IS NOT NULL THEN 'board' END) AS pending_approver
               FROM approval_requests r JOIN users u ON u.id = r.requested_by
               LEFT JOIN approval_steps p ON p.request_id = r.id AND p.status = 'pending'
              WHERE ($1 OR r.requested_by = $2 OR p.office_code = $3)
                AND ($4::text IS NULL OR r.status = $4) AND ($5::text IS NULL OR r.kind = $5)
              ORDER BY r.submitted_at DESC LIMIT $6 OFFSET $7",
        )
        .bind(all)
        .bind(user)
        .bind(office)
        .bind(filter.status.map(|s| s.as_str()))
        .bind(filter.kind.map(|k| k.as_str()))
        .bind(page.limit())
        .bind(page.offset())
        .fetch_all(&self.pool)
        .await?;
        Ok(Page::new(items, u64::try_from(total).unwrap_or(0), page))
    }

    /// Requests whose pending step belongs to `office` (the office's queue).
    pub async fn approval_queue(
        &self,
        office: ExecutiveOffice,
    ) -> StoreResult<Vec<RequestSummary>> {
        Ok(sqlx::query_as::<_, RequestSummary>(
            "SELECT r.id, r.code, r.kind, r.title, r.status, r.portfolio_office, u.display_name AS requester,
                    r.amount_minor, r.currency, r.safety_critical, r.submitted_at, r.decided_at,
                    p.sequence AS pending_sequence, p.office_code AS pending_approver
               FROM approval_steps p JOIN approval_requests r ON r.id = p.request_id
               JOIN users u ON u.id = r.requested_by
              WHERE p.status = 'pending' AND p.office_code = $1
              ORDER BY p.pending_since",
        )
        .bind(office.as_str())
        .fetch_all(&self.pool)
        .await?)
    }

    /// A request with its chain, holds and outcome. Visible to its requester,
    /// to holders of a step's office and to `approvals.read_all`.
    pub async fn request(&self, actor: &Actor, code: &str) -> StoreResult<RequestDetail> {
        let summary = sqlx::query_as::<_, RequestSummary>(
            "SELECT r.id, r.code, r.kind, r.title, r.status, r.portfolio_office, u.display_name AS requester,
                    r.amount_minor, r.currency, r.safety_critical, r.submitted_at, r.decided_at,
                    p.sequence AS pending_sequence, coalesce(p.office_code, CASE WHEN p.id IS NOT NULL THEN 'board' END) AS pending_approver
               FROM approval_requests r JOIN users u ON u.id = r.requested_by
               LEFT JOIN approval_steps p ON p.request_id = r.id AND p.status = 'pending'
              WHERE r.code = $1",
        )
        .bind(code)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| DomainError::not_found("approval request", code))?;
        let row = sqlx::query(
            "SELECT r.description, r.payload, r.requested_by, pr.code AS project_code,
                    (SELECT d.code FROM decisions d WHERE d.approval_request_id = r.id ORDER BY d.created_at DESC LIMIT 1) AS decision_code,
                    (SELECT g.code FROM programmes g WHERE g.approval_request_id = r.id) AS programme_code,
                    EXISTS (SELECT 1 FROM approval_steps s WHERE s.request_id = r.id AND s.office_code = $2) AS involves_office
               FROM approval_requests r LEFT JOIN projects pr ON pr.id = r.subject_id WHERE r.id = $1",
        )
        .bind(summary.id)
        .bind(actor.office.map(|o| o.as_str()))
        .fetch_one(&self.pool)
        .await?;
        let requested_by: Uuid = row.try_get("requested_by")?;
        let involves: bool = row.try_get("involves_office")?;
        if !(actor.can(Permission::ApprovalsReadAll)
            || actor.user_id.map(|u| u.0) == Some(requested_by)
            || involves)
        {
            return Err(DomainError::forbidden("you are not involved in this request").into());
        }
        let steps = sqlx::query(
            "SELECT s.sequence, s.kind, s.office_code, s.purpose, s.status, u.display_name AS decided_by,
                    s.decided_at, s.comment, r.code AS resolution_code, s.pending_since
               FROM approval_steps s LEFT JOIN users u ON u.id = s.decided_by
               LEFT JOIN resolutions r ON r.id = s.resolution_id
              WHERE s.request_id = $1 ORDER BY s.sequence",
        )
        .bind(summary.id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|r| {
            Ok(StepView {
                sequence: r.try_get("sequence")?,
                kind: parse(&r.try_get::<String, _>("kind")?)?,
                approver: match r.try_get::<Option<String>, _>("office_code")? {
                    Some(o) => Approver::Office(parse(&o)?),
                    None => Approver::Board,
                },
                purpose: r.try_get("purpose")?,
                status: parse(&r.try_get::<String, _>("status")?)?,
                decided_by: r.try_get("decided_by")?,
                decided_at: r.try_get("decided_at")?,
                comment: r.try_get("comment")?,
                resolution_code: r.try_get("resolution_code")?,
                pending_since: r.try_get("pending_since")?,
            })
        })
        .collect::<StoreResult<Vec<_>>>()?;
        let holds = self.holds_for(summary.id).await?;
        Ok(RequestDetail {
            description: row.try_get("description")?,
            payload: row.try_get("payload")?,
            subject_project_code: row.try_get("project_code")?,
            decision_code: row.try_get("decision_code")?,
            programme_code: row.try_get("programme_code")?,
            steps,
            holds,
            summary,
        })
    }

    async fn holds_for(&self, request_id: Uuid) -> StoreResult<Vec<HoldView>> {
        Ok(sqlx::query_as::<_, HoldView>(
            "SELECT h.code, h.subject_type,
                    CASE h.subject_type WHEN 'approval_request' THEN q.code ELSE p.code END AS subject_code,
                    h.reason, pu.display_name AS placed_by, h.placed_at, ru.display_name AS released_by,
                    h.released_at, h.release_rationale
               FROM safety_holds h
               JOIN users pu ON pu.id = h.placed_by
               LEFT JOIN users ru ON ru.id = h.released_by
               LEFT JOIN approval_requests q ON h.subject_type = 'approval_request' AND q.id = h.subject_id
               LEFT JOIN projects p ON h.subject_type = 'project' AND p.id = h.subject_id
              WHERE (h.subject_type = 'approval_request' AND h.subject_id = $1)
                 OR (h.subject_type = 'project' AND h.subject_id = (SELECT subject_id FROM approval_requests WHERE id = $1))
              ORDER BY h.placed_at DESC",
        )
        .bind(request_id)
        .fetch_all(&self.pool)
        .await?)
    }

    /// Safety holds, newest first.
    pub async fn safety_holds(&self, active_only: bool) -> StoreResult<Vec<HoldView>> {
        Ok(sqlx::query_as::<_, HoldView>(
            "SELECT h.code, h.subject_type,
                    CASE h.subject_type WHEN 'approval_request' THEN q.code ELSE p.code END AS subject_code,
                    h.reason, pu.display_name AS placed_by, h.placed_at, ru.display_name AS released_by,
                    h.released_at, h.release_rationale
               FROM safety_holds h
               JOIN users pu ON pu.id = h.placed_by
               LEFT JOIN users ru ON ru.id = h.released_by
               LEFT JOIN approval_requests q ON h.subject_type = 'approval_request' AND q.id = h.subject_id
               LEFT JOIN projects p ON h.subject_type = 'project' AND p.id = h.subject_id
              WHERE NOT $1 OR h.released_at IS NULL
              ORDER BY h.released_at IS NULL DESC, h.placed_at DESC",
        )
        .bind(active_only)
        .fetch_all(&self.pool)
        .await?)
    }

    /// Places a CQSO safety hold. Returns its code.
    pub async fn place_safety_hold(
        &self,
        actor: &Actor,
        target: HoldTarget,
        reason: &str,
        today: NaiveDate,
    ) -> StoreResult<String> {
        actor.require(Permission::SafetyHold)?;
        safety::authorise(actor.office, actor.is_human)?;
        let user = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("not a user account"))?;
        let reason = safety::validate_rationale(reason)?;
        let mut tx = self.pool.begin().await?;
        let (subject_type, subject_id, subject_code) = match &target {
            HoldTarget::ApprovalRequest(code) => {
                let request = lock_request(&mut tx, code).await?;
                if request.status.is_final() {
                    return Err(DomainError::conflict(format!(
                        "{code} is already {}",
                        request.status.label()
                    ))
                    .into());
                }
                (HoldSubject::ApprovalRequest, request.id, code.clone())
            }
            HoldTarget::Project(code) => {
                let row = sqlx::query("SELECT id, status FROM projects WHERE code = $1 FOR UPDATE")
                    .bind(code)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| DomainError::not_found("project", code))?;
                let status: String = row.try_get("status")?;
                if matches!(status.as_str(), "completed" | "cancelled") {
                    return Err(DomainError::conflict("the project is closed").into());
                }
                (
                    HoldSubject::Project,
                    row.try_get::<Uuid, _>("id")?,
                    code.clone(),
                )
            }
        };
        let hold_code: String = sqlx::query_scalar(
            "INSERT INTO safety_holds (id, code, subject_type, subject_id, reason, placed_by)
             VALUES ($1, next_code('SH', $2, 3), $3, $4, $5, $6) RETURNING code",
        )
        .bind(Uuid::now_v7())
        .bind(today.year())
        .bind(subject_type.as_str())
        .bind(subject_id)
        .bind(&reason)
        .bind(user.0)
        .fetch_one(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "safety.hold.place",
                subject_type.as_str(),
                &subject_code,
                format!("Safety hold {hold_code} placed on {subject_code}"),
            )
            .with_details(serde_json::json!({"hold": hold_code, "reason": reason})),
        )
        .await?;
        self.refresh_after_hold(&mut tx, actor, subject_type, subject_id, true, today)
            .await?;
        tx.commit().await?;
        Ok(hold_code)
    }

    /// Releases a CQSO safety hold.
    pub async fn release_safety_hold(
        &self,
        actor: &Actor,
        hold_code: &str,
        rationale: &str,
        today: NaiveDate,
    ) -> StoreResult<()> {
        actor.require(Permission::SafetyHold)?;
        safety::authorise(actor.office, actor.is_human)?;
        let user = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("not a user account"))?;
        let rationale = safety::validate_rationale(rationale)?;
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query("SELECT subject_type, subject_id, released_at FROM safety_holds WHERE code = $1 FOR UPDATE")
            .bind(hold_code)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| DomainError::not_found("safety hold", hold_code))?;
        if row
            .try_get::<Option<DateTime<Utc>>, _>("released_at")?
            .is_some()
        {
            return Err(DomainError::conflict("the hold is already released").into());
        }
        let subject_type: HoldSubject = parse(&row.try_get::<String, _>("subject_type")?)?;
        let subject_id: Uuid = row.try_get("subject_id")?;
        sqlx::query("UPDATE safety_holds SET released_by = $2, released_at = now(), release_rationale = $3 WHERE code = $1")
            .bind(hold_code)
            .bind(user.0)
            .bind(&rationale)
            .execute(&mut *tx)
            .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "safety.hold.release",
                "safety_hold",
                hold_code,
                format!("Released safety hold {hold_code}"),
            )
            .with_details(serde_json::json!({"rationale": rationale})),
        )
        .await?;
        self.refresh_after_hold(&mut tx, actor, subject_type, subject_id, false, today)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    async fn refresh_after_hold(
        &self,
        conn: &mut PgConnection,
        actor: &Actor,
        subject_type: HoldSubject,
        subject_id: Uuid,
        placed: bool,
        today: NaiveDate,
    ) -> StoreResult<()> {
        let request_ids: Vec<Uuid> = match subject_type {
            HoldSubject::ApprovalRequest => vec![subject_id],
            HoldSubject::Project => {
                let other_holds: bool = sqlx::query_scalar(
                    "SELECT EXISTS (SELECT 1 FROM safety_holds WHERE subject_type = 'project' AND subject_id = $1 AND released_at IS NULL)",
                )
                .bind(subject_id)
                .fetch_one(&mut *conn)
                .await?;
                let new_status = if placed || other_holds {
                    "on_hold"
                } else {
                    "active"
                };
                sqlx::query("UPDATE projects SET status = $2, updated_at = now() WHERE id = $1 AND status IN ('active', 'on_hold', 'proposed')")
                    .bind(subject_id)
                    .bind(new_status)
                    .execute(&mut *conn)
                    .await?;
                sqlx::query_scalar(
                    "SELECT id FROM approval_requests WHERE subject_type = 'project' AND subject_id = $1
                       AND status IN ('in_review', 'on_hold')",
                )
                .bind(subject_id)
                .fetch_all(&mut *conn)
                .await?
            }
        };
        for id in request_ids {
            let request = lock_request_by_id(conn, id).await?;
            if !request.status.is_final() {
                refresh_status(conn, actor, &request, false, today).await?;
            }
        }
        Ok(())
    }

    /// Ids of a user's requests (for tests and dashboards).
    pub async fn request_codes_by_requester(&self, user: UserId) -> StoreResult<Vec<String>> {
        Ok(sqlx::query_scalar(
            "SELECT code FROM approval_requests WHERE requested_by = $1 ORDER BY submitted_at",
        )
        .bind(user.0)
        .fetch_all(&self.pool)
        .await?)
    }
}
