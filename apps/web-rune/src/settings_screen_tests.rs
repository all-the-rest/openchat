use super::*;
use crate::app;
use rune::{Env, Key, KeyEvent, Mods, Runtime, rune_json::Value};

const WIDE: (f32, f32) = (1280.0, 900.0);
const NARROW: (f32, f32) = (390.0, 760.0);

fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    if node.get("key").and_then(Value::as_str) == Some(key) {
        return Some(node);
    }
    node.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| by_key(child, key))
}

fn runtime(state: AppState, size: (f32, f32)) -> Runtime<AppState> {
    let mut runtime = rune::AppSpec::without_init("OpenChat", size, app::view)
        .with_state(state)
        .headless_runtime(size, Env::new(false, 1.0));
    runtime.frame(0.0);
    runtime
}

fn segments(sections: &[SectionEntry]) -> Vec<&'static str> {
    sections.iter().map(|entry| entry.segment).collect()
}

#[test]
fn visible_sections_hides_accounts_without_a_management_role() {
    for role in [None, Some("user"), Some("garbage")] {
        let visible = visible_sections(role);
        assert_eq!(visible.len(), SECTIONS.len() - 1, "role {role:?}");
        assert!(!visible.iter().any(|entry| entry.admin_only));
    }
    for role in [Some("admin"), Some("super-admin")] {
        let visible = visible_sections(role);
        assert_eq!(visible.len(), SECTIONS.len(), "role {role:?}");
        assert!(
            visible
                .iter()
                .any(|entry| entry.section == SettingsSection::Accounts)
        );
    }
}

#[test]
fn filter_matches_localized_labels_case_insensitively() {
    let _locale = i18n::locale_lock();
    let all = visible_sections(Some("admin"));
    assert_eq!(filter_sections(&all, ""), all);
    assert_eq!(filter_sections(&all, "   "), all);

    let models = filter_sections(&all, "MOD");
    assert_eq!(segments(&models), ["models"]);

    let trimmed = filter_sections(&all, "  agents ");
    assert_eq!(segments(&trimmed), ["agents"]);

    assert!(filter_sections(&all, "no-such-setting").is_empty());
}

#[test]
fn grouping_keeps_group_order_and_drops_empty_groups() {
    let grouped = grouped_sections(&visible_sections(Some("admin")));
    let group_ids: Vec<&str> = grouped.iter().map(|(id, _, _)| *id).collect();
    assert_eq!(
        group_ids,
        [
            "identity",
            "appBehaviour",
            "dataPrivacy",
            "integrations",
            "companion",
            "administration"
        ]
    );
    // Notifications sits in appBehaviour after Appearance (table order).
    let behaviour = grouped
        .iter()
        .find(|(id, _, _)| *id == "appBehaviour")
        .expect("appBehaviour group");
    assert_eq!(
        segments(&behaviour.2),
        ["models", "agents", "appearance", "notifications"]
    );

    let only_models = grouped_sections(&filter_sections(&visible_sections(None), "models"));
    assert_eq!(only_models.len(), 1);
    assert_eq!(only_models[0].0, "appBehaviour");
    assert_eq!(segments(&only_models[0].2), ["models"]);
}

