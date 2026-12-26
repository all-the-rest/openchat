//! The unknown-part fallback card as a Rune island (#165, #261). The React host
//! keeps i18n (`t("render.unknownPart", { type })`), the `sr-only` localized
//! text, the `--unknown-part-seat` CSS variable and the explicit `seat`; all
//! visible painting happens here.
//!
//! Rune derives the canvas clear colour from the root fill and clears unpainted
//! seats to opaque black, so the card uses opaque `bg_surface` and the
//! translucent light `border_subtle` is precomposited over it. There are no
//! interactive nodes or tab stops; the host's `sr-only` span is the sole
//! accessible text and the canvas is `.a11y_hidden()`.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds; mirrored by `UnknownPart` in `MessagePart.tsx`.
pub const MIN_SEAT: i32 = 24;
pub const MAX_SEAT: i32 = 160;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UnknownPartProps {
    /// `t("render.unknownPart", { type })`, already localized by the host.
    pub text: String,
    /// Host-computed canvas height in points (36 fine pointer, 44 coarse).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("unknown part needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("unknown part needs a non-empty `{name}`"));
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
        _ => Err(format!("unknown part `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}")),
    }
}

/// Strictly decodes exactly `text` and `seat`: no ids, credentials or extras.
pub fn parse_props(raw: &str) -> Result<UnknownPartProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("unknown part props must be an object".into()),
    };
    let props = UnknownPartProps {
        text: required_non_empty(&value, "text")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("unknown part needs exactly text and seat".into());
    }
    Ok(props)
}

pub struct UnknownPartState {
    pub props: UnknownPartProps,
}

impl UnknownPartState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: UnknownPartProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: UnknownPartProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut UnknownPartState,
    props: UnknownPartProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &UnknownPartState, cx: &mut Cx<UnknownPartState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    // `bg_surface` is opaque in both appearances, so Rune's clear colour
    // derived from the root fill stays opaque. Precomposite the translucent
    // light `border_subtle` over it so no translucent token reaches the canvas.
    let fill = t.bg_surface();
    let border = opaque_over(t.border_subtle(), fill);
    // `text_secondary` reaches AA on light `bg_surface` (6.58:1) while
    // `text_muted` drops to 3.23:1 (tests).
    col()
        .key("unknown-part")
        .test_id("unknown-part")
        .w_full()
        .h_full()
        .px(12.0)
        .py(8.0)
        .radius(t.radius_md())
        .fill(fill)
        .border(1.0, border)
        // The host wrapper carries the localized text in an `sr-only` span;
        // hiding the mirror prevents duplicate announcements.
        .a11y_hidden()
        .child(
            text(state.props.text.clone())
                .key("unknown-part-text")
                .test_id("unknown-part-text")
                .wrap_anywhere()
                .w_full()
                .font(type_::BODY)
                .color(t.text_secondary())
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> UnknownPartState {
    UnknownPartState::from_props(
        parse_props(
            r#"{
                "text": "Unsupported content: custom_part",
                "seat": 36
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_unknown_part() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Unknown Part",
        (390.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "unknown_part_tests.rs"]
mod tests;
