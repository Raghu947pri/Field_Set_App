//! Accounts, sessions, MFA and role-based access control.

use std::collections::BTreeSet;

use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{PgConnection, Row};
use uuid::Uuid;

use orbital_core::audit::AuditEntry;
use orbital_core::ids::{BoardMemberId, EmployeeId, SessionId, UserId};
use orbital_core::validate::short_text;
use orbital_core::{DomainError, text_enum};
use orbital_governance::BoardSeat;
use orbital_organisation::ExecutiveOffice;
use orbital_security::policy::{LockoutPolicy, SessionPolicy};
use orbital_security::rbac::{office_permissions, role_permissions, seat_permissions};
use orbital_security::token::{SecretToken, hash_token, looks_like_token};
use orbital_security::{Permission, PermissionSet, Role, password};

use crate::{Actor, Store, StoreResult, audit, parse};

text_enum! {
    /// Outcome of a login attempt, recorded in `login_events`.
    pub enum LoginOutcome {
        /// Password accepted (and MFA not required).
        Success => ("success", "Success"),
        /// Wrong password.
        BadPassword => ("bad_password", "Wrong password"),
        /// No such user.
        UnknownUser => ("unknown_user", "Unknown user"),
        /// Account locked.
        Locked => ("locked", "Locked"),
        /// Account disabled.
        Inactive => ("inactive", "Inactive"),
        /// Wrong MFA code.
        MfaFailed => ("mfa_failed", "MFA failed"),
        /// MFA code accepted.
        MfaSuccess => ("mfa_success", "MFA success"),
    }
}

/// The fields needed to authenticate a user.
#[derive(Clone, Debug, sqlx::FromRow)]
pub struct AuthRecord {
    /// User id.
    pub id: Uuid,
    /// Username.
    pub username: String,
    /// Account kind (`human` or `service`).
    pub kind: String,
    /// Argon2id PHC hash.
    pub password_hash: String,
    /// Sealed TOTP secret.
    pub mfa_secret_sealed: Option<Vec<u8>>,
    /// Whether MFA is enabled.
    pub mfa_enabled: bool,
    /// Last TOTP step used (replay protection).
    pub mfa_last_step: Option<i64>,
    /// Whether the account is active.
    pub is_active: bool,
    /// Consecutive failures.
    pub failed_login_count: i32,
    /// Lock expiry.
    pub locked_until: Option<DateTime<Utc>>,
}

/// A stored session.
#[derive(Clone, Debug, sqlx::FromRow)]
pub struct SessionRecord {
    /// Session id.
    pub id: Uuid,
    /// User id.
    pub user_id: Uuid,
    /// CSRF token bound to the session.
    pub csrf_token: String,
    /// Whether the MFA step is complete (always true for users without MFA).
    pub mfa_satisfied: bool,
    /// Creation time.
    pub created_at: DateTime<Utc>,
    /// Last activity.
    pub last_seen_at: DateTime<Utc>,
}

/// A session issued to a client: the token is returned once and never stored.
#[derive(Debug)]
pub struct IssuedSession {
    /// Session id.
    pub id: SessionId,
    /// Bearer/cookie token (only its hash is stored).
    pub token: SecretToken,
    /// CSRF token for HTML forms.
    pub csrf_token: String,
}

/// A user account as shown to administrators.
#[derive(Clone, Debug, Serialize)]
pub struct UserSummary {
    /// User id.
    pub id: Uuid,
    /// Username.
    pub username: String,
    /// Display name.
    pub display_name: String,
    /// Account kind.
    pub kind: String,
    /// Roles.
    pub roles: Vec<Role>,
    /// Whether MFA is enabled.
    pub mfa_enabled: bool,
    /// Whether the account is active.
    pub is_active: bool,
    /// Lock expiry, if locked.
    pub locked_until: Option<DateTime<Utc>>,
    /// Last successful login.
    pub last_login_at: Option<DateTime<Utc>>,
    /// Linked employee number.
    pub employee_number: Option<String>,
    /// Executive office held.
    pub office: Option<ExecutiveOffice>,
    /// Board seat held.
    pub seat: Option<BoardSeat>,
}

