//! Resolve semantic surface fills and readable ink for Rune canvas content.
//!
//! A surface fill is always opaque because Rune uses the island root fill as
//! the canvas clear colour; translucent clears can expose opaque black in
//! unpainted canvas seats (handover §2). Translucent surface tokens are
//! therefore composited over `bg-app` before they are returned.
//!
//! `Muted`'s 3.0:1 floor applies only to large-scale text and non-text
//! UI/metadata glyphs. Body-size text must use `Primary` or `Secondary` and
//! meet 4.5:1, even when that text is metadata.

use rune::Color;

/// Semantic surface roles supported by the canvas.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Surface {
    App,
    Sidebar,
    Surface,
    Elevated,
}

impl Surface {
    /// Every surface role, for exhaustive iteration and tests.
    pub const ALL: [Surface; 4] = [
        Surface::App,
        Surface::Sidebar,
        Surface::Surface,
        Surface::Elevated,
    ];
}

/// Semantic text roles with their minimum contrast requirements.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum InkRole {
    Primary,
    Secondary,
    /// 3.0:1 minimum only for large-scale text and non-text UI/metadata glyphs.
    Muted,
}

impl InkRole {
    /// Every ink role, for exhaustive iteration and tests.
    pub const ALL: [InkRole; 3] = [InkRole::Primary, InkRole::Secondary, InkRole::Muted];
}

/// Resolve one surface token to an opaque fill.
pub fn fill(tokens: &crate::theme::Tokens, surface: Surface) -> Color {
    let color = match surface {
        Surface::App => tokens.bg_app(),
        Surface::Sidebar => tokens.bg_sidebar(),
        Surface::Surface => tokens.bg_surface(),
        Surface::Elevated => tokens.bg_elevated(),
    };

    if color.a == 1.0 {
        color
    } else {
        crate::theme::opaque_over(color, tokens.bg_app())
    }
}

/// The WCAG contrast target for a text role.
///
/// Muted's 3.0:1 floor applies only to large-scale text and non-text
/// UI/metadata glyphs. Body-size text must use Primary or Secondary and meet
/// 4.5:1, even when that text is metadata.
pub fn target_for(role: InkRole) -> f32 {
    match role {
        InkRole::Primary | InkRole::Secondary => 4.5,
        InkRole::Muted => 3.0,
    }
}

/// Resolve the preferred semantic text token, stepping it toward a contrasting
/// endpoint only when the preferred token misses its role's AA target.
pub fn ink(tokens: &crate::theme::Tokens, surface: Surface, role: InkRole) -> Color {
    let preferred = match role {
        InkRole::Primary => tokens.text_primary(),
        InkRole::Secondary => tokens.text_secondary(),
        InkRole::Muted => tokens.text_muted(),
    };
    ink_on(fill(tokens, surface), preferred, target_for(role))
}

// Named sRGB byte endpoints: these are the only non-token colours used by the
// contrast step loop, and represent black and white respectively.
const BLACK_STEP_ENDPOINT: [u8; 3] = [0, 0, 0];
const WHITE_STEP_ENDPOINT: [u8; 3] = [255, 255, 255];

/// Make `preferred` meet `target` against an opaque fill when possible.
///
/// The endpoint with greater contrast against the fill is selected: this
/// corresponds to darkening light fills toward black and lightening dark fills
/// toward white (the WCAG crossover is at relative luminance about 0.179).
/// Each of 24 steps is interpolated in sRGB byte space. If the endpoint still
/// cannot reach the requested target, the last step is returned as a
/// deterministic best effort.
pub fn ink_on(fill: Color, preferred: Color, target: f32) -> Color {
    if contrast(preferred, fill) >= target {
        return preferred;
    }

    let black = color_from_srgb(BLACK_STEP_ENDPOINT);
    let white = color_from_srgb(WHITE_STEP_ENDPOINT);
    let endpoint = if contrast(black, fill) >= contrast(white, fill) {
        BLACK_STEP_ENDPOINT
    } else {
        WHITE_STEP_ENDPOINT
    };
    let source = srgb_bytes(preferred);
    let mut last = preferred;

    for step in 1..=24 {
        let factor = step as f32 / 24.0;
        let mixed = [
            mix_byte(source[0], endpoint[0], factor),
            mix_byte(source[1], endpoint[1], factor),
            mix_byte(source[2], endpoint[2], factor),
        ];
        last = color_from_srgb(mixed);
        if contrast(last, fill) >= target {
            return last;
        }
    }

    last
}

/// WCAG contrast ratio using Rune's linear-light relative luminance.
fn contrast(a: Color, b: Color) -> f32 {
    let (la, lb) = (a.luminance(), b.luminance());
    let (hi, lo) = if la > lb { (la, lb) } else { (lb, la) };
    (hi + 0.05) / (lo + 0.05)
}

