use super::*;
use crate::i18n;
use rune::rune_json::Value;
use rune::{Env, Runtime};

const SAMPLE: &str = r#"[
  {"id":"m1","sessionID":"ses_1","role":"user","created":1,"status":"complete",
   "parts":[{"type":"text","id":"p1","text":"Hello from the user"}]},
  {"id":"m2","sessionID":"ses_1","role":"assistant","created":2,"status":"complete",
   "parts":[
     {"type":"text","id":"p2","text":"Assistant reply"},
     {"type":"tool","id":"p3","callID":"c1","name":"web_search","status":"success","output":"Found it"},
     {"type":"artifact","id":"p4","artifactID":"a1","title":"Trip plan",
      "document":{"documentID":"d1","versionID":"v1","version":1,"kind":"markdown"}},
     {"type":"future-widget","id":"p5"}]},
  {"id":"m3","sessionID":"ses_1","role":"system","created":3,"status":"complete",
   "parts":[{"type":"text","id":"p6","text":"Context compacted."}]}
]"#;

fn sample() -> Vec<ChatMessage> {
    messages_from(200, SAMPLE).expect("sample parses")
}

#[test]
fn tolerant_parsing_covers_all_roles_and_bad_rows() {
    let messages = sample();
    assert_eq!(messages.len(), 3);
    assert_eq!(
        messages.iter().map(|m| m.role).collect::<Vec<_>>(),
        [Role::User, Role::Assistant, Role::System]
    );
    assert_eq!(messages[1].parts.len(), 4);
    assert!(matches!(
        messages[1].parts[1],
        ChatPart::Tool { ref name, .. } if name == "web_search"
    ));
    assert!(matches!(
        messages[1].parts[2],
        ChatPart::Artifact { ref document, .. } if document.is_some()
    ));
    assert!(matches!(
        messages[1].parts[3],
        ChatPart::Unknown { ref type_name, .. } if type_name == "future-widget"
    ));

    // Envelope form, plus one bad row of each flavour inside a sound list.
    let body = r#"{"messages":[
      {"id":"m1","sessionID":"s","role":"user","parts":[{"type":"text","id":"p","text":"hi"}]},
      {"id":"m1","sessionID":"s","role":"assistant","parts":[]},
      {"id":"m2","sessionID":"s","role":"command","parts":[]},
      {"sessionID":"s","role":"user","parts":[]},
      {"id":"m3","sessionID":"s","role":"assistant","parts":"nope","status":"bogus"},
      "junk"]}"#;
    let messages = messages_from(200, body).unwrap();
    assert_eq!(
        messages.len(),
        2,
        "duplicate keeps first, unknown role/id-less skipped"
    );
    assert_eq!(messages[0].role, Role::User);
    assert!(messages[1].parts.is_empty());
    assert_eq!(messages[1].status, MessageStatus::Unknown);

    for (status, body) in [
        (500, SAMPLE),
        (200, "garbage"),
        (200, "{}"),
        (200, r#"{"messages":{}}"#),
        (200, "null"),
    ] {
        assert_eq!(messages_from(status, body), None, "{status} {body}");
    }
    assert_eq!(messages_from(200, "[]"), Some(vec![]));

    // Parts: text defaults match the React snapshot reader; a nameless tool
    // and an artifact with a bogus document kind degrade as documented.
    let body = r#"[{"id":"m","sessionID":"s","role":"assistant","parts":[
      {"type":"text","id":"t"},
      {"type":"tool","id":"tool"},
      {"type":"error","id":"e"},
      {"type":"artifact","id":"a","artifactID":"x","title":"T",
       "document":{"documentID":"d","versionID":"v","version":0,"kind":"pdf"}}]}]"#;
    let messages = messages_from(200, body).unwrap();
    assert_eq!(messages[0].parts.len(), 3);
    assert!(matches!(&messages[0].parts[0], ChatPart::Text { text, .. } if text.is_empty()));
    assert!(matches!(&messages[0].parts[1], ChatPart::Error { message, .. } if message.is_empty()));
    assert!(matches!(
        &messages[0].parts[2],
        ChatPart::Artifact { document: None, .. }
    ));
}

