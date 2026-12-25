//! The transcript's system notice as a Rune island (#165, #261). The React host
//! keeps `<div id="message-…">` (not `<p>`: Rune's DOM mirror uses `<div>`),
//! `data-highlighted`, `tabIndex`, the focus ring and an `sr-only` mirror
//! carrying `messageText(message)`; the island only paints the centered notice.
//! It is a11y-hidden so the screen reader and the existing text / deep-link
//! selectors stay on the host element, with no duplicated text and no
//! interactive nodes or tab stops.
//!
//! A Rune island canvas cannot size itself to its content at this revision, so
//! the host passes an explicit integer `seat` computed from a conservative
//! wrapped line estimate (80 columns at line-height `text-xs-line`: 16, plus
//! 4 px slack). The seat caps at 1600 pt (~99 lines / ~7 900 characters),
//! above every host-generated notice, so the notice wraps anywhere and fits
//! without a pointer-only scroll trap or a focusable node inside `aria-hidden`.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Cx, El, col, text};

use crate::theme::Tokens;

/// Seat bounds in points, mirrored by `systemMessageSeat` in `MessageItem.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 1600;

/// React's `text-xs` / `text-xs-line` (12 px / 16 px).
pub const NOTICE_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(16.0);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SystemMessageProps {
    /// `messageText(message)`, already server-localized; never empty.
    pub text: String,
    /// Whether a search result or deep link points at this notice.
    pub highlighted: bool,
    /// Explicit canvas seat in points, 20..=600.
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("system message needs a string `{name}`"))?;
    if text.is_empty() {
        return Err(format!("system message needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn bool_prop(value: &Value, name: &str) -> Result<bool, String> {
    value
        .get(name)
        .and_then(Value::as_bool)
        .ok_or_else(|| format!("system message needs a boolean `{name}`"))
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
            "system message `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly the three host props: no ids, credentials or extras.
pub fn parse_props(raw: &str) -> Result<SystemMessageProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("system message props must be an object".into()),
    };
    let props = SystemMessageProps {
        text: required_non_empty(&value, "text")?,
        highlighted: bool_prop(&value, "highlighted")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("system message needs exactly text, highlighted and seat".into());
    }
    Ok(props)
}

pub struct SystemMessageState {
    pub props: SystemMessageProps,
}

impl SystemMessageState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: SystemMessageProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SystemMessageProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SystemMessageState,
    props: SystemMessageProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &SystemMessageState, cx: &mut Cx<SystemMessageState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // The island owns its whole canvas: an unpainted seat clears to opaque
    // black, and a translucent root would derive a black clear colour in the
    // light theme. `bg_app` is opaque in both themes.
    let fill = t.bg_app();
    // `text_secondary` reaches AA (6.42:1 light, 8.63:1 dark) on `bg_app`;
    // React's `text-muted` is 3.15:1 on light `bg_app`, below AA for 12 px.
    // Highlighted notices use `text_primary` for extra emphasis.
    let ink = if p.highlighted {
        t.text_primary()
    } else {
        t.text_secondary()
    };

    col()
        .key("system-message")
        .w_full()
        .h_full()
        .center()
        .fill(fill)
        // The host `<div>` and its `sr-only` mirror own the accessible text and
        // focus; pruning the whole mirror avoids duplicates and tab stops.
        .a11y_hidden()
        .child(
            col()
                .key("system-message-viewport")
                .w_full()
                .h_full()
                .px(8.0)
                .py(2.0)
                .child(
                    text(p.text.clone())
                        .key("system-message-text")
                        .w_full()
                        .wrap_anywhere()
                        .align(Align::Center)
                        .font(NOTICE_FONT)
                        .color(ink),
                ),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SystemMessageState {
    SystemMessageState::from_props(
        parse_props(
            r#"{
                "text": "Context was compacted before sending your message.",
                "highlighted": false,
                "seat": 20
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_system_message() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat System Message",
        (736.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "system_message_tests.rs"]
mod tests;
