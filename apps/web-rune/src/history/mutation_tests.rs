use super::*;
use crate::{app::view, i18n};
use rune::{Env, Key, KeyEvent, Mods, Runtime};
use tear_pbt::prelude::*;

const LIST: &str = r#"{"sessions":[
  {"id":"p","title":"Root","pinned":true},
  {"id":"c","title":"Child","parentID":"p"},
  {"id":"arch","title":"Past","archived":true},
  {"id":"bot","title":"Companion"}
]}"#;

fn loaded(url: &str) -> AppState {
    let mut s = AppState::from_url(url);
    assert!(s.history.finish(
        s.history.generation,
        &s.route,
        parse(LIST, false),
        parse(r#"[{"sessionID":"bot"}]"#, true)
    ));
    s
}

fn row(id: &str, title: &str, pinned: bool, archived: bool) -> Session {
    Session {
        id: id.into(),
        title: title.into(),
        pinned,
        archived,
        ..Default::default()
    }
}

fn partition_ok(h: &History) -> bool {
    let visible: std::collections::HashSet<&str> = h
        .rows
        .iter()
        .filter(|r| !r.archived)
        .map(|r| r.id.as_str())
        .collect();
    let mut covered: Vec<&str> = h
        .groups
        .iter()
        .map(|g| h.rows[g.root].id.as_str())
        .chain(
            h.groups
                .iter()
                .flat_map(|g| g.children.iter().map(|&i| h.rows[i].id.as_str())),
        )
        .collect();
    let count = covered.len();
    covered.sort();
    covered.dedup();
    count == visible.len()
        && covered.len() == visible.len()
        && covered.into_iter().all(|id| visible.contains(id))
}

fn runtime(s: AppState) -> Runtime<AppState> {
    let size = (1280., 820.);
    rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(s)
        .headless_runtime(size, Env::new(false, 1.))
}

fn enter(rt: &mut Runtime<AppState>, key: &str) {
    rt.update(move |_, tx| tx.focus(key, false));
    rt.frame(0.016);
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::default(),
    });
    rt.frame(0.016);
}

#[test]
fn mutation_apply_updates_rows_titles_and_groups_without_losing_disclosure() {
    let mut s = loaded("/");
    let generation = s.history.generation;
    s.history.expanded.insert("p".into());
    s.history.collapsed[0] = true;
    s.history.filter = TextEdit::new("keep");

    let created = row("new", "Brand new", false, false);
    assert!(s.history.apply(
        generation,
        &s.route,
        &MutationAction::Create,
        Ok(MutationResult::Created(created.clone()))
    ));
    assert_eq!(s.history.rows[0], created);
    assert_eq!(s.history.title("new"), Some("Brand new"));
    assert!(s.history.created_here.contains("new"));
    assert_eq!(s.history.filter.text, "keep");
    assert!(s.history.collapsed[0] && s.history.expanded.contains("p"));

    let renamed = Session {
        parent: Some("p".into()),
        ..row("c", "Renamed child", false, false)
    };
    assert!(s.history.apply(
        generation,
        &s.route,
        &MutationAction::Rename {
            id: "c".into(),
            title: "Renamed child".into()
        },
        Ok(MutationResult::Updated(renamed.clone()))
    ));
    assert_eq!(s.history.title("c"), Some("Renamed child"));
    assert!(s.history.groups.iter().any(|g| g.children.len() == 1));

    let pinned = row("c", "Renamed child", true, false);
    assert!(s.history.apply(
        generation,
        &s.route,
        &MutationAction::SetPinned {
            id: "c".into(),
            pinned: true
        },
        Ok(MutationResult::Updated(pinned))
    ));
    assert!(s.history.rows.iter().find(|r| r.id == "c").unwrap().pinned);

    let archived = row("c", "Renamed child", true, true);
    assert!(s.history.apply(
        generation,
        &s.route,
        &MutationAction::SetArchived {
            id: "c".into(),
            archived: true
        },
        Ok(MutationResult::Updated(archived))
    ));
    assert!(
        !s.history
            .groups
            .iter()
            .any(|g| s.history.rows[g.root].id == "c")
    );
    assert_eq!(s.history.title("c"), Some("Renamed child"));
    assert!(partition_ok(&s.history));

    assert!(s.history.apply(
        generation,
        &s.route,
        &MutationAction::Delete { id: "new".into() },
        Ok(MutationResult::Deleted("new".into()))
    ));
    assert_eq!(s.history.title("new"), None);
    assert!(!s.history.created_here.contains("new"));
    assert!(partition_ok(&s.history));
}

