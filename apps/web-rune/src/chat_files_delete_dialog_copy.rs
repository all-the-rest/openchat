//! Title and body copy of `ChatFiles`' pending-delete confirmation dialog as
//! one Rune island (#165, #261). The React host keeps the sole `.modal
//! modal-open outline-none` `alertdialog` (`aria-modal="true"`,
//! `aria-labelledby="chat-file-delete-title"`,
//! `aria-describedby="chat-file-delete-body"`), the daisyUI `.modal-box.max-w-sm`
//! shell (rounded corners, box-shadow, backdrop/top-layer semantics), the host
//! `<h3>` and `<p>` accessible fallback copy, `onDialogKeyDown` (Escape and Tab
//! trap including the disabled-button focus park), `cancelDelete` /
//! `confirmDelete` with `invokerRef` / `invokerFileRef` focus restoration,
//! `autoFocus` Cancel and Confirm in `modal-action`, `pendingDelete` /
//! `deleting` / `deleteFailed` state, `ErrorBanner`, quota bar, file `<ul>`
//! with download `<a>` / Delete buttons and every i18n string. When the
//! conservative host estimate fits in 320 pt, the island paints only the
//! localized title and body over an opaque `bg_app` canvas inside an
//! `aria-hidden` `pointer-events-none absolute inset-0` overlay covering only
//! that copy block (never `modal-action`, whose own `margin-top: 1.5rem` stays
//! host-owned). Oversized copy stays visible in the host DOM (`break-words`,
//! daisyUI `.modal-box` scrolls) and no island is mounted.
//!
//! Props are strictly `{titleText, bodyText, seat}`: both strings are
//! host-resolved via `t()` (`bodyText` interpolates the arbitrary
//! `pendingDelete.displayName` host-side, so the file name never crosses as a
//! separate field) and `seat` is the exact integer from
//! `chatFilesDeleteDialogCopySeat(titleText, bodyText)` in `ChatFiles.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No session id, file
//! path, download URL, ids, events or callbacks cross the boundary. The root is
//! `.a11y_hidden()` with no tab stops and no scroll viewport, so the host h3/p
//! own the accessible representation and the dialog's Cancel / Confirm buttons
//! keep focus and pointer hits. No border or shadow is repainted; the host
//! `.modal-box` keeps its rounded corners and box-shadow.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `chatFilesDeleteDialogCopySeat` in
/// `ChatFiles.tsx`.
pub const MIN_SEAT: i32 = 58;
pub const MAX_SEAT: i32 = 320;

