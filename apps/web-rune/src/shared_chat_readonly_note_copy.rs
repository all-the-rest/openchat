//! Standalone `text-xs text-muted` read-only note of `SharedChatPage` as one
//! Rune island (#165, #261). The React host keeps the `useParams` token and
//! `client.sharedChat(token)` fetch effect, the `State` union, `attempt` retry,
//! `title` / `document.title`, `Intl.DateTimeFormat` expiry date, the
//! loading / `shared-chat-loading`, unknown/failed / `shared-chat-unavailable`
//! branches with the `share.retry` button, the ready `shared-chat` frame, the
//! `header` with dynamic `<h1>{chat.title}</h1>` and
//! `shared-chat-expiry`, the `border-b`, the `<ol>` of `shared-message-*`
//! messages with `<Markdown>` and all i18n. Only the static read-only note
//! `<p>` is painted here, inside an `aria-hidden` overlay covering that
//! paragraph alone; the 4 pt `mt-1` above (expiry line) and 16 pt `pb-4`
//! below (header border) keep the overlay strictly clear of host copy and
//! controls. When the conservative host estimate exceeds 160 pt, the host
//! keeps the `break-words` DOM copy visible and does not mount the island
//! rather than clipping it.
//!
//! Props are strictly `{noteText, seat}`: `noteText` is host-resolved via
//! `t("share.readOnly")`, and `seat` is the exact integer from
//! `sharedChatReadonlyNoteCopySeat(noteText)` in `SharedChatPage.tsx`, mirrored
//! by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No share token, signed URL,
//! title, expiry date or message text crosses the boundary. The root is
//! `.a11y_hidden()` with no tab stops, so the host `<p>` remains the sole
//! accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by
/// `sharedChatReadonlyNoteCopySeat` in `SharedChatPage.tsx`.
pub const MIN_SEAT: i32 = 17;
pub const MAX_SEAT: i32 = 160;

/// Conservative code-point columns for the narrowest 288 pt shared-chat
/// column (`mx-auto w-full max-w-[768px] px-4 py-10` at a 320 px viewport,
/// `py-10` is vertical only). Mirrored by `SharedChatPage.tsx`. At 22 columns
/// each gets 13.09 pt/col, wider than one full-width 13 px glyph advance
/// (`text-xs`), so CJK and emoji copy cannot be under-seated. ZWJ emoji
/// sequences count their component code points separately, erring toward a
/// taller seat.
pub const NOTE_COLUMNS: usize = 22;

/// React's `text-xs` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const NOTE_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);
pub const NOTE_LINE: i32 = 17;

/// Minimum WCAG AA contrast for the muted ink on `bg_app`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SharedChatReadonlyNoteCopyProps {
    /// Already localized `share.readOnly`.
    pub note_text: String,
    /// Exact host-computed copy height in points, 17..=160; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `sharedChatReadonlyNoteCopySeat(noteText)` in
/// `SharedChatPage.tsx`: 17 pt per `text-xs` line over 22 conservative columns.
/// Return `None` when the uncapped height exceeds 160 pt so the host can keep
/// the `break-words` DOM note visible and omit the canvas; otherwise return the
/// required height, floored at 17 pt (the formula minimum).
pub fn host_seat(note: &str) -> Option<i32> {
    let lines = note.chars().count().div_ceil(NOTE_COLUMNS).max(1);
    let required = NOTE_LINE as usize * lines;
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
        .ok_or_else(|| format!("shared chat readonly note copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("shared chat readonly note copy needs a non-empty `{name}`"));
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
            "shared chat readonly note copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `noteText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<SharedChatReadonlyNoteCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("shared chat readonly note copy props must be an object".into()),
    };
    let props = SharedChatReadonlyNoteCopyProps {
        note_text: required_non_empty(&value, "noteText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("shared chat readonly note copy needs exactly noteText and seat".into());
    }
    Ok(props)
}

pub struct SharedChatReadonlyNoteCopyState {
    pub props: SharedChatReadonlyNoteCopyProps,
}

impl SharedChatReadonlyNoteCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: SharedChatReadonlyNoteCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SharedChatReadonlyNoteCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SharedChatReadonlyNoteCopyState,
    props: SharedChatReadonlyNoteCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque app background matching the host `bg_app`; the island paints no
/// border, so the surrounding React frame stays sole.
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_app` (3.15:1 light). Mirrors
/// `agents_browser_default_hint_copy.rs` / `data_settings_note_copy.rs`.
pub fn note_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &SharedChatReadonlyNoteCopyState,
    cx: &mut Cx<SharedChatReadonlyNoteCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host `<p>`.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("shared-chat-readonly-note-copy")
        .test_id("shared-chat-readonly-note-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.note_text.clone())
                .key("shared-chat-readonly-note-copy-text")
                .test_id("shared-chat-readonly-note-copy-text")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(NOTE_FONT)
                .color(note_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale string and its exact
/// `sharedChatReadonlyNoteCopySeat` result (68 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "noteText": "Read-only view. Messages are shown as text without tools or attachments.",
    "seat": 68
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SharedChatReadonlyNoteCopyState {
    SharedChatReadonlyNoteCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_shared_chat_readonly_note_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Shared Chat Readonly Note Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "shared_chat_readonly_note_copy_tests.rs"]
mod tests;
