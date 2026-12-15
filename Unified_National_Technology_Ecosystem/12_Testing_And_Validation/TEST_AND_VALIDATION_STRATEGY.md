# Test and Validation Strategy

**Document ID:** UNTE-TV-001 · **Version:** 1.0 · **Date:** 2026-12-15 · **Owner:** Chief Engineering Officer with the Group CQSO
Baseline results: [BASELINE_VERIFICATION_2026-12-15.md](BASELINE_VERIFICATION_2026-12-15.md)

## 1. Definition of done (adopted from the ORBITAL brief §22, applied to every division)

A feature, interface or model is **done** only when:

* it compiles, and its tests pass in CI on Windows and Linux;
* database operations are checked against a real PostgreSQL;
* permissions are tested (allowed and denied cases);
* error handling is tested;
* persistence is verified;
* integration with dependent modules is tested;
* performance is measured against its target;
* limitations are documented.

And, from the same brief: a dashboard is not done if any displayed value is hard-coded; a workflow
is not done if it only changes the interface without saving its result; a simulation is not done
without defined inputs, assumptions and a validation approach. **Only then may its status tag move
to EV.**

## 2. Test levels

| Level | Purpose | Tooling | Exists today |
|-------|---------|---------|--------------|
| Unit | Domain rules | `cargo test`; `pytest` (transitional) | 175 Rust + 57 Python tests (EV) |
| Property | Invariants over generated inputs (money arithmetic, reporting lines, routing) | `proptest` (already an ORBITAL dependency) | Dependency present |
| Integration | Store, migrations, events, identity against real services | PostgreSQL 16 and NATS in CI | No (P) |
| Contract | Every cross-division interface, both sides, against its schema and version | Schema compatibility checks; consumer-driven tests | No (P) |
| Differential | Rust ports against the Python fab reference | Grid comparison (physics), statistical parity (fab model) | No (P) |
| Scenario (end to end) | Cross-division workflows with real records | Federation runs with assertions | No (P) |
| Performance | Latency, throughput, frame rate, simulation speed | Criterion benchmarks (ORBITAL has some), load tests | Partial (benchmarks for mechanics and propulsion, ED) |
| Security | Authentication, authorisation, audit chain, OT/IT segregation | Automated checks; external penetration test | Primitives tested (EV) |
| Model validation | Physics and engineering models against published references | Model cards; reference register | Semi physics tests (EV); ORBITAL model-card completeness (EV) |
| Document consistency | Registers and code agree | `unte-contracts` register test | Reference crate test (P, runs) |

## 3. The directive's Phase 7 items

### 3.1 Divisional communication (WP-7.1)

| Test | Pass condition |
|------|----------------|
| Each of the 37 interfaces | Producer and consumer pass the same contract test for the current schema version |
| Event delivery | At-least-once delivery, idempotent consumption: replaying a stream produces no duplicate effects |
| Ordering | Per-aggregate order preserved across relay restarts |
| Degraded mode | With the backbone stopped, divisions keep operating; buffered events replay in order on restart (architecture §9) |
| Latency | p95 under 2 s end to end |

### 3.2 Shared databases (WP-7.2)

| Test | Pass condition |
|------|----------------|
| Migrations | ORBITAL 0001–0008 (and later) plus new migrations apply to an empty PostgreSQL 16; the `fab` schema applies unchanged |
| Constraints | The reporting-line trigger rejects invalid managers; `is_fictional` cannot be set false; decision records require a document (ORBITAL triggers) |
| Audit chain | `audit_log_first_broken_link` returns none after a workload; tampering is detected |
| Ownership | No context writes another context's tables (static check of SQL in each crate) |
| Backup and restore | Restore to a point in time reproduces ledgers and audit chain |

### 3.3 Financial integration (WP-7.3)

| Test | Pass condition |
|------|----------------|
| Money | No cross-currency arithmetic compiles or runs without a rate (ORBITAL rule) |
| Intercompany | Every invoice has a matched counterpart; unmatched pairs block consolidation |
| Eliminations | Consolidated revenue excludes intercompany revenue; unrealised profit on parts inside assets under construction is eliminated |
| Divisional visibility | Divisional ledgers are byte-identical before and after a consolidation run |
| Approvals | Spending above a limit escalates office → CFO → CEO → board at the right scope; self-approval is impossible |

