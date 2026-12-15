//! Live workflows driven through the store's own services.
//!
//! These run after the base data is committed and exercise routing, step
//! decisions, Board escalation, conflict recusal, safety holds and approval
//! side effects exactly as the user interface does.

use chrono::NaiveDate;
use uuid::Uuid;

use orbital_approvals::{RequestKind, StepDecision};
use orbital_core::ids::UserId;
use orbital_governance::{BoardSeat, VoteChoice};
use orbital_organisation::ExecutiveOffice;
use orbital_programmes::ProgrammeCategory;
use orbital_programmes::proposal::{ProgrammeProposal, ProposedProject};

use super::SeedContext;
use crate::approvals::{HoldTarget, NewRequest};
use crate::{Actor, Store, StoreResult};

use ExecutiveOffice as O;

async fn office(store: &Store, ctx: &SeedContext, office: ExecutiveOffice) -> StoreResult<Actor> {
    store
        .actor_for_user(UserId::from_uuid(ctx.office_users[&office]))
        .await
}

async fn user(store: &Store, id: Uuid) -> StoreResult<Actor> {
    store.actor_for_user(UserId::from_uuid(id)).await
}

async fn board(
    store: &Store,
    ctx: &SeedContext,
    seat: BoardSeat,
    nth: usize,
) -> StoreResult<Actor> {
    let id = ctx
        .board_users
        .iter()
        .filter(|(s, _, _)| *s == seat)
        .nth(nth)
        .map(|(_, _, u)| *u)
        .ok_or_else(|| orbital_core::DomainError::not_found("board member", seat.label()))?;
    user(store, id).await
}

async fn decide_chain(
    store: &Store,
    ctx: &SeedContext,
    code: &str,
    steps: &[(u16, ExecutiveOffice, &str)],
    today: NaiveDate,
) -> StoreResult<()> {
    for (sequence, holder, comment) in steps {
        let actor = office(store, ctx, *holder).await?;
        store
            .decide_step(
                &actor,
                code,
                *sequence,
                StepDecision::Approve,
                Some(comment),
                today,
            )
            .await?;
    }
    Ok(())
}

fn proposal(
    code: &str,
    name: &str,
    category: ProgrammeCategory,
    sponsor: ExecutiveOffice,
    objectives: &str,
    projects: &[(&str, &str, i64, u16)],
) -> serde_json::Value {
    serde_json::to_value(ProgrammeProposal {
        programme_code: code.to_owned(),
        name: name.to_owned(),
        category,
        objectives: objectives.to_owned(),
        sponsor_office: sponsor,
        projects: projects
            .iter()
            .map(|(name, dept, budget, months)| ProposedProject {
                name: (*name).to_owned(),
                department_code: (*dept).to_owned(),
                budget_major: *budget,
                duration_months: *months,
            })
            .collect(),
    })
    .unwrap_or_default()
}

