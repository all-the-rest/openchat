//! State, payload and headless-view tests for the shared-chat destination.

use super::model::{self, Role};
use super::{Phase, State};
use crate::{
    app::{self, AppState},
    app_router::Route,
    bridge::FetchResponse,
    i18n,
};
use rune::{Env, Runtime, rune_json::Value};

const SIZE: (f32, f32) = (390.0, 760.0);

const PAYLOAD: &str = r#"{
  "title": "Planning notes",
  "createdAt": 1700000000000,
  "expiresAt": 1800000000000,
  "messages": [
    {"id": "m1", "role": "user", "text": "What is the plan?", "created": 1},
    {"id": "m2", "role": "assistant", "text": "Ship it.", "created": 2}
  ]
}"#;

fn response(status: u16, body: &str) -> Result<FetchResponse, String> {
    Ok(FetchResponse {
        status,
        retry_after: None,
        body: body.to_owned(),
    })
}

fn entered() -> AppState {
    AppState::from_url("/shared/SECRETTOKEN")
}

fn apply(state: &mut AppState, result: Result<FetchResponse, String>) -> bool {
    let ticket = state.shared.ticket().expect("destination arms a ticket");
    state.shared.apply_result(ticket, result)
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

fn name(node: &Value) -> Option<&str> {
    node.get("name").and_then(Value::as_str)
}

/// Count the whole screen subtree, excluding only Rune's root announcer.
fn count_live(node: &Value) -> usize {
    let here = usize::from(
        matches!(node.get("role").and_then(Value::as_str), Some("status" | "alert" | "log"))
            || matches!(node.get("live").and_then(Value::as_str), Some("polite" | "assertive")),
    );
    let children = node
        .get("children")
        .and_then(Value::as_array)
        .map_or(0, |items| {
            items.iter().map(count_live).sum()
        });
    here + children
}

fn count_keyed_status(tree: &Value) -> usize {
    count_live(by_key(tree, "shared-screen").unwrap())
}

fn collect_roles(node: &Value, roles: &mut Vec<String>) {
    if let Some(role) = node.get("role").and_then(Value::as_str) {
        roles.push(role.to_owned());
    }
    if let Some(items) = node.get("children").and_then(Value::as_array) {
        for child in items {
            collect_roles(child, roles);
        }
    }
}

fn runtime() -> Runtime<AppState> {
    i18n::set_locale("en").expect("en catalog");
    let mut runtime = rune::AppSpec::without_init("OpenChat", SIZE, app::view)
        .with_state(entered())
        .headless_runtime(SIZE, Env::new(false, 1.0));
    runtime.frame(0.0);
    runtime
}

fn finish(runtime: &mut Runtime<AppState>, result: Result<FetchResponse, String>) -> bool {
    let mut applied = false;
    runtime.update(|state, _tx| {
        applied = apply(state, result);
    });
    runtime.frame(1.0 / 60.0);
    applied
}

#[test]
fn token_decoding_matches_react_router_param_semantics() {
    // `+` is a literal plus in a path segment; only %XX decodes.
    assert_eq!(model::decode_token_segment(""), "");
    assert_eq!(model::decode_token_segment("tok-1_ABC"), "tok-1_ABC");
    assert_eq!(model::decode_token_segment("a+b"), "a+b");
    assert_eq!(model::decode_token_segment("a%20b"), "a b");
    assert_eq!(model::decode_token_segment("a%2Fb"), "a/b");
    assert_eq!(model::decode_token_segment("%C3%A9"), "é");
    // Malformed escapes stay verbatim instead of failing.
    assert_eq!(model::decode_token_segment("%"), "%");
    assert_eq!(model::decode_token_segment("%zz"), "%zz");
    assert_eq!(model::decode_token_segment("%2"), "%2");
}

#[test]
fn empty_token_is_unknown_without_a_fetch_ticket() {
    let mut state = AppState::default();
    state.route = Route::SharedChat(String::new());
    super::destination(&mut state);
    assert!(matches!(state.shared.phase, Phase::Unknown));
    assert_eq!(state.shared.ticket(), None);
    assert_eq!(state.shared.begin_retry(), None);
}

#[test]
fn request_is_exactly_the_anonymous_react_read() {
    let request = model::request_for("tok-1");
    assert_eq!(request.method, "GET");
    assert_eq!(request.url, "/api/share/tok-1");
    assert_eq!(request.body, None);
    // encodeURIComponent semantics on the decoded token.
    let request = model::request_for("a b/c+d");
    assert_eq!(request.url, "/api/share/a%20b%2Fc%2Bd");
}

#[test]
fn outcome_truth_table_matches_react_status_split() {
    let mut state = entered();
    assert!(apply(&mut state, response(404, "{}")));
    assert!(matches!(state.shared.phase, Phase::Unknown));

    for status in [400, 401, 403, 500, 503] {
        let mut state = entered();
        assert!(apply(&mut state, response(status, "{}")), "status {status}");
        assert!(
            matches!(state.shared.phase, Phase::Failed),
            "only 404 is unknown; status {status} must fail retryably"
        );
    }

    let mut state = entered();
    assert!(apply(&mut state, response(200, PAYLOAD)));
    assert!(matches!(state.shared.phase, Phase::Ready(_)));

    // Malformed 2xx payloads fail retryably instead of rendering.
    for body in ["", "not json", "{}", r#"{"title":"t","messages":[]}"#] {
        let mut state = entered();
        assert!(apply(&mut state, response(200, body)), "body {body}");
        assert!(matches!(state.shared.phase, Phase::Failed), "body {body}");
    }

    let mut state = entered();
    assert!(apply(&mut state, Err("bridge unavailable".to_owned())));
    assert!(matches!(state.shared.phase, Phase::Failed));
}

#[test]
fn payload_keeps_only_the_bff_text_turn_contract() {
    // The BFF emits text turns only: reasoning/tool/error/file/artifact
    // parts never leave the server, and empty/system turns are dropped
    // there. The native decode drops the same shapes defensively.
    let body = r#"{
      "title": "T", "createdAt": 1, "expiresAt": 2,
      "messages": [
        {"id":"m1","role":"user","text":"hi","created":1,"parts":[{"type":"tool"}]},
        {"id":"m2","role":"system","text":"sys","created":2},
        {"id":"m3","role":"assistant","text":"   ","created":3},
        {"role":"assistant","text":"no id","created":4},
        {"id":"m5","role":"assistant","text":"answer","created":5}
      ]}"#;
    let chat = model::parse_chat(body).expect("contract payload");
    assert_eq!(chat.messages.len(), 2);
    assert_eq!(chat.messages[0].role, Role::User);
    assert_eq!(chat.messages[0].text, "hi");
    assert_eq!(chat.messages[1].role, Role::Assistant);
    assert_eq!(chat.messages[1].text, "answer");
}

