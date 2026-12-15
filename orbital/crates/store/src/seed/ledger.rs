//! Fiscal years, budget lines, expenditure and revenue.
//!
//! Allocations are derived from headcount and from each project's planned
//! (linear) spend; actual project spend follows each project's progress and
//! cost factor, so utilisation and cost performance emerge from the data.

use std::collections::BTreeMap;

use chrono::{Datelike, NaiveDate};
use sqlx::PgConnection;
use uuid::Uuid;

use orbital_finance::{BudgetCategory, FiscalYear, RevenueSource};
use orbital_organisation::structure::DEPARTMENTS;

use super::SeedContext;
use crate::StoreResult;

const PERSONNEL_PER_HEAD: f64 = 105_000.0;
const OPERATIONS_PER_HEAD: f64 = 22_000.0;

/// One expenditure to book: (fiscal year, division, category) line plus details.
struct Booking {
    fiscal_year: String,
    division: &'static str,
    category: BudgetCategory,
    project: Option<Uuid>,
    amount_minor: i64,
    description: String,
    incurred_on: NaiveDate,
}

fn overlap_days(a_start: NaiveDate, a_end: NaiveDate, b_start: NaiveDate, b_end: NaiveDate) -> i64 {
    let start = a_start.max(b_start);
    let end = a_end.min(b_end);
    if end < start {
        0
    } else {
        (end - start).num_days() + 1
    }
}

fn month_days(fy: &FiscalYear, until: NaiveDate) -> Vec<NaiveDate> {
    let mut out = Vec::new();
    let mut d =
        NaiveDate::from_ymd_opt(fy.start().year(), fy.start().month(), 25).unwrap_or(fy.start());
    while d <= fy.end() && d <= until {
        out.push(d);
        d = d
            .checked_add_months(chrono::Months::new(1))
            .unwrap_or(fy.end() + chrono::Duration::days(1));
    }
    out
}

fn project_category(hardware: bool, division: &str, month: u32) -> BudgetCategory {
    if hardware {
        if month.is_multiple_of(2) {
            BudgetCategory::Capital
        } else {
            BudgetCategory::Procurement
        }
    } else if matches!(&division[..1], "E" | "F") {
        BudgetCategory::Research
    } else {
        BudgetCategory::Procurement
    }
}

