# unte-contracts (reference version)

Status: **P (proposed)**. Types and catalogue data only; it connects to nothing.

What it contains:

* `codes`: business divisions and qualified codes (`ORB-FAC-20`, `SEMI-Z_LITHO`, `GRP-EXE-06`);
* `status`: the status tags (EV, ED, ES, P, B) and provenance classes (R, E, S, F);
* `actors`: the human-in-the-loop rule (only humans decide; AI never does);
* `events`: the event naming rule, the 23 cross-division event types and the event envelope;
* `interfaces`: the 37 interfaces of the dependency register.

The test `tests/register_sync.rs` reads
`../../../10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md` and fails if the register's
interface index, dependency ids or event names disagree with the code. It was checked against
deliberate mismatches (a falsely promoted status, an unregistered event name) and caught both.

Build and test (Rust 1.85 or newer; no dependencies, works offline):

```
cargo test
cargo clippy --all-targets -- -D warnings
```

Results on 2026-12-15 (Rust 1.97.0): 12 tests passed, clippy clean.
