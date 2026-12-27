//! Appearance settings section (migration M1, #165/#261), mirroring React's
//! `AppearanceSettings`: theme (system/light/dark), interface language, and
//! the reduced-motion setting, plus a token preview card.
//!
//! Theme and language persist through the existing `openchat.theme` /
//! `openchat.locale` scalars. Motion persists through `openchat.motion`
//! (`auto` / `reduce` / `no-preference`, canonically read by
//! [`crate::ui_prefs::motion_from_storage_value`]); the effective
//! reduced-motion state resolves exactly like React's
//! `resolveReducedMotion`: `reduce` forces reduced, `no-preference` forces
//! full, `auto` follows the system preference (`Cx::is_reduced_motion`).
//!
//! Documented deviations forced by the Rune runtime:
//! - An explicit motion choice does not change the Rune runtime's own
//!   animations (they follow the OS reduced-motion flag); only the preview
//!   and hints reflect the effective setting. The motion sample bar is
//!   therefore static — Rune has no pulse animation API in this view.
//! - The React header-copy island seat is not ported; the heading and
//!   description render as plain text.
//! - Each section carries both a visible `h3` heading (React's labelled-by
//!   heading) and the radio-group facade's own group label.

use rune::{Cx, El, TextStyle, Tx, col, row, text, tok::type_};

use crate::{
    app::AppState,
    components::choice,
    i18n,
    kit_adapter::kit_from_tokens,
    theme::Tokens,
    ui_prefs::{self, STORAGE_KEY_LOCALE, STORAGE_KEY_MOTION, STORAGE_KEY_THEME, UiPrefs},
};

/// React `text-xl font-semibold` (20pt/600, 28pt line height); level 2 here
/// because the settings frame title is the `h1`.
const HEADING_FONT: TextStyle = TextStyle::new(20.0, 600.0).lh(28.0);
/// React `text-sm font-semibold` section heading (14pt/600, 20pt line height).
const SECTION_HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
/// React `text-sm font-medium` preview-card title (14pt/500).
const PREVIEW_TITLE_FONT: TextStyle = TextStyle::new(14.0, 500.0).lh(20.0);
/// React `text-xs` hint / preview body (12pt/400, 16pt line height).
const HINT_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(16.0);

/// The theme radio value for a preference: `dark` / `light` / `system`.
pub(crate) fn theme_setting(prefs: &UiPrefs) -> &'static str {
    match prefs.dark {
        Some(true) => "dark",
        Some(false) => "light",
        None => "system",
    }
}

/// Effective reduced-motion state (React `resolveReducedMotion`): explicit
/// choices win, `auto` follows the system preference.
pub(crate) fn motion_effective_reduced(motion: &str, system_reduced: bool) -> bool {
    match motion {
        "reduce" => true,
        "no-preference" => false,
        _ => system_reduced,
    }
}

fn theme_label(value: &str) -> &'static str {
    match value {
        "dark" => i18n::text(i18n::key("settings.themeDark")),
        "light" => i18n::text(i18n::key("settings.themeLight")),
        _ => i18n::text(i18n::key("settings.themeSystem")),
    }
}

fn motion_label(value: &str) -> &'static str {
    match value {
        "reduce" => i18n::text(i18n::key("settings.motionReduce")),
        "no-preference" => i18n::text(i18n::key("settings.motionFull")),
        _ => i18n::text(i18n::key("settings.motionAuto")),
    }
}

fn language_label(value: &str) -> &'static str {
    match i18n::canonical_locale(value).unwrap_or("en") {
        "de" => i18n::text(i18n::key("language.de")),
        _ => i18n::text(i18n::key("language.en")),
    }
}

fn current_value_text(label: &str) -> String {
    i18n::format(
        i18n::key("settings.currentValue"),
        &[("value", i18n::Arg::Text(label))],
    )
}

/// Applies a theme radio value, persisting to the `openchat.theme` scalar.
pub(crate) fn apply_theme_value(state: &mut AppState, value: &str) {
    state.prefs_mut().dark = match value {
        "dark" => Some(true),
        "light" => Some(false),
        _ => None,
    };
    let _ = crate::bridge::storage_set(STORAGE_KEY_THEME, value);
}

/// Applies a language radio value: canonicalizes the preference, switches
/// the embedded catalog, persists to `openchat.locale`, and retitles the
/// document (React `setLocale` + document sync).
pub(crate) fn apply_locale_value(state: &mut AppState, value: &str) {
    let canonical = i18n::canonical_locale(value).unwrap_or("en");
    state.prefs_mut().locale = canonical.to_owned();
    ui_prefs::apply_locale(canonical);
    let _ = crate::bridge::storage_set(STORAGE_KEY_LOCALE, canonical);
    let _ = crate::bridge::set_document(state.route_title(), state.locale());
}

