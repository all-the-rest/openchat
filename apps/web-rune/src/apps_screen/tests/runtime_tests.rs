use super::super::google::{GooglePhase, ServerGoogle};
use super::*;

// Keep each large Runtime<AppState> in a separate debug-test stack frame.
#[test]
fn runtime_pages_and_announcer() {
    // Loading: pending + spinner copy, route-exclusive announcer present.
    let app = AppState::from_url("/apps");
    assert!(app.history.pending);
    let rt = runtime(app);
    for id in ["nav-apps", "apps-loading", "apps-announcer", "apps-notice"] {
        assert!(has(&rt, id), "{id}");
    }
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("apps-announcer"));
    assert!(!tree.contains("approvals-status"));
    assert!(!tree.contains("search-status"));
    assert!(!tree.contains("tasks-status"));
}

#[test]
fn runtime_available_apps() {
    // Ready + available: header action, Google card, rows.
    let rt = runtime(ready_app());
    for id in [
        "apps-add-open",
        "apps-google-card",
        "apps-google-connect",
        "apps-server",
        "apps-server-status",
        "apps-server-owner",
        "apps-server-google-note",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    assert!(!has(&rt, "apps-loading"));
    // The recheck button exists only on the not-configured card (React).
    assert!(!has(&rt, "apps-google-recheck"));
}

#[test]
fn runtime_google_not_configured() {
    let mut s = ready_app();
    s.apps.google.status =
        Some(google_from(200, r#"{"state":"not_configured","scopes":[]}"#).unwrap());
    s.apps.google.server_state = ServerGoogle::Known(GoogleState::NotConfigured);
    let rt = runtime(s);
    assert!(has(&rt, "apps-google-recheck"));
    assert!(has(&rt, "apps-google-setup-copy"));
}

#[test]
fn runtime_apps_unavailable() {
    // Unavailable: note only, no add button, no rows.
    let mut s = ready_app();
    s.apps.data.as_mut().unwrap().available = false;
    let rt = runtime(s);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.key.as_deref() == Some("apps-unavailable"))
    );
    assert!(!has(&rt, "apps-add-open"));
    assert!(!has(&rt, "apps-server"));
}

#[test]
fn runtime_apps_load_error() {
    // Error: load-failed + retry + diagnostics.
    let mut s = AppState::from_url("/apps");
    s.apps.status = LoadStatus::Error;
    let rt = runtime(s);
    for id in ["apps-retry", "diagnostics-link"] {
        assert!(has(&rt, id), "{id}");
    }
}

#[test]
fn runtime_google_gone() {
    // Gone Google card renders no card shell.
    let mut s = ready_app();
    s.apps.google.phase = GooglePhase::Gone;
    let rt = runtime(s);
    assert!(!has(&rt, "apps-google-card"));
}

#[test]
fn runtime_dialogs_and_focus_settle() {
    let mut rt = runtime(ready_app());
    rt.update(|s, tx| {
        s.apps.open_add("apps-add-open".into());
        tx.focus_in("apps-add-name", "input", false);
    });
    rt.frame(0.016);
    for id in [
        "apps-add-dialog",
        "apps-add-name",
        "apps-add-url",
        "apps-add-submit",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.test_id.as_deref() == Some("apps-add-submit") && e.disabled)
    );
    rt.update(|s, _| {
        s.apps.add.name = TextEdit::new("n");
        s.apps.add.url = TextEdit::new("https://e.com");
        s.apps.add.ack = true;
    });
    rt.frame(0.016);
    assert!(
        !rt.elements()
            .iter()
            .any(|e| e.test_id.as_deref() == Some("apps-add-submit") && e.disabled)
    );

    // Remove dialog binds the clicked row.
    rt.update(|s, tx| {
        let mine = s.apps.data.as_ref().unwrap().servers[0].clone();
        s.apps.open_remove(mine, "apps-server-remove-mine".into());
        tx.focus("apps-remove-cancel", false);
    });
    rt.frame(0.016);
    for id in [
        "apps-remove-dialog",
        "apps-remove-confirm",
        "apps-remove-cancel",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    assert_eq!(focused_key(&rt).as_deref(), Some("apps-remove-cancel"));

    // Row-action failure settles focus back on the row button when displaced.
    let mut rt = runtime(ready_app());
    rt.update(|s, tx| {
        let broken = s.apps.data.as_ref().unwrap().servers[1].clone();
        tx.focus("apps-server-test-broken", false);
        let job = s.apps.begin_action(&broken, ServerAction::Test).unwrap();
        let Job::ServerAction { seq, .. } = job else {
            unreachable!()
        };
        tx.focus(HEADING, false); // parked on the heading while busy
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::ServerAction {
                seq,
                name: "broken".into(),
                action: ServerAction::Test
            },
            resp(500, "{}")
        ));
    });
    rt.frame(0.016);
    assert_eq!(focused_key(&rt).as_deref(), Some("apps-server-test-broken"));
}

