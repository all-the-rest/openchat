//! Rendering, focus and shared-history integration tests for `/search`.

use super::*;
use crate::i18n;
use rune::{Env, Key, KeyEvent, Mods, Runtime, rune_json::Value};

use super::tests::{ALL_AVAILABLE, app_at, has_state, load, node, sample, text_in_tree, tree};

fn runtime(app: AppState) -> Runtime<AppState> {
    Runtime::new(app, crate::app::view, (1280., 900.), Env::new(false, 1.))
}

fn focus(rt: &mut Runtime<AppState>, key: &str) {
    rt.frame(1. / 60.);
    if key == "input" {
        rt.update(|_, tx| tx.focus_in("search-query", "input", false));
    } else {
        assert!(
            rt.accessibility_action(key, rune::a11y::Action::Focus, None),
            "cannot focus {key}"
        );
    }
    rt.frame(1. / 60.);
}

/// ArrowDown delivered to the focused search input (physical + logical key,
/// as a browser does).
fn down_from_input(rt: &mut Runtime<AppState>) {
    rt.physical_input(rune::PhysicalInput::Key {
        key: rune::PhysicalKeyCode::ArrowDown,
        mods: Mods::default(),
        pressed: true,
        repeat: false,
        text: None,
        consumed_mods: Mods::default(),
    });
    rt.frame(1. / 60.);
}

fn focused(rt: &Runtime<AppState>, key: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.focused && e.key.as_deref() == Some(key))
}

fn down() -> KeyEvent {
    KeyEvent {
        key: Key::Down,
        mods: Mods::default(),
    }
}

fn up() -> KeyEvent {
    KeyEvent {
        key: Key::Up,
        mods: Mods::default(),
    }
}

#[test]
fn direct_search_load_enables_shared_history_fetch() {
    for url in ["/search", "/search?q=alpha", "/approvals"] {
        let mut app = AppState::from_url(url);
        assert!(app.history.pending, "{url} must load shared history");
        let generation = app.history.generation;
        let row = crate::history::Session {
            id: "ses_1".into(),
            title: "Chat".into(),
            parent: None,
            updated: 10.0,
            pinned: false,
            archived: false,
            paused: false,
        };
        assert!(
            app.history
                .finish(generation, &app.route, Some(vec![row]), Some(vec![]))
        );
        assert_eq!(app.history.rows.len(), 1);
    }
}

#[test]
fn arrow_keys_walk_hit_focus_order_from_input() {
    let mut app = AppState::from_url("/search?scope=all&q=alpha");
    load(&mut app.search, sample());
    let keys = app.search.hit_focus_keys();
    assert_eq!(keys.len(), 4);
    assert_eq!(keys[0], "search-hit-chats-chat-ses_1");
    assert_eq!(keys[3], "search-hit-apps-app-github");
    let mut rt = runtime(app);
    focus(&mut rt, "input");
    down_from_input(&mut rt);
    for expected in [0usize, 1, 2, 3, 3] {
        if expected > 0 {
            rt.key(down());
            rt.frame(1. / 60.);
        }
        assert!(
            focused(&rt, &keys[expected]),
            "expected focus on {}",
            keys[expected]
        );
    }
    rt.key(up());
    rt.frame(1. / 60.);
    assert!(focused(&rt, &keys[2]));
}

#[test]
fn arrow_focus_uses_actual_focus_after_refocus_or_tab() {
    let mut app = AppState::from_url("/search?scope=all&q=alpha");
    load(&mut app.search, sample());
    let keys = app.search.hit_focus_keys();
    let mut rt = runtime(app);
    // Walk to the last hit, then refocus the input: Down starts at hit 0.
    focus(&mut rt, &keys[0]);
    for _ in 1..4 {
        rt.key(down());
        rt.frame(1. / 60.);
    }
    assert!(focused(&rt, &keys[3]));
    focus(&mut rt, "input");
    down_from_input(&mut rt);
    assert!(focused(&rt, &keys[0]));
    // Tab past the unarchive action to the second chat hit.
    for _ in 0..2 {
        rt.key(KeyEvent {
            key: Key::Tab,
            mods: Mods::default(),
        });
        rt.frame(1. / 60.);
    }
    assert!(focused(&rt, &keys[1]));
    rt.key(down());
    rt.frame(1. / 60.);
    assert!(focused(&rt, &keys[2]));
}

