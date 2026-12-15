//! Deterministic demonstration data for the fictional ORBITAL organisation.
//!
//! Seeding is deterministic for a given reference date, workforce scale and
//! random seed: the same organisation, workforce, ledger and governance
//! history are produced on every machine. Live workflows (approval requests,
//! the open Board resolution, safety holds) are then driven through the
//! store's own services and are timestamped when the seed runs.
//!
//! All people, programmes and figures are invented.

mod governance;
mod ledger;
mod names;
mod portfolio;
mod scenarios;
mod users;
mod workforce;

use std::collections::{HashMap, HashSet};
use std::time::Instant;

use chrono::NaiveDate;
use serde::Serialize;
use uuid::Uuid;

use orbital_core::audit::AuditEntry;
use orbital_core::rng::DeterministicRng;
use orbital_core::{Currency, DomainError, FICTION_DISCLAIMER};
use orbital_governance::{BoardSeat, MeetingBody};
use orbital_organisation::{ExecutiveOffice, HierarchyLevel};
use orbital_security::password;

use crate::{Actor, Store, StoreResult, audit, security};

/// Options for [`Store::seed`].
#[derive(Clone, Debug)]
pub struct SeedOptions {
    /// Date the seeded history is relative to (normally today).
    pub reference_date: NaiveDate,
    /// Workforce size multiplier (1.0 ≈ 2,200 employees; below 0.5 a compact structure).
    pub workforce_scale: f64,
    /// Password for every demonstration account; generated when `None`.
    pub demo_password: Option<String>,
    /// Seed for the deterministic generator.
    pub random_seed: u64,
}

impl SeedOptions {
    /// Default options for a reference date.
    pub fn new(reference_date: NaiveDate) -> Self {
        Self {
            reference_date,
            workforce_scale: 1.0,
            demo_password: None,
            random_seed: 0x0B17_A126,
        }
    }
}

/// A demonstration account created by the seed.
#[derive(Clone, Debug, Serialize)]
pub struct SeedUser {
    /// Username.
    pub username: String,
    /// Display name.
    pub display_name: String,
    /// Role or office.
    pub description: String,
}

/// What the seed created.
#[derive(Clone, Debug, Serialize)]
pub struct SeedReport {
    /// Active employees.
    pub employees: usize,
    /// Demonstration accounts.
    pub users: Vec<SeedUser>,
    /// Password shared by the demonstration accounts.
    pub demo_password: String,
    /// Whether the password was generated.
    pub password_generated: bool,
    /// Seeded projects (excluding those created by approved proposals).
    pub projects: usize,
    /// Expenditure records.
    pub expenditures: usize,
    /// Approval requests created by the live scenarios.
    pub approval_requests: Vec<String>,
    /// Integrity-check violations after seeding (expected 0).
    pub integrity_violations: i64,
    /// Seconds taken.
    pub seconds: f64,
}

pub(crate) struct SeededProject {
    pub id: Uuid,
    pub code: String,
    pub start: NaiveDate,
    pub progress: i16,
    pub cost_factor: f64,
    pub budget_m: i64,
    pub division: &'static str,
    pub hardware: bool,
    pub duration_months: u32,
}

pub(crate) struct SeedContext {
    pub reference_date: NaiveDate,
    pub workforce_scale: f64,
    pub currency: Currency,
    pub fy_start_month: u32,
    pub rng: DeterministicRng,
    pub departments: HashMap<&'static str, Uuid>,
    pub divisions: HashMap<&'static str, Uuid>,
    pub facilities: HashMap<&'static str, Uuid>,
    pub committees: HashMap<&'static str, Uuid>,
    pub programmes: HashMap<&'static str, Uuid>,
    pub office_holders: HashMap<ExecutiveOffice, Uuid>,
    pub department_directors: HashMap<&'static str, Uuid>,
    pub division_heads: HashMap<&'static str, Uuid>,
    pub division_people: HashMap<&'static str, Vec<(Uuid, HierarchyLevel)>>,
    pub separated: HashSet<Uuid>,
    pub names: HashMap<Uuid, (String, String)>,
    pub employee_count: usize,
    pub board_members: Vec<(Uuid, BoardSeat, String, String, String)>,
    pub board_users: Vec<(BoardSeat, Uuid, Uuid)>,
    pub office_users: HashMap<ExecutiveOffice, Uuid>,
    pub director_users: HashMap<&'static str, Uuid>,
    pub admin_user: Option<Uuid>,
    pub users: Vec<SeedUser>,
    pub projects: HashMap<&'static str, SeededProject>,
    pub meetings: Vec<(Uuid, MeetingBody, NaiveDate, bool)>,
    pub expenditure_count: usize,
}

