//! Visual text block of the waiting-service-worker update notice as one Rune
//! island (#165, #261). `UpdateNotice` in `apps/web` keeps `role="status"`,
//! `aria-describedby`, `STREAM_HINT_ID`, safe-area padding, both buttons, all
//! i18n and an `sr-only` mirror of the localized lines. The island paints only
//! the title, hint and optional streaming hint on an opaque accent tint.
//!
//! Props are deliberately plain: `titleText`, `hintText`, `streamingHintText`
//! (host-localized string or `null`) and an exact integer `seat`. No ids,
//! events or credentials cross the boundary. The root is `.a11y_hidden()` and
//! contains no interactive nodes or tab stops: focus and AT announcements stay
//! with the host `role="status"` region and its buttons.
//!
//! Rune derives the canvas clear colour from the root fill and clears unpainted
//! seats to opaque black, so the translucent light `accent@0.1` tint (and the
//! `accent@0.4` border) are precomposited over `bg_app` with
//! `crate::theme::opaque_over`.

use rune::rune_json::{self, Value};
use rune::tok::{TextStyle, type_};
use rune::{Cx, El, Color, col, text};

use crate::theme::{Tokens, opaque_over};

/// React's `text-sm font-medium` title (14 px, 500) and `text-xs` hint
/// (12 px, 400).
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 500.0);
pub const HINT_FONT: TextStyle = TextStyle::new(12.0, 400.0);

/// Host seat floors, mirrored by `updateNoticeSeat` in `UpdateNotice.tsx`:
/// the host computes the seat from the wrapped line counts of the real
/// localized strings (20 pt per title line + 16 pt per hint/streaming line +
/// 2 pt gaps + 4 pt canvas py + 2 pt border + 4 pt slack), floored at 48 pt
/// fine pointer, 56 pt coarse pointer (aligns the 44 pt buttons) and 76 pt
/// while streaming. `MIN_SEAT`/`MAX_SEAT` bound the prop (cap 160 pt).
pub const FINE_SEAT: i32 = 48;
pub const COARSE_SEAT: i32 = 56;
pub const STREAMING_SEAT: i32 = 76;
pub const MIN_SEAT: i32 = 40;
pub const MAX_SEAT: i32 = 160;

/// Minimum WCAG AA contrast for both text lines on the composited tint.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpdateNoticeProps {
    /// `t("update.title")`, already localized by the host.
    pub title_text: String,
    /// `t("update.hint")`, already localized by the host.
    pub hint_text: String,
    /// `t("update.streamingHint")` while an answer is streaming, else `null`.
    pub streaming_hint_text: Option<String>,
    /// Host-computed seat height in points (48/56/76 pt floors, see above).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("update notice needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("update notice needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn optional_non_empty(value: &Value, name: &str) -> Result<Option<String>, String> {
    match value.get(name) {
        None => Err(format!("update notice needs `{name}` as a string or null")),
        Some(Value::Null) => Ok(None),
        Some(Value::String(text)) if !text.trim().is_empty() => Ok(Some(text.clone())),
        Some(Value::String(_)) => {
            Err(format!("update notice `{name}` must be a non-empty string or null"))
        }
        Some(_) => Err(format!("update notice `{name}` must be a string or null")),
    }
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
        _ => Err(format!("update notice `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}")),
    }
}

/// Strictly decodes exactly `titleText`, `hintText`, `streamingHintText` and
/// `seat`: no ids, credentials or extra keys.
pub fn parse_props(raw: &str) -> Result<UpdateNoticeProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("update notice props must be an object".into()),
    };
    let props = UpdateNoticeProps {
        title_text: required_non_empty(&value, "titleText")?,
        hint_text: required_non_empty(&value, "hintText")?,
        streaming_hint_text: optional_non_empty(&value, "streamingHintText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err("update notice needs exactly titleText, hintText, streamingHintText and seat".into());
    }
    Ok(props)
}

pub struct UpdateNoticeState {
    pub props: UpdateNoticeProps,
}

impl UpdateNoticeState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: UpdateNoticeProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: UpdateNoticeProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut UpdateNoticeState,
    props: UpdateNoticeProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque accent tint matching React's `bg-accent/10` over `bg-app`.
pub fn accent_fill(t: &Tokens) -> Color {
    opaque_over(t.accent().alpha(0.1), t.bg_app())
}

/// Opaque border matching React's `border-accent/40` over `bg-app`.
pub fn accent_border(t: &Tokens) -> Color {
    opaque_over(t.accent().alpha(0.4), t.bg_app())
}

pub fn view(state: &UpdateNoticeState, cx: &mut Cx<UpdateNoticeState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let fill = accent_fill(&t);
    let border = accent_border(&t);
    // The host's `sr-only` mirror is the sole accessible representation;
    // hiding the canvas avoids duplicate announcements and adds no tab stops.
    let mut column = col()
        .key("update-notice-canvas")
        .test_id("update-notice-canvas")
        .w_full()
        .h_full()
        .px(4.0)
        .py(2.0)
        .gap(2.0)
        .fill(fill)
        .border(1.0, border)
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("update-notice-title")
                .test_id("update-notice-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .font(TITLE_FONT)
                .color(t.text_primary())
                .a11y_hidden(),
        )
        .child(
            text(p.hint_text.clone())
                .key("update-notice-hint")
                .test_id("update-notice-hint")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .font(HINT_FONT)
                .color(t.text_secondary())
                .a11y_hidden(),
        );
    if let Some(streaming_hint) = &p.streaming_hint_text {
        column = column.child(
            text(streaming_hint.clone())
                .key("update-notice-streaming-hint")
                .test_id("update-notice-streaming-hint")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .font(HINT_FONT)
                .color(t.text_secondary())
                .a11y_hidden(),
        );
    }
    column
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> UpdateNoticeState {
    UpdateNoticeState::from_props(
        parse_props(
            r#"{
                "titleText": "A new version is available",
                "hintText": "Reload when you are ready. Nothing changes until you do.",
                "streamingHintText": "Wait for the current answer to finish before reloading.",
                "seat": 76
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_update_notice() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Update Notice",
        (390.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "update_notice_tests.rs"]
mod tests;