#[test]
fn shrinking_response_during_arrow_walk_never_panics() {
    for len in [0, 1] {
        for down in [false, true] {
            let mut app = AppState::from_url("/search?scope=all&q=alpha");
            load(&mut app.search, sample());
            let keys = app.search.hit_focus_keys();
            app.search.retry();
            let generation = app.search.pending_timer.unwrap();
            app.search.fire(generation).unwrap();
            let mut rt = runtime(app);
            focus(&mut rt, &keys[3]);
            rt.update(|app, tx| {
                assert_eq!(tx.focused(), Some(keys[3].as_str()));
                let mut smaller = sample();
                smaller.groups.truncate(1);
                smaller.groups[0].hits.truncate(len);
                app.search.finish(generation, Some(smaller));
                assert_eq!(arrow(app, tx, down), len > 0);
            });
            rt.frame(1. / 60.);
            if len > 0 {
                assert!(focused(&rt, &keys[0]));
            }
        }
    }
}

#[test]
fn checked_unchecked_and_unavailable_chips_render_distinct_indicators() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime(AppState::from_url("/search?scope=all"));
    let web =
        |rt: &mut Runtime<AppState>| node(&tree(rt), "search-source-web").unwrap().to_string();
    let checked = web(&mut rt);
    assert!(checked.contains("✓"));
    rt.update(|app, _| app.search.toggle(Source::Web));
    let unchecked = web(&mut rt);
    assert!(!unchecked.contains("✓"));
    assert_ne!(checked, unchecked);
    rt.update(|app, _| app.search.available[Source::Web.index()] = false);
    let disabled = web(&mut rt);
    assert!(!disabled.contains("✓"));
    assert!(disabled.contains(i18n::text(i18n::key("search.unavailable"))));
    assert_ne!(unchecked, disabled);
}

#[test]
fn only_one_live_region_announces_search_results() {
    let _locale = crate::i18n::locale_lock();
    let mut app = AppState::from_url("/search?scope=all&q=alpha");
    load(&mut app.search, sample());
    let mut rt = runtime(app);
    let ready = tree(&mut rt);
    let count = i18n::format(
        i18n::key("search.resultCount"),
        &[
            ("count", i18n::Arg::Int(4)),
            ("query", i18n::Arg::Text("alpha")),
        ],
    );
    assert_eq!(
        node(&ready, "search-status")
            .and_then(|n| n.get("name"))
            .and_then(Value::as_str),
        Some(count.as_str())
    );
    assert_eq!(
        node(&ready, "search-result-count")
            .and_then(|n| n.get("name"))
            .and_then(Value::as_str),
        Some(count.as_str())
    );
    // Sidebar live text (approvals badge / session status) is a different message.
    for key in ["nav-approvals-live", "session-empty", "session-loading"] {
        if let Some(other) = node(&ready, key)
            && let Some(name) = other.get("name").and_then(Value::as_str)
        {
            assert_ne!(name, count, "{key} duplicated search announcement");
        }
    }
    assert_eq!(
        rt.elements()
            .iter()
            .filter(|e| e.key.as_deref() == Some("search-status"))
            .count(),
        1
    );
}

