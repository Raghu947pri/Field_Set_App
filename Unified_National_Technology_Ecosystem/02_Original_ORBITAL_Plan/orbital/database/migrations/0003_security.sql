-- Security: accounts, RBAC, sessions and login events.

CREATE TABLE users (
    id                  UUID PRIMARY KEY,
    username            TEXT NOT NULL UNIQUE CHECK (username ~ '^[a-z][a-z0-9._-]{2,63}$'),
    display_name        TEXT NOT NULL,
    employee_id         UUID UNIQUE REFERENCES employees (id),
    board_member_id     UUID UNIQUE,
    kind                TEXT NOT NULL DEFAULT 'human' CHECK (kind IN ('human', 'service')),
    password_hash       TEXT NOT NULL,
    mfa_secret_sealed   BYTEA,
    mfa_enabled         BOOLEAN NOT NULL DEFAULT FALSE,
    mfa_last_step       BIGINT,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    failed_login_count  INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
    locked_until        TIMESTAMPTZ,
    password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login_at       TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (NOT mfa_enabled OR mfa_secret_sealed IS NOT NULL),
    CHECK (employee_id IS NULL OR board_member_id IS NULL)
);

CREATE TABLE roles (
    code        TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT NOT NULL
);

CREATE TABLE permissions (
    code        TEXT PRIMARY KEY CHECK (code ~ '^[a-z_]+\.[a-z_]+$'),
    description TEXT NOT NULL
);

CREATE TABLE role_permissions (
    role_code       TEXT NOT NULL REFERENCES roles (code) ON DELETE CASCADE,
    permission_code TEXT NOT NULL REFERENCES permissions (code) ON DELETE CASCADE,
    PRIMARY KEY (role_code, permission_code)
);

CREATE TABLE office_permissions (
    office_code     TEXT NOT NULL REFERENCES executive_offices (code) ON DELETE CASCADE,
    permission_code TEXT NOT NULL REFERENCES permissions (code) ON DELETE CASCADE,
    PRIMARY KEY (office_code, permission_code)
);

CREATE TABLE seat_permissions (
    seat            TEXT NOT NULL CHECK (seat IN ('chair', 'independent_director', 'scientific_advisory',
                        'industry_advisory', 'institutional', 'audit_risk_chair',
                        'technology_innovation_chair')),
    permission_code TEXT NOT NULL REFERENCES permissions (code) ON DELETE CASCADE,
    PRIMARY KEY (seat, permission_code)
);

CREATE TABLE user_roles (
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role_code  TEXT NOT NULL REFERENCES roles (code),
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    granted_by UUID REFERENCES users (id),
    PRIMARY KEY (user_id, role_code)
);

CREATE TABLE sessions (
    id            UUID PRIMARY KEY,
    user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash    BYTEA NOT NULL UNIQUE CHECK (length(token_hash) = 32),
    csrf_token    TEXT NOT NULL,
    mfa_satisfied BOOLEAN NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at    TIMESTAMPTZ,
    client_ip     TEXT,
    user_agent    TEXT
);
CREATE INDEX sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE login_events (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    username    TEXT NOT NULL,
    user_id     UUID REFERENCES users (id) ON DELETE SET NULL,
    outcome     TEXT NOT NULL CHECK (outcome IN ('success', 'bad_password', 'unknown_user', 'locked',
                    'inactive', 'mfa_failed', 'mfa_success')),
    client_ip   TEXT
);
CREATE INDEX login_events_occurred_idx ON login_events (occurred_at DESC);
