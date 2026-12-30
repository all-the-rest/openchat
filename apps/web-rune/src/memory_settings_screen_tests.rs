use super::*;
use rune::{Env, Runtime};

#[test]
fn only_boolean_settings_and_structured_unsupported_errors_are_accepted() {
    for shared in [true, false] {
        assert_eq!(
            memory_from(200, &format!(r#"{{"sharedMemory":{shared}}}"#)),
            MemoryOutcome::Ready(shared)
        );
    }
    for body in [
        "invalid",
        "null",
        "[]",
        "{}",
        r#"{"sharedMemory":"true"}"#,
        r#"{"error":{"code":"unsupported"}}"#,
    ] {
        assert_eq!(memory_from(200, body), MemoryOutcome::Error);
    }
    assert_eq!(memory_from(501, ""), MemoryOutcome::Unsupported);
    assert_eq!(
        memory_from(500, r#"{"error":{"code":"unsupported"}}"#),
        MemoryOutcome::Unsupported
    );
    assert_eq!(
        memory_from(500, r#"{"error":{"message":"unsupported"}}"#),
        MemoryOutcome::Error
    );
    assert_eq!(memory_from(500, "failed"), MemoryOutcome::Error);
}

#[test]
fn entering_agents_resets_memory_and_invalidates_old_responses() {
    let mut app = AppState::from_url("/settings/agents");
    let s = &mut app.settings.agents.memory;
    let old = s.request;
    s.status = MemoryStatus::Ready;
    s.shared = false;
    s.save_failed = true;
    s.announcement = "old".into();
    app.apply_url("/settings");
    app.apply_url("/settings/agents");
    let s = &mut app.settings.agents.memory;
    assert_eq!(s.request, old + 1);
    assert!(!s.finish_load(old, MemoryOutcome::Ready(false)));
    assert_eq!(s.status, MemoryStatus::Loading);
    assert!(s.shared && s.pending_save.is_none() && !s.save_failed && s.announcement.is_empty());
    assert!(s.finish_load(s.request, MemoryOutcome::Ready(false)));
    assert_eq!(s.toggle(true), Some(true));
    assert!(!s.finish_save(old, Some(true)));
    assert!(s.pending_save.is_some() && !s.shared && s.announcement.is_empty());
}

fn check_reentry(visits: u16, success: bool, leave: bool) {
    let mut app = AppState::from_url("/settings/agents");
    let s = &mut app.settings.agents.memory;
    assert!(s.finish_load(s.request, MemoryOutcome::Ready(true)));
    assert_eq!(s.toggle(false), Some(false));
    let put = s.request;
    for _ in 0..visits {
        app.apply_url("/settings");
        app.apply_url("/settings/agents");
        assert!(!claim_load(&app));
        let s = &mut app.settings.agents.memory;
        assert_eq!(s.status, MemoryStatus::Loading);
        assert_eq!(s.toggle(true), None);
        assert!(!s.finish_save(put - 1, None));
    }
    if leave {
        app.apply_url("/settings");
    }
    let s = &mut app.settings.agents.memory;
    assert!(s.finish_save(put, success.then_some(false)));
    assert!(!s.finish_save(put, None));
    if leave {
        assert!(!claim_load(&app));
        app.apply_url("/settings/agents");
    }
    assert!(claim_load(&app));
    assert!(!claim_load(&app));
    let s = &mut app.settings.agents.memory;
    assert!(!s.save_failed && s.announcement.is_empty());
    assert!(s.finish_load(s.request, MemoryOutcome::Ready(!success)));
    assert_eq!(s.shared, !success);
    assert_eq!(s.toggle(success), Some(success));
}

#[test]
fn reload_waits_for_previous_save_and_only_runs_on_agents() {
    for success in [true, false] {
        check_reentry(1, success, false);
        check_reentry(3, success, false);
        check_reentry(0, success, true);
        check_reentry(2, success, true);
    }
}

#[tear_pbt::test]
fn only_latest_visit_can_load_after_save() {
    use tear_pbt::prelude::*;
    property(gens::u16_range(0..=63), |_cx, case| {
        check_reentry(1 + case / 4, case & 1 != 0, case & 2 != 0);
    })
    .id("only_latest_visit_can_load_after_save")
    .check();
}

#[test]
fn toggle_is_serial_and_uses_only_the_stored_value() {
    let _locale = crate::i18n::locale_lock();
    let mut s = MemoryState::default();
    for status in [
        MemoryStatus::Loading,
        MemoryStatus::Error,
        MemoryStatus::Unsupported,
    ] {
        s.status = status;
        assert_eq!(s.toggle(false), None);
        assert!(s.pending_save.is_none());
    }
    assert!(s.finish_load(s.request, MemoryOutcome::Ready(true)));
    assert_eq!(s.toggle(false), Some(false));
    let request = s.request;
    assert_eq!(s.toggle(true), None);
    assert!(s.pending_save.is_some() && s.shared);
    assert!(s.finish_save(request, Some(true)));
    assert!(s.shared && s.pending_save.is_none() && !s.save_failed);
    assert_eq!(s.announcement, t("settings.memorySaved"));
    assert_eq!(s.toggle(false), Some(false));
    assert!(s.announcement.is_empty());
    assert!(s.finish_save(s.request, None));
    assert!(s.shared && s.save_failed && s.pending_save.is_none() && s.announcement.is_empty());
    assert_eq!(s.toggle(false), Some(false));
    assert!(!s.save_failed);
    assert!(s.finish_save(s.request, Some(false)));
    assert!(!s.shared);
}

fn runtime() -> Runtime<AppState> {
    let size = (1280., 2400.);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, crate::app::view)
        .with_state(AppState::from_url("/settings/agents"))
        .headless_runtime(size, Env::new(false, 1.));
    rt.frame(0.);
    rt
}

fn find<'a>(tree: &'a Value, field: &str, value: &str) -> Option<&'a Value> {
    if tree.get(field).and_then(Value::as_str) == Some(value) {
        return Some(tree);
    }
    tree.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| find(child, field, value))
}

