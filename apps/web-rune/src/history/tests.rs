use super::*;
use crate::{
    app::view,
    app_router::{path_for_route, route_for_path},
    i18n,
};
use rune::{Env, Key, KeyEvent, Mods, Runtime};
use tear_pbt::prelude::*;
const ROWS: &str = r#"{"sessions":[{"id":"p","title":"Root","pinned":true},{"id":"a/b+%","title":"Child","parentID":"p"},{"id":"grand","parentID":"a/b+%"},{"id":"arch","title":"Past","archived":true},{"id":"bot","title":"Companion"},{"id":"orphan","parentID":"arch"}]}"#;
fn loaded(url: &str) -> AppState {
    let mut s = AppState::from_url(url);
    assert!(s.history.finish(
        s.history.generation,
        &s.route,
        parse(ROWS, false),
        parse(r#"[{"sessionID":"bot"}]"#, true)
    ));
    s
}
#[test]
fn refresh_keeps_companions_and_rejects_out_of_order_routes() {
    let mut s = loaded("/");
    assert_eq!(s.history.groups.len(), 2);
    assert_eq!(s.history.groups[0].children, [1, 2]);
    assert!(s.history.groups[1].orphan);
    s.apply_url("/c/p");
    let stale = s.history.generation;
    s.apply_url("/c/grand");
    assert!(s.history.expanded.contains("p"));
    assert!(!s.history.finish(stale, &s.route, None, Some(vec![])));
    assert!(s.history.pending);
    assert!(
        s.history
            .finish(s.history.generation, &s.route, parse(ROWS, false), None)
    );
    // Companion sessions are excluded from rows/groups but keep their titles.
    assert!(!s.history.rows.iter().any(|r| r.id == "bot"));
    assert_eq!(s.history.title("bot"), Some("Companion"));
    s.apply_url("/");
    assert!(s.history.finish(s.history.generation, &s.route, None, None));
    assert!(s.history.failed);
    let mut initial = AppState::from_url("/");
    assert!(initial.history.finish(
        initial.history.generation,
        &initial.route,
        parse(ROWS, false),
        None
    ));
    // Initial companion-fetch failure fails open (empty companion set) like
    // React's useCompanions; titles still come from all parsed sessions.
    assert!(initial.history.companions.is_empty());
    assert_eq!(initial.history.title("bot"), Some("Companion"));
}
#[test]
fn stale_identity_completion_clears_same_session_and_rejects_old_loads() {
    for auth in ["/login", "/accept-invite#token=x"] {
        let mut s = loaded("/c/p");
        s.history.filter = TextEdit::new("private");
        s.chat.title = Some("secret".into());
        s.apply_url(auth);
        s.apply_url("/c/p");
        let stale = s.history.generation;
        if auth == "/login" {
            assert!(!crate::login_screen::accept_completion(&mut s, Ok(()), 1));
        } else {
            assert!(!crate::invite_screen::accept_completion(
                &mut s,
                Err("lost response".into()),
                1
            ));
        }
        assert!(
            s.history.filter.text.is_empty()
                && s.history.rows.is_empty()
                && s.history.companions.is_empty()
                && s.history.titles.is_empty()
        );
        assert!(s.chat.title.is_none());
        assert_eq!(s.chat.session_id, "p");
        assert!(!s.history.finish(stale, &s.route, parse(ROWS, false), None));
        assert!(!s.chat.apply_load(1, "p", Some(Default::default())));
    }
}
fn enter(rt: &mut Runtime<AppState>, key: &'static str) {
    rt.update(move |_, tx| tx.focus(key, false));
    rt.frame(0.016);
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::default(),
    });
    rt.frame(0.016);
}
#[test]
fn return_navigates_and_disclosures_survive_in_flight_refresh() {
    let mut rt = Runtime::new(loaded("/"), view, (1280., 820.), Env::new(false, 1.));
    rt.frame(0.);
    enter(&mut rt, "session-children-p");
    assert!(rt.state.history.expanded.contains("p"));
    enter(&mut rt, "session-link-a/b+%");
    assert_eq!(rt.state.path, "/c/a%2Fb%2B%25");
    let mirror = rune::rune_json::parse_owned(&rt.a11y_json()).unwrap().into_array().unwrap();
    let mut current = mirror.iter().filter(|item| item["ti"] == "session-item" && item["cu"] == "page");
    let active = current.next().expect("current session");
    assert_eq!(active["k"], "link");
    assert_eq!(active["h"], "/c/a%2Fb%2B%25");
    assert!(current.next().is_none());
    enter(&mut rt, "session-children-p");
    enter(&mut rt, "session.pinned");
    let s = &mut rt.state;
    assert!(
        s.history
            .finish(s.history.generation, &s.route, parse(ROWS, false), None)
    );
    assert!(!s.history.expanded.contains("p") && s.history.collapsed[0]);
    s.apply_url("/");
    s.apply_url("/c/a%2Fb%2B%25");
    assert!(s.history.expanded.contains("p"));
    assert_eq!(s.chat.session_id, "a/b+%");
    let route = Route::Chat {
        session_id: "x+#? ü".into(),
        message_id: Some("m%2F/".into()),
    };
    assert!(route_for_path(&path_for_route(&route)) == route);
}
#[test]
fn narrow_toggle_and_localized_long_archive_hit() {
    let _guard = i18n::locale_lock();
    let old = i18n::active_locale();
    for (locale, badge) in [("en", "Archived"), ("de", "Archiviert")] {
        i18n::set_locale(locale).unwrap();
        let mut s = loaded("/c/p");
        s.history.rows[3].title = "Past".repeat(128);
        s.history.filter = TextEdit::new(" PAST ");
        let mut rt = Runtime::new(s, view, (320., 700.), Env::new(false, 1.));
        rt.frame(0.);
        let tree = rt.accessibility_json().to_string();
        assert!(tree.contains("Root") && !tree.contains("session-history"));
        enter(&mut rt, "session-toggle");
        let tree = rt.accessibility_json().to_string();
        assert!(
            tree.contains(badge)
                && tree.contains("session-link-arch")
                && !tree.contains("session-link-p")
        );
        enter(&mut rt, "session-home");
        assert!(rt.state.route == Route::Home);
    }
    i18n::set_locale(old).unwrap();
}
fn element(rt: &Runtime<AppState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}
#[test]
fn layout_and_url_queue() {
    let mut s = loaded("/c/p");
    s.history
        .rows
        .iter_mut()
        .find(|r| r.id == "arch")
        .unwrap()
        .title = "Archived ".repeat(32);
    s.history.filter = TextEdit::new("archived");
    let size = (320., 760.);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(s)
        .headless_runtime(size, Env::new(false, 1.));
    rt.frame(0.);
    assert!(
        rt.elements()
            .iter()
            .all(|el| el.key.as_deref() != Some("session-link-arch"))
    );
    enter(&mut rt, "session-toggle");
    let marker = element(&mut rt, "session-marker-arch");
    let link = element(&mut rt, "session-link-arch");
    assert!(marker.rect[0] >= link.rect[0]);
    assert!(marker.rect[0] + marker.rect[2] <= link.rect[0] + link.rect[2] + 0.5);
    enter(&mut rt, "session-link-arch");
    assert!(
        rt.state.route
            == Route::Chat {
                session_id: "arch".into(),
                message_id: None
            }
    );
    let requests = rt.take_history_requests();
    assert!(
        requests.iter().any(|r| r.url.contains("c/arch")),
        "history requests: {requests:?}"
    );
}