#[test]
fn failed_mutations_retain_pre_mutation_rows_and_surface_localized_error() {
    let mut s = loaded("/c/p");
    let generation = s.history.generation;
    let before = (
        s.history.rows.clone(),
        s.history.titles.clone(),
        s.history.groups.len(),
    );
    for action in [
        MutationAction::Create,
        MutationAction::Rename {
            id: "p".into(),
            title: "Should not land".into(),
        },
        MutationAction::SetPinned {
            id: "p".into(),
            pinned: false,
        },
        MutationAction::SetArchived {
            id: "arch".into(),
            archived: false,
        },
        MutationAction::Delete { id: "p".into() },
    ] {
        let expected = action.error_key().key();
        assert!(
            s.history
                .apply(generation, &s.route, &action, Err(action.error_key()))
        );
        assert_eq!(
            s.history.mutation_error.map(MutationError::key),
            Some(expected)
        );
        assert_eq!(
            (
                s.history.rows.clone(),
                s.history.titles.clone(),
                s.history.groups.len()
            ),
            before
        );
    }
}

#[test]
fn stale_generation_and_identity_switch_reject_mutation_completions() {
    let mut s = loaded("/c/p");
    let stale = s.history.generation;
    s.history.pending_mutation = true;
    s.apply_url("/");
    assert!(!s.history.pending_mutation);
    let current = s.history.generation;
    assert!(current > stale);
    assert!(!s.history.apply(
        stale,
        &s.route,
        &MutationAction::Delete { id: "p".into() },
        Ok(MutationResult::Deleted("p".into()))
    ));
    assert!(s.history.rows.iter().any(|r| r.id == "p"));
    assert!(!s.history.apply(
        stale,
        &s.route,
        &MutationAction::Create,
        Ok(MutationResult::Created(row("gone", "Ghost", false, false)))
    ));
    assert_eq!(s.history.title("gone"), None);

    for auth in ["/login", "/accept-invite#token=x"] {
        let mut s = loaded("/c/p");
        s.history.menu = Some("p".into());
        s.history.mode = MenuMode::Rename;
        s.history.rename_draft = TextEdit::new("Pending rename");
        s.history.mode = MenuMode::Delete;
        s.history.ack = true;
        s.history.pending_mutation = true;
        if auth == "/login" {
            assert!(!crate::login_screen::accept_completion(&mut s, Ok(()), 1));
        } else {
            assert!(!crate::invite_screen::accept_completion(
                &mut s,
                Err("lost".into()),
                1
            ));
        }
        assert!(s.history.menu.is_none() && s.history.mode == MenuMode::Menu);
        assert!(s.history.rename_draft.text.is_empty() && !s.history.ack);
        assert!(!s.history.pending_mutation);
        assert!(s.history.rows.is_empty() && s.history.titles.is_empty());
    }
}

#[test]
fn archive_only_leaves_the_affected_active_chat() {
    for (url, expected) in [("/c/p", "/"), ("/c/c", "/c/c")] {
        let mut rt = runtime(loaded(url));
        rt.frame(0.);
        rt.update(|s, tx| {
            let generation = s.history.generation;
            apply_and_navigate(
                s,
                tx,
                generation,
                &MutationAction::SetArchived { id: "p".into(), archived: true },
                Ok(MutationResult::Updated(row("p", "Root", true, true))),
            );
        });
        assert_eq!(rt.state.path, expected);
        assert!(rt.state.history.rows.iter().any(|r| r.id == "p" && r.archived));
    }
}

#[test]
fn delete_active_navigates_home_and_create_navigates_to_new_chat() {
    let s = loaded("/c/p");
    let generation = s.history.generation;
    let mut rt = runtime(s);
    rt.frame(0.);
    rt.update(|s, tx| {
        apply_and_navigate(
            s,
            tx,
            generation,
            &MutationAction::Delete { id: "p".into() },
            Ok(MutationResult::Deleted("p".into())),
        );
    });
    rt.frame(0.016);
    assert!(rt.state.route == Route::Home);
    assert!(rt.state.history.rows.iter().all(|r| r.id != "p"));

    let s = loaded("/c/c");
    let generation = s.history.generation;
    let mut rt = runtime(s);
    rt.frame(0.);
    rt.update(|s, tx| {
        apply_and_navigate(
            s,
            tx,
            generation,
            &MutationAction::Delete { id: "p".into() },
            Ok(MutationResult::Deleted("p".into())),
        );
    });
    rt.frame(0.016);
    assert!(
        rt.state.route
            == Route::Chat {
                session_id: "c".into(),
                message_id: None
            }
    );

    let generation = rt.state.history.generation;
    rt.update(|s, tx| {
        apply_and_navigate(
            s,
            tx,
            generation,
            &MutationAction::Create,
            Ok(MutationResult::Created(row("fresh", "Fresh", false, false))),
        );
    });
    rt.frame(0.016);
    assert!(
        rt.state.route
            == Route::Chat {
                session_id: "fresh".into(),
                message_id: None
            }
    );
    assert_eq!(rt.state.path, "/c/fresh");
}