#[test]
fn document_merge_and_session_title_are_best_effort() {
    let mut messages = messages_from(
        200,
        r#"[{"id":"m1","sessionID":"ses_1","role":"assistant",
           "parts":[{"type":"text","id":"orig","text":"Working on it"}]}]"#,
    )
    .unwrap();
    // Newest first, as the BFF returns them.
    let versions_body = r#"[
      {"versionID":"v2","documentID":"d1","contentID":"c2","title":"Two","version":2,
       "kind":"markdown","sessionID":"ses_1","messageID":"m1","createdAt":"2026-01-02"},
      {"versionID":"v1","documentID":"d1","contentID":"c1","title":"One","version":1,
       "kind":"markdown","sessionID":"ses_1","messageID":"m1","createdAt":"2026-01-01"},
      {"versionID":"v9","documentID":"d9","contentID":"c9","title":"Elsewhere","version":1,
       "kind":"text","sessionID":"ses_1","messageID":"missing","createdAt":"2026-01-03"},
      {"versionID":"bad","documentID":"d","contentID":"c","title":"Bad","version":1,
       "kind":"pdf","sessionID":"ses_1","messageID":"m1","createdAt":"2026-01-04"},
      {"documentID":"d","contentID":"c","title":"No version id","version":1,"kind":"text"}]"#;
    let versions = document_versions_from(200, versions_body);
    assert_eq!(versions.len(), 3, "bad kind / missing versionID dropped");
    assert!(document_versions_from(503, versions_body).is_empty());
    assert!(document_versions_from(200, "garbage").is_empty());

    messages = merge_document_parts(messages, &versions);
    let titles: Vec<&str> = messages[0]
        .parts
        .iter()
        .filter_map(|p| match p {
            ChatPart::Text { text, .. } => Some(text.as_str()),
            ChatPart::Artifact { title, .. } => Some(title.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(
        titles,
        ["Working on it", "One", "Two"],
        "oldest first, missing message ignored"
    );
    assert!(matches!(
        &messages[0].parts[2],
        ChatPart::Artifact { document, .. }
            if document.as_ref().is_some_and(|d| d.version_id == "v2" && d.version == 2)
    ));

    let sessions = r#"{"sessions":[{"id":"ses_2","title":"Other"},{"id":"ses_1","title":"Trip"}]}"#;
    assert_eq!(
        session_title_from(200, sessions, "ses_1").as_deref(),
        Some("Trip")
    );
    assert_eq!(session_title_from(200, sessions, "ses_9"), None);
    assert_eq!(
        session_title_from(200, r#"[{"id":"ses_1","title":""}]"#, "ses_1"),
        None
    );
    assert_eq!(session_title_from(500, sessions, "ses_1"), None);

    assert_eq!(
        super::model::messages_url("ses_1"),
        "/api/sessions/ses_1/messages"
    );
    assert_eq!(
        super::model::documents_url("a b"),
        "/api/artifacts/documents?sessionID=a%20b"
    );
}

#[test]
fn enter_start_and_apply_guards_are_stale_proof() {
    let mut s = ChatState::default();
    assert!(s.enter("ses_a", Some("m2")));
    let generation = s.generation;
    assert!(!s.enter("ses_a", Some("m2")), "same route is a no-op");
    assert_eq!(s.generation, generation);
    assert!(s.start_load().is_some());
    assert!(s.start_load().is_none(), "one flight per generation");

    let data = TranscriptData {
        messages: sample(),
        title: Some("Trip".into()),
        ..TranscriptData::default()
    };
    assert!(!s.apply_load(generation + 1, "ses_a", Some(data.clone())));
    assert!(!s.apply_load(generation, "ses_b", Some(data.clone())));
    assert_eq!(s.status, ChatLoadStatus::Loading);
    assert!(
        s.start_load().is_none(),
        "stale applies must not rearm or disarm"
    );
    assert!(s.apply_load(generation, "ses_a", Some(data)));
    assert_eq!(s.status, ChatLoadStatus::Ready);
    assert_eq!(s.title.as_deref(), Some("Trip"));

    // Same-session retarget after Ready: no refetch, highlight re-armed.
    s.highlight_applied = true;
    assert!(!s.enter("ses_a", Some("m1")));
    assert_eq!(s.generation, generation);
    assert!(!s.highlight_applied);
    assert_eq!(s.status, ChatLoadStatus::Ready);

    // Session switch invalidates everything from the old session.
    assert!(s.enter("ses_b", None));
    assert_eq!(s.status, ChatLoadStatus::Loading);
    assert!(s.messages.is_empty() && s.title.is_none() && s.target_message_id.is_none());
    assert!(s.start_load().is_some());
    assert!(!s.apply_load(generation, "ses_a", Some(TranscriptData::default())));
    assert!(
        s.start_load().is_none(),
        "new flight's arming survives the stale reply"
    );
    assert!(s.apply_load(s.generation, "ses_b", Some(TranscriptData::default())));
}

fn runtime(session: &str, target: Option<&str>) -> Runtime<AppState> {
    let mut state = AppState::default();
    state.apply_url(&format!("/c/{session}"));
    state.chat.enter(session, target);
    let size = (390., 1600.);
    let mut rt = Runtime::new(state, view, size, Env::new(false, 1.));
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

fn name<'a>(tree: &'a Value, key: &str) -> Option<&'a str> {
    find(tree, "key", key)?.get("name")?.as_str()
}

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}

fn focused_key(rt: &Runtime<AppState>) -> Option<String> {
    rt.elements()
        .iter()
        .find(|e| e.focused)
        .and_then(|e| e.key.clone())
}

fn finish(rt: &mut Runtime<AppState>, session: &str, result: Option<TranscriptData>) -> bool {
    let mut applied = false;
    rt.update(|state, tx| {
        let chat = &mut state.chat;
        let generation = chat.generation;
        applied = chat.finish_load(generation, session, result, tx);
    });
    applied
}

#[test]
fn loading_then_ready_highlight_focuses_once() {
    let _locale = i18n::locale_lock();
    let mut rt = runtime("ses_1", Some("m2"));
    let tree = rt.accessibility_json();
    // Decorative bars render but only the loading text should be announced.
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.key.as_deref() == Some("chat-skeleton"))
    );
    assert!(find(&tree, "key", "chat-skeleton").is_none());
    assert_eq!(name(&tree, STATUS), Some(t("chat.loading")));
    assert_eq!(name(&tree, HEADING), Some(t("app.route.chat")));

    assert!(finish(
        &mut rt,
        "ses_1",
        Some(TranscriptData {
            messages: sample(),
            title: Some("Trip".into()),
            ..TranscriptData::default()
        })
    ));
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    assert_eq!(name(&tree, HEADING), Some("Trip"));
    for text in [
        "Hello from the user",
        "Assistant reply",
        "web_search",
        "Found it",
        "Trip plan",
        "Context compacted.",
    ] {
        assert!(find(&tree, "name", text).is_some(), "{text}");
    }
    assert!(find(&tree, "name", t("chat.youSaid")).is_some());
    assert!(find(&tree, "name", t("chat.assistantSaid")).is_some());
    assert!(find(&tree, "name", t("memory.actor.system")).is_some());
    let unknown = i18n::format(
        i18n::key("render.unknownPart"),
        &[("type", i18n::Arg::Text("future-widget"))],
    );
    assert!(find(&tree, "name", &unknown).is_some(), "{unknown}");
    assert!(find(&tree, "key", "message-m2").is_some());
    assert_eq!(focused_key(&rt).as_deref(), Some("message-m2"));

    // Focus-once: later settles never steal focus back to the target.
    rt.update(|_, tx| tx.focus(HEADING, false));
    rt.frame(1. / 60.);
    rt.update(|state, tx| settle_highlight(state, tx));
    rt.frame(1. / 60.);
    assert_eq!(focused_key(&rt).as_deref(), Some(HEADING));
    assert!(rt.state.chat.highlight_applied);
}

