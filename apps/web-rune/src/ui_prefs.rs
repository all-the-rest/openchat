//! Locale and appearance preferences shared by the Rune UI and JS storage
//! bridge. Locale values are canonicalized to the embedded `en`/`de` catalogs.

use rune::rune_json::{self, Value};

pub const STORAGE_KEY_LOCALE: &str = "openchat.locale";
pub const STORAGE_KEY_THEME: &str = "openchat.theme";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UiPrefs {
    pub locale: String,
    pub dark: Option<bool>,
}

impl Default for UiPrefs {
    fn default() -> Self {
        Self {
            locale: "en".into(),
            dark: None,
        }
    }
}

impl UiPrefs {
    /// Encodes preferences using `null` for an unspecified dark-mode choice.
    pub fn to_value(&self) -> Value {
        Value::Object(vec![
            ("locale".into(), Value::String(self.locale.clone())),
            ("dark".into(), self.dark.map_or(Value::Null, Value::Bool)),
        ])
    }

    /// Decodes preferences tolerantly; malformed fields fall back separately.
    ///
    /// Locale tags are reduced to the supported canonical catalog tag, using
    /// the same base-tag mapping as [`crate::i18n::locale_index`].
    pub fn from_value(value: &Value) -> UiPrefs {
        let Some(_) = value.as_object() else {
            return Self::default();
        };

        let locale = value
            .get("locale")
            .and_then(Value::as_str)
            .map(canonical_locale)
            .unwrap_or("en")
            .to_owned();
        let dark = value.get("dark").and_then(Value::as_bool);
        UiPrefs { locale, dark }
    }

    /// Serializes preferences as compact JSON.
    pub fn to_json(&self) -> String {
        rune_json::to_string(&self.to_value()).expect("UiPrefs values are always valid finite JSON")
    }

    /// Parses stored JSON, returning defaults for invalid or incompatible data.
    pub fn from_json_str(s: &str) -> UiPrefs {
        rune_json::parse_owned(s)
            .map(|value| Self::from_value(&value))
            .unwrap_or_default()
    }

    /// Uses an explicit stored preference in preference to the system setting.
    pub fn initial_dark(&self, system_dark: bool) -> bool {
        self.dark.unwrap_or(system_dark)
    }
}

fn canonical_locale(tag: &str) -> &'static str {
    match crate::i18n::locale_index(tag) {
        1 => "de",
        _ => "en",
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

    fn prefs_value(locale: Value, dark: Value) -> Value {
        Value::Object(vec![("locale".into(), locale), ("dark".into(), dark)])
    }

    #[test]
    fn default_preferences_use_english_and_follow_system_theme() {
        assert_eq!(
            UiPrefs::default(),
            UiPrefs {
                locale: "en".into(),
                dark: None,
            }
        );
    }

    #[test]
    fn preferences_round_trip_for_supported_locales_and_theme_choices() {
        for prefs in [
            UiPrefs {
                locale: "en".into(),
                dark: Some(true),
            },
            UiPrefs {
                locale: "de".into(),
                dark: Some(false),
            },
            UiPrefs {
                locale: "de".into(),
                dark: None,
            },
        ] {
            assert_eq!(UiPrefs::from_value(&prefs.to_value()), prefs);
            assert_eq!(UiPrefs::from_json_str(&prefs.to_json()), prefs);
        }
    }

    #[test]
    fn value_decoder_tolerates_non_objects_and_bad_field_types() {
        assert_eq!(
            UiPrefs::from_value(&Value::Array(Vec::new())),
            UiPrefs::default()
        );
        assert_eq!(
            UiPrefs::from_value(&prefs_value(Value::Int(42), Value::String("yes".into()))),
            UiPrefs::default()
        );
    }

    #[test]
    fn locale_is_canonicalized_to_an_embedded_catalog_tag() {
        assert_eq!(
            UiPrefs::from_value(&prefs_value(Value::String("de-DE".into()), Value::Null)).locale,
            "de"
        );
        assert_eq!(
            UiPrefs::from_value(&prefs_value(Value::String("fr-FR".into()), Value::Null)).locale,
            "en"
        );
    }

    #[test]
    fn malformed_json_returns_default_preferences() {
        assert_eq!(UiPrefs::from_json_str("{bad"), UiPrefs::default());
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
            };
            assert_eq!(prefs.initial_dark(system_dark), expected);
        }
    }
}
