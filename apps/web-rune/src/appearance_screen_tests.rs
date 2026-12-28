use super::*;
use crate::app;
use crate::ui_prefs::{UiPrefs, motion_from_storage_value};
use rune::{Env, Runtime, rune_json::Value};

/// The catalog locale is process-global and the locale-switching test
/// flips it mid-run; render+assert tests in this module must hold the
/// lock so the flip cannot land between rendering and expectation
/// (observed CI flake: German motion hint vs English expectation).
static LOCALE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn locale_lock() -> std::sync::MutexGuard<'static, ()> {
    LOCALE_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

const WIDE: (f32, f32) = (1280.0, 900.0);

fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    if node.get("key").and_then(Value::as_str) == Some(key) {
        return Some(node);
    }
    node.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| by_key(child, key))
}

fn name_of<'a>(tree: &'a Value, key: &str) -> Option<&'a str> {
    by_key(tree, key)?.get("name").and_then(Value::as_str)
}

fn runtime(state: AppState) -> Runtime<AppState> {
    let mut runtime = rune::AppSpec::without_init("OpenChat", WIDE, app::view)
        .with_state(state)
        .headless_runtime(WIDE, Env::new(false, 1.0));
    runtime.frame(0.0);
    runtime
}

fn appearance_runtime() -> Runtime<AppState> {
    runtime(AppState::from_url("/settings/appearance"))
}

fn expected_current(label_key: &str) -> String {
    i18n::format(
        i18n::key("settings.currentValue"),
        &[("value", i18n::Arg::Text(i18n::text(i18n::key(label_key))))],
    )
}

/// Activates a radio option through the accessibility Click action first
/// (the settings drawer precedent); headless runtimes that do not dispatch
/// a11y clicks to radio items fall back to a direct element click (the
/// `choice` facade test precedent). Returns after a frame either way.
fn activate_option(runtime: &mut Runtime<AppState>, key: &str) {
    runtime.settle_all();
    runtime.frame(0.0);
    let _ = runtime.accessibility_action(key, rune::a11y::Action::Click, None);
    runtime.settle_all();
    runtime.frame(1.0 / 60.0);
}

#[test]
fn theme_setting_maps_the_optional_dark_preference() {
    let prefs = |dark| UiPrefs {
        locale: "en".into(),
        dark,
        motion: "auto".into(),
    };
    assert_eq!(theme_setting(&prefs(Some(true))), "dark");
    assert_eq!(theme_setting(&prefs(Some(false))), "light");
    assert_eq!(theme_setting(&prefs(None)), "system");
    assert_eq!(UiPrefs::default().motion, "auto");
}

#[test]
fn motion_storage_and_effective_reduction_follow_the_react_rules() {
    for valid in ["auto", "reduce", "no-preference"] {
        assert_eq!(motion_from_storage_value(Some(valid)), valid);
    }
    for invalid in [None, Some(""), Some("garbage"), Some("REDUCE")] {
        assert_eq!(motion_from_storage_value(invalid), "auto");
    }

    // reduce -> reduced, no-preference -> full, auto -> system, both ways.
    assert!(motion_effective_reduced("reduce", true));
    assert!(motion_effective_reduced("reduce", false));
    assert!(!motion_effective_reduced("no-preference", true));
    assert!(!motion_effective_reduced("no-preference", false));
    assert!(motion_effective_reduced("auto", true));
    assert!(!motion_effective_reduced("auto", false));
}

#[test]
fn appearance_view_renders_all_sections_with_default_current_values() {
    let _locale = locale_lock();
    let runtime = appearance_runtime();
    let tree = runtime.accessibility_json();

    // Arrival-focus heading: level 2 under the frame's level-1 title.
    let heading = by_key(&tree, "settings-section-appearance").expect("appearance heading");
    assert_eq!(heading.get("role").and_then(Value::as_str), Some("heading"));
    assert_eq!(heading.get("level").and_then(Value::as_u64), Some(2));
    assert_eq!(
        heading.get("name").and_then(Value::as_str),
        Some(i18n::text(i18n::key("settings.navAppearance")))
    );

    // Radio groups with every option keyed by facade index.
    for key in [
        "theme-setting-option-0",
        "theme-setting-option-1",
        "theme-setting-option-2",
        "language-setting-option-0",
        "language-setting-option-1",
        "motion-setting-option-0",
        "motion-setting-option-1",
        "motion-setting-option-2",
        "appearance-theme-heading",
        "appearance-language-heading",
        "appearance-motion-heading",
        "appearance-preview-heading",
    ] {
        assert!(by_key(&tree, key).is_some(), "missing {key}");
    }

    // Defaults: system theme, English, motion auto; the headless system
    // preference is not reduced-motion, so the hint/preview read "full".
    assert_eq!(
        name_of(&tree, "theme-current"),
        Some(expected_current("settings.themeSystem").as_str())
    );
    assert_eq!(
        name_of(&tree, "language-current"),
        Some(expected_current("language.en").as_str())
    );
    assert_eq!(
        name_of(&tree, "motion-current"),
        Some(expected_current("settings.motionAuto").as_str())
    );
    assert_eq!(
        name_of(&tree, "motion-hint"),
        Some(i18n::text(i18n::key("settings.motionReducedOff")))
    );

    // Preview: system resolves to light in this Env; motion resolves full.
    assert!(by_key(&tree, "appearance-preview").is_some());
    assert_eq!(
        name_of(&tree, "preview-theme"),
        Some(i18n::text(i18n::key("settings.themeLight")))
    );
    assert_eq!(
        name_of(&tree, "preview-motion"),
        Some(i18n::text(i18n::key("settings.previewMotionFull")))
    );
    // Chips are containers; assert their presence by key (their text
    // children render inside them without carrying the chip key).
    assert!(by_key(&tree, "preview-bubble").is_some());
    assert!(by_key(&tree, "preview-reply").is_some());
    assert!(by_key(&tree, "motion-sample").is_some());
}