#[test]
fn active_child_discovered_by_refresh_is_revealed() {
    let mut s = AppState::from_url("/c/grand");
    s.history.collapsed = [true, true];
    assert!(s.history.groups.is_empty());
    assert!(s.history.finish(
        s.history.generation,
        &s.route,
        parse(ROWS, false),
        parse(r#"[{"sessionID":"bot"}]"#, true)
    ));
    assert!(s.history.expanded.contains("p"));
    assert!(!s.history.collapsed[0]);
}

#[test]
fn session_retry_rearms_failed_history_load() {
    let mut s = AppState::from_url("/");
    let generation = s.history.generation;
    assert!(s.history.finish(generation, &s.route, None, None));
    assert!(s.history.failed);
    let size = (1280., 820.);
    let mut rt = Runtime::new(s, view, size, Env::new(false, 1.));
    rt.frame(0.);
    enter(&mut rt, "session-retry");
    assert!(rt.state.history.pending);
    assert!(!rt.state.history.failed);
    assert_eq!(rt.state.history.generation, generation + 1);
}

#[test]
fn malformed_responses_are_tolerated() {
    assert!(parse("junk", false).is_none());
    assert!(parse(r#"[{"title":"No ID"}]"#, true).is_none());
    let rows = parse(
        r#"{"sessions":[{"title":"No ID"},{"id":"ok","title":"Valid"}]}"#,
        false,
    )
    .expect("session items missing id are skipped");
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].id, "ok");
}

#[tear_pbt::test]
fn history_partitions_each_visible_row_once_even_with_cycles() {
    property(gens::usize_range(0..=0xffff), |_cx, bits| {
        let rows: Vec<_> = (0..4)
            .map(|i| Session {
                id: i.to_string(),
                parent: Some(((bits >> (i * 4)) & 7).to_string()),
                archived: bits & (8 << (i * 4)) != 0,
                ..Default::default()
            })
            .collect();
        let mut visible: Vec<_> = groups(&rows)
            .into_iter()
            .flat_map(|g| std::iter::once(g.root).chain(g.children))
            .collect();
        visible.sort();
        let expected: Vec<_> = (0..4).filter(|&i| !rows[i].archived).collect();
        prop_assert!(visible == expected);
    })
    .id("history_partitions_each_visible_row_once_even_with_cycles")
    .check();
}

#[test]
fn tasks_direct_load_requests_history() {
    assert!(AppState::from_url("/tasks").history.pending);
}