#[test]
fn localized_recovery_status_and_focus() {
    let _locale = i18n::locale_lock();
    let original = i18n::active_locale();
    for locale in ["en", "de"] {
        i18n::set_locale(locale).unwrap();
        let mut rt = runtime("ses_1", None);
        assert_eq!(
            name(&rt.accessibility_json(), STATUS),
            Some(t("chat.loading"))
        );
        finish(&mut rt, "ses_1", None);
        rt.frame(0.);
        rt.update(|_, tx| tx.focus(RETRY, false));
        rt.frame(0.);
        rt.state.chat.start_load_inner(true).unwrap();
        finish(&mut rt, "ses_1", None);
        rt.frame(0.);
        assert_eq!(focused_key(&rt).as_deref(), Some(RETRY));
        assert_eq!(
            name(&rt.accessibility_json(), STATUS),
            Some(t("chat.loadFailed"))
        );
        let _ = rt.accessibility_action(RETRY, rune::a11y::Action::Click, None);
        rt.frame(0.);
        assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
        assert_eq!(
            name(&rt.accessibility_json(), STATUS),
            Some(t("chat.loading"))
        );
        finish(&mut rt, "ses_1", None);
        rt.frame(0.);
        assert_eq!(focused_key(&rt).as_deref(), Some(RETRY));
        rt.state.chat.start_load_inner(true).unwrap();
        finish(&mut rt, "ses_1", Some(Default::default()));
        rt.frame(0.);
        assert_eq!(focused_key(&rt).as_deref(), Some(HEADING));
        assert_eq!(
            name(&rt.accessibility_json(), STATUS),
            Some(t("chat.statusReady"))
        );
    }
    i18n::set_locale(original).unwrap();
}

