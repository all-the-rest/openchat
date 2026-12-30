use super::*;
use RulesOutcome::*;
use rune::{Env, Runtime};
use tear_pbt::prelude::*;

fn rule(id: &str) -> Rule {
    Rule {
        id: id.into(),
        draft: Draft {
            tool: "read".into(),
            mode: Mode::Auto,
            ..Draft::default()
        },
    }
}
fn ready() -> RulesState {
    let mut s = RulesState::default();
    s.finish_read(0, Loaded(vec![rule("a/ä?"), rule("b")]));
    s
}
#[test]
fn invalid_then_create_and_failed_refresh() {
    let mut s = ready();
    assert!(s.begin(None).is_none());
    assert_eq!(s.error.unwrap().field, Field::Tool);
    s.editor = form::Editor::from(&rule("new").draft);
    let (action, req) = s.begin(None).unwrap();
    assert_eq!(req.url, URL);
    assert_eq!(req.method, "POST");
    assert!(s.busy() && s.begin(None).is_none());
    s.finish_write(s.generation, true, action, 201, None);
    assert!(s.busy() && s.needs_read());
    assert_eq!(s.editor.draft(), Draft::default());
    assert_eq!(s.finish_read(s.generation, Error).as_deref(), Some(TOOL));
    assert!(s.saved_stale && !s.busy() && !s.load_failed);
    assert_eq!(s.rows.unwrap().len(), 2);
}
#[test]
fn patch_and_delete_failures_keep_the_edit_and_confirm() {
    let mut s = ready();
    let id = "a/ä?";
    s.edit(id);
    let (action, req) = s.begin(None).unwrap();
    assert_eq!(req.method, "PATCH");
    assert_eq!(req.url, "/api/rules/a%2F%C3%A4%3F");
    assert!(req.body.unwrap().contains("\"note\":null"));
    s.finish_write(s.generation, true, action, 429, None);
    assert!(s.save_failed && s.retry_after == Some(60));
    assert_eq!(s.editor.draft(), rule(id).draft);
    assert!(s.begin(Some(id)).is_none());
    s.confirming = Some(id.into());
    let (action, delete) = s.begin(Some(id)).unwrap();
    assert_eq!(delete.method, "DELETE");
    assert_eq!(delete.url, req.url);
    assert_eq!(delete.body.as_deref(), Some("{}"));
    assert_eq!(
        s.finish_write(s.generation, true, action, 429, Some(12))
            .as_deref(),
        Some("rule-delete-cancel:a/ä?")
    );
    assert!(s.delete_failed && s.retry_after == Some(12));
    assert_eq!(s.confirming.as_deref(), Some(id));
    let (action, _) = s.begin(Some(id)).unwrap();
    s.finish_write(s.generation, true, action, 200, None);
    assert!(s.editing.is_none() && s.confirming.is_none());
    assert_eq!(
        s.finish_read(s.generation, Loaded(vec![rule("b")]))
            .as_deref(),
        Some("rule-delete:b")
    );
}
#[test]
fn old_read_and_off_route_write_cannot_repopulate_editor() {
    let mut s = ready();
    s.edit("b");
    let (action, _) = s.begin(None).unwrap();
    s.finish_write(s.generation, false, action, 429, None);
    s.enter();
    s.finish_read(0, Unsupported);
    assert!(!s.unsupported && s.needs_read() && !s.save_failed);
    s.finish_read(s.generation, Unsupported);
    assert!(s.unsupported && !s.needs_read());
}
#[test]
fn unsupported_retry_clears_load_failure_and_settles_heading() {
    let mut s = RulesState::default();
    s.finish_read(0, Error);
    assert!(s.load_failed);
    s.retrying = true;
    assert_eq!(
        s.finish_read(s.generation, Unsupported).as_deref(),
        Some(HEADING)
    );
    assert!(s.unsupported && !s.load_failed && !s.retrying && !s.needs_read());
}

#[tear_pbt::test]
fn reentry_waits_for_the_write_then_loads_once() {
    property(gens::usize_range(1..=24), |_cx, n| {
        let mut s = ready();
        s.edit("b");
        let (action, _) = s.begin(None).unwrap();
        let token = s.generation;
        for _ in 0..n {
            s.enter();
            prop_assert!(!s.needs_read());
            prop_assert!(s.editing.is_none());
        }
        s.finish_write(
            token,
            true,
            action,
            if n % 2 == 0 { 200 } else { 429 },
            None,
        );
        prop_assert!(s.needs_read());
        prop_assert!(!s.save_failed && !s.busy());
        s.finish_read(token, Unsupported);
        prop_assert!(s.needs_read());
        s.finish_read(s.generation, Loaded(vec![]));
        prop_assert!(!s.needs_read());
    })
    .example(1)
    .id("reentry_waits_for_the_write_then_loads_once")
    .check();
}
#[test]
fn settle_preserves_focus_moved_away_from_status() {
    let mut state = AppState::from_url("/settings/agents");
    state.settings.agents.rules = ready();
    let mut rt = Runtime::new(state, view, (600., 1600.), Env::new(false, 1.));
    rt.frame(0.);
    rt.update(|_, tx| tx.focus(STATUS, false));
    rt.frame(0.);
    rt.update(|_, tx| settle(tx, Some(HEADING.into())));
    rt.frame(0.);
    rt.update(|_, tx| settle(tx, Some(TOOL.into())));
    rt.frame(0.);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some(HEADING))
    );
}
