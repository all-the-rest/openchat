//! The visual title text of the approval queue's `SessionLink` as a Rune island
//! (#165, #261). The React host keeps `<Link to="/c/{sessionID}">` with
//! `aria-label` (`approvals.openChatFor`), `font-medium text-secondary
//! underline-offset-2 hover:underline`, routing, i18n and the visible localized
//! title as the fallback and sole accessible name; it wraps the island in
//! `aria-hidden="true" pointer-events-none absolute inset-0` and fixes the seat
//! to exactly one `text-xs` line.
//!
//! The island is purely visual (`.a11y_hidden()`): the host link is the sole
//! accessible name and tab stop, so existing a11y and e2e queries stay intact.
//! Props are strictly `{text, seat}` — no ids, events or credentials cross the
//! boundary. The opaque `bg_surface` canvas matches the queue card's
//! `bg-surface`, and `text_secondary` reaches AA in both themes.
//!
//! Caveat: the host's `hover:underline` is covered by the opaque canvas. Rune
//! supports paint-only `Span::underline` / `TextDecoration`, but has no
//! hover-conditional text decoration API in `view`, and the host overlay is
//! `pointer-events-none`, so Rune cannot receive hover to trigger `hover_fill`
//! or a hover decoration. The class stays on the host for the non-wasm fallback;
//! the hover underline is lost visually while the canvas is mounted.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, El, row, text};

use crate::theme::Tokens;

/// Minimum WCAG AA contrast for the title ink in both appearances.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

/// One `text-xs` line in `apps/web/src/styles.css`: `--text-xs` = 0.8125rem
/// (13 pt) and `--text-xs--line-height` = 1.0625rem (17 pt). Both host usages
/// in `ApprovalsPage.tsx` place `<SessionLink>` inside `<p class="text-xs">`,
/// and the link sets no text-size class, so it inherits 13/17 pt (`font-medium`
/// = 500). Mirrored by `sessionLinkSeat` in `SessionLink.tsx`.
pub const SEAT: i32 = 17;
pub const MIN_SEAT: i32 = SEAT;
pub const MAX_SEAT: i32 = SEAT;
pub const TEXT_FONT: TextStyle = TextStyle::new(13.0, 500.0).lh(17.0);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SessionLinkProps {
    /// `request.sessionTitle` or the localized `session.untitled` fallback.
    pub text: String,
    /// Exact single-line host seat in points (17).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("session link needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("session link needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn seat(value: &Value) -> Result<i32, String> {
    match value.get("seat").and_then(Value::as_f64) {
        Some(number)
            if number.is_finite()
                && number.fract() == 0.0
                && (MIN_SEAT as f64..=MAX_SEAT as f64).contains(&number) =>
        {
            Ok(number as i32)
        }
        _ => Err(format!(
            "session link `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strict contract: exactly `text` and `seat`, no ids, hrefs or credentials.
pub fn parse_props(raw: &str) -> Result<SessionLinkProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = value
        .as_object()
        .ok_or_else(|| "session link props must be an object".to_owned())?;
    let props = SessionLinkProps {
        text: required_non_empty(&value, "text")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("session link needs exactly text and seat".into());
    }
    Ok(props)
}

pub struct SessionLinkState {
    pub props: SessionLinkProps,
}

impl SessionLinkState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: SessionLinkProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SessionLinkProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SessionLinkState,
    props: SessionLinkProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &SessionLinkState, cx: &mut Cx<SessionLinkState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // `bg_surface` is opaque in both themes and matches the queue card's
    // `bg-surface`, so the canvas clear colour is never black.
    row()
        .key("session-link")
        // Distinct from any host data-testid (the host link has none).
        .test_id("session-link-island")
        .w_full()
        .h_full()
        .min_w(0.0)
        .center_y()
        .fill(t.bg_surface())
        .a11y_hidden()
        .child(
            text(p.text.clone())
                .key("session-link-text")
                .test_id("session-link-text")
                // One ellipsized line: never wraps to a second line and never
                // overflows the host's narrow card width.
                .truncate()
                .grow(1.0)
                .min_w(0.0)
                .font(TEXT_FONT)
                .color(t.text_secondary())
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SessionLinkState {
    SessionLinkState::from_props(
        parse_props(r#"{"text":"Draft chat","seat":17}"#).expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_session_link() {
    rune::run(rune::AppSpec::new(
        "OpenChat Session Link",
        (240.0, SEAT as f32),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "session_link_tests.rs"]
mod tests;
