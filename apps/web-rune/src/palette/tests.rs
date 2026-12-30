use super::*;
use rune::{Env, Mods, Runtime};

fn runtime(path: &str) -> Runtime<AppState> {
    let size = (1024., 800.);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, crate::app::view)
        .with_state(AppState::from_url(path))
        .headless_runtime(size, Env::new(false, 1.));
    rt.frame(0.016);
    rt
}
fn press(rt: &mut Runtime<AppState>, key: Key) {
    rt.key(KeyEvent {
        mods: if matches!(key, Key::Command(_)) {
            Mods::CMD
        } else {
            Mods::NONE
        },
        key,
    });
    rt.frame(0.016);
}
fn focused(rt: &Runtime<AppState>, key: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.focused && e.key.as_deref() == Some(key))
}
fn active(rt: &Runtime<AppState>) -> String {
    rt.state
        .palette
        .active(&items(&rt.state, false))
        .unwrap()
        .id
        .clone()
}
#[test]
fn role_failure_preserves_both_navs_and_identity_reset_forgets_admin() {
    let mut s = AppState::from_url("/settings");
    let accounts = |s: &AppState| {
        let nav = crate::settings_screen::visible_sections(s.settings.role.as_deref())
            .iter()
            .any(|entry| entry.section == SettingsSection::Accounts);
        assert_eq!(
            nav,
            items(s, false).iter().any(|i| i.id == "settings-accounts")
        );
        nav
    };
    let ticket = s.settings.role_ticket();
    assert!(!s.settings.apply_role(ticket, None));
    assert!(!accounts(&s));
    assert!(s.settings.apply_role(ticket, Some("admin".into())));
    assert!(
        !s.settings
            .apply_role(ticket, crate::settings_screen::role_from_me(503, "{}"))
    );
    assert!(accounts(&s));
    assert!(s.settings.apply_role(ticket, Some("user".into())));
    assert!(!accounts(&s));
    s.settings.apply_role(ticket, Some("super-admin".into()));
    history::identity_boundary(&mut s);
    assert!(s.settings.role.is_none());
    assert!(!accounts(&s));
}

fn accounts_visible(rt: &mut Runtime<AppState>, expected: bool) {
    rt.frame(0.016);
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("settings-nav-link-models"));
    assert_eq!(tree.contains("settings-nav-link-accounts"), expected);
    press(rt, Key::Command('k'));
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("palette-option-settings-models"));
    assert_eq!(tree.contains("palette-option-settings-accounts"), expected);
    press(rt, Key::Escape);
}

#[test]
fn delayed_settings_admin_response_never_crosses_accounts_in_either_direction() {
    let mut rt = runtime("/settings");
    // A -> B and B -> A. On the second pass B has become a manager.
    for manager in ["admin", "super-admin"] {
        let delayed = rt.state.settings.role_ticket();
        rt.update(move |s, _| {
            assert!(s.settings.apply_role(delayed, Some(manager.into())));
        });
        accounts_visible(&mut rt, true);
        rt.update(|s, _| {
            s.apply_url("/login");
            history::identity_boundary(s);
            s.apply_url("/settings");
        });
        rt.frame(0.016);
        let current = rt.state.settings.role_ticket();
        rt.update(move |s, _| {
            assert!(s.settings.apply_role(current, Some("user".into())));
        });
        accounts_visible(&mut rt, false);
        rt.update(move |s, _| {
            assert!(!s.settings.apply_role(delayed, Some(manager.into())));
            assert!(!s.settings.apply_role(delayed, None));
            assert_eq!(s.settings.role.as_deref(), Some("user"));
        });
        accounts_visible(&mut rt, false);
        press(&mut rt, Key::Command('k'));
        let palette_ticket = rt.state.settings.role_ticket();
        rt.update(move |s, _| {
            assert!(!s.settings.apply_role(palette_ticket, None));
            assert_eq!(s.settings.role.as_deref(), Some("user"));
        });
        rt.frame(0.016);
        assert!(
            !rt.accessibility_json()
                .to_string()
                .contains("palette-option-settings-accounts")
        );
        press(&mut rt, Key::Escape);
        accounts_visible(&mut rt, false);
    }
}

