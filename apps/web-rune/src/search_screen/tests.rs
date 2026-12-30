//! State-machine, normalization and accessibility tests for `/search`.

use super::*;
use crate::i18n;
use rune::{Env, Runtime, rune_json::Value};

pub(super) const ALL_AVAILABLE: [bool; 4] = [true; 4];
const SAMPLE_FIXTURE: &str = r#"{
  "query": "alpha",
  "available": ["chats", "workspace", "apps"],
  "groups": [
    {"source": "chats", "state": "ok", "total": 2, "hits": [
      {"source": "chats", "id": "chat-ses_1", "title": "Alpha chat", "sessionID": "ses_1", "archived": true},
      {"source": "chats", "id": "message-msg_1", "title": "Alpha chat", "snippet": "We talked about alpha.", "sessionID": "ses_1", "messageID": "msg_1"}
    ]},
    {"source": "workspace", "state": "ok", "total": 1, "hits": [
      {"source": "workspace", "id": "file-src/alpha.ts", "title": "src/alpha.ts", "path": "src/alpha.ts"}
    ]},
    {"source": "web", "state": "disabled", "total": 0, "hits": []},
    {"source": "apps", "state": "failed", "total": 1, "hits": [
      {"source": "apps", "id": "app-github", "title": "GitHub", "app": "github", "appKind": "server", "status": "needs_auth"}
    ]}
  ]
}"#;

pub(super) fn sample() -> Response {
    model::normalize(SAMPLE_FIXTURE).expect("valid fixture")
}

/// Fires the armed debounce and delivers a response for that generation.
pub(super) fn load(s: &mut State, response: Response) {
    let generation = s.pending_timer.expect("debounce armed");
    assert!(s.fire(generation).is_some());
    s.finish(generation, Some(response));
}

pub(super) fn tree(rt: &mut Runtime<AppState>) -> Value {
    rt.frame(1. / 60.);
    rt.accessibility_json()
}

pub(super) fn node<'a>(tree: &'a Value, key: &str) -> Option<&'a Value> {
    if tree.get("key").and_then(Value::as_str) == Some(key) {
        return Some(tree);
    }
    tree.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| node(child, key))
}

