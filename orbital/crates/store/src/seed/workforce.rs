//! Organisation structure and workforce generation.

use std::collections::{HashMap, HashSet};

use chrono::{Datelike, Duration, NaiveDate};
use sqlx::PgConnection;
use uuid::Uuid;

use orbital_core::ids::{DepartmentId, DivisionId, EmployeeId, FacilityId};
use orbital_executive::authority::default_limit_major;
use orbital_organisation::facilities::FACILITIES;
use orbital_organisation::offices::OFFICE_PROFILES;
use orbital_organisation::structure::DEPARTMENTS;
use orbital_organisation::{ExecutiveOffice, HierarchyLevel, JobFamily};

use super::SeedContext;
use super::names::{EXECUTIVES, FAMILY_NAMES, GIVEN_NAMES};
use crate::StoreResult;

/// A generated employee awaiting insertion.
pub(crate) struct Person {
    pub id: Uuid,
    pub number: String,
    pub given: String,
    pub family: String,
    pub title: String,
    pub level: HierarchyLevel,
    pub family_job: JobFamily,
    pub department: Option<&'static str>,
    pub division: Option<&'static str>,
    pub facility: &'static str,
    pub manager: Option<Uuid>,
    pub email: String,
    pub hire_date: NaiveDate,
    pub status: &'static str,
}

/// Facilities where each department's people are based.
fn department_facilities(code: &str) -> &'static [&'static str] {
    match code {
        "A" => &["FAC-08", "FAC-09"],
        "B" => &["FAC-16"],
        "C" => &["FAC-04", "FAC-05"],
        "D" => &["FAC-05"],
        "E" => &["FAC-14"],
        "F" => &["FAC-06", "FAC-07", "FAC-10"],
        "G" => &["FAC-11", "FAC-12", "FAC-13", "FAC-19"],
        "H" => &["FAC-03", "FAC-04"],
        "I" => &["FAC-01", "FAC-16"],
        "J" => &["FAC-02", "FAC-01", "FAC-18"],
        "K" => &["FAC-15"],
        _ => &["FAC-17", "FAC-20"],
    }
}

/// Staff job titles and families for a division.
fn staff_titles(division: &str) -> &'static [(&'static str, JobFamily, u32)] {
    use JobFamily::*;
    match division {
        "J1" => &[("Financial Analyst", Corporate, 1)],
        "J2" => &[("HR Business Partner", Corporate, 1)],
        "J3" => &[
            ("Procurement Specialist", Corporate, 3),
            ("Logistics Coordinator", Corporate, 1),
        ],
        "J4" => &[("Legal Counsel", Corporate, 1)],
        "J5" => &[("Strategy Analyst", Corporate, 1)],
        "J6" => &[("International Relations Officer", Corporate, 1)],
        "J7" => &[("Administrative Officer", Corporate, 1)],
        "K1" => &[("Software Engineer", Digital, 1)],
        "K2" => &[("Cloud Engineer", Digital, 1)],
        "K3" => &[("Database Engineer", Digital, 1)],
        "K4" => &[("Security Analyst", Digital, 1)],
        "K5" => &[("Machine Learning Engineer", Digital, 1)],
        "K6" => &[("Simulation Engineer", Digital, 1)],
        "K7" => &[("Data Scientist", Digital, 1)],
        d => match &d[..1] {
            "A" => &[
                ("Aerospace Engineer", Engineering, 5),
                ("Senior Aerospace Engineer", Engineering, 2),
                ("Laboratory Technician", Technical, 2),
            ],
            "B" => &[
                ("Launch Vehicle Engineer", Engineering, 5),
                ("Integration Technician", Technical, 3),
                ("Test Engineer", Engineering, 2),
            ],
            "C" => &[
                ("Satellite Systems Engineer", Engineering, 5),
                ("AIT Technician", Technical, 3),
                ("Payload Engineer", Engineering, 2),
            ],
            "D" => &[
                ("Spacecraft Engineer", Engineering, 5),
                ("Systems Engineer", Engineering, 2),
                ("Integration Technician", Technical, 2),
            ],
            "E" => &[
                ("Research Scientist", Science, 5),
                ("Postdoctoral Researcher", Research, 2),
                ("Instrument Technician", Technical, 1),
            ],
            "F" => &[
                ("Research Engineer", Research, 4),
                ("Research Scientist", Research, 3),
                ("Laboratory Technician", Technical, 2),
            ],
            "G" => &[
                ("Flight Controller", Engineering, 3),
                ("Flight Dynamics Engineer", Engineering, 2),
                ("Ground Station Technician", Technical, 3),
            ],
            "H" => &[
                ("Manufacturing Engineer", Engineering, 3),
                ("Production Technician", Technical, 5),
                ("Quality Inspector", Technical, 1),
            ],
            "I" => &[
                ("Quality Engineer", Engineering, 3),
                ("Safety Engineer", Engineering, 2),
                ("Inspector", Technical, 2),
                ("Auditor", Corporate, 1),
            ],
            _ => &[
                ("Facilities Engineer", Engineering, 3),
                ("Maintenance Technician", Technical, 5),
                ("Security Officer", Technical, 2),
            ],
        },
    }
}

