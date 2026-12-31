//! Surface card wrapper for caller-composed content.

use rune::El;

use crate::{
    surface_tokens::{self, Surface},
    theme::Tokens,
};

/// Builds a raised-surface card around caller-owned content.
pub fn card(tokens: &Tokens, kit: &rune_kit::Kit, key: impl Into<String>, content: El) -> El {
    let key = key.into();
    rune::col()
        .key(key)
        .w_full()
        .gap(12.0)
        .padding(16.0)
        .fill(surface_tokens::fill(tokens, Surface::Surface))
        .border(1.0, tokens.border_subtle())
        .radius(kit.radius.lg)
        .child(content)
}

#[cfg(test)]
#[path = "card_tests.rs"]
mod tests;
