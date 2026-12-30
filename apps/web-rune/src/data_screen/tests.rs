use super::*;
use rune::rune_json::Value;

const FULL_OK: &str = r#"{"ok":true,"partial":false,"deleted":{"sessions":0,"schedules":0,"companions":0,"pets":0,"chatFiles":0,"artifacts":0,"memory":true,"push":0},"failed":[],"skipped":[]}"#;

fn runtime() -> rune::Runtime<AppState> {
    rune::Runtime::new(
        AppState::from_url("/settings/data"),
        super::view::view,
        (600., 1600.),
        rune::Env::new(false, 1.),
    )
}
fn show(rt: &mut rune::Runtime<AppState>, f: impl FnOnce(&mut DataState)) -> Value {
    rt.update(|state, _| f(&mut state.settings.data));
    rt.frame(1. / 60.);
    rt.accessibility_json()
}
fn find<'a>(v: &'a Value, field: &str, value: &str) -> Option<&'a Value> {
    if v.get(field).and_then(Value::as_str) == Some(value) {
        return Some(v);
    }
    v.get("children")?
        .as_array()?
        .iter()
        .find_map(|c| find(c, field, value))
}
fn node<'a>(v: &'a Value, key: &str) -> &'a Value {
    find(v, "key", key).unwrap_or_else(|| panic!("missing {key}"))
}
fn focused_key(rt: &rune::Runtime<AppState>) -> Option<String> {
    rt.elements()
        .iter()
        .find(|e| e.focused)
        .and_then(|e| e.key.clone())
}
fn settle_load(rt: &mut rune::Runtime<AppState>, body: &str) {
    rt.update(|state, tx| {
        let d = &mut state.settings.data;
        let _ = d.start_load();
        let visit = d.visit;
        assert!(d.finish_load(visit, sessions_from(200, body), tx));
    });
    rt.frame(1. / 60.);
}

