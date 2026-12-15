//! Demonstration login accounts.

use std::collections::HashSet;

use sqlx::PgConnection;

use orbital_core::ids::{BoardMemberId, EmployeeId};
use orbital_organisation::structure::DEPARTMENTS;
use orbital_organisation::{ExecutiveOffice, HierarchyLevel};
use orbital_security::{Role, password};

use super::{SeedContext, SeedUser};
use crate::security::{NewUser, insert_user};
use crate::{Actor, StoreResult};

fn username(given: &str, family: &str, used: &mut HashSet<String>) -> String {
    let clean = |s: &str| {
        s.to_lowercase()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .collect::<String>()
    };
    let base = format!("{}.{}", clean(given), clean(family));
    let mut candidate = base.clone();
    let mut n = 2;
    while !used.insert(candidate.clone()) {
        candidate = format!("{base}{n}");
        n += 1;
    }
    candidate
}

/// Creates accounts for the board, the executives, department directors, an
/// administrator and one demonstration user per staff role.
pub(crate) async fn insert_users(
    conn: &mut PgConnection,
    ctx: &mut SeedContext,
    demo_password: &str,
) -> StoreResult<()> {
    let system = Actor::system();
    let mut used = HashSet::from(["admin".to_owned()]);
    let create = async |conn: &mut PgConnection,
                        ctx: &mut SeedContext,
                        username: String,
                        display_name: String,
                        employee: Option<uuid::Uuid>,
                        member: Option<uuid::Uuid>,
                        roles: Vec<Role>,
                        description: String|
           -> StoreResult<uuid::Uuid> {
        let hash = password::hash_password(demo_password)?;
        let id = insert_user(
            conn,
            &system,
            &NewUser {
                username: username.clone(),
                display_name: display_name.clone(),
                password: String::new(),
                employee_id: employee.map(EmployeeId::from_uuid),
                board_member_id: member.map(BoardMemberId::from_uuid),
                roles,
            },
            &hash,
        )
        .await?;
        ctx.users.push(SeedUser {
            username,
            display_name,
            description,
        });
        Ok(id.0)
    };

    let board = ctx.board_members.clone();
    for (member_id, seat, name, given, family) in board {
        let u = username(&given, &family, &mut used);
        let id = create(
            conn,
            ctx,
            u,
            name,
            None,
            Some(member_id),
            vec![Role::BoardMember],
            seat.label().to_owned(),
        )
        .await?;
        ctx.board_users.push((seat, member_id, id));
    }
    for office in ExecutiveOffice::ALL {
        let employee = ctx.office_holders[office];
        let (given, family) = ctx.names[&employee].clone();
        let u = username(&given, &family, &mut used);
        let role = if *office == ExecutiveOffice::Ceo {
            Role::Ceo
        } else {
            Role::Executive
        };
        let id = create(
            conn,
            ctx,
            u,
            format!("{given} {family}"),
            Some(employee),
            None,
            vec![role],
            format!("{} {}", office.executive_code(), office.label()),
        )
        .await?;
        ctx.office_users.insert(*office, id);
    }
    for d in &DEPARTMENTS {
        let employee = ctx.department_directors[d.code];
        let (given, family) = ctx.names[&employee].clone();
        let u = username(&given, &family, &mut used);
        let id = create(
            conn,
            ctx,
            u,
            format!("{given} {family}"),
            Some(employee),
            None,
            vec![Role::Director],
            format!("Director, {}", d.name),
        )
        .await?;
        ctx.director_users.insert(d.code, id);
    }
    let secretary = ctx.division_heads["J7"];
    let id = create(
        conn,
        ctx,
        "admin".into(),
        "Platform Administrator (Board Secretariat)".into(),
        Some(secretary),
        None,
        vec![Role::Administrator],
        "Administrator and company secretary".into(),
    )
    .await?;
    ctx.admin_user = Some(id);
    for (role, division, level) in [
        (Role::Manager, "B2", HierarchyLevel::Manager),
        (Role::Engineer, "A5", HierarchyLevel::Staff),
        (Role::Scientist, "E4", HierarchyLevel::Staff),
        (Role::Researcher, "F1", HierarchyLevel::Staff),
        (Role::Technician, "H1", HierarchyLevel::Staff),
    ] {
        let Some((employee, _)) = ctx.division_people[division]
            .iter()
            .find(|(e, l)| *l == level && !ctx.separated.contains(e))
            .copied()
        else {
            continue;
        };
        let (given, family) = ctx.names[&employee].clone();
        let u = username(&given, &family, &mut used);
        create(
            conn,
            ctx,
            u,
            format!("{given} {family}"),
            Some(employee),
            None,
            vec![role],
            format!("{} in division {division}", role.label()),
        )
        .await?;
    }
    Ok(())
}
