-- Programmes, projects, risks and the financial ledger.

CREATE TABLE programmes (
    id                  UUID PRIMARY KEY,
    code                TEXT NOT NULL UNIQUE CHECK (code ~ '^PRG-[A-Z0-9]{2,12}$'),
    name                TEXT NOT NULL UNIQUE,
    category            TEXT NOT NULL CHECK (category IN ('launch_vehicles', 'satellites', 'spacecraft', 'lunar',
                            'mars', 'solar', 'deep_space', 'human_spaceflight', 'research', 'infrastructure',
                            'digital', 'corporate')),
    sponsor_office      TEXT NOT NULL REFERENCES executive_offices (code),
    status              TEXT NOT NULL CHECK (status IN ('proposed', 'active', 'on_hold', 'completed', 'cancelled')),
    objectives          TEXT NOT NULL,
    approval_request_id UUID REFERENCES approval_requests (id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE projects (
    id                         UUID PRIMARY KEY,
    code                       TEXT NOT NULL UNIQUE,
    name                       TEXT NOT NULL,
    programme_id               UUID REFERENCES programmes (id),
    sponsor_office             TEXT NOT NULL REFERENCES executive_offices (code),
    department_id              UUID NOT NULL REFERENCES departments (id),
    director_employee_id       UUID NOT NULL REFERENCES employees (id),
    budget_minor               BIGINT NOT NULL CHECK (budget_minor > 0),
    currency                   CHAR(3) NOT NULL,
    start_date                 DATE NOT NULL,
    planned_end_date           DATE NOT NULL,
    forecast_end_date          DATE NOT NULL,
    status                     TEXT NOT NULL CHECK (status IN ('proposed', 'active', 'on_hold', 'completed',
                                   'cancelled')),
    progress_percent           SMALLINT NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
    technology_readiness_level SMALLINT CHECK (technology_readiness_level BETWEEN 1 AND 9),
    international_partner      TEXT,
    description                TEXT NOT NULL,
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (planned_end_date > start_date),
    CHECK (forecast_end_date > start_date)
);
CREATE INDEX projects_sponsor_idx ON projects (sponsor_office);
CREATE INDEX projects_department_idx ON projects (department_id);
CREATE INDEX projects_programme_idx ON projects (programme_id);

CREATE TABLE milestones (
    id            UUID PRIMARY KEY,
    project_id    UUID NOT NULL REFERENCES projects (id),
    name          TEXT NOT NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('srr', 'pdr', 'cdr', 'qr', 'trr', 'frr', 'delivery', 'other')),
    planned_date  DATE NOT NULL,
    forecast_date DATE NOT NULL,
    achieved_on   DATE,
    status        TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'achieved', 'cancelled')),
    CHECK ((status = 'achieved') = (achieved_on IS NOT NULL))
);
CREATE INDEX milestones_project_idx ON milestones (project_id);

CREATE TABLE deliverables (
    id         UUID PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects (id),
    name       TEXT NOT NULL,
    due_on     DATE NOT NULL,
    status     TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'delivered', 'accepted'))
);

CREATE TABLE project_assignments (
    project_id         UUID NOT NULL REFERENCES projects (id),
    employee_id        UUID NOT NULL REFERENCES employees (id),
    role               TEXT NOT NULL,
    allocation_percent SMALLINT NOT NULL CHECK (allocation_percent BETWEEN 1 AND 100),
    PRIMARY KEY (project_id, employee_id)
);
CREATE INDEX project_assignments_employee_idx ON project_assignments (employee_id);

CREATE TABLE project_dependencies (
    project_id    UUID NOT NULL REFERENCES projects (id),
    depends_on_id UUID NOT NULL REFERENCES projects (id),
    description   TEXT NOT NULL,
    PRIMARY KEY (project_id, depends_on_id),
    CHECK (project_id <> depends_on_id)
);

