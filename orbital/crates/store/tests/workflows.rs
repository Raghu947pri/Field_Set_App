//! Workflow, authority and integrity tests against PostgreSQL.

use std::collections::BTreeSet;

use chrono::{NaiveDate, Utc};

use orbital_approvals::{RequestKind, RequestStatus, StepDecision};
use orbital_core::DomainError;
use orbital_governance::{ResolutionStatus, VoteChoice};
use orbital_organisation::ExecutiveOffice;
use orbital_security::policy::{LockoutPolicy, SessionPolicy};
use orbital_store::approvals::{NewRequest, RequestFilter};
use orbital_store::finance::NewExpenditure;
use orbital_store::seed::{SeedOptions, SeedReport};
use orbital_store::simulation::NewSimulationRun;
use orbital_store::testing::TestDb;
use orbital_store::{Actor, Store, StoreError};

fn today() -> NaiveDate {
    Utc::now().date_naive()
}

async fn seeded() -> Option<(TestDb, SeedReport)> {
    let db = TestDb::create().await.unwrap()?;
    let report = db
        .store
        .seed(SeedOptions {
            workforce_scale: 0.1,
            demo_password: Some("orbital-test-password-1".into()),
            ..SeedOptions::new(today())
        })
        .await
        .expect("seed");
    Some((db, report))
}

async fn actor_by_description(
    store: &Store,
    report: &SeedReport,
    prefix: &str,
    nth: usize,
) -> Actor {
    let user = report
        .users
        .iter()
        .filter(|u| u.description.starts_with(prefix))
        .nth(nth)
        .unwrap_or_else(|| panic!("no user described as {prefix}"));
    let id = store.user_id_by_username(&user.username).await.unwrap();
    store.actor_for_user(id).await.unwrap()
}

async fn office(store: &Store, report: &SeedReport, office: ExecutiveOffice) -> Actor {
    actor_by_description(store, report, office.executive_code(), 0).await
}

async fn request_code(store: &Store, title: &str) -> String {
    store
        .requests(
            &Actor::system(),
            &RequestFilter::default(),
            orbital_core::paging::PageRequest::new(Some(1), Some(100)),
        )
        .await
        .unwrap()
        .items
        .into_iter()
        .find(|r| r.title.starts_with(title))
        .unwrap_or_else(|| panic!("no request titled {title}"))
        .code
}

fn is_forbidden(e: &StoreError) -> bool {
    matches!(e.as_domain(), Some(DomainError::Forbidden(_)))
}

fn is_conflict(e: &StoreError) -> bool {
    matches!(e.as_domain(), Some(DomainError::Conflict(_)))
}

#[tokio::test]
async fn board_vote_completes_the_programme_approval_and_recusal_is_enforced() {
    let Some((db, report)) = seeded().await else {
        return;
    };
    let store = &db.store;
    let code = request_code(store, "Lunar Surface Exploration").await;
    let detail = store.request(&Actor::system(), &code).await.unwrap();
    let resolution = detail
        .steps
        .last()
        .unwrap()
        .resolution_code
        .clone()
        .expect("board resolution raised");

    let recused = actor_by_description(store, &report, "Industry Advisory", 0).await;
    let err = store
        .cast_vote(&recused, &resolution, VoteChoice::For, today())
        .await
        .unwrap_err();
    assert!(is_forbidden(&err), "recused member must not vote: {err}");
    let already = actor_by_description(store, &report, "Chairperson", 0).await;
    assert!(is_conflict(
        &store
            .cast_vote(&already, &resolution, VoteChoice::For, today())
            .await
            .unwrap_err()
    ));
    let ceo = office(store, &report, ExecutiveOffice::Ceo).await;
    assert!(
        is_forbidden(
            &store
                .cast_vote(&ceo, &resolution, VoteChoice::For, today())
                .await
                .unwrap_err()
        ),
        "executives do not vote"
    );

    let mut outcome = ResolutionStatus::Open;
    for (seat, nth) in [
        ("Independent Director", 1),
        ("Institutional", 0),
        ("Audit and Risk", 0),
        ("Technology and Innovation", 0),
    ] {
        let member = actor_by_description(store, &report, seat, nth).await;
        outcome = store
            .cast_vote(&member, &resolution, VoteChoice::For, today())
            .await
            .unwrap();
    }
    assert_eq!(
        outcome,
        ResolutionStatus::Passed,
        "auto-closed once all seven eligible members voted"
    );
    let tally = store.resolution(&resolution).await.unwrap().summary;
    assert_eq!((tally.eligible_voters, tally.votes_for), (Some(7), Some(7)));

    let detail = store.request(&Actor::system(), &code).await.unwrap();
    assert_eq!(detail.summary.status, RequestStatus::Approved);
    assert_eq!(detail.programme_code.as_deref(), Some("PRG-LSE"));
    let created = store
        .projects(
            &orbital_store::programmes::ProjectFilter {
                programme: Some("PRG-LSE".into()),
                ..Default::default()
            },
            today(),
        )
        .await
        .unwrap();
    assert_eq!(created.len(), 3);
    assert!(
        detail.decision_code.is_some(),
        "the Board decision is in the register"
    );
    assert_eq!(store.verify_audit_chain().await.unwrap(), None);
    db.cleanup().await.unwrap();
}

