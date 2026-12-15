//! Executive management: profiles, delegated authority, reports, performance
//! reviews, the communication centre and calendars.

use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::Serialize;
use sqlx::Row;
use uuid::Uuid;

use orbital_core::audit::AuditEntry;
use orbital_core::validate::{long_text, short_text};
use orbital_core::{Currency, DomainError, Money};
use orbital_executive::authority::decision_domains;
use orbital_executive::reporting::{
    PerformanceRating, ReportStatus, ReviewStatus, is_overdue, report_transition,
};
use orbital_executive::{AuthorityMatrix, DecisionDomain};
use orbital_governance::BoardSeat;
use orbital_governance::decisions::DocumentType;
use orbital_organisation::ExecutiveOffice;
use orbital_security::Permission;

use crate::governance::{MeetingSummary, create_document};
use crate::organisation::{DepartmentSummary, DivisionSummary, EmployeeBrief, EmployeeView};
use crate::{Actor, Store, StoreResult, audit, parse};

/// An executive office with its holder, authority and organisation.
#[derive(Clone, Debug, Serialize)]
pub struct ExecutiveProfile {
    /// The office.
    pub office: ExecutiveOffice,
    /// Executive id code.
    pub executive_code: &'static str,
    /// Abbreviation.
    pub abbreviation: &'static str,
    /// Mandate.
    pub mandate: &'static str,
    /// Responsibilities.
    pub responsibilities: Vec<&'static str>,
    /// Reports to (`None` = Board).
    pub reports_to: Option<ExecutiveOffice>,
    /// Independent escalation route to the Board.
    pub independent_escalation: bool,
    /// Current holder.
    pub holder: Option<EmployeeView>,
    /// Holder's username.
    pub holder_username: Option<String>,
    /// Appointment date.
    pub appointed_on: Option<NaiveDate>,
    /// Term end.
    pub term_ends_on: Option<NaiveDate>,
    /// Delegated budget authority.
    pub authority_limit: Money,
    /// Decision domains.
    pub decision_domains: Vec<DecisionDomain>,
    /// Direct reports of the holder.
    pub direct_reports: Vec<EmployeeBrief>,
    /// Departments whose director reports to the office.
    pub departments: Vec<DepartmentSummary>,
    /// Divisions accountable to the office.
    pub divisions: Vec<DivisionSummary>,
}

/// A periodic report.
#[derive(Clone, Debug, Serialize)]
pub struct ReportView {
    /// Period label, e.g. `FY2026-27 Q2`.
    pub period_label: String,
    /// Due date.
    pub due_on: NaiveDate,
    /// Status.
    pub status: ReportStatus,
    /// Submission time.
    pub submitted_at: Option<DateTime<Utc>>,
    /// Report document.
    pub document_code: Option<String>,
    /// Overdue on the as-of date.
    pub overdue: bool,
    /// Submitted after its due date.
    pub late: bool,
}

/// A performance review.
#[derive(Clone, Debug, Serialize)]
pub struct ReviewView {
    /// Subject's name.
    pub subject: String,
    /// Subject's employee number.
    pub subject_number: String,
    /// Reviewer's name.
    pub reviewer: String,
    /// Period.
    pub period_label: String,
    /// Rating 1–5.
    pub rating: Option<i16>,
    /// Rating label.
    pub rating_label: Option<&'static str>,
    /// Summary.
    pub summary: String,
    /// Status.
    pub status: ReviewStatus,
    /// Completion date.
    pub completed_on: Option<NaiveDate>,
}

/// An internal message.
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct MessageView {
    /// Id.
    pub id: Uuid,
    /// Sender's name.
    pub sender: String,
    /// Recipient's name.
    pub recipient: String,
    /// Subject.
    pub subject: String,
    /// Body.
    pub body: String,
    /// Sent.
    pub sent_at: DateTime<Utc>,
    /// Read.
    pub read_at: Option<DateTime<Utc>>,
    /// Related record code (e.g. an approval request).
    pub related_entity_code: Option<String>,
}

