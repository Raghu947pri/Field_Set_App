//! Programmes, projects, milestones, risks, teams and dependencies.
//!
//! All programmes and projects are fictional ORBITAL work. Schedules are set
//! relative to the seed's reference date.

use chrono::{Datelike, Duration, Months, NaiveDate};
use sqlx::PgConnection;
use uuid::Uuid;

use orbital_core::ids::ProjectId;
use orbital_organisation::{ExecutiveOffice, HierarchyLevel};
use orbital_programmes::risk::escalation_target;
use orbital_programmes::{MilestoneKind, ProgrammeCategory, RiskCategory, RiskScore};

use super::{SeedContext, SeededProject};
use crate::StoreResult;

use ExecutiveOffice as O;
use ProgrammeCategory as C;

/// Programme catalogue: (code, name, category, sponsor, objectives).
pub(crate) const PROGRAMMES: &[(&str, &str, ProgrammeCategory, ExecutiveOffice, &str)] = &[
    (
        "PRG-LVD",
        "Launch Vehicle Development Programme",
        C::LaunchVehicles,
        O::Cto,
        "Develop and qualify a family of light and medium launch vehicles with improving reusability.",
    ),
    (
        "PRG-SAT",
        "Satellite Systems Programme",
        C::Satellites,
        O::Cto,
        "Deliver communication, navigation and Earth-observation satellites for national services.",
    ),
    (
        "PRG-HSF",
        "Human Spaceflight Programme",
        C::HumanSpaceflight,
        O::Cto,
        "Mature crew systems, life support and training capability for future crewed missions.",
    ),
    (
        "PRG-LUN",
        "Lunar Exploration Programme",
        C::Lunar,
        O::Cso,
        "Characterise the lunar environment and resources from orbit as a precursor to surface missions.",
    ),
    (
        "PRG-MAR",
        "Mars Exploration Programme",
        C::Mars,
        O::Cso,
        "Study the Martian atmosphere and prepare future orbital and surface missions.",
    ),
    (
        "PRG-SOL",
        "Solar Observation Programme",
        C::Solar,
        O::Cso,
        "Observe the solar corona and solar wind and deliver operational space-weather services.",
    ),
    (
        "PRG-DSP",
        "Deep-Space Programme",
        C::DeepSpace,
        O::Cso,
        "Study small bodies and prepare interplanetary mission capabilities.",
    ),
    (
        "PRG-ADV",
        "Advanced Technology Programme",
        C::Research,
        O::Crdo,
        "Raise the readiness of propulsion, manufacturing, quantum and autonomy technologies.",
    ),
    (
        "PRG-MOP",
        "Mission Operations Modernisation Programme",
        C::Infrastructure,
        O::Cmoo,
        "Modernise the ground segment, flight dynamics and mission training.",
    ),
    (
        "PRG-MFG",
        "Industrial Capacity Programme",
        C::Infrastructure,
        O::Cmio,
        "Increase production capacity and automation in the rocket and satellite factories.",
    ),
    (
        "PRG-INF",
        "Campus and Launch Infrastructure Programme",
        C::Infrastructure,
        O::Cifo,
        "Renew launch infrastructure and expand campus and data-centre capacity.",
    ),
    (
        "PRG-DIG",
        "Digital Enterprise Programme",
        C::Digital,
        O::Cio,
        "Modernise enterprise data, security and IT service management.",
    ),
    (
        "PRG-COR",
        "Corporate Capability Programme",
        C::Corporate,
        O::Coo,
        "Strengthen finance, workforce, procurement, quality, legal and international capabilities.",
    ),
];

/// Static description of a seeded project.
pub(crate) struct ProjectSeed {
    pub key: &'static str,
    pub name: &'static str,
    pub programme: &'static str,
    pub sponsor: ExecutiveOffice,
    pub division: &'static str,
    pub budget_m: i64,
    pub started_months_ago: u32,
    pub duration_months: u32,
    pub pace: f64,
    pub slip_days: i64,
    pub cost_factor: f64,
    pub trl: Option<i16>,
    pub partner: Option<&'static str>,
    pub hardware: bool,
}

