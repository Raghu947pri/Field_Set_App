-- Executive management: delegated authority, reporting obligations,
-- performance reviews and the executive communication centre.

CREATE TABLE authority_limits (
    office_code            TEXT PRIMARY KEY REFERENCES executive_offices (code),
    limit_minor            BIGINT NOT NULL CHECK (limit_minor >= 0),
    currency               CHAR(3) NOT NULL,
    approved_by_resolution UUID REFERENCES resolutions (id),
    effective_from         DATE NOT NULL
);

CREATE TABLE executive_reports (
    id           UUID PRIMARY KEY,
    office_code  TEXT NOT NULL REFERENCES executive_offices (code),
    period_label TEXT NOT NULL,
    due_on       DATE NOT NULL,
    status       TEXT NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'submitted', 'accepted')),
    submitted_at TIMESTAMPTZ,
    document_id  UUID REFERENCES documents (id),
    UNIQUE (office_code, period_label),
    CHECK ((status = 'due') = (submitted_at IS NULL))
);

CREATE TABLE performance_reviews (
    id                   UUID PRIMARY KEY,
    subject_employee_id  UUID NOT NULL REFERENCES employees (id),
    reviewer_employee_id UUID REFERENCES employees (id),
    reviewer_member_id   UUID REFERENCES board_members (id),
    period_label         TEXT NOT NULL,
    rating               SMALLINT CHECK (rating BETWEEN 1 AND 5),
    summary              TEXT NOT NULL,
    status               TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'final')),
    completed_on         DATE,
    UNIQUE (subject_employee_id, period_label),
    CHECK ((reviewer_employee_id IS NULL) <> (reviewer_member_id IS NULL)),
    CHECK ((status = 'final') = (completed_on IS NOT NULL AND rating IS NOT NULL))
);

CREATE TABLE messages (
    id                  UUID PRIMARY KEY,
    sender_user_id      UUID NOT NULL REFERENCES users (id),
    recipient_user_id   UUID NOT NULL REFERENCES users (id),
    subject             TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 200),
    body                TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
    sent_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    read_at             TIMESTAMPTZ,
    related_entity_type TEXT,
    related_entity_code TEXT
);
CREATE INDEX messages_recipient_idx ON messages (recipient_user_id, sent_at DESC);
CREATE INDEX messages_sender_idx ON messages (sender_user_id, sent_at DESC);
