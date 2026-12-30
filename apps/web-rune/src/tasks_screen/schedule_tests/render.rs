use super::*;
use rune::{Env, Runtime};
fn runtime(s: AppState) -> Runtime<AppState> {
    let mut rt = Runtime::new(s, crate::app::view, (1280., 5500.), Env::new(false, 1.));
    rt.frame(0.);
    rt
}
fn check(rt: &Runtime<AppState>, ids: &[&str]) {
    let els = rt.elements();
    for id in ids {
        assert!(
            els.iter().any(|e| e.test_id.as_deref() == Some(*id)),
            "{id}"
        );
    }
}
fn click(rt: &mut Runtime<AppState>, key: &str) {
    let _ = rt.accessibility_action(key, rune::a11y::Action::Click, None);
    rt.frame(0.02);
}
#[test]
fn schedule_selectors_and_controls() {
    let mut rt = runtime(ready());
    check(
        &rt,
        &[
            "tasks-schedules",
            "tasks-schedules-heading",
            "tasks-schedules-stale",
            "tasks-create-notice",
            "tasks-schedule-list",
            "tasks-schedule",
            "tasks-schedule-status",
            "tasks-schedule-prompt",
            "tasks-schedule-trigger",
            "tasks-schedule-timezone",
            "tasks-schedule-session",
            "tasks-runs-toggle",
            "tasks-resume",
            "tasks-pause",
            "tasks-delete",
            "tasks-create-form",
            "tasks-create-session",
            "tasks-create-prompt",
            "tasks-create-mode-after",
            "tasks-create-mode-at",
            "tasks-create-mode-every",
            "tasks-create-mode-cron",
            "tasks-create-mode-event",
            "tasks-create-duration",
            "tasks-create-submit",
        ],
    );
    click(&mut rt, "tasks-delete-b");
    check(
        &rt,
        &[
            "tasks-delete-note",
            "tasks-delete-confirm",
            "tasks-delete-cancel",
        ],
    );
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.test_id.as_deref() == Some("tasks-delete-cancel"))
    );
    click(&mut rt, "tasks-delete-cancel-b");
    click(&mut rt, "tasks-create-mode-at");
    check(&rt, &["tasks-create-datetime"]);
    click(&mut rt, "tasks-create-mode-every");
    check(
        &rt,
        &[
            "tasks-create-every",
            "tasks-create-timezone",
            "tasks-create-enddate",
        ],
    );
    click(&mut rt, "tasks-create-mode-cron");
    check(&rt, &["tasks-create-cron"]);
    click(&mut rt, "tasks-create-mode-event");
    check(
        &rt,
        &[
            "tasks-create-event-fields",
            "tasks-create-event-server",
            "tasks-create-events-list",
        ],
    );
}
#[test]
fn history_selectors() {
    let mut s = ready();
    let (serial, _) = s.tasks.toggle_runs(ID, false).unwrap();
    let mut rt = runtime(s);
    check(&rt, &["tasks-runs-panel", "tasks-runs-loading"]);
    rt.update(|s, _| {
        s.tasks
            .schedules
            .runs
            .get_mut(ID)
            .unwrap()
            .finish(serial, Ok(format!("[{RUN}]")));
    });
    rt.frame(0.01);
    check(
        &rt,
        &[
            "tasks-runs-list",
            "tasks-run",
            "tasks-run-outcome",
            "tasks-run-started",
            "tasks-run-duration",
            "tasks-run-output",
            "tasks-run-error-preview",
            "tasks-run-session",
        ],
    );
}
#[test]
fn event_selectors_and_selection() {
    let mut s = ready();
    let f = &mut s.tasks.schedules.form;
    f.mode = Mode::Event;
    f.discovery = discovered();
    let (ticket, _) = f.discovery.begin().unwrap();
    f.discovery.finish(ticket, Ok(EVENTS.into()));
    let mut rt = runtime(s);
    check(
        &rt,
        &["tasks-create-event-option", "tasks-create-events-ready"],
    );
    click(&mut rt, "tasks-create-event-option-ok");
    assert_eq!(
        rt.state.tasks.schedules.form.discovery.selection(),
        Some((ID, "ok"))
    );
}
#[test]
fn submit_focuses_invalid_and_restores_after_refresh() {
    let mut rt = runtime(ready());
    click(&mut rt, "tasks-create-submit");
    rt.key(rune::KeyEvent {
        key: rune::Key::Text("go".into()),
        mods: Default::default(),
    });
    rt.frame(0.02);
    assert_eq!(rt.state.tasks.schedules.form.fields[0].text, "go");
    assert!(rt.state.tasks.schedules.form.errors[0].is_none());
    rt.frame(0.02);
    click(&mut rt, "tasks-create-submit");
    assert!(rt.state.tasks.schedules.form.creating);
    rt.update(|s, tx| {
        assert!(s.tasks.created(Ok(ROW.into())));
        s.tasks.schedules.refreshed(tx, true);
    });
    rt.frame(0.02);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.test_id.as_deref() == Some("tasks-create-submit"))
    );
}
#[test]
fn schedule_empty_no_destination_and_disabled_submit() {
    let _locale = crate::i18n::locale_lock();
    let mut s = ready();
    s.tasks.board = Board::parse("[]", "[]");
    let rt = runtime(s);
    check(&rt, &["tasks-schedules-empty"]);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.test_id.as_deref() == Some("tasks-create-submit") && e.disabled)
    );
    assert!(
        rt.accessibility_json()
            .to_string()
            .contains(t("tasks.create.noSessions"))
    );
}
#[test]
fn runs_error_retry_unsupported_and_empty() {
    let mut s = ready();
    let (ticket, _) = s.tasks.toggle_runs("b", false).unwrap();
    s.tasks
        .schedules
        .runs
        .get_mut("b")
        .unwrap()
        .finish(ticket, Err(Failure::Failed));
    let mut rt = runtime(s);
    check(&rt, &["tasks-runs-error", "tasks-runs-retry"]);
    click(&mut rt, "tasks-runs-retry-b");
    check(&rt, &["tasks-runs-loading"]);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.test_id.as_deref() == Some("tasks-runs-loading"))
    );
    rt.update(|s, _| {
        let h = s.tasks.schedules.runs.get_mut("b").unwrap();
        let Phase::Loading(serial) = h.phase else {
            panic!()
        };
        h.finish(serial, Err(Failure::Unsupported));
        let (serial, _) = s.tasks.toggle_runs("c", false).unwrap();
        s.tasks
            .schedules
            .runs
            .get_mut("c")
            .unwrap()
            .finish(serial, Ok("[]".into()));
    });
    rt.frame(0.02);
    check(&rt, &["tasks-runs-unsupported", "tasks-runs-empty"]);
}
#[test]
fn discovery_status_regions() {
    let mut s = ready();
    let f = &mut s.tasks.schedules.form;
    f.mode = Mode::Event;
    f.discovery.servers_phase = Phase::Error;
    let mut rt = runtime(s);
    check(
        &rt,
        &[
            "tasks-create-event-servers-error",
            "tasks-create-event-servers-retry",
        ],
    );
    click(&mut rt, "tasks-create-event-servers-retry");
    assert!(matches!(
        rt.state.tasks.schedules.form.discovery.servers_phase,
        Phase::Loading(_)
    ));
    for (phase, id) in [
        (Phase::Loading(1), "tasks-create-events-loading"),
        (Phase::Unsupported, "tasks-create-events-unsupported"),
        (Phase::Error, "tasks-create-events-error"),
        (Phase::Ready, "tasks-create-events-empty"),
    ] {
        rt.update(|s, _| {
            let d = &mut s.tasks.schedules.form.discovery;
            *d = discovered();
            d.phase = phase;
        });
        rt.frame(0.02);
        check(&rt, &[id]);
    }
}
#[test]
fn timing_arrows_and_inflight_lock() {
    let mut rt = runtime(ready());
    rt.update(|_, tx| tx.focus("tasks-create-mode-after", true));
    rt.frame(0.01);
    rt.key(rune::KeyEvent {
        key: rune::Key::Down,
        mods: Default::default(),
    });
    rt.frame(0.02);
    assert_eq!(rt.state.tasks.schedules.form.mode, Mode::At);
    click(&mut rt, "tasks-action-b");
    assert!(rt.state.tasks.schedules.busy);
    for id in ["tasks-resume", "tasks-pause", "tasks-delete"] {
        assert!(
            rt.elements()
                .iter()
                .filter(|e| e.test_id.as_deref() == Some(id))
                .all(|e| e.disabled)
        );
    }
}