/// Runs the scenarios and returns the codes of the requests created.
pub(crate) async fn run(store: &Store, ctx: &SeedContext) -> StoreResult<Vec<String>> {
    let today = ctx.reference_date;
    let admin = user(
        store,
        ctx.admin_user
            .ok_or_else(|| orbital_core::DomainError::not_found("user", "admin"))?,
    )
    .await?;
    let director = |code: &str| ctx.director_users[code];
    let mut codes = Vec::new();

    // 1. Lunar Surface Exploration Programme — the full section-20 chain, now at the Board.
    let cso = office(store, ctx, O::Cso).await?;
    let lunar = store
        .submit_request(
            &cso,
            NewRequest {
                kind: RequestKind::ProgrammeProposal,
                title: "Lunar Surface Exploration Programme (Phase B)".into(),
                description: "Proposal to land a robotic polar lander with surface science payloads and a communications relay.".into(),
                portfolio_office: O::Cso,
                amount_major: Some(420_000_000),
                safety_critical: true,
                board_required: false,
                subject_project_code: None,
                payload: proposal("PRG-LSE", "Lunar Surface Exploration Programme", ProgrammeCategory::Lunar, O::Cso,
                    "Characterise polar volatiles and regolith properties in situ; demonstrate precision landing.",
                    &[("Lunar Polar Lander LL-1", "D", 260_000_000, 60), ("Lunar Surface Science Payloads", "E", 95_000_000, 54),
                      ("Lunar Surface Communications Relay", "G", 65_000_000, 48)]),
            },
            today,
        )
        .await?;
    decide_chain(store, ctx, &lunar, &[
        (1, O::Cso, "Scientific objectives defined: polar volatiles, regolith geotechnics and surface radiation environment."),
        (2, O::Cto, "Technically feasible; lander GNC and propulsion reuse heritage from LO-1."),
        (3, O::Cmoo, "Operations concept accepted; relay required for polar coverage."),
        (4, O::Cmio, "Manufacturing capacity available from FY+2 on Spacecraft Production."),
        (5, O::Cfo, "Concur: phasing fits the medium-term plan with a 12 % contingency."),
        (6, O::Cpsco, "Procurement strategy agreed; two long-lead items identified."),
        (7, O::Cqso, "Concur subject to the landing hazard analysis at PDR."),
        (8, O::Ceo, "Recommended to the Board."),
    ], today).await?;
    let industry = board(store, ctx, BoardSeat::IndustryAdvisory, 0).await?;
    store
        .declare_interest(
            &industry,
            "Shareholding in a lander propulsion bidder",
            "Holds shares in a company bidding for the lander propulsion subsystem.",
            None,
            Some(&lunar),
        )
        .await?;
    let resolution: Option<String> = sqlx::query_scalar(
        "SELECT r.code FROM approval_steps s JOIN approval_requests q ON q.id = s.request_id
           JOIN resolutions r ON r.id = s.resolution_id WHERE q.code = $1",
    )
    .bind(&lunar)
    .fetch_optional(store.pool())
    .await?;
    if let Some(resolution) = resolution {
        store.open_resolution(&admin, &resolution).await?;
        for (seat, nth) in [
            (BoardSeat::Chair, 0),
            (BoardSeat::IndependentDirector, 0),
            (BoardSeat::ScientificAdvisory, 0),
        ] {
            let member = board(store, ctx, seat, nth).await?;
            store
                .cast_vote(&member, &resolution, VoteChoice::For, today)
                .await?;
        }
    }
    codes.push(lunar);

    // 2. Solar Wind In-situ Probe — part-way through the chain (with the CMIO).
    let probe = store
        .submit_request(
            &cso,
            NewRequest {
                kind: RequestKind::ProgrammeProposal,
                title: "Solar Wind In-situ Probe".into(),
                description: "A spacecraft to sample the solar wind upstream of Earth for space-weather research.".into(),
                portfolio_office: O::Cso,
                amount_major: Some(180_000_000),
                safety_critical: false,
                board_required: false,
                subject_project_code: None,
                payload: proposal("PRG-SWP", "Solar Wind In-situ Probe Programme", ProgrammeCategory::Solar, O::Cso,
                    "Measure solar-wind plasma and magnetic fields to improve space-weather forecasts.",
                    &[("Solar Wind Probe Spacecraft", "D", 130_000_000, 48), ("Solar Wind Instrument Suite", "E", 50_000_000, 42)]),
            },
            today,
        )
        .await?;
    decide_chain(
        store,
        ctx,
        &probe,
        &[
            (
                1,
                O::Cso,
                "Objectives defined; complements the coronagraph observatory.",
            ),
            (
                2,
                O::Cto,
                "Platform derived from the scientific satellite bus.",
            ),
            (
                3,
                O::Cmoo,
                "Operable from the existing ground network after the upgrade.",
            ),
        ],
        today,
    )
    .await?;
    codes.push(probe);

    // 3. Expenditure within the CMIO's delegated authority — awaiting the CMIO.
    let h_director = user(store, director("H")).await?;
    let acll = &ctx.projects["acll"].code;
    codes.push(store.submit_request(&h_director, NewRequest {
        kind: RequestKind::Expenditure,
        title: "Autoclave for the automated composite layup line".into(),
        description: "Purchase of a 6 m autoclave for curing composite structures.".into(),
        portfolio_office: O::Cmio,
        amount_major: Some(12_000_000),
        safety_critical: false,
        board_required: false,
        subject_project_code: Some(acll.clone()),
        payload: serde_json::json!({"division_code": "H4", "category": "capital", "project_code": acll, "description": "Autoclave purchase"}),
    }, today).await?);

    // 4. Budget allocation above the CFO's limit — awaiting the CEO.
    let l_director = user(store, director("L")).await?;
    let dcx = store
        .submit_request(
            &l_director,
            NewRequest {
                kind: RequestKind::BudgetAllocation,
                title: "Data Centre Expansion supplementary budget".into(),
                description: "Supplementary capital allocation for the second data hall.".into(),
                portfolio_office: O::Cifo,
                amount_major: Some(60_000_000),
                safety_critical: false,
                board_required: false,
                subject_project_code: Some(ctx.projects["dcx"].code.clone()),
                payload: serde_json::json!({"division_code": "L5", "category": "capital"}),
            },
            today,
        )
        .await?;
    decide_chain(
        store,
        ctx,
        &dcx,
        &[
            (
                1,
                O::Cifo,
                "Endorsed: demand forecast supports the second hall.",
            ),
            (
                2,
                O::Cfo,
                "Concur; above my delegated limit, escalated to the CEO.",
            ),
        ],
        today,
    )
    .await?;
    codes.push(dcx);

    // 5. Safety waiver — only the CQSO can decide.
    let b_director = user(store, director("B")).await?;
    let waiver = store.submit_request(&b_director, NewRequest {
        kind: RequestKind::SafetyWaiver,
        title: "Static-fire stand pressure-vessel proof-test deviation".into(),
        description: "Request to accept a proof-test hold time of 4 minutes instead of 5 for the run-tank recertification.".into(),
        portfolio_office: O::Cto,
        amount_major: None,
        safety_critical: true,
        board_required: false,
        subject_project_code: Some(ctx.projects["semicryo"].code.clone()),
        payload: serde_json::json!({}),
    }, today).await?;
    decide_chain(
        store,
        ctx,
        &waiver,
        &[(1, O::Cto, "Engineering endorses; margin analysis attached.")],
        today,
    )
    .await?;
    codes.push(waiver);

    // 6. Safety-critical technical change, placed on hold by the CQSO.
    let tank = store.submit_request(&b_director, NewRequest {
        kind: RequestKind::TechnicalChange,
        title: "OMV-2 upper-stage tank wall thickness reduction".into(),
        description: "Reduce the LOX tank wall thickness by 0.4 mm to recover 38 kg of payload margin.".into(),
        portfolio_office: O::Cto,
        amount_major: Some(3_000_000),
        safety_critical: true,
        board_required: false,
        subject_project_code: Some(ctx.projects["omv2us"].code.clone()),
        payload: serde_json::json!({}),
    }, today).await?;
    decide_chain(
        store,
        ctx,
        &tank,
        &[(1, O::Cfo, "Concur with the cost impact.")],
        today,
    )
    .await?;
    let cqso = office(store, ctx, O::Cqso).await?;
    store.place_safety_hold(&cqso, HoldTarget::ApprovalRequest(tank.clone()),
        "Burst-margin analysis does not yet cover the cryogenic proof-test case; independent stress review required.", today).await?;
    store.send_message(&cqso, &username_of(store, ctx.office_users[&O::Cto]).await?, "Safety hold on the OMV-2 tank change",
        "I have placed a safety hold on the tank wall change until the independent stress review covers the cryogenic proof-test case.").await?;
    codes.push(tank);

    // 7. A programme approved by the CEO — creates its programme and projects.
    let crdo = office(store, ctx, O::Crdo).await?;
    let optical = store
        .submit_request(
            &crdo,
            NewRequest {
                kind: RequestKind::ProgrammeProposal,
                title: "Deep-Space Optical Communications Demonstration".into(),
                description: "Demonstrate high-rate optical links for deep-space missions.".into(),
                portfolio_office: O::Crdo,
                amount_major: Some(45_000_000),
                safety_critical: false,
                board_required: false,
                subject_project_code: None,
                payload: proposal(
                    "PRG-DOC",
                    "Deep-Space Optical Communications Programme",
                    ProgrammeCategory::Research,
                    O::Crdo,
                    "Demonstrate a 100 Mbit/s optical link from lunar distance.",
                    &[
                        ("Optical Terminal Development", "F", 30_000_000, 36),
                        ("Optical Ground Station", "G", 15_000_000, 30),
                    ],
                ),
            },
            today,
        )
        .await?;
    decide_chain(
        store,
        ctx,
        &optical,
        &[
            (1, O::Cso, "Supports future science return."),
            (
                2,
                O::Cto,
                "Feasible; pointing stability is the key technical risk.",
            ),
            (3, O::Cmoo, "Ground segment fits the network upgrade."),
            (4, O::Cmio, "Low production impact."),
            (5, O::Cfo, "Concur within the R&D envelope."),
            (6, O::Cpsco, "Detector supply secured."),
            (
                7,
                O::Cqso,
                "Concur; eye-safety procedures for the ground laser required.",
            ),
            (8, O::Ceo, "Approved."),
        ],
        today,
    )
    .await?;
    codes.push(optical);

    // 8. Expenditure approved by the CFO and booked to the ledger.
    let j_director = user(store, director("J")).await?;
    let erp = &ctx.projects["erp"].code;
    let licence = store.submit_request(&j_director, NewRequest {
        kind: RequestKind::Expenditure,
        title: "ERP licence renewal".into(),
        description: "Annual licence renewal for the finance ERP platform.".into(),
        portfolio_office: O::Cfo,
        amount_major: Some(1_200_000),
        safety_critical: false,
        board_required: false,
        subject_project_code: Some(erp.clone()),
        payload: serde_json::json!({"division_code": "J1", "category": "procurement", "project_code": erp, "description": "ERP licence renewal"}),
    }, today).await?;
    decide_chain(
        store,
        ctx,
        &licence,
        &[(1, O::Cfo, "Approved within budget.")],
        today,
    )
    .await?;
    codes.push(licence);

    // 9. A policy proposal rejected by the CEO.
    let csbdo = office(store, ctx, O::Csbdo).await?;
    let policy = store
        .submit_request(
            &csbdo,
            NewRequest {
                kind: RequestKind::Policy,
                title: "Commercial suborbital passenger flights feasibility study".into(),
                description: "Proposal to study offering suborbital passenger flights.".into(),
                portfolio_office: O::Csbdo,
                amount_major: None,
                safety_critical: false,
                board_required: false,
                subject_project_code: None,
                payload: serde_json::json!({}),
            },
            today,
        )
        .await?;
    let ceo = office(store, ctx, O::Ceo).await?;
    store
        .decide_step(
            &ceo,
            &policy,
            1,
            StepDecision::Reject,
            Some("Outside the mandate in the current strategy period."),
            today,
        )
        .await?;
    codes.push(policy);

    // 10. A budget allocation approved by the CFO.
    let academy = store
        .submit_request(
            &j_director,
            NewRequest {
                kind: RequestKind::BudgetAllocation,
                title: "Workforce Skills Academy additional training budget".into(),
                description: "Additional allocation for systems-engineering training.".into(),
                portfolio_office: O::Chro,
                amount_major: Some(2_000_000),
                safety_critical: false,
                board_required: false,
                subject_project_code: Some(ctx.projects["wsa"].code.clone()),
                payload: serde_json::json!({"division_code": "J2", "category": "operations"}),
            },
            today,
        )
        .await?;
    decide_chain(
        store,
        ctx,
        &academy,
        &[
            (
                1,
                O::Chro,
                "Endorsed: closes the systems-engineering skills gap.",
            ),
            (2, O::Cfo, "Approved within delegated authority."),
        ],
        today,
    )
    .await?;
    codes.push(academy);

    // 11. A project-level safety hold.
    store.place_safety_hold(&cqso, HoldTarget::Project(ctx.projects["lp2"].code.clone()),
        "Propellant-farm piping corrosion exceeds survey estimates; works paused pending a full ultrasonic inspection.", today).await?;
    Ok(codes)
}

async fn username_of(store: &Store, user: Uuid) -> StoreResult<String> {
    Ok(
        sqlx::query_scalar("SELECT username FROM users WHERE id = $1")
            .bind(user)
            .fetch_one(store.pool())
            .await?,
    )
}