#[test]
fn theme_radio_activation_sets_dark_preference_and_updates_preview() {
    let _locale = locale_lock();
    let mut runtime = appearance_runtime();
    activate_option(&mut runtime, "theme-setting-option-2");
    if runtime.state.prefs().dark != Some(true) {
        // Documented fallback: direct click (choice facade precedent).
        runtime.click("theme-setting-option-2");
        runtime.frame(1.0 / 60.0);
    }
    assert_eq!(runtime.state.prefs().dark, Some(true));

    let tree = runtime.accessibility_json();
    assert_eq!(
        name_of(&tree, "theme-current"),
        Some(expected_current("settings.themeDark").as_str())
    );
    assert_eq!(
        name_of(&tree, "preview-theme"),
        Some(i18n::text(i18n::key("settings.themeDark")))
    );
}

#[test]
fn motion_radio_activation_sets_preference_and_reduced_hint_and_preview() {
    let _locale = locale_lock();
    let mut runtime = appearance_runtime();
    activate_option(&mut runtime, "motion-setting-option-1");
    if runtime.state.prefs().motion != "reduce" {
        runtime.click("motion-setting-option-1");
        runtime.frame(1.0 / 60.0);
    }
    assert_eq!(runtime.state.prefs().motion, "reduce");

    let tree = runtime.accessibility_json();
    assert_eq!(
        name_of(&tree, "motion-hint"),
        Some(i18n::text(i18n::key("settings.motionReducedOn")))
    );
    assert_eq!(
        name_of(&tree, "motion-current"),
        Some(expected_current("settings.motionReduce").as_str())
    );
    assert_eq!(
        name_of(&tree, "preview-motion"),
        Some(i18n::text(i18n::key("settings.previewMotionReduced")))
    );
}

#[test]
fn locale_radio_activation_sets_german_preference_then_restores_english() {
    let _locale = locale_lock();
    let mut runtime = appearance_runtime();
    activate_option(&mut runtime, "language-setting-option-1");
    if runtime.state.prefs().locale != "de" {
        runtime.click("language-setting-option-1");
        runtime.frame(1.0 / 60.0);
    }
    assert_eq!(runtime.state.prefs().locale, "de");

    // Capture the German rendering, then restore the shared catalog locale
    // before asserting so parallel tests never observe the switch.
    let german_current = name_of(&runtime.accessibility_json(), "language-current")
        .unwrap_or_default()
        .to_owned();
    runtime.update(|state, _tx| apply_locale_value(state, "en"));
    runtime.frame(1.0 / 60.0);

    assert_eq!(runtime.state.prefs().locale, "en");
    assert!(
        german_current.contains("Deutsch"),
        "German current-value text, got {german_current:?}"
    );
}

#[test]
fn apply_helpers_canonicalize_and_persist_values() {
    let mut runtime = appearance_runtime();

    runtime.update(|state, _tx| {
        apply_theme_value(state, "light");
        apply_motion_value(state, "no-preference");
    });
    runtime.frame(1.0 / 60.0);
    assert_eq!(runtime.state.prefs().dark, Some(false));
    assert_eq!(runtime.state.prefs().motion, "no-preference");
    let tree = runtime.accessibility_json();
    assert_eq!(
        name_of(&tree, "theme-current"),
        Some(expected_current("settings.themeLight").as_str())
    );
    assert_eq!(
        name_of(&tree, "motion-hint"),
        Some(i18n::text(i18n::key("settings.motionReducedOff")))
    );

    runtime.update(|state, _tx| apply_motion_value(state, "garbage"));
    assert_eq!(runtime.state.prefs().motion, "auto");
}
