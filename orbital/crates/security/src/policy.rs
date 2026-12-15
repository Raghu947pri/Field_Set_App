//! Session lifetime and account lockout policies.

use chrono::{DateTime, Duration, Utc};

/// Session lifetime rules.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SessionPolicy {
    /// Maximum session age regardless of activity.
    pub absolute_lifetime: Duration,
    /// Maximum inactivity before the session expires.
    pub idle_timeout: Duration,
    /// Time allowed to complete the MFA step after the password step.
    pub mfa_window: Duration,
}

impl Default for SessionPolicy {
    fn default() -> Self {
        Self {
            absolute_lifetime: Duration::hours(12),
            idle_timeout: Duration::minutes(60),
            mfa_window: Duration::minutes(5),
        }
    }
}

impl SessionPolicy {
    /// Whether a session is still usable at `now`.
    pub fn is_live(
        &self,
        created_at: DateTime<Utc>,
        last_seen_at: DateTime<Utc>,
        mfa_satisfied: bool,
        now: DateTime<Utc>,
    ) -> bool {
        let lifetime = if mfa_satisfied {
            self.absolute_lifetime
        } else {
            self.mfa_window
        };
        now < created_at + lifetime && now < last_seen_at + self.idle_timeout
    }
}

/// Account lockout rules.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LockoutPolicy {
    /// Consecutive failures that trigger a lock.
    pub max_failures: i32,
    /// Duration of the lock.
    pub lock_duration: Duration,
}

impl Default for LockoutPolicy {
    fn default() -> Self {
        Self {
            max_failures: 5,
            lock_duration: Duration::minutes(15),
        }
    }
}

impl LockoutPolicy {
    /// Updates the failure counter after a failed attempt and returns the new
    /// count and, when the threshold is reached, the lock expiry.
    pub fn after_failure(&self, failures: i32, now: DateTime<Utc>) -> (i32, Option<DateTime<Utc>>) {
        let count = failures.saturating_add(1);
        if count >= self.max_failures {
            (0, Some(now + self.lock_duration))
        } else {
            (count, None)
        }
    }

    /// Whether the account is locked at `now`.
    pub fn is_locked(&self, locked_until: Option<DateTime<Utc>>, now: DateTime<Utc>) -> bool {
        locked_until.is_some_and(|until| now < until)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_expiry() {
        let p = SessionPolicy::default();
        let t0 = Utc::now();
        assert!(p.is_live(t0, t0, true, t0 + Duration::minutes(30)));
        assert!(
            !p.is_live(t0, t0, true, t0 + Duration::minutes(61)),
            "idle timeout"
        );
        let active = t0 + Duration::hours(11) + Duration::minutes(50);
        assert!(p.is_live(t0, active, true, active + Duration::minutes(5)));
        assert!(
            !p.is_live(t0, active, true, t0 + Duration::hours(12)),
            "absolute lifetime"
        );
        assert!(
            !p.is_live(t0, t0, false, t0 + Duration::minutes(6)),
            "MFA window"
        );
    }

    #[test]
    fn lockout_after_five_failures() {
        let p = LockoutPolicy::default();
        let now = Utc::now();
        let mut count = 0;
        for _ in 0..4 {
            let (c, lock) = p.after_failure(count, now);
            assert!(lock.is_none());
            count = c;
        }
        let (c, lock) = p.after_failure(count, now);
        assert_eq!(c, 0);
        let until = lock.unwrap();
        assert!(p.is_locked(Some(until), now));
        assert!(!p.is_locked(Some(until), until));
        assert!(!p.is_locked(None, now));
    }
}