#[test]
fn stale_ticket_drops_on_token_switch_leave_and_reentry() {
    let mut state = entered();
    let first = state.shared.ticket().unwrap();
    state.apply_url("/shared/other-token");
    let second = state.shared.ticket().expect("new token arms a ticket");
    assert_ne!(first, second);
    // The old token's answer lands late: dropped, still loading for the new one.
    assert!(!state.shared.apply_result(first, response(200, PAYLOAD)));
    assert!(matches!(state.shared.phase, Phase::Loading));
    assert!(state.shared.apply_result(second, response(200, PAYLOAD)));

    // Leaving the route invalidates the ticket too.
    let mut state = entered();
    let ticket = state.shared.ticket().unwrap();
    state.apply_url("/");
    assert!(!state.shared.apply_result(ticket, response(200, PAYLOAD)));
    assert!(matches!(state.shared.phase, Phase::Loading));

    // Re-applying the same URL is not a remount: the armed ticket survives.
    let mut state = entered();
    let ticket = state.shared.ticket().unwrap();
    state.apply_url("/shared/SECRETTOKEN");
    assert_eq!(state.shared.ticket(), Some(ticket));
}

#[test]
fn retry_is_failed_only_and_fences_the_previous_attempt() {
    let mut state = entered();
    assert_eq!(state.shared.begin_retry(), None, "no retry while loading");
    let first = state.shared.ticket().unwrap();
    assert!(apply(&mut state, response(503, "{}")));
    let retry = state.shared.begin_retry().expect("failed arms retry");
    assert_ne!(retry, first);
    assert!(matches!(state.shared.phase, Phase::Loading));
    assert!(!state.shared.apply_result(first, response(200, PAYLOAD)));
    assert!(state.shared.apply_result(retry, response(200, PAYLOAD)));
    assert_eq!(state.shared.begin_retry(), None, "no retry once ready");
}

