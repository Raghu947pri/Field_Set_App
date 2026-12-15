//! Keeps the interface catalogue in code identical to the dependency register document.
//!
//! The register lives at `10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md`, three folders
//! above this crate. If either side changes alone, these tests fail.

use std::collections::BTreeSet;
use std::path::PathBuf;

use unte_contracts::{EVENT_TYPES, INTERFACES, validate_event_name};

fn register_text() -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../10_Integration_Roadmap/PROJECT_DEPENDENCY_REGISTER.md");
    std::fs::read_to_string(&path).unwrap_or_else(|e| {
        panic!(
            "cannot read the dependency register at {}: {e}",
            path.display()
        )
    })
}

/// Cells of a Markdown table row, trimmed, without the outer pipes.
fn cells(line: &str) -> Vec<String> {
    line.trim()
        .trim_start_matches('|')
        .trim_end_matches('|')
        .split('|')
        .map(|c| c.trim().to_owned())
        .collect()
}

/// Rows of the first table after the heading line that starts with `heading`.
fn table_after(text: &str, heading: &str) -> Vec<Vec<String>> {
    let mut lines = text.lines().skip_while(|l| !l.starts_with(heading));
    assert!(
        lines.next().is_some(),
        "heading {heading:?} not found in the register"
    );
    lines
        .skip_while(|l| !l.trim_start().starts_with('|'))
        .take_while(|l| l.trim_start().starts_with('|'))
        .skip(2) // header and separator
        .map(cells)
        .collect()
}

#[test]
fn interface_index_matches_the_catalogue() {
    let text = register_text();
    let rows = table_after(&text, "### 2.1 Index");
    assert_eq!(
        rows.len(),
        INTERFACES.len(),
        "the register index has {} rows but the catalogue has {} interfaces",
        rows.len(),
        INTERFACES.len()
    );
    for (row, spec) in rows.iter().zip(INTERFACES.iter()) {
        assert_eq!(row.len(), 5, "index row {row:?} must have 5 columns");
        assert_eq!(row[0], spec.id, "order or id differs");
        assert_eq!(row[1], spec.from.letter(), "{}: From differs", spec.id);
        assert_eq!(row[2], spec.to.code(), "{}: To differs", spec.id);
        assert_eq!(row[3], spec.name, "{}: Name differs", spec.id);
        assert_eq!(row[4], spec.status.tag(), "{}: Status differs", spec.id);
    }
}

#[test]
fn every_referenced_dependency_exists_and_ids_are_contiguous() {
    let text = register_text();
    let rows = table_after(&text, "## 3. Dependency register");
    let ids: Vec<String> = rows.iter().map(|r| r[0].clone()).collect();
    for (i, id) in ids.iter().enumerate() {
        assert_eq!(
            *id,
            format!("DEP-{:03}", i + 1),
            "dependency ids must be contiguous"
        );
    }
    let known: BTreeSet<&str> = ids.iter().map(String::as_str).collect();
    for spec in INTERFACES.iter() {
        for dep in spec.depends_on {
            assert!(known.contains(dep), "{} depends on unknown {dep}", spec.id);
        }
    }
}

#[test]
fn every_event_named_in_the_register_is_registered() {
    let text = register_text();
    // Backtick-delimited tokens that look like event names.
    let mut found = BTreeSet::new();
    for (i, token) in text.split('`').enumerate() {
        if i % 2 == 1 && token.matches('.').count() == 3 && validate_event_name(token).is_ok() {
            found.insert(token.to_owned());
        }
    }
    assert!(!found.is_empty(), "no event names found in the register");
    for name in &found {
        assert!(
            EVENT_TYPES.iter().any(|e| e.name == name),
            "event {name} appears in the register but not in EVENT_TYPES"
        );
    }
}
