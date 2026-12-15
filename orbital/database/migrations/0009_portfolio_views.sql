-- Portfolio views: the executive office each division and employee is
-- ultimately accountable to. A division's accountable office is its
-- functional reporting office when set, otherwise its department's line office.

CREATE VIEW division_portfolio AS
SELECT v.id AS division_id,
       v.department_id,
       coalesce(v.reporting_office, d.line_office) AS office_code
  FROM divisions v
  JOIN departments d ON d.id = v.department_id;

-- Active employees placed in a department; department directors and deputies
-- (no division) belong to the department's line office.
CREATE VIEW employee_portfolio AS
SELECT e.id AS employee_id,
       coalesce(v.reporting_office, d.line_office) AS office_code
  FROM employees e
  JOIN departments d ON d.id = e.department_id
  LEFT JOIN divisions v ON v.id = e.division_id
 WHERE e.status <> 'separated';
