-- Approval workflows and CQSO safety holds.

CREATE TABLE approval_requests (
    id               UUID PRIMARY KEY,
    code             TEXT NOT NULL UNIQUE,
    kind             TEXT NOT NULL CHECK (kind IN ('programme_proposal', 'budget_allocation', 'expenditure',
                         'technical_change', 'safety_waiver', 'policy')),
    title            TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    description      TEXT NOT NULL,
    requested_by     UUID NOT NULL REFERENCES users (id),
    requester_office TEXT REFERENCES executive_offices (code),
    portfolio_office TEXT NOT NULL REFERENCES executive_offices (code),
    amount_minor     BIGINT CHECK (amount_minor >= 0),
    currency         CHAR(3),
    safety_critical  BOOLEAN NOT NULL DEFAULT FALSE,
    board_required   BOOLEAN NOT NULL DEFAULT FALSE,
    subject_type     TEXT CHECK (subject_type IN ('project', 'programme', 'budget_line')),
    subject_id       UUID,
    payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
    status           TEXT NOT NULL DEFAULT 'in_review' CHECK (status IN ('in_review', 'on_hold', 'approved',
                         'rejected', 'withdrawn')),
    submitted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at       TIMESTAMPTZ,
    CHECK ((amount_minor IS NULL) = (currency IS NULL)),
    CHECK ((subject_type IS NULL) = (subject_id IS NULL)),
    CHECK ((status IN ('approved', 'rejected', 'withdrawn')) = (decided_at IS NOT NULL))
);
CREATE INDEX approval_requests_status_idx ON approval_requests (status);
CREATE INDEX approval_requests_requester_idx ON approval_requests (requested_by);

CREATE TABLE approval_steps (
    id            UUID PRIMARY KEY,
    request_id    UUID NOT NULL REFERENCES approval_requests (id),
    sequence      SMALLINT NOT NULL CHECK (sequence > 0),
    kind          TEXT NOT NULL CHECK (kind IN ('assessment', 'concurrence', 'approval', 'board_resolution')),
    approver_kind TEXT NOT NULL CHECK (approver_kind IN ('office', 'board')),
    office_code   TEXT REFERENCES executive_offices (code),
    purpose       TEXT NOT NULL,
    status        TEXT NOT NULL CHECK (status IN ('waiting', 'pending', 'approved', 'rejected', 'cancelled')),
    pending_since TIMESTAMPTZ,
    decided_by    UUID REFERENCES users (id),
    decided_at    TIMESTAMPTZ,
    comment       TEXT,
    resolution_id UUID REFERENCES resolutions (id),
    UNIQUE (request_id, sequence),
    CHECK ((approver_kind = 'office') = (office_code IS NOT NULL)),
    CHECK ((approver_kind = 'board') = (kind = 'board_resolution'))
);
-- Exactly one step can be awaiting a decision at a time.
CREATE UNIQUE INDEX approval_steps_one_pending ON approval_steps (request_id) WHERE status = 'pending';
CREATE INDEX approval_steps_office_pending_idx ON approval_steps (office_code) WHERE status = 'pending';

CREATE TABLE safety_holds (
    id                UUID PRIMARY KEY,
    code              TEXT NOT NULL UNIQUE,
    subject_type      TEXT NOT NULL CHECK (subject_type IN ('approval_request', 'project')),
    subject_id        UUID NOT NULL,
    reason            TEXT NOT NULL CHECK (length(reason) >= 20),
    placed_by         UUID NOT NULL REFERENCES users (id),
    placed_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    released_by       UUID REFERENCES users (id),
    released_at       TIMESTAMPTZ,
    release_rationale TEXT,
    CHECK ((released_at IS NULL) = (released_by IS NULL)),
    CHECK ((released_at IS NULL) = (release_rationale IS NULL))
);
CREATE INDEX safety_holds_active_idx ON safety_holds (subject_type, subject_id) WHERE released_at IS NULL;

ALTER TABLE resolutions ADD FOREIGN KEY (approval_request_id) REFERENCES approval_requests (id);
ALTER TABLE interest_declarations ADD FOREIGN KEY (approval_request_id) REFERENCES approval_requests (id);
ALTER TABLE decisions ADD FOREIGN KEY (approval_request_id) REFERENCES approval_requests (id);
