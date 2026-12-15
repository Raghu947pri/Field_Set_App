//! Seeds a compact organisation and checks the result end to end.

use orbital_approvals::RequestStatus;
use orbital_core::paging::PageRequest;
use orbital_store::seed::SeedOptions;
use orbital_store::testing::TestDb;
use orbital_store::{Actor, approvals::RequestFilter};

fn options() -> SeedOptions {
    SeedOptions {
        workforce_scale: 0.15,
        demo_password: Some("orbital-test-password-1".into()),
        ..SeedOptions::new(chrono::Utc::now().date_naive())
    }
}

#[tokio::test]
async fn seeding_builds_a_consistent_organisation() {
    let Some(db) = TestDb::create().await.unwrap() else {
        return;
    };
    let store = &db.store;
    let report = store.seed(options()).await.expect("seed");
    eprintln!(
        "seeded {} employees, {} expenditures in {:.1}s",
        report.employees, report.expenditures, report.seconds
    );
    assert_eq!(
        report.integrity_violations,
        0,
        "{:#?}",
        store.integrity_report().await.unwrap()
    );
    assert!(report.employees > 300);
    assert_eq!(report.users.len(), 8 + 18 + 12 + 1 + 5);
    assert!(
        store.seed(options()).await.is_err(),
        "seeding twice is refused"
    );
    assert_eq!(store.verify_audit_chain().await.unwrap(), None);

    // Organisation.
    assert_eq!(store.departments().await.unwrap().len(), 12);
    assert_eq!(store.divisions(None).await.unwrap().len(), 80);
    assert_eq!(store.facilities().await.unwrap().len(), 20);
    let directory = store.executive_directory().await.unwrap();
    assert_eq!(directory.len(), 18);
    assert!(directory.iter().all(|e| e.holder.is_some()));
    assert_eq!(store.board_members().await.unwrap().len(), 8);

    // Live scenarios landed in the expected states.
    let all = store
        .requests(
            &Actor::system(),
            &RequestFilter::default(),
            PageRequest::new(Some(1), Some(50)),
        )
        .await
        .unwrap();
    let status = |title: &str| {
        all.items
            .iter()
            .find(|r| r.title.starts_with(title))
            .map(|r| r.status)
    };
    assert_eq!(
        status("Lunar Surface Exploration"),
        Some(RequestStatus::InReview)
    );
    assert_eq!(status("Solar Wind"), Some(RequestStatus::InReview));
    assert_eq!(
        status("OMV-2 upper-stage tank"),
        Some(RequestStatus::OnHold)
    );
    assert_eq!(status("Deep-Space Optical"), Some(RequestStatus::Approved));
    assert_eq!(status("ERP licence"), Some(RequestStatus::Approved));
    assert_eq!(
        status("Commercial suborbital"),
        Some(RequestStatus::Rejected)
    );
    assert_eq!(
        status("Workforce Skills Academy"),
        Some(RequestStatus::Approved)
    );
    assert!(
        store
            .programmes()
            .await
            .unwrap()
            .iter()
            .any(|p| p.code == "PRG-DOC"),
        "approved proposal created its programme"
    );

    // The CEO's dashboard computes from live data.
    let today = chrono::Utc::now().date_naive();
    let kpis = store
        .kpis(orbital_organisation::ExecutiveOffice::Ceo, today)
        .await
        .unwrap();
    let workforce = kpis
        .iter()
        .find(|k| k.code == "org.workforce_total")
        .unwrap();
    assert_eq!(
        workforce.value,
        orbital_store::dashboards::KpiValue::Count(report.employees as i64)
    );
    for office in orbital_organisation::ExecutiveOffice::ALL {
        let k = store.kpis(*office, today).await.unwrap();
        assert!(!k.is_empty(), "{office:?}");
    }
    db.cleanup().await.unwrap();
}
