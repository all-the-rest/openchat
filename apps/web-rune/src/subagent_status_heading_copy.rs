//! Static heading of `SubagentStatusPanel` as one Rune island (#165, #261).
//! The React host keeps `<div data-testid="subagent-status-content"
//! class="flex flex-col gap-2">`, the `<h2 class="text-sm font-semibold">`
//! with its localized fallback text, the `role="dialog"` shell in
//! `SubagentStatus.tsx` (`aria-label`, focus-on-open, Escape, outside-click
//! close and the `overflow-y-auto` scroll viewport), all panel state and focus
//! maps (`stopRefs` / `confirmRefs` / `cancelRefs` / `noticeRef` /
//! `pendingFocus`), `stopRun`, spinner, `ErrorBanner` + retry, stale notice,
//! `role="status"` notice, empty state, dynamic rows/buttons and all i18n.
//! Only the `h2` is painted here, inside an `aria-hidden` overlay on a
//! `relative` wrapper inside the host's scrolling content, so the overlay
//! scrolls with the heading and creates no second viewport. When the
//! conservative host estimate exceeds 120 pt, the host keeps the
//! `break-words` DOM copy visible and does not mount the island.
//!
//! Props are strictly `{headingText, seat}`: `headingText` is the
//! host-resolved `t("chat.subagents.heading")` and `seat` is the exact integer
//! from `subagentStatusHeadingCopySeat(headingText)` in
//! `SubagentStatusPanel.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat`
//! here. No job ids, child session ids, titles, statuses or events cross the
//! boundary. The root is `.a11y_hidden()` with no tab stops, so the host `<h2>`
//! remains the sole accessible heading and the dialog's `aria-label` in
//! `SubagentStatus.tsx:86` stays the sole dialog name.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Narrowest 262 pt popover copy column: `SubagentStatus.tsx:89` uses
/// `max-h-[70vh] w-80 max-w-[calc(100vw_-_2rem)] ... border border-subtle
/// bg-elevated p-3`; at a 320 px viewport `w-80` (320 px) is capped by
/// `calc(100vw - 2rem)` = 288 px, minus 2 pt border and 24 pt `p-3` = 262 pt.
pub const CANVAS_WIDTH: f32 = 262.0;
/// Conservative code-point columns for the narrowest 262 pt column: each
/// column gets 14.56 pt ≥ one full-width em of the 14 px `text-sm` heading, so
/// CJK/emoji copy cannot be under-seated. Mirrored by `SubagentStatusPanel.tsx`.
pub const HEADING_COLUMNS: usize = 18;
/// React's `text-sm font-semibold` / `--text-sm--line-height`
/// (14 px, 600, 20 px; `--text-sm--line-height` is `1.25rem` in styles.css).
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const HEADING_LINE: i32 = 20;

/// Host seat bounds in points, mirrored by `SUBAGENT_STATUS_HEADING_COPY_MIN_SEAT`
/// / `MAX_SEAT` and `subagentStatusHeadingCopySeat` in `SubagentStatusPanel.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 120;

/// Minimum WCAG AA contrast for the heading ink on the opaque `bg_elevated` root.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubagentStatusHeadingCopyProps {
    /// Already localized `chat.subagents.heading`, e.g. "Running subagents" /
    /// "Laufende Subagenten".
    pub heading_text: String,
    /// Exact host-computed heading height in points, 20..=120; oversized copy
    /// is kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `subagentStatusHeadingCopySeat(headingText)` in
/// `SubagentStatusPanel.tsx`: 20 pt per `text-sm` line over 18 conservative
/// columns, floored at 20 pt (formula minimum), returning `None` above 120 pt.
pub fn host_seat(heading: &str) -> Option<i32> {
    let lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let required = (HEADING_LINE as usize).saturating_mul(lines);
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
        .ok_or_else(|| format!("subagent status heading copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!(
            "subagent status heading copy needs a non-empty `{name}`"
        ));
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
            "subagent status heading copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<SubagentStatusHeadingCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("subagent status heading copy props must be an object".into()),
    };
    let props = SubagentStatusHeadingCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("subagent status heading copy needs exactly headingText and seat".into());
    }
    Ok(props)
}

pub struct SubagentStatusHeadingCopyState {
    pub props: SubagentStatusHeadingCopyProps,
}

impl SubagentStatusHeadingCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: SubagentStatusHeadingCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SubagentStatusHeadingCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SubagentStatusHeadingCopyState,
    props: SubagentStatusHeadingCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque elevated background matching the host popover's `bg-elevated` (not
/// `bg_app`), so `clear_color()` is never black and the unpainted seat matches
/// the popover. The island paints no border; the popover's `border-subtle` and
/// `rounded-row` stay sole with the host.
pub fn fill(t: &Tokens) -> Color {
    t.bg_elevated()
}

/// `text_primary` clears WCAG AA on `bg_elevated` in both themes
/// (17.83:1 light, 13.45:1 dark).
pub fn heading_ink(t: &Tokens) -> Color {
    t.text_primary()
}

pub fn view(
    state: &SubagentStatusHeadingCopyState,
    cx: &mut Cx<SubagentStatusHeadingCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h2.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat on a wrapper inside its own scrolling content, and
    // `.wrap_anywhere()` handles long localized copy.
    col()
        .key("subagent-status-heading-copy")
        .test_id("subagent-status-heading-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("subagent-status-heading-copy-heading")
                .test_id("subagent-status-heading-copy-heading")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HEADING_FONT)
                .color(heading_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en string and its exact
/// `subagentStatusHeadingCopySeat` result (20 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Running subagents",
    "seat": 20
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SubagentStatusHeadingCopyState {
    SubagentStatusHeadingCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_subagent_status_heading_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Subagent Status Heading Copy",
        (CANVAS_WIDTH, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "subagent_status_heading_copy_tests.rs"]
mod tests;
