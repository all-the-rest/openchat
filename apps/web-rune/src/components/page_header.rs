//! Reusable page and settings header with caller-owned actions.

use rune::{El, TextStyle, col, row, text};

use crate::{
    layout_seat,
    surface_tokens::{self, InkRole, Surface},
    theme::Tokens,
};

/// Builds a top-aligned level-two page heading with optional supporting copy
/// and a trailing caller-built actions slot.
pub fn page_header(
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    title: impl Into<String>,
    description: Option<String>,
    actions: Option<El>,
    key: impl Into<String>,
) -> El {
    let key = key.into();
    let title = title.into();
    let heading_font = TextStyle::new(kit.text_size(20.0), 600.0).lh(kit.text_size(30.0));
    let title_el = text(title)
        .key(format!("{key}-title"))
        .role("heading")
        .level(2)
        .wrap_anywhere()
        .font(heading_font)
        .color(surface_tokens::ink(tokens, Surface::App, InkRole::Primary))
        .min_w(layout_seat::seat_min_width(1, heading_font.size));
    let mut copy = col()
        .key(format!("{key}-copy"))
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .items_start()
        .gap(4.0)
        .child(title_el);
    if let Some(description) = description {
        copy = copy.child(
            text(description)
                .key(format!("{key}-description"))
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .font(kit.ty.body)
                .color(surface_tokens::ink(
                    tokens,
                    Surface::App,
                    InkRole::Secondary,
                )),
        );
    }

    let mut header = row().key(key).w_full().items_start().gap(16.0).child(copy);
    if let Some(actions) = actions {
        header = header.child(actions);
    }
    header
}

#[cfg(test)]
#[path = "page_header_tests.rs"]
mod tests;