/// Applies a motion radio value, persisting to the `openchat.motion` scalar.
/// The value is canonicalized through the same rule as the startup read.
pub(crate) fn apply_motion_value(state: &mut AppState, value: &str) {
    let motion = ui_prefs::motion_from_storage_value(Some(value));
    state.prefs_mut().motion = motion.clone();
    let _ = crate::bridge::storage_set(STORAGE_KEY_MOTION, &motion);
}

fn section_heading(key: &str, label_key: &str, tokens: &Tokens) -> El {
    text(i18n::text(i18n::key(label_key)).to_owned())
        .key(key.to_owned())
        .test_id(key.to_owned())
        .role("heading")
        .level(3)
        .font(SECTION_HEADING_FONT)
        .color(tokens.text_secondary())
}

fn current_value(key: &str, label: &str, tokens: &Tokens) -> El {
    text(current_value_text(label))
        .key(key.to_owned())
        .test_id(key.to_owned())
        .font(HINT_FONT)
        .color(tokens.text_muted())
}

fn chip(key: &str, label_key: &str, tokens: &Tokens, fill: rune::Color, fg: rune::Color) -> El {
    row()
        .key(key.to_owned())
        .test_id(key.to_owned())
        .min_h(32.0)
        .px(12.0)
        .items_center()
        .fill(fill)
        // No bubble-radius token exists; `radius-md` (16pt) is the closest
        // token to React's `rounded-bubble` for these chips.
        .radius(tokens.radius_md())
        .child(
            text(i18n::text(i18n::key(label_key)).to_owned())
                .font(type_::BODY)
                .color(fg),
        )
}

/// A `dt`/`dd` definition row of the preview card.
fn definition_row(term: &str, value_key: &str, value: &str, tokens: &Tokens) -> El {
    row()
        .key(format!("{value_key}-row"))
        .w_full()
        .gap(8.0)
        .child(
            text(term.to_owned())
                .font(HINT_FONT)
                .color(tokens.text_muted()),
        )
        .child(
            text(value.to_owned())
                .key(value_key.to_owned())
                .test_id(value_key.to_owned())
                .font(HINT_FONT)
                .color(tokens.text_primary()),
        )
}