#[test]
fn failed_load_retries_then_empty_settles_to_heading() {
    let _locale = i18n::locale_lock();
    let mut rt = runtime("ses_1", None);
    assert!(finish(&mut rt, "ses_1", None));
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    assert_eq!(name(&tree, STATUS), Some(t("chat.loadFailed")));
    assert_eq!(name(&tree, RETRY), Some(t("chat.retry")));

    let _ = rt.accessibility_action(RETRY, rune::a11y::Action::Click, None);
    rt.frame(0.);
    assert_eq!(rt.state.chat.status, ChatLoadStatus::Loading);
    assert!(rt.state.chat.retrying);
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    assert!(find(&rt.accessibility_json(), "key", STATUS).is_some());

    assert!(finish(&mut rt, "ses_1", Some(TranscriptData::default())));
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    assert_eq!(
        name(&tree, "chat-empty-heading"),
        Some(t("landing.heading"))
    );
    assert_eq!(
        name(&tree, "chat-empty-description"),
        Some(t("landing.description"))
    );
    assert_eq!(focused_key(&rt).as_deref(), Some(HEADING));
    assert!(!rt.state.chat.retrying);
}

#[test]
fn stale_finish_after_session_switch_never_applies() {
    let _locale = i18n::locale_lock();
    let mut rt = runtime("ses_a", Some("m1"));
    let mut applied = true;
    rt.update(|state, tx| {
        let old = state.chat.generation;
        assert!(state.chat.enter("ses_b", None));
        applied = state.chat.finish_load(
            old,
            "ses_a",
            Some(TranscriptData {
                messages: sample(),
                title: Some("Stale".into()),
                ..TranscriptData::default()
            }),
            tx,
        );
    });
    assert!(!applied);
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    assert!(find(&tree, "key", STATUS).is_some());
    assert_eq!(name(&tree, HEADING), Some(t("app.route.chat")));
    assert!(rt.state.chat.messages.is_empty());
}

#[test]
fn composer_accessible_names_follow_the_catalog() {
    let _locale = i18n::locale_lock();
    let original = i18n::active_locale();
    for locale in ["en", "de"] {
        i18n::set_locale(locale).unwrap();
        let mut rt = runtime("a", None);
        rt.update(|s, _| {
            s.chat.status = ChatLoadStatus::Ready;
            s.chat.submitting = true;
            s.chat.composer.edit = rune::TextEdit::new("draft");
        });
        rt.frame(0.016);
        let tree = rt.accessibility_json();
        assert_eq!(name(&tree, "input"), Some(t("composer.label")));
        assert_eq!(name(&tree, "send"), Some(t("composer.send")));
        assert_eq!(name(&tree, "stop"), Some(t("composer.stop")));
    }
    i18n::set_locale(original).unwrap();
}

#[test]
fn static_assistant_reply_uses_native_heading_and_mixed_reply_stays_literal() {
    let _locale = i18n::locale_lock();
    let mut rt = runtime("ses_1", None);
    let messages = messages_from(200, r###"[
      {"id":"m1","sessionID":"ses_1","role":"assistant","status":"complete",
       "parts":[{"type":"text","id":"p1","text":"## Summary"}]},
      {"id":"m2","sessionID":"ses_1","role":"assistant","status":"complete",
       "parts":[{"type":"text","id":"p2","text":"## Math\n\n$2+2$"}]},
      {"id":"m3","sessionID":"ses_1","role":"user","status":"complete",
       "parts":[{"type":"text","id":"p3","text":"## User source"}]},
      {"id":"m4","sessionID":"ses_1","role":"assistant","status":"streaming",
       "parts":[{"type":"text","id":"p4","text":"## Partial"}]},
      {"id":"m5","sessionID":"ses_1","role":"assistant","status":"complete",
       "parts":[{"type":"text","id":"p5","text":"## Tool result"},
                {"type":"tool","id":"t1","callID":"c1","name":"sample","status":"success","output":"Example"}]},
      {"id":"m6","sessionID":"ses_1","role":"assistant","status":"complete",
       "parts":[{"type":"text","id":"p6","text":"## Mixed text"},
                {"type":"text","id":"p7","text":"$2+2$"}]}
    ]"###).unwrap();
    assert!(finish(&mut rt, "ses_1", Some(TranscriptData {
        messages,
        ..TranscriptData::default()
    })));
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    let heading = find(&tree, "name", "Summary").expect("native heading");
    assert_eq!(heading.get("role").and_then(Value::as_str), Some("heading"));
    assert!(find(&tree, "name", "## Summary").is_none());
    assert_eq!(name(&tree, "chat-part-p2"), Some("## Math\n\n$2+2$"));
    assert_eq!(name(&tree, "chat-part-p3"), Some("## User source"));
    assert_eq!(name(&tree, "chat-part-p4"), Some("## Partial"));
    assert_eq!(name(&tree, "chat-part-p5"), Some("## Tool result"));
    assert_eq!(name(&tree, "chat-part-p6"), Some("## Mixed text"));
    assert_eq!(name(&tree, "chat-part-p7"), Some("$2+2$"));
}
