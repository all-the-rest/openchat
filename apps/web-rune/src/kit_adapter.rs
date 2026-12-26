//! Adapts OpenChat's semantic tokens to Rune Kit's component palette.
//!
//! | Rune fields | Source |
//! | --- | --- |
//! | `page`, `bg_base` | `bg-app` |
//! | `bg_deep`, `layer_01` | `bg-sidebar` |
//! | `bg_button_neutral`, `layer_02`, `surface_base`, `surface_weak` | `bg-surface` |
//! | `layer_03`, `layer_04`, `surface_raised`, `surface_raised_base`, `surface_float` | `bg-elevated` |
//! | `hover`, `surface_hover`, `surface_raised_hover` | `bg-hover` |
//! | `pressed` | `bg-selected` |
//! | `text_base`, `text_strong`, `icon_base` | `text-primary` |
//! | `text_weak`, `icon_muted` | `text-secondary` |
//! | `text_muted`, `text_faint`, `icon_faint`, `icon_weaker` | `text-muted` |
//! | `text_inverse`, `text_invert_strong`, `icon_inverse` | `text-inverse` |
//! | `text_accent`, `icon_accent`, `bg_accent`, `border_active` | `accent` |
//! | `border_muted`, `border_base`, `border_weak`, `border_disabled` | `border-subtle` |
//! | `border_strong`, `border_hover` | `border-strong` |
//! | `border_focus` | `focus` |
//! | Each `StateColors` member | Its matching `success`, `warning`, or `danger` token |
//! | `radius.xs`, `radius.sm` | `radius-sm` |
//! | `radius.md`, `radius.lg`, `radius.xl` | `radius-md`, `radius-lg`, `radius-xl` |
//! | Type scale, glyphs, elevation, motion, and unlisted palette fields | Neutral Kit |
//! | `radius-full` and `code-bg` | Not represented by `Kit`; apply `code-bg` to a `MarkdownStyle` separately |
//!
//! The one OpenChat token per status is copied to all four status slots rather than
//! synthesizing tints or contrast colours. `border_focus` uses the distinct `focus`
//! token (rather than `accent`) when the two differ. `Kit::neutral` supplies all
//! uncovered values, including submit sheen, scrim, knobs, and the `std_*` legacy set.
//! Its `blend_over: None` is retained, matching `Kit::neutral` and the sRGB theme.

use rune::Color;
use rune_kit::StateColors;

/// Builds a Rune Kit with OpenChat's semantic colours and radius scale.
pub fn kit_from_tokens(tokens: &crate::theme::Tokens) -> rune_kit::Kit {
    let mut kit = rune_kit::Kit::neutral(tokens.is_dark());
    let c = &mut kit.c;

    c.page = tokens.bg_app();
    c.bg_base = tokens.bg_app();
    c.bg_deep = tokens.bg_sidebar();
    c.layer_01 = tokens.bg_sidebar();
    c.bg_button_neutral = tokens.bg_surface();
    c.layer_02 = tokens.bg_surface();
    c.surface_base = tokens.bg_surface();
    c.surface_weak = tokens.bg_surface();
    c.layer_03 = tokens.bg_elevated();
    c.layer_04 = tokens.bg_elevated();
    c.surface_raised = tokens.bg_elevated();
    c.surface_raised_base = tokens.bg_elevated();
    c.surface_float = tokens.bg_elevated();
    c.hover = tokens.bg_hover();
    c.surface_hover = tokens.bg_hover();
    c.surface_raised_hover = tokens.bg_hover();
    c.pressed = tokens.bg_selected();

    c.text_base = tokens.text_primary();
    c.text_strong = tokens.text_primary();
    c.icon_base = tokens.text_primary();
    c.text_weak = tokens.text_secondary();
    c.icon_muted = tokens.text_secondary();
    c.text_muted = tokens.text_muted();
    c.text_faint = tokens.text_muted();
    c.icon_faint = tokens.text_muted();
    c.icon_weaker = tokens.text_muted();
    c.text_inverse = tokens.text_inverse();
    c.text_invert_strong = tokens.text_inverse();
    c.icon_inverse = tokens.text_inverse();
    c.text_accent = tokens.accent();
    c.icon_accent = tokens.accent();
    c.bg_accent = tokens.accent();
    c.border_active = tokens.accent();

    c.border_muted = tokens.border_subtle();
    c.border_base = tokens.border_subtle();
    c.border_weak = tokens.border_subtle();
    c.border_disabled = tokens.border_subtle();
    c.border_strong = tokens.border_strong();
    c.border_hover = tokens.border_strong();
    c.border_focus = tokens.focus();

    c.success = state_colors(tokens.success());
    c.warning = state_colors(tokens.warning());
    c.danger = state_colors(tokens.danger());

    kit.radius = rune_kit::Radius {
        xs: tokens.radius_sm(),
        sm: tokens.radius_sm(),
        md: tokens.radius_md(),
        lg: tokens.radius_lg(),
        xl: tokens.radius_xl(),
    };

    kit
}

/// Resolves OpenChat tokens and adapts them for one appearance.
pub fn kit_for_dark(dark: bool) -> rune_kit::Kit {
    kit_from_tokens(&crate::theme::Tokens::resolve(dark))
}

fn state_colors(color: Color) -> StateColors {
    StateColors {
        bg: color,
        fg: color,
        border: color,
        icon: color,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_appearances_build_from_openchat_tokens() {
        for dark in [false, true] {
            let tokens = crate::theme::Tokens::resolve(dark);
            let kit = kit_from_tokens(&tokens);

            assert_eq!(kit.c.page, tokens.bg_app());
            assert_eq!(kit.c.text_base, tokens.text_primary());
            assert_eq!(kit.c.text_accent, tokens.accent());
            assert_eq!(kit.radius.md, tokens.radius_md());
            assert_eq!(kit.dark, dark);
        }
    }

    #[test]
    fn markdown_parser_emits_inline_code() {
        let events: Vec<_> = rune_markdown::Parser::new("Read `Rune`").collect();

        assert!(events.iter().any(
            |event| matches!(event, rune_markdown::Event::Code(code) if code.as_ref() == "Rune")
        ));
    }
}
