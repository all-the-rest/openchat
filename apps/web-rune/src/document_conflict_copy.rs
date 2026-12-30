//! The title and body copy of `DocumentConflict` as one Rune island (#165,
//! #261). The React host keeps the `role="alert"` section, its
//! `data-testid`/`aria-labelledby`, the `<h3 id>` and `<p>` fallbacks, both
//! `<pre>` draft/version panes (scrollable user content is never islanded),
//! their error/loading paragraphs, both action buttons, all i18n / version
//! number resolution and the warning tint/border classes. The island paints
//! only the localized title and version-number body over an opaque tint inside
//! an `aria-hidden` overlay sized to `--document-conflict-copy-seat`; the panes
//! and buttons stay 100% React/DOM below it and reachable.
//!
//! Props are strictly `{titleText, bodyText, seat}`: both strings are
//! host-resolved (including the version numbers via `t(...)`) and `seat` is the
//! exact integer from `documentConflictSeat(titleText, bodyText)` in
//! `DocumentConflict.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` here. No ids,
//! events or credentials cross the boundary. The root is `.a11y_hidden()` and
//! has no focusable nodes, so no 3 pt Rune focus-ring slack is required. No
//! scroll viewport: the host-sized seat fits every line at the narrowest
//! 320 px column. There is no island border (the host's `border-warning/40`
//! stays sole, connection-notice lesson).
//!
//! Backdrop derivation: the card is `bg-warning/5` over the side panel's
//! background. `SessionSidePanelView` mounts `DocumentEditorPanel` (whose root
//! `<section>` has no background) in a `bg-app` rail at 320 px and in a
//! `bg-app` fullscreen sheet below 640 px; the wider 640-1023 px sheet uses
//! `bg-elevated`. The exact seat formula uses the narrowest 320 px rail column
//! (261 pt), so the single opaque backdrop token is `bg_app`: `fill =
//! opaque_over(warning.alpha(0.05), bg_app)`. This matches the real card tint
//! in rail/fullscreen; on the sheet presentation the tint differs by <= 21/255
//! (dark) / <= 10/255 (light) from `warning@0.05` over `bg_elevated`, and the
//! pinned Rune light `warning` (`#d29922`) differs from CSS `#9a6b00` (#268).

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `documentConflictSeat` in
/// `DocumentConflict.tsx`.
pub const MIN_SEAT: i32 = 45;
pub const MAX_SEAT: i32 = 320;

/// React's `text-sm font-semibold` / `--text-sm--line-height` (14 px, 600, 20 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
/// React's `text-xs` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const BODY_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Host `gap-2` between the `<h3>` and `<p>`; included in the seat because the
/// overlay covers both lines together.
const GAP: f32 = 8.0;

/// Minimum WCAG AA contrast for both lines on the precomposited tint.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DocumentConflictCopyProps {
    /// Already localized `document.conflictTitle`.
    pub title_text: String,
    /// Already localized `document.conflictBody`, with version numbers resolved.
    pub body_text: String,
    /// Exact host-computed canvas height in points, 45..=320.
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("document conflict copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("document conflict copy needs a non-empty `{name}`"));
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
            "document conflict copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `bodyText` and `seat`, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<DocumentConflictCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("document conflict copy props must be an object".into()),
    };
    let props = DocumentConflictCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("document conflict copy needs exactly titleText, bodyText and seat".into());
    }
    Ok(props)
}

pub struct DocumentConflictCopyState {
    pub props: DocumentConflictCopyProps,
}

impl DocumentConflictCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: DocumentConflictCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: DocumentConflictCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut DocumentConflictCopyState,
    props: DocumentConflictCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque `bg-warning/5` over the side panel's `bg_app` backdrop. Rune derives
/// the canvas clear colour from the root fill and clears unpainted seats to
/// opaque black, so the translucent CSS tint must be precomposited.
pub fn fill(t: &Tokens) -> Color {
    opaque_over(t.warning().alpha(0.05), t.bg_app())
}

/// Opaque AA-safe ink for the 13 px muted body line. Raw `text_muted` reaches
/// 4.55:1 (dark) / 3.02:1 (light) on the rail tint, but the wider sheet's
/// `bg_elevated` backdrop drops it below AA in dark too, so the ink is mixed
/// toward `text_primary` via `opaque_over` whenever it fails on either
/// backdrop the single canvas can sit on.
pub fn body_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    let sheet_fill = opaque_over(t.warning().alpha(0.05), t.bg_elevated());
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST
        && t.contrast(muted, sheet_fill) >= MIN_TEXT_CONTRAST
    {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(state: &DocumentConflictCopyState, cx: &mut Cx<DocumentConflictCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No border: the host card's `border-warning/40` is the sole border.
    // No scroll viewport: the host sizes the seat from the wrapped line count,
    // so every line fits inside the canvas (a pointer-only scroll region inside
    // `aria-hidden` would make wrapped lines unreachable).
    col()
        .key("document-conflict-copy")
        .test_id("document-conflict-copy")
        .w_full()
        .h_full()
        .gap(GAP)
        .fill(fill(&t))
        // The host h3 / p are the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("document-conflict-copy-title")
                .test_id("document-conflict-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .font(TITLE_FONT)
                .color(t.text_primary())
                .a11y_hidden(),
        )
        .child(
            text(p.body_text.clone())
                .key("document-conflict-copy-body")
                .test_id("document-conflict-copy-body")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .font(BODY_FONT)
                .color(body_ink(&t))
                .a11y_hidden(),
        )
}

/// Preview uses the real en strings for version 3 / parent 1 and the exact
/// `documentConflictSeat` result (20 + 8 + 2 * 17 = 62).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "The document changed",
    "bodyText": "Version 3 is now current; your draft is based on version 1.",
    "seat": 62
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> DocumentConflictCopyState {
    DocumentConflictCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_document_conflict_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Document Conflict Copy",
        (260.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "document_conflict_copy_tests.rs"]
mod tests;
