//! One queued inbox turn's visual row as a Rune island (#165, #261). The React
//! host keeps `<section>`, `<ul>`, `<li>`, the cancel button, `title`, all i18n
//! and an `sr-only` span carrying the status badge and entry text; all visible
//! row painting happens here.
//!
//! Rune derives the canvas clear colour from the root fill and clears unpainted
//! seats to opaque black, so the root uses opaque `bg_surface` and the
//! translucent light `border_subtle` / `bg_hover` tokens are precomposited over
//! it with `crate::theme::opaque_over`. There are no interactive nodes or tab
//! stops; the host's `sr-only` span is the sole accessible text and the canvas
//! is `.a11y_hidden()`.

use rune::rune_json::{self, Value};
use rune::tok::{TextStyle, type_};
use rune::{Cx, El, row, text};

use crate::theme::{Tokens, opaque_over};

/// React's `badge-xs` label scale.
pub const BADGE_FONT: TextStyle = TextStyle::new(11.0, 500.0);

/// Host seat bounds; mirrored by `QueuedTurns` in `apps/web/src/chat/QueuedTurns.tsx`.
pub const MIN_SEAT: i32 = 24;
pub const MAX_SEAT: i32 = 80;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QueuedTurnsProps {
    /// `t("chat.statusQueued")`, already localized by the host.
    pub badge_text: String,
    /// The entry text, or `t("chat.inboxPendingStep")` when the entry is blank.
    pub text: String,
    /// Host-computed canvas height in points (28 fine pointer, 44 coarse).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("queued turns needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("queued turns needs a non-empty `{name}`"));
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
            "queued turns `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `badgeText`, `text` and `seat`: no ids or credentials.
pub fn parse_props(raw: &str) -> Result<QueuedTurnsProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("queued turns props must be an object".into()),
    };
    let props = QueuedTurnsProps {
        badge_text: required_non_empty(&value, "badgeText")?,
        text: required_non_empty(&value, "text")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("queued turns needs exactly badgeText, text and seat".into());
    }
    Ok(props)
}

pub struct QueuedTurnsState {
    pub props: QueuedTurnsProps,
}

impl QueuedTurnsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: QueuedTurnsProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: QueuedTurnsProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut QueuedTurnsState,
    props: QueuedTurnsProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &QueuedTurnsState, cx: &mut Cx<QueuedTurnsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // `bg_surface` is opaque in both appearances, so Rune's clear colour
    // derived from the root fill stays opaque. Precomposite the translucent
    // light `border_subtle` and `bg_hover` over it so no translucent token
    // reaches the canvas.
    let fill = t.bg_surface();
    let border = opaque_over(t.border_subtle(), fill);
    let pill_fill = opaque_over(t.bg_hover(), fill);
    // `text_secondary` reaches AA on light `bg_surface` and on the composited
    // `bg_hover` pill, while `text_muted` fails AA (tests).
    row()
        .key("queued-turn-row")
        .test_id("queued-turn-row")
        .w_full()
        .h_full()
        .center_y()
        .gap(8.0)
        .px(8.0)
        .radius(t.radius_sm())
        .fill(fill)
        .border(1.0, border)
        // The host wrapper carries the badge and entry text in an `sr-only`
        // span; hiding the mirror prevents duplicate announcements.
        .a11y_hidden()
        .child(
            row()
                .key("queued-turn-badge")
                .test_id("queued-turn-badge")
                .center()
                .px(5.0)
                .py(2.0)
                .radius(4.0)
                .fill(pill_fill)
                .shrink_by(0.0)
                .max_w_frac(0.5)
                .child(
                    text(p.badge_text.clone())
                        .key("queued-turn-badge-text")
                        .test_id("queued-turn-badge-text")
                        .truncate()
                        .font(BADGE_FONT)
                        .color(t.text_secondary())
                        .a11y_hidden(),
                ),
        )
        .child(
            text(p.text.clone())
                .key("queued-turn-text")
                .test_id("queued-turn-text")
                .wrap_anywhere()
                .truncate()
                .grow(1.0)
                .min_w(0.0)
                .font(type_::BODY)
                .color(t.text_secondary())
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> QueuedTurnsState {
    QueuedTurnsState::from_props(
        parse_props(
            r#"{
                "badgeText": "Queued",
                "text": "Waiting for the current run to finish",
                "seat": 28
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_queued_turns() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Queued Turns",
        (390.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "queued_turns_tests.rs"]
mod tests;