CREATE TABLE project_updates (
    id                UUID PRIMARY KEY,
    project_id        UUID NOT NULL REFERENCES projects (id),
    reported_by       UUID REFERENCES users (id),
    reported_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    progress_percent  SMALLINT NOT NULL CHECK (progress_percent BETWEEN 0 AND 100),
    forecast_end_date DATE NOT NULL,
    note              TEXT NOT NULL
);
CREATE INDEX project_updates_project_idx ON project_updates (project_id, reported_at DESC);

CREATE TABLE risks (
    id                  UUID PRIMARY KEY,
    code                TEXT NOT NULL UNIQUE,
    project_id          UUID REFERENCES projects (id),
    title               TEXT NOT NULL,
    description         TEXT NOT NULL,
    category            TEXT NOT NULL CHECK (category IN ('technical', 'schedule', 'cost', 'safety',
                            'programmatic', 'security', 'scientific', 'supply')),
    likelihood          SMALLINT NOT NULL CHECK (likelihood BETWEEN 1 AND 5),
    impact              SMALLINT NOT NULL CHECK (impact BETWEEN 1 AND 5),
    status              TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'mitigating', 'escalated', 'closed')),
    owner_employee_id   UUID NOT NULL REFERENCES employees (id),
    mitigation          TEXT,
    raised_on           DATE NOT NULL,
    escalated_to_office TEXT REFERENCES executive_offices (code),
    escalated_at        TIMESTAMPTZ,
    closed_on           DATE,
    CHECK ((status = 'closed') = (closed_on IS NOT NULL)),
    CHECK ((escalated_to_office IS NULL) = (escalated_at IS NULL))
);
CREATE INDEX risks_project_idx ON risks (project_id);

CREATE TABLE fiscal_years (
    label               TEXT PRIMARY KEY,
    starts_on           DATE NOT NULL UNIQUE,
    ends_on             DATE NOT NULL,
    status              TEXT NOT NULL CHECK (status IN ('planning', 'active', 'closed')),
    appropriation_minor BIGINT NOT NULL CHECK (appropriation_minor >= 0),
    currency            CHAR(3) NOT NULL,
    CHECK (ends_on > starts_on)
);
CREATE UNIQUE INDEX fiscal_years_one_active ON fiscal_years ((TRUE)) WHERE status = 'active';

CREATE TABLE budget_lines (
    id                  UUID PRIMARY KEY,
    fiscal_year         TEXT NOT NULL REFERENCES fiscal_years (label),
    division_id         UUID NOT NULL REFERENCES divisions (id),
    category            TEXT NOT NULL CHECK (category IN ('personnel', 'operations', 'capital', 'research',
                            'procurement', 'facilities')),
    allocated_minor     BIGINT NOT NULL CHECK (allocated_minor >= 0),
    currency            CHAR(3) NOT NULL,
    approval_request_id UUID REFERENCES approval_requests (id),
    UNIQUE (fiscal_year, division_id, category)
);

CREATE TABLE expenditures (
    id                  UUID PRIMARY KEY,
    budget_line_id      UUID NOT NULL REFERENCES budget_lines (id),
    project_id          UUID REFERENCES projects (id),
    amount_minor        BIGINT NOT NULL CHECK (amount_minor > 0),
    currency            CHAR(3) NOT NULL,
    description         TEXT NOT NULL,
    incurred_on         DATE NOT NULL,
    recorded_by         UUID REFERENCES users (id),
    approval_request_id UUID REFERENCES approval_requests (id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX expenditures_line_idx ON expenditures (budget_line_id);
CREATE INDEX expenditures_project_idx ON expenditures (project_id);

CREATE TABLE revenues (
    id            UUID PRIMARY KEY,
    fiscal_year   TEXT NOT NULL REFERENCES fiscal_years (label),
    source        TEXT NOT NULL CHECK (source IN ('commercial_launch', 'satellite_services', 'data_products',
                      'technology_licensing', 'international_contributions')),
    amount_minor  BIGINT NOT NULL CHECK (amount_minor > 0),
    currency      CHAR(3) NOT NULL,
    description   TEXT NOT NULL,
    recognised_on DATE NOT NULL,
    recorded_by   UUID REFERENCES users (id)
);