#[test]
fn delayed_settings_success_survives_same_identity_palette_and_section_changes() {
    let mut rt = runtime("/settings");
    let delayed = rt.state.settings.role_ticket();
    accounts_visible(&mut rt, false);
    rt.update(|s, _| s.apply_url("/settings/appearance"));
    rt.frame(0.016);
    rt.update(move |s, _| {
        assert!(s.settings.apply_role(delayed, Some("admin".into())));
    });
    accounts_visible(&mut rt, true);
}
#[test]
fn cleared_query_cannot_restore_an_old_runnable_selection() {
    let mut rt = runtime("/");
    press(&mut rt, Key::Command('k'));
    press(&mut rt, Key::End);
    assert_eq!(active(&rt), "switch-language");
    press(&mut rt, Key::Text("☃".into()));
    assert!(items(&rt.state, false).is_empty());
    press(&mut rt, Key::Backspace);
    assert_eq!(active(&rt), "new-chat");
    press(&mut rt, Key::Enter);
    assert_eq!(
        rt.state.history.last_action,
        Some(history::mutation::MutationAction::Create)
    );
}
#[test]
fn stable_signature_preserves_selection_but_changed_order_resets_it_permanently() {
    let mut rt = runtime("/");
    press(&mut rt, Key::Command('k'));
    press(&mut rt, Key::Down);
    press(&mut rt, Key::Text(" ".into()));
    assert_eq!(active(&rt), "go-chat");
    rt.update(|s, _| s.settings.role = Some("admin".into()));
    rt.frame(0.016);
    rt.update(|s, _| s.settings.role = None);
    rt.frame(0.016);
    assert_eq!(active(&rt), "new-chat");
}
#[test]
fn trigger_exposes_localized_help_and_keyboard_description() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime("/");
    let trigger = rt
        .elements()
        .into_iter()
        .find(|e| e.test_id.as_deref() == Some("palette-open"))
        .unwrap();
    assert_eq!(trigger.help.as_deref(), Some(t("palette.open")));
    assert!(
        rt.accessibility_json()
            .to_string()
            .contains(t("shortcuts.keys.palette"))
    );
}
#[test]
fn copy_settles_only_for_the_current_session_in_the_route_announcer() {
    let _locale = crate::i18n::locale_lock();
    for (path, key) in [
        ("/c/s", "palette-status"),
        ("/agent/a", "companion-announcer"),
    ] {
        let mut rt = runtime(path);
        if path == "/agent/a" {
            rt.update(|s, tx| {
                let full =
                    history::parse_companions(r#"[{"id":"a","sessionID":"s","displayName":"A"}]"#);
                assert!(s.history.finish_companions(
                    s.history.generation,
                    &s.route,
                    Some(vec![]),
                    full
                ));
                crate::companion_screen::on_history_settled(s, tx);
            });
            rt.frame(0.016);
        }
        press(&mut rt, Key::Command('k'));
        rt.update(|s, tx| {
            assert!(!settle_copy(s, tx, s.palette.visit, "old", true));
            assert!(settle_copy(s, tx, s.palette.visit, "s", true));
        });
        rt.frame(0.016);
        let tree = rt.accessibility_json().to_string();
        assert!(tree.contains(key));
        assert!(tree.contains(t("palette.copied")));
        assert_ne!(
            tree.contains("palette-status"),
            tree.contains("companion-announcer")
        );
    }
}
#[test]
fn chords_match_shell_even_when_typing_except_shift_n() {
    let check = |mods, key: &str, typing| {
        shortcut(
            &KeyEvent {
                key: Key::Text(key.into()),
                mods,
            },
            typing,
        )
    };
    for m in [
        Mods::CTRL,
        Mods::LOGO,
        Mods::CMD,
        Mods::CTRL | Mods::SHIFT | Mods::ALT,
    ] {
        assert_eq!(
            check(m, "K", true),
            Some(Shortcut::Toggle(Overlay::Commands))
        );
        assert_eq!(check(m, "/", false), Some(Shortcut::Toggle(Overlay::Help)));
        assert_eq!(check(m, "n", false), None);
    }
    assert_eq!(check(Mods::NONE, "k", false), None);
    assert_eq!(check(Mods::SHIFT, "N", false), Some(Shortcut::New));
    assert_eq!(check(Mods::SHIFT, "N", true), None);
    assert_eq!(check(Mods::SHIFT | Mods::ALT, "N", false), None);
    for path in ["/login", "/shared/token", "/accept-invite"] {
        assert!(!protected(&crate::app_router::route_for_path(path)))
    }
}
#[test]
fn commands_navigation_wraps_skips_unavailable_copy_and_restores() {
    let mut rt = runtime("/");
    rt.update(|_, tx| tx.focus("palette-open", false));
    rt.frame(0.016);
    press(&mut rt, Key::Command('k'));
    assert!(focused(&rt, "palette-input"));
    assert_eq!(active(&rt), "new-chat");
    for (key, id) in [
        (Key::Up, "switch-language"),
        (Key::Down, "new-chat"),
        (Key::Down, "go-chat"),
        (Key::End, "switch-language"),
        (Key::Home, "new-chat"),
    ] {
        press(&mut rt, key);
        assert_eq!(active(&rt), id);
    }
    press(&mut rt, Key::Tab);
    assert!(focused(&rt, "palette-close"));
    press(&mut rt, Key::Tab);
    assert!(focused(&rt, "palette-input"));
    press(&mut rt, Key::Escape);
    assert!(rt.state.palette.open.is_none());
    assert!(focused(&rt, "palette-open"));
}
#[test]
fn help_is_exclusive_and_escape_does_not_close_underlying_screen() {
    let mut rt = runtime("/settings");
    press(&mut rt, Key::Command('k'));
    assert_eq!(rt.state.palette.open, Some(Overlay::Commands));
    press(&mut rt, Key::Command('/'));
    assert_eq!(rt.state.palette.open, Some(Overlay::Help));
    assert!(focused(&rt, "shortcuts-help-close"));
    let tree = rt.accessibility_json().to_string();
    assert!(!tree.contains("command-palette"));
    for id in [
        "shortcuts-help",
        "shortcuts-help-title",
        "shortcuts-help-close",
        "shortcuts-group-navigation",
        "shortcuts-group-composer",
        "shortcuts-group-overlays",
        "shortcut-palette",
        "shortcut-newChat",
        "shortcut-menuMove",
        "shortcut-menuChoose",
        "shortcut-send",
        "shortcut-newline",
        "shortcut-shortcutsHelp",
        "shortcut-escape",
    ] {
        assert!(tree.contains(id), "{id}: {tree}");
    }
    press(&mut rt, Key::Tab);
    assert!(focused(&rt, "shortcuts-help-close"));
    press(&mut rt, Key::Escape);
    assert!(rt.state.palette.open.is_none());
    assert!(matches!(rt.state.route, Route::Settings(_)));
}
#[test]
fn list_order_aria_and_chat_targets() {
    let mut rt = runtime("/search");
    rt.update(|s, tx| {
        s.history.rows = (0..9)
            .map(|i| history::Session {
                id: format!("a/{i}"),
                title: format!("row {i}"),
                updated: i as f64,
                ..Default::default()
            })
            .collect();
        toggle(s, tx, Overlay::Commands);
    });
    rt.frame(0.016);
    let list = items(&rt.state, false);
    let paths: Vec<_> = list
        .iter()
        .filter_map(|i| match &i.action {
            Action::Go(route) => Some(crate::app_router::path_for_route(route)),
            _ => None,
        })
        .collect();
    assert_eq!(
        paths,
        [
            "/",
            "/settings",
            "/settings/models",
            "/settings/agents",
            "/settings/appearance",
            "/settings/data",
            "/settings/connectors",
            "/settings/pets",
            "/settings/notifications",
            "/apps",
            "/library",
            "/c/a%2F8",
            "/c/a%2F7",
            "/c/a%2F6",
            "/c/a%2F5",
            "/c/a%2F4",
            "/c/a%2F3"
        ]
    );
    let tree = rt.accessibility_json().to_string();
    for value in [
        "command-palette",
        "dialog",
        "modal",
        "palette-input",
        "editable-combo-box",
        "activeDescendant",
        "controls",
        "expanded",
        "palette-list",
        "list-box",
        "list-box-option",
        "palette-option-new-chat",
        "selected",
        "disabled",
    ] {
        assert!(tree.contains(value), "{value}: {tree}");
    }
    for id in [
        "command-palette",
        "palette-input",
        "palette-list",
        "palette-option",
        "palette-chat-option",
    ] {
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.test_id.as_deref() == Some(id)),
            "{id}"
        );
    }
    press(&mut rt, Key::End);
    press(&mut rt, Key::Enter);
    assert_eq!(rt.state.path, "/c/a%2F3");
}
#[test]
fn typing_replaces_results_and_repeated_toggle_restores_scoped_input() {
    let mut rt = runtime("/search");
    rt.update(|_, tx| tx.focus_in("search-query", "input", false));
    rt.frame(0.016);
    assert!(focused(&rt, "input"));
    press(&mut rt, Key::Command('k'));
    press(&mut rt, Key::Text("zzzz".into()));
    assert_eq!(rt.state.palette.status, Status::Loading);
    assert!(items(&rt.state, false).is_empty());
    press(&mut rt, Key::Command('k'));
    assert!(rt.state.palette.query.text.is_empty());
    assert!(focused(&rt, "input"));
}
#[test]
fn late_close_cannot_steal_an_intervening_focus() {
    let mut rt = runtime("/");
    rt.update(|_, tx| tx.focus("app-title", false));
    rt.frame(0.016);
    rt.update(|s, tx| {
        s.palette.opener = Some((String::new(), "palette-open".into()));
        close(s, tx);
    });
    rt.frame(0.016);
    assert!(focused(&rt, "app-title"));
}
#[test]
fn roles_and_labels_are_filtered_by_trimmed_lowercase_not_folded_accents() {
    let _locale = crate::i18n::locale_lock();
    let mut s = AppState::default();
    s.settings.role = Some("admin".into());
    assert!(items(&s, false).iter().any(|i| i.id == "settings-accounts"));
    s.palette.query = TextEdit::new(&format!(
        "  {} ",
        t("palette.action.newChat").to_uppercase()
    ));
    assert_eq!(items(&s, false)[0].id, "new-chat");
    s.palette.query = TextEdit::new("chát");
    assert!(items(&s, false).is_empty());
}
#[test]
fn copy_uses_only_latest_assistant_on_matching_chat() {
    let mut s = AppState::from_url("/c/a");
    s.chat.messages = chat_screen::messages_from(
        200,
        r#"[{"id":"m","role":"assistant","parts":[{"id":"p","type":"text","text":"  hello "}]}]"#,
    )
    .unwrap();
    assert_eq!(answer(&s).as_deref(), Some("hello"));
    assert!(!items(&s, false).last().unwrap().disabled);
    s.chat.messages.extend(
        chat_screen::messages_from(200, r#"[{"id":"m2","role":"assistant","parts":[]}]"#).unwrap(),
    );
    assert!(answer(&s).is_none());
    s.chat.messages.pop();
    s.apply_url("/apps");
    assert!(answer(&s).is_none());
}
fn search(s: &mut AppState) -> (u64, u64) {
    s.palette.open = Some(Overlay::Commands);
    s.palette.query = TextEdit::new("  a b ");
    s.palette.edit();
    (s.palette.visit, s.palette.seq)
}
const RESPONSE: &str = r#"{"groups":[{"source":"chats","state":"ok","hits":[{"id":"x"},{"id":"y","sessionID":"s","title":"hit","snippet":"tiny","messageID":"m"}]}]}"#;
#[test]
fn stale_query_close_reopen_route_and_identity_tickets() {
    let mut s = AppState::default();
    let old = search(&mut s);
    let next = search(&mut s);
    assert!(!s.palette.finish(old, Some(RESPONSE)));
    s.palette.reset();
    let reopened = search(&mut s);
    assert!(!s.palette.finish(next, Some(RESPONSE)));
    s.apply_url("/tasks");
    assert!(s.palette.open.is_none() && s.palette.query.text.is_empty());
    let previous = search(&mut s);
    assert!(!s.palette.finish(reopened, Some(RESPONSE)));
    history::identity_boundary(&mut s);
    assert!(s.palette.open.is_none());
    let live = search(&mut s);
    assert!(!s.palette.finish(previous, Some(RESPONSE)));
    assert!(s.palette.finish(live, Some(RESPONSE)));
    assert_eq!(s.palette.hits.len(), 1);
    let hit = &s.palette.hits[0];
    assert_eq!(hit.id, "chat-s-0");
    assert_eq!(hit.hint.as_deref(), Some("tiny"));
    assert!(matches!(
        &hit.action,
        Action::Go(Route::Chat {
            message_id: None,
            ..
        })
    ));
}
#[test]
fn feedback_is_based_on_chat_count_not_matching_actions() {
    let _locale = crate::i18n::locale_lock();
    let mut s = AppState::default();
    assert_eq!(
        view::feedback(&s.palette, false),
        Some((t("session.empty").into(), false))
    );
    let ticket = search(&mut s);
    assert_eq!(
        model::limited_request(&s.palette.query.text, &[Source::Chats], 8).url,
        "/api/search?q=a+b&sources=chats&limit=8"
    );
    assert_eq!(
        view::feedback(&s.palette, false),
        Some((t("palette.searching").into(), false))
    );
    assert!(s.palette.finish(ticket, None));
    assert_eq!(
        view::feedback(&s.palette, false),
        Some((t("palette.searchFailed").into(), true))
    );
    let ticket = search(&mut s);
    assert!(s.palette.finish(ticket, Some(r#"{"groups":[]}"#)));
    assert!(view::feedback(&s.palette, false).unwrap().0.contains("a b"));
    assert!(view::feedback(&s.palette, true).is_none());
}