/// Inserts fiscal years, budget lines, expenditures and revenues.
pub(crate) async fn insert_ledger(
    conn: &mut PgConnection,
    ctx: &mut SeedContext,
) -> StoreResult<()> {
    let reference = ctx.reference_date;
    let current = FiscalYear::containing(reference, ctx.fy_start_month)?;
    let previous = current.previous()?;
    let next = current.next()?;
    let per = ctx.currency.minor_per_major() as f64;

    // Planned allocations: (fiscal year, division, category) -> minor units.
    let mut planned: BTreeMap<(String, &'static str, BudgetCategory), f64> = BTreeMap::new();
    let mut expenditures: Vec<Booking> = Vec::new();
    for fy in [&previous, &current] {
        let label = fy.label();
        for d in &DEPARTMENTS {
            for v in d.divisions {
                let heads = ctx.division_people.get(v.code).map_or(0, Vec::len) as f64;
                let personnel =
                    heads * PERSONNEL_PER_HEAD * per * (0.97 + 0.06 * ctx.rng.next_f64());
                let operations =
                    heads * OPERATIONS_PER_HEAD * per * (0.9 + 0.2 * ctx.rng.next_f64());
                let facilities = if d.code == "L" {
                    4_000_000.0
                } else {
                    heads * 2_000.0
                } * per
                    * (0.9 + 0.2 * ctx.rng.next_f64());
                planned.insert(
                    (label.clone(), v.code, BudgetCategory::Personnel),
                    personnel,
                );
                planned.insert(
                    (label.clone(), v.code, BudgetCategory::Operations),
                    operations,
                );
                planned.insert(
                    (label.clone(), v.code, BudgetCategory::Facilities),
                    facilities,
                );
                for day in month_days(fy, reference) {
                    let month = day.format("%B %Y").to_string();
                    for (category, annual, spread, what) in [
                        (BudgetCategory::Personnel, personnel, 0.02, "Payroll"),
                        (
                            BudgetCategory::Operations,
                            operations,
                            0.25,
                            "Operating costs",
                        ),
                        (
                            BudgetCategory::Facilities,
                            facilities,
                            0.2,
                            "Facility running costs",
                        ),
                    ] {
                        let amount =
                            annual / 12.0 * (1.0 - spread + 2.0 * spread * ctx.rng.next_f64());
                        expenditures.push(Booking {
                            fiscal_year: label.clone(),
                            division: v.code,
                            category,
                            project: None,
                            amount_minor: amount.round() as i64,
                            description: format!("{what} {month}"),
                            incurred_on: day,
                        });
                    }
                }
            }
        }
    }
    for project in ctx.projects.values() {
        let bac = project.budget_m as f64 * 1_000_000.0 * per;
        let end = project
            .start
            .checked_add_months(chrono::Months::new(project.duration_months))
            .unwrap_or(project.start);
        let total_days = (end - project.start).num_days().max(1) as f64;
        for fy in [&previous, &current] {
            let share = overlap_days(fy.start(), fy.end(), project.start, end) as f64 / total_days;
            if share <= 0.0 {
                continue;
            }
            let planned_spend = bac * share * (0.92 + 0.2 * ctx.rng.next_f64());
            let categories: Vec<BudgetCategory> = if project.hardware {
                vec![BudgetCategory::Capital, BudgetCategory::Procurement]
            } else {
                vec![project_category(false, project.division, 0)]
            };
            for category in &categories {
                *planned
                    .entry((fy.label(), project.division, *category))
                    .or_insert(0.0) += planned_spend / categories.len() as f64;
            }
        }
        // Actual cost to date follows progress and the project's cost factor.
        let actual = bac * f64::from(project.progress) / 100.0 * project.cost_factor;
        let mut months = Vec::new();
        let mut day = NaiveDate::from_ymd_opt(project.start.year(), project.start.month(), 25)
            .unwrap_or(project.start);
        while day <= reference {
            months.push(day);
            day = day
                .checked_add_months(chrono::Months::new(1))
                .unwrap_or(reference + chrono::Duration::days(1));
        }
        if months.is_empty() {
            continue;
        }
        let monthly = actual / months.len() as f64;
        for day in months {
            let Some(fy) = [&previous, &current].into_iter().find(|f| f.contains(day)) else {
                continue;
            };
            let category = project_category(project.hardware, project.division, day.month());
            expenditures.push(Booking {
                fiscal_year: fy.label(),
                division: project.division,
                category,
                project: Some(project.id),
                amount_minor: monthly.round() as i64,
                description: format!(
                    "{} — {} {}",
                    project.code,
                    category.label().to_lowercase(),
                    day.format("%B %Y")
                ),
                incurred_on: day,
            });
        }
    }
    // Every booked expenditure needs a line, even if nothing was planned.
    for e in &expenditures {
        planned
            .entry((e.fiscal_year.clone(), e.division, e.category))
            .or_insert(0.0);
    }

    let currency = ctx.currency.code().to_owned();
    for (fy, status) in [
        (&previous, "closed"),
        (&current, "active"),
        (&next, "planning"),
    ] {
        let label = fy.label();
        let allocated: f64 = planned
            .iter()
            .filter(|(k, _)| k.0 == label)
            .map(|(_, v)| *v)
            .sum();
        let appropriation = if status == "planning" {
            planned
                .iter()
                .filter(|(k, _)| k.0 == current.label())
                .map(|(_, v)| *v)
                .sum::<f64>()
                * 1.05
        } else {
            allocated * 1.03
        };
        sqlx::query(
            "INSERT INTO fiscal_years (label, starts_on, ends_on, status, appropriation_minor, currency) VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(&label)
        .bind(fy.start())
        .bind(fy.end())
        .bind(status)
        .bind(appropriation.round() as i64)
        .bind(&currency)
        .execute(&mut *conn)
        .await?;
    }
    let mut line_ids: BTreeMap<(String, &'static str, BudgetCategory), Uuid> = BTreeMap::new();
    for (key, amount) in &planned {
        let id = Uuid::new_v5(
            &orbital_core::ids::ORBITAL_NAMESPACE,
            format!("budget_line:{}:{}:{}", key.0, key.1, key.2.as_str()).as_bytes(),
        );
        line_ids.insert(key.clone(), id);
        sqlx::query(
            "INSERT INTO budget_lines (id, fiscal_year, division_id, category, allocated_minor, currency) VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(id)
        .bind(&key.0)
        .bind(ctx.divisions[key.1])
        .bind(key.2.as_str())
        .bind(amount.round() as i64)
        .bind(&currency)
        .execute(&mut *conn)
        .await?;
    }
    for chunk in expenditures.chunks(2_000) {
        sqlx::query(
            "INSERT INTO expenditures (id, budget_line_id, project_id, amount_minor, currency, description, incurred_on)
             SELECT * FROM UNNEST($1::uuid[], $2::uuid[], $3::uuid[], $4::bigint[], $5::text[], $6::text[], $7::date[])",
        )
        .bind(chunk.iter().map(|_| Uuid::now_v7()).collect::<Vec<_>>())
        .bind(chunk.iter().map(|e| line_ids[&(e.fiscal_year.clone(), e.division, e.category)]).collect::<Vec<_>>())
        .bind(chunk.iter().map(|e| e.project).collect::<Vec<_>>())
        .bind(chunk.iter().map(|e| e.amount_minor.max(1)).collect::<Vec<_>>())
        .bind(chunk.iter().map(|_| currency.clone()).collect::<Vec<_>>())
        .bind(chunk.iter().map(|e| e.description.clone()).collect::<Vec<_>>())
        .bind(chunk.iter().map(|e| e.incurred_on).collect::<Vec<_>>())
        .execute(&mut *conn)
        .await?;
    }
    let sources = [
        (
            RevenueSource::CommercialLaunch,
            90.0,
            "Launch services contract milestone",
        ),
        (
            RevenueSource::SatelliteServices,
            55.0,
            "Transponder and navigation service fees",
        ),
        (
            RevenueSource::DataProducts,
            25.0,
            "Earth-observation data licences",
        ),
        (
            RevenueSource::TechnologyLicensing,
            8.0,
            "Technology licence royalties",
        ),
        (
            RevenueSource::InternationalContributions,
            22.0,
            "Partner contributions to joint missions",
        ),
    ];
    for fy in [&previous, &current] {
        for day in month_days(fy, reference) {
            for (source, annual_m, description) in sources {
                let amount = annual_m * 1_000_000.0 * per / 12.0 * (0.6 + 0.8 * ctx.rng.next_f64());
                sqlx::query(
                    "INSERT INTO revenues (id, fiscal_year, source, amount_minor, currency, description, recognised_on)
                     VALUES ($1, $2, $3, $4, $5, $6, $7)",
                )
                .bind(Uuid::now_v7())
                .bind(fy.label())
                .bind(source.as_str())
                .bind(amount.round() as i64)
                .bind(&currency)
                .bind(format!("{description} ({})", day.format("%B %Y")))
                .bind(day)
                .execute(&mut *conn)
                .await?;
            }
        }
    }
    ctx.expenditure_count = expenditures.len();
    Ok(())
}