fn states(tree: &Value, key: &str) -> Vec<String> {
    node(tree, key)
        .and_then(|n| n.get("states"))
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn has_state(tree: &Value, key: &str, flag: &str) -> bool {
    states(tree, key).iter().any(|s| s == flag)
}

pub(super) fn text_in_tree(tree: &Value) -> String {
    tree.to_string()
}

#[test]
fn initial_state_is_chat_only_idle() {
    let s = State::default();
    assert_eq!(s.query_text(), "");
    assert!(s.selected[Source::Chats.index()]);
    assert!(!s.selected[Source::Web.index()]);
    assert_eq!(s.available, ALL_AVAILABLE);
    assert_eq!(s.status, Status::Idle);
    assert!(s.response.is_none());
    assert!(!s.uncommitted());
    assert!(s.idle_prompt());
    assert!(!s.no_sources());
    assert!(!s.web_hint());
    assert_eq!(s.request_sources(), vec![Source::Chats]);
}

#[test]
fn url_arrival_commits_query_and_scope_all() {
    let mut s = State::default();
    assert!(s.on_url("/search?scope=all&q=alpha+one%20two", true, true));
    assert_eq!(s.trimmed(), "alpha one two");
    assert_eq!(s.committed, "alpha one two");
    assert!(!s.uncommitted());
    assert_eq!(s.selected_sources(), SOURCES.to_vec());
    let g = s.pending_timer.expect("debounce armed");
    let request = s.fire(g).expect("request");
    assert_eq!(
        request.url,
        model::search_request("alpha one two", &SOURCES).url
    );
    assert_eq!(s.status, Status::Loading);
    assert!(s.on_url("/search?scope=all&q=alpha+one%20two#top", true, false) == false);
}

#[test]
fn bare_search_query_commits_chat_only_request() {
    let mut s = State::default();
    assert!(s.on_url("https://example.test/search?q=alpha", true, true));
    let g = s.pending_timer.unwrap();
    assert_eq!(
        s.fire(g).unwrap().url,
        model::search_request("alpha", &[Source::Chats]).url
    );
}

#[test]
fn typing_is_debounced_uncommitted_and_gates_web() {
    assert_eq!(model::DEBOUNCE_MS, 250);
    let mut s = State::default();
    s.on_url("/search?scope=all&q=alpha", true, true);
    let first = s.pending_timer.unwrap();
    assert!(s.fire(first).is_some());
    s.finish(first, Some(sample()));
    assert_eq!(s.status, Status::Ready);
    assert_eq!(s.available, [true, true, false, true]);

    // A fresh typed query (as if a deployment with web available) stays
    // uncommitted; web is withheld until Enter.
    s.available = ALL_AVAILABLE;
    s.query = super::edit_for("beta");
    assert_eq!(s.on_edit(), "/search?scope=all&q=beta");
    assert!(s.uncommitted());
    assert!(s.web_hint());
    assert_eq!(
        s.request_sources(),
        vec![Source::Chats, Source::Workspace, Source::Apps]
    );
    let typed = s.pending_timer.unwrap();
    assert!(s.fire(typed - 1).is_none(), "stale timer must not fire");
    assert_eq!(
        s.fire(typed).unwrap().url,
        model::search_request("beta", &[Source::Chats, Source::Workspace, Source::Apps]).url
    );

    s.submit();
    assert_eq!(s.committed, "beta");
    assert!(!s.uncommitted());
    assert!(!s.web_hint());
    assert_eq!(s.attempt, 1);
    assert_eq!(s.request_sources(), SOURCES.to_vec());
}

#[test]
fn cleared_query_resets_to_idle_and_removes_url_param() {
    let mut s = State::default();
    s.on_url("/search?scope=all&q=alpha", true, true);
    load(&mut s, sample());
    s.query = super::edit_for("   ");
    assert_eq!(s.on_edit(), "/search?scope=all");
    assert_eq!(s.status, Status::Idle);
    assert!(s.response.is_none());
    assert!(s.pending_timer.is_none());
    assert!(!s.uncommitted());
    assert!(s.idle_prompt());
}

#[test]
fn host_narrowing_drops_unavailable_without_widening_choice_or_looping() {
    let mut s = State::default();
    s.on_url("/search?scope=all&q=alpha", true, true);
    load(&mut s, sample());
    assert_eq!(s.available, [true, true, false, true]);
    // The selection still holds all four; only the request is narrowed.
    assert_eq!(s.selected_sources(), SOURCES.to_vec());
    assert!(s.pending_timer.is_none() && s.in_flight.is_none());
    assert_eq!(s.attempt, 0);
    assert_eq!(
        s.request_sources(),
        vec![Source::Chats, Source::Workspace, Source::Apps]
    );
    s.retry();
    assert_eq!(s.attempt, 1);
    assert_eq!(
        s.fire(s.pending_timer.unwrap()).unwrap().url,
        model::search_request("alpha", &[Source::Chats, Source::Workspace, Source::Apps]).url
    );
    // Availability learned from the response never retriggers a query loop.
    assert!(s.pending_timer.is_none());
}

#[test]
fn stale_response_cannot_overwrite_newer_answer() {
    let mut s = State::default();
    s.on_url("/search?scope=all&q=alpha", true, true);
    let old = s.pending_timer.unwrap();
    assert!(s.fire(old).is_some());
    s.query = super::edit_for("beta");
    s.on_edit();
    let new = s.pending_timer.unwrap();
    assert!(s.fire(new).is_some());
    let mut beta = sample();
    beta.query = "beta".into();
    assert!(s.finish(new, Some(beta)));
    assert_eq!(s.response.as_ref().unwrap().query, "beta");
    assert!(!s.finish(old, Some(sample())));
    assert_eq!(s.response.as_ref().unwrap().query, "beta");
    assert_eq!(s.status, Status::Ready);
}

#[test]
fn toggle_keeps_last_requestable_source_and_canonical_order() {
    let mut s = State::default();
    s.on_url("/search?scope=all&q=alpha", true, true);
    load(&mut s, sample());
    // With web unavailable, chats is the last requestable source even though
    // web stays selected in the user's choice.
    for source in [Source::Workspace, Source::Apps, Source::Chats] {
        s.toggle(source);
    }
    assert_eq!(s.selected_sources(), vec![Source::Chats, Source::Web]);
    assert!(!s.can_toggle_off(Source::Chats));
    assert_eq!(s.requestable(), vec![Source::Chats]);

    // With all four available, toggling down to the final source is blocked.
    let mut s = State::default();
    s.on_url("/search?scope=all&q=alpha", true, true);
    s.available = ALL_AVAILABLE;
    for source in [Source::Apps, Source::Web, Source::Workspace, Source::Chats] {
        s.toggle(source);
    }
    assert_eq!(s.selected_sources(), vec![Source::Chats]);
    s.toggle(Source::Workspace);
    assert_eq!(s.selected_sources(), vec![Source::Chats, Source::Workspace]);
}

#[test]
fn same_route_scope_change_resets_selection_without_committing_typing() {
    let mut s = State::default();
    s.on_url("/search?q=alpha", true, true);
    assert_eq!(s.selected_sources(), vec![Source::Chats]);
    s.query = super::edit_for("beta");
    s.on_edit();
    assert!(s.uncommitted());
    assert!(s.on_url("/search?scope=all&q=beta", true, false));
    assert_eq!(s.selected_sources(), SOURCES.to_vec());
    assert!(
        s.uncommitted(),
        "typed query stays uncommitted on scope change"
    );
    assert_eq!(
        s.request_sources(),
        vec![Source::Chats, Source::Workspace, Source::Apps]
    );
    assert!(s.on_url("/search?scope=chats&q=beta", true, false));
    assert_eq!(s.selected_sources(), vec![Source::Chats]);
}

#[test]
fn off_route_invalidation_and_unarchive_transitions() {
    let mut s = State::default();
    s.on_url("/search?q=alpha", true, true);
    let old = s.pending_timer.unwrap();
    assert!(!s.on_url("/settings/models", false, true));
    assert!(s.fire(old).is_none());
    assert_eq!(s.status, Status::Idle);
    assert!(s.response.is_none());
    assert!(!s.begin_unarchive(""));
    assert!(s.begin_unarchive("ses_1"));
    assert!(!s.begin_unarchive("ses_2"));
    let generation = s.generation;
    assert!(s.finish_unarchive(s.visit, "ses_1", false));
    assert!(s.unarchive_failed && !s.unarchiving);
    assert!(s.begin_unarchive("ses_1"));
    assert!(s.finish_unarchive(s.visit, "ses_1", true));
    assert!(s.unarchived.contains("ses_1") && !s.unarchive_failed);
    assert_eq!(s.generation, generation);
}

#[test]
fn normalization_groups_hits_and_keeps_unknown_status_verbatim() {
    let response = sample();
    assert_eq!(response.query, "alpha");
    assert_eq!(
        response.available,
        vec![Source::Chats, Source::Workspace, Source::Apps]
    );
    assert_eq!(response.groups.len(), 4);
    assert_eq!(response.total(), 4);
    assert!(response.show_groups());
    assert_eq!(response.groups[2].state, GroupState::Disabled);
    assert_eq!(response.groups[3].state, GroupState::Failed);
    assert_eq!(
        response.groups[3].hits[0].status.as_deref(),
        Some("needs_auth")
    );
    assert_eq!(
        model::status_key("needs_auth"),
        Some("search.status.needsAuth")
    );
    assert_eq!(model::status_key("unknown_host_status"), None);

    let custom = model::normalize(
        r#"{"query":"q","available":["apps"],"groups":[{"source":"apps","state":"ok","total":1,"hits":[
            {"source":"apps","id":"x","title":"X","app":"mcp","appKind":"skill","status":"mystery"}
        ]}]}"#,
    )
    .unwrap();
    assert_eq!(custom.groups[0].hits[0].status.as_deref(), Some("mystery"));
    assert_eq!(custom.groups[0].hits[0].app_kind.as_deref(), Some("skill"));
    assert!(model::normalize("not json").is_none());
    assert!(model::normalize("[]").is_none());
    assert!(
        model::normalize(
            r#"{"available":["unknown"],"groups":[{"source":"bogus","state":"ok","hits":[]}]}"#
        )
        .is_some()
    );
}