fn assert_focus(rt: &Runtime<AppState>, target: &str) {
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some(target)),
        "expected focus on {target}"
    );
}
#[test]
fn discovery_redirects_only_still_parked_focus() {
    for moved in [false, true] {
        let mut s = ready();
        let form = &mut s.tasks.schedules.form;
        form.mode = Mode::Event;
        form.discovery = discovered();
        let mut rt = runtime(s);
        click(&mut rt, "tasks-create-events-list");
        let Phase::Loading(serial) = rt.state.tasks.schedules.form.discovery.phase else {
            panic!()
        };
        assert_focus(&rt, "tasks-create-events-loading");
        if moved {
            rt.update(|_, tx| tx.focus_in("tasks-create-prompt", "input", true));
            rt.frame(0.01);
            assert_focus(&rt, "input");
        }
        rt.update(|s, tx| events::complete(s, tx, serial, Ok(EVENTS.into())));
        rt.frame(0.02);
        assert_focus(
            &rt,
            if moved {
                "input"
            } else {
                "tasks-create-event-option-ok"
            },
        );
    }
}
#[test]
fn runs_retry_redirects_only_still_parked_focus() {
    for moved in [false, true] {
        let mut s = ready();
        let (first, _) = s.tasks.toggle_runs("b", false).unwrap();
        s.tasks
            .schedules
            .runs
            .get_mut("b")
            .unwrap()
            .finish(first, Err(Failure::Failed));
        let mut rt = runtime(s);
        click(&mut rt, "tasks-runs-retry-b");
        let Phase::Loading(serial) = rt.state.tasks.schedules.runs["b"].phase else {
            panic!()
        };
        assert_focus(&rt, "tasks-runs-loading-b");
        if moved {
            rt.update(|_, tx| tx.focus_in("tasks-create-prompt", "input", true));
            rt.frame(0.01);
            assert_focus(&rt, "input");
        }
        rt.update(|s, tx| runs::complete(s, tx, "b", true, serial, Ok("[]".into())));
        rt.frame(0.02);
        assert_focus(&rt, if moved { "input" } else { "tasks-runs-panel-b" });
    }
}