#[tokio::test]
async fn safety_holds_cannot_be_overridden() {
    let Some((db, report)) = seeded().await else {
        return;
    };
    let store = &db.store;
    let code = request_code(store, "OMV-2 upper-stage tank").await;
    let ceo = office(store, &report, ExecutiveOffice::Ceo).await;
    let cto = office(store, &report, ExecutiveOffice::Cto).await;
    let cqso = office(store, &report, ExecutiveOffice::Cqso).await;
    let admin = actor_by_description(store, &report, "Administrator", 0).await;

    // Only the CQSO may concur while the hold is active; the CTO is then still blocked.
    store
        .decide_step(
            &cqso,
            &code,
            2,
            StepDecision::Approve,
            Some("Concur once the stress review is complete."),
            today(),
        )
        .await
        .unwrap();
    let blocked = store
        .decide_step(
            &cto,
            &code,
            3,
            StepDecision::Approve,
            Some("Approve"),
            today(),
        )
        .await
        .unwrap_err();
    assert!(is_conflict(&blocked), "{blocked}");
    let hold = store
        .request(&Actor::system(), &code)
        .await
        .unwrap()
        .holds
        .into_iter()
        .find(|h| h.released_at.is_none())
        .unwrap();
    for actor in [&ceo, &cto, &admin] {
        let err = store
            .release_safety_hold(
                actor,
                &hold.code,
                "Releasing the hold for schedule reasons only.",
                today(),
            )
            .await
            .unwrap_err();
        assert!(is_forbidden(&err), "only the CQSO can release: {err}");
    }
    store
        .release_safety_hold(
            &cqso,
            &hold.code,
            "Independent stress review completed; margins acceptable.",
            today(),
        )
        .await
        .unwrap();
    let status = store
        .decide_step(
            &cto,
            &code,
            3,
            StepDecision::Approve,
            Some("Baseline change approved."),
            today(),
        )
        .await
        .unwrap();
    assert_eq!(status, RequestStatus::Approved);

    // A project-level hold blocks new spending requests on that project.
    let lp2 = store
        .projects(&Default::default(), today())
        .await
        .unwrap()
        .into_iter()
        .find(|p| p.name.starts_with("Launch Pad 2"))
        .unwrap();
    assert!(lp2.safety_hold);
    assert_eq!(lp2.health, orbital_programmes::Health::Red);
    let l_director = actor_by_description(store, &report, "Director, Infrastructure", 0).await;
    let spend = store
        .submit_request(
            &l_director,
            NewRequest {
                kind: RequestKind::Expenditure,
                title: "Pad 2 piping replacement materials".into(),
                description: "Replacement pipework".into(),
                portfolio_office: ExecutiveOffice::Cifo,
                amount_major: Some(2_000_000),
                safety_critical: false,
                board_required: false,
                subject_project_code: Some(lp2.code.clone()),
                payload: serde_json::json!({}),
            },
            today(),
        )
        .await
        .unwrap();
    let cifo = office(store, &report, ExecutiveOffice::Cifo).await;
    assert_eq!(
        store
            .request(&Actor::system(), &spend)
            .await
            .unwrap()
            .summary
            .status,
        RequestStatus::OnHold
    );
    assert!(is_conflict(
        &store
            .decide_step(&cifo, &spend, 1, StepDecision::Approve, Some("ok"), today())
            .await
            .unwrap_err()
    ));
    db.cleanup().await.unwrap();
}