#[test]
fn malformed_duplicate_and_bad_status_lists_fail_closed() {
    assert_eq!(
        sessions_from(200, r#"[{"id":"s1","title":"One"}]"#).map(|v| v.len()),
        Some(1)
    );
    assert!(sessions_from(200, r#"{"sessions":[{"id":"s1"}]}"#).is_some());
    // Generated ids (`ses_…`) match the bridge charset; anything else would
    // be rejected deterministically by `call_openchat_export_data`.
    assert!(sessions_from(200, r#"[{"id":"ses_abc-DEF123","title":"One"}]"#).is_some());
    for body in [
        r#"[{"id":"a/b","title":"One"}]"#,
        r#"[{"id":"a b","title":"One"}]"#,
        r#"[{"id":"a.b","title":"One"}]"#,
        r#"[{"id":"a+b","title":"One"}]"#,
        r#"[{"id":"ü1","title":"One"}]"#,
        r#"[{"id":"","title":"One"}]"#,
    ] {
        assert!(sessions_from(200, body).is_none(), "{body}");
    }
    for (status, body) in [
        (500, "[]"),
        (200, ""),
        (200, "{}"),
        (200, r#"{"sessions":{}}"#),
        (
            200,
            r#"[{"id":"s1","title":"One"},{"id":"s1","title":"Dup"}]"#,
        ),
        (200, r#"[{"id":"  ","title":"Bad"}]"#),
        (200, r#"[{"id":"s1","title":3}]"#),
        (200, r#"[{"id":3}]"#),
        (200, "null"),
    ] {
        assert!(sessions_from(status, body).is_none(), "{status} {body}");
    }
}

#[test]
fn export_guards_and_reentry_preserve_lock() {
    let mut data = DataState::default();
    assert!(!data.begin_export(None));
    data.list = List::Ready(vec![]);
    assert!(!data.begin_export(None));
    data.list = List::Ready(vec![
        Session {
            id: "s1".into(),
            title: "One".into(),
        },
        Session {
            id: "s2".into(),
            title: "".into(),
        },
    ]);
    assert!(!data.begin_export(Some("missing")));
    assert!(data.begin_export(Some("s1")));
    assert!(!data.begin_export(Some("s2")));
    assert!(!data.begin_export(None));
    assert!(data.export.is_some());
    data.leave();
    assert!(matches!(data.list, List::Loading));
    assert!(data.export.is_some());
    assert!(!data.begin_export(Some("s1")));
    data.enter();
    assert!(data.export.is_some());
    // A settled flight (visit-mismatched after reentry) clears without announcement.
    let armed_visit = data.export.as_ref().unwrap().visit;
    assert_ne!(armed_visit, data.visit);
}

#[test]
fn deletion_leave_clears_confirm_keeps_lock_and_suppresses_result() {
    let mut data = DataState {
        list: List::Ready(vec![]),
        ..Default::default()
    };
    data.confirm.replace_text(deletion::TOKEN);
    assert!(data.deletion.can_submit(&data.confirm.text));
    let typed = data.confirm.text.clone();
    let (ticket, request) = data.deletion.begin(&typed).unwrap();
    assert_eq!(request.method, "POST");
    assert!(data.deletion.pending());
    data.leave();
    assert!(data.deletion.pending());
    assert_eq!(data.deletion.phase(), &deletion::Phase::Pending);
    assert!(data.confirm.text.is_empty());
    assert!(!data.deletion.can_submit(&data.confirm.text));
    data.deletion.finish(
        ticket,
        Ok(crate::bridge::FetchResponse {
            status: 200,
            body: FULL_OK.into(),
            retry_after: None,
        }),
    );
    assert_eq!(data.deletion.phase(), &deletion::Phase::Idle);
}

#[test]
fn loading_ready_empty_and_error_render() {
    let mut rt = runtime();
    let tree = show(&mut rt, |data| {
        assert!(data.start_load().is_some());
        assert!(data.start_load().is_none());
    });
    node(&tree, "data-loading");
    node(&tree, STATUS);
    settle_load(
        &mut rt,
        r#"[{"id":"s1","title":"One"},{"id":"s2","title":""}]"#,
    );
    let tree = rt.accessibility_json();
    node(&tree, "data-export-session-s1");
    node(&tree, "data-export-session-s2");
    node(&tree, ALL);
    assert_eq!(node(&tree, STATUS)["role"], "status");
    let tree = show(&mut rt, |data| data.list = List::Ready(vec![]));
    node(&tree, "data-empty");
    let tree = show(&mut rt, |data| data.list = List::Error);
    node(&tree, RETRY);
    assert!(find(&tree, "key", ALL).is_none());
}

#[test]
fn focus_parks_then_settles_displaced_only() {
    let mut rt = runtime();
    show(&mut rt, |data| {
        data.list = List::Ready(vec![Session {
            id: "s1".into(),
            title: "One".into(),
        }]);
    });
    rt.update(|state, tx| {
        tx.focus("data-export-session-s1", true);
        if state.settings.data.begin_export(Some("s1")) {
            tx.focus(STATUS, false);
        }
    });
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    rt.update(|state, tx| state.settings.data.finish_export(true, tx));
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some("data-export-session-s1"));
    // Export-all settles to its own button.
    rt.update(|state, tx| {
        assert!(state.settings.data.begin_export(None));
        tx.focus(STATUS, false);
    });
    // Apply the queued park before completion reads the current focus.
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    rt.update(|state, tx| state.settings.data.finish_export(false, tx));
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(ALL));
    // User focus elsewhere is never stolen.
    rt.update(|state, tx| {
        assert!(state.settings.data.begin_export(Some("s1")));
        tx.focus(STATUS, false);
    });
    rt.frame(0.);
    rt.update(|_, tx| {
        tx.focus(
            crate::settings_screen::heading_key(crate::app_router::SettingsSection::Data),
            true,
        );
    });
    rt.frame(0.);
    rt.update(|state, tx| state.settings.data.finish_export(true, tx));
    rt.frame(0.);
    assert_eq!(
        focused_key(&rt).as_deref(),
        Some(crate::settings_screen::heading_key(
            crate::app_router::SettingsSection::Data
        ))
    );
}

#[test]
fn exported_status_and_reload_only_on_full_success() {
    let mut rt = runtime();
    let tree = show(&mut rt, |data| {
        data.list = List::Ready(vec![Session {
            id: "s1".into(),
            title: "One".into(),
        }]);
        data.exported = Some(true);
    });
    assert_eq!(node(&tree, STATUS)["role"], "status");
    assert!(find(&tree, "key", "data-delete-reload").is_none());
    let tree = show(&mut rt, |data| data.exported = Some(false));
    assert_eq!(node(&tree, STATUS)["role"], "alert");
    assert!(find(&tree, "key", "data-delete-reload").is_none());
    let tree = show(&mut rt, |data| {
        data.exported = None;
        let (ticket, _) = data.deletion.begin(deletion::TOKEN).unwrap();
        data.deletion.finish(
            ticket,
            Ok(crate::bridge::FetchResponse {
                status: 200,
                body: FULL_OK.into(),
                retry_after: None,
            }),
        );
    });
    node(&tree, "data-delete-reload");
    let tree = show(&mut rt, |data| {
        let (ticket, _) = data.deletion.begin(deletion::TOKEN).unwrap();
        data.deletion.finish(ticket, Err("untrusted".into()));
    });
    assert!(find(&tree, "key", "data-delete-reload").is_none());
    assert_eq!(node(&tree, "data-delete-status")["role"], "alert");
    assert!(
        !node(&tree, "data-delete-status")["name"]
            .as_str()
            .unwrap()
            .contains("untrusted")
    );
}

#[test]
fn retry_parks_once_then_settles_to_heading() {
    let mut rt = runtime();
    // Error branch via a genuine Tx.
    rt.update(|state, tx| {
        let d = &mut state.settings.data;
        assert!(d.start_load().is_some());
        assert!(d.finish_load(d.visit, None, tx));
    });
    rt.frame(1. / 60.);
    node(&rt.accessibility_json(), RETRY);
    rt.update(retry);
    rt.frame(0.);
    let data = &rt.state.settings.data;
    assert!(data.retrying && matches!(data.list, List::Loading));
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    // Second press while loading is a no-op.
    rt.update(retry);
    rt.frame(0.);
    assert!(rt.state.settings.data.retrying);
    // Successful reload settles displaced focus to the section heading.
    settle_load(&mut rt, r#"[{"id":"s1","title":"One"}]"#);
    assert!(!rt.state.settings.data.retrying);
    assert_eq!(
        focused_key(&rt).as_deref(),
        Some(crate::settings_screen::heading_key(
            crate::app_router::SettingsSection::Data
        ))
    );
}

#[test]
fn stale_flight_after_reentry_neither_announces_nor_settles() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    show(&mut rt, |data| {
        data.list = List::Ready(vec![Session {
            id: "s1".into(),
            title: "One".into(),
        }]);
        assert!(data.begin_export(Some("s1")));
    });
    // Leave + reenter: lock preserved, visit stale. Reload replaces the list;
    // the preserved flight still disables every button with a busy invoker,
    // but the status region stays silent (no stale "preparing").
    let tree = show(&mut rt, |data| {
        data.leave();
        data.enter();
        data.list = List::Ready(vec![Session {
            id: "s1".into(),
            title: "One".into(),
        }]);
        assert!(data.export.is_some());
        assert!(data.active_export().is_none());
        assert!(!data.begin_export(None));
    });
    let preparing = crate::i18n::text(crate::i18n::key("settings.dataExportPreparing"));
    assert_ne!(node(&tree, STATUS)["name"], preparing);
    assert!(!tree.to_string().contains(preparing), "{tree}");
    let invoker = node(&tree, "data-export-session-s1");
    let states = invoker["states"].as_array().expect("button states");
    assert!(
        states.iter().any(|st| st.as_str() == Some("disabled")),
        "{invoker}"
    );
    assert!(
        states.iter().any(|st| st.as_str() == Some("busy")),
        "{invoker}"
    );
    // The stale completion releases the lock silently: no announcement, no settle.
    rt.update(|state, tx| {
        tx.focus(STATUS, false);
        state.settings.data.finish_export(true, tx);
    });
    rt.frame(0.);
    let data = &rt.state.settings.data;
    assert!(data.export.is_none());
    assert_eq!(data.exported, None);
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    // And the screen is usable again.
    let tree = show(&mut rt, |data| assert!(data.begin_export(Some("s1"))));
    node(&tree, "data-export-session-s1");
    assert!(tree.to_string().contains(preparing), "{tree}");
}

#[test]
fn retry_error_settles_to_retry_button() {
    let mut rt = runtime();
    rt.update(|state, tx| {
        let d = &mut state.settings.data;
        assert!(d.start_load().is_some());
        assert!(d.finish_load(d.visit, None, tx));
    });
    rt.frame(1. / 60.);
    rt.update(retry);
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    // Reload fails again: displaced focus settles to the retry button.
    rt.update(|state, tx| {
        let d = &mut state.settings.data;
        let _ = d.start_load();
        assert!(d.finish_load(d.visit, None, tx));
    });
    rt.frame(0.);
    let data = &rt.state.settings.data;
    assert!(!data.retrying && matches!(data.list, List::Error));
    assert_eq!(focused_key(&rt).as_deref(), Some(RETRY));
}

#[test]
fn started_flag_survives_stale_finish_and_rearms_once_per_visit() {
    let mut rt = runtime();
    let mut old_visit = 0;
    rt.update(|state, tx| {
        let d = &mut state.settings.data;
        assert!(d.start_load().is_some());
        assert!(d.start_load().is_none());
        old_visit = d.visit;
        d.leave();
        // Stale completion for the previous visit is rejected and must not
        // consume the new visit's arming.
        assert!(!d.finish_load(old_visit, Some(vec![]), tx));
        assert!(d.start_load().is_some());
        assert!(d.start_load().is_none());
        assert!(!d.finish_load(old_visit, Some(vec![]), tx));
        assert!(d.start_load().is_none());
        assert!(d.finish_load(d.visit, Some(vec![]), tx));
    });
    rt.frame(1. / 60.);
    assert!(matches!(rt.state.settings.data.list, List::Ready(_)));
}

#[test]
fn deletion_link_hrefs_and_labels() {
    let _locale = crate::i18n::locale_lock();
    assert_eq!(MEMORY_EXPORT_HREF, "/api/memory/export");
    assert_eq!(LIBRARY_HREF, "/library");
    let mut rt = runtime();
    let tree = show(&mut rt, |_| {});
    let memory = node(&tree, "data-delete-memory-link");
    assert_eq!(memory["role"], "link");
    assert_eq!(
        memory["name"],
        crate::i18n::text(crate::i18n::key("settings.dataDeleteMemoryLink"))
    );
    let library = node(&tree, "data-delete-artifacts-link");
    assert_eq!(library["role"], "link");
    assert_eq!(
        library["name"],
        crate::i18n::text(crate::i18n::key("settings.dataDeleteArtifactsLink"))
    );
}