fn node<'a>(tree: &'a Value, key: &str) -> &'a Value {
    find(tree, "key", key).unwrap_or_else(|| panic!("missing {key}"))
}

fn tree(rt: &mut Runtime<AppState>) -> Value {
    rt.frame(1. / 60.);
    let v = rt.accessibility_json();
    assert_eq!(node(&v, STATUS)["role"], "status");
    assert_eq!(node(&v, ARCHIVE)["name"], t("settings.memoryArchiveLink"));
    assert_eq!(node(&v, ARCHIVE)["role"], "link");
    for key in ["settings.memoryHeading", "settings.memoryDescription"] {
        assert!(find(&v, "name", t(key)).is_some(), "{key}");
    }
    let ready = rt.state.settings.agents.memory.status == MemoryStatus::Ready;
    assert_eq!(
        find(&v, "name", t("settings.memorySharedHint")).is_some(),
        ready
    );
    assert_eq!(find(&v, "key", SHARED).is_some(), ready);
    v
}

#[test]
fn load_states_and_retry_keep_the_status_target_and_archive() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    assert_eq!(
        node(&tree(&mut rt), "memory-loading")["name"],
        t("settings.loading")
    );
    rt.update(|app, _| {
        let s = &mut app.settings.agents.memory;
        assert!(s.finish_load(s.request, MemoryOutcome::Unsupported));
    });
    assert_eq!(
        node(&tree(&mut rt), UNSUPPORTED)["name"],
        t("settings.memoryUnsupported")
    );
    rt.update(|app, _| {
        let s = &mut app.settings.agents.memory;
        s.enter();
        assert!(s.finish_load(s.request, MemoryOutcome::Error));
    });
    let error = tree(&mut rt);
    assert_eq!(node(&error, "memory-load-failed")["role"], "alert");
    assert_eq!(
        node(&error, "memory-load-failed")["name"],
        t("settings.memoryLoadFailed")
    );
    assert_eq!(node(&error, RETRY)["name"], t("approvals.retry"));
    let old = rt.state.settings.agents.memory.request;
    let _ = rt.accessibility_action(RETRY, rune::a11y::Action::Click, None);
    assert!(find(&tree(&mut rt), "key", "memory-loading").is_some());
    assert!(rt.state.settings.agents.memory.request > old);
    assert!(
        rt.elements()
            .into_iter()
            .any(|e| e.key.as_deref() == Some(STATUS) && e.focused)
    );
}

fn switch_state(tree: &Value, flag: &str) -> bool {
    node(tree, SHARED)
        .get("states")
        .and_then(Value::as_array)
        .is_some_and(|states| states.iter().any(|s| s.as_str() == Some(flag)))
}

#[test]
fn switch_stays_checked_until_save_and_reports_errors() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    rt.update(|app, _| {
        let s = &mut app.settings.agents.memory;
        assert!(s.finish_load(s.request, MemoryOutcome::Ready(true)));
    });
    let ready = tree(&mut rt);
    assert_eq!(node(&ready, SHARED)["role"], "switch");
    assert_eq!(
        node(&ready, SHARED)["name"],
        t("settings.memorySharedLabel")
    );
    assert!(switch_state(&ready, "checked"));
    assert!(!switch_state(&ready, "disabled"));
    assert!(find(&ready, "key", "memory-save-failed").is_none());
    rt.click(SHARED);
    let busy = tree(&mut rt);
    assert!(switch_state(&busy, "checked") && switch_state(&busy, "disabled"));
    rt.update(|app, _| {
        let s = &mut app.settings.agents.memory;
        assert!(s.finish_save(s.request, None));
    });
    let failed = tree(&mut rt);
    assert_eq!(node(&failed, "memory-save-failed")["role"], "alert");
    assert_eq!(
        node(&failed, "memory-save-failed")["name"],
        t("settings.memorySaveFailed")
    );
    assert!(switch_state(&failed, "checked") && !switch_state(&failed, "disabled"));
    rt.click(SHARED);
    assert!(find(&tree(&mut rt), "key", "memory-save-failed").is_none());
    rt.update(|app, _| {
        let s = &mut app.settings.agents.memory;
        assert!(s.finish_save(s.request, Some(false)));
    });
    let saved = tree(&mut rt);
    assert!(!switch_state(&saved, "checked") && !switch_state(&saved, "disabled"));
    assert_eq!(node(&saved, STATUS)["name"], t("settings.memorySaved"));
}
