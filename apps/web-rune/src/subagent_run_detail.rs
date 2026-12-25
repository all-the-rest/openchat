//! Expanded detail text of `SubagentRunRow` as one Rune island (#165, #261).
//! The React host keeps the `li rounded-card border-subtle bg-surface p-3`, the
//! toggle button (chevron + title, `aria-expanded` / `aria-controls`), the
//! `openchat-subagent-status-badge` island, the duration span, the
//! `div#detailID[data-testid="subagent-run-detail"]` with its `mt-2 flex
//! flex-col gap-2`, the times spans and fallback `p`, the open-thread `Link`,
//! and every localized string via `t()`. The island paints ONLY the times
//! line(s) and the result paragraph inside a `relative` wrapper around those
//! two blocks, over an opaque `bg_surface` canvas sized to
//! `--subagent-run-detail-seat`; the link below the wrapper stays untouched.
//!
//! Props are strictly `{startedText, finishedText, bodyText, seat}`: all three
//! strings are host-resolved (`t("chat.subagents.started"|"finished"|
//! "resultInThread")` with `formatWhen` values), `finishedText` is explicitly
//! `""` while the run is still running, and `seat` is the exact integer from
//! `subagentRunDetailSeat(startedText, finishedText, bodyText)` in
//! `SubagentRunRow.tsx`, mirrored by `MIN_SEAT` / `MAX_SEAT` and `host_seat`
//! here. No ids, events or credentials cross the boundary.
//!
//! The host's times row is a `flex flex-wrap gap-x-4` of two spans; the island
//! paints the non-empty parts as one joined `text-xs` line separated by two
//! spaces (no new UI text), which wraps natively with `.wrap_anywhere()` the
//! same way the host row wraps at narrow widths. The host's visible fallback
//! remains under the opaque canvas for text queries and accessibility; the
//! island root is `.a11y_hidden()` with no focusable nodes and no scroll
//! viewport. Left- and top-aligned (no `center_y()`, wave-6 R2 lesson).

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `subagentRunDetailSeat` in
/// `SubagentRunRow.tsx`.
pub const MIN_SEAT: i32 = 45;
pub const MAX_SEAT: i32 = 320;

/// Conservative character columns for the narrowest 264 pt text column
/// (320 px viewport − 32 pt transcript `px-4` − 24 pt `li p-3`), mirrored by
/// `SubagentRunRow.tsx`: 264 / ~8.8 pt per glyph at 13 px `text-xs` = 30, and
/// 264 / ~9.4 pt per glyph at 14 px `text-sm` = 28 (DejaVu-cautious, ≤30/≤28).
pub const TIMES_COLUMNS: usize = 30;
pub const BODY_COLUMNS: usize = 28;

/// React's `text-xs` / `--text-xs--line-height` (13 px / 17 px, 400) and
/// `text-sm` / `--text-sm--line-height` (14 px / 20 px, 400).
pub const TIMES_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host `gap-2` between the times row and the result paragraph; the overlay
/// covers both blocks including this gap.
pub const GAP: f32 = 8.0;
const TIMES_LINE: i32 = 17;
const BODY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for both inks on the opaque `bg_surface` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

/// Separator mirroring the host's `gap-x-4` between the started and finished
/// spans without introducing any localized text.
const TIMES_JOIN: &str = "  ";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubagentRunDetailProps {
    /// Host-localized `chat.subagents.started`, e.g. "Started: Dec 26, 2025, 12:53 PM".
    pub started_text: String,
    /// Host-localized `chat.subagents.finished`, or `""` while running.
    pub finished_text: String,
    /// Host-localized `chat.subagents.resultInThread`.
    pub body_text: String,
    /// Exact host-computed canvas height in points, 45..=320.
    pub seat: i32,
}