macro_rules! project {
    ($key:literal, $name:literal, $prog:literal, $sponsor:ident, $div:literal, $budget:literal, $ago:literal, $dur:literal,
     $pace:literal, $slip:literal, $cost:literal, $trl:expr, $partner:expr, $hw:literal) => {
        ProjectSeed {
            key: $key,
            name: $name,
            programme: $prog,
            sponsor: O::$sponsor,
            division: $div,
            budget_m: $budget,
            started_months_ago: $ago,
            duration_months: $dur,
            pace: $pace,
            slip_days: $slip,
            cost_factor: $cost,
            trl: $trl,
            partner: $partner,
            hardware: $hw,
        }
    };
}

/// The project catalogue.
pub(crate) const PROJECTS: &[ProjectSeed] = &[
    project!(
        "olv1",
        "OLV-1 Light Launcher Development",
        "PRG-LVD",
        Cto,
        "B2",
        180,
        20,
        48,
        0.95,
        45,
        1.04,
        Some(6),
        None,
        true
    ),
    project!(
        "omv2us",
        "OMV-2 Upper Stage Upgrade",
        "PRG-LVD",
        Cto,
        "B3",
        140,
        14,
        36,
        1.0,
        0,
        0.98,
        Some(5),
        None,
        true
    ),
    project!(
        "semicryo",
        "Semi-Cryogenic Engine Qualification",
        "PRG-LVD",
        Cto,
        "A5",
        95,
        18,
        30,
        0.8,
        120,
        1.3,
        Some(6),
        None,
        true
    ),
    project!(
        "orx1",
        "Reusable Booster Demonstrator ORX-1",
        "PRG-ADV",
        Crdo,
        "F7",
        75,
        10,
        40,
        1.05,
        0,
        0.95,
        Some(4),
        None,
        true
    ),
    project!(
        "oeo3",
        "Earth Observation Satellite OEO-3",
        "PRG-SAT",
        Cto,
        "C3",
        160,
        16,
        42,
        1.0,
        20,
        1.02,
        Some(7),
        None,
        true
    ),
    project!(
        "navaug",
        "Navigation Augmentation Constellation",
        "PRG-SAT",
        Cto,
        "C4",
        210,
        8,
        54,
        0.92,
        35,
        1.08,
        Some(6),
        None,
        true
    ),
    project!(
        "ocs5",
        "Communications Satellite OCS-5",
        "PRG-SAT",
        Cto,
        "C2",
        190,
        19,
        40,
        1.0,
        0,
        0.99,
        Some(8),
        Some("Austral Space Institute (fictional)"),
        true
    ),
    project!(
        "clss",
        "Crew Module Life-Support Testbed",
        "PRG-HSF",
        Cto,
        "D1",
        85,
        12,
        36,
        0.9,
        60,
        1.12,
        Some(5),
        None,
        true
    ),
    project!(
        "atsim",
        "Astronaut Training Simulator",
        "PRG-HSF",
        Cmoo,
        "G5",
        32,
        9,
        24,
        1.0,
        0,
        1.0,
        Some(7),
        None,
        true
    ),
    project!(
        "lo1",
        "Lunar Orbiter LO-1",
        "PRG-LUN",
        Cso,
        "D5",
        120,
        17,
        44,
        1.0,
        10,
        1.01,
        Some(7),
        Some("Northern Lights Orbital Consortium (fictional)"),
        true
    ),
    project!(
        "lpvsd",
        "Lunar Polar Volatiles Science Definition",
        "PRG-LUN",
        Cso,
        "E4",
        18,
        6,
        18,
        1.0,
        0,
        0.97,
        None,
        None,
        false
    ),
    project!(
        "mao",
        "Mars Atmosphere Orbiter Phase A",
        "PRG-MAR",
        Cso,
        "E4",
        28,
        5,
        20,
        1.0,
        0,
        1.0,
        Some(4),
        None,
        false
    ),
    project!(
        "sco",
        "Solar Coronagraph Observatory",
        "PRG-SOL",
        Cso,
        "C5",
        95,
        15,
        48,
        0.95,
        30,
        1.05,
        Some(6),
        Some("Equatorial Space Research Alliance (fictional)"),
        true
    ),
    project!(
        "swfs",
        "Space Weather Forecasting Service",
        "PRG-SOL",
        Cso,
        "E5",
        22,
        11,
        24,
        1.05,
        0,
        0.96,
        Some(7),
        None,
        false
    ),
    project!(
        "neafs",
        "Near-Earth Asteroid Flyby Study",
        "PRG-DSP",
        Cso,
        "E4",
        12,
        4,
        15,
        1.0,
        0,
        1.0,
        Some(3),
        None,
        false
    ),
    project!(
        "amtc",
        "Additive-Manufactured Thrust Chambers",
        "PRG-ADV",
        Crdo,
        "F6",
        24,
        13,
        30,
        1.1,
        0,
        0.92,
        Some(5),
        None,
        false
    ),
    project!(
        "qclock",
        "Quantum Clock Ground Demonstrator",
        "PRG-ADV",
        Crdo,
        "F5",
        15,
        7,
        24,
        0.9,
        25,
        1.1,
        Some(3),
        None,
        false
    ),
    project!(
        "arnav",
        "Autonomous Rover Navigation",
        "PRG-ADV",
        Crdo,
        "F3",
        19,
        10,
        28,
        1.0,
        0,
        1.0,
        Some(4),
        None,
        false
    ),
    project!(
        "gsnu",
        "Ground Station Network Upgrade",
        "PRG-MOP",
        Cmoo,
        "G3",
        48,
        12,
        30,
        0.95,
        40,
        1.06,
        Some(8),
        None,
        true
    ),
    project!(
        "fdsr",
        "Flight Dynamics Software Re-platforming",
        "PRG-MOP",
        Cmoo,
        "K6",
        16,
        8,
        20,
        0.85,
        75,
        1.15,
        Some(7),
        None,
        false
    ),
    project!(
        "acll",
        "Automated Composite Layup Line",
        "PRG-MFG",
        Cmio,
        "H4",
        55,
        11,
        30,
        1.0,
        15,
        1.0,
        Some(6),
        None,
        true
    ),
    project!(
        "spl2",
        "Satellite Production Line 2",
        "PRG-MFG",
        Cmio,
        "H2",
        70,
        6,
        36,
        1.0,
        0,
        0.98,
        Some(7),
        None,
        true
    ),
    project!(
        "lp2",
        "Launch Pad 2 Refurbishment",
        "PRG-INF",
        Cifo,
        "L2",
        85,
        14,
        30,
        0.8,
        95,
        1.22,
        None,
        None,
        true
    ),
    project!(
        "dcx",
        "Data Centre Expansion",
        "PRG-INF",
        Cifo,
        "L5",
        40,
        3,
        24,
        1.0,
        0,
        1.0,
        None,
        None,
        true
    ),
    project!(
        "edp",
        "Enterprise Data Platform",
        "PRG-DIG",
        Cdaio,
        "K3",
        26,
        9,
        24,
        1.0,
        0,
        1.0,
        None,
        None,
        false
    ),
    project!(
        "ztn",
        "Zero-Trust Network Programme",
        "PRG-DIG",
        Ciso,
        "K4",
        18,
        7,
        20,
        0.9,
        30,
        1.05,
        None,
        None,
        false
    ),
    project!(
        "esm",
        "Enterprise Service Management Platform",
        "PRG-DIG",
        Cio,
        "K1",
        10,
        5,
        18,
        1.0,
        0,
        1.0,
        None,
        None,
        false
    ),
    project!(
        "erp",
        "ERP Finance Modernisation",
        "PRG-COR",
        Cfo,
        "J1",
        22,
        10,
        24,
        0.95,
        20,
        1.04,
        None,
        None,
        false
    ),
    project!(
        "wsa",
        "Workforce Skills Academy",
        "PRG-COR",
        Chro,
        "J2",
        9,
        5,
        18,
        1.0,
        0,
        0.97,
        None,
        None,
        false
    ),
    project!(
        "sqf",
        "Supplier Qualification Framework",
        "PRG-COR",
        Cpsco,
        "J3",
        6,
        4,
        12,
        1.0,
        0,
        1.0,
        None,
        None,
        false
    ),
    project!(
        "qmsr",
        "Quality Management System Renewal",
        "PRG-COR",
        Cqso,
        "I1",
        8,
        8,
        18,
        1.0,
        0,
        1.0,
        None,
        None,
        false
    ),
    project!(
        "icf",
        "International Cooperation Framework",
        "PRG-COR",
        Cico,
        "J6",
        5,
        6,
        15,
        1.0,
        0,
        1.0,
        None,
        Some("Multiple partner agencies (fictional)"),
        false
    ),
    project!(
        "lrcp",
        "Legal and Regulatory Compliance Programme",
        "PRG-COR",
        Clrao,
        "J4",
        4,
        5,
        12,
        1.0,
        0,
        1.0,
        None,
        None,
        false
    ),
    project!(
        "clsme",
        "Commercial Launch Services Market Entry",
        "PRG-COR",
        Csbdo,
        "J5",
        7,
        7,
        18,
        1.0,
        0,
        1.0,
        None,
        None,
        false
    ),
    project!(
        "iops",
        "Integrated Operations Planning System",
        "PRG-COR",
        Coo,
        "J7",
        6,
        6,
        15,
        1.0,
        0,
        1.0,
        None,
        None,
        false
    ),
];

