-- Persisted simulation runs: every run records the model, its version and
-- validation status at run time, the full inputs and outputs, and who ran it.

CREATE TABLE simulation_runs (
    id                UUID PRIMARY KEY,
    code              TEXT NOT NULL UNIQUE,
    model_id          TEXT NOT NULL,
    model_version     TEXT NOT NULL,
    validation_status TEXT NOT NULL CHECK (validation_status IN ('unverified', 'verified_analytic',
                          'verified_reference')),
    inputs            JSONB NOT NULL,
    outputs           JSONB NOT NULL,
    summary           TEXT NOT NULL,
    run_by            UUID NOT NULL REFERENCES users (id),
    run_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    duration_ms       INTEGER NOT NULL CHECK (duration_ms >= 0),
    project_id        UUID REFERENCES projects (id)
);
CREATE INDEX simulation_runs_model_idx ON simulation_runs (model_id, run_at DESC);
CREATE INDEX simulation_runs_user_idx ON simulation_runs (run_by, run_at DESC);
