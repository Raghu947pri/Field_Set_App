-- Organisation: executive offices, departments, divisions, facilities,
-- employees and executive appointments.

CREATE TABLE executive_offices (
    code                   TEXT PRIMARY KEY,
    ordinal                SMALLINT NOT NULL UNIQUE CHECK (ordinal BETWEEN 1 AND 18),
    executive_code         TEXT NOT NULL UNIQUE CHECK (executive_code ~ '^EXE-[0-9]{2}$'),
    abbreviation           TEXT NOT NULL UNIQUE,
    title                  TEXT NOT NULL,
    mandate                TEXT NOT NULL,
    responsibilities       TEXT[] NOT NULL,
    reports_to             TEXT REFERENCES executive_offices (code),
    independent_escalation BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE departments (
    id                   UUID PRIMARY KEY,
    code                 TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z]$'),
    name                 TEXT NOT NULL UNIQUE,
    mission              TEXT NOT NULL,
    line_office          TEXT NOT NULL REFERENCES executive_offices (code),
    director_id          UUID,
    authorised_headcount INTEGER NOT NULL CHECK (authorised_headcount >= 0),
    is_extension         BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE divisions (
    id                   UUID PRIMARY KEY,
    department_id        UUID NOT NULL REFERENCES departments (id),
    code                 TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z][0-9]{1,2}$'),
    name                 TEXT NOT NULL,
    mandate              TEXT NOT NULL,
    reporting_office     TEXT REFERENCES executive_offices (code),
    head_id              UUID,
    authorised_headcount INTEGER NOT NULL CHECK (authorised_headcount >= 0),
    UNIQUE (department_id, name),
    UNIQUE (id, department_id)
);

CREATE TABLE facilities (
    id                   UUID PRIMARY KEY,
    code                 TEXT NOT NULL UNIQUE CHECK (code ~ '^FAC-[0-9]{2}$'),
    name                 TEXT NOT NULL UNIQUE,
    kind                 TEXT NOT NULL CHECK (kind IN ('headquarters', 'administration', 'manufacturing',
                             'integration', 'research', 'laboratory', 'operations', 'digital', 'testing',
                             'campus', 'logistics', 'training', 'launch')),
    department_id        UUID NOT NULL REFERENCES departments (id),
    director_id          UUID,
    operating_status     TEXT NOT NULL CHECK (operating_status IN ('operational', 'commissioning',
                             'under_maintenance', 'under_construction', 'decommissioned')),
    campus_zone          TEXT NOT NULL,
    gross_floor_area_m2  INTEGER NOT NULL CHECK (gross_floor_area_m2 > 0),
    commissioned_year    SMALLINT NOT NULL CHECK (commissioned_year BETWEEN 1900 AND 2200),
    description          TEXT NOT NULL
);

CREATE FUNCTION hierarchy_rank(p_level TEXT) RETURNS SMALLINT
LANGUAGE sql IMMUTABLE
AS $$
    SELECT CASE p_level
        WHEN 'board' THEN 0 WHEN 'chief_executive' THEN 1 WHEN 'executive' THEN 2
        WHEN 'department_director' THEN 3 WHEN 'deputy_director' THEN 4 WHEN 'division_head' THEN 5
        WHEN 'general_manager' THEN 6 WHEN 'senior_manager' THEN 7 WHEN 'manager' THEN 8
        WHEN 'team_leader' THEN 9 WHEN 'staff' THEN 10 END::smallint;
$$;

