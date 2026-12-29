//! Small view helpers shared by the Search form, sources and results.

use super::Source;
use crate::{app::AppState, theme::Tokens};
use rune::{El, TextStyle, Tx, row, text, tok::type_};

pub(super) mod text_style {
    use rune::TextStyle;

    pub(crate) const TITLE: TextStyle = TextStyle::new(14.0, 500.0);
    pub(crate) const BODY: TextStyle = TextStyle::new(14.0, 400.0);
    pub(crate) const META: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);
}

pub(super) fn line(tokens: &Tokens, value: impl Into<String>) -> El {
    text(value.into())
        .wrap_anywhere()
        .font(type_::BODY)
        .color(tokens.text_secondary())
}

pub(super) fn control(
    tokens: &Tokens,
    key: &str,
    test_id: &str,
    text_value: &str,
    press: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    row()
        .key(key)
        .test_id(test_id)
        .role("button")
        .label(text_value.to_owned())
        .focusable(true)
        .press_on_return()
        .on_press(press)
        .center_y()
        .min_h(44.)
        .px(10.)
        .border(1., tokens.border_subtle())
        .radius(tokens.radius_sm())
        .hover_fill(tokens.bg_hover())
        .child(line(tokens, text_value).color(tokens.text_primary()))
}

pub(super) fn host_of(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |(_, rest)| {
        rest.split(['/', '?', '#']).next().unwrap_or(rest)
    });
    let without_user = rest.rsplit_once('@').map_or(rest, |(_, host)| host);
    without_user
        .split_once(':')
        .map_or(without_user, |(host, _)| host)
}

/// Visible checkbox counterpart to the semantic `.checked()` state: accent box
/// with a glyph when checked, outlined empty box when unchecked, muted outline
/// when the host does not offer the source.
pub(super) fn source_indicator(
    tokens: &Tokens,
    source: Source,
    checked: bool,
    available: bool,
) -> El {
    let fill = if checked {
        tokens.accent()
    } else if available {
        tokens.bg_app()
    } else {
        tokens.bg_surface()
    };
    let border = if checked {
        tokens.accent()
    } else if available {
        tokens.border_strong()
    } else {
        tokens.border_subtle()
    };
    let mut indicator = row()
        .key(format!("search-source-{}-indicator", source.as_str()))
        .test_id("search-source-indicator")
        .w(14.)
        .h(14.)
        .center()
        .radius(3.)
        .border(1., border)
        .fill(fill);
    if checked {
        indicator = indicator.child(
            text("✓")
                .font(TextStyle::new(10.0, 700.0))
                .color(rune::Color::srgb_u8(11, 13, 17)),
        );
    }
    indicator
}