/// Specific risks: (project key, title, category, likelihood, impact, mitigation).
const KEY_RISKS: &[(&str, &str, RiskCategory, i64, i64, &str)] = &[
    (
        "semicryo",
        "Combustion instability observed in hot-fire tests",
        RiskCategory::Technical,
        4,
        5,
        "Injector redesign and additional hot-fire campaign",
    ),
    (
        "semicryo",
        "Turbopump bearing wear exceeds qualification margin",
        RiskCategory::Safety,
        3,
        5,
        "Bearing material change; inspection after every firing",
    ),
    (
        "lp2",
        "Propellant farm piping corrosion beyond survey estimates",
        RiskCategory::Safety,
        4,
        4,
        "Full ultrasonic survey before re-commissioning",
    ),
    (
        "lp2",
        "Contractor mobilisation delays",
        RiskCategory::Schedule,
        4,
        3,
        "Parallel works packages and a second contractor",
    ),
    (
        "navaug",
        "Atomic clock supplier is a single source",
        RiskCategory::Supply,
        3,
        5,
        "Qualify a second supplier through the supplier framework",
    ),
    (
        "clss",
        "Carbon-dioxide scrubber performance below requirement",
        RiskCategory::Technical,
        3,
        4,
        "Sorbent trade study and breadboard test",
    ),
    (
        "clss",
        "Toxic off-gassing of cabin materials",
        RiskCategory::Safety,
        2,
        5,
        "Materials screening per safety engineering standard",
    ),
    (
        "fdsr",
        "Legacy orbit-determination algorithms are undocumented",
        RiskCategory::Technical,
        4,
        3,
        "Reverse-engineering sprint with Flight Dynamics",
    ),
    (
        "olv1",
        "Second-stage motor case delamination",
        RiskCategory::Technical,
        2,
        5,
        "Additional non-destructive inspection",
    ),
    (
        "oeo3",
        "Detector delivery slip from supplier",
        RiskCategory::Supply,
        3,
        3,
        "Early procurement of flight spares",
    ),
];

