use super::*;
use rune::{Env, Runtime};
const S: &str = r#"{"sessions":[{"id":"parent","title":"Root"},{"id":"a/ü","parentID":"parent","title":"Child"}]}"#;
const JOB: &str = r#"{"id":"j","kind":"subagent","sessionID":"parent","childSessionID":"a/ü","status":"running","title":"Test","started":12}"#;
const JOBS_LIST: &str = r#"{"jobs":[{"id":"j","kind":"subagent","sessionID":"parent","childSessionID":"a/ü","status":"running","title":"Test","started":12},{"id":"s","kind":"shell","sessionID":"parent","childSessionID":"a/ü","status":"running","started":4},{"id":"d","kind":"image","status":"completed","sessionID":"","started":81,"finished":99},{"id":"e","kind":"shell","status":"cancelled","sessionID":"p"}]}"#;
fn board() -> Board {
    Board::parse(S, JOBS_LIST).unwrap()
}
fn ready() -> AppState {
    let mut s = AppState::from_url("/tasks");
    let store = &mut s.tasks;
    let ticket = store.load(false).unwrap();
    store.rows(ticket, Some(board()));
    store.finish(ticket, Some(HashSet::new()));
    s
}
#[test]
fn endpoints_and_redirect() {
    for (url, expected) in [
        (SESSIONS, "/api/sessions"),
        (JOBS, "/api/jobs"),
        (APPROVALS, "/api/permissions"),
        (
            &session_path("a+ /ü!'()~*", "schedules"),
            "/api/sessions/a%2B%20%2F%C3%BC!'()~*/schedules",
        ),
    ] {
        let r = get(url);
        assert_eq!(r.method, "GET");
        assert_eq!(r.url, expected);
        assert!(r.body.is_none());
    }
    let mut store = ready().tasks;
    store.expanded = Some("j".into());
    store.drafts.insert("j".into(), TextEdit::new("   "));
    assert!(store.begin("j", "a/ü", false).is_none());
    store
        .drafts
        .insert("j".into(), TextEdit::new("  a\n\"b\"  "));
    assert!(store.begin("j", "parent", false).is_none());
    let a = store.begin("j", "a/ü", false).unwrap();
    assert_eq!(a.request.url, "/api/sessions/a%2F%C3%BC/prompt");
    assert_eq!(a.request.method, "POST");
    assert_eq!(
        a.request.body.as_deref(),
        Some(r#"{"text":"a\n\"b\"","delivery":"queue"}"#)
    );
    assert!(store.begin("j", "a/ü", false).is_none());
    assert_eq!(store.settle(a, false), Some(key("redirect-send", "j")));
    assert!(store.banner.is_some());
    let a = store.begin("j", "a/ü", false).unwrap();
    assert_eq!(store.settle(a, true), Some(key("redirect", "j")));
    assert!(
        store.banner.is_none()
            && !store.notice.is_empty()
            && store.flight.is_none()
            && store.drafts.is_empty()
    );
}
#[test]
fn stop_requires_confirmation_and_locks_through_reload() {
    let mut store = ready().tasks;
    store.expanded = Some("s".into());
    store.confirming = store.expanded.clone();
    assert!(store.begin("s", "a/ü", true).is_none());
    store.expanded = Some("j".into());
    assert!(store.begin("j", "a/ü", true).is_none());
    store.confirming = store.expanded.clone();
    let a = store.begin("j", "a/ü", true).unwrap();
    assert_eq!(a.request.url, "/api/sessions/a%2F%C3%BC/interrupt");
    assert_eq!(a.request.method, "POST");
    assert_eq!(a.request.body.as_deref(), Some("{}"));
    assert_eq!(store.settle(a, false), Some(key("stop-confirm", "j")));
    assert!(!store.busy);
    let a = store.begin("j", "a/ü", true).unwrap();
    let old = store.load(true).unwrap();
    store.settle(a, true);
    let ticket = store.load(false).unwrap();
    assert!(store.finish(old, None).is_none());
    assert!(store.busy);
    assert!(store.rows(ticket, None));
    assert!(store.stale && store.busy);
    assert_eq!(store.finish(ticket, None), Some(key("toggle", "s")));
    assert!(!store.busy);
}
#[test]
fn malformed_rows_and_ambiguous_children_never_enable_steering() {
    let _locale = crate::i18n::locale_lock();
    for malformed in ["null", "{}", "bad"] {
        assert!(Board::parse(S, malformed).is_none());
        assert!(waiting(malformed).is_none());
    }
    assert!(waiting(r#"{"requests":[{}]}"#).is_none());
    let b = Board::parse("[]", &format!("[null,{{}},{JOB},{JOB}]")).unwrap();
    assert!(b.jobs.is_empty());
    for bad in [
        JOB.replace("subagent", "unknown"),
        JOB.replace("a/ü", ".."),
        JOB.replace("running", "mystery"),
        JOB.replace("a/ü", ""),
        JOB.replace("subagent", "shell"),
    ] {
        let b = Board::parse(S, &format!("[{bad}]")).unwrap();
        assert!(b.job("j").and_then(Job::steer).is_none());
        if bad.contains("mystery") {
            assert_eq!(
                b.groups(None)[3][0].status_label(),
                t("tasks.status.unknown")
            );
        }
    }
}
#[test]
fn order_and_duplicate_labels() {
    let other = JOB
        .replace("\"j\"", "\"other\"")
        .replace("a/ü", "prefix12345678")
        .replace(":12", ":13");
    let b = Board::parse(S, &format!("[{JOB},{other}]")).unwrap();
    assert_eq!(b.groups(None)[1][0].id, "other");
    assert!(b.label(&b.jobs[0]).contains("12345678"));
    assert_eq!(b.successor("j", None), "tasks-activity-running");
    let w = waiting(r#"{"requests":[{"sessionID":"a/ü"}]}"#).unwrap();
    assert_eq!(board().groups(Some(&w)).map(|g| g.len()), [1, 1, 1, 1]);
}
#[test]
fn poll_failures_and_identity_boundaries() {
    assert_eq!(POLL_MS, 30000);
    let mut s = AppState::from_url("/tasks");
    let store = &mut s.tasks;
    assert!(store.load(true).is_none());
    let old = store.load(false).unwrap();
    let ticket = store.load(false).unwrap();
    assert!(!store.rows(old, Some(board())));
    store.rows(ticket, Some(board()));
    store.finish(ticket, None);
    assert!(store.announcement.is_empty());
    let ticket = store.load(true).unwrap();
    assert!(store.load(true).is_none());
    store.rows(ticket, None);
    store.finish(ticket, Some(HashSet::from(["a/ü".into()])));
    assert!(store.board.is_some() && store.stale && !store.announcement.is_empty());
    let ticket = store.load(true).unwrap();
    store.rows(ticket, Some(board()));
    store.finish(ticket, None);
    assert!(!store.stale && store.waiting.is_none());
    store.expanded = Some("j".into());
    store.confirming = store.expanded.clone();
    let action = store.begin("j", "a/ü", true).unwrap();
    let old = store.load(true).unwrap();
    crate::history::identity_boundary(&mut s);
    assert!(!s.tasks.rows(old, Some(board())));
    s.tasks.settle(action, true);
    assert!(s.tasks.notice.is_empty() && s.tasks.expanded.is_none());
    let old = s.tasks.load(false).unwrap();
    s.apply_url("/");
    s.apply_url("/tasks");
    assert!(!s.tasks.rows(old, Some(board())));
}
fn runtime(s: AppState, width: f32) -> Runtime<AppState> {
    let mut rt = Runtime::new(s, crate::app::view, (width, 2200.), Env::new(false, 1.));
    rt.frame(0.);
    rt
}
fn has(rt: &Runtime<AppState>, id: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.test_id.as_deref() == Some(id))
}
#[test]
fn page_states_and_copy() {
    let _locale = crate::i18n::locale_lock();
    let mut s = AppState::from_url("/tasks");
    let rt = runtime(AppState::from_url("/tasks"), 1280.);
    for id in [
        "nav-tasks",
        "tasks-loading",
        "tasks-server-note",
        "tasks-activity-counts",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    assert!(
        rt.accessibility_json()
            .to_string()
            .contains(t("tasks.serverNote"))
    );
    for locale in ["en", "de"] {
        let note = i18n::text_in(i18n::locale_index(locale), i18n::key("tasks.serverNote"));
        assert!(crate::islands::tasks_server_note_copy::host_seat(note).is_some());
    }
    let ticket = s.tasks.load(false).unwrap();
    s.tasks.rows(ticket, None);
    let rt = runtime(s, 1280.);
    assert!(has(&rt, "diagnostics-link") && has(&rt, "tasks-retry"));
    let mut s = ready();
    s.tasks.board.as_mut().unwrap().jobs.clear();
    s.tasks.waiting = None;
    let rt = runtime(s, 1280.);
    assert!(has(&rt, "tasks-jobs-empty") && has(&rt, "tasks-activity-waiting-unknown"));
}
#[test]
fn selectors_and_disclosure() {
    let mut s = ready();
    s.tasks.waiting = Some(HashSet::from(["a/ü".into()]));
    s.tasks.expanded = Some("j".into());
    let mut rt = runtime(s, 1280.);
    for id in [
        "tasks-activity-section",
        "tasks-activity-heading",
        "tasks-activity",
        "tasks-activity-stale",
        "tasks-activity-notice",
        "tasks-activity-group-waiting",
        "tasks-activity-group-running",
        "tasks-activity-group-done",
        "tasks-activity-group-failed",
        "tasks-job",
        "tasks-job-session",
        "tasks-job-status",
        "tasks-activity-toggle",
        "tasks-activity-detail",
        "tasks-activity-parent",
        "tasks-activity-approvals",
        "tasks-activity-stop",
        "tasks-activity-redirect",
        "tasks-activity-redirect-send",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    let _ = rt.accessibility_action(&key("stop", "j"), rune::a11y::Action::Click, None);
    rt.frame(0.02);
    for id in [
        "tasks-activity-stop-note",
        "tasks-activity-stop-confirm",
        "tasks-activity-stop-cancel",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    let _ = rt.accessibility_action(&key("toggle", "d"), rune::a11y::Action::Click, None);
    rt.frame(0.04);
    assert!(has(&rt, "tasks-activity-unverified"));
    rt.frame(0.01);
    rt.settle_all();
    rt.frame(0.01);
    assert!(!has(&rt, "tasks-activity-stop"));
}
#[test]
fn counts_survive_drawer_switch() {
    let mut s = ready();
    s.history.narrow_open = true;
    let rt = runtime(s, 390.);
    assert!(has(&rt, "tasks-activity-counts"));
    assert!(!has(&rt, "tasks-activity-section"));
}

#[test]
fn stop_parks_focus_and_disables_steering_but_not_cancel() {
    let mut s = ready();
    s.tasks.expanded = Some("j".into());
    s.tasks
        .drafts
        .insert("j".into(), TextEdit::new("follow up"));
    let mut rt = runtime(s, 1280.);
    for (time, part, focus) in [
        (0.01, "stop", key("stop-cancel", "j")),
        (0.02, "stop-confirm", NOTICE.to_owned()),
    ] {
        let _ = rt.accessibility_action(&key(part, "j"), rune::a11y::Action::Click, None);
        rt.frame(time);
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.focused && e.key.as_ref() == Some(&focus)),
            "{focus}"
        );
    }
    for (part, disabled) in [
        ("stop-confirm", true),
        ("redirect-send", true),
        ("stop-cancel", false),
    ] {
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.key.as_ref() == Some(&key(part, "j")) && e.disabled == disabled),
            "{part}"
        );
    }
}
#[test]
fn poll_preserves_draft_on_group_move_but_not_child_replacement() {
    let mut s = ready();
    s.tasks.expanded = Some("j".into());
    s.tasks.confirming = s.tasks.expanded.clone();
    s.tasks.drafts.insert("j".into(), TextEdit::new("draft"));
    let ticket = s.tasks.load(true).unwrap();
    s.tasks.rows(ticket, Some(board()));
    s.tasks.finish(ticket, Some(HashSet::from(["a/ü".into()])));
    assert_eq!(s.tasks.drafts["j"].text, "draft");
    let ticket = s.tasks.load(true).unwrap();
    s.tasks
        .rows(ticket, Board::parse(S, &JOBS_LIST.replace("a/ü", "new")));
    assert!(s.tasks.drafts.is_empty() && s.tasks.confirming.is_none());
    assert!(s.tasks.begin("j", "a/ü", true).is_none());
}
#[test]
fn redirect_limit_counts_utf16_without_splitting_surrogates() {
    let mut edit = TextEdit::new(format!("{}🙂x", "a".repeat(3999)));
    view::limit(&mut edit);
    assert_eq!(edit.text.len(), 3999);
}
#[test]
fn group_move_keeps_same_focused_control_without_stealing_focus() {
    let mut s = ready();
    s.tasks.expanded = Some("j".into());
    let mut rt = runtime(s, 1280.);
    for (i, target) in [key("stop", "j"), "nav-tasks".to_owned()]
        .into_iter()
        .enumerate()
    {
        rt.update(|_, tx| tx.focus(&target, true));
        rt.frame(0.01);
        rt.update(|s, tx| {
            preserve_focus(&s.tasks, tx);
            let ticket = s.tasks.load(true).unwrap();
            s.tasks.rows(ticket, Some(board()));
            s.tasks.finish(
                ticket,
                if i == 0 {
                    Some(HashSet::from(["a/ü".into()]))
                } else {
                    None
                },
            );
        });
        rt.frame(0.02);
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.focused && e.key.as_ref() == Some(&target)),
            "{target}"
        );
    }
}