fn history_board(created: Option<u64>, updated: u64) -> Board {
    let mut row = ROW.replace("\"updated\":1", &format!("\"updated\":{updated}"));
    if let Some(created) = created {
        row.insert_str(1, &format!("\"created\":{created},"));
    }
    Board::parse(SESSION, "[]")
        .unwrap()
        .with_schedules([format!("[{row}]")].into_iter())
        .unwrap()
}
fn poll_history(s: &mut AppState, created: Option<u64>, updated: u64) {
    let ticket = s.tasks.load(true).unwrap();
    assert!(s.tasks.rows(ticket, Some(history_board(created, updated))));
    s.tasks.finish(ticket, None);
}
fn history_with_run(created: Option<u64>) -> AppState {
    let mut s = ready();
    poll_history(&mut s, created, 101);
    let (serial, _) = s.tasks.toggle_runs(ID, false).unwrap();
    assert!(
        s.tasks
            .schedules
            .runs
            .get_mut(ID)
            .unwrap()
            .finish(serial, Ok(format!("[{RUN}]")))
    );
    s
}
#[test]
fn new_creation_drops_cached_runs_even_in_same_session() {
    let mut s = history_with_run(Some(10));
    poll_history(&mut s, Some(20), 101);
    assert!(!s.tasks.schedules.runs.contains_key(ID));
    assert!(s.tasks.toggle_runs(ID, false).is_some());
    assert!(s.tasks.schedules.runs[ID].rows.is_empty());
}
#[test]
fn old_fetch_cannot_populate_reopened_replacement() {
    let mut s = ready();
    poll_history(&mut s, Some(10), 101);
    let (old, _) = s.tasks.toggle_runs(ID, false).unwrap();
    let mut rt = runtime(s);
    rt.update(|s, tx| {
        poll_history(s, Some(20), 101);
        assert!(!s.tasks.schedules.runs.contains_key(ID));
        let (new, _) = s.tasks.toggle_runs(ID, false).unwrap();
        assert_ne!(old, new);
        runs::complete(s, tx, ID, false, old, Ok(format!("[{RUN}]")));
        let h = &s.tasks.schedules.runs[ID];
        assert!(h.open && h.rows.is_empty());
        assert_eq!(h.phase, Phase::Loading(new));
        runs::complete(s, tx, ID, false, new, Ok("[]".into()));
    });
    rt.frame(0.02);
    check(&rt, &["tasks-runs-empty"]);
}
#[test]
fn updated_only_keeps_open_history_without_refetch() {
    let mut s = history_with_run(Some(10));
    poll_history(&mut s, Some(10), 102);
    let h = &s.tasks.schedules.runs[ID];
    assert!(h.open && h.rows.len() == 1);
    assert_eq!(h.phase, Phase::Ready);
    for _ in 0..2 {
        assert!(s.tasks.toggle_runs(ID, false).is_none());
    }
}
#[test]
fn absent_creation_matches_only_another_absent_creation() {
    for (before, after, keep) in [
        (None, None, true),
        (Some(10), None, false),
        (None, Some(10), false),
    ] {
        let mut s = history_with_run(before);
        poll_history(&mut s, after, 102);
        assert_eq!(s.tasks.schedules.runs.contains_key(ID), keep);
    }
}
