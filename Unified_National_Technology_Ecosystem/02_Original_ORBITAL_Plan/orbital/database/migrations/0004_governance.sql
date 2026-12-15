-- Governance: documents, board, committees, meetings, resolutions, votes,
-- conflict-of-interest declarations and the decision register.

CREATE TABLE documents (
    id             UUID PRIMARY KEY,
    code           TEXT NOT NULL UNIQUE,
    title          TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
    doc_type       TEXT NOT NULL CHECK (doc_type IN ('board_paper', 'minutes', 'resolution',
                       'decision_dossier', 'assessment', 'audit_report', 'strategic_review',
                       'executive_report', 'proposal', 'policy', 'other')),
    body           TEXT NOT NULL CHECK (length(body) > 0),
    content_sha256 BYTEA NOT NULL CHECK (length(content_sha256) = 32),
    external_uri   TEXT,
    created_by     UUID REFERENCES users (id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE board_members (
    id             UUID PRIMARY KEY,
    code           TEXT NOT NULL UNIQUE CHECK (code ~ '^BRD-[0-9]{2}$'),
    full_name      TEXT NOT NULL,
    seat           TEXT NOT NULL CHECK (seat IN ('chair', 'independent_director', 'scientific_advisory',
                       'industry_advisory', 'institutional', 'audit_risk_chair',
                       'technology_innovation_chair')),
    is_independent BOOLEAN NOT NULL,
    is_voting      BOOLEAN NOT NULL DEFAULT TRUE,
    biography      TEXT NOT NULL,
    appointed_on   DATE NOT NULL,
    term_ends_on   DATE NOT NULL,
    departed_on    DATE,
    CHECK (term_ends_on > appointed_on)
);
-- Every seat except Independent Director has a single holder.
CREATE UNIQUE INDEX board_members_single_seat ON board_members (seat)
    WHERE departed_on IS NULL AND seat <> 'independent_director';
ALTER TABLE users ADD FOREIGN KEY (board_member_id) REFERENCES board_members (id);

CREATE TABLE committees (
    id              UUID PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL UNIQUE,
    charter         TEXT NOT NULL,
    chair_member_id UUID REFERENCES board_members (id)
);

CREATE TABLE committee_members (
    committee_id UUID NOT NULL REFERENCES committees (id) ON DELETE CASCADE,
    member_id    UUID NOT NULL REFERENCES board_members (id),
    PRIMARY KEY (committee_id, member_id)
);

CREATE TABLE meetings (
    id               UUID PRIMARY KEY,
    code             TEXT NOT NULL UNIQUE,
    body             TEXT NOT NULL CHECK (body IN ('board', 'committee', 'executive_leadership_team')),
    committee_id     UUID REFERENCES committees (id),
    title            TEXT NOT NULL,
    scheduled_start  TIMESTAMPTZ NOT NULL,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 15 AND 600),
    location         TEXT NOT NULL,
    status           TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'in_progress',
                         'completed', 'cancelled')),
    convened_by      UUID REFERENCES users (id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((body = 'committee') = (committee_id IS NOT NULL))
);
CREATE INDEX meetings_start_idx ON meetings (scheduled_start);

CREATE TABLE meeting_attendees (
    id              UUID PRIMARY KEY,
    meeting_id      UUID NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    board_member_id UUID REFERENCES board_members (id),
    employee_id     UUID REFERENCES employees (id),
    role            TEXT NOT NULL CHECK (role IN ('member', 'presenter', 'secretary', 'observer')),
    attended        BOOLEAN,
    CHECK ((board_member_id IS NULL) <> (employee_id IS NULL)),
    UNIQUE (meeting_id, board_member_id),
    UNIQUE (meeting_id, employee_id)
);

CREATE TABLE resolutions (
    id                      UUID PRIMARY KEY,
    code                    TEXT NOT NULL UNIQUE,
    title                   TEXT NOT NULL,
    text                    TEXT NOT NULL,
    meeting_id              UUID REFERENCES meetings (id),
    status                  TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'passed',
                                'rejected', 'lapsed', 'withdrawn')),
    proposed_by_member_id   UUID REFERENCES board_members (id),
    responsible_employee_id UUID NOT NULL REFERENCES employees (id),
    approval_request_id     UUID,
    opened_at               TIMESTAMPTZ,
    closed_at               TIMESTAMPTZ,
    eligible_voters         INTEGER CHECK (eligible_voters >= 0),
    votes_for               INTEGER CHECK (votes_for >= 0),
    votes_against           INTEGER CHECK (votes_against >= 0),
    abstentions             INTEGER CHECK (abstentions >= 0),
    created_by              UUID REFERENCES users (id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((status IN ('passed', 'rejected', 'lapsed')) = (closed_at IS NOT NULL AND votes_for IS NOT NULL)
           OR status = 'withdrawn')
);