#[test]
fn google_recheck_settle_from_disappearing_button() {
    use super::super::google::{GOOGLE_HEADING, RECHECK};
    let not_configured = |s: &mut AppState| {
        s.apps.google.status =
            Some(google_from(200, r#"{"state":"not_configured","scopes":[]}"#).unwrap());
        s.apps.google.server_state = ServerGoogle::Known(GoogleState::NotConfigured);
        s.apps.google.phase = GooglePhase::Ready;
        s.apps.google.settled = true;
    };
    // Recheck returns CONNECTED (state:connected payload): focus was on the (surviving) Recheck
    // button at completion time, yet the settle must still land — the
    // state changed under it, so it moves to the card heading.
    let mut s = ready_app();
    not_configured(&mut s);
    let mut rt = runtime(s);
    assert!(has(&rt, "apps-google-recheck"));
    rt.update(|s, tx| tx.focus(RECHECK, false));
    rt.frame(0.016);
    assert_eq!(focused_key(&rt).as_deref(), Some(RECHECK));
    rt.update(|s, tx| {
        let job = s.apps.google.begin_recheck(true).unwrap();
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            job,
            resp(200, r#"{"state":"connected","account":null,"scopes":[]}"#)
        ));
    });
    rt.frame(0.016);
    assert_eq!(focused_key(&rt).as_deref(), Some(GOOGLE_HEADING));
    // Recheck returns unsupported: the card is gone, focus settles on
    // the page heading even though it still names the dead button.
    let mut s = ready_app();
    not_configured(&mut s);
    let mut rt = runtime(s);
    rt.update(|s, tx| tx.focus(RECHECK, false));
    rt.frame(0.016);
    rt.update(|s, tx| {
        let job = s.apps.google.begin_recheck(true).unwrap();
        assert!(browser::complete(s, tx, s.apps.visit, job, resp(501, "{}")));
    });
    rt.frame(0.016);
    assert_eq!(focused_key(&rt).as_deref(), Some(HEADING));
    // Focus moved to a third element meanwhile: never stolen.
    let mut s = ready_app();
    not_configured(&mut s);
    let mut rt = runtime(s);
    let mut pending: Option<Job> = None;
    rt.update(|s, tx| {
        tx.focus(RECHECK, false);
        pending = s.apps.google.begin_recheck(true);
    });
    rt.frame(0.016);
    rt.update(|s, tx| tx.focus("apps-add-open", false));
    rt.frame(0.016);
    rt.update(|s, tx| {
        let job = pending.take().unwrap();
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            job,
            resp(200, GOOGLE_OK)
        ));
    });
    rt.frame(0.016);
    assert_eq!(focused_key(&rt).as_deref(), Some("apps-add-open"));
}

#[test]
fn removal_feedback_generation() {
    // A silent refresh begun before the removal confirm must not publish
    // a stale host banner over the removal, and the removal's own notice
    // stands alone.
    let mut rt = runtime(ready_app());
    rt.update(|s, tx| {
        let Job::Load(lseq) = s.apps.begin_load(true).unwrap() else {
            unreachable!()
        };
        let mine = s.apps.data.as_ref().unwrap().servers[0].clone();
        s.apps.open_remove(mine, "apps-server-remove-mine".into());
        let Job::DeleteServer { seq: rseq, .. } = s.apps.begin_remove().unwrap() else {
            unreachable!()
        };
        tx.focus("apps-remove-cancel", false);
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::Load(lseq),
            resp(500, "{}")
        ));
        assert!(s.apps.banner.is_none(), "stale refresh banner leaked");
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::DeleteServer {
                seq: rseq,
                name: "mine".into()
            },
            resp(200, "{}")
        ));
        assert!(s.apps.banner.is_none());
        assert_eq!(
            s.apps.notice.as_ref().unwrap().key,
            "apps.action.removeDone"
        );
    });
    // Removal fails: its dialog error stands; the older refresh landing
    // afterwards (success or failure) must not clear or cover it.
    let mut rt = runtime(ready_app());
    rt.update(|s, tx| {
        let Job::Load(lseq) = s.apps.begin_load(true).unwrap() else {
            unreachable!()
        };
        let mine = s.apps.data.as_ref().unwrap().servers[0].clone();
        s.apps.open_remove(mine, "apps-server-remove-mine".into());
        let Job::DeleteServer { seq: rseq, .. } = s.apps.begin_remove().unwrap() else {
            unreachable!()
        };
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::DeleteServer {
                seq: rseq,
                name: "mine".into()
            },
            resp(500, "{}")
        ));
        assert!(s.apps.remove.problem.is_some());
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::Load(lseq),
            resp(200, APPS)
        ));
        assert!(s.apps.remove.problem.is_some());
        assert!(s.apps.banner.is_none());
    });
}

