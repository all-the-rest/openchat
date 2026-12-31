//! Design tokens from `docs/spec/08-design-tokens.md`, resolved from
//! `assets/theme.json` through Rune's theme format.
//!
//! One JSON document carries both appearances and the shared numbers; a
//! `Tokens` value resolves one appearance once, the way Rune's examples do
//! with `Theme::from_json`. Components read semantic names only, never hex.

use rune::Color;
use rune::Theme;
use std::sync::OnceLock;

/// The theme document, embedded so the wasm bundle carries its own tokens.
const THEME_JSON: &str = include_str!("../../assets/theme.json");
static RESOLVED_THEMES: OnceLock<[Tokens; 2]> = OnceLock::new();

/// Every colour token the UI may use. Both appearances define all of them
/// (spec rule: dark and light use the same token names).
pub const COLOR_TOKENS: &[&str] = &[
    "bg-app",
    "bg-sidebar",
    "bg-surface",
    "bg-elevated",
    "bg-hover",
    "bg-selected",
    "text-primary",
    "text-secondary",
    "text-muted",
    "text-inverse",
    "border-subtle",
    "border-strong",
    "accent",
    "accent-hover",
    "success",
    "warning",
    "danger",
    "focus",
    "bubble-user",
    "bubble-user-text",
    "code-bg",
    "action",
];

/// Resolved tokens for one appearance. The two embedded appearances are cached
/// process-wide so rendering frames only selects a resolved theme; it does not
/// parse the JSON or rebuild Rune's token maps.
#[derive(Clone, Debug)]
pub struct Tokens {
    theme: Theme,
}

impl Tokens {
    /// Returns cached light or dark tokens. Panics only if the embedded
    /// document is malformed: that is a build-time constant, not input.
    pub fn resolve(dark: bool) -> &'static Tokens {
        let themes = RESOLVED_THEMES.get_or_init(|| {
            [false, true].map(|dark| {
                let theme = Theme::from_json(THEME_JSON, dark)
                    .unwrap_or_else(|error| panic!("assets/theme.json: {error}"));
                Tokens { theme }
            })
        });
        &themes[usize::from(dark)]
    }

    /// The appearance these tokens were resolved for.
    pub fn is_dark(&self) -> bool {
        self.theme.dark
    }

    /// The underlying Rune theme, for tokens not exposed as methods.
    pub fn theme(&self) -> &Theme {
        &self.theme
    }

    /// A colour token by name, or `None` when the appearance lacks it.
    pub fn try_color(&self, name: &str) -> Option<Color> {
        self.theme.try_color(name)
    }

    /// A colour token by name. Panics naming similar tokens when missing.
    pub fn color(&self, name: &str) -> Color {
        self.theme.color(name)
    }

    /// A number token by name (radius, spacing, type, layout, motion).
    pub fn number(&self, name: &str) -> f32 {
        self.theme.num(name)
    }

    pub fn bg_app(&self) -> Color {
        self.color("bg-app")
    }
    pub fn bg_sidebar(&self) -> Color {
        self.color("bg-sidebar")
    }
    pub fn bg_surface(&self) -> Color {
        self.color("bg-surface")
    }
    pub fn bg_elevated(&self) -> Color {
        self.color("bg-elevated")
    }
    pub fn bg_hover(&self) -> Color {
        self.color("bg-hover")
    }
    pub fn bg_selected(&self) -> Color {
        self.color("bg-selected")
    }
    pub fn text_primary(&self) -> Color {
        self.color("text-primary")
    }
    pub fn text_secondary(&self) -> Color {
        self.color("text-secondary")
    }
    pub fn text_muted(&self) -> Color {
        self.color("text-muted")
    }
    pub fn text_inverse(&self) -> Color {
        self.color("text-inverse")
    }
    pub fn border_subtle(&self) -> Color {
        self.color("border-subtle")
    }
    pub fn border_strong(&self) -> Color {
        self.color("border-strong")
    }
    pub fn accent(&self) -> Color {
        self.color("accent")
    }
    pub fn accent_hover(&self) -> Color {
        self.color("accent-hover")
    }
    pub fn success(&self) -> Color {
        self.color("success")
    }
    pub fn warning(&self) -> Color {
        self.color("warning")
    }
    pub fn danger(&self) -> Color {
        self.color("danger")
    }
    pub fn focus(&self) -> Color {
        self.color("focus")
    }
    pub fn bubble_user(&self) -> Color {
        self.color("bubble-user")
    }
    pub fn bubble_user_text(&self) -> Color {
        self.color("bubble-user-text")
    }
    pub fn code_bg(&self) -> Color {
        self.color("code-bg")
    }
    pub fn action(&self) -> Color {
        self.color("action")
    }

    pub fn radius_sm(&self) -> f32 {
        self.number("radius-sm")
    }
    pub fn radius_md(&self) -> f32 {
        self.number("radius-md")
    }
    pub fn radius_lg(&self) -> f32 {
        self.number("radius-lg")
    }
    pub fn radius_xl(&self) -> f32 {
        self.number("radius-xl")
    }
    pub fn radius_full(&self) -> f32 {
        self.number("radius-full")
    }

    /// WCAG contrast ratio of two colours (1:1 … 21:1).
    pub fn contrast(&self, a: Color, b: Color) -> f32 {
        let (la, lb) = (a.luminance(), b.luminance());
        let (hi, lo) = if la > lb { (la, lb) } else { (lb, la) };
        (hi + 0.05) / (lo + 0.05)
    }
}

