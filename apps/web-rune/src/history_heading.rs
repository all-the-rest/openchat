//! One sidebar Pinned/Recent heading label and chevron as a Rune island
//! (#165, #261). The React host keeps `<section>`, `<h2>`, the `<button>` with
//! its `data-testid`, `aria-expanded`, `aria-controls` and click handler, the
//! `<ul>` list and the coarse-pointer seat; all i18n label text arrives as a
//! plain string from React.
//!
//! The island is purely visual (`.a11y_hidden()`): the host button's
//! `aria-label` is the sole accessible name, so existing a11y and e2e queries
//! stay intact. There are no interactive nodes or tab stops here. The host sets
//! `--history-heading-seat` (35 pt fine pointer, 44 pt coarse pointer) and
//! passes the same integer as `seat` so the contract is checked strictly and
//! can be previewed natively.

use std::f32::consts::FRAC_PI_2;

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, El, row, text};

use crate::theme::{Tokens, opaque_over};

/// React's `text-sm font-medium` heading (0.875rem = 14 px, weight 500) and
/// the smaller decorative chevron glyph.
pub const LABEL_FONT: TextStyle = TextStyle::new(14.0, 500.0);
pub const CHEVRON_FONT: TextStyle = TextStyle::new(12.0, 500.0);

/// Host seat bounds; mirrored by `HistoryHeadingLabel` in `SessionHistory.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 80;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HistoryHeadingProps {
    pub label: String,
    pub collapsed: bool,
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("history heading needs a string `{name}`"))?;
    if text.is_empty() {
        return Err(format!("history heading needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn bool_prop(value: &Value, name: &str) -> Result<bool, String> {
    value
        .get(name)
        .and_then(Value::as_bool)
        .ok_or_else(|| format!("history heading needs a boolean `{name}`"))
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
        _ => Err(format!("history heading `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}")),
    }
}

pub fn parse_props(raw: &str) -> Result<HistoryHeadingProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    if !matches!(value, Value::Object(_)) {
        return Err("history heading props must be an object".into());
    }
    Ok(HistoryHeadingProps {
        label: required_non_empty(&value, "label")?,
        collapsed: bool_prop(&value, "collapsed")?,
        seat: seat(&value)?,
    })
}

pub struct HistoryHeadingState {
    pub props: HistoryHeadingProps,
}

impl HistoryHeadingState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: HistoryHeadingProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: HistoryHeadingProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut HistoryHeadingState,
    props: HistoryHeadingProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// The down-pointing chevron turns a quarter turn counter-clockwise when the
/// section is collapsed, matching React's `-rotate-90`.
pub fn chevron_rotation(collapsed: bool) -> f32 {
    if collapsed {
        -FRAC_PI_2
    } else {
        0.0
    }
}

pub fn view(state: &HistoryHeadingState, cx: &mut Cx<HistoryHeadingState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so the translucent light `bg-hover`
    // must be precomposited over the opaque `bg_app` base before `.hover_fill`.
    let fill = t.bg_app();
    let hover_fill = opaque_over(t.bg_hover(), fill);
    // `text_secondary` reaches AA on `bg_app` and on the composited hover tint
    // in both appearances; `text_muted` is 2.81:1 on the light tint (tests).
    row()
        .key("history-heading")
        .test_id("history-heading")
        .w_full()
        .h_full()
        .center_y()
        .gap(4.0)
        .px(8.0)
        .radius(t.radius_sm())
        .fill(fill)
        .hover_fill(hover_fill)
        // The host button's `aria-label` is the sole accessible name; hiding
        // the whole mirror also removes every potential focusable node.
        .a11y_hidden()
        .child(
            text("▾")
                .key("history-heading-chevron")
                .font(CHEVRON_FONT)
                .color(t.text_secondary())
                .rotate(chevron_rotation(p.collapsed))
                .a11y_hidden(),
        )
        .child(
            text(p.label.clone())
                .key("history-heading-label")
                .test_id("history-heading-label")
                .truncate()
                .grow(1.0)
                .min_w(0.0)
                .font(LABEL_FONT)
                .color(t.text_secondary())
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> HistoryHeadingState {
    HistoryHeadingState::from_props(
        parse_props(
            r#"{
                "label": "Pinned",
                "collapsed": false,
                "seat": 35
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_history_heading() {
    rune::run(rune::AppSpec::new(
        "OpenChat History Heading",
        (390.0, 35.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "history_heading_tests.rs"]
mod tests;