#[test]
fn fragment_navigation_keeps_ready_and_unknown_entry_titles() {
    for result in [response(200, PAYLOAD), response(404, "{}")] {
        let mut state = entered();
        assert!(apply(&mut state, result));
        let title = state.shared.document_title(i18n::locale_index(state.locale())).unwrap();
        state.apply_url("/shared/SECRETTOKEN#section");
        assert_eq!(state.entry_title(), title);
        assert_eq!(state.shared.ticket(), None);
        state.apply_url("/shared/another");
        assert_eq!(state.entry_title(), state.route_title());
        assert!(state.shared.ticket().is_some());
    }
}

#[test]
fn document_title_matches_react_title_effect() {
    let en = i18n::locale_index("en");
    let de = i18n::locale_index("de");
    let mut state = State::default();
    assert_eq!(state.document_title(en), None);
    state.phase = Phase::Unknown;
    assert_eq!(
        state.document_title(en).as_deref(),
        Some("This link is not available")
    );
    assert_eq!(
        state.document_title(de).as_deref(),
        Some("Dieser Link ist nicht verfügbar")
    );
    state.phase = Phase::Failed;
    assert_eq!(state.document_title(en), None);
    state.phase = Phase::Ready(model::parse_chat(PAYLOAD).unwrap());
    assert_eq!(state.document_title(en).as_deref(), Some("Planning notes"));
}

#[test]
fn route_is_public_and_never_protected() {
    // 0b1 renders this route without a probe (also on failed boot); the
    // palette shell treats it as unprotected, so no palette surface or
    // second live region can mount over it.
    assert!(!crate::palette::protected(&Route::SharedChat("t".into())));
    let state = entered();
    assert!(!state.auth.blocked());
    assert!(matches!(state.shared.phase, Phase::Loading));
    assert!(state.shared.ticket().is_some());
}

#[test]
fn loading_branch_renders_react_copy_with_one_status_region() {
    let _guard = i18n::locale_lock();
    let runtime = runtime();
    let tree = runtime.accessibility_json();
    assert!(by_key(&tree, "shared-screen").is_some());
    assert!(!tree.to_string().contains("SECRETTOKEN"));
    let loading = by_key(&tree, "shared-loading-text").expect("loading copy");
    assert_eq!(name(loading), Some("Loading…"));
    assert_eq!(count_keyed_status(&tree), 1);
    assert!(by_key(&tree, "shared-retry").is_none());
    assert!(by_key(&tree, "shared-message-m1").is_none());
}

#[test]
fn ready_branch_is_a_readonly_transcript_with_expiry_note() {
    let _guard = i18n::locale_lock();
    i18n::set_locale("en").unwrap();
    let mut runtime = runtime();
    assert!(finish(&mut runtime, response(200, PAYLOAD)));
    let tree = runtime.accessibility_json();
    assert!(by_key(&tree, "shared-screen").is_some());
    assert!(!tree.to_string().contains("SECRETTOKEN"));
    assert_eq!(count_keyed_status(&tree), 1);

    let title = by_key(&tree, "shared-title").expect("chat title");
    assert_eq!(name(title), Some("Planning notes"));
    assert_eq!(title.get("role").and_then(Value::as_str), Some("heading"));
    assert_eq!(title.get("level").and_then(Value::as_u64), Some(1));

    let expiry = by_key(&tree, "shared-expiry").expect("expiry note");
    assert!(name(expiry).unwrap().contains("This link expires on"));
    assert!(name(expiry).unwrap().contains("1800000000000"));

    assert_eq!(
        name(by_key(&tree, "shared-note").expect("read-only note")),
        Some("Read-only view. Messages are shown as text without tools or attachments.")
    );

    for (id, label, body) in [
        ("m1", "You", "What is the plan?"),
        ("m2", "Assistant", "Ship it."),
    ] {
        assert!(by_key(&tree, &format!("shared-message-{id}")).is_some(), "{id}");
        assert_eq!(
            name(by_key(&tree, &format!("shared-message-label-{id}")).unwrap()),
            Some(label)
        );
        assert_eq!(
            name(by_key(&tree, &format!("shared-message-text-{id}")).unwrap()),
            Some(body)
        );
    }

    // Read-only invariants: no input or action affordances anywhere.
    let mut roles = Vec::new();
    collect_roles(&tree, &mut roles);
    assert!(!roles.iter().any(|r| r == "textbox"), "{roles:?}");
    assert!(!roles.iter().any(|r| r == "button"), "{roles:?}");
    assert!(by_key(&tree, "shared-retry").is_none());
    assert!(by_key(&tree, "session-history").is_none(), "no history shell");
}

