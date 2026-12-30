use super::*;
use rune::{Env, Runtime};

const SIZE: (f32, f32) = (390.0, 760.0);
const DT: f64 = 1.0 / 60.0;

fn ready_state() -> ModelsState {
    ModelsState::from_props(ModelsProps {
        status: "ready".into(),
        models: vec![
            Model {
                id: "a".into(),
                name: "Model A".into(),
                provider_id: "p1".into(),
                provider_name: "Provider One".into(),
                status: "beta".into(),
                context_limit: 100_000,
                tools: true,
                ..Model::default()
            },
            Model {
                id: "b".into(),
                name: "Model B".into(),
                provider_id: "p1".into(),
                provider_name: "Provider One".into(),
                status: "deprecated".into(),
                ..Model::default()
            },
        ],
        browser_default: "b".into(),
        host_default: "unset".into(),
        has_completion: true,
        ..ModelsProps::default()
    })
}

fn app() -> rune::App<ModelsState> {
    rune::App::new(rune::AppSpec::new("OpenChat", SIZE, ready_state, view))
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
        r#"{"status":"ready","models":[{"id":"m","providerID":"p","contextLimit":1000,"capabilities":{"tools":true}}],"browserDefault":"m"}"#,
    )
    .unwrap();
    assert_eq!(parsed.status, "ready");
    assert_eq!(parsed.models.len(), 1);
    assert_eq!(parsed.models[0].name, "m");
    assert!(parsed.models[0].tools);
    assert!(!parsed.models[0].reasoning);
    assert_eq!(parsed.browser_default, "m");
    assert_eq!(parsed.host_default, "loading");
    assert_eq!(parse_props("{}").unwrap().status, "loading");
    assert!(parse_props("[]").is_err());
}

#[test]
fn groups_by_provider_and_renders_rows() {
    let _locale = crate::i18n::locale_lock();
    let mut rt: Runtime<ModelsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    assert!(by_key(&tree, "provider-p1").is_some());
    assert!(by_key(&tree, "model-a").is_some());
    assert!(by_key(&tree, "model-b").is_some());
    let a = by_key(&tree, "model-a").unwrap();
    assert!(a.to_string().contains("Model A"));
    assert!(a.to_string().contains("Context window"));
    assert!(by_key(&tree, "model-context").is_some());
    assert!(by_key(&tree, "model-status").is_some());
    // The browser default row shows the marker, not a set button.
    assert!(by_key(&tree, "model-browser-default").is_some());
    assert!(by_key(&tree, "model-set-default").is_some());
}

#[test]
fn presses_report_the_intent() {
    let mut rt: Runtime<ModelsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("model-set-default");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("set-default".into(), "a".into())));
    rt.click("model-clear-default");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("clear-default".into(), String::new())));
}