/// Precomposite a translucent token over an opaque base in sRGB (the theme's
/// `blend.mode`) to produce an opaque colour. An island root must never carry a
/// translucent fill: Rune derives the canvas clear colour from it and clears
/// unpainted seats to opaque black, so a light `bg-selected` (`#0000000d`)
/// painted directly would render as a black canvas.
pub fn opaque_over(top: Color, bottom: Color) -> Color {
    debug_assert_eq!(bottom.a, 1.0, "the base colour must be opaque");
    let a = top.a.clamp(0.0, 1.0);
    let srgb = |color: Color| -> [u8; 3] {
        let hex = color.hex();
        [1, 3, 5].map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
    };
    let (t, b) = (srgb(top), srgb(bottom));
    let mix = |i: usize| (a * f32::from(t[i]) + (1.0 - a) * f32::from(b[i])).round() as u8;
    Color::srgb_u8(mix(0), mix(1), mix(2))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn appearances() -> [&'static Tokens; 2] {
        [Tokens::resolve(false), Tokens::resolve(true)]
    }

    #[test]
    fn both_appearances_define_every_color_token() {
        for tokens in appearances() {
            for name in COLOR_TOKENS {
                assert!(
                    tokens.try_color(name).is_some(),
                    "missing colour token {name}"
                );
            }
        }
    }

    #[test]
    fn both_appearances_define_the_same_token_names() {
        let [light, dark] = appearances();
        let names = |t: &Tokens| {
            let mut names: Vec<String> = COLOR_TOKENS
                .iter()
                .filter(|name| t.try_color(name).is_some())
                .map(|name| (*name).to_owned())
                .collect();
            names.sort();
            names
        };
        assert_eq!(names(&light), names(&dark));
    }

    #[test]
    fn appearances_differ_in_surface_and_text() {
        let [light, dark] = appearances();
        assert!(!light.is_dark() && dark.is_dark());
        assert_ne!(light.bg_app(), dark.bg_app());
        assert_ne!(light.text_primary(), dark.text_primary());
        // The accent is brand-independent and shared.
        assert_eq!(light.accent(), dark.accent());
    }

    #[test]
    fn resolved_theme_cache_is_stable_and_tracks_system_appearance() {
        let light_first = Tokens::resolve(false);
        let dark = Tokens::resolve(true);
        let light_again = Tokens::resolve(false);

        assert!(std::ptr::eq(light_first, light_again));
        assert!(!light_first.is_dark());
        assert!(dark.is_dark());
        assert_ne!(light_first.bg_app(), dark.bg_app());
    }

    #[test]
    fn body_text_reaches_wcag_aa_on_app_and_surface() {
        for tokens in appearances() {
            for background in [tokens.bg_app(), tokens.bg_surface()] {
                assert!(
                    tokens.contrast(tokens.text_primary(), background) >= 4.5,
                    "primary text on {background:?}"
                );
                assert!(
                    tokens.contrast(tokens.text_secondary(), background) >= 4.5,
                    "secondary text on {background:?}"
                );
                // Muted is meta only; the spec allows it below 4.5 but it must
                // stay readable as large text / UI (3:1).
                assert!(
                    tokens.contrast(tokens.text_muted(), background) >= 3.0,
                    "muted text on {background:?}"
                );
            }
            assert!(
                tokens.contrast(tokens.bubble_user_text(), tokens.bubble_user()) >= 4.5,
                "user bubble text"
            );
        }
    }

    /// Composites `top` at `alpha` over `bottom` in sRGB space, matching the
    /// authored `blend.mode = "srgb"` in `assets/theme.json` (Rune's default
    /// runtime blend). `Color` stores linear light, so mixing here goes through
    /// the sRGB bytes `Color::hex` / `Color::srgb_u8` expose.
    fn srgb_over(top: Color, alpha: f32, bottom: Color) -> Color {
        let channels = |color: Color| -> [u8; 3] {
            let hex = color.hex();
            let byte = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).unwrap();
            [byte(1), byte(3), byte(5)]
        };
        let (t, b) = (channels(top), channels(bottom));
        let mix =
            |i: usize| (alpha * f32::from(t[i]) + (1.0 - alpha) * f32::from(b[i])).round() as u8;
        Color::srgb_u8(mix(0), mix(1), mix(2))
    }

    #[test]
    fn danger_reaches_aa_on_app_surface_and_error_tint() {
        for tokens in appearances() {
            for background in [tokens.bg_app(), tokens.bg_surface()] {
                assert!(
                    tokens.contrast(tokens.danger(), background) >= 4.5,
                    "danger text on {background:?} in dark={}",
                    tokens.is_dark()
                );
            }
            // The error card paints `danger@0.1` over `bg-app` and prints its
            // text and code lines in full `danger` on that tint.
            let tint = srgb_over(tokens.danger(), 0.1, tokens.bg_app());
            assert!(
                tokens.contrast(tokens.danger(), tint) >= 4.5,
                "danger text on the error tint {tint:?} in dark={}",
                tokens.is_dark()
            );
        }
    }

    #[test]
    fn text_inverse_reaches_aa_on_danger_in_both_appearances() {
        // The danger-filled confirm-disable chip (accounts.rs) and error
        // attachment chips (attachment_chips.rs) print `text_inverse` on
        // `danger`: 5.73:1 in light, 5.80:1 in dark.
        for tokens in appearances() {
            assert!(
                tokens.contrast(tokens.text_inverse(), tokens.danger()) >= 4.5,
                "inverse label on danger in dark={}",
                tokens.is_dark()
            );
        }
    }

    #[test]
    fn numbers_match_the_spec() {
        let tokens = Tokens::resolve(true);
        assert_eq!(tokens.radius_sm(), 8.0);
        assert_eq!(tokens.radius_md(), 16.0);
        assert_eq!(tokens.radius_lg(), 22.0);
        assert_eq!(tokens.radius_xl(), 26.0);
        assert_eq!(tokens.number("space-4"), 16.0);
        assert_eq!(tokens.number("text-base"), 15.0);
        assert_eq!(tokens.number("text-base-line"), 24.0);
        assert_eq!(tokens.number("header-height"), 52.0);
        assert_eq!(tokens.number("touch-target"), 44.0);
        assert_eq!(tokens.number("motion-base"), 180.0);
        assert_eq!(tokens.number("breakpoint-lg"), 1024.0);
    }
}
