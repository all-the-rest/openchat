//! OpenChat button and link facades over Rune Kit's accessible controls.

use rune::{El, IntoPressHandler};
use rune_kit::{
    Button as KitButton, ButtonSkin, ButtonVariant as KitButtonVariant, ControlSize,
    Link as KitLink, LinkVariant,
};

use crate::theme::Tokens;

/// OpenChat's currently-used button tones.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ButtonVariant {
    Primary,
    Neutral,
    Ghost,
    Outline,
    Danger,
}

/// Builds an accessible button with OpenChat's semantic colours.
///
/// The returned button is at least 44 pt high, matching OpenChat's action
/// helpers on coarse pointers. Rune Kit's own sizes remain the minimum content
/// size; the larger hit target is retained on fine pointers too.
pub fn button<M>(
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    variant: ButtonVariant,
    size: ControlSize,
    label: impl Into<String>,
    key: impl Into<String>,
    disabled: bool,
    loading: bool,
    on_press: impl IntoPressHandler<M>,
) -> El {
    let key = key.into();
    let (kit_variant, skin) = skin(tokens, kit, variant);
    let mut control = KitButton::new(label)
        .variant(kit_variant)
        .control_size(size)
        .skin(skin)
        .disabled(disabled || loading)
        .press_on_return(true)
        .on_press(on_press);
    if loading {
        control = control.leading(super::spinner::spinner(
            tokens,
            kit,
            super::spinner::SpinnerSize::Small,
            format!("{key}-spinner"),
            false,
        ));
    }

    let mut root = control.build(kit).key(key).min_h(44.0);
    if loading {
        root = root.busy(true);
    }
    root
}

/// Builds a routed link with the same OpenChat tones and hit-target floor.
/// A disabled link remains focusable and exposes `aria-disabled`, following
/// Rune Kit's link behavior; it drops both its href and press handler.
///
/// Pass `None` for plain `href` navigation: Kit's `on_press` overrides href
/// activation, so a no-op handler would make the link inert. Pass `Some`
/// only when the press must do in-app work instead of opening the href.
pub fn link<M, H>(
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    variant: ButtonVariant,
    size: ControlSize,
    label: impl Into<String>,
    href: impl Into<String>,
    key: impl Into<String>,
    disabled: bool,
    on_press: Option<H>,
) -> El
where
    H: IntoPressHandler<M>,
{
    let key = key.into();
    let (kit_variant, ink) = match variant {
        ButtonVariant::Primary => (LinkVariant::Accent, kit.c.text_accent),
        ButtonVariant::Danger => (LinkVariant::Danger, kit.c.danger.fg),
        ButtonVariant::Neutral | ButtonVariant::Ghost | ButtonVariant::Outline => {
            (LinkVariant::Neutral, tokens.text_primary())
        }
    };
    let mut link = KitLink::new(label)
        .variant(kit_variant)
        .control_size(size)
        .color(ink)
        .href(href)
        .aria_disabled(disabled);
    if let Some(handler) = on_press {
        link = link.on_press(handler);
    }
    link.build(kit).key(key).min_h(44.0)
}

/// Hover/pressed fill for a custom solid skin: shift the base fill away
/// from the fixed ink (darken or lighten, whichever keeps the higher
/// contrast) so interaction states never drop the text below AA. Kit's own
/// white-alpha overlays assume its dark contrast fill and would lighten
/// these mid-tone fills toward the ink.
fn interaction_fill(
    tokens: &Tokens,
    fill: rune::Color,
    ink: rune::Color,
    amount: f32,
) -> rune::Color {
    let darkened = crate::theme::opaque_over(rune::Color::BLACK.alpha(amount), fill);
    let lightened = crate::theme::opaque_over(rune::Color::WHITE.alpha(amount), fill);
    if tokens.contrast(lightened, ink) >= tokens.contrast(darkened, ink) {
        lightened
    } else {
        darkened
    }
}

fn skin(
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    variant: ButtonVariant,
) -> (KitButtonVariant, ButtonSkin) {
    let (kit_variant, skin) = match variant {
        ButtonVariant::Primary => {
            let fill = kit.c.bg_accent;
            let ink = kit.c.text_inverse;
            let skin = ButtonSkin::for_variant(kit, KitButtonVariant::Contrast)
                .fill(fill)
                .ink(ink)
                .icon(ink)
                .hover(interaction_fill(tokens, fill, ink, 0.10))
                .pressed(interaction_fill(tokens, fill, ink, 0.20));
            (KitButtonVariant::Contrast, skin)
        }
        ButtonVariant::Neutral => (
            KitButtonVariant::Neutral,
            ButtonSkin::for_variant(kit, KitButtonVariant::Neutral),
        ),
        ButtonVariant::Ghost => (
            KitButtonVariant::Ghost,
            ButtonSkin::for_variant(kit, KitButtonVariant::Ghost),
        ),
        ButtonVariant::Outline => (
            KitButtonVariant::Outline,
            ButtonSkin::for_variant(kit, KitButtonVariant::Outline),
        ),
        ButtonVariant::Danger => {
            let fill = kit.c.danger.bg;
            let ink = kit.c.danger.fg;
            let skin = ButtonSkin::for_variant(kit, KitButtonVariant::Danger)
                .fill(fill)
                .ink(ink)
                .icon(kit.c.danger.icon)
                .hover(interaction_fill(tokens, fill, ink, 0.10))
                .pressed(interaction_fill(tokens, fill, ink, 0.20))
                .ring(Some((1.0, kit.c.danger.border)));
            (KitButtonVariant::Danger, skin)
        }
    };
    (kit_variant, skin)
}

#[cfg(test)]
#[path = "button_tests.rs"]
mod tests;
