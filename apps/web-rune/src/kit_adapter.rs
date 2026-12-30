//! Adapts OpenChat's semantic tokens to Rune Kit's component palette.
//!
//! | Rune fields | Source / resolution |
//! | --- | --- |
//! | `page` | `bg-app` |
//! | `bg_base`, `bg_button_neutral`, `layer_02`, `surface_base`, `surface_weak` | `bg-surface` |
//! | `bg_deep`, `layer_01` | `bg-sidebar` |
//! | `layer_03`, `layer_04`, `surface_raised`, `surface_raised_base`, `surface_float` | `bg-elevated` |
//! | `hover`, `surface_hover`, `surface_raised_hover` | `bg-hover` |
//! | `pressed` | `bg-selected` |
//! | `text_base`, `text_strong`, `icon_base` | `text-primary` |
//! | `text_weak`, `icon_muted` | `text-secondary` |
//! | `text_muted`, `text_faint` | `text-muted`, minimally stepped toward `text-primary` for 4.5:1 on base and composited interaction fills |
//! | `icon_faint`, `icon_weaker` | `text-muted`, minimally stepped toward `text-primary` for 3:1 on `bg-elevated` |
//! | `text_inverse`, `text_invert_strong`, `icon_inverse` | `text-inverse` |
//! | `text_accent` | `accent`, minimally stepped toward `text-primary`/`text-inverse` for 4.5:1 on base and composited interaction fills |
//! | `icon_accent` | `accent`, minimally stepped toward `text-primary`/`text-inverse` for 3:1 on `bg-elevated` |
//! | `bg_accent` | `accent`, minimally stepped toward `text-primary` for 4.5:1 with inverse ink |
//! | `border_active` | Raw `accent` |
//! | `border_muted`, `border_base`, `border_weak`, `border_disabled` | `border-subtle` |
//! | `border_strong`, `border_hover` | `border-strong` |
//! | `border_focus` | `focus`, minimally stepped toward `text-primary` (light) or white (dark) for 3:1 on base and composited interaction fills and status-tint fills |
//! | Status `bg` | Matching status token at 12% alpha, composited over `bg-app` in sRGB |
//! | Status `fg`, `icon` | Matching status token, minimally stepped toward the nearer passing `text-primary`/`text-inverse` endpoint; 4.5:1 vs status fill |
//! | Status `border` | Matching status token, minimally stepped toward the nearer passing text endpoint; 3:1 vs `bg-app` and its 12% status tint |
//! | `radius.xs`, `radius.sm` | `radius-sm` |
//! | `radius.md`, `radius.lg`, `radius.xl` | `radius-md`, `radius-lg`, `radius-xl` |
//! | `ty.small`, `ty.small_medium` | `text-xs`, `text-xs-line`; retain neutral weights |
//! | `ty.ui`, `ty.ui_medium` | `text-sm`, neutral 20-point line height; retain neutral weights |
//! | `ty.ui_compact`, `ty.text_small`, `ty.text_small_medium` | `text-sm`, `text-sm-line`; retain neutral weights |
//! | `ty.body`, `ty.body_medium` | `text-base`, `text-base-line`; retain neutral weights |
//! | `ty.text_xsmall`, `ty.mono`, glyphs, elevation, motion, and unlisted palette fields | Neutral Kit |
//! | `radius-full` and `code-bg` | Not represented by `Kit`; apply `code-bg` to `MarkdownStyle` separately |
//! | `c.info` | Neutral Kit; OpenChat has no `info` token |
//!
//! Status fills use a modest 12% tint so their labels remain legible. Stepping
//! uses Rune's linear-light `Color::mix` and the least interpolation that clears
//! each stated floor; text endpoints are existing semantic tokens, not new colours.
//! Muted and faint text retain their token identity but are stepped to 4.5:1;
//! icon indicators and focus outlines use the 3:1 non-text floor. The UI line
//! height stays at neutral's 20 points for control rhythm; compact UI uses
//! OpenChat's 18-point token. `Kit::neutral` supplies uncovered fields and
//! `blend_over: None`.

use rune::{Color, TextStyle};
use rune_kit::StateColors;

const STATUS_BG_ALPHA: f32 = 0.12;
const AA_TEXT: f32 = 4.5;
const UI_CONTRAST: f32 = 3.0;