/// A performance review to write or finalise.
#[derive(Clone, Debug)]
pub struct NewReview {
    /// Office whose holder is reviewed.
    pub subject_office: ExecutiveOffice,
    /// Review period, e.g. `FY2025-26`.
    pub period_label: String,
    /// Rating 1–5.
    pub rating: i64,
    /// Summary.
    pub summary: String,
    /// Whether to finalise (final reviews cannot be changed).
    pub finalise: bool,
}

/// A decided approval step (for approval history).
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct StepHistory {
    /// Request code.
    pub code: String,
    /// Request title.
    pub title: String,
    /// Step number.
    pub sequence: i16,
    /// Step kind.
    pub kind: String,
    /// Step status.
    pub status: String,
    /// Decision time.
    pub decided_at: Option<DateTime<Utc>>,
    /// Decider.
    pub decided_by: Option<String>,
    /// Comment.
    pub comment: Option<String>,
}

impl Store {
    /// The live delegation-of-authority matrix.
    pub async fn authority_matrix(&self) -> StoreResult<AuthorityMatrix> {
        let currency = self.profile().await?.currency()?;
        let rows = sqlx::query("SELECT office_code, limit_minor, currency FROM authority_limits")
            .fetch_all(&self.pool)
            .await?;
        let mut limits = Vec::with_capacity(rows.len());
        for r in rows {
            limits.push((
                parse::<ExecutiveOffice>(&r.try_get::<String, _>("office_code")?)?,
                Money::new(
                    r.try_get("limit_minor")?,
                    Currency::new(&r.try_get::<String, _>("currency")?)?,
                ),
            ));
        }
        Ok(AuthorityMatrix::from_limits(currency, limits)?)
    }

    /// An office's profile, holder, authority and organisation.
    pub async fn executive_profile(
        &self,
        office: ExecutiveOffice,
    ) -> StoreResult<ExecutiveProfile> {
        let p = office.profile();
        let row = sqlx::query(
            "SELECT e.employee_number, a.appointed_on, a.term_ends_on, u.username
               FROM executive_appointments a JOIN employees e ON e.id = a.employee_id
               LEFT JOIN users u ON u.employee_id = e.id
              WHERE a.office_code = $1 AND a.ended_on IS NULL",
        )
        .bind(office.as_str())
        .fetch_optional(&self.pool)
        .await?;
        let (holder, holder_username, appointed_on, term_ends_on) = match row {
            Some(r) => {
                let number: String = r.try_get("employee_number")?;
                (
                    Some(self.employee_profile(&number).await?.employee),
                    r.try_get("username")?,
                    r.try_get("appointed_on")?,
                    r.try_get("term_ends_on")?,
                )
            }
            None => (None, None, None, None),
        };
        let direct_reports = match &holder {
            Some(h) => self.direct_reports(h.id).await?,
            None => Vec::new(),
        };
        let departments = self
            .departments()
            .await?
            .into_iter()
            .filter(|d| d.line_office == office)
            .collect();
        let divisions = self
            .divisions(None)
            .await?
            .into_iter()
            .filter(|v| v.accountable_office == office)
            .collect();
        Ok(ExecutiveProfile {
            office,
            executive_code: p.executive_code,
            abbreviation: p.abbreviation,
            mandate: p.mandate,
            responsibilities: p.responsibilities.to_vec(),
            reports_to: p.reports_to,
            independent_escalation: p.independent_escalation,
            holder,
            holder_username,
            appointed_on,
            term_ends_on,
            authority_limit: self.authority_matrix().await?.limit(office),
            decision_domains: decision_domains(office).to_vec(),
            direct_reports,
            departments,
            divisions,
        })
    }

