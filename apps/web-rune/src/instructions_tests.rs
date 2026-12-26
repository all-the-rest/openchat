use super::*;
use rune::{Env, Runtime};

const SIZE: (f32, f32) = (390.0, 760.0);
const DT: f64 = 1.0 / 60.0;

fn ready_state() -> InstructionsState {
    InstructionsState::from_props(InstructionsProps {
        agents: vec![Agent {
            id: "build".into(),
            name: "Build".into(),
        }],
        agent_id: "build".into(),
        loaded: Some("hello".into()),
        max_chars: 8000,
        ..InstructionsProps::default()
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
        r#"{"agents":[{"id":"a","name":"A"}],"agentId":"a","loaded":"text","saveFailed":true,"retryAfter":30,"maxChars":8000}"#,
    )
    .unwrap();
    assert_eq!(parsed.agents.len(), 1);
    assert_eq!(parsed.agents[0].name, "A");
    assert_eq!(parsed.agent_id, "a");
    assert_eq!(parsed.loaded.as_deref(), Some("text"));
    assert!(parsed.save_failed);
    assert_eq!(parsed.retry_after, 30);
    assert_eq!(parsed.max_chars, 8000);
    // A missing name falls back to the id.
    let fallback = parse_props(r#"{"agents":[{"id":"x"}]}"#).unwrap();
    assert_eq!(fallback.agents[0].name, "x");
    assert_eq!(parse_props("{}").unwrap(), InstructionsProps::default());
    assert!(parse_props("[]").is_err());
}

#[test]
fn view_renders_the_editor_contract() {
    let mut rt: Runtime<InstructionsState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        ready_state,
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    for key in [
        "instructions-heading",
        "instructions-status",
        "instructions-agent-build",
        "instructions-text",
        "instructions-count",
        "instructions-save",
        "instructions-cancel",
    ] {
        assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
    }
}

#[test]
fn save_needs_a_dirty_draft_and_cancel_reverts() {
    let state = || InstructionsState::from_props(InstructionsProps {
        agents: vec![Agent {
            id: "build".into(),
            name: "Build".into(),
        }],
        agent_id: "build".into(),
        loaded: Some("hello".into()),
        max_chars: 8000,
        ..InstructionsProps::default()
    });
    let mut rt: Runtime<InstructionsState> =
        rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
            .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    // Nothing dirty yet: the save button is hard-disabled.
    rt.click("instructions-save");
    rt.frame(DT);
    assert_eq!(rt.state.last, None);
    rt.state.edit.replace_text("hello world");
    rt.frame(DT);
    rt.click("instructions-save");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("save".into(), "hello world".into())));
    rt.click("instructions-cancel");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("cancel".into(), String::new())));
}

#[test]
fn over_limit_blocks_the_save() {
    let mut rt: Runtime<InstructionsState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || InstructionsState::from_props(InstructionsProps {
            agents: vec![Agent {
                id: "build".into(),
                name: "Build".into(),
            }],
            agent_id: "build".into(),
            loaded: Some("ok".into()),
            max_chars: 4,
            ..InstructionsProps::default()
        }),
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.state.edit.replace_text("too long");
    rt.frame(DT);
    rt.click("instructions-save");
    rt.frame(DT);
    assert_eq!(rt.state.last, None, "an over-limit draft never saves");
}

#[test]
fn failed_load_offers_retry() {
    let mut rt: Runtime<InstructionsState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || InstructionsState::from_props(InstructionsProps {
            agents: vec![Agent {
                id: "build".into(),
                name: "Build".into(),
            }],
            agent_id: "build".into(),
            load_failed: true,
            max_chars: 8000,
            ..InstructionsProps::default()
        }),
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("instructions-retry");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("retry".into(), String::new())));
}