/// Builds a Rune Kit with OpenChat's semantic colours, type scale, and radii.
pub fn kit_from_tokens(tokens: &crate::theme::Tokens) -> rune_kit::Kit {
    let mut kit = rune_kit::Kit::neutral(tokens.is_dark());
    let c = &mut kit.c;

    c.page = tokens.bg_app();
    c.bg_base = tokens.bg_surface();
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

    let text_backgrounds = text_backgrounds(tokens);
    let muted_ink = stepped_ink(
        tokens,
        tokens.text_muted(),
        &[tokens.text_primary()],
        &text_backgrounds,
        AA_TEXT,
    );
    let icon_muted_ink = stepped_ink(
        tokens,
        tokens.text_muted(),
        &[tokens.text_primary()],
        &[tokens.bg_elevated()],
        UI_CONTRAST,
    );
    c.text_base = tokens.text_primary();
    c.text_strong = tokens.text_primary();
    c.icon_base = tokens.text_primary();
    c.text_weak = tokens.text_secondary();
    c.icon_muted = tokens.text_secondary();
    c.text_muted = muted_ink;
    c.text_faint = muted_ink;
    c.icon_faint = icon_muted_ink;
    c.icon_weaker = icon_muted_ink;
    c.text_inverse = tokens.text_inverse();
    c.text_invert_strong = tokens.text_inverse();
    c.icon_inverse = tokens.text_inverse();
    c.text_accent = stepped_ink(
        tokens,
        tokens.accent(),
        &[tokens.text_primary(), tokens.text_inverse()],
        &text_backgrounds,
        AA_TEXT,
    );
    c.icon_accent = stepped_ink(
        tokens,
        tokens.accent(),
        &[tokens.text_primary(), tokens.text_inverse()],
        &[tokens.bg_elevated()],
        UI_CONTRAST,
    );
    c.bg_accent = stepped_ink(
        tokens,
        tokens.accent(),
        &[tokens.text_primary()],
        &[tokens.text_inverse()],
        AA_TEXT,
    );
    c.border_active = tokens.accent();

    c.border_muted = tokens.border_subtle();
    c.border_base = tokens.border_subtle();
    c.border_weak = tokens.border_subtle();
    c.border_disabled = tokens.border_subtle();
    c.border_strong = tokens.border_strong();
    c.border_hover = tokens.border_strong();
    let focus_endpoint = if tokens.is_dark() {
        Color::WHITE
    } else {
        tokens.text_primary()
    };
    let success = state_colors(tokens, tokens.success());
    let warning = state_colors(tokens, tokens.warning());
    let danger = state_colors(tokens, tokens.danger());
    // Focusable controls also sit on status-tint fills (e.g. a notice
    // dismiss action), so the focus ink must clear 3:1 there too.
    let mut focus_backgrounds = text_backgrounds.to_vec();
    focus_backgrounds.extend([success.bg, warning.bg, danger.bg]);
    c.border_focus = stepped_ink(
        tokens,
        tokens.focus(),
        &[focus_endpoint],
        &focus_backgrounds,
        UI_CONTRAST,
    );

    c.success = success;
    c.warning = warning;
    c.danger = danger;

    kit.radius = rune_kit::Radius {
        xs: tokens.radius_sm(),
        sm: tokens.radius_sm(),
        md: tokens.radius_md(),
        lg: tokens.radius_lg(),
        xl: tokens.radius_xl(),
    };
    apply_openchat_type_scale(&mut kit.ty, tokens);

    kit
}

fn text_backgrounds(tokens: &crate::theme::Tokens) -> [Color; 9] {
    let bases = [tokens.bg_app(), tokens.bg_surface(), tokens.bg_elevated()];
    let overlay = |fill: Color, base: Color| {
        if fill.a < 1.0 {
            crate::theme::opaque_over(fill, base)
        } else {
            fill
        }
    };
    [
        bases[0],
        bases[1],
        bases[2],
        overlay(tokens.bg_hover(), bases[0]),
        overlay(tokens.bg_hover(), bases[1]),
        overlay(tokens.bg_hover(), bases[2]),
        overlay(tokens.bg_selected(), bases[0]),
        overlay(tokens.bg_selected(), bases[1]),
        overlay(tokens.bg_selected(), bases[2]),
    ]
}

/// Resolves OpenChat tokens and adapts them for one appearance.
pub fn kit_for_dark(dark: bool) -> rune_kit::Kit {
    kit_from_tokens(&crate::theme::Tokens::resolve(dark))
}

