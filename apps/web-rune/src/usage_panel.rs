//! Visual rows and context-fill bar of the open `UsagePanel` popover (#165, #261).
//! The host keeps every behaviour (trigger, open/close, outside-click/Escape and
//! focus restore, `role="dialog"`, all i18n and `Intl.NumberFormat` formatting,
//! `<dl>` semantics/testids, `role="progressbar"` aria values, not-reported `<p>`);
//! the island mounts only in the reported branch and paints host-formatted strings.
//!
//! Rune derives the canvas clear colour from the root fill, so the root uses
//! opaque `bg_elevated` and the translucent light `bg-hover` track is
//! precomposited with `crate::theme::opaque_over`. Props are strictly ten plain
//! fields; `seat` mirrors `usagePanelSeat(hasCached, hasFill)` in `UsagePanel.tsx`.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, el, row, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds; mirrored by `usagePanelSeat` in `UsagePanel.tsx`.
pub const MIN_SEAT: i32 = 92;
pub const MAX_SEAT: i32 = 134;
/// Sentinel for "no fill bar"; a present bar is `0..=1000` (permille).
pub const NO_FILL: i32 = -1;
pub const MAX_PERMILLE: i32 = 1000;

/// React's `w-64` (256 pt), `p-3` (12 pt) and `border` (1 pt). The island
/// overlays the panel's padding box, so its inner content box is the panel's
/// content box (230 pt), matching the host `<dl>` width.
pub const PANEL_WIDTH: f32 = 256.0;
pub const PANEL_BORDER: f32 = 1.0;
pub const PANEL_PAD: f32 = 12.0;
pub const CANVAS_WIDTH: f32 = PANEL_WIDTH - 2.0 * PANEL_BORDER;
pub const CONTENT_WIDTH: f32 = CANVAS_WIDTH - 2.0 * PANEL_PAD;

/// React's `text-sm` / `text-sm--line-height` (14 px / 20 px, 400).
pub const ROW_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
/// `text-sm` line height and `gap-y-1`, `gap-x-3`, `mt-3`, `h-1.5`.
pub const ROW_HEIGHT: f32 = 20.0;
pub const ROW_GAP: f32 = 4.0;
pub const COLUMN_GAP: f32 = 12.0;
pub const FILL_GAP: f32 = 12.0;
pub const FILL_HEIGHT: f32 = 6.0;

/// Minimum WCAG AA contrast for both label and value inks in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UsagePanelProps {
    pub input_label: String,
    pub input_value: String,
    pub output_label: String,
    pub output_value: String,
    /// Both cached fields are empty when the host omits the cached row.
    pub cached_label: String,
    pub cached_value: String,
    pub limit_label: String,
    pub limit_text: String,
    /// `-1` when no bar, else `0..=1000` from the host's existing `fill.ratio`.
    pub fill_permille: i32,
    pub seat: i32,
}

/// Exact host seat formula, mirroring `usagePanelSeat` in `UsagePanel.tsx`.
pub const fn expected_seat(has_cached: bool, has_fill: bool) -> i32 {
    let rows = if has_cached { 4 } else { 3 };
    let rows_height = 2 * PANEL_PAD as i32
        + rows * ROW_HEIGHT as i32
        + (rows - 1) * ROW_GAP as i32;
    rows_height + if has_fill { (FILL_GAP + FILL_HEIGHT) as i32 } else { 0 }
}

fn string_field(value: &Value, name: &str) -> Result<String, String> {
    value.get(name).and_then(Value::as_str).map(str::to_owned)
        .ok_or_else(|| format!("usage panel needs a string `{name}`"))
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = string_field(value, name)?;
    if text.trim().is_empty() {
        return Err(format!("usage panel needs a non-empty `{name}`"));
    }
    Ok(text)
}

fn integer_field(value: &Value, name: &str, min: i32, max: i32) -> Result<i32, String> {
    match value.get(name).and_then(Value::as_f64) {
        Some(n) if n.is_finite() && n.fract() == 0.0 && (min as f64..=max as f64).contains(&n) => Ok(n as i32),
        _ => Err(format!("usage panel `{name}` must be an integer in {min}..={max}")),
    }
}

/// Strictly decodes exactly the ten host props, rejecting extra fields,
/// out-of-range `fillPermille`, half-empty cached rows and mismatched seats.
pub fn parse_props(raw: &str) -> Result<UsagePanelProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("usage panel props must be an object".into()),
    };
    let props = UsagePanelProps {
        input_label: required_non_empty(&value, "inputLabel")?,
        input_value: required_non_empty(&value, "inputValue")?,
        output_label: required_non_empty(&value, "outputLabel")?,
        output_value: required_non_empty(&value, "outputValue")?,
        cached_label: string_field(&value, "cachedLabel")?,
        cached_value: string_field(&value, "cachedValue")?,
        limit_label: required_non_empty(&value, "limitLabel")?,
        limit_text: required_non_empty(&value, "limitText")?,
        fill_permille: integer_field(&value, "fillPermille", NO_FILL, MAX_PERMILLE)?,
        seat: integer_field(&value, "seat", MIN_SEAT, MAX_SEAT)?,
    };
    if fields.len() != 10 {
        return Err("usage panel needs exactly ten props".into());
    }
    let has_cached = !props.cached_label.is_empty();
    if has_cached != !props.cached_value.is_empty()
        || (has_cached && (props.cached_label.trim().is_empty() || props.cached_value.trim().is_empty()))
    {
        return Err("usage panel cachedLabel and cachedValue must both be empty or both non-empty".into());
    }
    let expected = expected_seat(has_cached, props.fill_permille >= 0);
    if props.seat != expected {
        return Err(format!("usage panel `seat` must match the row and fill layout ({expected})"));
    }
    Ok(props)
}