#[test]
fn group_move_preserves_editor_instead_of_focusing_schedule_prompt() {
    let mut s = ready();
    s.tasks.expanded = Some("j".into());
    let mut rt = runtime(s, 1280.);
    rt.update(|_, tx| tx.focus_in(key("redirect", "j"), "input", true));
    rt.frame(0.01);
    rt.update(|s, tx| {
        preserve_focus(&s.tasks, tx);
        s.tasks.waiting = Some(HashSet::from(["a/ü".into()]));
    });
    rt.frame(0.02);
    rt.key(rune::KeyEvent {
        key: rune::Key::Text("next".into()),
        mods: Default::default(),
    });
    rt.frame(0.02);
    assert_eq!(rt.state.tasks.drafts["j"].text, "next");
    assert!(rt.state.tasks.schedules.form.fields[0].text.is_empty());
}

#[test]
fn shell_announcers_are_route_exclusive_even_with_the_drawer_open() {
    let keys = ["approvals-status", "search-status", "tasks-status"];
    for (url, expected) in [
        ("/approvals", Some(keys[0])),
        ("/search", Some(keys[1])),
        ("/tasks", Some(keys[2])),
        ("/worktrees", None),
    ] {
        for (width, drawer) in [(1280., false), (390., true)] {
            let mut s = AppState::from_url(url);
            s.history.narrow_open = drawer;
            let rt = runtime(s, width);
            let elements = rt.elements();
            let mounted: Vec<_> = elements
                .iter()
                .filter_map(|e| e.key.as_deref())
                .filter(|key| keys.contains(key))
                .collect();
            assert_eq!(
                mounted,
                expected.into_iter().collect::<Vec<_>>(),
                "{url} drawer={drawer}"
            );
            if expected.is_some() {
                assert!(has(&rt, "nav-tasks"));
            }
            if url == "/tasks" {
                assert_eq!(
                    elements
                        .iter()
                        .any(|e| e.key.as_deref() == Some("tasks-scroll-container")),
                    !drawer
                );
            }
        }
    }
}