CREATE TABLE employees (
    id               UUID PRIMARY KEY,
    employee_number  TEXT NOT NULL UNIQUE CHECK (employee_number ~ '^E[0-9]{6}$'),
    given_name       TEXT NOT NULL CHECK (length(given_name) BETWEEN 1 AND 80),
    family_name      TEXT NOT NULL CHECK (length(family_name) BETWEEN 1 AND 80),
    job_title        TEXT NOT NULL CHECK (length(job_title) BETWEEN 1 AND 120),
    hierarchy_level  TEXT NOT NULL CHECK (hierarchy_level IN ('chief_executive', 'executive',
                         'department_director', 'deputy_director', 'division_head', 'general_manager',
                         'senior_manager', 'manager', 'team_leader', 'staff')),
    job_family       TEXT NOT NULL CHECK (job_family IN ('leadership', 'management', 'engineering',
                         'science', 'research', 'technical', 'corporate', 'digital')),
    department_id    UUID REFERENCES departments (id),
    division_id      UUID,
    facility_id      UUID REFERENCES facilities (id),
    manager_id       UUID REFERENCES employees (id),
    email            TEXT NOT NULL UNIQUE,
    hire_date        DATE NOT NULL,
    status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_leave', 'separated')),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (division_id, department_id) REFERENCES divisions (id, department_id),
    CHECK (division_id IS NULL OR department_id IS NOT NULL),
    CHECK ((hierarchy_level = 'chief_executive') = (manager_id IS NULL))
);
CREATE INDEX employees_manager_idx ON employees (manager_id);
CREATE INDEX employees_department_idx ON employees (department_id);
CREATE INDEX employees_division_idx ON employees (division_id);
CREATE INDEX employees_facility_idx ON employees (facility_id);
CREATE INDEX employees_name_idx ON employees (lower(family_name), lower(given_name));
CREATE UNIQUE INDEX employees_one_chief_executive ON employees ((TRUE))
    WHERE hierarchy_level = 'chief_executive' AND status <> 'separated';

-- Defence in depth for the reporting-line invariant (also enforced in Rust):
-- managers must be strictly more senior, which also rules out cycles.
CREATE FUNCTION employees_check_reporting_line() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_manager_level TEXT;
BEGIN
    IF NEW.manager_id IS NOT NULL THEN
        SELECT hierarchy_level INTO v_manager_level FROM employees WHERE id = NEW.manager_id;
        IF hierarchy_rank(v_manager_level) >= hierarchy_rank(NEW.hierarchy_level) THEN
            RAISE EXCEPTION 'reporting line violation: a % cannot report to a %',
                NEW.hierarchy_level, v_manager_level USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.hierarchy_level IS DISTINCT FROM OLD.hierarchy_level THEN
        IF EXISTS (SELECT 1 FROM employees
                    WHERE manager_id = NEW.id
                      AND hierarchy_rank(hierarchy_level) <= hierarchy_rank(NEW.hierarchy_level)) THEN
            RAISE EXCEPTION 'reporting line violation: direct reports of % would not be junior',
                NEW.employee_number USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;
CREATE TRIGGER employees_reporting_line BEFORE INSERT OR UPDATE ON employees
    FOR EACH ROW EXECUTE FUNCTION employees_check_reporting_line();

ALTER TABLE departments ADD FOREIGN KEY (director_id) REFERENCES employees (id);
ALTER TABLE divisions ADD FOREIGN KEY (head_id) REFERENCES employees (id);
ALTER TABLE facilities ADD FOREIGN KEY (director_id) REFERENCES employees (id);

CREATE TABLE executive_appointments (
    id           UUID PRIMARY KEY,
    office_code  TEXT NOT NULL REFERENCES executive_offices (code),
    employee_id  UUID NOT NULL REFERENCES employees (id),
    appointed_on DATE NOT NULL,
    term_ends_on DATE,
    ended_on     DATE,
    CHECK (ended_on IS NULL OR ended_on >= appointed_on),
    CHECK (term_ends_on IS NULL OR term_ends_on > appointed_on)
);
CREATE UNIQUE INDEX appointments_one_holder_per_office ON executive_appointments (office_code)
    WHERE ended_on IS NULL;
CREATE UNIQUE INDEX appointments_one_office_per_employee ON executive_appointments (employee_id)
    WHERE ended_on IS NULL;

CREATE FUNCTION appointments_check_level() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_level TEXT;
BEGIN
    SELECT hierarchy_level INTO v_level FROM employees WHERE id = NEW.employee_id;
    IF (NEW.office_code = 'ceo' AND v_level <> 'chief_executive')
       OR (NEW.office_code <> 'ceo' AND v_level <> 'executive') THEN
        RAISE EXCEPTION 'office % cannot be held by an employee at level %', NEW.office_code, v_level
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER appointments_level BEFORE INSERT OR UPDATE ON executive_appointments
    FOR EACH ROW EXECUTE FUNCTION appointments_check_level();
