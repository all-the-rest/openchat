//! Locale, theme, and motion preferences shared by the Rune UI and the JS
//! storage bridge. Locale values are canonicalized to the embedded
//! `en`/`de` catalogs; motion values follow React's `openchat.motion`
//! scalar (`auto` / `reduce` / `no-preference`, default `auto`).

pub const STORAGE_KEY_LOCALE: &str = "openchat.locale";
pub const STORAGE_KEY_THEME: &str = "openchat.theme";
pub const STORAGE_KEY_MOTION: &str = "openchat.motion";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UiPrefs {
    pub locale: String,
    pub dark: Option<bool>,
    pub motion: String,
}

impl Default for UiPrefs {
    fn default() -> Self {
        Self {
            locale: "en".into(),
            dark: None,
            motion: "auto".into(),
        }
    }
}

/// Canonicalizes a raw stored motion scalar (React `resolveMotionSetting`):
/// the three valid settings pass through, anything else falls back to `auto`.
pub fn motion_from_storage_value(value: Option<&str>) -> String {
    match value {
        Some("auto" | "reduce" | "no-preference") => value.unwrap().to_owned(),
        _ => "auto".to_owned(),
    }
}

impl UiPrefs {
    /// Reads the two independent raw scalar values used by the React app.
    ///
    /// Missing or unsupported values fall back independently to English and
    /// the system theme. Locale aliases are canonicalized through the embedded
    /// catalog rather than depending on its manifest index order.
    /// Motion-independent: `from_storage_values` always yields `auto`;
    /// [`motion_from_storage_value`] applied to the `openchat.motion`
    /// scalar overwrites it during startup reads.
    pub fn from_storage_values(locale: Option<&str>, theme: Option<&str>) -> UiPrefs {
        let locale = locale
            .and_then(|tag| crate::i18n::canonical_locale(tag).ok())
            .unwrap_or("en")
            .to_owned();
        let dark = match theme {
            Some("dark") => Some(true),
            Some("light") => Some(false),
            Some("system") | None => None,
            Some(_) => None,
        };
        UiPrefs {
            locale,
            dark,
            motion: "auto".into(),
        }
    }

    /// Returns the React-compatible raw locale and theme storage values.
    pub fn to_storage_values(&self) -> (&'static str, &'static str) {
        let locale = crate::i18n::canonical_locale(&self.locale).unwrap_or("en");
        let theme = match self.dark {
            Some(true) => "dark",
            Some(false) => "light",
            None => "system",
        };
        (locale, theme)
    }

    /// Uses an explicit stored preference in preference to the system setting.
    pub fn initial_dark(&self, system_dark: bool) -> bool {
        self.dark.unwrap_or(system_dark)
    }
}

/// Applies a locale using the embedded Rune i18n catalog.
pub fn apply_locale(tag: &str) {
    let locale = crate::i18n::canonical_locale(tag).unwrap_or("en");
    let _ = crate::i18n::set_locale(locale);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_preferences_use_english_and_follow_system_theme() {
        assert_eq!(UiPrefs::default().motion, "auto");
        assert_eq!(
            UiPrefs::default(),
            UiPrefs {
                locale: "en".into(),
                dark: None,
                motion: "auto".into(),
            }
        );
    }

    #[test]
    fn motion_storage_values_canonicalize_to_auto_when_invalid() {
        assert_eq!(STORAGE_KEY_MOTION, "openchat.motion");
        for valid in ["auto", "reduce", "no-preference"] {
            assert_eq!(motion_from_storage_value(Some(valid)), valid);
            let mut prefs = UiPrefs::from_storage_values(None, None);
            prefs.motion = motion_from_storage_value(Some(valid));
            assert_eq!(prefs.motion, valid);
        }
        for invalid in [None, Some(""), Some("garbage"), Some("REDUCE")] {
            assert_eq!(motion_from_storage_value(invalid), "auto");
        }
        // from_storage_values stays motion-independent.
        assert_eq!(UiPrefs::from_storage_values(None, None).motion, "auto");
    }

    #[test]
    fn preferences_round_trip_through_react_scalar_storage_values() {
        assert_eq!(STORAGE_KEY_LOCALE, "openchat.locale");
        assert_eq!(STORAGE_KEY_THEME, "openchat.theme");
        assert_eq!(UiPrefs::default().to_storage_values(), ("en", "system"));

        for (locale, theme, dark) in [
            ("en", "dark", Some(true)),
            ("en", "light", Some(false)),
            ("en", "system", None),
            ("de", "dark", Some(true)),
            ("de", "light", Some(false)),
            ("de", "system", None),
        ] {
            let prefs = UiPrefs {
                locale: locale.into(),
                dark,
                motion: "auto".into(),
            };
            assert_eq!(prefs.motion, "auto");
            assert_eq!(prefs.to_storage_values(), (locale, theme));
            assert_eq!(
                UiPrefs::from_storage_values(Some(locale), Some(theme)),
                prefs
            );
        }
    }

    #[test]
    fn storage_decoder_canonicalizes_locale_and_defaults_invalid_scalars() {
        assert_eq!(
            UiPrefs::from_storage_values(Some("de-DE"), Some("light")),
            UiPrefs {
                locale: "de".into(),
                dark: Some(false),
                motion: "auto".into(),
            }
        );
        assert_eq!(
            UiPrefs::from_storage_values(Some("fr-FR"), Some("unsupported")),
            UiPrefs::default()
        );
        assert_eq!(UiPrefs::from_storage_values(None, None), UiPrefs::default());
    }

    #[test]
    fn explicit_theme_preference_wins_over_system_setting() {
        let cases = [
            (Some(true), false, true),
            (Some(true), true, true),
            (Some(false), false, false),
            (Some(false), true, false),
            (None, false, false),
            (None, true, true),
        ];
        for (dark, system_dark, expected) in cases {
            let prefs = UiPrefs {
                locale: "en".into(),
                dark,
                motion: "auto".into(),
            };
            assert_eq!(prefs.initial_dark(system_dark), expected);
        }
    }
}
