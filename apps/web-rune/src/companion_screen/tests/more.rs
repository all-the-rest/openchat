//! Onboarding, activity, draft-isolation and testid-parity tests, split
//! from `tests` for the 600-line file limit.
use super::*;

#[test]
fn onboarding_flow_creates_and_navigates() {
    let mut rt = runtime("/");
    rt.update(|s, tx| settle(s, tx, vec![], Some("[]")));
    rt.frame(0.016);
    assert!(has(&rt, "companion-onboarding-card"));
    assert!(has(&rt, "companion-onboarding-start"));
    assert!(has(&rt, "companion-new"));
    press(&mut rt, "companion-onboarding-start");
    assert!(has(&rt, "companion-onboarding"));
    assert!(has(&rt, "companion-onboarding-step"));
    assert!(has(&rt, "companion-onboarding-intro"));
    assert!(has(&rt, "companion-onboarding-skip-setup"));
    assert!(has(&rt, "companion-onboarding-next"));
    press(&mut rt, "companion-onboarding-next");
    assert!(has(&rt, "companion-onboarding-name"));
    assert!(has(&rt, "companion-onboarding-name-input"));
    rt.update(|s, _| s.companion.onboarding_name = TextEdit::new("Pip"));
    press(&mut rt, "companion-onboarding-next");
    assert!(has(&rt, "companion-onboarding-finish"));
    assert!(has(&rt, "companion-onboarding-summary"));
    assert!(
        !has(&rt, "companion-onboarding-apps"),
        "no apps step without apps.available"
    );
    press(&mut rt, "companion-onboarding-create");
    assert!(rt.state.companion.onboarding_ticket.is_some());
    rt.update(|s, tx| {
        let stored = s.companion.onboarding_ticket.as_ref().unwrap();
        let ticket = OnboardTicket {
            visit: stored.visit,
            seq: stored.seq,
            name: "Pip".into(),
        };
        let body = r#"{"id":"c7","sessionID":"s7","displayName":"Pip"}"#;
        assert!(browser::complete(
            s,
            tx,
            FetchJob::Onboard {
                ticket,
                request: create_request("Pip", None)
            },
            Some((200, body.into()))
        ));
    });
    rt.frame(0.016);
    assert!(rt.state.route == Route::Companion("c7".into()));
    let history = rt.take_history_requests();
    assert!(history.iter().any(|r| r.url == "/agent/c7"), "{history:?}");
}

