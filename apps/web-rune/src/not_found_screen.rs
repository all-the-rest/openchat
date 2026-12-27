//! The full-app not-found screen. The app supplies catalog-resolved strings
//! and the route pathname; this view owns only the Rune layout and controls.
//!
//! Arrival focus mirrors React's `tabIndex={-1}` heading: the heading is
//! focusable with a negative tab index (programmatic focus only, never a
//! Tab stop), and the app's URL-change hook focuses it when navigation
//! lands on this route. Cold load directly at an unknown path has no Tx
//! yet, so that one entry keeps the documented gap.

use rune::tok::type_;
use rune::{Align, El, TextStyle, col, row, text};
use rune_kit::ControlSize;

use crate::{
    components::button::{self, ButtonVariant},
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};

/// Maximum pathname length in Unicode scalar values, matching `[...pathname]`
/// in the React screen. Query and hash are removed by `AppState::apply_url`.
pub const PATH_LIMIT: usize = 80;

/// React `text-2xl` semibold (25pt/600, 33pt line height) — the same style
/// the not-found copy island uses, not the smaller generic TITLE token.
pub const TITLE_FONT: TextStyle = TextStyle::new(25.0, 600.0).lh(33.0);

/// Keeps the first 80 Unicode scalar values and marks a longer pathname.
pub fn bounded_path(pathname: &str) -> String {
    let mut chars = pathname.chars();
    let mut bounded: String = chars.by_ref().take(PATH_LIMIT).collect();
    if chars.next().is_some() {
        bounded.push('…');
    }
    bounded
}

/// Muted hierarchy with WCAG AA contrast on the app background in both themes.
pub fn body_ink(tokens: &Tokens) -> rune::Color {
    tokens.text_secondary()
}

/// Renders the not-found page from caller-resolved localized strings.
///
/// The `not-found` test id matches the React root; the Rune key is
/// `not-found-screen` so the headless tree can identify this route screen.
pub fn view(
    tokens: &Tokens,
    title: &str,
    body: &str,
    new_chat: &str,
    search_chats: &str,
    safe_area: [f32; 4],
) -> El {
    let [top, right, bottom, left] = safe_area;
    let kit = kit_from_tokens(tokens);

    col()
        .key("not-found-screen")
        .test_id("not-found")
        .w_full()
        .h_full()
        .pt(top)
        .pr(right)
        .pb(bottom)
        .pl(left)
        .center()
        .fill(tokens.bg_app())
        .child(
            col()
                .w_full()
                .max_w(768.0)
                .px(16.0)
                .py(40.0)
                .gap(16.0)
                .child(
                    text(title.to_owned())
                        .key("not-found-title")
                        .role("heading")
                        .level(1)
                        .focusable(true)
                        .tab_index(-1)
                        .w_full()
                        .wrap_anywhere()
                        .align(Align::Center)
                        .font(TITLE_FONT)
                        .color(tokens.text_primary()),
                )
                .child(
                    text(body.to_owned())
                        .key("not-found-description")
                        .w_full()
                        .wrap_anywhere()
                        .align(Align::Center)
                        .font(type_::BODY)
                        .color(body_ink(tokens)),
                )
                .child(
                    row()
                        .center()
                        .flex_wrap()
                        .gap(12.0)
                        .mt(8.0)
                        .child(button::link(
                            tokens,
                            &kit,
                            ButtonVariant::Primary,
                            ControlSize::Regular,
                            new_chat,
                            "/",
                            "not-found-new-chat",
                            false,
                            None::<fn(&mut (), &mut rune::Tx)>,
                        ))
                        .child(button::link(
                            tokens,
                            &kit,
                            ButtonVariant::Ghost,
                            ControlSize::Regular,
                            search_chats,
                            "/search",
                            "not-found-search-chats",
                            false,
                            None::<fn(&mut (), &mut rune::Tx)>,
                        )),
                ),
        )
}

#[cfg(test)]
#[path = "not_found_screen_tests.rs"]
mod tests;