/// Data for a new account.
#[derive(Clone, Debug)]
pub struct NewUser {
    /// Username (lower-case letters, digits, `.`, `_`, `-`).
    pub username: String,
    /// Display name.
    pub display_name: String,
    /// Initial password (checked against the password policy).
    pub password: String,
    /// Linked employee.
    pub employee_id: Option<EmployeeId>,
    /// Linked board member.
    pub board_member_id: Option<BoardMemberId>,
    /// Roles to grant.
    pub roles: Vec<Role>,
}

fn validate_username(username: &str) -> StoreResult<()> {
    let ok = (3..=64).contains(&username.len())
        && username.starts_with(|c: char| c.is_ascii_lowercase())
        && username
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'));
    if ok {
        Ok(())
    } else {
        Err(DomainError::validation(
            "usernames are 3-64 characters: lower-case letters, digits, '.', '_' or '-', starting with a letter",
        )
        .into())
    }
}

/// Inserts roles, permissions and their default grants (idempotent).
pub(crate) async fn seed_rbac(conn: &mut PgConnection) -> StoreResult<()> {
    for role in Role::ALL {
        sqlx::query(
            "INSERT INTO roles (code, name, description) VALUES ($1, $2, $3)
             ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description",
        )
        .bind(role.as_str())
        .bind(role.label())
        .bind(format!("Default ORBITAL role: {}", role.label()))
        .execute(&mut *conn)
        .await?;
    }
    for p in Permission::ALL {
        sqlx::query(
            "INSERT INTO permissions (code, description) VALUES ($1, $2)
             ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description",
        )
        .bind(p.as_str())
        .bind(p.label())
        .execute(&mut *conn)
        .await?;
    }
    for role in Role::ALL {
        for p in role_permissions(*role) {
            sqlx::query("INSERT INTO role_permissions VALUES ($1, $2) ON CONFLICT DO NOTHING")
                .bind(role.as_str())
                .bind(p.as_str())
                .execute(&mut *conn)
                .await?;
        }
    }
    for office in ExecutiveOffice::ALL {
        for p in office_permissions(*office) {
            sqlx::query("INSERT INTO office_permissions VALUES ($1, $2) ON CONFLICT DO NOTHING")
                .bind(office.as_str())
                .bind(p.as_str())
                .execute(&mut *conn)
                .await?;
        }
    }
    for seat in BoardSeat::ALL {
        for p in seat_permissions(*seat) {
            sqlx::query("INSERT INTO seat_permissions VALUES ($1, $2) ON CONFLICT DO NOTHING")
                .bind(seat.as_str())
                .bind(p.as_str())
                .execute(&mut *conn)
                .await?;
        }
    }
    Ok(())
}