    /// An office's periodic reports.
    pub async fn executive_reports(
        &self,
        office: ExecutiveOffice,
        as_of: NaiveDate,
    ) -> StoreResult<Vec<ReportView>> {
        let rows = sqlx::query(
            "SELECT r.period_label, r.due_on, r.status, r.submitted_at, d.code AS document_code
               FROM executive_reports r LEFT JOIN documents d ON d.id = r.document_id
              WHERE r.office_code = $1 ORDER BY r.due_on",
        )
        .bind(office.as_str())
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                let status: ReportStatus = parse(&r.try_get::<String, _>("status")?)?;
                let due_on: NaiveDate = r.try_get("due_on")?;
                let submitted_at: Option<DateTime<Utc>> = r.try_get("submitted_at")?;
                Ok(ReportView {
                    period_label: r.try_get("period_label")?,
                    due_on,
                    status,
                    late: submitted_at.is_some_and(|s| s.date_naive() > due_on),
                    submitted_at,
                    document_code: r.try_get("document_code")?,
                    overdue: is_overdue(status, due_on, as_of),
                })
            })
            .collect()
    }

    /// Submits a periodic report; only the holder of `office` may do so.
    pub async fn submit_executive_report(
        &self,
        actor: &Actor,
        office: ExecutiveOffice,
        period_label: &str,
        body: &str,
        today: NaiveDate,
    ) -> StoreResult<()> {
        actor.require(Permission::ReportsSubmit)?;
        if !actor.holds(office) {
            return Err(DomainError::forbidden(format!(
                "only the {} can submit this report",
                office.abbreviation()
            ))
            .into());
        }
        let mut tx = self.pool.begin().await?;
        let status: String = sqlx::query_scalar(
            "SELECT status FROM executive_reports WHERE office_code = $1 AND period_label = $2 FOR UPDATE",
        )
        .bind(office.as_str())
        .bind(period_label)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| DomainError::not_found("report", period_label))?;
        report_transition(parse(&status)?, ReportStatus::Submitted)?;
        let (doc, _) = create_document(
            &mut tx,
            actor,
            &format!("{} report {period_label}", office.abbreviation()),
            DocumentType::ExecutiveReport,
            body,
            today.year(),
        )
        .await?;
        sqlx::query(
            "UPDATE executive_reports SET status = 'submitted', submitted_at = now(), document_id = $3
              WHERE office_code = $1 AND period_label = $2",
        )
        .bind(office.as_str())
        .bind(period_label)
        .bind(doc.0)
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "executive.report.submit",
                "executive_report",
                format!("{}/{period_label}", office.as_str()),
                format!(
                    "{} submitted the {period_label} report",
                    office.abbreviation()
                ),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Performance reviews of the holder of `office`.
    pub async fn performance_reviews_for(
        &self,
        office: ExecutiveOffice,
    ) -> StoreResult<Vec<ReviewView>> {
        let rows = sqlx::query(
            "SELECT s.given_name || ' ' || s.family_name AS subject, s.employee_number AS subject_number,
                    coalesce(re.given_name || ' ' || re.family_name, b.full_name) AS reviewer,
                    r.period_label, r.rating, r.summary, r.status, r.completed_on
               FROM performance_reviews r
               JOIN employees s ON s.id = r.subject_employee_id
               JOIN executive_appointments a ON a.employee_id = s.id AND a.ended_on IS NULL AND a.office_code = $1
               LEFT JOIN employees re ON re.id = r.reviewer_employee_id
               LEFT JOIN board_members b ON b.id = r.reviewer_member_id
              ORDER BY r.period_label DESC",
        )
        .bind(office.as_str())
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                let rating: Option<i16> = r.try_get("rating")?;
                Ok(ReviewView {
                    subject: r.try_get("subject")?,
                    subject_number: r.try_get("subject_number")?,
                    reviewer: r.try_get("reviewer")?,
                    period_label: r.try_get("period_label")?,
                    rating_label: rating
                        .and_then(|v| PerformanceRating::new(i64::from(v)).ok())
                        .map(PerformanceRating::label),
                    rating,
                    summary: r.try_get("summary")?,
                    status: parse(&r.try_get::<String, _>("status")?)?,
                    completed_on: r.try_get("completed_on")?,
                })
            })
            .collect()
    }

    /// Writes or finalises a performance review. Executives are reviewed by the
    /// CEO; the CEO is reviewed by the Chairperson of the Board.
    pub async fn write_performance_review(
        &self,
        actor: &Actor,
        review: NewReview,
        today: NaiveDate,
    ) -> StoreResult<()> {
        actor.require(Permission::ReviewsManage)?;
        let subject_office = review.subject_office;
        let finalise = review.finalise;
        let rating = PerformanceRating::new(review.rating)?;
        let summary = long_text("summary", &review.summary, 4000)?;
        let period = short_text("period", &review.period_label, 40)?;
        let authorised = if subject_office == ExecutiveOffice::Ceo {
            actor.seat == Some(BoardSeat::Chair)
        } else {
            actor.holds(ExecutiveOffice::Ceo)
        };
        if !authorised || !actor.is_human {
            return Err(
                DomainError::forbidden(if subject_office == ExecutiveOffice::Ceo {
                    "the CEO is reviewed by the Chairperson of the Board"
                } else {
                    "executives are reviewed by the CEO"
                })
                .into(),
            );
        }
        let subject = self.office_holder(subject_office).await?.ok_or_else(|| {
            DomainError::not_found("office holder", subject_office.abbreviation())
        })?;
        let mut tx = self.pool.begin().await?;
        let existing: Option<String> = sqlx::query_scalar(
            "SELECT status FROM performance_reviews WHERE subject_employee_id = $1 AND period_label = $2 FOR UPDATE",
        )
        .bind(subject.0)
        .bind(&period)
        .fetch_optional(&mut *tx)
        .await?;
        if existing.as_deref() == Some("final") {
            return Err(DomainError::conflict("this review is final").into());
        }
        sqlx::query(
            "INSERT INTO performance_reviews (id, subject_employee_id, reviewer_employee_id, reviewer_member_id,
                                              period_label, rating, summary, status, completed_on)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (subject_employee_id, period_label) DO UPDATE
                SET rating = EXCLUDED.rating, summary = EXCLUDED.summary, status = EXCLUDED.status,
                    completed_on = EXCLUDED.completed_on",
        )
        .bind(Uuid::now_v7())
        .bind(subject.0)
        .bind(if subject_office == ExecutiveOffice::Ceo { None } else { actor.employee_id.map(|e| e.0) })
        .bind(if subject_office == ExecutiveOffice::Ceo { actor.board_member_id.map(|b| b.0) } else { None })
        .bind(&period)
        .bind(i16::from(rating.value()))
        .bind(&summary)
        .bind(if finalise { "final" } else { "draft" })
        .bind(finalise.then_some(today))
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "executive.review.write",
                "performance_review",
                format!("{}/{period}", subject_office.as_str()),
                format!(
                    "{} review of the {} for {period}",
                    if finalise { "Final" } else { "Draft" },
                    subject_office.abbreviation()
                ),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// The actor's received messages, newest first.
    pub async fn inbox(&self, actor: &Actor, limit: i64) -> StoreResult<Vec<MessageView>> {
        let user = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("not a user account"))?;
        Ok(sqlx::query_as::<_, MessageView>(
            "SELECT m.id, s.display_name AS sender, r.display_name AS recipient, m.subject, m.body, m.sent_at,
                    m.read_at, m.related_entity_code
               FROM messages m JOIN users s ON s.id = m.sender_user_id JOIN users r ON r.id = m.recipient_user_id
              WHERE m.recipient_user_id = $1 ORDER BY m.sent_at DESC LIMIT $2",
        )
        .bind(user.0)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?)
    }

    /// The actor's sent messages, newest first.
    pub async fn sent_messages(&self, actor: &Actor, limit: i64) -> StoreResult<Vec<MessageView>> {
        let user = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("not a user account"))?;
        Ok(sqlx::query_as::<_, MessageView>(
            "SELECT m.id, s.display_name AS sender, r.display_name AS recipient, m.subject, m.body, m.sent_at,
                    m.read_at, m.related_entity_code
               FROM messages m JOIN users s ON s.id = m.sender_user_id JOIN users r ON r.id = m.recipient_user_id
              WHERE m.sender_user_id = $1 ORDER BY m.sent_at DESC LIMIT $2",
        )
        .bind(user.0)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?)
    }

    /// Unread message count.
    pub async fn unread_count(&self, actor: &Actor) -> StoreResult<i64> {
        let Some(user) = actor.user_id else {
            return Ok(0);
        };
        Ok(sqlx::query_scalar(
            "SELECT count(*) FROM messages WHERE recipient_user_id = $1 AND read_at IS NULL",
        )
        .bind(user.0)
        .fetch_one(&self.pool)
        .await?)
    }

    /// Sends a message to another user (requires `communications.send`).
    pub async fn send_message(
        &self,
        actor: &Actor,
        to_username: &str,
        subject: &str,
        body: &str,
    ) -> StoreResult<Uuid> {
        actor.require(Permission::CommunicationsSend)?;
        let sender = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("not a user account"))?;
        let subject = short_text("subject", subject, 200)?;
        let body = long_text("message", body, 8000)?;
        let recipient = self.user_id_by_username(to_username.trim()).await?;
        let id = Uuid::now_v7();
        let mut tx = self.pool.begin().await?;
        sqlx::query("INSERT INTO messages (id, sender_user_id, recipient_user_id, subject, body) VALUES ($1, $2, $3, $4, $5)")
            .bind(id)
            .bind(sender.0)
            .bind(recipient.0)
            .bind(&subject)
            .bind(&body)
            .execute(&mut *tx)
            .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "communications.message.send",
                "message",
                id.to_string(),
                format!("Message to {}", to_username.trim()),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(id)
    }

    /// Marks one of the actor's messages as read.
    pub async fn mark_message_read(&self, actor: &Actor, id: Uuid) -> StoreResult<()> {
        let user = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("not a user account"))?;
        sqlx::query("UPDATE messages SET read_at = coalesce(read_at, now()) WHERE id = $1 AND recipient_user_id = $2")
            .bind(id)
            .bind(user.0)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Upcoming meetings for an office holder: Executive Leadership Team
    /// meetings and any meeting they attend or present at.
    pub async fn executive_calendar(
        &self,
        office: ExecutiveOffice,
        from: DateTime<Utc>,
        limit: i64,
    ) -> StoreResult<Vec<MeetingSummary>> {
        Ok(sqlx::query_as::<_, MeetingSummary>(
            "SELECT m.id, m.code, m.body, c.code AS committee_code, m.title, m.scheduled_start, m.duration_minutes,
                    m.location, m.status,
                    (SELECT count(*) FROM agenda_items a WHERE a.meeting_id = m.id) AS agenda_items,
                    (SELECT mm.status FROM meeting_minutes mm WHERE mm.meeting_id = m.id) AS minutes_status
               FROM meetings m LEFT JOIN committees c ON c.id = m.committee_id
              WHERE m.status IN ('scheduled', 'in_progress') AND m.scheduled_start >= $2
                AND (m.body = 'executive_leadership_team'
                     OR EXISTS (SELECT 1 FROM meeting_attendees t JOIN executive_appointments a ON a.employee_id = t.employee_id
                                 WHERE t.meeting_id = m.id AND a.office_code = $1 AND a.ended_on IS NULL)
                     OR EXISTS (SELECT 1 FROM agenda_items g JOIN executive_appointments a ON a.employee_id = g.presenter_employee_id
                                 WHERE g.meeting_id = m.id AND a.office_code = $1 AND a.ended_on IS NULL))
              ORDER BY m.scheduled_start LIMIT $3",
        )
        .bind(office.as_str())
        .bind(from)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?)
    }

    /// Steps decided by an office, newest first.
    pub async fn approval_history(
        &self,
        office: ExecutiveOffice,
        limit: i64,
    ) -> StoreResult<Vec<StepHistory>> {
        Ok(sqlx::query_as::<_, StepHistory>(
            "SELECT r.code, r.title, s.sequence, s.kind, s.status, s.decided_at, u.display_name AS decided_by, s.comment
               FROM approval_steps s JOIN approval_requests r ON r.id = s.request_id
               LEFT JOIN users u ON u.id = s.decided_by
              WHERE s.office_code = $1 AND s.status IN ('approved', 'rejected')
              ORDER BY s.decided_at DESC NULLS LAST LIMIT $2",
        )
        .bind(office.as_str())
        .bind(limit)
        .fetch_all(&self.pool)
        .await?)
    }
}