#[test]
fn unknown_branch_has_body_copy_and_no_retry() {
    let _guard = i18n::locale_lock();
    let mut runtime = runtime();
    assert!(finish(&mut runtime, response(404, "{}")));
    let tree = runtime.accessibility_json();
    assert!(by_key(&tree, "shared-screen").is_some());
    assert_eq!(
        name(by_key(&tree, "shared-unavailable-title").unwrap()),
        Some("This link is not available")
    );
    assert_eq!(
        name(by_key(&tree, "shared-unknown-body").unwrap()),
        Some("It may have expired or been revoked, or the chat was deleted.")
    );
    assert!(by_key(&tree, "shared-retry").is_none());
    assert_eq!(count_keyed_status(&tree), 1);
}

#[test]
fn failed_branch_retries_through_the_handler() {
    let _guard = i18n::locale_lock();
    let mut runtime = runtime();
    let stale = runtime.state.shared.ticket().unwrap();
    assert!(finish(&mut runtime, response(503, "{}")));
    let tree = runtime.accessibility_json();
    assert!(by_key(&tree, "shared-screen").is_some());
    assert_eq!(
        name(by_key(&tree, "shared-unavailable-title").unwrap()),
        Some("The shared chat could not be loaded.")
    );
    let retry = by_key(&tree, "shared-retry").expect("retry button");
    assert_eq!(name(retry), Some("Retry"));
    assert_eq!(count_keyed_status(&tree), 1);

    // The press handler re-arms a fresh ticket and returns to loading;
    // a late answer for the pre-retry attempt cannot land.
    let mut rearmed = None;
    runtime.update(|state, tx| {
        super::retry(state, tx);
        rearmed = state.shared.ticket();
    });
    assert!(matches!(runtime.state.shared.phase, Phase::Loading));
    assert_ne!(stale, rearmed.expect("retry ticket"));
    assert!(!runtime.state.shared.apply_result(stale, response(200, PAYLOAD)));
    assert!(finish(&mut runtime, response(200, PAYLOAD)));
    assert!(by_key(&runtime.accessibility_json(), "shared-message-m1").is_some());
}

#[test]
fn german_ready_branch_localizes_note_and_roles() {
    let _guard = i18n::locale_lock();
    i18n::set_locale("de").unwrap();
    let mut runtime = rune::AppSpec::without_init("OpenChat", SIZE, app::view)
        .with_state(entered())
        .headless_runtime(SIZE, Env::new(false, 1.0));
    runtime.frame(0.0);
    assert!(finish(&mut runtime, response(200, PAYLOAD)));
    let tree = runtime.accessibility_json();
    let expiry = name(by_key(&tree, "shared-expiry").unwrap()).unwrap();
    assert!(expiry.contains("Dieser Link läuft am"), "{expiry}");
    assert!(expiry.contains("1800000000000"), "{expiry}");
    assert_eq!(
        name(by_key(&tree, "shared-message-label-m1").unwrap()),
        Some("Du")
    );
    assert_eq!(
        name(by_key(&tree, "shared-message-label-m2").unwrap()),
        Some("Assistent")
    );
    i18n::set_locale("en").unwrap();
}

/// Every `data-testid` in `SharedChatPage.tsx` (including the
/// `shared-message-<id>` template) appears in the native view source, and
/// the native view introduces no test id the React page does not have
/// (the retry button is keyed only, like React's role-only button).
#[test]
fn testid_parity_with_shared_chat_page() {
    const REACT: &str = include_str!("../../../web/src/pages/SharedChatPage.tsx");
    const VIEW: &str = include_str!("view.rs");

    let react_literals: Vec<&str> = [
        "shared-chat-loading",
        "shared-chat-unavailable",
        "shared-chat",
        "shared-chat-expiry",
    ]
    .into_iter()
    .filter(|id| REACT.contains(&format!("data-testid=\"{id}\"")))
    .collect();
    assert_eq!(react_literals.len(), 4, "probe drifted from the React page");
    for id in &react_literals {
        assert!(VIEW.contains(&format!("\"{id}\"")), "view missing {id}");
    }
    // The message template id and its `shared-message-` prefix.
    assert!(REACT.contains("shared-message-${message.id}"));
    assert!(VIEW.contains("shared-message-{}"));

    // No extra quoted shared-chat test ids hide in the native view.
    for id in ["shared-chat-loading", "shared-chat-unavailable", "shared-chat-expiry"] {
        assert_eq!(VIEW.matches(id).count(), 1, "{id}");
    }
    assert!(!VIEW.contains(".test_id(\"shared-retry\")"), "retry stays key-only");
    assert!(REACT.contains("share.retry"), "react retry affordance drifted");
}
