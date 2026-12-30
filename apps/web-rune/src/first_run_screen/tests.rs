use super::*;
use crate::chat_screen::draft_store::bind_me;
const LANDING_DRAFT_KEY: &str = "openchat.rune.draft.alice:";
mod landing;
use rune::{ElementInfo, Env, Runtime};
use std::{cell::RefCell, collections::HashMap};

// Deliberately keep the host hint fixed across native logins.
thread_local! {
    static STORE: RefCell<HashMap<String, String>> = RefCell::new(HashMap::new());
}
fn scoped(key: &str) -> String {
    format!("openchat.user:alice:{key}")
}
fn store_get(key: &str) -> Result<Option<String>, String> {
    Ok(STORE.with(|m| m.borrow().get(&scoped(key)).cloned()))
}
fn store_set(key: &str, value: &str) -> Result<(), String> {
    STORE.with(|m| {
        m.borrow_mut().insert(scoped(key), value.to_owned());
    });
    Ok(())
}
fn store_remove(key: &str) -> Result<(), String> {
    STORE.with(|m| {
        m.borrow_mut().remove(&scoped(key));
    });
    Ok(())
}
fn store_reset() {
    STORE.with(|m| m.borrow_mut().clear());
}
fn stored(key: &str) -> Option<String> {
    STORE.with(|m| m.borrow().get(&scoped(key)).cloned())
}
fn install_store(s: &mut AppState) {
    s.chat
        .install_test_storage(crate::chat_screen::draft_store::TestStorage {
            hint: Some("alice"),
            get: store_get,
            set: store_set,
            remove: store_remove,
        });
}
/// Constructs state with the scoped storage installed BEFORE URL ingestion
/// (mirrors the wasm host bridge, which is installed before initial_state).
fn state_stored(path: &str) -> AppState {
    let mut s = AppState::default();
    install_store(&mut s);
    s.apply_url(path);
    assert!(bind_me(&mut s, r#"{"user":"alice"}"#));
    s.chat.status = crate::chat_screen::ChatLoadStatus::Ready;
    catalogue(&mut s, true);
    info(&mut s, Some(&json(r#"{"models":[]}"#)));
    s
}
fn elements(rt: &Runtime<AppState>, key: &str) -> Vec<ElementInfo> {
    rt.elements()
        .into_iter()
        .filter(|e| e.key.as_deref() == Some(key))
        .collect()
}
fn text_of(rt: &Runtime<AppState>, key: &str) -> Option<String> {
    elements(rt, key).into_iter().find_map(|e| e.text)
}
fn connected_regions(rt: &Runtime<AppState>) -> Vec<ElementInfo> {
    rt.elements()
        .into_iter()
        .filter(|e| !e.exiting && e.role == "status" && e.test_id.as_deref() == Some("first-run-notice"))
        .collect()
}
const MODELS: &str = r#"{"models":[{"name":"x","id":"m","providerID":"demo","providerName":"Demo"}]}"#;
const PROVIDERS: &str = r#"[{"id":"none","methods":[]},{"id":"a/b ü","name":"Demo","methods":[{"id":"token","label":"Token","type":"key","form":[{"key":"key","secret":true,"defaultValue":"never"},{"key":"region","type":"string","description":"location","required":true,"defaultValue":"east"},{"key":"rate","type":"number"},{"key":"flag","type":"boolean"},{"key":"scopes","type":"multiselect","options":[{"label":"B","value":"b"},{"label":"A","value":"a"}]},{"key":"optional","type":"string","options":[{"label":"B","value":"b"}]}]},{"id":"oauth","label":"Device","type":"oauth","form":[]},{"id":"env","type":"env","label":"Env"}]}]"#;
const ATTEMPT: &str = r#"{"attempt":{"id":"t/?","url":"https://example.org","instructions":"visit","needsCode":true,"code":"ABCD"}}"#;
fn json(raw: &str) -> Value {
    rune_json::parse_owned(raw).unwrap()
}
fn response(status: u16, body: &str) -> FetchResponse {
    FetchResponse {
        status,
        body: body.into(),
        retry_after: None,
    }
}
fn state(path: &str) -> AppState {
    let mut s = AppState::from_url(path);
    s.chat.status = crate::chat_screen::ChatLoadStatus::Ready;
    catalogue(&mut s, true);
    info(&mut s, Some(&json(r#"{"models":[]}"#)));
    s
}
fn runtime(path: &str) -> Runtime<AppState> {
    let mut rt = Runtime::new(state(path), crate::app::view, (390., 760.), Env::new(false, 1.));
    rt.frame(0.);
    finish(&mut rt, Action::Load, 200, PROVIDERS);
    rt
}
fn finish(rt: &mut Runtime<AppState>, a: Action, status: u16, body: &str) {
    rt.update(|s, tx| {
        assert!(settle(s, tx, s.first_run.seq, a, Some(response(status, body))));
    });
    rt.frame(0.016);
}
fn card(s: &mut AppState) -> &mut Card {
    s.first_run.card.as_mut().unwrap()
}
fn has(rt: &Runtime<AppState>, id: &str) -> bool {
    fn find(node: &Value, id: &str) -> bool {
        node["key"].as_str() == Some(id) || rows(node, "children").iter().any(|n| find(n, id))
    }
    find(&rt.accessibility_json(), id)
}
fn focused(rt: &Runtime<AppState>, id: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.focused && e.key.as_deref() == Some(id))
}
#[test]
fn gate_requires_both_reads_and_reachable_empty_info() {
    for empty in [None, Some(false), Some(true)] {
        for (raw, show) in [
            (None, false),
            (Some(r#"{"host":{"reachable":false}}"#), false),
            (Some(r#"{"models":[{}]}"#), false),
            (Some("{}"), true),
        ] {
            let mut s = AppState::default();
            if let Some(empty) = empty {
                catalogue(&mut s, empty)
            }
            assert!(!s.first_run.visible());
            info(&mut s, raw.map(json).as_ref());
            assert_eq!(s.first_run.visible(), show && empty == Some(true));
            info(&mut s, None);
            assert!(!s.first_run.visible());
        }
    }
}
#[test]
fn payload_defaults_and_typed_optional_answers() {
    let mut c = Card::default();
    c.replace_providers(json(PROVIDERS).as_array().unwrap().to_vec());
    assert_eq!(c.selection, Some((1, 0)));
    assert!(c.key.is_secure() && c.key.text.is_empty());
    assert!(c.request(Action::Key).is_none());
    c.key = TextEdit::new(" private ").secure();
    c.fields[1].edit = TextEdit::new("1.25");
    c.fields[1].change();
    c.fields[2].toggle("");
    c.fields[3].toggle("a");
    c.fields[3].toggle("b");
    c.fields[4].toggle("b");
    c.fields[4].toggle("");
    let r = c.request(Action::Key).unwrap();
    assert_eq!(r.method, "POST");
    assert_eq!(r.url, "/api/providers/a%2Fb%20%C3%BC/connect/key");
    assert!(!r.url.contains("private"));
    let body = json(&r.body.unwrap());
    assert_eq!(body["key"].as_str(), Some(" private "));
    assert_eq!(body["methodID"].as_str(), Some("token"));
    assert_eq!(
        body["answer"],
        json(r#"{"region":"east","rate":1.25,"flag":true,"scopes":["b","a"]}"#)
    );
    let mut providers = c.providers.clone();
    providers.reverse();
    c.replace_providers(providers);
    assert_eq!(c.selection, Some((0, 0)));
    c.replace_providers(vec![json(
        r#"{"id":"different","methods":[{"id":"token","type":"key"}]}"#,
    )]);
    assert!(c.key.text.is_empty());
}
#[test]
fn key_failure_scrubs_secret_only_and_focuses_invalid_field() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime("/");
    assert!(has(&rt, "first-run-card") && has(&rt, "provider-key-input"));
    assert!(has(&rt, "provider-method-a/b ü-token"));
    assert!(focused(&rt, "first-run-title"));
    rt.update(|s, _| {
        card(s).key = TextEdit::new("planted").secure();
        dispatch(s, Action::Key);
    });
    finish(
        &mut rt,
        Action::Key,
        400,
        r#"{"error":{"code":"provider_form_invalid","message":"planted \"region\""}}"#,
    );
    let c = card(&mut rt.state);
    assert!(c.key.text.is_empty());
    assert_eq!(c.fields[0].edit.text, "east");
    assert_eq!(c.error.as_deref(), Some(t("firstRun.error.form")));
    assert!(!format!("{:?}", rt.accessibility_json()).contains("planted"));
    assert!(has(&rt, "first-run-error"));
    assert!(focused(&rt, "input"));
    rt.update(|s, _| {
        card(s).key = TextEdit::new("old").secure();
        dispatch(s, Action::Key);
        card(s).revision += 1;
        card(s).key = TextEdit::new("new").secure();
    });
    finish(&mut rt, Action::Key, 200, "{}");
    assert_eq!(card(&mut rt.state).key.text, "new");
}
fn start(rt: &mut Runtime<AppState>) {
    rt.update(|s, _| {
        select(s, 1, 1);
        let r = card(s).request(Action::Start).unwrap();
        assert!(r.url.ends_with("/connect/oauth"));
        assert_eq!(
            json(&r.body.unwrap()),
            json(r#"{"methodID":"oauth","answer":{}}"#)
        );
        dispatch(s, Action::Start);
    });
    rt.frame(0.016);
    finish(rt, Action::Start, 200, ATTEMPT);
}
#[test]
fn oauth_code_cancel_and_stale_poll() {
    let mut rt = runtime("/c/chat");
    start(&mut rt);
    assert!(focused(&rt, "oauth-status"));
    assert!(has(&rt, "oauth-link"));
    let ticket = rt.state.first_run.seq;
    rt.update(|s, tx| {
        let c = card(s);
        let poll = c.request(Action::Poll).unwrap();
        assert_eq!(poll.method, "GET");
        assert!(poll.url.ends_with("/oauth/t%2F%3F"));
        assert!(poll.body.is_none());
        assert!(c.request(Action::Complete).is_none());
        c.code = TextEdit::new("  approved ");
        let complete = c.request(Action::Complete).unwrap();
        assert_eq!(complete.url, format!("{}/complete", poll.url));
        assert_eq!(complete.body.as_deref(), Some(r#"{"code":"approved"}"#));
        let cancel = c.request(Action::Cancel).unwrap();
        assert_eq!(cancel.method, "DELETE");
        assert_eq!(cancel.body.as_deref(), Some("{}"));
        dispatch(s, Action::Cancel);
        assert!(!settle(
            s,
            tx,
            ticket,
            Action::Poll,
            Some(response(200, r#"{"status":"complete"}"#))
        ));
    });
    finish(&mut rt, Action::Cancel, 200, "{}");
    assert!(card(&mut rt.state).phase == Phase::Idle);
    assert!(card(&mut rt.state).code.text.is_empty());
}
#[test]
fn oauth_terminal_poll_and_manual_completion() {
    for (status, action) in [
        ("expired", Action::Poll),
        ("failed", Action::Poll),
        ("complete", Action::Poll),
        ("complete", Action::Complete),
    ] {
        let mut rt = runtime("/");
        start(&mut rt);
        finish(&mut rt, Action::Poll, 200, r#"{"status":"pending"}"#);
        if action == Action::Complete {
            rt.update(|s, _| {
                card(s).code = TextEdit::new("ok");
                dispatch(s, Action::Complete)
            });
        }
        finish(&mut rt, action, 200, &format!(r#"{{"status":"{status}"}}"#));
        let c = card(&mut rt.state);
        if status == "complete" {
            assert!(c.phase == Phase::Complete && c.busy == Some(Action::Verify));
        } else {
            assert!(c.phase == Phase::Failed && c.error.is_some());
            assert!(c.request(Action::Poll).is_none());
        }
    }
}
fn stored_runtime(path: &str) -> Runtime<AppState> {
    let mut rt = Runtime::new(
        state_stored(path),
        crate::app::view,
        (390., 760.),
        Env::new(false, 1.),
    );
    rt.poll = crate::app::spec().poll;
    if path == "/agent/milo" {
        rt.update(|s, tx| {
            let records = crate::history::parse_companions(
                r#"[{"id":"milo","agentID":"a","sessionID":"chat","displayName":"Milo"}]"#,
            );
            assert!(
                s.history
                    .finish_companions(s.history.generation, &s.route, Some(vec![]), records)
            );
            crate::companion_screen::on_history_settled(s, tx);
            s.chat.status = crate::chat_screen::ChatLoadStatus::Ready;
        });
    }
    rt
}
fn onboard(rt: &mut Runtime<AppState>) {
    rt.update(|s, _| dispatch(s, Action::Verify));
    finish(rt, Action::Verify, 200, MODELS);
    finish(rt, Action::Info, 200, "{}");
}

#[test]
fn shared_seed_survives_onboarding_and_reload() {
    store_reset();
    // Real ingestion path: /share query -> landing draft, URL scrubbed.
    let s = state_stored("/share?text=Shared%20prompt");
    assert!(s.route == Route::Home);
    assert_eq!(s.path, "/");
    assert_eq!(s.chat.landing_edit().text.as_str(), "Shared prompt");
    assert_eq!(stored(LANDING_DRAFT_KEY).as_deref(), Some("Shared prompt"));
    let mut rt = Runtime::new(s, crate::app::view, (390., 760.), Env::new(false, 1.));
    rt.frame(0.);
    finish(&mut rt, Action::Load, 200, PROVIDERS);
    assert!(has(&rt, "first-run-card") && !has(&rt, "composer"));
    onboard(&mut rt);
    assert!(has(&rt, "composer") && !has(&rt, "first-run-card"));
    assert_eq!(rt.state.chat.landing_edit().text.as_str(), "Shared prompt");
    assert!(rt.accessibility_json().to_string().contains("Shared prompt"));
    assert_eq!(stored(LANDING_DRAFT_KEY).as_deref(), Some("Shared prompt"));
    // Reload with the same scoped storage: gate reads the persisted seed.
    let reloaded = state_stored("/");
    assert_eq!(reloaded.chat.landing_edit().text.as_str(), "Shared prompt");
    let mut home = Runtime::new(reloaded, crate::app::view, (390., 760.), Env::new(false, 1.));
    home.frame(0.);
    finish(&mut home, Action::Load, 200, PROVIDERS);
    assert!(has(&home, "first-run-card"));
    onboard(&mut home);
    // Rune Kit delegates textarea focus to its editable input child.
    assert!(has(&home, "composer") && focused(&home, "input"));
    assert_eq!(home.state.chat.landing_edit().text.as_str(), "Shared prompt");
    assert_eq!(stored(LANDING_DRAFT_KEY).as_deref(), Some("Shared prompt"));
}

#[test]
fn landing_seed_is_consumed_once_and_bounded() {
    store_reset();
    let mut s = state_stored("/share?title=Hello&text=Hello&url=https%3A%2F%2Fexample.org%2Fp");
    // React composeSharedText: title == text dropped, url appended.
    assert_eq!(s.path, "/");
    assert_eq!(
        s.chat.landing_edit().text.as_str(),
        "Hello\n\nhttps://example.org/p"
    );
    assert_eq!(
        stored(LANDING_DRAFT_KEY).as_deref(),
        Some("Hello\n\nhttps://example.org/p")
    );
    // Every edit goes through the landing slot (React writeDraft).
    *s.chat.landing_edit_mut() = TextEdit::new("edited seed");
    s.chat.persist_landing();
    assert_eq!(stored(LANDING_DRAFT_KEY).as_deref(), Some("edited seed"));
    // Gate cycle (card -> composer) consumes the fill once: never replays seed.
    catalogue(&mut s, true);
    info(&mut s, Some(&json("{}")));
    assert_eq!(s.chat.landing_edit().text.as_str(), "edited seed");
    s.apply_url("/c/warm");
    s.chat.set_composer_text("private session");
    s.apply_url("/");
    assert_eq!(s.chat.landing_edit().text.as_str(), "edited seed");
    assert_eq!(s.chat.composer_text(), "private session");
    // Emptying the field removes the entry (React writeDraft("")).
    s.chat.ingest_landing_seed("again");
    *s.chat.landing_edit_mut() = TextEdit::default();
    s.chat.persist_landing();
    assert_eq!(stored(LANDING_DRAFT_KEY), None);
    assert!(crate::chat_screen::draft_store::shared_seed_from_url("/?text=x").is_none());
    assert_eq!(
        crate::chat_screen::draft_store::shared_seed_from_url("/share?text=%20%20"),
        None
    );
    let long = "a".repeat(4001);
    let capped =
        crate::chat_screen::draft_store::shared_seed_from_url(&format!("/share?text={long}")).unwrap();
    assert_eq!(capped.chars().count(), 4001);
    assert!(capped.ends_with('…'));
    let url = "b".repeat(1998);
    let full =
        crate::chat_screen::draft_store::shared_seed_from_url(&format!("/share?text={long}&url={url}"))
            .unwrap();
    assert_eq!(full.chars().count(), 6000);
    assert!(full.ends_with('…'));
}

#[test]
fn delayed_info_announces_connected_once_in_one_live_region() {
    for path in ["/", "/c/chat", "/agent/milo"] {
        store_reset();
        let mut rt = stored_runtime(path);
        rt.frame(0.);
        finish(&mut rt, Action::Load, 200, PROVIDERS);
        assert!(has(&rt, "first-run-card"), "{path}");
        rt.update(|s, tx| {
            assert!(settle(
                s,
                tx,
                s.first_run.seq,
                Action::Verify,
                Some(response(200, MODELS))
            ));
        });
        // /api/info is still in flight: card must stay quiet.
        rt.frame(0.016);
        assert_eq!(
            connected_regions(&rt).len(),
            0,
            "no duplicate before reconcile: {path}"
        );
        finish(&mut rt, Action::Info, 200, "{}");
        assert!(!has(&rt, "first-run-card"), "{path}");
        assert_eq!(connected_regions(&rt).len(), 1, "one live region: {path}");
        assert_eq!(
            connected_regions(&rt)[0].test_id.as_deref(),
            Some("first-run-notice")
        );
        rt.frame(0.016);
        assert_eq!(connected_regions(&rt).len(), 0, "consumed after delivery: {path}");
        rt.frame(0.016);
        assert_eq!(connected_regions(&rt).len(), 0, "never replayed: {path}");
    }
}

#[test]
fn editor_open_delivers_connected_once_from_card() {
    store_reset();
    let mut s = state_stored("/c/chat");
    s.editor = crate::document_editor::test_open("chat");
    let mut rt = Runtime::new(s, crate::app::view, (390., 760.), Env::new(false, 1.));
    rt.frame(0.);
    finish(&mut rt, Action::Load, 200, PROVIDERS);
    rt.update(|s, tx| {
        assert!(settle(
            s,
            tx,
            s.first_run.seq,
            Action::Verify,
            Some(response(200, MODELS))
        ));
    });
    rt.frame(0.016);
    assert_eq!(connected_regions(&rt).len(), 1, "card publishes once");
    finish(&mut rt, Action::Info, 200, "{}");
    assert_eq!(
        connected_regions(&rt).len(),
        0,
        "no shell duplicate or late delivery"
    );
}

#[test]
fn connected_consumption_restores_companion_announcer() {
    for (path, companion) in [("/agent/milo", true), ("/c/chat", false)] {
        store_reset();
        let mut rt = stored_runtime(path);
        rt.frame(0.);
        finish(&mut rt, Action::Load, 200, PROVIDERS);
        onboard(&mut rt);
        assert_eq!(connected_regions(&rt).len(), 1, "{path}");
        assert!(!has(&rt, "companion-announcer"));
        rt.frame(0.016);
        assert_eq!(connected_regions(&rt).len(), 0, "{path}");
        assert_eq!(has(&rt, "companion-announcer"), companion, "{path}");
        if companion {
            rt.update(|s, _| s.companion.announce("Companion update"));
            rt.frame(0.016);
            assert_eq!(connected_regions(&rt).len(), 0);
            assert_eq!(
                text_of(&rt, "companion-announcer").as_deref(),
                Some("Companion update")
            );
        }
    }
}
#[test]
fn identity_and_route_invalidate_reads_forms_and_attempts() {
    let mut rt = runtime("/c/chat");
    start(&mut rt);
    rt.update(|s, tx| {
        let seq = s.first_run.seq;
        let read = s.first_run.begin_catalogue();
        let host = s.first_run.begin_info();
        crate::history::identity_boundary(s);
        assert!(!s.first_run.visible());
        assert!(!s.first_run.accept_catalogue(read) && !s.first_run.accept_info(host));
        assert!(!settle(s, tx, seq, Action::Poll, None));
        info(s, Some(&json("{}")));
        catalogue(s, true);
        let req = s.first_run.seq;
        s.apply_url("/settings");
        assert!(!settle(s, tx, req, Action::Load, None));
    });
}
#[test]
fn error_mapping_never_echoes_upstream_text() {
    let _locale = crate::i18n::locale_lock();
    let throttled = error(Some(&FetchResponse {
        status: 429,
        body: r#"{"error":{"code":"too_many_requests","message":"hunter2"}}"#.into(),
        retry_after: Some(7),
    }));
    assert!(throttled.0.contains('7') && !throttled.0.contains("hunter2") && throttled.1.is_none());
    let unknown = error(Some(&response(
        400,
        r#"{"error":{"code":"weird","message":"hunter2"}}"#,
    )));
    assert_eq!(unknown.0, t("firstRun.error.unknown"));
    assert!(!unknown.0.contains("hunter2") && unknown.1.is_none());
    let invalid = error(Some(&response(
        400,
        r#"{"error":{"code":"provider_form_invalid","message":"field \"region\" bad hunter2"}}"#,
    )));
    assert_eq!(invalid.0, t("firstRun.error.form"));
    assert_eq!(invalid.1.as_deref(), Some("region"));
    assert!(!invalid.0.contains("hunter2"));
}
#[test]
fn catalogue_retry_empty_and_host_only() {
    let mut rt = Runtime::new(state("/"), crate::app::view, (1280., 760.), Env::new(false, 1.));
    rt.frame(0.);
    finish(&mut rt, Action::Load, 502, "{}");
    assert!(has(&rt, "first-run-retry"));
    rt.update(|s, _| dispatch(s, Action::Load));
    finish(&mut rt, Action::Load, 200, r#"{"providers":[]}"#);
    assert!(has(&rt, "first-run-verify"));
    rt.update(|s, _| dispatch(s, Action::Load));
    finish(&mut rt, Action::Load, 200, PROVIDERS);
    rt.update(|s, _| select(s, 1, 2));
    rt.frame(0.016);
    assert!(!has(&rt, "provider-key-input") && !has(&rt, "oauth-start"));
}