const GENERIC_RISKS: &[(&str, RiskCategory)] = &[
    ("Long-lead component deliveries slip", RiskCategory::Supply),
    (
        "Test facility availability conflicts",
        RiskCategory::Schedule,
    ),
    (
        "Requirements growth after baseline",
        RiskCategory::Programmatic,
    ),
    ("Integration costs exceed estimate", RiskCategory::Cost),
    ("Retention of key specialists", RiskCategory::Programmatic),
    (
        "Interface definitions with partner systems incomplete",
        RiskCategory::Technical,
    ),
    (
        "Cyber-security accreditation takes longer than planned",
        RiskCategory::Security,
    ),
];

fn add_months(date: NaiveDate, months: f64) -> NaiveDate {
    date + Duration::days((months * 30.4375).round() as i64)
}

/// Inserts programmes and projects with milestones, risks, teams, updates and dependencies.
pub(crate) async fn insert_portfolio(
    conn: &mut PgConnection,
    ctx: &mut SeedContext,
) -> StoreResult<()> {
    for (code, name, category, sponsor, objectives) in PROGRAMMES {
        let id = Uuid::new_v5(
            &orbital_core::ids::ORBITAL_NAMESPACE,
            format!("programme:{code}").as_bytes(),
        );
        sqlx::query(
            "INSERT INTO programmes (id, code, name, category, sponsor_office, status, objectives)
             VALUES ($1, $2, $3, $4, $5, 'active', $6)",
        )
        .bind(id)
        .bind(code)
        .bind(name)
        .bind(category.as_str())
        .bind(sponsor.as_str())
        .bind(objectives)
        .execute(&mut *conn)
        .await?;
        ctx.programmes.insert(code, id);
    }
    let reference = ctx.reference_date;
    for p in PROJECTS {
        let start = reference
            .checked_sub_months(Months::new(p.started_months_ago))
            .unwrap_or(reference)
            .with_day(1)
            .unwrap_or(reference);
        let planned_end = start
            .checked_add_months(Months::new(p.duration_months))
            .unwrap_or(reference);
        let forecast_end = planned_end + Duration::days(p.slip_days);
        let elapsed = ((reference - start).num_days() as f64
            / (planned_end - start).num_days().max(1) as f64)
            .clamp(0.0, 1.0);
        let progress = (elapsed * p.pace * 100.0).round().clamp(0.0, 99.0) as i16;
        let division_people = &ctx.division_people[p.division];
        let director = if p.budget_m >= 100 {
            ctx.division_heads[p.division]
        } else {
            division_people
                .iter()
                .find(|(_, l)| *l == HierarchyLevel::GeneralManager)
                .map_or(ctx.division_heads[p.division], |(id, _)| *id)
        };
        let department_code = &p.division[..1];
        let id = ProjectId::deterministic(p.key).0;
        let currency = ctx.currency;
        let code: String = sqlx::query_scalar(
            "INSERT INTO projects (id, code, name, programme_id, sponsor_office, department_id, director_employee_id,
                                   budget_minor, currency, start_date, planned_end_date, forecast_end_date, status,
                                   progress_percent, technology_readiness_level, international_partner, description, created_at)
             VALUES ($1, next_code('PRJ', $2, 4), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'active', $13, $14, $15, $16, $17)
             RETURNING code",
        )
        .bind(id)
        .bind(start.year())
        .bind(p.name)
        .bind(ctx.programmes[p.programme])
        .bind(p.sponsor.as_str())
        .bind(ctx.departments[department_code])
        .bind(director)
        .bind(p.budget_m * 1_000_000 * currency.minor_per_major())
        .bind(currency.code())
        .bind(start)
        .bind(planned_end)
        .bind(forecast_end)
        .bind(progress)
        .bind(p.trl)
        .bind(p.partner)
        .bind(format!("{} — part of the {}.", p.name, PROGRAMMES.iter().find(|g| g.0 == p.programme).map_or("", |g| g.1)))
        .bind(start.and_hms_opt(9, 0, 0).map(|t| t.and_utc()))
        .fetch_one(&mut *conn)
        .await?;

        // Milestones (engineering review gates for hardware projects).
        let gates: &[(MilestoneKind, f64, &str)] = if p.hardware {
            &[
                (
                    MilestoneKind::SystemRequirementsReview,
                    0.08,
                    "System Requirements Review",
                ),
                (
                    MilestoneKind::PreliminaryDesignReview,
                    0.25,
                    "Preliminary Design Review",
                ),
                (
                    MilestoneKind::CriticalDesignReview,
                    0.45,
                    "Critical Design Review",
                ),
                (
                    MilestoneKind::QualificationReview,
                    0.65,
                    "Qualification Review",
                ),
                (
                    MilestoneKind::TestReadinessReview,
                    0.8,
                    "Test Readiness Review",
                ),
                (
                    MilestoneKind::FlightReadinessReview,
                    0.96,
                    "Flight/Acceptance Readiness Review",
                ),
            ]
        } else {
            &[
                (
                    MilestoneKind::SystemRequirementsReview,
                    0.1,
                    "Requirements Review",
                ),
                (
                    MilestoneKind::PreliminaryDesignReview,
                    0.35,
                    "Design Review",
                ),
                (MilestoneKind::Other, 0.6, "Interim Results Review"),
                (MilestoneKind::Delivery, 0.95, "Final Delivery"),
            ]
        };
        let months = f64::from(p.duration_months);
        for (kind, fraction, name) in gates {
            let planned = add_months(start, months * fraction);
            let forecast = planned + Duration::days((p.slip_days as f64 * fraction).round() as i64);
            let achieved = forecast < reference && f64::from(progress) >= fraction * 100.0 - 6.0;
            sqlx::query(
                "INSERT INTO milestones (id, project_id, name, kind, planned_date, forecast_date, achieved_on, status)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
            )
            .bind(Uuid::now_v7())
            .bind(id)
            .bind(*name)
            .bind(kind.as_str())
            .bind(planned)
            .bind(forecast)
            .bind(achieved.then_some(forecast))
            .bind(if achieved { "achieved" } else { "planned" })
            .execute(&mut *conn)
            .await?;
        }

        // Team: director, a project manager and staff from the division.
        let mut team = vec![(director, "Project Director", 60_i16)];
        if let Some((pm, _)) = division_people
            .iter()
            .find(|(e, l)| *l == HierarchyLevel::SeniorManager && *e != director)
        {
            team.push((*pm, "Project Manager", 80));
        }
        let staff: Vec<Uuid> = division_people
            .iter()
            .filter(|(_, l)| *l == HierarchyLevel::Staff)
            .map(|(e, _)| *e)
            .collect();
        let wanted = (4 + ctx.rng.below(5)) as usize;
        for (i, s) in staff
            .iter()
            .enumerate()
            .filter(|(i, _)| (i + p.key.len()) % 2 == 0)
            .take(wanted)
        {
            let allocation = [100_i16, 80, 50, 50, 30][i % 5];
            team.push((
                *s,
                if p.hardware {
                    "Engineering team"
                } else {
                    "Project team"
                },
                allocation,
            ));
        }
        for (employee, role, allocation) in &team {
            sqlx::query(
                "INSERT INTO project_assignments VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
            )
            .bind(id)
            .bind(employee)
            .bind(*role)
            .bind(*allocation)
            .execute(&mut *conn)
            .await?;
        }

        // Risks: specific ones first, then one or two generic ones.
        let owner = director;
        let mut risks: Vec<(String, RiskCategory, i64, i64, Option<String>)> = KEY_RISKS
            .iter()
            .filter(|r| r.0 == p.key)
            .map(|r| (r.1.to_owned(), r.2, r.3, r.4, Some(r.5.to_owned())))
            .collect();
        let generic = 1 + ctx.rng.below(2);
        for _ in 0..generic {
            let (title, category) =
                GENERIC_RISKS[ctx.rng.below(GENERIC_RISKS.len() as u64) as usize];
            if risks.iter().any(|r| r.0 == title) {
                continue;
            }
            let likelihood = ctx.rng.range_inclusive(1, 4);
            let impact = ctx.rng.range_inclusive(1, 3);
            let mitigation = ctx
                .rng
                .chance(0.6)
                .then(|| "Mitigation plan agreed with the project board".to_owned());
            risks.push((title.to_owned(), category, likelihood, impact, mitigation));
        }
        for (title, category, likelihood, impact, mitigation) in risks {
            let score = RiskScore::new(likelihood, impact)?;
            let escalated = escalation_target(category, score, p.sponsor);
            let status = if escalated.is_some() {
                "escalated"
            } else if mitigation.is_some() {
                "mitigating"
            } else {
                "open"
            };
            let raised = start + Duration::days(i64::from(ctx.rng.below(90) as u32) + 15);
            sqlx::query(
                "INSERT INTO risks (id, code, project_id, title, description, category, likelihood, impact, status,
                                    owner_employee_id, mitigation, raised_on, escalated_to_office, escalated_at)
                 VALUES ($1, next_code('RSK', $2, 4), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                         CASE WHEN $13::text IS NULL THEN NULL ELSE $14 END)",
            )
            .bind(Uuid::now_v7())
            .bind(raised.year())
            .bind(id)
            .bind(&title)
            .bind(format!("{title} on {}.", p.name))
            .bind(category.as_str())
            .bind(i16::from(score.likelihood()))
            .bind(i16::from(score.impact()))
            .bind(status)
            .bind(owner)
            .bind(mitigation)
            .bind(raised.min(reference))
            .bind(escalated.map(|o| o.as_str()))
            .bind(raised.min(reference).and_hms_opt(10, 0, 0).map(|t| t.and_utc()))
            .execute(&mut *conn)
            .await?;
        }

        // Two progress reports.
        for (days_ago, delta) in [(60_i64, 8_i16), (14, 0)] {
            let at = reference - Duration::days(days_ago);
            if at <= start {
                continue;
            }
            sqlx::query(
                "INSERT INTO project_updates (id, project_id, reported_at, progress_percent, forecast_end_date, note)
                 VALUES ($1, $2, $3, $4, $5, $6)",
            )
            .bind(Uuid::now_v7())
            .bind(id)
            .bind(at.and_hms_opt(16, 0, 0).map(|t| t.and_utc()))
            .bind((progress - delta).max(0))
            .bind(forecast_end)
            .bind(if p.slip_days > 30 { "Behind plan; recovery actions in progress." } else { "Progressing to plan." })
            .execute(&mut *conn)
            .await?;
        }

        ctx.projects.insert(
            p.key,
            SeededProject {
                id,
                code,
                start,
                progress,
                cost_factor: p.cost_factor,
                budget_m: p.budget_m,
                division: p.division,
                hardware: p.hardware,
                duration_months: p.duration_months,
            },
        );
    }
    for (from, to, description) in [
        (
            "omv2us",
            "semicryo",
            "Upper-stage engine depends on the qualified semi-cryogenic engine",
        ),
        (
            "lo1",
            "gsnu",
            "Deep-space links for LO-1 require the upgraded ground stations",
        ),
        (
            "navaug",
            "spl2",
            "Constellation satellites are built on Production Line 2",
        ),
        (
            "spl2",
            "acll",
            "Line 2 uses composite structures from the automated layup line",
        ),
        (
            "atsim",
            "fdsr",
            "The simulator integrates the re-platformed flight dynamics software",
        ),
    ] {
        sqlx::query("INSERT INTO project_dependencies VALUES ($1, $2, $3)")
            .bind(ctx.projects[from].id)
            .bind(ctx.projects[to].id)
            .bind(description)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}
