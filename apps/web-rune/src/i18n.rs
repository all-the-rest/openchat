//! The OpenChat message catalog, generated from `catalogs/` at build time.
//!
//! Keys come from the Lingui catalogs. Prefer the [`t!`] macro: it resolves the
//! key in a `const` block, so a name missing from the catalog fails the build
//! (also in release), instead of aborting the island at render time.

// Defines KEYS, PLURALS and CATALOG.
include!(concat!(env!("OUT_DIR"), "/i18n.rs"));

use rune_i18n::I18n;
pub use rune_i18n::{Arg, Key};

/// The app translator. Locale 0 is the source locale (English).
pub static I18N: I18n = I18n::new(&CATALOG);

/// A key by name, checked against the generated key list. `const`: an unknown
/// name panics at compile time when evaluated in a `const` context.
pub const fn key(name: &str) -> Key {
    Key::named(KEYS, name)
}

/// The message for `key` in the current locale, falling back to the source.
pub fn text(key: Key) -> &'static str {
    I18N.text(key)
}

/// The message for `key` in an explicit locale index.
pub fn text_in(locale: usize, key: Key) -> &'static str {
    I18N.text_in(locale, key)
}

/// Formats an ICU message, e.g.
/// `format(key("settings.currentValue"), &[("value", Arg::Text(label))])`.
pub fn format(key: Key, args: &[(&str, Arg<'_>)]) -> String {
    I18N.format_args(key, args)
}

/// A catalog message by literal key, compile-checked: `t!("app.tagline")`.
#[macro_export]
macro_rules! t {
    ($name:literal) => {{
        const KEY: $crate::i18n::Key = $crate::i18n::key($name);
        $crate::i18n::text(KEY)
    }};
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_key_resolves_in_every_embedded_locale() {
        let keys = I18N.catalog().keys();
        assert!(keys.len() > 1600, "the whole Lingui catalog is embedded");
        for locale in 0..I18N.locales().len() {
            // Non-source messages are embedded on native; a fallback would
            // otherwise hide a missing translation.
            assert!(I18N.catalog().present(locale), "locale {locale} is loaded");
            for name in keys {
                let message = I18N.text_in(locale, key(name));
                assert!(!message.is_empty(), "{} in locale {locale}", name);
            }
        }
    }

    #[test]
    fn german_is_really_translated_not_fallen_back() {
        let de = I18N.find_locale("de").expect("German catalog");
        let keys = I18N.catalog().keys();
        let translated = keys
            .iter()
            .filter(|name| I18N.text_in(de, key(name)) != I18N.text_in(0, key(name)))
            .count();
        // Fallback would make every German lookup equal to English.
        assert!(
            translated > keys.len() / 2,
            "{translated} of {} messages differ from English",
            keys.len()
        );
        assert_eq!(t!("app.tagline"), "A workspace for your agent.");
        assert_eq!(
            I18N.text_in(de, key("app.tagline")),
            "Ein Arbeitsplatz für deinen Agenten."
        );
    }
}

/// The catalog index for a locale tag, in `catalogs/locales.json` order.
pub fn locale_index(locale: &str) -> usize {
    match locale.split(['-', '_']).next().unwrap_or("en") {
        "de" => 1,
        _ => 0,
    }
}

#[cfg(test)]
mod locale_tests {
    use super::locale_index;

    #[test]
    fn locale_tags_map_to_their_catalog_index() {
        assert_eq!(locale_index("en"), 0);
        assert_eq!(locale_index("de"), 1);
        assert_eq!(locale_index("de-DE"), 1);
        assert_eq!(locale_index(""), 0);
        assert_eq!(locale_index("fr"), 0);
    }
}