fn state_colors(tokens: &crate::theme::Tokens, status: Color) -> StateColors {
    let page = tokens.bg_app();
    let bg = crate::theme::opaque_over(status.alpha(STATUS_BG_ALPHA), page);
    let endpoints = [tokens.text_primary(), tokens.text_inverse()];
    let fg = stepped_ink(tokens, status, &endpoints, &[bg], AA_TEXT);
    let border = stepped_ink(tokens, status, &endpoints, &[page, bg], UI_CONTRAST);
    StateColors {
        bg,
        fg,
        border,
        icon: fg,
    }
}

fn stepped_ink(
    tokens: &crate::theme::Tokens,
    source: Color,
    endpoints: &[Color],
    backgrounds: &[Color],
    floor: f32,
) -> Color {
    let meets = |ink: Color| {
        backgrounds
            .iter()
            .all(|background| tokens.contrast(ink, *background) >= floor)
    };
    if meets(source) {
        return source;
    }

    let mut best: Option<(Color, f32)> = None;
    for endpoint in endpoints {
        if !meets(*endpoint) {
            continue;
        }

        let (mut low, mut high) = (0.0, 1.0);
        for _ in 0..32 {
            let middle = (low + high) * 0.5;
            if meets(source.mix(*endpoint, middle)) {
                high = middle;
            } else {
                low = middle;
            }
        }

        if best.is_none_or(|(_, best_step)| high < best_step) {
            best = Some((source.mix(*endpoint, high), high));
        }
    }

    best.map_or(source, |(ink, _)| ink)
}

