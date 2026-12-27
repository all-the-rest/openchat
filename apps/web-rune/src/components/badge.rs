//! OpenChat status badges over Rune Kit's badge.

use rune::{Color, El};
use rune_kit::{Badge as KitBadge, BadgeVariant as KitBadgeVariant};

use crate::theme::Tokens;

/// Badge tones present in the React UI, plus success for status symmetry.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BadgeTone {
    Neutral,
    Success,
    Error,
    Warning,
    Outline,
}

/// Builds a static, non-live badge. `label` is supplied by the caller so it can
/// come from the OpenChat i18n catalog.
pub fn badge(
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    tone: BadgeTone,
    label: impl Into<String>,
    key: impl Into<String>,
) -> El {
    let key = key.into();
    let (variant, fill, ink, border) = colors(tokens, kit, tone);
    KitBadge::new(label)
        .variant(variant)
        .colors(fill, ink, border)
        .build(kit)
        .key(key)
}

fn colors(
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    tone: BadgeTone,
) -> (KitBadgeVariant, Color, Color, Option<Color>) {
    match tone {
        BadgeTone::Neutral => (
            KitBadgeVariant::Neutral,
            kit.c.layer_02,
            kit.c.text_muted,
            Some(kit.c.border_base),
        ),
        BadgeTone::Success => (
            KitBadgeVariant::Success,
            kit.c.success.bg,
            kit.c.success.fg,
            Some(kit.c.success.border),
        ),
        BadgeTone::Error => (
            KitBadgeVariant::Danger,
            kit.c.danger.bg,
            kit.c.danger.fg,
            Some(kit.c.danger.border),
        ),
        BadgeTone::Warning => (
            KitBadgeVariant::Warning,
            kit.c.warning.bg,
            kit.c.warning.fg,
            Some(kit.c.warning.border),
        ),
        BadgeTone::Outline => (
            KitBadgeVariant::Neutral,
            tokens.bg_surface(),
            kit.c.text_base,
            Some(kit.c.border_muted),
        ),
    }
}

#[cfg(test)]
#[path = "badge_tests.rs"]
mod tests;