CREATE TABLE resolution_votes (
    resolution_id UUID NOT NULL REFERENCES resolutions (id),
    member_id     UUID NOT NULL REFERENCES board_members (id),
    choice        TEXT NOT NULL CHECK (choice IN ('for', 'against', 'abstain')),
    cast_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (resolution_id, member_id)
);

CREATE TABLE agenda_items (
    id                   UUID PRIMARY KEY,
    meeting_id           UUID NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    position             SMALLINT NOT NULL CHECK (position > 0),
    title                TEXT NOT NULL,
    description          TEXT NOT NULL,
    item_type            TEXT NOT NULL CHECK (item_type IN ('information', 'discussion', 'decision')),
    presenter_employee_id UUID REFERENCES employees (id),
    resolution_id        UUID REFERENCES resolutions (id),
    document_id          UUID REFERENCES documents (id),
    UNIQUE (meeting_id, position)
);

CREATE TABLE meeting_minutes (
    meeting_id  UUID PRIMARY KEY REFERENCES meetings (id),
    document_id UUID NOT NULL REFERENCES documents (id),
    status      TEXT NOT NULL CHECK (status IN ('draft', 'approved')),
    recorded_by UUID REFERENCES users (id),
    approved_by UUID REFERENCES users (id),
    approved_at TIMESTAMPTZ,
    CHECK ((status = 'approved') = (approved_at IS NOT NULL))
);

CREATE TABLE action_items (
    id                UUID PRIMARY KEY,
    code              TEXT NOT NULL UNIQUE,
    meeting_id        UUID REFERENCES meetings (id),
    title             TEXT NOT NULL,
    owner_employee_id UUID NOT NULL REFERENCES employees (id),
    due_on            DATE NOT NULL,
    status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
    completed_at      TIMESTAMPTZ
);
CREATE INDEX action_items_owner_idx ON action_items (owner_employee_id) WHERE status = 'open';

CREATE TABLE interest_declarations (
    id                  UUID PRIMARY KEY,
    code                TEXT NOT NULL UNIQUE,
    declarant_kind      TEXT NOT NULL CHECK (declarant_kind IN ('board_member', 'executive')),
    board_member_id     UUID REFERENCES board_members (id),
    employee_id         UUID REFERENCES employees (id),
    subject             TEXT NOT NULL,
    description         TEXT NOT NULL,
    resolution_id       UUID REFERENCES resolutions (id),
    approval_request_id UUID,
    status              TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'managed', 'closed')),
    mitigation          TEXT,
    declared_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((declarant_kind = 'board_member') = (board_member_id IS NOT NULL)),
    CHECK ((declarant_kind = 'executive') = (employee_id IS NOT NULL))
);

CREATE TABLE decisions (
    id                      UUID PRIMARY KEY,
    code                    TEXT NOT NULL UNIQUE,
    title                   TEXT NOT NULL,
    decision_body           TEXT NOT NULL CHECK (decision_body IN ('board', 'committee', 'executive')),
    office_code             TEXT REFERENCES executive_offices (code),
    committee_id            UUID REFERENCES committees (id),
    decided_on              DATE NOT NULL,
    decided_by_user         UUID REFERENCES users (id),
    responsible_employee_id UUID NOT NULL REFERENCES employees (id),
    status                  TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded',
                                'in_implementation', 'implemented', 'superseded')),
    rationale               TEXT NOT NULL,
    resolution_id           UUID REFERENCES resolutions (id),
    approval_request_id     UUID,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((decision_body = 'executive') = (office_code IS NOT NULL)),
    CHECK ((decision_body = 'committee') = (committee_id IS NOT NULL))
);

CREATE TABLE decision_documents (
    decision_id UUID NOT NULL REFERENCES decisions (id),
    document_id UUID NOT NULL REFERENCES documents (id),
    PRIMARY KEY (decision_id, document_id)
);

-- Every decision must carry supporting documentation (checked at commit).
CREATE FUNCTION assert_decision_documented(p_decision UUID) RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM decisions WHERE id = p_decision)
       AND NOT EXISTS (SELECT 1 FROM decision_documents WHERE decision_id = p_decision) THEN
        RAISE EXCEPTION 'decision % has no supporting document', p_decision
            USING ERRCODE = 'check_violation';
    END IF;
END;
$$;

CREATE FUNCTION decisions_require_document() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM assert_decision_documented(NEW.id);
    RETURN NULL;
END;
$$;

CREATE FUNCTION decision_documents_keep_one() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM assert_decision_documented(OLD.decision_id);
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER decisions_documented AFTER INSERT ON decisions
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION decisions_require_document();
CREATE CONSTRAINT TRIGGER decision_documents_kept AFTER DELETE ON decision_documents
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION decision_documents_keep_one();
