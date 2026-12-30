//! The title and body copy of `LibraryEmpty` as one Rune island (#165, #261).
//! The React host keeps `<section data-testid>` with its rounded-card border and
//! `bg-surface` fallback, the visible `<h2>`/`<p>` fallback text, `t(...)`
//! resolution and the `mt-3` `children` action (100% host DOM below the overlay).
//! The island paints only the localized title and body over an opaque
//! `bg-surface` canvas inside an `aria-hidden` `pointer-events-none absolute
//! inset-0` overlay sized to `--library-empty-seat`, covering only the title +
//! body block (not the children area, not the card's bottom padding).
//!
//! Props are strictly `{titleText, bodyText, seat}`: both strings are
//! host-resolved and `seat` is the exact integer from
//! `libraryEmptySeat(titleText, bodyText)` in `LibraryStates.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` here. Left-aligned (unlike the centered
//! `not_found_copy`), no ids, events or credentials cross the boundary. The
//! root is `.a11y_hidden()` and has no focusable nodes. No scroll viewport: the
//! host-sized seat fits every wrapped line at the narrowest 320 px column.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `libraryEmptySeat` in
/// `LibraryStates.tsx`.
pub const MIN_SEAT: i32 = 44;
pub const MAX_SEAT: i32 = 200;

/// React's `text-sm` / `--text-sm--line-height` (14 px / 20 px), semibold title
/// and regular body (`font-semibold` / `text-muted`).
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host `mt-1` between the `h2` and the `p`.
const GAP: f32 = 4.0;

/// Minimum WCAG AA contrast for both lines on the opaque `bg_surface` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LibraryEmptyCopyProps {
    /// Already localized `library.emptyTitle` / `images.emptyTitle` /
    /// `images.emptyUntrustedTitle`.
    pub title_text: String,
    /// Already localized corresponding `*.emptyBody` string.
    pub body_text: String,
    /// Exact host-computed canvas height in points, 44..=200.
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("library empty copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("library empty copy needs a non-empty `{name}`"));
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
            "library empty copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `bodyText` and `seat`, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<LibraryEmptyCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("library empty copy props must be an object".into()),
    };
    let props = LibraryEmptyCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("library empty copy needs exactly titleText, bodyText and seat".into());
    }
    Ok(props)
}

pub struct LibraryEmptyCopyState {
    pub props: LibraryEmptyCopyProps,
}

impl LibraryEmptyCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: LibraryEmptyCopyProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: LibraryEmptyCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut LibraryEmptyCopyState,
    props: LibraryEmptyCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card background matching the host's `bg-surface`, with no island
/// border (the host section's `border-subtle` is the sole border).
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Opaque AA-safe ink for the muted body. React's `text-muted` falls below 4.5:1
/// on `bg_surface` in both themes (3.23:1 light, 4.48:1 dark), so it is darkened
/// toward `text_primary` with `opaque_over` (standing-rule pattern).
pub fn body_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(state: &LibraryEmptyCopyState, cx: &mut Cx<LibraryEmptyCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No scroll viewport: the host sizes the seat from the wrapped line count,
    // so every line fits inside the canvas with no tab stops inside `aria-hidden`.
    // Top-aligned and left-aligned (no `center_y`, no `Align::Center`) to mirror
    // the host `h2`/`p` block.
    col()
        .key("library-empty-copy")
        .test_id("library-empty-copy")
        .w_full()
        .h_full()
        .gap(GAP)
        .fill(fill(&t))
        // The host h2 / p are the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("library-empty-copy-title")
                .test_id("library-empty-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .font(TITLE_FONT)
                .color(t.text_primary())
                .a11y_hidden(),
        )
        .child(
            text(p.body_text.clone())
                .key("library-empty-copy-body")
                .test_id("library-empty-copy-body")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .font(BODY_FONT)
                .color(body_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en `library.empty*` strings and their exact
/// `libraryEmptySeat` result (20 char title = 1 line, 47 char body = 2 lines).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "No library items yet",
    "bodyText": "An item appears here once the agent writes one.",
    "seat": 64
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> LibraryEmptyCopyState {
    LibraryEmptyCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_library_empty_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Library Empty Copy",
        (246.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "library_empty_copy_tests.rs"]
mod tests;