/// Creates a user inside an existing transaction (used by the seed and by
/// [`Store::create_user`]).
pub(crate) async fn insert_user(
    conn: &mut PgConnection,
    actor: &Actor,
    new_user: &NewUser,
    password_hash: &str,
) -> StoreResult<UserId> {
    validate_username(&new_user.username)?;
    let display_name = short_text("display name", &new_user.display_name, 120)?;
    if new_user.roles.is_empty() {
        return Err(DomainError::validation("a user needs at least one role").into());
    }
    let id = UserId::new();
    sqlx::query(
        "INSERT INTO users (id, username, display_name, employee_id, board_member_id, password_hash)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(id.0)
    .bind(&new_user.username)
    .bind(&display_name)
    .bind(new_user.employee_id.map(|e| e.0))
    .bind(new_user.board_member_id.map(|b| b.0))
    .bind(password_hash)
    .execute(&mut *conn)
    .await?;
    for role in &new_user.roles {
        sqlx::query("INSERT INTO user_roles (user_id, role_code, granted_by) VALUES ($1, $2, $3)")
            .bind(id.0)
            .bind(role.as_str())
            .bind(actor.user_id.map(|u| u.0))
            .execute(&mut *conn)
            .await?;
    }
    audit::append(
        conn,
        actor,
        AuditEntry::new(
            "security.user.create",
            "user",
            &new_user.username,
            format!("Created account {}", new_user.username),
        )
        .with_details(serde_json::json!({
            "roles": new_user.roles.iter().map(|r| r.as_str()).collect::<Vec<_>>(),
        })),
    )
    .await?;
    Ok(id)
}

impl Store {
    /// Loads the authentication record for a username.
    pub async fn auth_record(&self, username: &str) -> StoreResult<Option<AuthRecord>> {
        Ok(sqlx::query_as::<_, AuthRecord>(
            "SELECT id, username, kind, password_hash, mfa_secret_sealed, mfa_enabled, mfa_last_step,
                    is_active, failed_login_count, locked_until
               FROM users WHERE username = $1",
        )
        .bind(username)
        .fetch_optional(&self.pool)
        .await?)
    }

    /// Loads the authentication record for a user id.
    pub async fn auth_record_by_id(&self, user_id: UserId) -> StoreResult<AuthRecord> {
        Ok(sqlx::query_as::<_, AuthRecord>(
            "SELECT id, username, kind, password_hash, mfa_secret_sealed, mfa_enabled, mfa_last_step,
                    is_active, failed_login_count, locked_until
               FROM users WHERE id = $1",
        )
        .bind(user_id.0)
        .fetch_one(&self.pool)
        .await?)
    }

    /// Records a login attempt.
    pub async fn record_login_event(
        &self,
        username: &str,
        user_id: Option<UserId>,
        outcome: LoginOutcome,
        client_ip: Option<&str>,
    ) -> StoreResult<()> {
        sqlx::query("INSERT INTO login_events (username, user_id, outcome, client_ip) VALUES ($1, $2, $3, $4)")
            .bind(username.chars().take(64).collect::<String>())
            .bind(user_id.map(|u| u.0))
            .bind(outcome.as_str())
            .bind(client_ip)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Registers a failed password or MFA attempt, locking the account when the
    /// policy threshold is reached. Returns the lock expiry if a lock was set.
    pub async fn register_login_failure(
        &self,
        user_id: UserId,
        policy: &LockoutPolicy,
        now: DateTime<Utc>,
    ) -> StoreResult<Option<DateTime<Utc>>> {
        let mut tx = self.pool.begin().await?;
        let failures: i32 =
            sqlx::query_scalar("SELECT failed_login_count FROM users WHERE id = $1 FOR UPDATE")
                .bind(user_id.0)
                .fetch_one(&mut *tx)
                .await?;
        let (count, lock) = policy.after_failure(failures, now);
        sqlx::query("UPDATE users SET failed_login_count = $2, locked_until = coalesce($3, locked_until) WHERE id = $1")
            .bind(user_id.0)
            .bind(count)
            .bind(lock)
            .execute(&mut *tx)
            .await?;
        if lock.is_some() {
            let username: String = sqlx::query_scalar("SELECT username FROM users WHERE id = $1")
                .bind(user_id.0)
                .fetch_one(&mut *tx)
                .await?;
            audit::append(
                &mut tx,
                &Actor::system(),
                AuditEntry::new(
                    "security.user.lock",
                    "user",
                    &username,
                    format!("Locked {username} after repeated failures"),
                ),
            )
            .await?;
        }
        tx.commit().await?;
        Ok(lock)
    }

    /// Clears failure counters after a successful login.
    pub async fn register_login_success(
        &self,
        user_id: UserId,
        now: DateTime<Utc>,
    ) -> StoreResult<()> {
        sqlx::query("UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = $2 WHERE id = $1")
            .bind(user_id.0)
            .bind(now)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Issues a new session.
    pub async fn create_session(
        &self,
        user_id: UserId,
        mfa_satisfied: bool,
        client_ip: Option<&str>,
        user_agent: Option<&str>,
    ) -> StoreResult<IssuedSession> {
        let token = SecretToken::generate()?;
        let csrf = SecretToken::generate()?;
        let id = SessionId::new();
        sqlx::query(
            "INSERT INTO sessions (id, user_id, token_hash, csrf_token, mfa_satisfied, client_ip, user_agent)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(id.0)
        .bind(user_id.0)
        .bind(token.hash().to_vec())
        .bind(csrf.expose())
        .bind(mfa_satisfied)
        .bind(client_ip)
        .bind(user_agent.map(|ua| ua.chars().take(300).collect::<String>()))
        .execute(&self.pool)
        .await?;
        Ok(IssuedSession {
            id,
            csrf_token: csrf.expose().to_owned(),
            token,
        })
    }

    /// Resolves a presented token to a live session (applying the session
    /// policy) and records activity. Returns `None` for unknown, revoked,
    /// expired or idle sessions.
    pub async fn resolve_session(
        &self,
        token: &str,
        policy: &SessionPolicy,
        now: DateTime<Utc>,
    ) -> StoreResult<Option<SessionRecord>> {
        if !looks_like_token(token) {
            return Ok(None);
        }
        let record = sqlx::query_as::<_, SessionRecord>(
            "SELECT s.id, s.user_id, s.csrf_token, s.mfa_satisfied, s.created_at, s.last_seen_at
               FROM sessions s JOIN users u ON u.id = s.user_id
              WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND u.is_active",
        )
        .bind(hash_token(token).to_vec())
        .fetch_optional(&self.pool)
        .await?;
        let Some(record) = record else {
            return Ok(None);
        };
        if !policy.is_live(
            record.created_at,
            record.last_seen_at,
            record.mfa_satisfied,
            now,
        ) {
            self.revoke_session(SessionId::from_uuid(record.id)).await?;
            return Ok(None);
        }
        sqlx::query("UPDATE sessions SET last_seen_at = $2 WHERE id = $1")
            .bind(record.id)
            .bind(now)
            .execute(&self.pool)
            .await?;
        Ok(Some(record))
    }

    /// Revokes a session.
    pub async fn revoke_session(&self, id: SessionId) -> StoreResult<()> {
        sqlx::query("UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL")
            .bind(id.0)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Revokes every session of a user (password change, deactivation).
    pub async fn revoke_user_sessions(&self, user_id: UserId) -> StoreResult<()> {
        sqlx::query(
            "UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(user_id.0)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Loads the actor (roles, office, seat and effective permissions) for a user.
    pub async fn actor_for_user(&self, user_id: UserId) -> StoreResult<Actor> {
        let row = sqlx::query(
            "SELECT u.username, u.display_name, u.kind, u.employee_id, u.board_member_id,
                    (SELECT a.office_code FROM executive_appointments a
                      WHERE a.employee_id = u.employee_id AND a.ended_on IS NULL) AS office,
                    (SELECT b.seat FROM board_members b
                      WHERE b.id = u.board_member_id AND b.departed_on IS NULL) AS seat
               FROM users u WHERE u.id = $1 AND u.is_active",
        )
        .bind(user_id.0)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| DomainError::forbidden("the account is not active"))?;
        let office: Option<ExecutiveOffice> = row
            .try_get::<Option<String>, _>("office")?
            .map(|o| parse(&o))
            .transpose()?;
        let seat: Option<BoardSeat> = row
            .try_get::<Option<String>, _>("seat")?
            .map(|s| parse(&s))
            .transpose()?;
        let roles: Vec<Role> = sqlx::query_scalar::<_, String>(
            "SELECT role_code FROM user_roles WHERE user_id = $1 ORDER BY role_code",
        )
        .bind(user_id.0)
        .fetch_all(&self.pool)
        .await?
        .iter()
        .filter_map(|r| r.parse().ok())
        .collect();
        let codes: Vec<String> = sqlx::query_scalar(
            "SELECT permission_code FROM role_permissions
              WHERE role_code IN (SELECT role_code FROM user_roles WHERE user_id = $1)
             UNION SELECT permission_code FROM office_permissions WHERE office_code = $2
             UNION SELECT permission_code FROM seat_permissions WHERE seat = $3",
        )
        .bind(user_id.0)
        .bind(office.map(|o| o.as_str()))
        .bind(seat.map(|s| s.as_str()))
        .fetch_all(&self.pool)
        .await?;
        let mut permissions = PermissionSet::new();
        for code in codes {
            match code.parse::<Permission>() {
                Ok(p) => permissions.extend([p]),
                Err(_) => tracing::warn!(%code, "ignoring unknown permission code in database"),
            }
        }
        let kind: String = row.try_get("kind")?;
        Ok(Actor {
            user_id: Some(user_id),
            label: row.try_get("username")?,
            display_name: row.try_get("display_name")?,
            employee_id: row
                .try_get::<Option<Uuid>, _>("employee_id")?
                .map(EmployeeId::from_uuid),
            board_member_id: row
                .try_get::<Option<Uuid>, _>("board_member_id")?
                .map(BoardMemberId::from_uuid),
            office,
            seat,
            roles,
            is_human: kind == "human",
            permissions,
        })
    }

    /// Creates an account (administrators only).
    pub async fn create_user(&self, actor: &Actor, new_user: NewUser) -> StoreResult<UserId> {
        actor.require(Permission::UsersManage)?;
        password::check_policy(&new_user.password, &new_user.username)?;
        let hash = password::hash_password(&new_user.password)?;
        let mut tx = self.pool.begin().await?;
        let id = insert_user(&mut tx, actor, &new_user, &hash).await?;
        tx.commit().await?;
        Ok(id)
    }

    /// Lists accounts (administrators only).
    pub async fn list_users(&self, actor: &Actor) -> StoreResult<Vec<UserSummary>> {
        actor.require(Permission::UsersManage)?;
        let rows = sqlx::query(
            "SELECT u.id, u.username, u.display_name, u.kind, u.mfa_enabled, u.is_active, u.locked_until,
                    u.last_login_at, e.employee_number,
                    (SELECT a.office_code FROM executive_appointments a
                      WHERE a.employee_id = u.employee_id AND a.ended_on IS NULL) AS office,
                    (SELECT b.seat FROM board_members b WHERE b.id = u.board_member_id) AS seat,
                    coalesce((SELECT array_agg(role_code ORDER BY role_code) FROM user_roles r
                               WHERE r.user_id = u.id), '{}') AS roles
               FROM users u LEFT JOIN employees e ON e.id = u.employee_id
              ORDER BY u.username",
        )
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter()
            .map(|row| {
                Ok(UserSummary {
                    id: row.try_get("id")?,
                    username: row.try_get("username")?,
                    display_name: row.try_get("display_name")?,
                    kind: row.try_get("kind")?,
                    roles: row
                        .try_get::<Vec<String>, _>("roles")?
                        .iter()
                        .filter_map(|r| r.parse().ok())
                        .collect(),
                    mfa_enabled: row.try_get("mfa_enabled")?,
                    is_active: row.try_get("is_active")?,
                    locked_until: row.try_get("locked_until")?,
                    last_login_at: row.try_get("last_login_at")?,
                    employee_number: row.try_get("employee_number")?,
                    office: row
                        .try_get::<Option<String>, _>("office")?
                        .map(|o| parse(&o))
                        .transpose()?,
                    seat: row
                        .try_get::<Option<String>, _>("seat")?
                        .map(|s| parse(&s))
                        .transpose()?,
                })
            })
            .collect()
    }

    async fn user_id_for(&self, username: &str) -> StoreResult<UserId> {
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM users WHERE username = $1")
            .bind(username)
            .fetch_optional(&self.pool)
            .await?
            .map(UserId::from_uuid)
            .ok_or_else(|| DomainError::not_found("user", username).into())
    }

    /// Replaces a user's roles (requires role management).
    pub async fn set_user_roles(
        &self,
        actor: &Actor,
        username: &str,
        roles: &[Role],
    ) -> StoreResult<()> {
        actor.require(Permission::RolesManage)?;
        if roles.is_empty() {
            return Err(DomainError::validation("a user needs at least one role").into());
        }
        let user = self.user_id_for(username).await?;
        if Some(user) == actor.user_id
            && !roles.contains(&Role::Administrator)
            && actor.roles.contains(&Role::Administrator)
        {
            return Err(DomainError::conflict(
                "administrators cannot remove their own administrator role",
            )
            .into());
        }
        let unique: BTreeSet<Role> = roles.iter().copied().collect();
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM user_roles WHERE user_id = $1")
            .bind(user.0)
            .execute(&mut *tx)
            .await?;
        for role in &unique {
            sqlx::query(
                "INSERT INTO user_roles (user_id, role_code, granted_by) VALUES ($1, $2, $3)",
            )
            .bind(user.0)
            .bind(role.as_str())
            .bind(actor.user_id.map(|u| u.0))
            .execute(&mut *tx)
            .await?;
        }
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "security.user.roles",
                "user",
                username,
                format!("Set roles of {username}"),
            )
            .with_details(
                serde_json::json!({"roles": unique.iter().map(|r| r.as_str()).collect::<Vec<_>>()}),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Activates or deactivates an account; deactivation revokes its sessions.
    pub async fn set_user_active(
        &self,
        actor: &Actor,
        username: &str,
        active: bool,
    ) -> StoreResult<()> {
        actor.require(Permission::UsersManage)?;
        let user = self.user_id_for(username).await?;
        if Some(user) == actor.user_id && !active {
            return Err(DomainError::conflict("you cannot deactivate your own account").into());
        }
        let mut tx = self.pool.begin().await?;
        sqlx::query("UPDATE users SET is_active = $2 WHERE id = $1")
            .bind(user.0)
            .bind(active)
            .execute(&mut *tx)
            .await?;
        if !active {
            sqlx::query(
                "UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
            )
            .bind(user.0)
            .execute(&mut *tx)
            .await?;
        }
        let action = if active {
            "security.user.activate"
        } else {
            "security.user.deactivate"
        };
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                action,
                "user",
                username,
                format!(
                    "{} {username}",
                    if active { "Activated" } else { "Deactivated" }
                ),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Clears a lock.
    pub async fn unlock_user(&self, actor: &Actor, username: &str) -> StoreResult<()> {
        actor.require(Permission::UsersManage)?;
        let user = self.user_id_for(username).await?;
        let mut tx = self.pool.begin().await?;
        sqlx::query("UPDATE users SET locked_until = NULL, failed_login_count = 0 WHERE id = $1")
            .bind(user.0)
            .execute(&mut *tx)
            .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "security.user.unlock",
                "user",
                username,
                format!("Unlocked {username}"),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Changes the actor's own password after verifying the current one, and
    /// revokes all of their other sessions.
    pub async fn change_password(
        &self,
        actor: &Actor,
        current: &str,
        new_password: &str,
    ) -> StoreResult<()> {
        let user = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("not a user account"))?;
        let record = self.auth_record_by_id(user).await?;
        if !password::verify_password(current, &record.password_hash) {
            return Err(DomainError::forbidden("the current password is incorrect").into());
        }
        password::check_policy(new_password, &record.username)?;
        let hash = password::hash_password(new_password)?;
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1",
        )
        .bind(user.0)
        .bind(&hash)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(user.0)
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "security.user.password",
                "user",
                &record.username,
                "Changed password",
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Stores a sealed TOTP secret awaiting confirmation (MFA not yet enabled).
    pub async fn begin_mfa_enrollment(
        &self,
        actor: &Actor,
        sealed_secret: &[u8],
    ) -> StoreResult<()> {
        let user = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("not a user account"))?;
        sqlx::query("UPDATE users SET mfa_secret_sealed = $2, mfa_enabled = FALSE, mfa_last_step = NULL WHERE id = $1")
            .bind(user.0)
            .bind(sealed_secret)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Enables MFA after the user proved possession with a valid code.
    pub async fn confirm_mfa_enrollment(&self, actor: &Actor, step: i64) -> StoreResult<()> {
        let user = actor
            .user_id
            .ok_or_else(|| DomainError::forbidden("not a user account"))?;
        let mut tx = self.pool.begin().await?;
        let updated = sqlx::query(
            "UPDATE users SET mfa_enabled = TRUE, mfa_last_step = $2 WHERE id = $1 AND mfa_secret_sealed IS NOT NULL",
        )
        .bind(user.0)
        .bind(step)
        .execute(&mut *tx)
        .await?;
        if updated.rows_affected() != 1 {
            return Err(DomainError::conflict("start MFA enrolment first").into());
        }
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "security.user.mfa_enable",
                "user",
                &actor.label,
                "Enabled multi-factor authentication",
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Records the TOTP step just used so the same code cannot be replayed.
    pub async fn record_mfa_step(&self, user_id: UserId, step: i64) -> StoreResult<()> {
        sqlx::query("UPDATE users SET mfa_last_step = $2 WHERE id = $1 AND (mfa_last_step IS NULL OR mfa_last_step < $2)")
            .bind(user_id.0)
            .bind(step)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Disables MFA for a user (administrators, e.g. after a lost device).
    pub async fn reset_mfa(&self, actor: &Actor, username: &str) -> StoreResult<()> {
        actor.require(Permission::UsersManage)?;
        let user = self.user_id_for(username).await?;
        let mut tx = self.pool.begin().await?;
        sqlx::query("UPDATE users SET mfa_enabled = FALSE, mfa_secret_sealed = NULL, mfa_last_step = NULL WHERE id = $1")
            .bind(user.0)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(user.0)
        .execute(&mut *tx)
        .await?;
        audit::append(
            &mut tx,
            actor,
            AuditEntry::new(
                "security.user.mfa_reset",
                "user",
                username,
                format!("Reset MFA for {username}"),
            ),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Username → user id for messaging and tests.
    pub async fn user_id_by_username(&self, username: &str) -> StoreResult<UserId> {
        self.user_id_for(username).await
    }
}