#[tokio::test]
async fn role_and_office_boundaries_are_enforced() {
    let Some((db, report)) = seeded().await else {
        return;
    };
    let store = &db.store;
    let technician = actor_by_description(store, &report, "Technician", 0).await;
    let engineer = actor_by_description(store, &report, "Engineer", 0).await;
    let admin = actor_by_description(store, &report, "Administrator", 0).await;
    let cfo = office(store, &report, ExecutiveOffice::Cfo).await;
    let cto = office(store, &report, ExecutiveOffice::Cto).await;
    let ceo = office(store, &report, ExecutiveOffice::Ceo).await;
    let member = actor_by_description(store, &report, "Institutional", 0).await;

    let request = NewRequest {
        kind: RequestKind::Policy,
        title: "Test policy".into(),
        description: "Test".into(),
        portfolio_office: ExecutiveOffice::Cto,
        amount_major: None,
        safety_critical: false,
        board_required: false,
        subject_project_code: None,
        payload: serde_json::json!({}),
    };
    assert!(is_forbidden(
        &store
            .submit_request(&technician, request.clone(), today())
            .await
            .unwrap_err()
    ));
    let pending = request_code(store, "Autoclave").await;
    assert!(
        is_forbidden(
            &store
                .decide_step(&admin, &pending, 1, StepDecision::Approve, None, today())
                .await
                .unwrap_err()
        ),
        "administrators cannot approve"
    );
    assert!(
        is_forbidden(
            &store
                .decide_step(&cto, &pending, 1, StepDecision::Approve, None, today())
                .await
                .unwrap_err()
        ),
        "wrong office"
    );
    assert!(
        store.finance_summary(&admin, today()).await.is_err(),
        "administrators cannot see finance"
    );
    assert!(store.finance_summary(&cfo, today()).await.is_ok());

    let expenditure = NewExpenditure {
        division_code: "J1".into(),
        category: orbital_finance::BudgetCategory::Operations,
        project_code: None,
        amount_minor: 125_000,
        description: "Audit fees".into(),
        incurred_on: today(),
    };
    assert!(is_forbidden(
        &store
            .record_expenditure(&cto, expenditure.clone())
            .await
            .unwrap_err()
    ));
    store.record_expenditure(&cfo, expenditure).await.unwrap();

    let run = NewSimulationRun {
        model_id: "orbital.hohmann_transfer".into(),
        model_version: "1.0.0".into(),
        validation_status: "verified_analytic".into(),
        inputs: serde_json::json!({"r1_m": 7.0e6}),
        outputs: serde_json::json!({"total_dv_m_s": 1.0}),
        summary: "Test run".into(),
        duration_ms: 1,
        project_code: None,
    };
    assert!(is_forbidden(
        &store
            .save_simulation_run(&technician, run.clone(), today())
            .await
            .unwrap_err()
    ));
    let saved = store
        .save_simulation_run(&engineer, run, today())
        .await
        .unwrap();
    assert_eq!(
        store.simulation_run(&saved).await.unwrap().model_id,
        "orbital.hohmann_transfer"
    );

    let now = Utc::now();
    assert!(
        store
            .executive_dashboard(&cto, ExecutiveOffice::Cto, today(), now)
            .await
            .is_ok()
    );
    assert!(is_forbidden(
        &store
            .executive_dashboard(&cto, ExecutiveOffice::Cfo, today(), now)
            .await
            .unwrap_err()
    ));
    assert!(
        store
            .executive_dashboard(&ceo, ExecutiveOffice::Cfo, today(), now)
            .await
            .is_ok()
    );
    assert!(
        store
            .executive_dashboard(&member, ExecutiveOffice::Cmoo, today(), now)
            .await
            .is_ok(),
        "the Board sees every dashboard"
    );
    assert!(store.board_dashboard(&member, today(), now).await.is_ok());
    assert!(
        store
            .board_dashboard(&technician, today(), now)
            .await
            .is_err()
    );

    // Only the CEO writes executive reviews; only the Chair reviews the CEO.
    let review = orbital_store::executive::NewReview {
        subject_office: ExecutiveOffice::Cto,
        period_label: "TEST-1".into(),
        rating: 4,
        summary: "Strong year".into(),
        finalise: true,
    };
    assert!(
        store
            .write_performance_review(&cfo, review.clone(), today())
            .await
            .is_err()
    );
    store
        .write_performance_review(&ceo, review, today())
        .await
        .unwrap();
    db.cleanup().await.unwrap();
}