#[test]
fn empty_ok_groups_are_hidden_but_failed_or_disabled_groups_show() {
    let only_ok = model::normalize(
        r#"{"query":"none","available":["chats"],"groups":[{"source":"chats","state":"ok","total":0,"hits":[]}]}"#,
    )
    .unwrap();
    assert!(!only_ok.show_groups());
    assert!(sample().show_groups());
}

#[test]
fn query_encoding_and_request_builders_match_contracts() {
    assert_eq!(
        model::parse_query("/search?scope=all&q=a+b%20c&extra=1#frag"),
        (Some("a b c".into()), Some("all".into()))
    );
    assert_eq!(model::parse_query("/search"), (None, None));
    assert_eq!(
        model::url_for(Some("all"), "beta query"),
        "/search?scope=all&q=beta+query"
    );
    assert_eq!(model::url_for(None, "   "), "/search");
    let request = model::search_request("  beta  ", &[Source::Chats, Source::Web]);
    assert_eq!(request.method, "GET");
    assert_eq!(request.url, "/api/search?q=beta&sources=chats,web&limit=20");
    assert!(request.body.is_none());
    let unarchive = model::unarchive_request("a/b c");
    assert_eq!(unarchive.method, "PATCH");
    assert_eq!(unarchive.url, "/api/sessions/a%2Fb%20c");
    assert_eq!(unarchive.body.as_deref(), Some(r#"{"archived":false}"#));
}

#[test]
fn route_leave_and_reopen_drops_prior_selection_and_commits_url_query() {
    let mut app = AppState::from_url("/search");
    assert_eq!(app.search.request_sources(), vec![Source::Chats]);
    app.search.toggle(Source::Web);
    assert!(app.search.selected[Source::Web.index()]);
    app.apply_url("/");
    assert_eq!(app.search.selected_sources(), vec![Source::Chats]);
    assert_eq!(app.search.available, ALL_AVAILABLE);
    assert_eq!(app.search.query_text(), "");
    assert_eq!(app.search.committed, "");
    app.apply_url("/search?q=private");
    assert_eq!(app.search.query_text(), "private");
    assert_eq!(app.search.committed, "private");
    assert_eq!(app.search.request_sources(), vec![Source::Chats]);
    let generation = app.search.pending_timer.unwrap();
    assert_eq!(
        app.search.fire(generation).unwrap().url,
        "/api/search?q=private&sources=chats&limit=20"
    );
}

#[test]
fn identity_boundary_drops_search_selection_and_query() {
    let mut app = AppState::from_url("/search?scope=all&q=alpha");
    app.search.toggle(Source::Workspace);
    crate::history::identity_boundary(&mut app);
    assert_eq!(app.search.selected_sources(), vec![Source::Chats]);
    assert_eq!(app.search.available, ALL_AVAILABLE);
    assert_eq!(app.search.query_text(), "");
    assert_eq!(app.search.committed, "");
    app.apply_url("/search?q=private");
    assert_eq!(app.search.request_sources(), vec![Source::Chats]);
}

#[test]
fn empty_source_timer_reports_visible_change() {
    let mut s = State::default();
    s.on_url("/search?scope=all&q=alpha", true, true);
    load(&mut s, sample());
    // Web-only choice with an uncommitted typed query: no requestable source.
    s.selected = [false, false, true, false];
    s.available = ALL_AVAILABLE;
    s.query = super::edit_for("beta");
    s.on_edit();
    let generation = s.pending_timer.unwrap();
    assert!(s.request_sources().is_empty());
    let (changed, request) = s.fire_with_change(generation);
    assert!(changed && request.is_none());
    assert_eq!(s.status, Status::Idle);
    assert!(s.response.is_none());
    assert!(s.web_hint() && !s.no_sources());
    let (changed, request) = s.fire_with_change(generation);
    assert!(!changed && request.is_none());
}

#[test]
fn ui_catalog_has_every_search_key_in_both_locales() {
    for locale in ["en", "de"] {
        let index = i18n::locale_index(locale);
        for key in [
            "search.title",
            "search.description",
            "search.label",
            "search.placeholder",
            "search.sources",
            "search.webHint",
            "search.unavailable",
            "search.lastSource",
            "search.prompt",
            "search.failed",
            "search.retry",
            "search.noResults",
            "search.resultCount",
            "search.noSources",
            "search.disabledHint",
            "search.groupCount",
            "search.groupFailed",
            "search.groupDisabled",
            "search.opensInNewTab",
            "search.kindServer",
            "search.kindTool",
            "search.kindSkill",
            "session.archivedBadge",
            "session.unarchive",
            "session.unarchiveTitle",
            "session.unarchiveFailed",
        ] {
            assert!(
                !i18n::text_in(index, i18n::key(key)).is_empty(),
                "{locale}:{key}"
            );
        }
    }
}

pub(super) fn app_at(url: &str) -> AppState {
    AppState::from_url(url)
}

#[test]
fn narrow_drawer_keeps_the_search_announcer_mounted() {
    let _locale = crate::i18n::locale_lock();
    let mut app = app_at("/search?scope=all&q=alpha");
    load(&mut app.search, sample());
    let count = i18n::format(
        i18n::key("search.resultCount"),
        &[
            ("count", i18n::Arg::Int(4)),
            ("query", i18n::Arg::Text("alpha")),
        ],
    );
    let mut rt = Runtime::new(app, crate::app::view, (320., 700.), Env::new(false, 1.));
    let ready = tree(&mut rt);
    assert_eq!(
        node(&ready, "search-status")
            .and_then(|n| n.get("name"))
            .and_then(Value::as_str),
        Some(count.as_str())
    );
    let _ = rt.accessibility_action("session-toggle", rune::a11y::Action::Click, None);
    let drawer = tree(&mut rt);
    assert_eq!(
        node(&drawer, "search-status")
            .and_then(|n| n.get("name"))
            .and_then(Value::as_str),
        Some(count.as_str())
    );
    assert!(has_state(&drawer, "search-status", "live-polite"));
    assert!(node(&drawer, "session-history").is_some());
    assert!(node(&drawer, "search-scroll-container").is_none());
}

#[test]
fn loading_skeleton_busy_and_unknown_status_passthrough() {
    let mut app = app_at("/search?scope=all&q=alpha");
    load(&mut app.search, sample());
    // Re-query keeps the previous response and marks the results container busy.
    app.search.retry();
    let generation = app.search.pending_timer.unwrap();
    assert!(app.search.fire(generation).is_some());
    let mut rt = Runtime::new(app, crate::app::view, (1280., 900.), Env::new(false, 1.));
    let busy = tree(&mut rt);
    assert!(has_state(&busy, "search-results", "busy"));
    assert!(node(&busy, "search-result-count").is_some());
    rt.update(|app, _| {
        app.search.response = None;
    });
    let loading = tree(&mut rt);
    assert!(node(&loading, "search-loading").is_none());
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.key.as_deref() == Some("search-loading"))
    );

    let unknown = model::normalize(
        r#"{"query":"alpha","available":["apps"],"groups":[{"source":"apps","state":"ok","total":1,"hits":[
            {"source":"apps","id":"x","title":"Custom","app":"mcp","status":"weird_host_state"}
        ]}]}"#,
    )
    .unwrap();
    rt.update(|app, _| {
        app.search.status = Status::Ready;
        app.search.response = Some(unknown);
    });
    let ready = tree(&mut rt);
    assert!(text_in_tree(&ready).contains("weird_host_state"));
}

