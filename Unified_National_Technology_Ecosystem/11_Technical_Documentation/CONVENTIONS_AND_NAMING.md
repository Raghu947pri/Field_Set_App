# Conventions, Naming and Identifiers

**Document ID:** UNTE-TD-001 · **Version:** 1.0 · **Date:** 2026-12-15 · **Status:** Baseline for Phase 2

Every document, data set and code module of the Unified National Technology Ecosystem (UNTE) uses
the conventions below. They exist so that the three divisions can share one architecture without
losing their original identities, and so that no reader can mistake a proposal for a working
system.

---

## 1. Implementation status: the five tags

Every capability, interface, facility, module and integration in folders 04–12 carries exactly one
of these tags. **A capability is never described as working unless it is tagged `EV`.**

| Tag | Name | Meaning | Evidence required |
|-----|------|---------|-------------------|
| **EV** | Existing, verified | Exists in an original plan's code **and** its tests passed in the baseline run of 2026-12-15 | Test record in [`12_Testing_And_Validation/BASELINE_VERIFICATION_2026-12-15.md`](../12_Testing_And_Validation/BASELINE_VERIFICATION_2026-12-15.md) |
| **ED** | Existing, documented | Described in an original plan (document, data or schema) but not implemented, or implemented without a passing test | File and section in folder 02 or 03 |
| **ES** | Existing stub | A placeholder exists in an original plan's code but has no behaviour (for example `orbital-server`: `fn main() {}`) | File in folder 02 or 03 |
| **P** | Proposed | New in this integration. Exists only on paper | This document set |
| **B** | Blocked | Cannot be specified further until a missing input arrives (chiefly the original ISRO plan) | Blocking item in the [dependency register](../10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md) |

**All cross-division integrations are `P` or `B` at this baseline.** None has been implemented.

## 2. Data provenance: the four classes

Adopted ecosystem-wide from the Semiconductor plan's policy
(`03_Original_Semiconductor_Plan/fab-simulator/docs/06_data_provenance.md`). Every number in master
data, and every number quoted in these documents, belongs to one class.

| Class | Code | Meaning | Rule |
|-------|------|---------|------|
| REAL | `R` | Physical constants, values fixed by standards, published model parameters | Must cite a reference entry |
| ESTIMATED | `E` | Engineering estimate consistent with public information; to be calibrated | State the basis |
| SIMPLIFIED | `S` | A modelling assumption | Listed in an assumptions register |
| FICTIONAL | `F` | Invented demonstration data: sites, products, prices, people | Never presented as real |

Two rules from the ORBITAL plan are adopted alongside it:

1. **Fiction lock.** The organisation is fictional. ORBITAL enforces this in its database
   (`organisation_profile.is_fictional` with `CHECK (is_fictional)`). The unified database keeps that
   constraint and extends it to every division.
2. **Model cards and the certification notice.** Every engineering or scientific model carries a
   model card (inputs and units, assumptions, equations, numerical method, error estimate,
   validation status and evidence, limitations, references), checked mechanically by ORBITAL's
   `ModelCard::completeness_issues`. No model is certified engineering software.

## 3. Real-world names (Division A)

The integration directive names Division A **"ISRO"**. The Indian Space Research Organisation is a
real government agency. In this ecosystem the name is used as the **working name of a simulated
division** and implies no affiliation with, endorsement by, or representation of the real
organisation or the Government of India.

* No fact about the real ISRO is asserted anywhere in this document set. A future fact about a real
  organisation must be tagged REAL and cite a public source, as for any other REAL value.
* Seeded people, budgets, vehicles, missions and facilities of Division A are FICTIONAL.
* Before any part of this ecosystem is shown outside the project, the owner should decide whether to
  keep the name or present Division A under a neutral name. This is open question **Q-05** in the
  [assumptions and decisions log](ASSUMPTIONS_AND_DECISIONS.md).

## 4. Organisation codes

The directive's top-level units are **business divisions A, B and C**. The ORBITAL plan already uses
single letters A–L for its *departments* and "division" for the units inside a department. To keep
every original code verbatim and still be unambiguous, every code is qualified by a prefix:

| Prefix | Owner | Examples (original local code after the prefix) |
|--------|-------|-----------------------------------------------|
| `GRP-` | Group holding and shared services | `GRP-HQ`, `GRP-FIN`, `GRP-SOC` |
| `ISRO-` | Division A, ISRO (space agency) | Reserved; codes come from the original ISRO plan when supplied |
| `ORB-` | Division B, ORBITAL | Department `ORB-B` (Launch Vehicle Department), division `ORB-B4` (Vehicle Assembly), facility `ORB-FAC-20` (Launch Infrastructure), office `ORB-EXE-09` (CQSO) |
| `SEMI-` | Division C, Semiconductor complex (VF-1 campus) | Building `SEMI-FAB1`, zone `SEMI-Z_LITHO`, tool type `SEMI-LITHO-EUV`, tool `SEMI-LITHO-EUV-07`, route `SEMI-VF1-CMOS15` |

Inside an original copy (folders 02 and 03) codes appear **without** the prefix, exactly as written.
The prefix is added only in unified documents and in the unified data model.