#[test]
fn email_load_gated_on_availability() {
    // No email fetch while the apps read is pending, failed, or reports
    // unavailable; it fires exactly once when availability first lands.
    let mut rt = runtime(AppState::from_url("/apps"));
    rt.update(|s, tx| {
        assert!(!s.apps.email_started);
        assert_eq!(s.apps.email.load_seq, 0);
        let seq = s.apps.load_seq;
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::Load(seq),
            resp(500, "{}")
        ));
        assert!(!s.apps.email_started);
        let Job::Load(seq2) = s.apps.begin_load(false).unwrap() else {
            unreachable!()
        };
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::Load(seq2),
            resp(200, r#"{"available":false,"servers":[],"skills":[]}"#)
        ));
        assert!(!s.apps.email_started);
        let Job::Load(seq3) = s.apps.begin_load(true).unwrap() else {
            unreachable!()
        };
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::Load(seq3),
            resp(200, APPS)
        ));
        assert!(s.apps.email_started);
        assert_eq!(s.apps.email.load_seq, 1);
        // Later refresh cycles do not re-fire the initial load.
        let Job::Load(seq4) = s.apps.begin_load(true).unwrap() else {
            unreachable!()
        };
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::Load(seq4),
            resp(200, APPS)
        ));
        assert_eq!(s.apps.email.load_seq, 1);
    });
}

#[test]
fn google_reconnect_gone_settles_to_heading() {
    // The needs-auth card's Reconnect button (`apps-google-reconnect`,
    // NOT prefixed by `apps-google-connect`): activating it starts the
    // login-url request; a 501/403 answer takes the card away and focus
    // must settle on the page heading, not be lost with the button.
    for status in [501u16, 403] {
        let mut s = ready_app();
        s.apps.google.status =
            Some(google_from(200, r#"{"state":"needs_auth","account":null,"scopes":[]}"#).unwrap());
        s.apps.google.server_state = ServerGoogle::Known(GoogleState::NeedsAuth);
        let mut rt = runtime(s);
        assert!(has(&rt, "apps-google-reconnect"), "{status}");
        rt.update(|s, tx| tx.focus("apps-google-reconnect", false));
        rt.frame(0.016);
        assert_eq!(
            focused_key(&rt).as_deref(),
            Some("apps-google-reconnect"),
            "{status}"
        );
        rt.update(|s, tx| {
            let job = s.apps.google.begin_connect().unwrap();
            assert!(browser::complete(
                s,
                tx,
                s.apps.visit,
                job,
                resp(status, "{}")
            ));
        });
        rt.frame(0.016);
        assert_eq!(focused_key(&rt).as_deref(), Some(HEADING), "{status}");
    }
}

#[test]
fn removal_followup_read_keeps_callback_notice() {
    // Removal succeeds and fires its follow-up read carrying the removal
    // generation; a Google callback notice landing afterwards bumps the
    // generation, so the follow-up's failure must neither clear that
    // notice nor publish the host banner. (The removal's own notice was
    // already replaced by the callback's — suppression as before.)
    let mut rt = runtime(ready_app());
    rt.update(|s, tx| {
        let mine = s.apps.data.as_ref().unwrap().servers[0].clone();
        s.apps.open_remove(mine, "apps-server-remove-mine".into());
        let Job::DeleteServer { seq: rseq, .. } = s.apps.begin_remove().unwrap() else {
            unreachable!()
        };
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::DeleteServer {
                seq: rseq,
                name: "mine".into()
            },
            resp(200, "{}")
        ));
        assert_eq!(
            s.apps.notice.as_ref().unwrap().key,
            "apps.action.removeDone"
        );
        let follow_seq = s.apps.load_seq;
        s.apps.on_url("/apps?google=connected", true);
        assert_eq!(
            s.apps.notice.as_ref().unwrap().key,
            "apps.google.noticeConnected"
        );
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::Load(follow_seq),
            resp(500, "{}")
        ));
        assert_eq!(
            s.apps.notice.as_ref().unwrap().key,
            "apps.google.noticeConnected"
        );
        assert!(s.apps.banner.is_none());
    });
    // Normal path unchanged: removal success, follow-up succeeds, the
    // removal notice stands and no banner appears.
    let mut rt = runtime(ready_app());
    rt.update(|s, tx| {
        let mine = s.apps.data.as_ref().unwrap().servers[0].clone();
        s.apps.open_remove(mine, "apps-server-remove-mine".into());
        let Job::DeleteServer { seq: rseq, .. } = s.apps.begin_remove().unwrap() else {
            unreachable!()
        };
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::DeleteServer {
                seq: rseq,
                name: "mine".into()
            },
            resp(200, "{}")
        ));
        let follow_seq = s.apps.load_seq;
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::Load(follow_seq),
            resp(200, APPS)
        ));
        assert_eq!(
            s.apps.notice.as_ref().unwrap().key,
            "apps.action.removeDone"
        );
        assert!(s.apps.banner.is_none());
    });
}