impl SeedContext {
    fn new(options: &SeedOptions) -> Self {
        Self {
            reference_date: options.reference_date,
            workforce_scale: options.workforce_scale,
            currency: Currency::USD,
            fy_start_month: 4,
            rng: DeterministicRng::new(options.random_seed),
            departments: HashMap::new(),
            divisions: HashMap::new(),
            facilities: HashMap::new(),
            committees: HashMap::new(),
            programmes: HashMap::new(),
            office_holders: HashMap::new(),
            department_directors: HashMap::new(),
            division_heads: HashMap::new(),
            division_people: HashMap::new(),
            separated: HashSet::new(),
            names: HashMap::new(),
            employee_count: 0,
            board_members: Vec::new(),
            board_users: Vec::new(),
            office_users: HashMap::new(),
            director_users: HashMap::new(),
            admin_user: None,
            users: Vec::new(),
            projects: HashMap::new(),
            meetings: Vec::new(),
            expenditure_count: 0,
        }
    }

    /// The user account of the first board member holding `seat`.
    pub(crate) fn user_for_board_seat(&self, seat: BoardSeat) -> Option<Uuid> {
        self.board_users
            .iter()
            .find(|(s, _, _)| *s == seat)
            .map(|(_, _, u)| *u)
    }
}

fn generate_password() -> StoreResult<String> {
    const ALPHABET: &[u8] = b"abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut bytes = [0_u8; 18];
    orbital_security::random_bytes(&mut bytes)?;
    let chars: String = bytes
        .iter()
        .map(|b| ALPHABET[usize::from(*b) % ALPHABET.len()] as char)
        .collect();
    Ok(format!(
        "orb-{}-{}-{}",
        &chars[..6],
        &chars[6..12],
        &chars[12..]
    ))
}

impl Store {
    /// Whether the database already holds an organisation.
    pub async fn is_seeded(&self) -> StoreResult<bool> {
        Ok(
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM organisation_profile)")
                .fetch_one(&self.pool)
                .await?,
        )
    }

    /// Seeds the fictional organisation. Refuses if the database is not empty.
    pub async fn seed(&self, options: SeedOptions) -> StoreResult<SeedReport> {
        let started = Instant::now();
        if self.is_seeded().await? {
            return Err(DomainError::conflict("the database is already seeded").into());
        }
        if !(0.05..=3.0).contains(&options.workforce_scale) {
            return Err(
                DomainError::validation("workforce scale must be between 0.05 and 3.0").into(),
            );
        }
        let (demo_password, generated) = match &options.demo_password {
            Some(p) => (p.clone(), false),
            None => (generate_password()?, true),
        };
        password::check_policy(&demo_password, "demo")?;
        let mut ctx = SeedContext::new(&options);
        let system = Actor::system();

        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "INSERT INTO organisation_profile (id, name, short_name, reporting_currency, fiscal_year_start_month, disclaimer, seeded_reference_date)
             VALUES (1, 'ORBITAL Space and Aerospace Organisation', 'ORBITAL', $1, $2, $3, $4)",
        )
        .bind(ctx.currency.code())
        .bind(i16::try_from(ctx.fy_start_month).unwrap_or(4))
        .bind(FICTION_DISCLAIMER)
        .bind(ctx.reference_date)
        .execute(&mut *tx)
        .await?;
        workforce::insert_structure(&mut tx, &mut ctx).await?;
        security::seed_rbac(&mut tx).await?;
        workforce::insert_workforce(&mut tx, &mut ctx).await?;
        governance::insert_board(&mut tx, &mut ctx).await?;
        users::insert_users(&mut tx, &mut ctx, &demo_password).await?;
        portfolio::insert_portfolio(&mut tx, &mut ctx).await?;
        ledger::insert_ledger(&mut tx, &mut ctx).await?;
        governance::insert_history(&mut tx, &mut ctx).await?;
        governance::insert_reporting(&mut tx, &mut ctx).await?;
        audit::append(
            &mut tx,
            &system,
            AuditEntry::new(
                "seed.organisation.load",
                "organisation",
                "ORBITAL",
                "Seeded the fictional ORBITAL organisation",
            )
            .with_details(serde_json::json!({
                "reference_date": ctx.reference_date,
                "employees": ctx.employee_count,
                "projects": ctx.projects.len(),
                "expenditures": ctx.expenditure_count,
                "users": ctx.users.len(),
            })),
        )
        .await?;
        tx.commit().await?;

        let approval_requests = scenarios::run(self, &ctx).await?;
        let integrity_violations = self
            .integrity_report()
            .await?
            .iter()
            .map(|c| c.violations)
            .sum();
        Ok(SeedReport {
            employees: ctx.employee_count,
            users: ctx.users.clone(),
            demo_password,
            password_generated: generated,
            projects: ctx.projects.len(),
            expenditures: ctx.expenditure_count,
            approval_requests,
            integrity_violations,
            seconds: started.elapsed().as_secs_f64(),
        })
    }
}
