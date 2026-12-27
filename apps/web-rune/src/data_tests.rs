use super::*;
use rune::{Env, Runtime};

const SIZE: (f32, f32) = (390.0, 760.0);
const DT: f64 = 1.0 / 60.0;

fn ready_state() -> DataState {
    DataState::from_props(DataProps {
        status: "ready".into(),
        sessions: vec![
            Session { id: "s1".into(), title: "First chat".into() },
            Session { id: "s2".into(), title: "Second chat".into() },
        ],
        ..DataProps::default()
    })
}

fn app() -> rune::App<DataState> {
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
        r#"{"status":"ready","sessions":[{"id":"a","title":"Chat A"}],"busyID":"a","exportAllBusy":true}"#,
    )
    .unwrap();
    assert_eq!(parsed.status, "ready");
    assert_eq!(parsed.sessions.len(), 1);
    assert_eq!(parsed.sessions[0].title, "Chat A");
    assert_eq!(parsed.busy_id, "a");
    assert!(parsed.export_all_busy);
    assert!(!parsed.failed);
    let deletion = parse_props(
        r#"{"deleteConfirmation":"DELETE","deletePending":true,"deletePhase":"pending","deleteMessage":"Deleting"}"#,
    )
    .unwrap();
    assert_eq!(deletion.delete_confirmation, "DELETE");
    assert!(deletion.delete_pending);
    assert_eq!(deletion.delete_phase, "pending");
    assert_eq!(deletion.delete_message, "Deleting");
    assert_eq!(parse_props("{}").unwrap().status, "loading");
    // A missing title falls back to the id, like the React view.
    assert_eq!(parse_props(r#"{"sessions":[{"id":"x"}]}"#).unwrap().sessions[0].title, "x");
    assert!(parse_props("[]").is_err());
}

#[test]
fn view_renders_the_export_contract() {
    let mut rt: Runtime<DataState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    for key in ["data-export-all", "data-session-row-s1", "data-session-row-s2", "data-note"] {
        assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
    }
}

#[test]
fn error_state_offers_retry() {
    let mut rt: Runtime<DataState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            DataState::from_props(DataProps {
                status: "error".into(),
                ..DataProps::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    assert!(by_key(&tree, "data-load-failed").is_some());
    assert!(by_key(&tree, "data-retry").is_some());
    assert!(by_key(&tree, "data-export-all").is_none());
}

#[test]
fn delete_needs_the_exact_token() {
    let state = || DataState {
        props: DataProps {
            delete_confirmation: "DELETE".into(),
            ..DataProps::default()
        },
        edit: TextEdit::new("nope"),
        last: None,
    };
    assert!(!state().can_delete());
    let mut rt: Runtime<DataState> =
        rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
            .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("data-delete-button");
    rt.frame(DT);
    assert_eq!(rt.state.last, None, "a wrong token never deletes");
}

#[test]
fn matching_token_reports_the_delete_intent() {
    let mut rt: Runtime<DataState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || DataState {
            props: DataProps {
                delete_confirmation: "DELETE".into(),
                ..DataProps::default()
            },
            edit: TextEdit::new("DELETE"),
            last: None,
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("data-delete-button");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("delete".into(), "DELETE".into())));
}

#[test]
fn presses_report_the_intent() {
    let mut rt: Runtime<DataState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("data-export-all");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("export-all".into(), String::new())));
    rt.click("data-export-session-s1");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("export-session".into(), "s1".into())));
}