The words are used as follows in all unified documents:

| Word | Meaning |
|------|---------|
| **Business division** (or "Division A/B/C") | One of the three top-level units of the directive |
| **Department** | ORBITAL's department level (`ORB-A` … `ORB-L`) or a department of another division |
| **Division (ORBITAL sense)** | A unit inside an ORBITAL department (`ORB-A1` … `ORB-L6`); always written with its code |
| **Facility** | A building, campus or site (`ORB-FAC-nn`, `SEMI-<building>`, `GRP-<site>`) |

## 5. Register identifiers

| Series | Format | Register |
|--------|--------|----------|
| Cross-division interfaces | `IF-<from><to>-nn`, e.g. `IF-CA-01` (C → A), `IF-BA-03` (B → A), `IF-G-05` (group-wide) | [PROJECT_DEPENDENCY_REGISTER.md](../10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md) §2 |
| Dependencies | `DEP-nnn` | same, §3 |
| Shared services | `SS-nn` | [UNIFIED_SYSTEM_ARCHITECTURE.md](../04_Unified_Master_Architecture/UNIFIED_SYSTEM_ARCHITECTURE.md) §5 |
| Work packages | `WP-<phase>.<n>`, e.g. `WP-4.2` | [MASTER_IMPLEMENTATION_ROADMAP.md](../10_Integration_Roadmap/MASTER_IMPLEMENTATION_ROADMAP.md) |
| Unified architecture decisions | `UADR-nnn` (distinct from the Semiconductor plan's `ADR-001`…`ADR-010`) | [ASSUMPTIONS_AND_DECISIONS.md](ASSUMPTIONS_AND_DECISIONS.md) §2 |
| Unified assumptions | `UA-nn` (distinct from the Semiconductor plan's `A1`…`A12`) | same, §1 |
| Risks | `UR-nn` | [MASTER_IMPLEMENTATION_ROADMAP.md](../10_Integration_Roadmap/MASTER_IMPLEMENTATION_ROADMAP.md) §6 |
| Open questions for the owner | `Q-nn` | [ASSUMPTIONS_AND_DECISIONS.md](ASSUMPTIONS_AND_DECISIONS.md) §3 |
| Overlaps between plans | `OV-nn` | [PHASE1_AUDIT_REPORT.md](../04_Unified_Master_Architecture/PHASE1_AUDIT_REPORT.md) §4 |
| Integration gaps | `GAP-nn` | same, §5 |

## 6. Software naming

| Item | Convention |
|------|------------|
| Primary language | Rust (stable, edition 2024, MSRV 1.94 inherited from ORBITAL) |
| Platform kernel crates | Keep the ORBITAL names (`orbital-core`, `orbital-security`, …). The `orbital-` prefix marks crates owned by Division B Platform Engineering, which runs the central platform |
| Group integration crates | `unte-<name>` (e.g. `unte-contracts`, `unte-events`, `unte-ledger`) |
| Division A crates | `isro-<name>` (provisional; blocked on the ISRO plan) |
| Division B new crates | `orbital-<name>` |
| Division C crates | `semi-<name>` (Rust port of `fabsim`, staged) |
| Database schemas | `grp`, `isro`, `orbital`, `fab` (the Semiconductor plan already uses `fab`) |
| Event types | `<domain>.<aggregate>.<event>.v<major>`, e.g. `semi.part_lot.released.v1`, `grp.safety_hold.placed.v1` |
| REST paths | `/api/v1/<division>/<resource>`; the Semiconductor contract keeps its own `/api/v1/...` paths behind `/api/v1/semi/` at the gateway |
| Units | SI everywhere; units in field names (`thrust_vac_n`, `power_kw`), as both originals already do |
| Coordinates | Facility plans: metres, x east, y north, z up, origin at the site's south-west corner (Semiconductor ADR-008). Each site is anchored to a WGS-84 position so ORBITAL's frames crate can place it on the globe |
| Time | UTC, ISO 8601. Simulation time is seconds since the scenario epoch |
| Money | Integer minor units with an explicit currency (ORBITAL `Money`); no arithmetic across currencies without a recorded exchange rate |

## 7. Versioning

| Artefact | Scheme |
|----------|--------|
| This document set | `MAJOR.MINOR`; each document states its version and date. Baseline is 1.0 |
| Original plans | Identified only by git commit (folders 02 and 03 record `25d1fd3` and `c62dc11`) |
| Crates | SemVer; workspace version inherited from ORBITAL (`0.1.0` at baseline) |
| Event and telemetry schemas | Major version in the type name (`.v1`); additive changes within a version; renames and removals bump it (the rule of the Semiconductor telemetry contract) |
| Database | Forward-only numbered migrations per schema. ORBITAL's `0001`–`0008` are kept as they are |
| Git | One branch per work package; merge by pull request after CI. Originals are never rewritten |

## 8. Writing rules for these documents

1. Say what exists, what is proposed and what is blocked, with the tag from §1.
2. Quote numbers with their provenance class from §2. Quote figures from the original plans with
   their source file.
3. Use the qualified codes from §4.
4. Never describe an interface as integrated, connected or working unless its tag is `EV`.