pub struct UsagePanelState {
    pub props: UsagePanelProps,
}

impl UsagePanelState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: UsagePanelProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: UsagePanelProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut UsagePanelState, props: UsagePanelProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque `bg_elevated` root, matching React's popover background.
pub fn panel_fill(t: &Tokens) -> Color {
    t.bg_elevated()
}

/// Opaque `bg-hover` over `bg_elevated` for the fill track.
pub fn track_fill(t: &Tokens) -> Color {
    opaque_over(t.bg_hover(), panel_fill(t))
}

/// `text_secondary` label ink, AA on `bg_elevated` in both themes (`text_muted` is not).
pub fn label_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

/// Ink for the context-limit value only: React paints the "Not reported"
/// placeholder in `text-muted`; Rune uses AA-safe `text_secondary` for that
/// placeholder without adding a prop to distinguish it. Numeric values (and
/// every other row) stay `text_primary`.
pub fn value_ink(t: &Tokens, limit_text: &str) -> Color {
    if limit_text == crate::t!("usage.notReportedShort") {
        t.text_secondary()
    } else {
        t.text_primary()
    }
}

fn usage_row(key: &str, label: String, value: String, label_color: Color, value_color: Color) -> El {
    row()
        .key(key)
        .w_full()
        .h(ROW_HEIGHT)
        .gap(COLUMN_GAP)
        .justify_between()
        .items_center()
        .a11y_hidden()
        .child(
            text(label)
                .key(format!("{key}-label"))
                .min_w(0.0)
                .truncate()
                .font(ROW_FONT)
                .color(label_color)
                .a11y_hidden(),
        )
        .child(
            text(value)
                .key(format!("{key}-value"))
                .align(Align::End)
                .shrink_by(0.0)
                .font(ROW_FONT)
                .color(value_color)
                .a11y_hidden(),
        )
}

fn fill_bar(t: &Tokens, permille: i32) -> El {
    let mut track = row()
        .key("usage-panel-fill-track")
        .w_full()
        .h(FILL_HEIGHT)
        .mt(FILL_GAP)
        .radius(t.radius_full())
        .clip_rounded(t.radius_full())
        .fill(track_fill(t))
        .a11y_hidden()
        .child(
            el()
                .key("usage-panel-fill-bar")
                .h_full()
                .min_w(0.0)
                .grow(permille as f32)
                .fill(t.accent())
                .a11y_hidden(),
        );
    let rest = MAX_PERMILLE - permille;
    if rest > 0 {
        track = track.child(
            el()
                .key("usage-panel-fill-rest")
                .h_full()
                .min_w(0.0)
                .grow(rest as f32)
                .a11y_hidden(),
        );
    }
    track
}

pub fn view(state: &UsagePanelState, cx: &mut Cx<UsagePanelState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let label_color = label_ink(&t);
    let value_color = t.text_primary();
    let limit_value_color = value_ink(&t, &p.limit_text);
    let mut rows = col()
        .key("usage-panel-rows")
        .w_full()
        .gap(ROW_GAP)
        .a11y_hidden()
        .child(usage_row(
            "usage-panel-row-input",
            p.input_label.clone(),
            p.input_value.clone(),
            label_color,
            value_color,
        ))
        .child(usage_row(
            "usage-panel-row-output",
            p.output_label.clone(),
            p.output_value.clone(),
            label_color,
            value_color,
        ));
    if !p.cached_label.is_empty() {
        rows = rows.child(usage_row(
            "usage-panel-row-cached",
            p.cached_label.clone(),
            p.cached_value.clone(),
            label_color,
            value_color,
        ));
    }
    rows = rows.child(usage_row(
        "usage-panel-row-limit",
        p.limit_label.clone(),
        p.limit_text.clone(),
        label_color,
        limit_value_color,
    ));

    let mut root = col()
        .key("usage-panel-island")
        .test_id("usage-panel-island")
        .w_full()
        .h_full()
        .px(PANEL_PAD)
        .py(PANEL_PAD)
        .radius(t.radius_sm())
        .fill(panel_fill(&t))
        .a11y_hidden()
        .child(rows);
    if p.fill_permille >= 0 {
        root = root.child(fill_bar(&t, p.fill_permille));
    }
    root
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> UsagePanelState {
    UsagePanelState::from_props(
        parse_props(
            r#"{
                "inputLabel": "Input",
                "inputValue": "1,200",
                "outputLabel": "Output",
                "outputValue": "333",
                "cachedLabel": "Cached",
                "cachedValue": "500",
                "limitLabel": "Context limit",
                "limitText": "128,000",
                "fillPermille": 13,
                "seat": 134
            }"#,
        )
        .expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_usage_panel() {
    let p = &demo_state().props;
    rune::run(rune::AppSpec::new(
        "OpenChat Usage Panel",
        (CANVAS_WIDTH, p.seat as f32),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "usage_panel_tests.rs"]
mod tests;
