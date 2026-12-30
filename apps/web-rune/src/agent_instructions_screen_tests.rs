use super::*;
use agents_screen::{AgentsState, agents_from};
use rune::{Env, Runtime};
const LIST: &str = r#"[{"id":"a","name":"Alpha"},{"id":"b","name":"Beta"}]"#;
#[test]
fn wire_format() {
    for value in ["", "one\n\"two\"😀"] {
        assert_eq!(
            instructions_from(200, &payload(value)),
            Loaded(value.into())
        );
    }
    for body in [
        "bad",
        "[]",
        "null",
        "{}",
        r#"{"instructions":false}"#,
        r#"{"error":{"code":"unsupported"}}"#,
    ] {
        assert_eq!(instructions_from(200, body), Error);
    }
    assert_eq!(instructions_from(501, ""), Unsupported);
    assert_eq!(
        instructions_from(403, r#"{"error":{"code":"unsupported"}}"#),
        Unsupported
    );
    assert_eq!(
        instructions_from(500, r#"{"error":{"message":"unsupported"}}"#),
        Error
    );
    assert_eq!(
        endpoint("a/ß ?#%!'()"),
        "/api/agents/a%2F%C3%9F%20%3F%23%25!'()/instructions"
    );
}
#[test]
fn catalogue_selection_and_visit_reset() {
    let mut p = AgentsState::default();
    assert!(!p.finish(1, agents_from(200, LIST)));
    assert!(p.instructions.agent_id.is_empty());
    assert!(p.finish(0, agents_from(200, LIST)));
    assert_eq!(p.instructions.agent_id, "a");
    assert!(p.instructions.select_agent("b"));
    assert!(p.finish(0, agents_from(200, LIST)));
    assert_eq!(p.instructions.agent_id, "b");
    let s = &mut p.instructions;
    s.apply("old".into());
    s.set_draft("new".into());
    assert!(s.save());
    let old = s.request;
    assert!(!s.select_agent("a"));
    assert_eq!(s.request, old);
    p.enter();
    let s = &mut p.instructions;
    assert_eq!(s.request, old + 1);
    assert!(s.agent_id.is_empty() && s.loaded.is_none() && s.draft.is_empty() && !s.busy);
    assert!(!s.finish_load(old, Loaded("wrong".into())));
    assert!(!s.finish_put(old, false, 429, None));
    assert!(!s.finish_reread(old, Error));
}
fn loaded() -> InstructionsState {
    let mut s = InstructionsState::default();
    s.select_agent("a");
    assert!(s.finish_load(s.request, Loaded("old".into())));
    s
}
#[test]
fn save_guards_and_sanitized_reread() {
    let mut s = loaded();
    assert!(!s.save());
    s.set_draft("😀".repeat(MAX + 1));
    assert!(!s.save());
    s.set_draft("😀".repeat(MAX));
    assert!(!s.over_limit());
    s.agent_id.clear();
    assert!(!s.save());
    s.agent_id = "a".into();
    assert!(s.save());
    let r = s.request;
    assert!(!s.save());
    assert!(!s.finish_put(r - 1, false, 429, None));
    assert!(s.finish_put(r, true, 200, None));
    assert!(s.busy && !s.pending_text_focus);
    assert!(!s.finish_reread(r - 1, Error));
    assert!(s.finish_reread(r, Loaded("clean".into())));
    assert!(s.saved && !s.busy && s.pending_text_focus && !s.dirty());
    assert_eq!(s.edit.text, "clean");
    assert_eq!(s.draft, "clean");
    s.set_draft("another".into());
    assert!(!s.saved);
}
#[test]
fn failed_write_cancel_and_stale_reread_are_distinct() {
    for (status, header, seconds) in [
        (429, None, Some(60)),
        (429, Some(17), Some(17)),
        (429, Some(0), Some(0)),
        (500, Some(17), None),
    ] {
        let mut s = loaded();
        s.set_draft("typed".into());
        assert!(s.save());
        assert!(s.finish_put(s.request, false, status, header));
        assert!(s.save_failed && !s.busy && !s.pending_text_focus);
        assert_eq!(s.retry_after, seconds);
        assert_eq!(s.draft, "typed");
        s.cancel();
        assert!(s.pending_text_focus && !s.save_failed && s.retry_after.is_none());
        assert_eq!(s.draft, "old");
        assert_eq!(s.edit.text, "old");
    }
    for result in [Unsupported, Error] {
        let mut s = loaded();
        s.set_draft("typed".into());
        assert!(s.save());
        assert!(s.finish_put(s.request, true, 204, None));
        assert!(s.finish_reread(s.request, result));
        assert!(s.saved_stale && !s.busy && !s.save_failed && s.pending_text_focus);
        assert_eq!(s.loaded.as_deref(), Some("old"));
        assert_eq!(s.draft, "typed");
        s.cancel();
        assert!(s.saved_stale);
        s.set_draft("next".into());
        assert!(!s.saved_stale);
    }
}
#[test]
fn switch_and_retry_reset_state_and_reject_late_load() {
    let mut s = loaded();
    s.set_draft("typed".into());
    s.save();
    s.finish_put(s.request, false, 429, None);
    let old = s.request;
    assert!(!s.select_agent("a"));
    assert!(s.select_agent("b"));
    assert!(s.loaded.is_none() && s.draft.is_empty() && !s.save_failed && s.retry_after.is_none());
    assert!(!s.finish_load(old, Unsupported));
    assert!(s.finish_load(s.request, Error));
    assert!(s.load_failed);
    s.begin_load();
    assert!(s.retry_in_flight && !s.load_failed);
    assert!(s.finish_load(s.request, Unsupported));
    assert!(!s.retry_in_flight && s.unsupported);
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
fn trigger<'a>(tree: &'a Value) -> &'a Value {
    // The keyed press wrapper is separate from the combo-box semantic node.
    fn found<'a>(node: &'a Value) -> Option<&'a Value> {
        if node.get("role").and_then(Value::as_str) == Some("combo-box") {
            return Some(node);
        }
        node.get("children")?
            .as_array()?
            .iter()
            .find_map(found)
    }
    found(tree).expect("missing combo-box trigger")
}
fn text_focused(rt: &mut Runtime<AppState>) -> bool {
    let tree = rt.accessibility_json();
    let editor = find(&node(&tree, TEXT), "key", "input").expect("instructions editor");
    editor.get("states").and_then(Value::as_array).is_some_and(|states| {
        states.iter().any(|state| state.as_str() == Some("focused"))
    })
}
fn disabled(tree: &Value, key: &str) -> bool {
    node(tree, key)
        .get("states")
        .and_then(Value::as_array)
        .is_some_and(|states| states.iter().any(|s| s.as_str() == Some("disabled")))
}
fn runtime() -> Runtime<AppState> {
    let mut state = AppState::from_url("/settings/agents");
    state.settings.agents = AgentsState::default();
    Runtime::new(state, view, (600., 1600.), Env::new(false, 1.))
}
fn show(rt: &mut Runtime<AppState>, change: impl FnOnce(&mut AgentsState)) -> Value {
    rt.update(|state, _| change(&mut state.settings.agents));
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    assert_eq!(node(&tree, STATUS)["role"], "status");
    let p = &rt.state.settings.agents;
    assert_eq!(
        find(&tree, "key", "instructions-agent-trigger").is_some(),
        p.status == AgentsStatus::Ready && !p.agents.is_empty()
    );
    tree
}
#[test]
fn load_branches_and_catalogue_options() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    let v = show(&mut rt, |_| {});
    assert_eq!(node(&v, HEADING)["name"], heading("").as_str());
    assert!(heading("").contains('…'));
    let v = show(&mut rt, |p| {
        p.finish(0, None);
    });
    node(&v, RETRY);
    assert_eq!(
        find(&v, "name", t("settings.instructionsLoadFailed")).unwrap()["role"],
        "alert"
    );
    let v = show(&mut rt, |p| {
        p.finish(0, Some(vec![]));
    });
    node(&v, "instructions-no-agents");
    let v = show(&mut rt, |p| {
        p.finish(0, agents_from(200, LIST));
    });
    assert_eq!(node(&v, HEADING)["name"], heading("a").as_str());
    let combo_trigger = trigger(&v);
    assert_eq!(combo_trigger["role"], "combo-box");
    assert_eq!(combo_trigger["value"], "Alpha");
    assert!(find(&v, "name", t("settings.loading")).is_some());
    let v = show(&mut rt, |p| {
        p.instructions.finish_load(0, Error);
    });
    node(&v, RETRY);
    let v = show(&mut rt, |p| {
        let s = &mut p.instructions;
        s.select_agent("b");
        s.finish_load(s.request, Unsupported);
    });
    node(&v, "instructions-unsupported");
    assert_eq!(trigger(&v)["value"], "Beta");
    assert!(find(&v, "key", TEXT).is_none());
}
#[test]
fn editor_value_counts_actions_and_feedback() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    let v = show(&mut rt, |p| {
        p.finish(0, agents_from(200, LIST));
        p.instructions = loaded();
    });
    assert_eq!(node(node(&v, TEXT), "input")["value"], "old");
    assert!(disabled(&v, SAVE) && disabled(&v, CANCEL));
    let v = show(&mut rt, |p| p.instructions.set_draft("😀".into()));
    assert_eq!(node(&v, "instructions-count")["name"], "1 / 8000");
    assert!(!disabled(&v, SAVE) && !disabled(&v, CANCEL));
    let v = show(&mut rt, |p| p.instructions.set_draft("😀".repeat(MAX + 1)));
    assert!(disabled(&v, SAVE) && !disabled(&v, CANCEL));
    assert_eq!(
        node(node(&v, TEXT), "error")["name"],
        t("settings.instructionsTooLong")
    );
    for (key, role) in [
        ("settings.instructionsSaved", "status"),
        ("settings.instructionsSavedStale", "status"),
        ("settings.instructionsFailed", "alert"),
    ] {
        let v = show(&mut rt, |p| {
            let s = &mut p.instructions;
            *s = loaded();
            s.saved = key == "settings.instructionsSaved";
            s.saved_stale = key == "settings.instructionsSavedStale";
            s.save_failed = role == "alert";
        });
        assert_eq!(find(&v, "name", t(key)).unwrap()["role"], role);
    }
}
#[test]
fn displaced_focus_only() {
    let mut rt = runtime();
    show(&mut rt, |p| {
        p.finish(0, agents_from(200, LIST));
        p.instructions = loaded();
    });
    rt.update(|_, tx| tx.focus(STATUS, false));
    rt.frame(0.);
    rt.update(|_, tx| settle_retry(tx, false));
    rt.frame(0.);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some(HEADING))
    );
    rt.update(|state, tx| {
        let s = &mut state.settings.agents.instructions;
        s.cancel();
        s.settle_text(tx);
        assert!(!s.pending_text_focus);
        settle_retry(tx, true);
    });
    rt.frame(0.);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some(HEADING))
    );
}

#[test]
fn retry_parks_then_restores_retry_and_cancel_returns_to_text() {
    let mut rt = runtime();
    show(&mut rt, |p| {
        p.finish(0, agents_from(200, LIST));
        p.instructions.finish_load(0, Error);
    });
    rt.update(retry);
    rt.frame(0.);
    assert!(rt.state.settings.agents.instructions.retry_in_flight);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some(STATUS))
    );
    rt.update(|state, tx| {
        let s = &mut state.settings.agents.instructions;
        assert!(s.finish_load(s.request, Error));
        settle_retry(tx, s.load_failed);
    });
    rt.frame(0.);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some(RETRY))
    );
    show(&mut rt, |p| {
        p.instructions = loaded();
        p.instructions.set_draft("typed".into());
    });
    rt.update(|_, tx| tx.focus(CANCEL, false));
    rt.frame(0.);
    rt.update(|state, tx| {
        let s = &mut state.settings.agents.instructions;
        s.cancel();
        s.settle_text(tx);
    });
    rt.frame(0.);
    assert!(text_focused(&mut rt), "inner textarea editor should be focused");
}