#[test]
fn redirect_completion_preserves_new_edits_and_recycled_job_drafts() {
    for replaced in [false, true] {
        let mut store = ready().tasks;
        store.expanded = Some("j".into());
        store.drafts.insert("j".into(), TextEdit::new("original"));
        let a = store.begin("j", "a/ü", false).unwrap();
        if replaced {
            let ticket = store.load(true).unwrap();
            store.rows(ticket, Board::parse(S, &JOBS_LIST.replace("a/ü", "new")));
        }
        // Even identical text belongs to a different draft after replacement.
        let current = if replaced { "original" } else { "new text" };
        store.drafts.insert("j".into(), TextEdit::new(current));
        let target = store.settle(a, true);
        assert_eq!(target.is_none(), replaced);
        assert_eq!(store.drafts["j"].text, current);
        assert!(!store.busy);
    }
}
#[test]
fn redirect_success_focuses_inner_editor_and_accepts_typing() {
    let mut s = ready();
    s.tasks.expanded = Some("j".into());
    s.tasks.drafts.insert("j".into(), TextEdit::new("sent"));
    let action = s.tasks.begin("j", "a/ü", false).unwrap();
    let mut rt = runtime(s, 1280.);
    rt.update(|_, tx| tx.focus(NOTICE, false));
    rt.frame(0.01);
    rt.update(|s, tx| complete_steer(s, tx, action, true));
    rt.frame(0.02);
    // Focusing the editor can materialize its empty TextEdit via on_edit.
    assert!(
        rt.state
            .tasks
            .drafts
            .get("j")
            .is_none_or(|d| d.text.is_empty())
    );
    assert!(rt.elements().iter().any(|e| e.focused
        && e.key.as_deref() == Some("input")
        && e.path.contains(&key("redirect", "j"))));
    rt.key(rune::KeyEvent {
        key: rune::Key::Text("next".into()),
        mods: Default::default(),
    });
    rt.frame(0.02);
    assert_eq!(rt.state.tasks.drafts["j"].text, "next");
}
