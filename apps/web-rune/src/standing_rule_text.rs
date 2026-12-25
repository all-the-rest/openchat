//! The visual text of `StandingRuleText` as one Rune island (#165, #261). The
//! React host keeps `standingRuleMessage(request)`, `t(...)` resolution, the
//! `<span id data-testid className="block break-words text-xs text-muted">`
//! semantics and its visible text content as a fallback / accessible mirror
//! under the opaque canvas. The island paints only the resolved localized text
//! so existing text queries and `aria-describedby` stay on the host element,
//! with no duplicated accessible text and no interactive nodes or tab stops.
//!
//! Rune derives the canvas clear colour from the root fill and clears unpainted
//! seats to opaque black, so the opaque `bg_surface` card background is used
//! directly. Props are strictly `{text, seat}`: no ids, events, labels or
//! credentials cross the boundary. The host computes the exact integer `seat`
//! from the wrapped line count of `text`
//! (`standingRuleSeat(text)` in `StandingRuleText.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` here), 20..=320 pt. There is no scroll viewport
//! inside `aria-hidden`; `.wrap_anywhere()` keeps long resources on the card.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, Color, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `standingRuleSeat` in
/// `StandingRuleText.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 320;

/// React's `text-xs` / `text-xs-line` (12 px / 16 px, 400).
pub const TEXT_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(16.0);

/// Minimum WCAG AA contrast for the 12 px text on the card background.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StandingRuleTextProps {
    /// `t(message.key, message.values)` or `t("approvals.standingRuleNote")`,
    /// already server-localized; never empty.
    pub text: String,
    /// Exact host-computed canvas height in points, 20..=320.
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("standing rule text needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("standing rule text needs a non-empty `{name}`"));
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
            "standing rule text `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `text` and `seat`, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<StandingRuleTextProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("standing rule text props must be an object".into()),
    };
    let props = StandingRuleTextProps {
        text: required_non_empty(&value, "text")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("standing rule text needs exactly text and seat".into());
    }
    Ok(props)
}

pub struct StandingRuleTextState {
    pub props: StandingRuleTextProps,
}

impl StandingRuleTextState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: StandingRuleTextProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: StandingRuleTextProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut StandingRuleTextState,
    props: StandingRuleTextProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card background (`bg-surface` in both appearances), matching the
/// approval / permission card behind the host span.
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when the raw muted token falls below 4.5:1 on `bg_surface` (3.23:1 light,
/// 4.48:1 dark). Mixing 60% muted over primary keeps the muted hierarchy while
/// reaching AA in both themes.
pub fn text_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(state: &StandingRuleTextState, cx: &mut Cx<StandingRuleTextState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let background = fill(&t);
    let ink = text_ink(&t);
    // No scroll viewport: the host sizes the seat from the wrapped line count,
    // so every line fits inside the canvas; a pointer-only scroll region inside
    // `aria-hidden` would make wrapped lines unreachable.

    col()
        .key("standing-rule-text")
        .test_id("standing-rule-text")
        .w_full()
        .h_full()
        .fill(background)
        // The host span is the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.text.clone())
                .key("standing-rule-text-message")
                .test_id("standing-rule-text-message")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .font(TEXT_FONT)
                .color(ink)
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> StandingRuleTextState {
    StandingRuleTextState::from_props(
        parse_props(
            r#"{
                "text": "Always allow: bash on notes.md",
                "seat": 36
            }"#,
        )
        .expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_standing_rule_text() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Standing Rule Text",
        (260.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "standing_rule_text_tests.rs"]
mod tests;
