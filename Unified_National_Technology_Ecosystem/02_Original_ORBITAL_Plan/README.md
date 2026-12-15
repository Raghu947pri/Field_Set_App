# 02 · Original ORBITAL Plan (preserved copy)

> **Do not edit anything under `orbital/`.** It is a byte-for-byte copy of the original plan, kept
> for reference. All integration work happens in folders 04–12. If the original needs to change,
> change it at its source (the branch below) with the owner's approval, then re-snapshot.

## Source

| Item | Value |
|------|-------|
| Plan | **ORBITAL**: "a fictional, Rust-first virtual national space agency and aerospace organisation platform" (workspace description in `orbital/Cargo.toml`) |
| Repository | `Raghu947pri/Field_Set_App` (GitHub) |
| Branch | `claude/vigilant-euler-ddeaui` |
| Pull request | #6, "ORBITAL: Rust-first virtual space agency platform (increment 1)", draft, open |
| Snapshot commit | `25d1fd38df281759ed7264d2e4a082222b986273` (2026-12-15 07:19 UTC, "Add orbital mechanics, propulsion models and PostgreSQL schema") |
| Produced by | Claude Code cloud session "Project Orbital space agency platform" |
| Files copied | 111 files, 17,643 lines (Rust, SQL, TOML, shell) |
| Copy method | `git archive 25d1fd3 orbital` → this folder. Every file was compared with its git blob: **0 mismatches** |
| Integrity manifest | [`SOURCE_MANIFEST.sha256`](SOURCE_MANIFEST.sha256) (SHA-256 of every file) |
| Original brief | [`ORIGINAL_BRIEF_FROM_SESSION.md`](ORIGINAL_BRIEF_FROM_SESSION.md): the messages you typed to the producing session, verbatim. The brief defines the plan's full scope; the code implements only part of it |

### Verify the copy on Windows (PowerShell)

```powershell
cd "$([Environment]::GetFolderPath('Desktop'))\Unified_National_Technology_Ecosystem\02_Original_ORBITAL_Plan"
Get-Content SOURCE_MANIFEST.sha256 | ForEach-Object {
  $hash, $path = $_ -split '\s+', 2
  if ((Get-FileHash -Algorithm SHA256 $path).Hash.ToLower() -ne $hash) { "CHANGED: $path" }
}
# no output means every file is unchanged
```

## What the original plan contains

| Area | Crate / file | Status at snapshot |
|------|--------------|--------------------|
| Shared kernel: typed UUID ids (UUIDv7 runtime, UUIDv5 seed), exact integer `Money` (USD, EUR, INR, JPY, GBP), `DomainError`, `text_enum!`, SplitMix64 seed RNG, validation, audit entries | `crates/core` | Implemented, 23 tests pass |
| 11 hierarchy levels and the reporting-line invariant; 18 executive offices; departments A–K plus extension L; 80 divisions; 20 facilities | `crates/organisation` | Implemented, 13 tests pass |
| Board: 8 seats of 7 types, 3 committees (ARC, TIC, NRC), meetings, resolutions, conflict-of-interest recusal, decision register | `crates/governance` | Implemented, 14 tests pass |
| Delegation-of-authority matrix, 18 decision domains, 45 KPI definitions, quarterly reporting, performance ratings | `crates/executive_management` | Implemented, 9 tests pass |
| Approval routing (programme chain CSO → CTO → CMOO → CMIO → CFO → CPSCO → CQSO → CEO → Board), escalation, segregation of duties, human-only deciders, CQSO safety holds | `crates/approvals` | Implemented, 23 tests pass |
| Argon2id, RFC 6238 TOTP, hashed session and CSRF tokens, XChaCha20-Poly1305 secret sealing, RBAC (roles + office + board-seat grants) | `crates/security` | Implemented, 19 tests pass |
| Fiscal years (April start in the seed), budget categories, revenue sources, run-rate forecast | `crates/finance` | Implemented, 6 tests pass |
| Programmes, projects, review gates (SRR, PDR, CDR, QR, TRR, FRR), EVM, 5×5 risk matrix, project health, TRL 1–9, programme proposals | `crates/programmes` | Implemented, 11 tests pass |
| Model cards, RK4 and Dormand–Prince 5(4) integrators, units | `crates/simulation` | Implemented, 18 tests pass |
| Keplerian elements, Kepler's equation, two-body and J2 propagation, Hohmann transfers, frames (GMST, WGS-84, ground tracks) | `crates/orbital_mechanics` | Implemented, 30 tests pass |
| Rocket equation, propulsion kinds, staging, two fictional launch vehicles (OLV-1, OMV-2) | `crates/propulsion` | Implemented, 9 tests pass |
| PostgreSQL schema: 8 migrations (foundation with hash-chained audit log, organisation, security, governance, executive, approvals, programmes and finance, simulation runs) | `database/migrations` | Written; not exercised by a test in this snapshot |
| Persistence layer | `crates/store` | **Stub**: one doc comment, no code |
| Web server (Axum, REST and server-rendered UI) | `apps/orbital-server` | **Stub**: `fn main() {}` |
| Admin CLI | `apps/orbital-admin` | **Stub** |
| Integration tests, benchmarks | `tests`, `benchmarks` | Scaffolding (benchmarks for mechanics and propulsion exist) |

## Verification run for this integration (2026-12-15)

Run on a scratch copy, not on this folder: `cargo test --workspace --locked` with Rust 1.97.0.
Result: **175 tests passed, 0 failed** (build and test 2 min 45 s). Per crate: approvals 23,
core 22 + 1 doc-test, executive 9, finance 6, governance 14, mechanics 30, organisation 13,
programmes 11, propulsion 9, security 19, simulation 18. The PR description quoted 136 tests; that
count predates the orbital-mechanics and propulsion push.

Full record: [`../12_Testing_And_Validation/BASELINE_VERIFICATION_2026-12-15.md`](../12_Testing_And_Validation/BASELINE_VERIFICATION_2026-12-15.md).

## Known gaps in the original (recorded, not fixed here)

1. **Work in progress at the source.** PR #6 lists "documentation (architecture, roadmap,
   development log)", the store, seed data, the Axum server, the admin CLI, end-to-end tests, Docker
   and CI as "coming in later pushes". The producing session stopped twice on a usage limit and was
   **resumed at 11:23 UTC on 2026-12-15**, so it was running when this copy was taken. Its session
   record (read up to 11:40 UTC) shows these files written but **not pushed**:
   `crates/store/src/{actor, approvals, audit, dashboards, error, executive, finance, governance,
   integrity, organisation, programmes, security, simulation}.rs` and
   `database/migrations/0009_portfolio_views.sql`. They exist only in that session's container,
   were **not accessible** to this integration, and are not represented here. The session had
   written **no documentation files** at all by then. Re-snapshot once the source settles
   (roadmap WP-1.4).
2. The ORBITAL organisation is declared **fictional** in code and in the database
   (`organisation_profile.is_fictional` has a `CHECK (is_fictional)` constraint). The unified
   ecosystem keeps that rule.
3. The workspace targets Rust 1.94+ (edition 2024); it builds on 1.97.

## Role in the unified ecosystem

ORBITAL is **Division B** and, per the integration directive, the **central integrated
infrastructure and operational platform**. Its Rust workspace is the foundation of the unified
software platform (shared kernel, identity, governance, approvals, finance, programmes, simulation).
See [`../07_Software_Architecture_Rust/RUST_SOFTWARE_ARCHITECTURE.md`](../07_Software_Architecture_Rust/RUST_SOFTWARE_ARCHITECTURE.md).
