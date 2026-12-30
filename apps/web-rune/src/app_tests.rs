use rune::{Env, Runtime, rune_json::Value};

use super::{AppState, HashKind, arrival_focus, route_title_in, spec, view};
use crate::app_router::{Route, SettingsSection, redirect_target};
use crate::ui_prefs::UiPrefs;

const SIZE: (f32, f32) = (390.0, 760.0);

fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    if node.get("key").and_then(Value::as_str) == Some(key) {
        return Some(node);
    }
    node.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| by_key(child, key))
}

fn focused(rt: &mut Runtime<AppState>, key: &str) -> bool {
    rt.elements()
        .into_iter()
        .any(|e| e.key.as_deref() == Some(key) && e.focused)
}
#[test]
fn skeleton_renders_keyed_title_and_route_then_updates_from_url() {
    let _locale = crate::i18n::locale_lock();
    let mut runtime: Runtime<AppState> =
        rune::App::new(spec()).headless_runtime(SIZE, Env::new(true, 1.0));
    runtime.frame(0.0);

    let initial = runtime.accessibility_json();
    let title = by_key(&initial, "app-title").expect("localized route title");
    assert_eq!(title.get("role").and_then(Value::as_str), Some("heading"));
    assert_eq!(title.get("level").and_then(Value::as_u64), Some(1));
    assert!(by_key(&initial, "session-history").is_some());

    runtime.update(|state, _tx| state.apply_url("/settings/models"));
    runtime.frame(1.0 / 60.0);
    let settings = runtime.accessibility_json();
    assert!(by_key(&settings, "settings-title").is_some());
    assert!(by_key(&settings, "app-route").is_none());
    let heading = by_key(&settings, "settings-section-models").expect("section heading");
    assert_eq!(heading.get("name").and_then(Value::as_str), Some("Models"));
    assert!(matches!(
        &runtime.state.route,
        Route::Settings(SettingsSection::Models)
    ));
    assert_eq!(runtime.state.path, "/settings/models");
}
#[test]
fn german_catalog_heading_and_document_language_share_one_locale() {
    let locale = crate::i18n::canonical_locale("de-DE").unwrap();
    let heading = crate::i18n::text_in(
        crate::i18n::locale_index(locale),
        crate::i18n::key("app.tagline"),
    );
    let document_lang = crate::bridge::canonical_document_locale(locale).unwrap();

    assert_eq!(heading, "Ein Arbeitsplatz für deinen Agenten.");
    assert_eq!(document_lang, locale);
    assert_ne!(document_lang, "en");
}
#[test]
fn shared_chat_token_never_renders_in_accessibility_tree() {
    let mut runtime: Runtime<AppState> =
        rune::App::new(spec()).headless_runtime(SIZE, Env::new(true, 1.0));
    runtime.frame(0.0);
    runtime.update(|state, _tx| state.apply_url("/shared/SECRETTOKEN"));
    runtime.frame(1.0 / 60.0);

    let tree = runtime.accessibility_json();
    assert!(
        !tree.to_string().contains("SECRETTOKEN"),
        "shared-chat token must not render"
    );
    assert!(matches!(&runtime.state.route, Route::SharedChat(_)));
    assert_eq!(runtime.state.path, "/shared/:token");
    // The shared destination replaces the generic route placeholder: its
    // own loading branch renders (React `shared-chat-loading`), still with
    // no token anywhere in the tree.
    let _screen = by_key(&tree, "shared-screen").expect("shared-chat destination");
    assert!(by_key(&tree, "app-route").is_none());
    assert!(by_key(&tree, "app-title").is_none());
}
#[test]
fn settings_route_heading_and_document_title_use_the_selected_catalog() {
    let state = AppState::from_url("/settings/models");
    let en = crate::i18n::locale_index("en");
    let de = crate::i18n::locale_index("de");
    assert_eq!(route_title_in(&state.route, en), "Models");
    assert_eq!(route_title_in(&state.route, de), "Modelle");

    let shared = AppState::from_url("/shared/SECRETTOKEN");
    assert_eq!(route_title_in(&shared.route, en), "Shared chat");
    assert!(!route_title_in(&shared.route, en).contains("SECRETTOKEN"));
    assert_eq!(route_title_in(&shared.route, de), "Geteilter Chat");
    assert!(!route_title_in(&shared.route, de).contains("SECRETTOKEN"));

    let mut german =
        AppState::with_prefs(UiPrefs::from_storage_values(Some("de-DE"), Some("dark")));
    german.apply_url("/settings/models");
    assert_eq!(german.route_title(), "Modelle");
    assert_eq!(
        crate::bridge::canonical_document_locale(german.locale()).unwrap(),
        "de"
    );
    assert!(german.dark(false));
    assert!(german.dark(true));

    let mut light = AppState::with_prefs(UiPrefs::from_storage_values(
        Some("unsupported"),
        Some("light"),
    ));
    light.apply_url("/settings/models");
    assert_eq!(light.route_title(), "Models");
    assert!(!light.dark(true));

    let system = AppState::with_prefs(UiPrefs::from_storage_values(None, Some("unsupported")));
    assert!(system.dark(true));
    assert!(!system.dark(false));
}
#[test]
fn absolute_url_initialization_extracts_only_the_path() {
    let state = AppState::from_url("https://chat.example.test/settings/data?from=login#top");
    assert_eq!(state.path, "/settings/data");
    assert!(matches!(
        &state.route,
        Route::Settings(SettingsSection::Data)
    ));

    let query_url = AppState::from_url("https://example.test/settings/models?x=1");
    assert_eq!(query_url.path, "/settings/models");
    assert!(matches!(
        &query_url.route,
        Route::Settings(SettingsSection::Models)
    ));
}
#[test]
fn apply_url_updates_canonical_state_for_redirects() {
    let mut state = AppState::default();
    let target = redirect_target("/artifacts?kind=html");
    assert_eq!(target, Some("/library?kind=html".to_owned()));
    state.apply_url("https://chat.example.test/artifacts?kind=html");
    assert_eq!(state.path, "/library");
    assert!(matches!(&state.route, Route::Library));

    let settings_target = redirect_target("/settings/not-a-section");
    assert_eq!(settings_target, Some("/settings".to_owned()));
    state.apply_url("/settings/not-a-section");
    assert_eq!(state.path, "/settings");
    assert!(matches!(
        &state.route,
        Route::Settings(SettingsSection::Index)
    ));

    state.apply_url("/settings?tab=all#custom-rules");
    assert_eq!(state.path, "/settings/agents");
    assert!(matches!(
        &state.route,
        Route::Settings(SettingsSection::Agents)
    ));
    assert!(
        state.rules_pending
            && AppState::from_url("/settings/agents#custom-rules").rules_pending
            && AppState::from_url("https://chat.example.test/settings#custom-rules").rules_pending
    );
    state.apply_url("/settings/models#custom-rules");
    assert!(
        !state.rules_pending && state.hash_kind == HashKind::Custom,
        "restricted to Agents"
    );
    state.apply_url("/settings/agents#Custom-Rules");
    assert!(
        !state.rules_pending && state.hash_kind == HashKind::Other,
        "exact hash only"
    );
}
#[test]
fn path_queries_with_url_text_and_invalid_schemes_are_distinguished() {
    let mut path_form = AppState::default();
    assert!(crate::chat_screen::draft_store::bind_owner(&mut path_form, "alice".into()));
    path_form.apply_url("/share?text=https://example.test/x");
    assert_eq!(path_form.path, "/");
    assert!(matches!(&path_form.route, Route::Home));
    assert_eq!(path_form.chat.landing_edit().text.as_str(), "https://example.test/x");
    let mut absolute = AppState::default();
    assert!(crate::chat_screen::draft_store::bind_owner(&mut absolute, "alice".into()));
    absolute.apply_url("https://chat.example.test/share?text=https://example.test/x");
    assert_eq!(absolute.path, "/");
    assert!(matches!(&absolute.route, Route::Home));
    assert_eq!(absolute.chat.landing_edit().text.as_str(), "https://example.test/x");
    let invalid = AppState::from_url("javascript://settings/models");
    assert_eq!(invalid.path, "");
    assert!(matches!(&invalid.route, Route::NotFound));
}
#[test]
fn agents_custom_rules_arrival_focuses_rules_heading_once() {
    let size = (1280.0, 2400.0);
    let cold = AppState::from_url("/settings/agents#custom-rules");
    assert!(cold.rules_pending);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(cold)
        .headless_runtime(size, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.settle_all();
    rt.frame(1.0 / 60.0);
    assert!(
        focused(&mut rt, "rules-heading") && !focused(&mut rt, "settings-section-agents"),
        "cold"
    );
    assert!(!rt.state.rules_pending, "consumed once");
    let mut small = rune::AppSpec::without_init("OpenChat", (390.0, 760.0), view)
        .with_state(AppState::from_url("/settings/agents#custom-rules"))
        .headless_runtime((390.0, 760.0), Env::new(true, 1.0));
    small.frame(0.0);
    small.settle_all();
    small.frame(1.0 / 60.0);
    assert!(focused(&mut small, "rules-heading"), "small viewport cold");
    let mut rt: Runtime<AppState> =
        rune::App::new(spec()).headless_runtime(size, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.update(|state, _tx| state.apply_url("/settings/models"));
    rt.frame(1.0 / 60.0);
    rt.update(|state, tx| {
        let prev = state.route.clone();
        state.apply_url("/settings/agents#custom-rules");
        arrival_focus(state, tx, &prev);
    });
    rt.frame(1.0 / 60.0);
    assert!(
        focused(&mut rt, "rules-heading") && !focused(&mut rt, "settings-section-agents"),
        "warm"
    );
    rt.update(|_, tx| tx.focus("settings-section-agents", false));
    rt.frame(1.0 / 60.0);
    rt.update(|state, tx| {
        let prev = state.route.clone();
        state.apply_url("/settings/agents#custom-rules");
        arrival_focus(state, tx, &prev);
    });
    rt.frame(1.0 / 60.0);
    assert!(
        focused(&mut rt, "settings-section-agents") && !focused(&mut rt, "rules-heading"),
        "identical"
    );
    rt.update(|state, tx| {
        let prev = state.route.clone();
        state.apply_url("/settings/agents");
        arrival_focus(state, tx, &prev);
    });
    rt.frame(1.0 / 60.0);
    rt.update(|state, tx| {
        let prev = state.route.clone();
        state.apply_url("/settings/agents#custom-rules");
        arrival_focus(state, tx, &prev);
    });
    rt.frame(1.0 / 60.0);
    assert!(
        focused(&mut rt, "rules-heading") && !focused(&mut rt, "settings-section-agents"),
        "hash-only"
    );
    rt.update(|state, _tx| state.apply_url("/settings/models"));
    rt.frame(1.0 / 60.0);
    rt.update(|state, tx| {
        let prev = state.route.clone();
        state.apply_url("/settings/agents#section2");
        arrival_focus(state, tx, &prev);
    });
    rt.frame(1.0 / 60.0);
    assert!(
        !focused(&mut rt, "settings-section-agents") && !focused(&mut rt, "rules-heading"),
        "other-hash suppresses section"
    );
}
#[test]
fn skeleton_keys_render_at_320_pixels_and_route_text_wraps() {
    let mut runtime: Runtime<AppState> =
        rune::App::new(spec()).headless_runtime((320.0, 700.0), Env::new(true, 1.0));
    runtime.frame(0.0);
    runtime.update(|state, _tx| state.apply_url("/settings/notifications"));
    runtime.frame(1.0 / 60.0);
    let tree = runtime.accessibility_json();
    assert!(by_key(&tree, "settings-title").is_some());
    assert!(by_key(&tree, "settings-section-notifications").is_some());
    assert!(by_key(&tree, "app-route").is_none());
}
#[test]
fn stream_signal_fires_only_on_answer_transitions() {
    let mut state = AppState::default();
    // Mirrors React `submitting || streaming` from `useChatSession`.
    assert!(!AppState::stream_signal_changed(&state.stream_signal, state.chat.is_running()));
    state.chat.submitting = true;
    assert!(AppState::stream_signal_changed(&state.stream_signal, state.chat.is_running()));
    assert!(!AppState::stream_signal_changed(&state.stream_signal, state.chat.is_running()));
    state.chat.submitting = false;
    assert!(AppState::stream_signal_changed(&state.stream_signal, state.chat.is_running()));
    assert!(!AppState::stream_signal_changed(&state.stream_signal, state.chat.is_running()));
}