#[test]
fn delayed_unarchive_completion_after_reopen_is_ignored() {
    let mut app = AppState::from_url("/search?q=alpha");
    let visit = app.search.visit;
    let query = app.search.generation;
    assert!(app.search.begin_unarchive("ses_1"));
    app.apply_url("/");
    app.apply_url("/search?q=alpha");
    assert!(app.search.begin_unarchive("ses_1"));
    let mut rt = runtime(app);
    rt.update(|app, tx| {
        let row = crate::history::Session {
            id: "ses_1".into(),
            ..Default::default()
        };
        assert!(!settle_unarchive(
            app,
            tx,
            visit,
            query,
            "ses_1",
            "old".into(),
            Some(row)
        ));
        assert!(app.search.unarchiving && app.search.unarchived.is_empty());
    });
}

#[test]
fn unarchive_success_updates_shared_history_rows() {
    for loading in [true, false] {
        let mut app = AppState::from_url("/search?q=alpha");
        let visit = app.search.visit;
        let query = app.search.generation;
        let mut row = crate::history::Session {
            id: "ses_1".into(),
            archived: true,
            ..Default::default()
        };
        let rows = vec![row.clone()];
        if !loading {
            assert!(app.history.finish(
                app.history.generation,
                &app.route,
                Some(rows.clone()),
                Some(vec![])
            ));
        }
        assert!(app.search.begin_unarchive("ses_1"));
        let mut rt = runtime(app);
        rt.update(move |app, tx| {
            app.search.on_edit();
            row.archived = false;
            assert!(settle_unarchive(
                app,
                tx,
                visit,
                query,
                "ses_1",
                "old".into(),
                Some(row)
            ));
            assert!(!app.search.unarchiving && app.search.unarchived.contains("ses_1"));
            if loading {
                assert!(app.history.finish(
                    app.history.generation,
                    &app.route,
                    Some(rows),
                    Some(vec![])
                ));
            }
            assert!(!app.history.rows[0].archived);
        });
    }
}

#[test]
fn shell_search_surface_has_scroll_viewport_input_sources_and_announcer() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = Runtime::new(
        app_at("/search?scope=all&q=alpha"),
        crate::app::view,
        (1280., 900.),
        Env::new(false, 1.),
    );
    let ready = tree(&mut rt);
    assert!(
        node(&ready, "session-history").is_some(),
        "history shell present"
    );
    assert!(node(&ready, "search-scroll-container").is_some());
    assert_eq!(
        node(&ready, "search-form")
            .and_then(|n| n.get("role"))
            .and_then(Value::as_str),
        Some("search")
    );
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.test_id.as_deref() == Some("search-query") && e.role == "textbox")
    );
    let editor = node(&ready, "search-query")
        .and_then(|n| node(n, "input"))
        .expect("bound editor");
    assert_eq!(
        editor.get("role").and_then(Value::as_str),
        Some("text-input")
    );
    assert_eq!(
        editor.get("name").and_then(Value::as_str),
        Some(i18n::text(i18n::key("search.label")))
    );
    assert_eq!(
        editor.get("placeholder").and_then(Value::as_str),
        Some(i18n::text(i18n::key("search.placeholder")))
    );
    assert_eq!(editor.get("value").and_then(Value::as_str), Some("alpha"));
    let status = node(&ready, "search-status").expect("persistent status region");
    assert_eq!(status.get("role").and_then(Value::as_str), Some("status"));
    assert!(has_state(&ready, "search-status", "live-polite"));
    for source in SOURCES {
        let key = format!("search-source-{}", source.as_str());
        assert_eq!(
            node(&ready, &key)
                .and_then(|n| n.get("role"))
                .and_then(Value::as_str),
            Some("check-box")
        );
        assert!(has_state(&ready, &key, "checked"), "{key} checked");
    }
    assert_eq!(
        node(&ready, "search-idle-prompt")
            .and_then(|n| n.get("name"))
            .and_then(Value::as_str),
        Some(i18n::text(i18n::key("search.prompt")))
    );
}