fn apply_openchat_type_scale(ty: &mut rune_kit::Type, tokens: &crate::theme::Tokens) {
    let neutral = *ty;
    let xs_size = tokens.number("text-xs");
    let xs_line = tokens.number("text-xs-line");
    let sm_size = tokens.number("text-sm");
    let sm_line = tokens.number("text-sm-line");
    let base_size = tokens.number("text-base");
    let base_line = tokens.number("text-base-line");

    ty.small = TextStyle::new(xs_size, neutral.small.weight).lh(xs_line);
    ty.small_medium = TextStyle::new(xs_size, neutral.small_medium.weight).lh(xs_line);

    ty.ui = TextStyle::new(sm_size, neutral.ui.weight).lh(neutral.ui.line_height);
    ty.ui_medium = TextStyle::new(sm_size, neutral.ui_medium.weight).lh(neutral.ui.line_height);
    ty.ui_compact = TextStyle::new(sm_size, neutral.ui_compact.weight).lh(sm_line);
    ty.text_small = TextStyle::new(sm_size, neutral.text_small.weight).lh(sm_line);
    ty.text_small_medium = TextStyle::new(sm_size, neutral.text_small_medium.weight).lh(sm_line);

    ty.body = TextStyle::new(base_size, neutral.body.weight).lh(base_line);
    ty.body_medium = TextStyle::new(base_size, neutral.body_medium.weight).lh(base_line);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn appearances() -> [&'static crate::theme::Tokens; 2] {
        [
            crate::theme::Tokens::resolve(false),
            crate::theme::Tokens::resolve(true),
        ]
    }

    #[test]
    fn maps_every_openchat_palette_and_radius_field_in_both_appearances() {
        for tokens in appearances() {
            let kit = kit_from_tokens(&tokens);
            let c = &kit.c;
            let text_backgrounds = text_backgrounds(&tokens);

            assert_eq!(c.page, tokens.bg_app());
            assert_eq!(c.bg_base, tokens.bg_surface());
            assert_eq!(c.bg_deep, tokens.bg_sidebar());
            assert_eq!(c.layer_01, tokens.bg_sidebar());
            assert_eq!(c.bg_button_neutral, tokens.bg_surface());
            assert_eq!(c.layer_02, tokens.bg_surface());
            assert_eq!(c.surface_base, tokens.bg_surface());
            assert_eq!(c.surface_weak, tokens.bg_surface());
            assert_eq!(c.layer_03, tokens.bg_elevated());
            assert_eq!(c.layer_04, tokens.bg_elevated());
            assert_eq!(c.surface_raised, tokens.bg_elevated());
            assert_eq!(c.surface_raised_base, tokens.bg_elevated());
            assert_eq!(c.surface_float, tokens.bg_elevated());
            assert_eq!(c.hover, tokens.bg_hover());
            assert_eq!(c.surface_hover, tokens.bg_hover());
            assert_eq!(c.surface_raised_hover, tokens.bg_hover());
            assert_eq!(c.pressed, tokens.bg_selected());

            assert_eq!(c.text_base, tokens.text_primary());
            assert_eq!(c.text_strong, tokens.text_primary());
            assert_eq!(c.icon_base, tokens.text_primary());
            assert_eq!(c.text_weak, tokens.text_secondary());
            assert_eq!(c.icon_muted, tokens.text_secondary());
            let expected_muted = stepped_ink(
                &tokens,
                tokens.text_muted(),
                &[tokens.text_primary()],
                &text_backgrounds,
                AA_TEXT,
            );
            assert_eq!(c.text_muted, expected_muted);
            assert_eq!(c.text_faint, expected_muted);
            let expected_icon_muted = stepped_ink(
                &tokens,
                tokens.text_muted(),
                &[tokens.text_primary()],
                &[tokens.bg_elevated()],
                UI_CONTRAST,
            );
            assert_eq!(c.icon_faint, expected_icon_muted);
            assert_eq!(c.icon_weaker, expected_icon_muted);
            assert_eq!(c.text_inverse, tokens.text_inverse());
            assert_eq!(c.text_invert_strong, tokens.text_inverse());
            assert_eq!(c.icon_inverse, tokens.text_inverse());

            assert_eq!(
                c.text_accent,
                stepped_ink(
                    &tokens,
                    tokens.accent(),
                    &[tokens.text_primary(), tokens.text_inverse()],
                    &text_backgrounds,
                    AA_TEXT,
                )
            );
            assert_eq!(
                c.icon_accent,
                stepped_ink(
                    &tokens,
                    tokens.accent(),
                    &[tokens.text_primary(), tokens.text_inverse()],
                    &[tokens.bg_elevated()],
                    UI_CONTRAST,
                )
            );
            assert_eq!(
                c.bg_accent,
                stepped_ink(
                    &tokens,
                    tokens.accent(),
                    &[tokens.text_primary()],
                    &[tokens.text_inverse()],
                    AA_TEXT,
                )
            );
            assert_eq!(c.border_active, tokens.accent());

            assert_eq!(c.border_muted, tokens.border_subtle());
            assert_eq!(c.border_base, tokens.border_subtle());
            assert_eq!(c.border_weak, tokens.border_subtle());
            assert_eq!(c.border_disabled, tokens.border_subtle());
            assert_eq!(c.border_strong, tokens.border_strong());
            assert_eq!(c.border_hover, tokens.border_strong());
            let focus_endpoint = if tokens.is_dark() {
                Color::WHITE
            } else {
                tokens.text_primary()
            };
            let mut expected_focus_backgrounds = text_backgrounds.to_vec();
            expected_focus_backgrounds.extend([
                state_colors(&tokens, tokens.success()).bg,
                state_colors(&tokens, tokens.warning()).bg,
                state_colors(&tokens, tokens.danger()).bg,
            ]);
            assert_eq!(
                c.border_focus,
                stepped_ink(
                    &tokens,
                    tokens.focus(),
                    &[focus_endpoint],
                    &expected_focus_backgrounds,
                    UI_CONTRAST,
                )
            );

            assert_eq!(kit.radius.xs, tokens.radius_sm());
            assert_eq!(kit.radius.sm, tokens.radius_sm());
            assert_eq!(kit.radius.md, tokens.radius_md());
            assert_eq!(kit.radius.lg, tokens.radius_lg());
            assert_eq!(kit.radius.xl, tokens.radius_xl());
            assert_eq!(kit.dark, tokens.is_dark());
        }
    }

    #[test]
    fn status_colors_use_tinted_fills_and_source_derived_inks() {
        for tokens in appearances() {
            let kit = kit_from_tokens(&tokens);
            for (actual, source) in [
                (kit.c.success, tokens.success()),
                (kit.c.warning, tokens.warning()),
                (kit.c.danger, tokens.danger()),
            ] {
                let expected_bg =
                    crate::theme::opaque_over(source.alpha(STATUS_BG_ALPHA), tokens.bg_app());
                let endpoints = [tokens.text_primary(), tokens.text_inverse()];
                let expected_fg = stepped_ink(&tokens, source, &endpoints, &[expected_bg], AA_TEXT);
                let expected_border = stepped_ink(
                    &tokens,
                    source,
                    &endpoints,
                    &[tokens.bg_app(), expected_bg],
                    UI_CONTRAST,
                );
                assert_eq!(actual.bg, expected_bg);
                assert_eq!(actual.fg, expected_fg);
                assert_eq!(actual.border, expected_border);
                assert_eq!(actual.icon, expected_fg);
            }
        }
    }

    #[test]
    fn kit_ink_contrast_floors_hold_in_both_appearances() {
        for tokens in appearances() {
            let kit = kit_from_tokens(&tokens);
            for status in [kit.c.success, kit.c.warning, kit.c.danger] {
                assert!(tokens.contrast(status.fg, status.bg) >= AA_TEXT);
                assert!(tokens.contrast(status.icon, status.bg) >= UI_CONTRAST);
                assert!(tokens.contrast(status.border, kit.c.page) >= UI_CONTRAST);
                assert!(tokens.contrast(status.border, status.bg) >= UI_CONTRAST);
                assert!(
                    tokens.contrast(kit.c.border_focus, status.bg) >= UI_CONTRAST,
                    "focus ink on status fill in dark={}",
                    tokens.is_dark()
                );
            }

            for background in [
                kit.c.page,
                kit.c.bg_base,
                kit.c.surface_base,
                kit.c.layer_03,
            ] {
                assert!(tokens.contrast(kit.c.border_focus, background) >= UI_CONTRAST);
            }
            for background in text_backgrounds(&tokens) {
                assert!(
                    tokens.contrast(kit.c.border_focus, background) >= UI_CONTRAST,
                    "focus ink on resolved interaction fill in dark={}",
                    tokens.is_dark()
                );
                assert!(
                    tokens.contrast(kit.c.text_muted, background) >= AA_TEXT,
                    "muted text on resolved interaction fill in dark={}",
                    tokens.is_dark()
                );
                assert!(
                    tokens.contrast(kit.c.text_faint, background) >= AA_TEXT,
                    "faint text on resolved interaction fill in dark={}",
                    tokens.is_dark()
                );
                assert!(
                    tokens.contrast(kit.c.text_accent, background) >= AA_TEXT,
                    "accent text on resolved interaction fill in dark={}",
                    tokens.is_dark()
                );
            }
            assert!(tokens.contrast(kit.c.icon_accent, kit.c.layer_03) >= UI_CONTRAST);
            assert!(
                tokens.contrast(kit.c.text_inverse, kit.c.bg_accent) >= AA_TEXT,
                "accent fill / inverse label pair in dark={}",
                tokens.is_dark()
            );
            assert!(tokens.contrast(kit.c.text_base, kit.c.page) >= AA_TEXT);
        }
    }

    #[test]
    fn type_scale_uses_openchat_sizes_and_line_heights() {
        for tokens in appearances() {
            let kit = kit_from_tokens(&tokens);
            let ty = kit.ty;
            let neutral = rune_kit::Kit::neutral(tokens.is_dark()).ty;

            for style in [ty.small, ty.small_medium] {
                assert_eq!(style.size, tokens.number("text-xs"));
                assert_eq!(style.line_height, tokens.number("text-xs-line"));
            }
            for style in [ty.ui, ty.ui_medium] {
                assert_eq!(style.size, tokens.number("text-sm"));
                assert_eq!(style.line_height, 20.0);
            }
            for style in [ty.ui_compact, ty.text_small, ty.text_small_medium] {
                assert_eq!(style.size, tokens.number("text-sm"));
                assert_eq!(style.line_height, tokens.number("text-sm-line"));
            }
            for style in [ty.body, ty.body_medium] {
                assert_eq!(style.size, tokens.number("text-base"));
                assert_eq!(style.line_height, tokens.number("text-base-line"));
            }
            assert_eq!(ty.mono.size, 12.0);
            assert_eq!(ty.mono.line_height, 18.0);
            assert_eq!(ty.small.weight, neutral.small.weight);
            assert_eq!(ty.small_medium.weight, neutral.small_medium.weight);
            assert_eq!(ty.ui.weight, neutral.ui.weight);
            assert_eq!(ty.ui_medium.weight, neutral.ui_medium.weight);
            assert_eq!(ty.ui_compact.weight, neutral.ui_compact.weight);
            assert_eq!(ty.text_small.weight, neutral.text_small.weight);
            assert_eq!(
                ty.text_small_medium.weight,
                neutral.text_small_medium.weight
            );
            assert_eq!(ty.body.weight, neutral.body.weight);
            assert_eq!(ty.body_medium.weight, neutral.body_medium.weight);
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
