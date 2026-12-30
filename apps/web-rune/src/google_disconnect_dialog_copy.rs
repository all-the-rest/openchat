//! Title and body copy of `GoogleDisconnectDialog` as one Rune island
//! (#165, #261). The React host keeps the sole `<h2
//! id="apps-google-disconnect-title">` (the alertdialog's `aria-labelledby`
//! target), the `<p id="apps-google-disconnect-body">` (`aria-describedby`
//! target) with its localized fallback text, the fixed `alertdialog` overlay,
//! the `rounded-card border border-subtle bg-elevated p-4` scrollable card and
//! every interactive child — `cancelRef` focus on open, Escape handler (ignored
//! while removing), `dialogRef` focus park, Tab wrap, `ErrorBanner`, Cancel /
//! `apps-google-disconnect-confirm` buttons, token revocation and all i18n
//! stay 100% host DOM. When the conservative host estimate fits in 320 pt, the
//! island paints only the localized title and body over an opaque
//! `bg_elevated` canvas inside an `aria-hidden` `pointer-events-none absolute
//! inset-0` overlay covering only the h2 + p block (never the error banner or
//! action row). Oversized copy stays visible in the host DOM; the card scrolls
//! and no island is mounted.
//!
//! Props are strictly `{titleText, bodyText, seat}`: both strings are
//! host-resolved via `t()` (`apps.google.disconnectTitle` and
//! `apps.google.disconnectBody`) and `seat` is the exact integer from
//! `googleDisconnectDialogCopySeat(titleText, bodyText)` in
//! `GoogleDisconnectDialog.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` and
//! `host_seat` here. No Google account email, OAuth URL, token, dialog event
//! or id crosses the boundary. The root is `.a11y_hidden()` with no tab stops,
//! so the host h2 / p are the sole accessible representation and the dialog's
//! Tab cycle remains host-owned. No scroll viewport and no `center_y()`: the
//! column stays top- and left-aligned with the host h2 / p block.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `googleDisconnectDialogCopySeat`
/// in `GoogleDisconnectDialog.tsx`.
pub const MIN_SEAT: i32 = 58;
pub const MAX_SEAT: i32 = 320;

/// Conservative code-point columns for the narrowest 254 pt dialog copy column
/// (320 px viewport − 32 pt overlay `max(1rem, safe-area-inset-*)` sides −
/// 2 pt card `border-subtle` − 32 pt card `p-4`), mirrored by
/// `GoogleDisconnectDialog.tsx`. At 16 columns, each column gets 15.9 pt;
/// that exceeds one em for the 16 px (12 pt) title, leaving margin for wide
/// CJK and emoji glyphs.
pub const TITLE_COLUMNS: usize = 16;
/// The body uses 18 conservative columns: 254 / 18 = 14.1 pt per column,
/// exceeding one em for the 14 px (10.5 pt) body. ZWJ emoji sequences count
/// their component code points separately, which errs toward a taller seat.
pub const BODY_COLUMNS: usize = 18;
/// React's `text-base font-semibold` / `--text-base--line-height`
/// (16 px, 600, 1.625rem = 26 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(16.0, 600.0).lh(26.0);
/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// React's `flex-col gap-3` between the `h2` and the `p`.
const GAP: f32 = 12.0;
const TITLE_LINE: i32 = 26;
const BODY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for both lines on the opaque `bg_elevated` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GoogleDisconnectDialogCopyProps {
    /// Already localized `apps.google.disconnectTitle`.
    pub title_text: String,
    /// Already localized `apps.google.disconnectBody`.
    pub body_text: String,
    /// Exact host-computed copy height in points, 58..=320; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `googleDisconnectDialogCopySeat(titleText, bodyText)` in
/// `GoogleDisconnectDialog.tsx`: 26 pt per `text-base` title line over 16
/// conservative columns, 12 pt `gap-3`, and 20 pt per `text-sm` body line over
/// 18 columns. Return `None` when the uncapped height exceeds 320 pt so the
/// host can keep the DOM copy visible and omit the canvas; otherwise return the
/// required height, floored at 58 pt.
pub fn host_seat(title: &str, body: &str) -> Option<i32> {
    let title_lines = (title.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS;
    let body_lines = (body.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS;
    let required = (TITLE_LINE as usize)
        .saturating_mul(title_lines.max(1))
        .saturating_add(GAP as usize)
        .saturating_add((BODY_LINE as usize).saturating_mul(body_lines.max(1)));
    if required > MAX_SEAT as usize {
        None
    } else {
        Some((required.max(MIN_SEAT as usize)) as i32)
    }
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("google disconnect dialog copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("google disconnect dialog copy needs a non-empty `{name}`"));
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
            "google disconnect dialog copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `bodyText` and `seat`, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<GoogleDisconnectDialogCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("google disconnect dialog copy props must be an object".into()),
    };
    let props = GoogleDisconnectDialogCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("google disconnect dialog copy needs exactly titleText, bodyText and seat".into());
    }
    Ok(props)
}

pub struct GoogleDisconnectDialogCopyState {
    pub props: GoogleDisconnectDialogCopyProps,
}

impl GoogleDisconnectDialogCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: GoogleDisconnectDialogCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: GoogleDisconnectDialogCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut GoogleDisconnectDialogCopyState,
    props: GoogleDisconnectDialogCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card background matching the host's `bg-elevated`, with no island
/// border (the host card's `border-subtle` is the sole border).
pub fn fill(t: &Tokens) -> Color {
    t.bg_elevated()
}

pub fn view(
    state: &GoogleDisconnectDialogCopyState,
    cx: &mut Cx<GoogleDisconnectDialogCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so the opaque `bg_elevated` is used
    // directly. No scroll viewport: the host sizes the seat from the wrapped
    // line count, so every line fits inside the canvas with no tab stops
    // inside `aria-hidden`. Top- and left-aligned (no `center_y`, no
    // `Align::Center`) to mirror the host h2 / p block.
    col()
        .key("google-disconnect-dialog-copy")
        .test_id("google-disconnect-dialog-copy")
        .w_full()
        .h_full()
        .gap(GAP)
        .fill(fill(&t))
        // The host h2 / p are the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("google-disconnect-dialog-copy-title")
                .test_id("google-disconnect-dialog-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(TITLE_FONT)
                .color(t.text_primary())
                .a11y_hidden(),
        )
        .child(
            text(p.body_text.clone())
                .key("google-disconnect-dialog-copy-body")
                .test_id("google-disconnect-dialog-copy-body")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(t.text_secondary())
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale strings and their exact
/// `googleDisconnectDialogCopySeat` result (224 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Disconnect Google?",
    "bodyText": "The grant is revoked at Google and the stored tokens are deleted. Gmail and Calendar tools stop working until you connect again.",
    "seat": 224
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> GoogleDisconnectDialogCopyState {
    GoogleDisconnectDialogCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_google_disconnect_dialog_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Google Disconnect Dialog Copy",
        (254.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "google_disconnect_dialog_copy_tests.rs"]
mod tests;