struct Generator<'a> {
    ctx: &'a mut SeedContext,
    people: Vec<Person>,
    emails: HashSet<String>,
    next_number: u32,
}

impl Generator<'_> {
    fn name(&mut self) -> (String, String) {
        let given = (*self.ctx.rng.pick(GIVEN_NAMES).unwrap_or(&"Alex")).to_owned();
        let family = (*self.ctx.rng.pick(FAMILY_NAMES).unwrap_or(&"Doe")).to_owned();
        (given, family)
    }

    fn email(&mut self, given: &str, family: &str) -> String {
        let base = format!(
            "{}.{}",
            given.to_lowercase(),
            family.to_lowercase().replace(['-', '\''], "")
        );
        let mut candidate = format!("{base}@orbital.example");
        let mut n = 2;
        while !self.emails.insert(candidate.clone()) {
            candidate = format!("{base}{n}@orbital.example");
            n += 1;
        }
        candidate
    }

    fn hire_date(&mut self, earliest_year: i32, latest: NaiveDate) -> NaiveDate {
        let start = NaiveDate::from_ymd_opt(earliest_year, 1, 1).unwrap_or(latest);
        let span = (latest - start).num_days().max(1);
        start + Duration::days(self.ctx.rng.below(u64::try_from(span).unwrap_or(1)) as i64)
    }

    #[allow(clippy::too_many_arguments)]
    fn add(
        &mut self,
        name: Option<(String, String)>,
        title: String,
        level: HierarchyLevel,
        family_job: JobFamily,
        department: Option<&'static str>,
        division: Option<&'static str>,
        facility: &'static str,
        manager: Option<Uuid>,
        earliest_hire: i32,
    ) -> Uuid {
        let (given, family) = name.unwrap_or_else(|| self.name());
        let email = self.email(&given, &family);
        let latest = self.ctx.reference_date - Duration::days(60);
        let hire_date = self.hire_date(earliest_hire, latest);
        let number = orbital_organisation::employee::employee_number(self.next_number);
        self.next_number += 1;
        let id = EmployeeId::deterministic(&number).0;
        let status = if level == HierarchyLevel::Staff && self.ctx.rng.chance(0.015) {
            "on_leave"
        } else {
            "active"
        };
        self.people.push(Person {
            id,
            number,
            given,
            family,
            title,
            level,
            family_job,
            department,
            division,
            facility,
            manager,
            email,
            hire_date,
            status,
        });
        id
    }
}