### 3.4 Manufacturing workflows (WP-7.4)

| Test | Pass condition |
|------|----------------|
| Fab physics parity | Rust and Python agree to a relative error of 1e-12 on a parameter grid for every physics function |
| Fab model parity | Over 30 seeds at the reference scenario, Rust KPIs (WIP, cycle time, X-factor, die yield, power, water) fall in Python's 95 % band; Little's law within 5 % |
| Master data | Provenance counts identical after loading (752 at baseline); every REAL value cites a reference |
| Genealogy | Where-used and where-from correct on synthetic graphs; p95 under 500 ms at 10⁶ edges |
| Screening flows | Space-grade route steps sized by the capacity planner; lot release needs a human |
| Cross-division hold | A hold on a part lot blocks an affected flight-readiness approval; only the CQSO can release |

### 3.5 Mission workflows (WP-7.5)

| Test | Pass condition | Status |
|------|----------------|--------|
| Pass prediction | Agrees with an independent propagator within an agreed tolerance | P |
| Launch campaign | Books pad and range, publishes manifest events, human go/no-go recorded | B (DEP-001) |
| Mission operations | Telemetry archived with provenance; simulated data labelled | B |
| Programme workflow | ORBITAL section-20 chain extended with supplying divisions runs on real records | P |

### 3.6 Software performance (WP-7.6)

| Measure | Target |
|---------|--------|
| Fab federate (Rust) | ≤ 0.2 s CPU per simulated day at 3,000 wafer starts per day |
| Federation | ≥ 600× real time on one workstation at reference scale |
| 3D client | 60 fps at campus scale on the reference GPU; interiors load under 2 s |
| Telemetry | Under 500 ms to clients |
| API | p95 under 200 ms for reads at 100 concurrent clients |

### 3.7 Security validation (WP-7.7)

| Test | Pass condition |
|------|----------------|
| Authentication | MFA enforced for humans; lockout policy (ORBITAL) works; break-glass accounts audited |
| Authorisation | Scope tests: a Division C engineer cannot read Division A export-controlled data without the attribute; administrators cannot approve or see finance |
| AI and services | No code path lets an AI or service actor decide an approval (negative tests) |
| Audit | Chain intact; every state change has an entry in the same transaction |
| OT/IT | Fab and launch control zones reachable only through defined conduits; review against the zone model |
| Threat models | One per trust boundary before the interface goes live |

## 4. Model verification and validation

* Every model has an ORBITAL model card; `ModelCard::completeness_issues` runs in each crate's tests
  (EV for ORBITAL's models).
* The Semiconductor plan's verification set is kept and ported: ISO 14644-1 table values, Rayleigh
  and DOF figures, Deal-Grove limits, implant, Preston, pump-down, cooling-tower balance, orifice,
  fan law, negative-binomial limit, dies per wafer, solar noon (EV in Python).
* Planned validation from the Semiconductor roadmap stays: M/G/c queueing cross-checks, comparison
  with a commercial discrete-event package, calibration against real data where obtained.
* Space models (mechanics, propulsion) keep ORBITAL's notice: educational, not certified.

## 5. Test data and environments

| Item | Rule |
|------|------|
| Seed data | FICTIONAL, deterministic (UUIDv5 per division) |
| Simulation runs | Seeded; scenario, seeds and event log stored for replay |
| CI | Windows and Linux runners; PostgreSQL 16 and NATS service containers on Linux |
| Integration environment | Full stack, synthetic load |
| Performance environment | Reference workstation and reference GPU defined in WP-2.8 |

## 6. Traceability

Each requirement in the directive maps to a document section (architecture §12) and each work package
to tests (this document). The `unte-contracts` crate checks that the interface index in the
[dependency register](../10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md) §2.1 and the code
agree; it is the first automated link between the documents and the software.