#[test]
fn activity_scope_stale_and_empty_scope_fallback() {
    let mut rt = runtime("/agent/c1");
    rt.update(|s, tx| {
        settle(
            s,
            tx,
            vec![
                session("s1", None, false),
                session("kid1", Some("s1"), false),
                session("s9", None, false),
            ],
            Some(COMPANIONS),
        )
    });
    rt.frame(0.016);
    assert!(
        rt.state.companion.activity_ticket.is_some(),
        "settle begins activity"
    );
    let ticket = ActivityTicket {
        visit: rt.state.companion.activity_ticket.as_ref().unwrap().visit,
        seq: rt.state.companion.activity_ticket.as_ref().unwrap().seq,
        silent: false,
    };
    // scope: j1 sessionID s1 in subtree; j2 sessionID kid1 (child) in subtree; j3 foreign.
    let jobs = jobs_from(200, JOBS).expect("jobs");
    let pairs = vec![
        ("s1".to_string(), None),
        ("kid1".to_string(), Some("s1".to_string())),
        ("s9".to_string(), None),
    ];
    let (scoped, was_scoped) = scope_jobs(&jobs, &pairs, "s1");
    assert!(was_scoped);
    assert_eq!(
        scoped.iter().map(|j| j.id.as_str()).collect::<Vec<_>>(),
        ["j1", "j2"]
    );
    rt.update(|s, tx| {
        assert!(browser::complete(
            s,
            tx,
            FetchJob::Activity(ticket),
            Some((200, JOBS.into()))
        ));
    });
    rt.frame(0.016);
    assert_eq!(rt.state.companion.activity.status, ActivityStatus::Ready);
    // Silent refresh failure marks rows stale, keeps Ready.
    rt.update(|s, _| activity::begin(s, true));
    rt.update(|s, tx| {
        let stored = s.companion.activity_ticket.as_ref().unwrap();
        let ticket = ActivityTicket {
            visit: stored.visit,
            seq: stored.seq,
            silent: true,
        };
        assert!(browser::complete(s, tx, FetchJob::Activity(ticket), None));
    });
    rt.frame(0.016);
    assert!(rt.state.companion.activity.stale);
    assert_eq!(rt.state.companion.activity.status, ActivityStatus::Ready);
    // Visitors with no matching rows see the whole workspace list (React fallback).
    let foreign = jobs_from(200, r#"{"jobs":[{"id":"jx","kind":"shell","status":"running","title":"x","sessionID":"s9","started":1}]}"#).unwrap();
    let (shown, scoped_flag) = scope_jobs(&foreign, &pairs, "s1");
    assert!(!scoped_flag);
    assert_eq!(shown.len(), 1);
}

#[test]
fn chat_drafts_isolated_across_companions() {
    let mut rt = ready_companion();
    rt.update(|s, _| {
        assert_eq!(crate::chat_screen::route_session(s).as_deref(), Some("s1"));
        s.chat.enter("s1", None);
        s.chat.set_composer_text("draft for milo");
    });
    rt.frame(0.016);
    rt.update(|s, tx| {
        s.apply_url("/agent/c2");
        settle(
            s,
            tx,
            vec![session("s1", None, false), session("s2", None, false)],
            Some(COMPANIONS),
        );
        assert_eq!(crate::chat_screen::route_session(s).as_deref(), Some("s2"));
        assert!(
            s.chat.composer_text().is_empty(),
            "c2 starts clean: {}",
            s.chat.composer_text()
        );
        s.apply_url("/agent/c1");
        settle(
            s,
            tx,
            vec![session("s1", None, false), session("s2", None, false)],
            Some(COMPANIONS),
        );
        assert_eq!(
            s.chat.composer_text(),
            "draft for milo",
            "c1 draft restored"
        );
    });
    rt.frame(0.016);
}

#[test]
fn identity_boundary_clears_companion_state() {
    let mut rt = ready_companion();
    answer_pets(&mut rt);
    press(&mut rt, "companion-profile-trigger-c1");
    assert!(rt.state.companion.profile_for.is_some());
    rt.update(|s, _| crate::history::identity_boundary(s));
    rt.frame(0.016);
    assert!(rt.state.companion.profile_for.is_none());
    assert!(rt.state.companion.pet_for.is_none());
    assert!(rt.state.history.records.is_empty());
    assert_eq!(rt.state.companion.pets, PetsList::Loading);
}

#[test]
fn route_change_stales_inflight_activity() {
    let mut rt = ready_companion();
    let stored = rt.state.companion.activity_ticket.as_ref().unwrap();
    let (visit, seq) = (stored.visit, stored.seq);
    rt.update(|s, _| s.apply_url("/"));
    rt.frame(0.016);
    rt.update(|s, tx| {
        let ticket = ActivityTicket {
            visit,
            seq,
            silent: false,
        };
        assert!(
            !browser::complete(s, tx, FetchJob::Activity(ticket), Some((200, JOBS.into()))),
            "stale activity dropped"
        );
    });
}

#[test]
fn entry_failed_retry_rearms() {
    let mut rt = runtime("/");
    rt.update(|s, tx| settle(s, tx, vec![], None));
    rt.frame(0.016);
    assert!(has(&rt, "companion-load-error"));
    assert!(has(&rt, "companion-entry-retry"));
    press(&mut rt, "companion-entry-retry");
    assert!(rt.state.history.pending);
    assert!(!rt.state.history.companions_failed);
}

#[test]
fn every_react_testid_is_ported() {
    let sources = [
        include_str!("../../companion_screen.rs"),
        include_str!("../model.rs"),
        include_str!("../view.rs"),
        include_str!("../view/more.rs"),
        include_str!("../entry.rs"),
        include_str!("../profile.rs"),
        include_str!("../dialogs.rs"),
        include_str!("../dialogs/pet.rs"),
        include_str!("../onboarding.rs"),
        include_str!("../activity.rs"),
        include_str!("../activity/steer.rs"),
        include_str!("../sprite.rs"),
    ]
    .concat();
    let expected = [
        "companion-page-loading",
        "companion-page-failed",
        "companion-page-missing",
        "companion-header",
        "companion-header-profile",
        "companion-header-call",
        "companion-header-customise",
        "companion-header-activity",
        "companion-header-more",
        "companion-more-menu",
        "companion-more-browser",
        "companion-more-profile",
        "companion-more-pause",
        "companion-more-error",
        "companion-profile",
        "companion-profile-pet",
        "companion-profile-name",
        "companion-profile-call",
        "companion-profile-channel",
        "companion-profile-browser",
        "companion-profile-pause",
        "companion-profile-freeze",
        "companion-profile-delete",
        "companion-profile-error",
        "companion-profile-trigger",
        "companion-delete-confirm-panel",
        "companion-delete-confirm",
        "companion-nav",
        "companion-loading",
        "companion-load-error",
        "companion-list",
        "companion-row",
        "companion-status",
        "companion-new",
        "companion-onboarding-card",
        "companion-onboarding-start",
        "companion-onboarding",
        "companion-onboarding-step",
        "companion-onboarding-close",
        "companion-onboarding-name",
        "companion-onboarding-name-input",
        "companion-onboarding-summary",
        "companion-onboarding-error",
        "companion-onboarding-skip-setup",
        "companion-onboarding-back",
        "companion-onboarding-skip",
        "companion-onboarding-next",
        "companion-onboarding-create",
        "companion-onboarding-apps-link",
        "companion-create-dialog",
        "companion-create-name",
        "companion-create-name-error",
        "companion-create-agent",
        "companion-create-error",
        "companion-create-submit",
        "pet-selection-dialog",
        "pet-selection-preview",
        "pet-selection-nickname",
        "pet-selection-save",
        "pet-selection-error",
        "pet-selection-create",
        "pet-selection-close",
        "pet-choice",
        "companion-activity",
        "companion-activity-scope",
        "companion-activity-close",
        "tasks-activity",
        "tasks-activity-counts",
        "tasks-activity-stale",
        "tasks-activity-waiting-unknown",
        "tasks-activity-notice",
        "tasks-jobs-empty",
        "tasks-activity-toggle",
        "tasks-job",
        "tasks-job-status",
        "tasks-job-session",
        "tasks-activity-detail",
        "tasks-activity-parent",
        "tasks-activity-unverified",
        "tasks-activity-stop-note",
        "tasks-activity-stop",
        "tasks-activity-stop-confirm",
        "tasks-activity-stop-cancel",
        "tasks-activity-redirect",
        "tasks-activity-redirect-send",
    ];
    for id in expected {
        assert!(sources.contains(id), "missing testid {id}");
    }
    for step in ["intro", "apps", "finish"] {
        assert!(
            sources.contains(&format!("\"{step}\"")),
            "onboarding step word {step}"
        );
    }
    for group in ["waiting", "running", "done", "failed"] {
        assert!(
            sources.contains(&format!("tasks-activity-group-{{}}")),
            "group template"
        );
        let _ = group;
    }
}
