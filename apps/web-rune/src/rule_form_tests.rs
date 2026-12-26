use super::*;
use rune::{Env, Runtime};

const SIZE: (f32, f32) = (390.0, 760.0);
const DT: f64 = 1.0 / 60.0;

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
        r#"{"tool":"gh","mode":"auto","editing":true,"fieldErrorField":"tool","fieldErrorKey":"settings.ruleToolRequired","retryAfter":9}"#,
    )
    .unwrap();
    assert_eq!(parsed.tool, "gh");
    assert_eq!(parsed.mode, "auto");
    assert!(parsed.editing);
    assert_eq!(parsed.field_error_key, "settings.ruleToolRequired");
    assert_eq!(parsed.retry_after, 9);
    // An unknown or absent mode falls back to ask; the rest is empty.
    assert_eq!(parse_props(r#"{"mode":"bogus"}"#).unwrap().mode, "ask");
    assert_eq!(
        parse_props("{}").unwrap(),
        RuleFormProps { mode: "ask".into(), ..RuleFormProps::default() }
    );
    assert!(parse_props("[]").is_err());
}

#[test]
fn the_form_contract_is_rendered() {
    let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || RuleFormState::from_props(RuleFormProps { editing: true, ..Default::default() }),
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    for key in [
        "rule-form",
        "rule-tool",
        "rule-server",
        "rule-resource",
        "rule-mode-ask",
        "rule-mode-auto",
        "rule-mode-explicit-only",
        "rule-mode-handoff",
        "rule-note",
        "rule-save",
        "rule-cancel-edit",
    ] {
        assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
    }
}

#[test]
fn save_reports_the_whole_draft() {
    let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            RuleFormState::from_props(RuleFormProps {
                tool: "gh".into(),
                server: "github".into(),
                resource: "issue".into(),
                mode: "ask".into(),
                ..Default::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("rule-mode-auto");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("mode".into(), "auto".into())));
    rt.click("rule-save");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("save".into(), "github · gh · issue".into())));
    assert_eq!(rt.state.mode, "auto");
}

#[test]
fn a_host_draft_reset_reseeds_the_form() {
    let mut state = RuleFormState::from_props(RuleFormProps {
        tool: "gh".into(),
        mode: "ask".into(),
        ..Default::default()
    });
    state.mode = "auto".into();
    // A new revision arrives with the reset draft (e.g. after a save).
    state.reseed(&RuleFormProps {
        mode: "ask".into(),
        revision: 1,
        ..Default::default()
    });
    assert_eq!(state.tool.text, "");
    assert_eq!(state.mode, "ask");
    assert_eq!(state.seeded, 1);
}

#[test]
fn cancel_is_only_offered_while_editing() {
    let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || RuleFormState::from_props(RuleFormProps::default()),
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    assert!(by_key(&rt.accessibility_json(), "rule-cancel-edit").is_none());

    let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || RuleFormState::from_props(RuleFormProps { editing: true, ..Default::default() }),
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("rule-cancel-edit");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("cancel".into(), String::new())));
}

#[test]
fn a_busy_form_ignores_presses() {
    let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || RuleFormState::from_props(RuleFormProps { busy: true, ..Default::default() }),
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("rule-save");
    rt.frame(DT);
    assert_eq!(rt.state.last, None);
}

#[test]
fn the_field_error_and_save_failure_are_rendered() {
    let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            RuleFormState::from_props(RuleFormProps {
                field_error_field: "tool".into(),
                field_error_key: "settings.ruleToolRequired".into(),
                save_failed: true,
                retry_after: 5,
                ..Default::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    assert!(by_key(&tree, "rule-field-error").is_some());
    assert!(by_key(&tree, "rule-save-failed").is_some());
}