/// Exact mirror of `subagentRunDetailSeat` in `SubagentRunRow.tsx`: 17 pt per
/// joined `text-xs` times line over 30 conservative columns, 8 pt `gap-2`,
/// 20 pt per `text-sm` body line over 28 conservative columns, clamped to
/// 45..=320 pt.
pub fn host_seat(started: &str, finished: &str, body: &str) -> i32 {
    let times = join_times(started, finished);
    let times_lines = times.chars().count().div_ceil(TIMES_COLUMNS).max(1) as i32;
    let body_lines = body.chars().count().div_ceil(BODY_COLUMNS).max(1) as i32;
    (TIMES_LINE * times_lines + GAP as i32 + BODY_LINE * body_lines).clamp(MIN_SEAT, MAX_SEAT)
}

/// Joins the host's non-empty times spans with two spaces (the visual gap
/// between the `gap-x-4` spans), or returns `started` alone while running.
pub fn join_times(started: &str, finished: &str) -> String {
    if finished.is_empty() {
        started.to_owned()
    } else {
        format!("{started}{TIMES_JOIN}{finished}")
    }
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("subagent run detail needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("subagent run detail needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn optional_text(value: &Value, name: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| format!("subagent run detail needs a string `{name}`"))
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
            "subagent run detail `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `startedText`, `finishedText`, `bodyText` and
/// `seat`, rejecting extra fields. `finishedText` is the only optional string
/// (empty while running); missing or non-string is still rejected.
pub fn parse_props(raw: &str) -> Result<SubagentRunDetailProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("subagent run detail props must be an object".into()),
    };
    let props = SubagentRunDetailProps {
        started_text: required_non_empty(&value, "startedText")?,
        finished_text: optional_text(&value, "finishedText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err(
            "subagent run detail needs exactly startedText, finishedText, bodyText and seat".into(),
        );
    }
    Ok(props)
}

pub struct SubagentRunDetailState {
    pub props: SubagentRunDetailProps,
}

impl SubagentRunDetailState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: SubagentRunDetailProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SubagentRunDetailProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SubagentRunDetailState,
    props: SubagentRunDetailProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card background (`bg-surface` in both appearances), matching the
/// `li` behind the host times row and result paragraph.
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Opaque AA-safe times ink derived from `text_muted`, darkened toward
/// `text_primary` where the raw muted token falls below 4.5:1 on `bg_surface`
/// (standing-rule-text pattern; 3.23:1 light, 4.48:1 dark before mixing).
pub fn times_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

/// Opaque result-paragraph ink, matching the host's `text-secondary` (AA in
/// both themes with no darkening).
pub fn body_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

pub fn view(state: &SubagentRunDetailState, cx: &mut Cx<SubagentRunDetailState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so the opaque `bg_surface` is used
    // directly. No scroll viewport: the host sizes the seat from the wrapped
    // line count, so every line fits inside the canvas with no tab stops
    // inside `aria-hidden`. No `center_y()` (wave-6 R2): the column stays
    // top- and left-aligned so the island tracks the host times row and `<p>`.
    col()
        .key("subagent-run-detail")
        .test_id("subagent-run-detail")
        .w_full()
        .h_full()
        .gap(GAP)
        .fill(fill(&t))
        // The host spans / p are the sole accessible representation; hiding
        // the mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(join_times(&p.started_text, &p.finished_text))
                .key("subagent-run-detail-times")
                .test_id("subagent-run-detail-times")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(TIMES_FONT)
                .color(times_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.body_text.clone())
                .key("subagent-run-detail-body")
                .test_id("subagent-run-detail-body")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(body_ink(&t))
                .a11y_hidden(),
        )
}

/// Preview uses the real en locale strings for a finished run and its exact
/// `subagentRunDetailSeat` result.
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "startedText": "Started: Dec 26, 2025, 12:53 PM",
    "finishedText": "Finished: Dec 26, 2025, 12:55 PM",
    "bodyText": "The result and replies stay in the subagent's conversation — open the thread to read them.",
    "seat": 139
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SubagentRunDetailState {
    SubagentRunDetailState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_subagent_run_detail() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Subagent Run Detail",
        (264.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "subagent_run_detail_tests.rs"]
mod tests;