#[test]
fn rename_keyboard_lifecycle_rejects_blank_and_cancels_on_escape() {
    let mut s = loaded("/c/p");
    s.history.menu = Some("p".into());
    s.history.mode = MenuMode::Rename;
    s.history.rename_draft = TextEdit::new("   ");
    let mut rt = runtime(s);
    rt.frame(0.);
    enter(&mut rt, "chat-rename-input");
    assert_eq!(rt.state.history.last_action, None);
    assert_eq!(rt.state.history.mode, MenuMode::Rename);

    rt.update(|s, _| s.history.rename_draft = TextEdit::new("  Renamed  "));
    rt.frame(0.016);
    enter(&mut rt, "chat-rename-input");
    assert_eq!(
        rt.state.history.last_action,
        Some(MutationAction::Rename {
            id: "p".into(),
            title: "Renamed".into()
        })
    );
    assert!(rt.state.history.pending_mutation && rt.state.history.menu.is_none());

    let mut s = loaded("/c/p");
    s.history.menu = Some("p".into());
    s.history.mode = MenuMode::Rename;
    s.history.rename_draft = TextEdit::new("Draft");
    let mut rt = runtime(s);
    rt.frame(0.);
    rt.update(|_, tx| tx.focus("chat-rename-input", false));
    rt.frame(0.016);
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    rt.frame(0.016);
    assert!(rt.state.history.menu.is_none() && rt.state.history.mode == MenuMode::Menu);
    assert_eq!(rt.state.history.last_action, None);
}

#[test]
fn en_de_mutation_labels_and_error_status() {
    let _guard = i18n::locale_lock();
    let old = i18n::active_locale();
    for (locale, new_chat, rename, create_failed) in [
        ("en", "New chat", "Rename", "Could not create a chat."),
        (
            "de",
            "Neuer Chat",
            "Umbenennen",
            "Chat konnte nicht erstellt werden.",
        ),
    ] {
        i18n::set_locale(locale).unwrap();
        let mut s = loaded("/");
        s.history.menu = Some("p".into());
        s.history.mode = MenuMode::Menu;
        s.history.mutation_error = Some(MutationError::Create);
        let mut rt = runtime(s);
        rt.frame(0.);
        let tree = rt.accessibility_json().to_string();
        assert!(tree.contains(new_chat) && tree.contains(rename) && tree.contains(create_failed));
        assert!(tree.contains("session-new") && tree.contains("session-mutation-error"));
    }
    i18n::set_locale(old).unwrap();
}

#[test]
fn menu_requires_delete_confirmation_and_excludes_companions() {
    let mut rt = runtime(loaded("/"));
    rt.frame(0.);
    assert!(
        !rt.accessibility_json()
            .to_string()
            .contains("session-row-menu-bot")
    );
    enter(&mut rt, "session-row-menu-p");
    enter(&mut rt, "session-row-delete");
    assert_eq!(rt.state.history.mode, MenuMode::Delete);
    assert_eq!(rt.state.history.last_action, None);
    enter(&mut rt, "chat-delete-cancel");
    assert_eq!(rt.state.history.last_action, None);
    assert!(rt.state.history.menu.is_none());
    enter(&mut rt, "session-row-menu-p");
    enter(&mut rt, "session-row-delete");
    enter(&mut rt, "chat-delete-confirm-button");
    assert_eq!(
        rt.state.history.last_action,
        Some(MutationAction::Delete { id: "p".into() })
    );
}

#[tear_pbt::test]
fn mutation_sequences_keep_every_visible_row_partitioned_once() {
    property(gens::usize_range(0..=0xffff), |_cx, bits| {
        let mut h = History::home();
        h.destination(&Route::Home);
        let generation = h.generation;
        let base = (0..4)
            .map(|i| row(&i.to_string(), "Title", i == 0, i == 3))
            .collect();
        assert!(h.finish(generation, &Route::Home, Some(base), Some(vec![])));
        for step in 0..4usize {
            let op = (bits >> (step * 4)) & 0xf;
            let id = (op >> 2).to_string();
            let (action, result) = match op % 4 {
                0 => (
                    MutationAction::Create,
                    MutationResult::Created(row(&format!("n{step}"), "New", false, false)),
                ),
                1 => (
                    MutationAction::Rename {
                        id: id.clone(),
                        title: "Changed".into(),
                    },
                    MutationResult::Updated(row(&id, "Changed", false, false)),
                ),
                2 if op >= 8 => (
                    MutationAction::SetArchived {
                        id: id.clone(),
                        archived: id != "3",
                    },
                    MutationResult::Updated(row(&id, "Changed", false, id != "3")),
                ),
                2 => (
                    MutationAction::SetPinned {
                        id: id.clone(),
                        pinned: true,
                    },
                    MutationResult::Updated(row(&id, "Changed", true, false)),
                ),
                _ => (
                    MutationAction::Delete { id: id.clone() },
                    MutationResult::Deleted(id.clone()),
                ),
            };
            prop_assert!(h.apply(generation, &Route::Home, &action, Ok(result)));
            prop_assert!(partition_ok(&h));
            if let MutationAction::Delete { id } = &action {
                prop_assert!(!h.rows.iter().any(|r| &r.id == id));
                prop_assert!(!h.titles.contains_key(id));
            }
        }
    })
    .id("mutation_sequences_keep_every_visible_row_partitioned_once")
    .check();
}

