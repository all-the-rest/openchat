use super::*;
use rune::{Env, Runtime};

const SIZE: (f32, f32) = (390.0, 760.0);
const DT: f64 = 1.0 / 60.0;

fn ready_state() -> RulesState {
    RulesState::from_props(RulesProps {
        loaded: true,
        rules: vec![Rule {
            id: "r1".into(),
            summary: "github · create_issue".into(),
            mode: "ask".into(),
            note: String::new(),
        }],
        ..RulesProps::default()
    })
}

fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    if node.get("key").and_then(Value::as_str) == Some(key) {
        return Some(node);
    }
    node.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| by_key(child, key))
}

#[test]
fn props_parse_with_defaults() {
    let parsed = parse_props(
        r#"{"loaded":true,"rules":[{"id":"a","summary":"s","mode":"auto","note":"n"}],"confirmDeleteId":"a","deleteFailed":true,"retryAfter":5}"#,
    )
    .unwrap();
    assert!(parsed.loaded);
    assert_eq!(parsed.rules.len(), 1);
    assert_eq!(parsed.rules[0].mode, "auto");
    assert_eq!(parsed.confirm_delete_id, "a");
    assert!(parsed.delete_failed);
    assert_eq!(parsed.retry_after, 5);
    assert_eq!(parse_props("{}").unwrap(), RulesProps::default());
    assert!(parse_props("[]").is_err());
}

#[test]
fn view_renders_the_list_contract() {
    let mut rt: Runtime<RulesState> =
        rune::App::new(rune::AppSpec::new("OpenChat", SIZE, ready_state, view))
            .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    for key in ["rules-editor", "rules-status", "rule-row-r1", "rule-request-delete"] {
        assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
    }
}

#[test]
fn the_confirm_state_offers_both_actions() {
    let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            RulesState::from_props(RulesProps {
                loaded: true,
                rules: vec![Rule {
                    id: "r1".into(),
                    summary: "s".into(),
                    ..Rule::default()
                }],
                confirm_delete_id: "r1".into(),
                ..RulesProps::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    assert!(by_key(&tree, "rule-delete-confirm-button").is_some());
    assert!(by_key(&tree, "rule-delete-cancel").is_some());
}

#[test]
fn delete_intents_report_the_row() {
    let mut rt: Runtime<RulesState> =
        rune::App::new(rune::AppSpec::new("OpenChat", SIZE, ready_state, view))
            .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("rule-request-delete");
    rt.frame(DT);
    assert_eq!(
        rt.state.last,
        Some(("request-delete".into(), "r1".into()))
    );
}

#[test]
fn failed_load_offers_retry() {
    let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            RulesState::from_props(RulesProps {
                load_failed: true,
                ..RulesProps::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("rules-retry");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("retry".into(), String::new())));
}

#[test]
fn confirm_and_cancel_report_the_row() {
    let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            RulesState::from_props(RulesProps {
                loaded: true,
                rules: vec![Rule {
                    id: "r1".into(),
                    summary: "s".into(),
                    ..Rule::default()
                }],
                confirm_delete_id: "r1".into(),
                ..RulesProps::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("rule-delete-confirm-button");
    rt.frame(DT);
    assert_eq!(
        rt.state.last,
        Some(("confirm-delete".into(), "r1".into()))
    );
    rt.click("rule-delete-cancel");
    rt.frame(DT);
    assert_eq!(
        rt.state.last,
        Some(("cancel-delete".into(), "r1".into()))
    );
}

#[test]
fn unsupported_empty_and_failed_notes_are_rendered() {
    let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            RulesState::from_props(RulesProps {
                unsupported: true,
                ..RulesProps::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    assert!(by_key(&rt.accessibility_json(), "rules-unsupported").is_some());

    let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            RulesState::from_props(RulesProps {
                loaded: true,
                ..RulesProps::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    assert!(by_key(&rt.accessibility_json(), "rules-empty").is_some());

    let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            RulesState::from_props(RulesProps {
                loaded: true,
                delete_failed: true,
                retry_after: 5,
                saved_stale: true,
                ..RulesProps::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    assert!(by_key(&tree, "rules-delete-failed").is_some());
    assert!(by_key(&tree, "rules-saved-stale").is_some());
}

#[test]
fn a_busy_row_ignores_presses() {
    let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            RulesState::from_props(RulesProps {
                loaded: true,
                rules: vec![Rule {
                    id: "r1".into(),
                    summary: "s".into(),
                    ..Rule::default()
                }],
                busy: true,
                ..RulesProps::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("rule-request-delete");
    rt.frame(DT);
    assert_eq!(rt.state.last, None);
}
