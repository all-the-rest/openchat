//! Title and body copy of `ArchiveSessionDialog` as one Rune island
//! (#165, #261). The React host keeps the sole `<h2 id="chat-archive-title">`
//! (the alertdialog's `aria-labelledby` target), the `<p id="chat-archive-body">`
//! (`aria-describedby` target) with its localized fallback text, the fixed
//! overlay, the `rounded-card border border-subtle bg-elevated p-4 max-w-md`
//! card and every interactive child — acknowledgement checkbox + label,
//! `ErrorBanner`, cancel/confirm buttons, busy logic and focus-wrapping
//! `keydown` stay 100% host DOM. The island paints only the localized title
//! and body over an opaque `bg_elevated` canvas inside an `aria-hidden`
//! `pointer-events-none absolute inset-0` overlay sized to
//! `--archive-dialog-copy-seat`, covering only the h2 + p block (never the
//! checkbox, error banner or buttons).
//!
//! Props are strictly `{titleText, bodyText, seat}`: both strings are
//! host-resolved via `t()` (the body interpolates the archived chat's display
//! title host-side, so arbitrary user text never crosses as a separate field)
//! and `seat` is the exact integer from
//! `archiveDialogCopySeat(titleText, bodyText)` in `ArchiveSessionDialog.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No ids, events or
//! credentials cross the boundary. The root is `.a11y_hidden()` with no tab
//! stops, so the host h2 / p are the sole accessible representation and the
//! dialog's Tab cycle remains host-owned. No scroll viewport and no
//! `center_y()`: the column stays top- and left-aligned with the host h2 / p.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `archiveDialogCopySeat` in
/// `ArchiveSessionDialog.tsx`.
pub const MIN_SEAT: i32 = 56;
pub const MAX_SEAT: i32 = 320;

/// Conservative character columns for the narrowest 254 pt dialog copy column
/// (320 px viewport − 32 pt fixed inset `p-4` sides − 32 pt card `p-4` −
/// 2 pt card `border`), mirrored by `ArchiveSessionDialog.tsx`.
/// The title is a fixed UI string (not user data): DejaVu Sans Bold at 16 px
/// measures 161.8 pt for en "Archive this chat?" (18 chars, 9.0 pt/char) and
/// 225.4 pt for de "Diesen Chat archivieren?" (24 chars, 9.39 pt/char), both
/// ≤ 254 pt. 24 columns = 10.58 pt/char gives ≥13 % headroom over the longest
/// fixed locale title and keeps both en/de on one 24 pt line. (The full
/// alphabet averages ~11.13 pt/glyph, so arbitrary copy would need 22 columns;
/// here the fixed strings are verified directly.)
pub const TITLE_COLUMNS: usize = 24;
/// DejaVu Sans regular at 14 px averages ~8.65 pt/glyph across the alphabet:
/// 254 / 8.65 ≈ 29.4 → 28 columns (242 pt ≤ 254 pt). The real localized bodies
/// average ~7.1 pt/char, so 28 columns is conservative on both locales and on
/// arbitrary-length chat titles inside the body.
pub const BODY_COLUMNS: usize = 28;
/// React's `text-base font-semibold` / `--text-base--line-height` (16 px, 600, 24 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(16.0, 600.0).lh(24.0);
/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// React's `flex-col gap-3` between the `h2` and the `p`.
const GAP: f32 = 12.0;
const TITLE_LINE: i32 = 24;
const BODY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for both lines on the opaque `bg_elevated` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArchiveDialogCopyProps {
    /// Already localized `chat.archiveTitle`, e.g. "Archive this chat?".
    pub title_text: String,
    /// Already localized `chat.archiveBody` with `{title}` interpolated by the host.
    pub body_text: String,
    /// Exact host-computed copy height in points, 56..=320.
    pub seat: i32,
}

/// Exact mirror of `archiveDialogCopySeat(titleText, bodyText)` in
/// `ArchiveSessionDialog.tsx`: 24 pt per `text-base` title line over 24
/// conservative columns, 12 pt `gap-3`, 20 pt per `text-sm` body line over
/// 28 conservative columns, clamped to 56..=320 pt. The body string already
/// contains the full arbitrary-length user title, so its character count
/// drives the wrapped line count; extreme titles hit `MAX_SEAT`.
pub fn host_seat(title: &str, body: &str) -> i32 {
    let title_lines = (title.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS;
    let body_lines = (body.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS;
    (TITLE_LINE * title_lines.max(1) as i32
        + GAP as i32
        + BODY_LINE * body_lines.max(1) as i32)
        .clamp(MIN_SEAT, MAX_SEAT)
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("archive dialog copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("archive dialog copy needs a non-empty `{name}`"));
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
            "archive dialog copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `bodyText` and `seat`, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<ArchiveDialogCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("archive dialog copy props must be an object".into()),
    };
    let props = ArchiveDialogCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("archive dialog copy needs exactly titleText, bodyText and seat".into());
    }
    Ok(props)
}

pub struct ArchiveDialogCopyState {
    pub props: ArchiveDialogCopyProps,
}

impl ArchiveDialogCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ArchiveDialogCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ArchiveDialogCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ArchiveDialogCopyState,
    props: ArchiveDialogCopyProps,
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

pub fn view(state: &ArchiveDialogCopyState, cx: &mut Cx<ArchiveDialogCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so the opaque `bg_elevated` is used
    // directly. No scroll viewport: the host sizes the seat from the wrapped
    // line count, so every line fits inside the canvas with no tab stops
    // inside `aria-hidden`. Top- and left-aligned (no `center_y`, no
    // `Align::Center`) to mirror the host h2 / p block.
    col()
        .key("archive-dialog-copy")
        .test_id("archive-dialog-copy")
        .w_full()
        .h_full()
        .gap(GAP)
        .fill(fill(&t))
        // The host h2 / p are the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("archive-dialog-copy-title")
                .test_id("archive-dialog-copy-title")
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
                .key("archive-dialog-copy-body")
                .test_id("archive-dialog-copy-body")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(t.text_secondary())
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale strings with a short chat title
/// ("Debug session") and their exact `archiveDialogCopySeat` result (116 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Archive this chat?",
    "bodyText": "Archive Debug session? It will leave the sidebar and stay reachable through search, where you can unarchive it.",
    "seat": 116
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ArchiveDialogCopyState {
    ArchiveDialogCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_archive_dialog_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Archive Dialog Copy",
        (254.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "archive_dialog_copy_tests.rs"]
mod tests;
