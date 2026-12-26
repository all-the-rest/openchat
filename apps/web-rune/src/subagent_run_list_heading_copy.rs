//! Uppercased section heading of `SubagentRunList` as one Rune island
//! (#165, #261). The React host keeps `<section data-testid="subagent-runs"
//! aria-labelledby={headingID} class="flex flex-col gap-2">`, the `useId()`
//! `headingID` on the host `<h3>` (the sole accessible label target),
//! `selectSubagentRuns(jobs, sessions, sessionID)` filtering, the
//! `runs.length === 0` early return, the dynamic `SubagentRunRow` list,
//! `SubagentStatus` / `Transcript` integration and all i18n. Only the `h3` is
//! painted here, inside an `aria-hidden` overlay that covers that block alone
//! and stops strictly before the 8 pt `gap-2` and the run-row `<ul>`. When the
//! conservative host estimate exceeds 120 pt, the host keeps the `break-words`
//! DOM copy visible and does not mount the island.
//!
//! Props are strictly `{headingText, seat}`: `headingText` is the
//! host-localized, host-uppercased `t("chat.subagents.sectionLabel")` (mirroring
//! the host h3's CSS `uppercase` transform exactly as `ShortcutsHelp.tsx:129`
//! does for `shortcuts-help-group`), and `seat` is the exact integer from
//! `subagentRunListHeadingCopySeat(headingText)` in `SubagentRunList.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No job ids, titles,
//! durations, session ids or events cross the boundary. The root is
//! `.a11y_hidden()` with no tab stops, so the host `<h3>` remains the sole
//! accessible heading and `aria-labelledby` target.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Narrowest 288 pt transcript column: `Transcript.tsx:231`
/// `mx-auto flex w-full max-w-[768px] flex-col gap-6 px-4` at a 320 px viewport
/// (below `lg` the 320 px session rail is not mounted; at 1024 px with the rail
/// open the transcript is 1024 − 320 − 32 = 672 pt, wider).
pub const CANVAS_WIDTH: f32 = 288.0;
/// Conservative code-point columns for the narrowest 288 pt column. Each
/// column gets 13.09 pt ≥ one full-width em of the 13 px `text-xs` heading, so
/// CJK/emoji copy cannot be under-seated. Mirrored by `SubagentRunList.tsx`.
pub const HEADING_COLUMNS: usize = 22;
/// React's `text-xs font-semibold uppercase` / `--text-xs--line-height`
/// (13 px, 600, 17 px; `--text-xs--line-height` is `1.0625rem` in styles.css).
pub const HEADING_FONT: TextStyle = TextStyle::new(13.0, 600.0).lh(17.0);
pub const HEADING_LINE: i32 = 17;

/// Host seat bounds in points, mirrored by `SUBAGENT_RUN_LIST_HEADING_COPY_MIN_SEAT`
/// / `MAX_SEAT` and `subagentRunListHeadingCopySeat` in `SubagentRunList.tsx`.
pub const MIN_SEAT: i32 = 17;
pub const MAX_SEAT: i32 = 120;

/// Minimum WCAG AA contrast for the heading ink in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubagentRunListHeadingCopyProps {
    /// Host-localized, host-uppercased `chat.subagents.sectionLabel`,
    /// e.g. "SUBAGENT RUNS" / "SUBAGENTEN-LÄUFE".
    pub heading_text: String,
    /// Exact host-computed heading height in points, 17..=120; oversized copy
    /// is kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `subagentRunListHeadingCopySeat(headingText)` in
/// `SubagentRunList.tsx`: 17 pt per `text-xs` line over 22 conservative
/// columns, floored at 17 pt (formula minimum), returning `None` above 120 pt.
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
        .ok_or_else(|| format!("subagent run list heading copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!(
            "subagent run list heading copy needs a non-empty `{name}`"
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
            "subagent run list heading copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<SubagentRunListHeadingCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("subagent run list heading copy props must be an object".into()),
    };
    let props = SubagentRunListHeadingCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("subagent run list heading copy needs exactly headingText and seat".into());
    }
    Ok(props)
}

pub struct SubagentRunListHeadingCopyState {
    pub props: SubagentRunListHeadingCopyProps,
}

impl SubagentRunListHeadingCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: SubagentRunListHeadingCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SubagentRunListHeadingCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SubagentRunListHeadingCopyState,
    props: SubagentRunListHeadingCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque app background matching the host `bg-app`; the island paints no
/// border, so the surrounding React frame stays sole.
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_app` (3.15:1 light, 4.85:1 dark). Mirrors
/// `memory_settings_copy.rs` / `agents_browser_default_hint_copy.rs`.
pub fn heading_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &SubagentRunListHeadingCopyState,
    cx: &mut Cx<SubagentRunListHeadingCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h3.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("subagent-run-list-heading-copy")
        .test_id("subagent-run-list-heading-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("subagent-run-list-heading-copy-heading")
                .test_id("subagent-run-list-heading-copy-heading")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HEADING_FONT)
                .color(heading_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en uppercased string and its exact
/// `subagentRunListHeadingCopySeat` result (17 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "SUBAGENT RUNS",
    "seat": 17
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SubagentRunListHeadingCopyState {
    SubagentRunListHeadingCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_subagent_run_list_heading_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Subagent Run List Heading Copy",
        (CANVAS_WIDTH, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "subagent_run_list_heading_copy_tests.rs"]
mod tests;
