//! Standalone `mt-1 text-sm text-muted` activity description of `TasksPage` on
//! `/tasks` as one Rune island (#165, #261). The React host keeps the poll
//! interval / `load` / `readyRef` / `stale`, `ErrorBanner`, `DiagnosticsLink`,
//! retry button, the Wave-14 `tasks-server-note-copy` island, `ScheduleList`,
//! the `<section aria-labelledby="tasks-activity-heading"
//! data-testid="tasks-activity-section">` frame with its `<h2
//! id="tasks-activity-heading">`, dynamic `ActivityList` and all i18n. Only the
//! static description `<p>` is painted here, inside an `aria-hidden` overlay
//! covering that paragraph alone; the 4 pt `mt-1` above and 8 pt `mt-2` below
//! keep the overlay strictly clear of the host `<h2>` and `ActivityList` rows
//! and controls. When the conservative host estimate exceeds 160 pt, the host
//! keeps the `break-words` DOM copy visible and does not mount the island rather
//! than clipping it.
//!
//! Props are strictly `{descriptionText, seat}`: `descriptionText` is
//! host-resolved via `t("tasks.activity.description")`, and `seat` is the exact
//! integer from `tasksActivityDescriptionCopySeat(descriptionText)` in
//! `TasksPage.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No
//! job ids, sessions, schedules, callbacks or events cross the boundary. The
//! root is `.a11y_hidden()` with no tab stops, so the host `<p>` remains the
//! sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by
/// `tasksActivityDescriptionCopySeat` in `TasksPage.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 160;

/// Conservative code-point columns for the narrowest 288 pt tasks column
/// (320 px viewport − 32 pt `TasksPage` `px-4`). Mirrored by `TasksPage.tsx`.
/// At 20 columns each gets 14.40 pt/col, wider than one full-width 14 px glyph
/// advance (`text-sm`), so CJK and emoji copy cannot be under-seated. ZWJ emoji
/// sequences count their component code points separately, erring toward a
/// taller seat.
pub const DESCRIPTION_COLUMNS: usize = 20;

/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const DESCRIPTION_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
pub const DESCRIPTION_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the muted ink on `bg_app`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TasksActivityDescriptionCopyProps {
    /// Already localized `tasks.activity.description`.
    pub description_text: String,
    /// Exact host-computed copy height in points, 20..=160; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `tasksActivityDescriptionCopySeat(descriptionText)` in
/// `TasksPage.tsx`: 20 pt per `text-sm` line over 20 conservative columns.
/// Return `None` when the uncapped height exceeds 160 pt so the host can keep
/// the `break-words` DOM description visible and omit the canvas; otherwise
/// return the required height, floored at 20 pt (the formula minimum).
pub fn host_seat(description: &str) -> Option<i32> {
    let lines = description.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1);
    let required = DESCRIPTION_LINE as usize * lines;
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
        .ok_or_else(|| format!("tasks activity description copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("tasks activity description copy needs a non-empty `{name}`"));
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
            "tasks activity description copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `descriptionText` and `seat`, rejecting missing or
/// extra fields.
pub fn parse_props(raw: &str) -> Result<TasksActivityDescriptionCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("tasks activity description copy props must be an object".into()),
    };
    let props = TasksActivityDescriptionCopyProps {
        description_text: required_non_empty(&value, "descriptionText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err(
            "tasks activity description copy needs exactly descriptionText and seat".into(),
        );
    }
    Ok(props)
}

pub struct TasksActivityDescriptionCopyState {
    pub props: TasksActivityDescriptionCopyProps,
}

impl TasksActivityDescriptionCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: TasksActivityDescriptionCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: TasksActivityDescriptionCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut TasksActivityDescriptionCopyState,
    props: TasksActivityDescriptionCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque app background matching the host `bg_app`; the island paints no
/// border, so the surrounding React section stays sole.
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_app` (3.15:1 light). Mirrors
/// `data_settings_note_copy.rs` / `agents_browser_default_hint_copy.rs`.
pub fn description_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &TasksActivityDescriptionCopyState,
    cx: &mut Cx<TasksActivityDescriptionCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host `<p>`.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("tasks-activity-description-copy")
        .test_id("tasks-activity-description-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.description_text.clone())
                .key("tasks-activity-description-copy-text")
                .test_id("tasks-activity-description-copy-text")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(DESCRIPTION_FONT)
                .color(description_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale string and its exact
/// `tasksActivityDescriptionCopySeat` result (60 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "descriptionText": "Background tasks of this workspace, grouped by state.",
    "seat": 60
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> TasksActivityDescriptionCopyState {
    TasksActivityDescriptionCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_tasks_activity_description_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Tasks Activity Description Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "tasks_activity_description_copy_tests.rs"]
mod tests;
