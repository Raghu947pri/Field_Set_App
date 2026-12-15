//! Invariants of the contract vocabulary.

use std::collections::BTreeSet;

use unte_contracts::events::{ActorRef, Classification, PartLotReleased, event_type};
use unte_contracts::{
    ActorKind, BusinessDivision, CodeError, EVENT_TYPES, Endpoint, EventEnvelope, EventNameError,
    INTERFACES, ImplementationStatus, Provenance, QualifiedCode, interface, validate_event_name,
};

#[test]
fn qualified_codes_keep_original_local_codes() {
    for (text, division, local) in [
        ("ORB-FAC-20", BusinessDivision::B, "FAC-20"),
        ("ORB-B4", BusinessDivision::B, "B4"),
        ("ORB-EXE-09", BusinessDivision::B, "EXE-09"),
        ("SEMI-Z_LITHO", BusinessDivision::C, "Z_LITHO"),
        ("SEMI-LITHO-EUV-07", BusinessDivision::C, "LITHO-EUV-07"),
        ("SEMI-FAB2_PAD", BusinessDivision::C, "FAB2_PAD"),
        ("GRP-EXE-06", BusinessDivision::Group, "EXE-06"),
        ("ISRO-EXE-01", BusinessDivision::A, "EXE-01"),
    ] {
        let code = QualifiedCode::parse(text).unwrap();
        assert_eq!(code.division(), division, "{text}");
        assert_eq!(code.local(), local, "{text}");
        assert_eq!(code.to_string(), text, "round trip of {text}");
    }
}

#[test]
fn malformed_codes_are_rejected() {
    assert_eq!(QualifiedCode::parse("FAC20"), Err(CodeError::MissingPrefix));
    assert_eq!(
        QualifiedCode::parse("NASA-FAC-01"),
        Err(CodeError::UnknownPrefix("NASA".into()))
    );
    assert_eq!(QualifiedCode::parse("ORB-"), Err(CodeError::EmptyLocal));
    assert_eq!(
        QualifiedCode::parse("SEMI-Z LITHO"),
        Err(CodeError::InvalidCharacter(' '))
    );
}

#[test]
fn department_letters_do_not_collide_with_business_divisions() {
    // ORBITAL's department "A" (Aerospace Engineering) and business division A (ISRO) differ.
    let dept = QualifiedCode::parse("ORB-A").unwrap();
    assert_eq!(dept.division(), BusinessDivision::B);
    assert_ne!(dept.to_string(), BusinessDivision::A.code_prefix());
}

#[test]
fn only_humans_decide() {
    assert!(ActorKind::Human.may_decide(false));
    assert!(!ActorKind::Ai.may_decide(false));
    assert!(!ActorKind::Ai.may_decide(true));
    assert!(!ActorKind::Service.may_decide(false));
    assert!(!ActorKind::Simulated.may_decide(false));
    assert!(ActorKind::Simulated.may_decide(true));
    assert!(ActorKind::Service.may_execute_within_limits());
    assert!(!ActorKind::Ai.may_execute_within_limits());
    assert!(ActorKind::Ai.may_recommend());
}

#[test]
fn status_tags_round_trip_and_only_verified_counts_as_working() {
    for status in ImplementationStatus::ALL {
        assert_eq!(ImplementationStatus::from_tag(status.tag()), Some(status));
        assert_eq!(
            status.may_be_described_as_working(),
            status == ImplementationStatus::ExistingVerified
        );
    }
    assert!(Provenance::Real.requires_reference());
    assert!(!Provenance::Fictional.requires_reference());
}

#[test]
fn event_names_follow_the_rule_and_match_their_producer() {
    let mut names = BTreeSet::new();
    for e in EVENT_TYPES {
        assert!(names.insert(e.name), "duplicate event {}", e.name);
        assert_eq!(validate_event_name(e.name), Ok(e.producer), "{}", e.name);
        assert!(!e.meaning.is_empty());
    }
    assert_eq!(
        validate_event_name("semi.part_lot.released"),
        Err(EventNameError::WrongPartCount(3))
    );
    assert_eq!(
        validate_event_name("nasa.x.y.v1"),
        Err(EventNameError::UnknownDomain("nasa".into()))
    );
    assert_eq!(
        validate_event_name("semi.PartLot.released.v1"),
        Err(EventNameError::NotSnakeCase("PartLot".into()))
    );
    assert_eq!(
        validate_event_name("semi.part_lot.released.v01"),
        Err(EventNameError::BadVersion("v01".into()))
    );
}

#[test]
fn catalogue_is_consistent() {
    let mut ids = BTreeSet::new();
    for spec in INTERFACES.iter() {
        assert!(ids.insert(spec.id), "duplicate interface {}", spec.id);
        assert!(
            spec.id_matches_direction(),
            "{} does not match its direction",
            spec.id
        );
        assert!(
            !spec.depends_on.is_empty(),
            "{} lists no dependency",
            spec.id
        );
        for e in spec.events {
            assert!(
                event_type(e).is_some(),
                "{} uses unregistered event {e}",
                spec.id
            );
        }
        // No interface may claim to work without evidence; at this baseline none does.
        assert_eq!(
            spec.status,
            ImplementationStatus::Proposed,
            "{} must stay P until its contract tests pass",
            spec.id
        );
    }
    // Every registered event is used by at least one interface.
    for e in EVENT_TYPES {
        assert!(
            INTERFACES.iter().any(|i| i.events.contains(&e.name)),
            "event {} is used by no interface",
            e.name
        );
    }
}

#[test]
fn interface_counts_per_direction() {
    let count = |from: BusinessDivision, to: Endpoint| {
        INTERFACES
            .iter()
            .filter(|i| i.from == from && i.to == to)
            .count()
    };
    use BusinessDivision::{A, B, C, Group};
    assert_eq!(count(C, Endpoint::Division(A)), 5);
    assert_eq!(count(A, Endpoint::Division(C)), 1);
    assert_eq!(count(C, Endpoint::Division(B)), 4);
    assert_eq!(count(B, Endpoint::Division(C)), 4);
    assert_eq!(count(A, Endpoint::Division(B)), 5);
    assert_eq!(count(B, Endpoint::Division(A)), 6);
    assert_eq!(count(Group, Endpoint::All), 12);
    assert_eq!(
        interface("IF-G-06").unwrap().name,
        "Quality and safety holds"
    );
}

#[test]
fn envelope_checks_type_and_producer() {
    let payload = PartLotReleased {
        part_lot: "SEMI-PL-000123".into(),
        item: "SEMI-PRD-RH-CPU".into(),
        quantity: 40,
        certificate_of_conformance: "SEMI-COC-000123".into(),
        wafer_lots: vec!["SEMI-L001234".into()],
    };
    let mut envelope = EventEnvelope {
        id: 1,
        event_type: "semi.part_lot.released.v1",
        source: BusinessDivision::C,
        occurred_at_unix_us: 1_797_336_000_000_000,
        sim_time_s: Some(691_200.0),
        correlation_id: 7,
        causation_id: None,
        actor: ActorRef {
            kind: ActorKind::Human,
            id: 42,
        },
        classification: Classification::ExportControlled,
        provenance: Provenance::Fictional,
        payload,
    };
    assert!(envelope.is_well_formed());
    envelope.source = BusinessDivision::A;
    assert!(
        !envelope.is_well_formed(),
        "a division cannot publish another's event"
    );
    envelope.source = BusinessDivision::C;
    envelope.event_type = "semi.part_lot.unknown.v1";
    assert!(!envelope.is_well_formed());
}