fn has_selector(rt: &Runtime<AppState>, id: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.test_id.as_deref() == Some(id))
}

#[test]
fn row_writes_require_companion_lookup_for_this_identity() {
    let finish = |s: &mut AppState, companions| {
        let h = &mut s.history;
        assert!(h.finish(h.generation, &s.route, parse(LIST, false), companions));
    };
    let mut s = AppState::from_url("/");
    finish(&mut s, None);
    assert!(s.history.rows.iter().any(|r| r.id == "bot"));
    assert!(!s.history.may_mutate("p"));
    spawn(&mut s, MutationAction::Delete { id: "bot".into() });
    assert!(!s.history.pending_mutation);
    let mut rt = runtime(s);
    rt.frame(0.);
    assert!(!has_selector(&rt, "session-row-menu"));
    assert!(has_selector(&rt, "new-chat"));
    enter(&mut rt, "session-retry");
    rt.update(|s, _| {
        finish(s, parse(r#"[{"sessionID":"bot"}]"#, true));
        assert!(!s.history.rows.iter().any(|r| r.id == "bot"));
        assert!(s.history.may_mutate("p") && !s.history.may_mutate("bot"));
    });
    rt.frame(0.016);
    assert!(has_selector(&rt, "session-row-menu"));
    rt.update(|s, _| {
        s.history.destination(&s.route);
        finish(s, None);
        assert!(s.history.may_mutate("p") && !s.history.may_mutate("bot"));
        identity_boundary(s);
        assert!(!s.history.companions_fresh && s.history.verified_rows.is_empty());
    });
}

#[test]
fn archive_checkbox_and_menu_match_react_selectors() {
    let mut rt = runtime(loaded("/"));
    rt.frame(0.);
    assert!(has_selector(&rt, "session-row-menu-wrap"));
    enter(&mut rt, "session-row-menu-p");
    assert!(has_selector(&rt, "session-row-menu-panel"));
    enter(&mut rt, "session-row-archive");
    assert!(has_selector(&rt, "chat-archive-dialog"));
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.key.as_deref() == Some("chat-archive-ack")
                && e.test_id.as_deref() == Some("chat-archive-ack"))
    );
    assert!(has_selector(&rt, "chat-archive-confirm"));
    assert!(has_selector(&rt, "chat-archive-cancel"));
}
#[test]
fn failed_companion_refresh_only_allows_previously_verified_rows() {
    let refresh = |s: &mut AppState, ids: &[&str], companions| {
        let h = &mut s.history;
        h.destination(&s.route);
        let rows = ids.iter().map(|id| row(id, id, false, false)).collect();
        assert!(h.finish(h.generation, &s.route, Some(rows), companions));
    };
    let mut s = AppState::from_url("/");
    refresh(&mut s, &["A", "B"], Some(vec![]));
    assert!(s.history.may_mutate("A") && s.history.may_mutate("B"));
    let all = &["A", "B", "C"];
    refresh(&mut s, all, None);
    assert!(s.history.may_mutate("A") && s.history.may_mutate("B"));
    assert!(!s.history.may_mutate("C"));
    spawn(&mut s, MutationAction::Delete { id: "C".into() });
    assert!(!s.history.pending_mutation && s.history.last_action.is_none());
    let mut rt = runtime(s);
    rt.frame(0.);
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("session-link-C") && !tree.contains("session-row-menu-C"));
    assert!(tree.contains("session-row-menu-A") && tree.contains("session-row-menu-B"));
    rt.update(|s, _| {
        refresh(s, all, parse(r#"[{"sessionID":"C"}]"#, true));
        assert!(!s.history.rows.iter().any(|r| r.id == "C"));
        assert!(!s.history.may_mutate("C"));
        identity_boundary(s);
        assert!(s.history.verified_rows.is_empty());
        refresh(s, all, None);
        assert!(all.iter().all(|id| !s.history.may_mutate(id)));
    });
}