/// Renders the Appearance section body for the settings frame.
pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let system_dark = cx.system_dark();
    let dark = state.dark(system_dark);
    let tokens = Tokens::resolve(dark);
    let kit = kit_from_tokens(tokens);
    let prefs = state.prefs();
    let reduced = motion_effective_reduced(&prefs.motion, cx.is_reduced_motion());

    let theme_value = theme_setting(prefs);
    let motion_value = ui_prefs::motion_from_storage_value(Some(&prefs.motion));
    let locale_value = i18n::canonical_locale(&prefs.locale).unwrap_or("en");

    let theme_options: Vec<(String, String)> = ["system", "light", "dark"]
        .iter()
        .map(|value| ((*value).to_owned(), theme_label(value).to_owned()))
        .collect();
    let language_options: Vec<(String, String)> = ["en", "de"]
        .iter()
        .map(|value| ((*value).to_owned(), language_label(value).to_owned()))
        .collect();
    let motion_options: Vec<(String, String)> = ["auto", "reduce", "no-preference"]
        .iter()
        .map(|value| ((*value).to_owned(), motion_label(value).to_owned()))
        .collect();

    let header = col()
        .key("appearance-header")
        .w_full()
        .gap(4.0)
        .child(
            text(i18n::text(i18n::key("settings.navAppearance")).to_owned())
                .key("settings-section-appearance")
                .test_id("settings-section-appearance")
                .role("heading")
                .level(2)
                .focusable(true)
                .tab_index(-1)
                .font(HEADING_FONT)
                .color(tokens.text_primary()),
        )
        .child(
            text(i18n::text(i18n::key("settings.appearanceDescription")).to_owned())
                .key("appearance-description")
                .font(type_::BODY)
                .color(tokens.text_muted()),
        );

    let theme_section = col()
        .key("appearance-theme-section")
        .w_full()
        .gap(4.0)
        .child(section_heading(
            "appearance-theme-heading",
            "theme.label",
            tokens,
        ))
        .child(choice::radio_group(
            tokens,
            &kit,
            "theme-setting",
            i18n::text(i18n::key("theme.label")).to_owned(),
            Some(i18n::text(i18n::key("settings.themeDescription"))),
            &theme_options,
            Some(theme_value),
            false,
            |state: &mut AppState, value: &str, _tx: &mut Tx| apply_theme_value(state, value),
        ))
        .child(current_value(
            "theme-current",
            theme_label(theme_value),
            tokens,
        ));

    let language_section = col()
        .key("appearance-language-section")
        .w_full()
        .gap(4.0)
        .child(section_heading(
            "appearance-language-heading",
            "language.label",
            tokens,
        ))
        .child(choice::radio_group(
            tokens,
            &kit,
            "language-setting",
            i18n::text(i18n::key("language.label")).to_owned(),
            Some(i18n::text(i18n::key("settings.languageDescription"))),
            &language_options,
            Some(locale_value),
            false,
            |state: &mut AppState, value: &str, _tx: &mut Tx| apply_locale_value(state, value),
        ))
        .child(current_value(
            "language-current",
            language_label(locale_value),
            tokens,
        ));

    let motion_hint_key = if reduced {
        "settings.motionReducedOn"
    } else {
        "settings.motionReducedOff"
    };
    let motion_section = col()
        .key("appearance-motion-section")
        .w_full()
        .gap(4.0)
        .child(section_heading(
            "appearance-motion-heading",
            "settings.motionLabel",
            tokens,
        ))
        .child(choice::radio_group(
            tokens,
            &kit,
            "motion-setting",
            i18n::text(i18n::key("settings.motionLabel")).to_owned(),
            Some(i18n::text(i18n::key("settings.motionDescription"))),
            &motion_options,
            Some(motion_value.as_str()),
            false,
            |state: &mut AppState, value: &str, _tx: &mut Tx| apply_motion_value(state, value),
        ))
        .child(
            text(i18n::text(i18n::key(motion_hint_key)).to_owned())
                .key("motion-hint")
                .test_id("motion-hint")
                .font(HINT_FONT)
                .color(tokens.text_muted()),
        )
        .child(current_value(
            "motion-current",
            motion_label(&motion_value),
            tokens,
        ));

    // Effective theme/motion facts for the preview definition rows.
    let preview_theme = if dark {
        i18n::text(i18n::key("settings.themeDark"))
    } else {
        i18n::text(i18n::key("settings.themeLight"))
    };
    let preview_motion = if reduced {
        i18n::text(i18n::key("settings.previewMotionReduced"))
    } else {
        i18n::text(i18n::key("settings.previewMotionFull"))
    };

    let preview_card = col()
        .key("appearance-preview-card")
        .w_full()
        .px(16.0)
        .py(16.0)
        .fill(tokens.bg_surface())
        .border(1.0, tokens.border_subtle())
        .radius(tokens.radius_md())
        .child(
            text(i18n::text(i18n::key("settings.previewTitle")).to_owned())
                .key("preview-title")
                .font(PREVIEW_TITLE_FONT)
                .color(tokens.text_primary()),
        )
        .child(
            text(i18n::text(i18n::key("settings.previewBody")).to_owned())
                .key("preview-body")
                .mt(4.0)
                .font(HINT_FONT)
                .color(tokens.text_muted()),
        )
        .child(
            row()
                .key("preview-chips")
                .w_full()
                .gap(8.0)
                .mt(12.0)
                .items_center()
                .child(chip(
                    "preview-bubble",
                    "settings.previewBubble",
                    tokens,
                    tokens.bubble_user(),
                    tokens.bubble_user_text(),
                ))
                .child({
                    let mut reply = chip(
                        "preview-reply",
                        "settings.previewReply",
                        tokens,
                        tokens.bg_elevated(),
                        tokens.text_secondary(),
                    );
                    reply = reply.border(1.0, tokens.border_subtle());
                    reply
                }),
        )
        .child(
            // Static sample (React's pulse collapses under reduced motion);
            // see the module docs for the runtime deviation. The inner bar
            // spans one third via 1:2 grow weights over a hover track; the
            // `focus` token stands in for React's `bg-focus-ring`.
            row()
                .key("motion-sample")
                .test_id("motion-sample")
                .w_full()
                .h(8.0)
                .mt(16.0)
                .fill(tokens.bg_hover())
                .radius(tokens.radius_full())
                .child(
                    row()
                        .key("motion-sample-bar")
                        .h(8.0)
                        .grow(1.0)
                        .fill(tokens.focus())
                        .radius(tokens.radius_full()),
                )
                .child(row().key("motion-sample-spacer").grow(2.0)),
        )
        .child(
            col()
                .key("preview-definitions")
                .w_full()
                .gap(4.0)
                .mt(12.0)
                .child(definition_row(
                    i18n::text(i18n::key("settings.previewTheme")),
                    "preview-theme",
                    preview_theme,
                    tokens,
                ))
                .child(definition_row(
                    i18n::text(i18n::key("settings.previewMotion")),
                    "preview-motion",
                    preview_motion,
                    tokens,
                )),
        );

    let preview_section = col()
        .key("appearance-preview")
        .test_id("appearance-preview")
        .w_full()
        .gap(8.0)
        .child(section_heading(
            "appearance-preview-heading",
            "settings.previewLabel",
            tokens,
        ))
        .child(preview_card);

    col()
        .key("settings-appearance")
        .test_id("settings-appearance")
        .w_full()
        .gap(24.0)
        .child(header)
        .child(theme_section)
        .child(language_section)
        .child(motion_section)
        .child(preview_section)
}

#[cfg(test)]
#[path = "appearance_screen_tests.rs"]
mod tests;
