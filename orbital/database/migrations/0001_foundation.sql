-- ORBITAL foundation: organisation profile, human-readable codes, audit trail.
--
-- ORBITAL is a fictional organisation; the profile row records that fact and
-- the disclaimer is shown on every page.

CREATE TABLE organisation_profile (
    id                      SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    name                    TEXT NOT NULL,
    short_name              TEXT NOT NULL,
    reporting_currency      CHAR(3) NOT NULL CHECK (reporting_currency ~ '^[A-Z]{3}$'),
    fiscal_year_start_month SMALLINT NOT NULL CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
    is_fictional            BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_fictional),
    disclaimer              TEXT NOT NULL,
    seeded_reference_date   DATE,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Per-scope counters for codes such as APR-2026-0001.
CREATE TABLE code_counters (
    scope      TEXT PRIMARY KEY,
    last_value INTEGER NOT NULL CHECK (last_value > 0)
);

CREATE FUNCTION next_code(p_prefix TEXT, p_year INTEGER, p_width INTEGER)
RETURNS TEXT
LANGUAGE sql
AS $$
    INSERT INTO code_counters (scope, last_value)
    VALUES (p_prefix || '-' || p_year, 1)
    ON CONFLICT (scope) DO UPDATE SET last_value = code_counters.last_value + 1
    RETURNING p_prefix || '-' || p_year || '-' || lpad(last_value::text, p_width, '0');
$$;

-- Append-only, hash-chained audit trail.
--
-- Each row stores the SHA-256 of its predecessor (prev_hash) and of its own
-- canonical content (row_hash). Appends are serialised by an advisory lock and
-- numbered with a gap-free chain_seq, so verification walks the chain in
-- chain_seq order. Audit rows must be written in READ COMMITTED transactions
-- (the application default) so that the trigger sees the latest link.
CREATE TABLE audit_log (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    chain_seq     BIGINT NOT NULL UNIQUE,
    occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor_user_id UUID,
    actor_label   TEXT NOT NULL,
    action        TEXT NOT NULL CHECK (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
    entity_type   TEXT NOT NULL,
    entity_id     TEXT NOT NULL,
    summary       TEXT NOT NULL,
    details       JSONB NOT NULL DEFAULT '{}'::jsonb,
    prev_hash     BYTEA,
    row_hash      BYTEA NOT NULL
);
CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id);
CREATE INDEX audit_log_occurred_idx ON audit_log (occurred_at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_user_id);

CREATE FUNCTION audit_row_digest(
    p_prev BYTEA, p_occurred TIMESTAMPTZ, p_actor UUID, p_actor_label TEXT, p_action TEXT,
    p_entity_type TEXT, p_entity_id TEXT, p_summary TEXT, p_details JSONB)
RETURNS BYTEA
LANGUAGE sql STABLE
AS $$
    SELECT sha256(convert_to(concat_ws(E'\x1f',
        coalesce(encode(p_prev, 'hex'), ''),
        to_char(p_occurred AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        coalesce(p_actor::text, ''),
        p_actor_label, p_action, p_entity_type, p_entity_id, p_summary, p_details::text), 'UTF8'));
$$;

CREATE FUNCTION audit_log_chain() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_seq  BIGINT;
    v_prev BYTEA;
BEGIN
    PERFORM pg_advisory_xact_lock(7011970);
    SELECT chain_seq, row_hash INTO v_seq, v_prev
      FROM audit_log ORDER BY chain_seq DESC LIMIT 1;
    NEW.chain_seq := coalesce(v_seq, 0) + 1;
    NEW.prev_hash := v_prev;
    NEW.row_hash := audit_row_digest(v_prev, NEW.occurred_at, NEW.actor_user_id, NEW.actor_label,
        NEW.action, NEW.entity_type, NEW.entity_id, NEW.summary, NEW.details);
    RETURN NEW;
END;
$$;
CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_chain();

CREATE FUNCTION audit_log_immutable() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION audit_log_immutable();

-- Returns the chain_seq of the first broken link, or NULL when intact.
CREATE FUNCTION audit_log_first_broken_link() RETURNS BIGINT
LANGUAGE sql STABLE
AS $$
    SELECT chain_seq FROM (
        SELECT chain_seq, prev_hash, row_hash,
               lag(row_hash)  OVER (ORDER BY chain_seq) AS expected_prev,
               lag(chain_seq) OVER (ORDER BY chain_seq) AS previous_seq,
               audit_row_digest(prev_hash, occurred_at, actor_user_id, actor_label, action,
                                entity_type, entity_id, summary, details) AS recomputed
          FROM audit_log) chain
     WHERE prev_hash IS DISTINCT FROM expected_prev
        OR row_hash <> recomputed
        OR chain_seq <> coalesce(previous_seq, 0) + 1
     ORDER BY chain_seq
     LIMIT 1;
$$;