#[tokio::test]
async fn audit_log_is_append_only_and_tamper_evident() {
    let Some((db, _report)) = seeded().await else {
        return;
    };
    let store = &db.store;
    assert_eq!(store.verify_audit_chain().await.unwrap(), None);
    let update = sqlx::query("UPDATE audit_log SET summary = 'x' WHERE chain_seq = 3")
        .execute(store.pool())
        .await;
    assert!(update.is_err(), "updates are refused");
    assert!(
        sqlx::query("DELETE FROM audit_log")
            .execute(store.pool())
            .await
            .is_err(),
        "deletes are refused"
    );
    // Simulate an attacker with table-owner rights who bypasses the trigger.
    let mut conn = store.pool().acquire().await.unwrap();
    sqlx::query("ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_update")
        .execute(&mut *conn)
        .await
        .unwrap();
    sqlx::query("UPDATE audit_log SET summary = 'tampered' WHERE chain_seq = 3")
        .execute(&mut *conn)
        .await
        .unwrap();
    sqlx::query("ALTER TABLE audit_log ENABLE TRIGGER audit_log_no_update")
        .execute(&mut *conn)
        .await
        .unwrap();
    drop(conn); // return the connection so cleanup can close the pool
    assert_eq!(
        store.verify_audit_chain().await.unwrap(),
        Some(3),
        "tampering is detected at the altered entry"
    );
    db.cleanup().await.unwrap();
}

#[tokio::test]
async fn reporting_lines_sessions_and_lockout() {
    let Some((db, report)) = seeded().await else {
        return;
    };
    let store = &db.store;
    let chro = office(store, &report, ExecutiveOffice::Chro).await;
    // A staff member cannot manage a manager (domain rule and database trigger).
    let staff: String = sqlx::query_scalar("SELECT employee_number FROM employees WHERE hierarchy_level = 'staff' AND status = 'active' LIMIT 1")
        .fetch_one(store.pool()).await.unwrap();
    let manager: String = sqlx::query_scalar(
        "SELECT employee_number FROM employees WHERE hierarchy_level = 'manager' LIMIT 1",
    )
    .fetch_one(store.pool())
    .await
    .unwrap();
    let err = store
        .reassign_manager(&chro, &manager, &staff)
        .await
        .unwrap_err();
    assert!(
        matches!(err.as_domain(), Some(DomainError::Invariant(_))),
        "{err}"
    );
    let raw = sqlx::query("UPDATE employees SET manager_id = (SELECT id FROM employees WHERE employee_number = $1) WHERE employee_number = $2")
        .bind(&staff).bind(&manager).execute(store.pool()).await;
    assert!(
        raw.is_err(),
        "the database trigger rejects the inverted reporting line"
    );
    assert!(is_forbidden(
        &store
            .reassign_manager(
                &actor_by_description(store, &report, "Engineer", 0).await,
                &staff,
                &manager
            )
            .await
            .unwrap_err()
    ));

    // Sessions: issue, resolve, revoke.
    let user = store
        .user_id_by_username(&report.users[0].username)
        .await
        .unwrap();
    let issued = store
        .create_session(user, true, Some("127.0.0.1"), Some("test"))
        .await
        .unwrap();
    let policy = SessionPolicy::default();
    assert!(
        store
            .resolve_session(issued.token.expose(), &policy, Utc::now())
            .await
            .unwrap()
            .is_some()
    );
    assert!(
        store
            .resolve_session("not-a-token", &policy, Utc::now())
            .await
            .unwrap()
            .is_none()
    );
    store.revoke_session(issued.id).await.unwrap();
    assert!(
        store
            .resolve_session(issued.token.expose(), &policy, Utc::now())
            .await
            .unwrap()
            .is_none()
    );

    // Lockout after five failures.
    let lockout = LockoutPolicy::default();
    let mut locked = None;
    for _ in 0..5 {
        locked = store
            .register_login_failure(user, &lockout, Utc::now())
            .await
            .unwrap();
    }
    assert!(locked.is_some());
    assert!(
        store
            .auth_record_by_id(user)
            .await
            .unwrap()
            .locked_until
            .is_some()
    );
    db.cleanup().await.unwrap();
}