#[test]
fn archived_hit_offers_unarchive_and_drops_marker_after_success() {
    let _locale = crate::i18n::locale_lock();
    let mut app = app_at("/search?scope=all&q=alpha");
    load(&mut app.search, sample());
    let mut rt = Runtime::new(app, crate::app::view, (1280., 900.), Env::new(false, 1.));
    rt.frame(1. / 60.);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.test_id.as_deref() == Some("search-unarchive"))
    );
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.test_id.as_deref() == Some("search-archived-badge"))
    );
    rt.update(|app, _| {
        let generation = app.search.visit;
        assert!(app.search.begin_unarchive("ses_1"));
        assert!(app.search.finish_unarchive(generation, "ses_1", false));
    });
    let failed = tree(&mut rt);
    assert!(text_in_tree(&failed).contains(i18n::text(i18n::key("session.unarchiveFailed"))));
    rt.update(|app, _| {
        let generation = app.search.visit;
        assert!(app.search.begin_unarchive("ses_1"));
        assert!(app.search.finish_unarchive(generation, "ses_1", true));
    });
    let done = tree(&mut rt);
    assert!(!text_in_tree(&done).contains(i18n::text(i18n::key("session.unarchiveFailed"))));
    assert!(
        !rt.elements()
            .iter()
            .any(|e| !e.exiting && e.test_id.as_deref() == Some("search-unarchive"))
    );
    assert!(
        !rt.elements()
            .iter()
            .any(|e| !e.exiting && e.test_id.as_deref() == Some("search-archived-badge"))
    );
}