/// Read sRGB bytes through Rune's hex representation, matching
/// `theme::opaque_over` so interpolation happens in the theme's sRGB blend
/// space rather than linear light.
fn srgb_bytes(color: Color) -> [u8; 3] {
    let hex = color.hex();
    [1, 3, 5].map(|index| u8::from_str_radix(&hex[index..index + 2], 16).unwrap())
}

fn color_from_srgb(bytes: [u8; 3]) -> Color {
    Color::srgb_u8(bytes[0], bytes[1], bytes[2])
}

fn mix_byte(source: u8, endpoint: u8, factor: f32) -> u8 {
    ((1.0 - factor) * f32::from(source) + factor * f32::from(endpoint)).round() as u8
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

    fn expected_token(tokens: &crate::theme::Tokens, surface: Surface) -> Color {
        match surface {
            Surface::App => tokens.bg_app(),
            Surface::Sidebar => tokens.bg_sidebar(),
            Surface::Surface => tokens.bg_surface(),
            Surface::Elevated => tokens.bg_elevated(),
        }
    }

    #[test]
    fn surface_and_ink_role_lists_are_exhaustive() {
        assert_eq!(Surface::ALL.len(), 4);
        assert_eq!(
            Surface::ALL,
            [
                Surface::App,
                Surface::Sidebar,
                Surface::Surface,
                Surface::Elevated,
            ]
        );
        assert_eq!(InkRole::ALL.len(), 3);
        assert_eq!(
            InkRole::ALL,
            [InkRole::Primary, InkRole::Secondary, InkRole::Muted]
        );
    }

    #[test]
    fn every_surface_fill_is_opaque_and_matches_its_token() {
        for tokens in appearances() {
            for surface in Surface::ALL {
                let expected = expected_token(&tokens, surface);
                let expected = if expected.a == 1.0 {
                    expected
                } else {
                    crate::theme::opaque_over(expected, tokens.bg_app())
                };
                let actual = fill(&tokens, surface);

                assert_eq!(actual.a, 1.0, "fill for {surface:?}");
                assert_eq!(actual, expected, "fill for {surface:?}");
            }
        }
    }

    #[test]
    fn target_for_uses_pinned_wcag_targets() {
        assert_eq!(target_for(InkRole::Primary), 4.5);
        assert_eq!(target_for(InkRole::Secondary), 4.5);
        assert_eq!(target_for(InkRole::Muted), 3.0);
    }

    #[test]
    fn every_ink_role_meets_literal_target_on_every_surface() {
        for tokens in appearances() {
            for surface in Surface::ALL {
                let background = fill(&tokens, surface);
                for role in InkRole::ALL {
                    let foreground = ink(&tokens, surface, role);
                    let minimum = match role {
                        InkRole::Primary => 4.5,
                        InkRole::Secondary => 4.5,
                        InkRole::Muted => 3.0,
                    };
                    assert!(
                        contrast(foreground, background) >= minimum,
                        "{role:?} on {surface:?}, dark={}: {} < {}",
                        tokens.is_dark(),
                        contrast(foreground, background),
                        minimum
                    );
                }
            }
        }
    }

    #[test]
    fn already_compliant_primary_ink_is_returned_unchanged_on_app() {
        for tokens in appearances() {
            assert_eq!(
                ink(&tokens, Surface::App, InkRole::Primary),
                tokens.text_primary()
            );
        }
    }

    #[test]
    fn ink_on_steps_mid_grey_to_a_meeting_contrast() {
        let background = Color::srgb_u8(138, 138, 138);
        let preferred = Color::srgb_u8(122, 122, 122);
        let adjusted = ink_on(background, preferred, 4.5);

        assert_ne!(adjusted, preferred);
        assert!(contrast(adjusted, background) >= 4.5);
        assert_eq!(adjusted, ink_on(background, preferred, 4.5));
    }

    #[test]
    fn ink_on_dark_fill_lightens_mid_grey_until_aa() {
        let background = Color::srgb_u8(16, 16, 16);
        let preferred = Color::srgb_u8(89, 89, 89);
        let adjusted = ink_on(background, preferred, 4.5);

        assert!(adjusted.luminance() > preferred.luminance());
        assert!(contrast(adjusted, background) >= 4.5);
        assert_eq!(adjusted, ink_on(background, preferred, 4.5));
    }

    #[test]
    fn ink_on_white_steps_toward_black_until_aa() {
        let white = color_from_srgb(WHITE_STEP_ENDPOINT);
        let adjusted = ink_on(white, white, 4.5);

        assert_eq!(adjusted, Color::srgb_u8(117, 117, 117));
        assert!(contrast(adjusted, white) >= 4.5);
    }
}