/// Every text-enum CHECK constraint in the schema accepts exactly the codes of
/// the matching Rust enum, so the two can never drift apart silently.
#[tokio::test]
async fn database_check_constraints_match_rust_enums() {
    let Some(db) = TestDb::create().await.unwrap() else {
        return;
    };
    fn codes<T: Copy>(all: &[T], f: fn(T) -> &'static str) -> BTreeSet<String> {
        all.iter().map(|v| f(*v).to_owned()).collect()
    }
    use orbital_approvals::{RequestKind, StepKind, StepStatus};
    use orbital_finance::{BudgetCategory, RevenueSource};
    use orbital_governance::decisions::{DecisionBody, DecisionStatus, DocumentType};
    use orbital_governance::{BoardSeat, MeetingBody, MeetingStatus, VoteChoice};
    use orbital_organisation::{
        EmploymentStatus, FacilityKind, HierarchyLevel, JobFamily, OperatingStatus,
    };
    use orbital_programmes::{
        MilestoneKind, ProgrammeCategory, ProjectStatus, RiskCategory, RiskStatus,
    };
    let mut employee_levels = codes(HierarchyLevel::ALL, HierarchyLevel::as_str);
    employee_levels.remove("board");
    let cases: Vec<(&str, &str, BTreeSet<String>)> = vec![
        ("employees", "hierarchy_level", employee_levels),
        (
            "employees",
            "job_family",
            codes(JobFamily::ALL, JobFamily::as_str),
        ),
        (
            "employees",
            "status",
            codes(EmploymentStatus::ALL, EmploymentStatus::as_str),
        ),
        (
            "facilities",
            "kind",
            codes(FacilityKind::ALL, FacilityKind::as_str),
        ),
        (
            "facilities",
            "operating_status",
            codes(OperatingStatus::ALL, OperatingStatus::as_str),
        ),
        (
            "board_members",
            "seat",
            codes(BoardSeat::ALL, BoardSeat::as_str),
        ),
        (
            "meetings",
            "body",
            codes(MeetingBody::ALL, MeetingBody::as_str),
        ),
        (
            "meetings",
            "status",
            codes(MeetingStatus::ALL, MeetingStatus::as_str),
        ),
        (
            "resolution_votes",
            "choice",
            codes(VoteChoice::ALL, VoteChoice::as_str),
        ),
        (
            "resolutions",
            "status",
            codes(ResolutionStatus::ALL, ResolutionStatus::as_str),
        ),
        (
            "decisions",
            "decision_body",
            codes(DecisionBody::ALL, DecisionBody::as_str),
        ),
        (
            "decisions",
            "status",
            codes(DecisionStatus::ALL, DecisionStatus::as_str),
        ),
        (
            "documents",
            "doc_type",
            codes(DocumentType::ALL, DocumentType::as_str),
        ),
        (
            "approval_requests",
            "kind",
            codes(RequestKind::ALL, RequestKind::as_str),
        ),
        (
            "approval_requests",
            "status",
            codes(RequestStatus::ALL, RequestStatus::as_str),
        ),
        (
            "approval_steps",
            "kind",
            codes(StepKind::ALL, StepKind::as_str),
        ),
        (
            "approval_steps",
            "status",
            codes(StepStatus::ALL, StepStatus::as_str),
        ),
        (
            "programmes",
            "category",
            codes(ProgrammeCategory::ALL, ProgrammeCategory::as_str),
        ),
        (
            "projects",
            "status",
            codes(ProjectStatus::ALL, ProjectStatus::as_str),
        ),
        (
            "milestones",
            "kind",
            codes(MilestoneKind::ALL, MilestoneKind::as_str),
        ),
        (
            "risks",
            "category",
            codes(RiskCategory::ALL, RiskCategory::as_str),
        ),
        (
            "risks",
            "status",
            codes(RiskStatus::ALL, RiskStatus::as_str),
        ),
        (
            "budget_lines",
            "category",
            codes(BudgetCategory::ALL, BudgetCategory::as_str),
        ),
        (
            "revenues",
            "source",
            codes(RevenueSource::ALL, RevenueSource::as_str),
        ),
        (
            "login_events",
            "outcome",
            codes(
                orbital_store::security::LoginOutcome::ALL,
                orbital_store::security::LoginOutcome::as_str,
            ),
        ),
    ];
    for (table, column, expected) in cases {
        let definitions: Vec<String> = sqlx::query_scalar(
            "SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
              WHERE t.relname = $1 AND c.contype = 'c'",
        )
        .bind(table)
        .fetch_all(db.store.pool())
        .await
        .unwrap();
        let definition = definitions
            .iter()
            .find(|d| {
                d.contains(&format!("({column} = ANY"))
                    || d.contains(&format!("(({column} = ANY"))
                    || d.contains(&format!("{column} = ANY"))
            })
            .unwrap_or_else(|| panic!("no CHECK constraint for {table}.{column}"));
        let found: BTreeSet<String> = definition
            .split('\'')
            .skip(1)
            .step_by(2)
            .map(str::to_owned)
            .collect();
        assert_eq!(
            found, expected,
            "{table}.{column} CHECK constraint differs from the Rust enum"
        );
    }
    db.cleanup().await.unwrap();
}
