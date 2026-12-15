# 01 · Original ISRO Plan: NOT LOCATED

> **Status: BLOCKED (B).** No original ISRO National Space Agency Plan could be found or accessed
> from this integration session. **No replacement content has been created.** This folder is
> reserved for the original; nothing here pretends to be it.

## What was searched (2026-12-15, 11:21–11:40 UTC)

| Location | How | Result |
|----------|-----|--------|
| Your Windows computer "priyank" | `list_computer_folders` (Remote Control) | Five folders are registered (`claude-code`, `career-ops`, `PuzzleGame`, `CareerPilot_AI_5`, `Time-Tracker`). **None can be used from a cloud session** (reason reported: `not_available`: the folder may sit in a hidden directory, the Claude app on that computer may need an update to serve folders on Windows, or cloud sessions may not be allowed to run commands there). None of the five is an ISRO, ORBITAL or semiconductor folder. The Desktop could not be listed |
| GitHub repositories you can access | `list_repos` | One repository: `Raghu947pri/Field_Set_App` |
| Every branch of that repository (7 branches, PRs #1–#6) | `git grep -i` for `isro`, `indian space`, `sriharikota`, `vssc`, `pslv`, `gslv`, `chandrayaan`, `navic` | **No match** in any file (one false match inside a PNG of the river-basin branch) |
| Your Claude artifacts (41) | `list_artifacts` | None is an ISRO plan |
| Your Claude Code sessions (22) | Human-typed messages of 11 candidate sessions extracted verbatim and searched for "ISRO", "Indian Space Research", "national space agency", "space agency", "launch vehicle", "Sriharikota"; tool results scanned as well | Only the **ORBITAL** session's brief mentions ISRO (see below). No session contains an ISRO plan. One archived session ("SpaceEngine technical architecture research") does not expose messages sent before 2026-12-13 08:29 UTC because they were made with an older Claude Code on your computer |

## What was found instead

The ORBITAL brief (sent 2026-12-15 03:27 UTC, preserved verbatim in
[`../02_Original_ORBITAL_Plan/ORIGINAL_BRIEF_FROM_SESSION.md`](../02_Original_ORBITAL_Plan/ORIGINAL_BRIEF_FROM_SESSION.md))
says:

> "ORBITAL must combine the organisational depth of ISRO, NASA, ESA and JAXA with the aerospace
> engineering, manufacturing and commercial space capabilities associated with SpaceX and Blue Origin.
> This is an independent, fictional organisation. It is inspired by real aerospace organisations but
> must not represent itself as an actual government agency or copy another organisation's identity."

and its section 19 asks for a historical reference library of "ISRO-inspired programmes" (Aryabhata,
INSAT, IRS, PSLV, GSLV, Chandrayaan, Mangalyaan, AstroSat, Aditya-L1, Gaganyaan), "clearly labelled
… separately from fictional ORBITAL projects".

**Every one of the 14 items the integration directive lists for Division A (ISRO) is specified in
the ORBITAL plan** (traceability in
[`../04_Unified_Master_Architecture/PHASE1_AUDIT_REPORT.md`](../04_Unified_Master_Architecture/PHASE1_AUDIT_REPORT.md) §3.1).
Two readings are therefore possible, and only you can say which is right:

| Reading | Meaning | What happens next |
|---------|---------|-------------------|
| **R1** | A separate ISRO plan exists somewhere this session cannot reach (your computer, a claude.ai chat, a document) | Put its files in this folder (or tell Claude where they are). Division A is then filled from it and its overlaps with ORBITAL are reconciled capability by capability |
| **R2** | There is no separate ISRO plan; the ISRO-inspired space-agency organisation inside ORBITAL is what you meant | Division A is formed from ORBITAL's space-agency departments, and the "space infrastructure ecosystem" scope your directive gives ORBITAL becomes Division B's new scope. This splits the ORBITAL plan between two divisions, so it needs your explicit approval |

This is open question **Q-01** in
[`../11_Technical_Documentation/ASSUMPTIONS_AND_DECISIONS.md`](../11_Technical_Documentation/ASSUMPTIONS_AND_DECISIONS.md).

## How the integration handles the gap meanwhile

* **Default until Q-01 is answered:** ORBITAL stays whole as Division B (nothing is moved out of
  it). Division A exists in the unified architecture with its scope taken from the directive, its
  leadership roles defined (including the Space Mission Directors the directive requires), and its
  internal structure marked **B (blocked)**.
* Interfaces between Division A and Division B are defined between **capabilities** (launch services,
  mission operations, ground communications, computing and so on), not between named departments, so
  they remain valid under R1 and R2.
* Division A crates (`isro-*`), seed data, facilities and budgets are placeholders tagged **B**.

## If you add the original ISRO plan here

1. Copy the files into this folder unchanged.
2. Add a `SOURCE_MANIFEST.sha256` (see folder 02 for the PowerShell one-liner).
3. Ask for the integration to be re-run for Division A. Work packages WP-1.5 and WP-1.6 in the
   [roadmap](../10_Integration_Roadmap/MASTER_IMPLEMENTATION_ROADMAP.md) describe the steps.
