//! Standalone `text-sm text-secondary` unknown-link body of `SharedChatPage`
//! as one Rune island (#165, #261). The React host keeps the `useParams` token
//! and `client.sharedChat(token)` fetch effect, the `State` union, `attempt`
//! retry, `title` / `document.title`, `Intl.DateTimeFormat` expiry date, the
//! loading / `shared-chat-loading`, unknown/failed /
//! `shared-chat-unavailable` frame and `share.retry` button, the ready
//! `shared-chat` frame with its `<h1>`, `shared-chat-expiry`, W16 read-only
//! note island, `<ol>` of `shared-message-*` messages with `<Markdown>`, and
//! all i18n. Only the static unknown-branch body `<p>` is painted here,
//! inside an `aria-hidden` overlay covering that paragraph alone; the 8 pt
//! `mt-2` above (`<h1>`) and 40 pt `py-10` below (frame edge) keep the overlay
//! strictly clear of host copy and controls. When the conservative host
//! estimate exceeds 160 pt, the host keeps the `break-words` DOM copy visible
//! and does not mount the island rather than clipping it.
//!
//! Props are strictly `{bodyText, seat}`: `bodyText` is host-resolved via
//! `t("share.unknownBody")`, and `seat` is the exact integer from
//! `sharedChatUnknownBodyCopySeat(bodyText)` in `SharedChatPage.tsx`, mirrored
//! by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No share token, signed URL,
//! title, expiry date or message text crosses the boundary. The root is
//! `.a11y_hidden()` with no tab stops, so the host `<p>` remains the sole
//! accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by
/// `sharedChatUnknownBodyCopySeat` in `SharedChatPage.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 160;

/// Conservative code-point columns for the narrowest 288 pt shared-chat
/// column (`mx-auto w-full max-w-[768px] px-4 py-10` at a 320 px viewport,
/// `py-10` is vertical only). Mirrored by `SharedChatPage.tsx`. At 20 columns
/// each gets 14.40 pt/col, wider than one full-width 14 px glyph advance
/// (`text-sm`), so CJK and emoji copy cannot be under-seated. ZWJ emoji
/// sequences count their component code points separately, erring toward a
/// taller seat.
pub const BODY_COLUMNS: usize = 20;

/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 pt).
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
pub const BODY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for `text_secondary` on `bg_app`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SharedChatUnknownBodyCopyProps {
    /// Already localized `share.unknownBody`.
    pub body_text: String,
    /// Exact host-computed copy height in points, 20..=160; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `sharedChatUnknownBodyCopySeat(bodyText)` in
/// `SharedChatPage.tsx`: 20 pt per `text-sm` line over 20 conservative columns.
/// Return `None` when the uncapped height exceeds 160 pt so the host can keep
/// the `break-words` DOM body visible and omit the canvas; otherwise return the
/// required height, floored at 20 pt (the formula minimum).
pub fn host_seat(body: &str) -> Option<i32> {
    let lines = body.chars().count().div_ceil(BODY_COLUMNS).max(1);
    let required = BODY_LINE as usize * lines;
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
        .ok_or_else(|| format!("shared chat unknown body copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("shared chat unknown body copy needs a non-empty `{name}`"));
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
            "shared chat unknown body copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `bodyText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<SharedChatUnknownBodyCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("shared chat unknown body copy props must be an object".into()),
    };
    let props = SharedChatUnknownBodyCopyProps {
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("shared chat unknown body copy needs exactly bodyText and seat".into());
    }
    Ok(props)
}

pub struct SharedChatUnknownBodyCopyState {
    pub props: SharedChatUnknownBodyCopyProps,
}

impl SharedChatUnknownBodyCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: SharedChatUnknownBodyCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SharedChatUnknownBodyCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SharedChatUnknownBodyCopyState,
    props: SharedChatUnknownBodyCopyProps,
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

/// Opaque `text_secondary` ink, which clears WCAG AA directly on `bg_app` in
/// both themes (6.42:1 light, 8.63:1 dark) without darkening.
pub fn body_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

pub fn view(
    state: &SharedChatUnknownBodyCopyState,
    cx: &mut Cx<SharedChatUnknownBodyCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host `<p>`.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("shared-chat-unknown-body-copy")
        .test_id("shared-chat-unknown-body-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.body_text.clone())
                .key("shared-chat-unknown-body-copy-text")
                .test_id("shared-chat-unknown-body-copy-text")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(body_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale string and its exact
/// `sharedChatUnknownBodyCopySeat` result (80 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "bodyText": "It may have expired or been revoked, or the chat was deleted.",
    "seat": 80
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SharedChatUnknownBodyCopyState {
    SharedChatUnknownBodyCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_shared_chat_unknown_body_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Shared Chat Unknown Body Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "shared_chat_unknown_body_copy_tests.rs"]
mod tests;