#[test]
fn results_grouping_copy_and_announcer_count_parity() {
    let _locale = crate::i18n::locale_lock();
    let mut app = app_at("/search?scope=all&q=alpha");
    load(&mut app.search, sample());
    let mut rt = Runtime::new(app, crate::app::view, (1280., 900.), Env::new(false, 1.));
    let ready = tree(&mut rt);
    let dump = text_in_tree(&ready);
    assert!(dump.contains("Alpha chat") && dump.contains("src/alpha.ts"));
    assert!(dump.contains("GitHub") && dump.contains("Needs auth"));
    assert!(dump.contains(i18n::text(i18n::key("search.disabledHint"))));
    assert!(dump.contains(i18n::text(i18n::key("session.archivedBadge"))));
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.test_id.as_deref() == Some("search-archived-badge"))
    );
    assert_eq!(
        node(&ready, "search-group-web")
            .and_then(|n| n.get("role"))
            .and_then(Value::as_str),
        Some("region")
    );
    assert!(node(&ready, "search-disabled-hint").is_some());
    assert!(!has_state(&ready, "search-results", "busy"));
    let count = i18n::format(
        i18n::key("search.resultCount"),
        &[
            ("count", i18n::Arg::Int(4)),
            ("query", i18n::Arg::Text("alpha")),
        ],
    );
    assert_eq!(
        node(&ready, "search-result-count")
            .and_then(|n| n.get("name"))
            .and_then(Value::as_str),
        Some(count.as_str())
    );
    assert_eq!(
        node(&ready, "search-status")
            .and_then(|n| n.get("name"))
            .and_then(Value::as_str),
        Some(count.as_str())
    );
    // One visible count line, one persistent live region — no competing region.
    assert_eq!(
        rt.elements()
            .iter()
            .filter(|e| e.key.as_deref() == Some("search-status"))
            .count(),
        1
    );
    assert!(
        rt.elements()
            .iter()
            .filter(|e| e.test_id.as_deref() == Some("search-result"))
            .count()
            >= 4
    );
}

#[test]
fn no_sources_error_retry_and_web_hint_states() {
    let _locale = crate::i18n::locale_lock();
    let mut app = app_at("/search?scope=all&q=alpha");
    let mut no_host_sources = sample();
    no_host_sources.available.clear();
    load(&mut app.search, no_host_sources);
    let mut rt = Runtime::new(app, crate::app::view, (1280., 900.), Env::new(false, 1.));
    let ready = tree(&mut rt);
    assert_eq!(
        node(&ready, "search-no-sources")
            .and_then(|n| n.get("name"))
            .and_then(Value::as_str),
        Some(i18n::text(i18n::key("search.noSources")))
    );
    assert!(node(&ready, "search-results").is_none());
    assert_eq!(
        node(&ready, "search-source-web")
            .and_then(|n| n.get("role"))
            .and_then(Value::as_str),
        Some("check-box")
    );
    assert!(has_state(&ready, "search-source-web", "disabled"));
    assert!(!has_state(&ready, "search-source-web", "checked"));

    rt.update(|app, _| {
        app.search.available = ALL_AVAILABLE;
        app.search.query = super::edit_for("beta");
        super::on_edit(app, &mut rune::Tx::default());
    });
    let hint = tree(&mut rt);
    assert_eq!(
        node(&hint, "search-web-hint")
            .and_then(|n| n.get("name"))
            .and_then(Value::as_str),
        Some(i18n::text(i18n::key("search.webHint")))
    );

    rt.update(|app, _| {
        let g = app.search.pending_timer.unwrap();
        assert!(app.search.fire(g).is_some());
        app.search.finish(g, None);
    });
    let failed = tree(&mut rt);
    let dump = text_in_tree(&failed);
    assert!(dump.contains(i18n::text(i18n::key("search.failed"))));
    assert_eq!(
        node(&failed, "search-retry")
            .and_then(|n| n.get("role"))
            .and_then(Value::as_str),
        Some("button")
    );
    let before = rt.state.search.attempt;
    assert!(rt.accessibility_action("search-retry", rune::a11y::Action::Click, None));
    rt.frame(1. / 60.);
    assert_eq!(rt.state.search.attempt, before + 1);
}
