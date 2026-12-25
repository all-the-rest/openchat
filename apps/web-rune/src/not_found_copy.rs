//! The title and description copy of `NotFoundPage` as one Rune island
//! (#165, #261). The React host keeps the sole `<h1 tabIndex={-1}>` with
//! `useHeadingFocus` (focus on mount), the `document.title` effect, the
//! 80-code-point `boundedNotFoundPath`, i18n strings, the accessible `<p>`
//! fallback and both action `Link`s. The island paints only the localized
//! title and bounded path explanation over an opaque `bg_app` canvas inside an
//! `aria-hidden` overlay sized to `--not-found-copy-seat`; the action links stay
//! 100% React/DOM below it and reachable.
//!
//! Props are strictly `{titleText, bodyText, seat}`: both strings are
//! host-resolved (including the bounded path) and `seat` is the exact integer
//! from `notFoundCopySeat(titleText, bodyText)` in `NotFoundPage.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` here. No ids, events or credentials cross
//! the boundary. The root is `.a11y_hidden()` and has no focusable nodes, so
//! h1 focus stays with the host. No scroll viewport: the host-sized seat fits
//! every line at the narrowest 320 px column, with `.align(Align::Center)`
//! mirroring the host's `text-center` layout.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Cx, Color, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `notFoundCopySeat` in
/// `NotFoundPage.tsx`.
pub const MIN_SEAT: i32 = 69;
pub const MAX_SEAT: i32 = 320;

/// React's `text-2xl` / `--text-2xl--line-height` (25 px, 600, 33 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(25.0, 600.0).lh(33.0);
/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host `gap-4` between the heading and the explanation.
const GAP: f32 = 16.0;

/// Minimum WCAG AA contrast for both lines on the opaque `bg_app` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NotFoundCopyProps {
    /// Already localized `notFound.title`, e.g. "Page not found".
    pub title_text: String,
    /// Already localized `notFound.description`, with the bounded pathname.
    pub body_text: String,
    /// Exact host-computed canvas height in points, 69..=320.
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("not-found copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("not-found copy needs a non-empty `{name}`"));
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
            "not-found copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `bodyText` and `seat`, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<NotFoundCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("not-found copy props must be an object".into()),
    };
    let props = NotFoundCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("not-found copy needs exactly titleText, bodyText and seat".into());
    }
    Ok(props)
}

pub struct NotFoundCopyState {
    pub props: NotFoundCopyProps,
}

impl NotFoundCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: NotFoundCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: NotFoundCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut NotFoundCopyState,
    props: NotFoundCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque page background, matching the host column's `bg_app`.
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque AA-safe ink for the muted explanation. React's `text-muted` is
/// 3.15:1 (light) / 4.85:1 (dark) on `bg_app`; the light value is below AA
/// for 14 px, so it
/// is darkened toward `text_primary` with `opaque_over` (standing-rule pattern).
pub fn body_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, t.bg_app()) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(state: &NotFoundCopyState, cx: &mut Cx<NotFoundCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so the opaque `bg_app` is used directly.
    // No scroll viewport: the host sizes the seat from the wrapped line count,
    // so every line fits inside the canvas with no tab stops inside `aria-hidden`.
    // `center_y()` centers children horizontally only (align-items); the
    // column stays top-aligned so the island title tracks the host `<h1>` top
    // even when the formula seat exceeds the laid-out need (e.g. 390 px de).
    col()
        .key("not-found-copy")
        .test_id("not-found-copy")
        .w_full()
        .h_full()
        .center_y()
        .gap(GAP)
        .fill(fill(&t))
        // The host h1 / p are the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("not-found-copy-title")
                .test_id("not-found-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Center)
                .font(TITLE_FONT)
                .color(t.text_primary())
                .a11y_hidden(),
        )
        .child(
            text(p.body_text.clone())
                .key("not-found-copy-body")
                .test_id("not-found-copy-body")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Center)
                .font(BODY_FONT)
                .color(body_ink(&t))
                .a11y_hidden(),
        )
}

/// Preview uses a fake 80-code-point path with the host's ellipsis cut and the
/// exact `notFoundCopySeat` result for that body (119 chars -> 4 lines -> 129).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Page not found",
    "bodyText": "The page /workspaces/owner/projects/notes/2026/12/missing-deep-link-to-a-chat-now-gone-he… does not exist or has moved.",
    "seat": 129
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> NotFoundCopyState {
    NotFoundCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_not_found_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Not Found Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "not_found_copy_tests.rs"]
mod tests;
