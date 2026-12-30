use super::*;
use rune::{Env, Runtime};
const DATA: &str = r#"{"facts":[{"id":"a","kind":"profile","topic":"User","trust":"observed","status":"active","tags":["Blue"],"text":"<img>","source":{"sessionID":"chat 1"}},{"id":"b","kind":"episode","trust":"explicit","status":"deleted","text":"new note","supersedes":["a"],"scope":"own"}],"audit":[{"action":"update","ids":["a","b"],"reason":"applied 2 update(s)","actor":"wrong"},{"action":"update","ids":["a","b"],"reason":"applied 1 update(s)","actor":"owner"}]}"#;
fn ready() -> AppState {
    let mut s = AppState::from_url("/memory");
    let m = &mut s.memory;
    (m.facts, m.audit) = loaded(DATA).unwrap();
    m.ready = true;
    m.index();
    s
}
fn runtime(app: AppState) -> Runtime<AppState> {
    let mut rt = Runtime::new(app, crate::app::view, (1280., 900.), Env::new(false, 1.));
    rt.frame(0.016);
    rt
}
fn ids(rt: &mut Runtime<AppState>, expected: &[&str]) {
    rt.frame(0.016);
    for &id in expected {
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.test_id.as_deref() == Some(id)),
            "{id}"
        )
    }
}
#[test]
fn invalid_or_ambiguous_never_actionable() {
    for raw in [
        "null",
        "{}",
        r#"{"audit":[],"facts":[{}]}"#,
        &DATA.replace("\"id\":\"b\"", "\"id\":\"a\""),
        &DATA.replace("\"id\":\"a\"", "\"id\":\"..\""),
        &DATA.replace("[\"Blue\"]", "[1]"),
    ] {
        assert!(loaded(raw).is_none())
    }
}
#[test]
fn provenance_and_filter_composition() {
    let mut m = ready().memory;
    assert_eq!(m.actor(&m.facts[0]), "");
    assert_eq!(m.actor(&m.facts[1]), "owner");
    assert_eq!(m.reverse("a"), ["b"]);
    m.facts[1].actor = "system".into();
    m.index();
    assert_eq!(m.actor(&m.facts[1]), "system");
    assert_eq!(effective("active".into(), 2., 2.), "expired");
    assert_eq!(effective("deleted".into(), 2., 3.), "deleted");
    assert_eq!(effective("active".into(), f64::NAN, 3.), "active");
    m.filters.topic = TextEdit::new(" blU ");
    m.filters.search = TextEdit::new(" CHAT 1 ");
    m.filters.values = ["profile", "observed", "active", ""].map(String::from);
    assert_eq!(m.shown()[0].id, "a");
    m.filters.values[3] = "shared".into();
    assert!(m.shown().is_empty());
    assert_eq!(
        m.filters.url(),
        "/api/memory/search?search=CHAT+1&kind=profile&trust=observed&status=active&topicTag=blU&scope=shared"
    );
    m.filters = Default::default();
    assert_eq!(m.filters.url(), "/api/memory/search");
    m.filters.search = TextEdit::new("ä +&~*");
    assert_eq!(
        m.filters.url(),
        "/api/memory/search?search=%C3%A4+%2B%26%7E*"
    );
}
#[test]
fn requests_guard_drafts_and_preserve_new_input() {
    let get = Job::Load(1).request();
    assert_eq!(get.method, "GET");
    assert_eq!(get.url, "/api/memory");
    assert!(get.body.is_none());
    let mut d = Draft {
        editing: true,
        body: TextEdit::new("x\""),
        topic: TextEdit::new(" y "),
        ..Default::default()
    };
    let job = Job::Write(d.begin("a/b ?", false).unwrap());
    let req = job.request();
    assert_eq!(req.url, "/api/memory/a%2Fb%20%3F");
    assert_eq!(req.method, "PATCH");
    assert_eq!(req.body.unwrap(), r#"{"text":"x\"","topic":" y "}"#);
    assert!(d.begin("a", false).is_none());
    d.body = TextEdit::new("newer");
    let Job::Write(w) = job else { unreachable!() };
    assert!(!d.finish(&w, true));
    assert!(d.editing);
    assert_eq!(d.body.text, "newer");
    d.edit_reason = TextEdit::new("  why ");
    let job = Job::Write(d.begin("a", false).unwrap());
    assert!(job.request().body.unwrap().contains(r#""reason":"why""#));
    let Job::Write(w) = job else { unreachable!() };
    assert!(!d.finish(&w, false));
    assert_eq!(d.error, Some("memory.saveFailed"));
    d.deleting = true;
    d.reason = TextEdit::new("  ");
    assert!(d.begin("a", true).is_none());
    d.reason = TextEdit::new("  reason  ");
    let job = Job::Write(d.begin("a", true).unwrap());
    let req = job.request();
    assert_eq!(req.method, "DELETE");
    assert_eq!(req.body.unwrap(), r#"{"reason":"reason"}"#);
    let Job::Write(w) = job else { unreachable!() };
    d.reason = TextEdit::new("later");
    assert!(!d.finish(&w, true));
    assert!(d.deleting);
}
#[test]
fn states_and_route_exclusive_announcer() {
    let app = AppState::from_url("/memory");
    assert!(app.history.pending);
    let mut rt = runtime(app);
    ids(
        &mut rt,
        &[
            "nav-memory",
            "memory-export",
            "memory-data-notice",
            "memory-data-settings-link",
            "memory-loading",
            "memory-showing",
            "memory-jump-announcement",
        ],
    );
    rt.update(|s, tx| {
        assert!(browser::complete(
            s,
            tx,
            s.memory.visit,
            Job::Load(s.memory.load),
            None
        ))
    });
    ids(&mut rt, &["memory-error"]);
    rt.update(|s, tx| {
        retry(s, tx);
        assert!(browser::complete(
            s,
            tx,
            s.memory.visit,
            Job::Load(s.memory.load),
            Some(r#"{"facts":[],"audit":[]}"#)
        ))
    });
    ids(&mut rt, &["memory-empty", "memory-prune", "memory-audit"]);
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("memory-jump-announcement"));
    assert!(!tree.contains("approvals-status"));
    assert!(!tree.contains("search-status"));
}
#[test]
fn archive_actions_and_jump_focus() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime(ready());
    ids(
        &mut rt,
        &[
            "memory-row",
            "memory-search-full",
            "memory-filter-search",
            "memory-filter-kind",
            "memory-filter-trust",
            "memory-filter-status",
            "memory-filter-scope",
            "memory-filter-topic",
            "memory-chain-link",
            "memory-actor",
            "memory-tags",
            "memory-own-notes",
            "memory-scope",
            "memory-text",
            "memory-archive-region",
            "memory-edit",
            "memory-delete-toggle",
        ],
    );
    rt.update(|s, tx| act(s, tx, "b", Action::Jump));
    rt.frame(0.016);
    assert!(rt.state.memory.jump_message.contains("new note"));
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some("memory-edit-b"))
    );
    rt.update(|s, tx| act(s, tx, "b", Action::Edit));
    ids(
        &mut rt,
        &[
            "memory-edit-text",
            "memory-edit-topic",
            "memory-edit-reason",
            "memory-save",
        ],
    );
    rt.update(|s, tx| {
        act(s, tx, "b", Action::CancelEdit);
        act(s, tx, "b", Action::DeleteToggle)
    });
    ids(
        &mut rt,
        &[
            "memory-delete-reason",
            "memory-delete",
            "memory-delete-cancel",
        ],
    );
    rt.update(|s, tx| act(s, tx, "absent", Action::Jump));
    ids(&mut rt, &["memory-no-matches"]);
    assert_eq!(rt.state.memory.jump_message, t("memory.jump.notFound"));
}
#[test]
fn full_is_immediate_only_window_count_is_debounced() {
    let mut rt = runtime(ready());
    rt.update(|s, tx| {
        let visit = s.memory.visit;
        search(s, tx);
        let first = s.memory.query;
        s.memory.filters.search = TextEdit::new("note");
        changed(s, tx);
        let ticket = s.memory.count_ticket;
        assert!(s.memory.searching);
        assert!(s.memory.count_text().is_empty());
        assert!(!browser::settle_count(&mut s.memory, visit, ticket - 1));
        assert!(browser::settle_count(&mut s.memory, visit, ticket));
        assert!(!s.memory.count_text().is_empty());
        assert!(!browser::complete(
            s,
            tx,
            visit,
            Job::Search(first, String::new()),
            None
        ));
        assert!(browser::complete(
            s,
            tx,
            visit,
            Job::Search(s.memory.query, String::new()),
            Some(r#"{"facts":[],"total":2,"truncated":true,"scanTruncated":true}"#)
        ));
    });
    ids(
        &mut rt,
        &[
            "memory-search-exit",
            "memory-search-truncated",
            "memory-search-scan-truncated",
            "memory-search-status",
        ],
    );
    rt.update(|s, tx| {
        search(s, tx);
        assert!(browser::complete(
            s,
            tx,
            s.memory.visit,
            Job::Search(s.memory.query, String::new()),
            None
        ));
        assert!(s.memory.search_failed);
        assert_eq!(s.memory.shown().len(), 1);
        exit(s, tx);
        assert!(!s.memory.full)
    });
}
#[test]
fn identity_route_and_load_fences() {
    let mut rt = runtime(ready());
    rt.update(|s, tx| {
        let visit = s.memory.visit;
        let ticket = s.memory.load;
        reload(s);
        assert!(!browser::complete(s, tx, visit, Job::Load(ticket), None));
        crate::history::identity_boundary(s);
        assert!(s.memory.facts.is_empty());
        assert!(!browser::complete(
            s,
            tx,
            visit,
            Job::Load(ticket),
            Some(DATA)
        ));
        let next = s.memory.visit;
        s.apply_url("/search");
        s.apply_url("/memory");
        assert!(!browser::complete(s, tx, next, Job::Preview(1), None));
        assert!(!browser::complete(s, tx, next, Job::Load(1), Some(DATA)));
    });
}
#[test]
fn success_refreshes_server_truth_without_stealing_focus() {
    let mut rt = runtime(ready());
    rt.update(|s, tx| act(s, tx, "a", Action::Edit));
    rt.frame(0.016);
    rt.update(|s, tx| {
        tx.focus("memory-edit-b", false);
        s.memory.drafts.get_mut("a").unwrap().body = TextEdit::new("pending");
    });
    rt.frame(0.016);
    rt.update(|s, tx| {
        let m = &mut s.memory;
        let load = m.load;
        let visit = m.visit;
        let d = m.drafts.get_mut("a").unwrap();
        let job = Job::Write(d.begin("a", false).unwrap());
        assert!(browser::complete(s, tx, visit, job, Some("{}")));
        assert!(s.memory.load > load);
        assert_eq!(s.memory.facts[0].text, "<img>");
        assert!(!s.memory.drafts["a"].editing);
    });
    rt.frame(0.016);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some("memory-edit-b"))
    );
}
#[test]
fn delete_failure_then_success_restores_invoker_then_neighbor() {
    let mut rt = runtime(ready());
    rt.update(|s, tx| {
        act(s, tx, "a", Action::DeleteToggle);
        s.memory.drafts.get_mut("a").unwrap().reason = TextEdit::new("why")
    });
    rt.frame(0.016);
    for (ok, target) in [(false, "memory-delete-a"), (true, "memory-edit-b")] {
        rt.update(|_, tx| tx.focus("memory-row-a", false));
        rt.frame(0.016);
        rt.update(|s, tx| {
            let visit = s.memory.visit;
            let d = s.memory.drafts.get_mut("a").unwrap();
            let job = Job::Write(d.begin("a", true).unwrap());
            assert!(browser::complete(
                s,
                tx,
                visit,
                job,
                ok.then_some(r#"{"ok":true}"#)
            ));
            assert_eq!(s.memory.drafts["a"].deleting, !ok);
        });
        rt.frame(0.016);
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.focused && e.key.as_deref() == Some(target)),
            "{target}"
        );
    }
}
#[test]
fn full_jump_waits_for_matching_response() {
    let mut rt = runtime(ready());
    rt.update(|s, tx| {
        search(s, tx);
        act(s, tx, "b", Action::Jump);
        assert!(s.memory.jump_message.is_empty())
    });
    rt.frame(0.016);
    rt.update(|s, tx| {
        let visit = s.memory.visit;
        let ticket = s.memory.query;
        let data = DATA.replace("\"audit\":", "\"total\":2,\"audit\":");
        assert!(!browser::complete(
            s,
            tx,
            visit,
            Job::Search(ticket - 1, String::new()),
            None
        ));
        assert!(browser::complete(
            s,
            tx,
            visit,
            Job::Search(ticket, String::new()),
            Some(&data)
        ));
    });
    rt.frame(0.016);
    assert!(rt.state.memory.jump_message.contains("new note"));
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some("memory-edit-b"))
    );
}
fn node_by_key<'a>(
    node: &'a rune::rune_json::Value,
    key: &str,
) -> Option<&'a rune::rune_json::Value> {
    if node.get("key").and_then(rune::rune_json::Value::as_str) == Some(key) {
        return Some(node);
    }
    node.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| node_by_key(child, key))
}
#[test]
fn expiry_ms_parses_server_timestamps() {
    assert_eq!(expiry_ms("1970-01-01T00:00:00.000Z"), 0.);
    assert_eq!(expiry_ms("1970-01-01T01:00:00+01:00"), 0.);
    assert_eq!(expiry_ms("1970-01-01T00:00:00-01:30"), 5_400_000.);
    assert_eq!(expiry_ms("1970-01-02"), 86_400_000.);
    assert!(expiry_ms("").is_nan());
    assert!(expiry_ms("garbage").is_nan());
    assert!(expiry_ms("2020-13-01T00:00:00Z").is_nan());
}
#[test]
fn derived_expiry_filters_and_renders_on_any_target() {
    let _locale = crate::i18n::locale_lock();
    let mut s = ready();
    s.memory.facts[0].expires = "2000-01-01T00:00:00.000Z".into();
    s.memory.filters.values[2] = "expired".into();
    assert_eq!(s.memory.shown().len(), 1);
    assert_eq!(s.memory.shown()[0].id, "a");
    s.memory.filters.values[2] = "active".into();
    assert!(s.memory.shown().is_empty());
    s.memory.filters.values[2] = String::new();
    let mut rt = runtime(s);
    rt.frame(0.016);
    assert!(
        rt.accessibility_json()
            .to_string()
            .contains(t("memory.status.expired")),
        "row shows the derived expired label"
    );
}
#[test]
fn long_fact_text_and_audit_reason_render_in_full() {
    let mut s = ready();
    let text = format!("{}tail-end", "x".repeat(700));
    s.memory.facts[0].text = text.clone();
    let reason = format!("{}audit-tail", "y".repeat(300));
    s.memory.audit[0].reason = reason.clone();
    let mut rt = runtime(s);
    rt.frame(0.016);
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains(&text), "fact text is not truncated");
    assert!(tree.contains(&reason), "audit reason is not truncated");
}
#[test]
fn delete_toggle_carries_expanded_and_controls() {
    let mut rt = runtime(ready());
    let toggle = |rt: &Runtime<AppState>| {
        node_by_key(&rt.accessibility_json(), "memory-delete-toggle-a")
            .expect("delete toggle node")
            .clone()
    };
    let before = toggle(&rt);
    assert!(
        !before
            .get("states")
            .and_then(rune::rune_json::Value::as_array)
            .is_some_and(|states| states
                .iter()
                .any(|state| state.as_str() == Some("expanded"))),
        "collapsed toggle has no expanded state: {before}"
    );
    rt.update(|s, tx| act(s, tx, "a", Action::DeleteToggle));
    rt.frame(0.016);
    let after = toggle(&rt);
    assert!(
        after
            .get("states")
            .and_then(rune::rune_json::Value::as_array)
            .is_some_and(|states| states
                .iter()
                .any(|state| state.as_str() == Some("expanded"))),
        "open toggle is expanded: {after}"
    );
    assert_eq!(
        after
            .get("controls")
            .and_then(rune::rune_json::Value::as_array)
            .and_then(|ids| ids.first())
            .and_then(rune::rune_json::Value::as_str),
        Some("memory-delete-panel-a")
    );
}
#[test]
fn load_failure_clears_row_drafts() {
    let mut rt = runtime(ready());
    rt.update(|s, tx| {
        act(s, tx, "a", Action::Edit);
        assert!(s.memory.drafts.contains_key("a"));
        let visit = s.memory.visit;
        let ticket = s.memory.load;
        assert!(browser::complete(s, tx, visit, Job::Load(ticket), None));
    });
    assert!(rt.state.memory.drafts.is_empty());
    assert!(rt.state.memory.failed);
}
#[test]
fn no_matches_copy_branches_on_completed_full_search() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime(ready());
    // Searching state (React `fullActive` false) keeps the loaded-window copy.
    rt.update(|s, tx| {
        s.memory.filters.search = TextEdit::new("zzz-no-match");
        changed(s, tx);
        search(s, tx);
        assert!(s.memory.searching && s.memory.result.is_none());
    });
    rt.frame(0.016);
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains(t("memory.filter.noMatches")));
    assert!(!tree.contains(t("memory.search.noMatches")));
    // Completed full search with zero results switches to the archive copy.
    rt.update(|s, tx| {
        let visit = s.memory.visit;
        let ticket = s.memory.query;
        assert!(browser::complete(
            s,
            tx,
            visit,
            Job::Search(ticket, String::new()),
            Some(r#"{"facts":[],"total":0,"truncated":false,"scanTruncated":false}"#)
        ));
        assert!(s.memory.result.is_some());
    });
    rt.frame(0.016);
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains(t("memory.search.noMatches")));
    assert!(!tree.contains(t("memory.filter.noMatches")));
}
#[test]
fn save_disabled_over_500_utf16_units_and_reenabled() {
    // Unit boundary: UTF-16 units, not chars/bytes (astral chars count 2).
    let mut draft_at = |units_reason: String| {
        let mut d = Draft {
            editing: true,
            ..Default::default()
        };
        d.edit_reason = TextEdit::new(&units_reason);
        d
    };
    let mut at_limit = draft_at("a".repeat(500));
    assert!(!at_limit.edit_reason_over_limit());
    assert!(at_limit.begin("a", false).is_some());
    let mut astral_at_limit = draft_at("\u{1F600}".repeat(250));
    assert!(!astral_at_limit.edit_reason_over_limit());
    assert!(astral_at_limit.begin("a", false).is_some());
    let mut over = draft_at(format!("{}😀", "a".repeat(499)));
    assert_eq!(over.edit_reason.text.chars().count(), 500);
    assert!(over.edit_reason_over_limit());
    assert!(over.begin("a", false).is_none());
    assert!(!over.busy);
    // View: Save is disabled and unfocusable over the limit, like Delete.
    let mut rt = runtime(ready());
    rt.update(|s, tx| act(s, tx, "a", Action::Edit));
    rt.frame(0.016);
    let save_state = |rt: &Runtime<AppState>| {
        let elements = rt.elements();
        let el = elements
            .iter()
            .find(|e| e.key.as_deref() == Some("memory-save-a"))
            .expect("save button");
        (el.disabled, el.focusable)
    };
    assert_eq!(save_state(&rt), (false, true));
    rt.update(|s, _| {
        s.memory.drafts.get_mut("a").unwrap().edit_reason =
            TextEdit::new(&format!("{}😀", "a".repeat(499)));
    });
    rt.frame(0.016);
    assert_eq!(save_state(&rt), (true, false));
    rt.update(|s, tx| {
        act(s, tx, "a", Action::Save);
        let d = &s.memory.drafts["a"];
        assert!(d.editing && !d.busy, "over-limit save never begins");
    });
    // Shrinking back to the limit re-enables Save and lets it begin.
    rt.update(|s, _| {
        s.memory.drafts.get_mut("a").unwrap().edit_reason = TextEdit::new(&"a".repeat(500));
    });
    rt.frame(0.016);
    assert_eq!(save_state(&rt), (false, true));
    rt.update(|s, tx| {
        act(s, tx, "a", Action::Save);
        assert!(s.memory.drafts["a"].busy, "at-limit save begins");
    });
}