#[test]
fn role_from_me_reads_the_role_only_from_a_2xx_body() {
    assert_eq!(
        role_from_me(200, r#"{"role":"admin"}"#).as_deref(),
        Some("admin")
    );
    assert_eq!(
        role_from_me(201, r#"{"role":"super-admin"}"#).as_deref(),
        Some("super-admin")
    );
    assert_eq!(role_from_me(401, r#"{"role":"admin"}"#), None);
    assert_eq!(role_from_me(200, r#"{}"#), None);
    assert_eq!(role_from_me(200, r#"{"role":null}"#), None);
    assert_eq!(role_from_me(200, "not json"), None);
}

#[test]
fn frame_route_changes_reset_on_entry_and_dismiss_on_moves() {
    let mut state = AppState::from_url("/settings/models");
    state.settings.role = Some("admin".to_owned());
    state.settings.nav_query.replace_text("mod");
    state.settings.drawer_open = true;

    // Section to section: drawer closes, query and role survive.
    state.apply_url("/settings/agents");
    assert!(!state.settings.drawer_open);
    assert_eq!(state.settings.nav_query.text, "mod");

    // Same-route reapply keeps the drawer (pathname dismissal in React).
    state.settings.drawer_open = true;
    state.apply_url("/settings/agents");
    assert!(state.settings.drawer_open);
    assert_eq!(state.settings.nav_query.text, "mod");

    // Leaving settings closes the drawer; the query is retained until the
    // next entry clears it, and the role persists throughout.
    state.apply_url("/");
    assert!(!state.settings.drawer_open);
    assert_eq!(state.settings.nav_query.text, "mod");
    state.apply_url("/settings");
    assert_eq!(state.settings.nav_query.text, "");
    assert!(!state.settings.drawer_open);
    assert_eq!(state.settings.role.as_deref(), Some("admin"));
}

#[test]
fn wide_view_shows_sidebar_groups_search_and_active_row_without_trigger() {
    let _locale = i18n::locale_lock();
    let state = AppState::from_url("/settings/models");
    let rt = runtime(state, WIDE);
    let tree = rt.accessibility_json();

    let title = by_key(&tree, "settings-title").expect("settings title");
    assert_eq!(title.get("role").and_then(Value::as_str), Some("heading"));
    assert_eq!(title.get("level").and_then(Value::as_u64), Some(1));
    assert!(by_key(&tree, "settings-search").is_some());
    assert!(by_key(&tree, "settings-index-trigger").is_none());

    for group in [
        "identity",
        "appBehaviour",
        "dataPrivacy",
        "integrations",
        "companion",
    ] {
        let heading = by_key(&tree, &format!("settings-group-{group}"))
            .unwrap_or_else(|| panic!("missing group heading {group}"));
        assert_eq!(heading.get("role").and_then(Value::as_str), Some("heading"));
        assert_eq!(heading.get("level").and_then(Value::as_u64), Some(2));
    }
    // No role yet: Accounts (and its administration group) stay hidden.
    assert!(by_key(&tree, "settings-nav-link-accounts").is_none());
    assert!(by_key(&tree, "settings-group-administration").is_none());
    assert!(by_key(&tree, "settings-nav-link-models").is_some());
    assert!(by_key(&tree, "settings-nav-link-index").is_some());

    // Only the active row carries the selected fill.
    let tokens = Tokens::resolve(false);
    let fill_of = |key: &str| {
        rt.elements()
            .into_iter()
            .find(|element| element.key.as_deref() == Some(key))
            .unwrap_or_else(|| panic!("missing element {key}"))
            .fill
    };
    assert_eq!(fill_of("settings-nav-row-models"), tokens.bg_selected());
    assert_ne!(fill_of("settings-nav-row-agents"), tokens.bg_selected());

    let heading = by_key(&tree, "settings-section-models").expect("section heading");
    assert_eq!(
        heading.get("name").and_then(Value::as_str),
        Some("Models"),
        "placeholder heading shows the section label"
    );
    let mut admin = AppState::from_url("/settings/models");
    admin.settings.role = Some("admin".to_owned());
    let admin_tree = runtime(admin, WIDE).accessibility_json();
    assert!(by_key(&admin_tree, "settings-nav-link-accounts").is_some());
}

#[test]
fn narrow_view_shows_trigger_and_back_link_without_the_sidebar() {
    let _locale = i18n::locale_lock();
    let state = AppState::from_url("/settings/models");
    let tree = runtime(state, NARROW).accessibility_json();
    assert!(by_key(&tree, "settings-index-trigger").is_some());
    assert!(by_key(&tree, "settings-back-to-settings").is_some());
    assert!(by_key(&tree, "settings-nav-link-models").is_none());
    assert!(by_key(&tree, "settings-search").is_none());
    assert!(by_key(&tree, "settings-section-models").is_some());

    let index_tree = runtime(AppState::from_url("/settings"), NARROW).accessibility_json();
    assert!(by_key(&index_tree, "settings-index-trigger").is_some());
    assert!(by_key(&index_tree, "settings-back-to-settings").is_none());
    let overview = by_key(&index_tree, "settings-section-index").expect("overview heading");
    assert_eq!(
        overview.get("name").and_then(Value::as_str),
        Some(i18n::text(i18n::key("settings.serverStatus")))
    );
}

#[test]
fn open_drawer_shows_the_index_and_close_restores_trigger_focus() {
    let mut state = AppState::from_url("/settings/models");
    state.settings.drawer_open = true;
    let mut runtime = runtime(state, NARROW);
    runtime.settle_all();
    runtime.frame(0.0);
    let tree = runtime.accessibility_json();
    assert!(by_key(&tree, "settings-drawer-close").is_some());
    assert!(by_key(&tree, "settings-search").is_some());
    assert!(by_key(&tree, "settings-nav-link-agents").is_some());

    runtime.update(|state, tx| close_drawer(state, tx));
    runtime.frame(1.0 / 60.0);
    assert!(!runtime.state.settings.drawer_open);
    let trigger = runtime
        .elements()
        .into_iter()
        .find(|element| element.key.as_deref() == Some("settings-index-trigger"))
        .expect("drawer trigger");
    assert!(trigger.focused, "close restores focus to the trigger");
    let tree = runtime.accessibility_json();
    assert!(by_key(&tree, "settings-nav-link-models").is_none());
}

#[test]
fn escape_closes_the_drawer_through_the_dialog_on_close() {
    let mut state = AppState::from_url("/settings");
    state.settings.drawer_open = true;
    let mut runtime = runtime(state, NARROW);
    runtime.settle_all();
    runtime.frame(0.0);
    runtime.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    runtime.frame(1.0 / 60.0);
    assert!(!runtime.state.settings.drawer_open);
}

#[test]
fn drawer_open_is_ignored_at_wide_width() {
    let mut state = AppState::from_url("/settings");
    state.settings.drawer_open = true;
    let tree = runtime(state, WIDE).accessibility_json();
    assert!(by_key(&tree, "settings-drawer-close").is_none());
    assert!(by_key(&tree, "settings-index-trigger").is_none());
    // The wide sidebar still serves the index exactly once.
    assert!(by_key(&tree, "settings-nav-link-models").is_some());
}

#[test]
fn search_no_match_renders_the_localized_empty_state() {
    let _locale = i18n::locale_lock();
    let mut state = AppState::from_url("/settings");
    state.settings.nav_query.replace_text("zzz-nothing");
    let tree = runtime(state, WIDE).accessibility_json();
    let empty = by_key(&tree, "settings-search-empty").expect("search empty state");
    let expected = i18n::format(
        i18n::key("settings.searchEmpty"),
        &[("query", i18n::Arg::Text("zzz-nothing"))],
    );
    assert_eq!(
        empty.get("name").and_then(Value::as_str),
        Some(expected.as_str())
    );
    assert!(by_key(&tree, "settings-nav-link-models").is_none());
}

#[test]
fn every_section_renders_its_placeholder_heading_key() {
    let _locale = i18n::locale_lock();
    for entry in SECTIONS {
        let state = AppState::from_url(entry.path);
        let tree = runtime(state, WIDE).accessibility_json();
        let heading = by_key(&tree, heading_key(entry.section))
            .unwrap_or_else(|| panic!("missing heading for {}", entry.path));
        // The Index section renders ServerStatus, whose heading copy is
        // settings.serverStatus rather than the nav label settings.navOverview.
        let expected_key = if entry.section == SettingsSection::Index {
            "settings.serverStatus"
        } else {
            entry.label_key
        };
        assert_eq!(
            heading.get("name").and_then(Value::as_str),
            Some(i18n::text(i18n::key(expected_key))),
            "heading label for {}",
            entry.path
        );
    }
}

#[test]
fn arrival_focus_targets_the_current_section_heading() {
    let mut runtime = runtime(AppState::default(), WIDE);
    runtime.update(|state, tx| {
        state.apply_url("/settings/appearance");
        app::arrival_focus(state, tx, &crate::app_router::Route::Home);
    });
    runtime.frame(1.0 / 60.0);
    let heading = runtime
        .elements()
        .into_iter()
        .find(|element| element.key.as_deref() == Some("settings-section-appearance"))
        .expect("appearance heading");
    assert!(
        heading.focused,
        "arrival focus lands on the section heading"
    );
}

#[test]
fn arrival_focus_is_a_no_op_for_the_same_route() {
    let mut runtime = runtime(AppState::from_url("/settings/appearance"), WIDE);
    runtime.update(|state, tx| {
        app::arrival_focus(
            state,
            tx,
            &crate::app_router::Route::Settings(crate::app_router::SettingsSection::Appearance),
        );
    });
    runtime.frame(1.0 / 60.0);
    let heading = runtime
        .elements()
        .into_iter()
        .find(|element| element.key.as_deref() == Some("settings-section-appearance"))
        .expect("appearance heading");
    assert!(!heading.focused, "same-route reapply must not steal focus");
}

#[test]
fn wide_mount_dismisses_the_drawer_so_shrinking_cannot_resurrect_it() {
    let mut state = AppState::from_url("/settings/models");
    state.settings.drawer_open = true;
    let mut runtime = runtime(state, WIDE);
    runtime.settle_all();
    runtime.frame(1.0 / 60.0);
    assert!(
        !runtime.state.settings.drawer_open,
        "wide sidebar mount dismisses the drawer (React resize effect)"
    );
}

#[test]
fn drawer_link_activation_dismisses_and_navigates_even_to_current_section() {
    let mut state = AppState::from_url("/settings/models");
    state.settings.drawer_open = true;
    let mut runtime = runtime(state, NARROW);
    runtime.settle_all();
    runtime.frame(0.0);
    assert!(runtime.accessibility_action(
        "settings-nav-link-models",
        rune::a11y::Action::Click,
        None
    ));
    runtime.settle_all();
    runtime.frame(1.0 / 60.0);
    assert!(
        !runtime.state.settings.drawer_open,
        "activating the current section in the drawer dismisses it"
    );
    assert!(matches!(
        &runtime.state.route,
        crate::app_router::Route::Settings(crate::app_router::SettingsSection::Models)
    ));
    let history = runtime.take_history_requests();
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].url, "/settings/models");
}

#[test]
fn drawer_different_section_activation_focuses_the_arriving_heading() {
    let mut state = AppState::from_url("/settings/models");
    state.settings.drawer_open = true;
    let mut runtime = runtime(state, NARROW);
    runtime.settle_all();
    runtime.frame(0.0);
    assert!(runtime.accessibility_action(
        "settings-nav-link-agents",
        rune::a11y::Action::Click,
        None
    ));
    runtime.settle_all();
    runtime.frame(1.0 / 60.0);
    assert!(!runtime.state.settings.drawer_open);
    assert!(matches!(
        &runtime.state.route,
        crate::app_router::Route::Settings(crate::app_router::SettingsSection::Agents)
    ));
    let heading = runtime
        .elements()
        .into_iter()
        .find(|element| element.key.as_deref() == Some("settings-section-agents"))
        .expect("agents heading");
    assert!(
        heading.focused,
        "different-section activation focuses the arriving heading (push_url fires no on_url_change)"
    );
}