/// Conservative code-point columns for the narrowest 245 pt `.modal-box`
/// content column (320 px viewport × daisyUI `width: 91.6667%` = 293.3 px −
/// 48 pt daisyUI `padding: 1.5rem`; `.modal` itself has `padding: 0` and
/// `max-w-sm` = 384 px does not clamp at 320 px), mirrored by `ChatFiles.tsx`.
/// At 16 columns, each column gets 15.3 pt, exceeding one em for the 16 px
/// (12 pt) `text-base` title; at 18 body columns each gets 13.6 pt, exceeding
/// one em for the 14 px (10.5 pt) `text-sm` body. ZWJ emoji sequences count
/// their component code points separately, which errs toward a taller seat.
pub const TITLE_COLUMNS: usize = 16;
pub const BODY_COLUMNS: usize = 18;
/// React's `text-base font-semibold` / `--text-base--line-height`
/// (16 px, 600, 1.625rem = 26 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(16.0, 600.0).lh(26.0);
/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// React's `mt-2` on the `<p>` (8 pt), and the line heights above.
pub const BODY_MARGIN: f32 = 8.0;
pub const TITLE_LINE: i32 = 26;
pub const BODY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for both lines on the opaque `bg_app` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChatFilesDeleteDialogCopyProps {
    /// Already localized `files.deleteTitle`, e.g. "Delete this file?" /
    /// "Diese Datei löschen?".
    pub title_text: String,
    /// Already localized `files.deleteBody` with `{name}` interpolated by the
    /// host from `pendingDelete.displayName`.
    pub body_text: String,
    /// Exact host-computed copy height in points, 58..=320; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `chatFilesDeleteDialogCopySeat(titleText, bodyText)` in
/// `ChatFiles.tsx`: 26 pt per `text-base` title line over 16 conservative
/// columns, 8 pt `mt-2`, and 20 pt per `text-sm` body line over 18 columns.
/// Return `None` when the uncapped height exceeds 320 pt so the host can keep
/// the DOM copy visible and omit the canvas; otherwise return the required
/// height, floored at 58 pt. The body already includes the full arbitrary
/// file display name, so its code-point count drives line wrapping.
pub fn host_seat(title: &str, body: &str) -> Option<i32> {
    let title_lines = title.chars().count().div_ceil(TITLE_COLUMNS).max(1);
    let body_lines = body.chars().count().div_ceil(BODY_COLUMNS).max(1);
    let required = (TITLE_LINE as usize)
        .saturating_mul(title_lines)
        .saturating_add(BODY_MARGIN as usize)
        .saturating_add((BODY_LINE as usize).saturating_mul(body_lines));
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
        .ok_or_else(|| format!("chat files delete dialog copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("chat files delete dialog copy needs a non-empty `{name}`"));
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
            "chat files delete dialog copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `bodyText` and `seat`, rejecting extra
/// or omitted fields.
pub fn parse_props(raw: &str) -> Result<ChatFilesDeleteDialogCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("chat files delete dialog copy props must be an object".into()),
    };
    let props = ChatFilesDeleteDialogCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("chat files delete dialog copy needs exactly titleText, bodyText and seat".into());
    }
    Ok(props)
}

pub struct ChatFilesDeleteDialogCopyState {
    pub props: ChatFilesDeleteDialogCopyProps,
}

impl ChatFilesDeleteDialogCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ChatFilesDeleteDialogCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ChatFilesDeleteDialogCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ChatFilesDeleteDialogCopyState,
    props: ChatFilesDeleteDialogCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque `.modal-box` background (`--color-base-100`), with no island border
/// or shadow (the host dialog keeps its rounded corners and box-shadow).
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

pub fn title_ink(t: &Tokens) -> Color {
    t.text_primary()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// in 5% steps until it clears 4.5:1 on `fill(t)` (google-connect-header-copy
/// / data-deletion-copy pattern).
pub fn body_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        return muted;
    }
    let primary = t.text_primary();
    for step in (1..=19).rev() {
        let candidate = opaque_over(muted.alpha(step as f32 / 20.0), primary);
        if t.contrast(candidate, fill(t)) >= MIN_TEXT_CONTRAST {
            return candidate;
        }
    }
    primary
}

pub fn view(
    state: &ChatFilesDeleteDialogCopyState,
    cx: &mut Cx<ChatFilesDeleteDialogCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so the opaque `bg_app` is used
    // directly. No scroll viewport and no `center_y()`: the host sizes the
    // seat from the wrapped line count, so every line fits inside the canvas
    // with no tab stops inside `aria-hidden`. Top- and left-aligned to mirror
    // the host h3 + mt-2 p block. No border or shadow is repainted.
    col()
        .key("chat-files-delete-dialog-copy")
        .test_id("chat-files-delete-dialog-copy")
        .w_full()
        .h_full()
        .fill(fill(&t))
        // The host h3 / p are the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("chat-files-delete-dialog-copy-title")
                .test_id("chat-files-delete-dialog-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(TITLE_FONT)
                .color(title_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.body_text.clone())
                .key("chat-files-delete-dialog-copy-body")
                .test_id("chat-files-delete-dialog-copy-body")
                .mt(BODY_MARGIN)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(body_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale strings with a 20-code-point file
/// name and their exact `chatFilesDeleteDialogCopySeat` result (160 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Delete this file?",
    "bodyText": "aaaaaaaaaaaaaaaaaaaa will be removed from this chat. This cannot be undone.",
    "seat": 160
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ChatFilesDeleteDialogCopyState {
    ChatFilesDeleteDialogCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_chat_files_delete_dialog_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Chat Files Delete Dialog Copy",
        (245.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "chat_files_delete_dialog_copy_tests.rs"]
mod tests;