/// Inserts executive offices, departments, divisions and facilities.
pub(crate) async fn insert_structure(
    conn: &mut PgConnection,
    ctx: &mut SeedContext,
) -> StoreResult<()> {
    for p in &OFFICE_PROFILES {
        sqlx::query(
            "INSERT INTO executive_offices (code, ordinal, executive_code, abbreviation, title, mandate, responsibilities,
                                            reports_to, independent_escalation)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(p.office.as_str())
        .bind(i16::from(p.ordinal))
        .bind(p.executive_code)
        .bind(p.abbreviation)
        .bind(p.office.label())
        .bind(p.mandate)
        .bind(p.responsibilities.iter().map(|r| (*r).to_owned()).collect::<Vec<_>>())
        .bind(p.reports_to.map(|o| o.as_str()))
        .bind(p.independent_escalation)
        .execute(&mut *conn)
        .await?;
    }
    for d in &DEPARTMENTS {
        let id = DepartmentId::deterministic(d.code).0;
        sqlx::query(
            "INSERT INTO departments (id, code, name, mission, line_office, authorised_headcount, is_extension)
             VALUES ($1, $2, $3, $4, $5, 0, $6)",
        )
        .bind(id)
        .bind(d.code)
        .bind(d.name)
        .bind(d.mission)
        .bind(d.line_office.as_str())
        .bind(d.is_extension)
        .execute(&mut *conn)
        .await?;
        ctx.departments.insert(d.code, id);
        for v in d.divisions {
            let vid = DivisionId::deterministic(v.code).0;
            sqlx::query(
                "INSERT INTO divisions (id, department_id, code, name, mandate, reporting_office, authorised_headcount)
                 VALUES ($1, $2, $3, $4, $5, $6, 0)",
            )
            .bind(vid)
            .bind(id)
            .bind(v.code)
            .bind(v.name)
            .bind(v.mandate)
            .bind(v.reporting_office.map(|o| o.as_str()))
            .execute(&mut *conn)
            .await?;
            ctx.divisions.insert(v.code, vid);
        }
    }
    for f in &FACILITIES {
        let id = FacilityId::deterministic(f.code).0;
        sqlx::query(
            "INSERT INTO facilities (id, code, name, kind, department_id, operating_status, campus_zone,
                                     gross_floor_area_m2, commissioned_year, description)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        )
        .bind(id)
        .bind(f.code)
        .bind(f.name)
        .bind(f.kind.as_str())
        .bind(ctx.departments[f.department_code])
        .bind(f.status.as_str())
        .bind(f.campus_zone)
        .bind(i32::try_from(f.gross_floor_area_m2).unwrap_or(i32::MAX))
        .bind(i16::try_from(f.commissioned_year).unwrap_or(2000))
        .bind(f.description)
        .execute(&mut *conn)
        .await?;
        ctx.facilities.insert(f.code, id);
    }
    for office in ExecutiveOffice::ALL {
        sqlx::query("INSERT INTO authority_limits (office_code, limit_minor, currency, effective_from) VALUES ($1, $2, $3, $4)")
            .bind(office.as_str())
            .bind(default_limit_major(*office) * ctx.currency.minor_per_major())
            .bind(ctx.currency.code())
            .bind(NaiveDate::from_ymd_opt(ctx.reference_date.year() - 1, 1, 1).unwrap_or(ctx.reference_date))
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

/// Generates and inserts the workforce, unit leaders and executive appointments.
pub(crate) async fn insert_workforce(
    conn: &mut PgConnection,
    ctx: &mut SeedContext,
) -> StoreResult<()> {
    let scale = ctx.workforce_scale;
    let small = scale < 0.5;
    let mut g = Generator {
        ctx,
        people: Vec::new(),
        emails: HashSet::new(),
        next_number: 1,
    };
    // Executive Leadership Team.
    let mut office_holder: HashMap<ExecutiveOffice, Uuid> = HashMap::new();
    for (i, office) in ExecutiveOffice::ALL.iter().enumerate() {
        let (given, family) = EXECUTIVES[i];
        let is_ceo = *office == ExecutiveOffice::Ceo;
        let id = g.add(
            Some((given.to_owned(), family.to_owned())),
            office.label().to_owned(),
            if is_ceo {
                HierarchyLevel::ChiefExecutive
            } else {
                HierarchyLevel::Executive
            },
            JobFamily::Leadership,
            None,
            None,
            "FAC-01",
            if is_ceo {
                None
            } else {
                office_holder.get(&ExecutiveOffice::Ceo).copied()
            },
            1998,
        );
        office_holder.insert(*office, id);
    }
    // Departments and divisions.
    let mut department_director = HashMap::new();
    let mut division_head = HashMap::new();
    let mut division_people: HashMap<&'static str, Vec<(Uuid, HierarchyLevel)>> = HashMap::new();
    for d in &DEPARTMENTS {
        let facilities = department_facilities(d.code);
        let short = d.name.trim_end_matches(" Department");
        let director = g.add(
            None,
            format!("Director, {short}"),
            HierarchyLevel::DepartmentDirector,
            JobFamily::Leadership,
            Some(d.code),
            None,
            facilities[0],
            Some(office_holder[&d.line_office]),
            2000,
        );
        department_director.insert(d.code, director);
        g.add(
            None,
            format!("Deputy Director, {short}"),
            HierarchyLevel::DeputyDirector,
            JobFamily::Leadership,
            Some(d.code),
            None,
            facilities[0],
            Some(director),
            2002,
        );
        for (vi, v) in d.divisions.iter().enumerate() {
            let facility = if v.code == "J3" {
                "FAC-18"
            } else {
                facilities[vi % facilities.len()]
            };
            let reports_to = v.reporting_office.map_or(director, |o| office_holder[&o]);
            let mut members = Vec::new();
            let short_div = v.name.trim_end_matches(" Division");
            let head = g.add(
                None,
                format!("Head, {short_div}"),
                HierarchyLevel::DivisionHead,
                JobFamily::Leadership,
                Some(d.code),
                Some(v.code),
                facility,
                Some(reports_to),
                2003,
            );
            division_head.insert(v.code, head);
            members.push((head, HierarchyLevel::DivisionHead));
            let gm = g.add(
                None,
                format!("General Manager, {short_div}"),
                HierarchyLevel::GeneralManager,
                JobFamily::Management,
                Some(d.code),
                Some(v.code),
                facility,
                Some(head),
                2005,
            );
            members.push((gm, HierarchyLevel::GeneralManager));
            let senior_count = if small { 1 } else { 1 + g.ctx.rng.below(2) };
            let seniors: Vec<Uuid> = (0..senior_count)
                .map(|_| {
                    g.add(
                        None,
                        "Senior Manager".into(),
                        HierarchyLevel::SeniorManager,
                        JobFamily::Management,
                        Some(d.code),
                        Some(v.code),
                        facility,
                        Some(gm),
                        2006,
                    )
                })
                .collect();
            members.extend(seniors.iter().map(|s| (*s, HierarchyLevel::SeniorManager)));
            let manager_count = if small { 1 } else { 2 + g.ctx.rng.below(2) };
            let managers: Vec<Uuid> = (0..manager_count)
                .map(|i| {
                    g.add(
                        None,
                        "Manager".into(),
                        HierarchyLevel::Manager,
                        JobFamily::Management,
                        Some(d.code),
                        Some(v.code),
                        facility,
                        Some(seniors[(i as usize) % seniors.len()]),
                        2008,
                    )
                })
                .collect();
            members.extend(managers.iter().map(|m| (*m, HierarchyLevel::Manager)));
            for m in &managers {
                let leaders = if small { 1 } else { 1 + g.ctx.rng.below(2) };
                for _ in 0..leaders {
                    let tl = g.add(
                        None,
                        "Team Leader".into(),
                        HierarchyLevel::TeamLeader,
                        JobFamily::Management,
                        Some(d.code),
                        Some(v.code),
                        facility,
                        Some(*m),
                        2010,
                    );
                    members.push((tl, HierarchyLevel::TeamLeader));
                    let staff = ((3 + g.ctx.rng.below(4)) as f64 * scale).round().max(1.0) as u64;
                    for _ in 0..staff {
                        let titles = staff_titles(v.code);
                        let total: u32 = titles.iter().map(|t| t.2).sum();
                        let mut pick = g.ctx.rng.below(u64::from(total)) as u32;
                        let mut chosen = titles[0];
                        for t in titles {
                            if pick < t.2 {
                                chosen = *t;
                                break;
                            }
                            pick -= t.2;
                        }
                        let id = g.add(
                            None,
                            chosen.0.to_owned(),
                            HierarchyLevel::Staff,
                            chosen.1,
                            Some(d.code),
                            Some(v.code),
                            facility,
                            Some(tl),
                            2000,
                        );
                        members.push((id, HierarchyLevel::Staff));
                    }
                }
            }
            division_people.insert(v.code, members);
        }
    }
    // A few staff have left (leaf nodes only, so no reporting line breaks).
    for p in g
        .people
        .iter_mut()
        .filter(|p| p.level == HierarchyLevel::Staff)
    {
        if g.ctx.rng.chance(0.005) {
            p.status = "separated";
            g.ctx.separated.insert(p.id);
        }
    }

    // Insert level by level so managers always exist before their reports.
    for level in HierarchyLevel::ALL.iter().filter(|l| l.is_employee_level()) {
        let batch: Vec<&Person> = g.people.iter().filter(|p| p.level == *level).collect();
        if batch.is_empty() {
            continue;
        }
        let ctx = &*g.ctx;
        sqlx::query(
            "INSERT INTO employees (id, employee_number, given_name, family_name, job_title, hierarchy_level, job_family,
                                    department_id, division_id, facility_id, manager_id, email, hire_date, status)
             SELECT * FROM UNNEST($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
                                  $8::uuid[], $9::uuid[], $10::uuid[], $11::uuid[], $12::text[], $13::date[], $14::text[])",
        )
        .bind(batch.iter().map(|p| p.id).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.number.clone()).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.given.clone()).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.family.clone()).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.title.clone()).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.level.as_str().to_owned()).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.family_job.as_str().to_owned()).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.department.map(|d| ctx.departments[d])).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.division.map(|v| ctx.divisions[v])).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| Some(ctx.facilities[p.facility])).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.manager).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.email.clone()).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.hire_date).collect::<Vec<_>>())
        .bind(batch.iter().map(|p| p.status.to_owned()).collect::<Vec<_>>())
        .execute(&mut *conn)
        .await?;
    }

    // Unit leaders, authorised headcount (actual plus a few vacancies) and facility directors.
    for d in &DEPARTMENTS {
        sqlx::query("UPDATE departments SET director_id = $2 WHERE code = $1")
            .bind(d.code)
            .bind(department_director[d.code])
            .execute(&mut *conn)
            .await?;
        let mut authorised_total = 0_i64;
        for v in d.divisions {
            let active = g
                .people
                .iter()
                .filter(|p| p.division == Some(v.code) && p.status != "separated")
                .count() as i64;
            let authorised = active + g.ctx.rng.range_inclusive(0, 3);
            authorised_total += authorised;
            sqlx::query(
                "UPDATE divisions SET head_id = $2, authorised_headcount = $3 WHERE code = $1",
            )
            .bind(v.code)
            .bind(division_head[v.code])
            .bind(i32::try_from(authorised).unwrap_or(i32::MAX))
            .execute(&mut *conn)
            .await?;
        }
        sqlx::query("UPDATE departments SET authorised_headcount = $2 WHERE code = $1")
            .bind(d.code)
            .bind(i32::try_from(authorised_total).unwrap_or(i32::MAX))
            .execute(&mut *conn)
            .await?;
    }
    for f in &FACILITIES {
        let candidate = g
            .people
            .iter()
            .filter(|p| p.facility == f.code && p.status == "active")
            .filter(|p| {
                matches!(
                    p.level,
                    HierarchyLevel::GeneralManager
                        | HierarchyLevel::DivisionHead
                        | HierarchyLevel::DeputyDirector
                )
            })
            .min_by_key(|p| {
                (
                    p.level.rank() != HierarchyLevel::GeneralManager.rank(),
                    p.number.clone(),
                )
            })
            .map(|p| p.id)
            .or_else(|| {
                g.people
                    .iter()
                    .find(|p| {
                        p.department == Some(f.department_code)
                            && p.level == HierarchyLevel::DeputyDirector
                    })
                    .map(|p| p.id)
            });
        if let Some(director) = candidate {
            sqlx::query("UPDATE facilities SET director_id = $2 WHERE code = $1")
                .bind(f.code)
                .bind(director)
                .execute(&mut *conn)
                .await?;
        }
    }
    for (office, employee) in &office_holder {
        let years_ago = i64::try_from(1 + g.ctx.rng.below(5)).unwrap_or(1);
        let appointed = g.ctx.reference_date
            - Duration::days(365 * years_ago + g.ctx.rng.range_inclusive(0, 300));
        sqlx::query(
            "INSERT INTO executive_appointments (id, office_code, employee_id, appointed_on, term_ends_on)
             VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(Uuid::now_v7())
        .bind(office.as_str())
        .bind(employee)
        .bind(appointed)
        .bind(appointed + Duration::days(365 * 5))
        .execute(&mut *conn)
        .await?;
    }

    // Remember what later seed phases need.
    for p in &g.people {
        g.ctx
            .names
            .insert(p.id, (p.given.clone(), p.family.clone()));
    }
    g.ctx.office_holders = office_holder;
    g.ctx.department_directors = department_director;
    g.ctx.division_heads = division_head;
    g.ctx.division_people = division_people;
    g.ctx.employee_count = g.people.iter().filter(|p| p.status != "separated").count();
    Ok(())
}
