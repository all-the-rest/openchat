//! Per-row display text of `ScheduleList` as one Rune island (#165, #261).
//! The React host keeps every interactive element: the Pause/Resume and Delete
//! buttons, the delete-confirm note and focus settle (`actionRefs`,
//! `deleteRefs`, `deleteConfirmRefs`, `deleteCancelRefs`, `noticeRef`), the
//! session `<Link>`, the expandable `ScheduleRunHistory` toggle and run links,
//! all `data-testid`s, i18n and `Intl` date formatting. Only the row's
//! non-interactive text block — title, status badge, prompt, meta/timing lines,
//! optional error and kept-error note, and the no-session note — is painted
//! here, inside an `aria-hidden` overlay that covers that block alone.
//!
//! Props are strictly eight plain fields resolved by the host:
//! `{titleText, statusText, promptText, metaLines, errorText, errorKeptText,
//! noSessionText, seat}`. `titleText` is arbitrary-length user data (empty
//! allowed); all other strings are host-localized / host-formatted. `seat` is
//! the exact integer from `scheduleRowCopySeat(...)` in `ScheduleList.tsx`,
//! mirrored by `host_seat` here. No ids, events, session ids or credentials
//! cross the boundary. The root is `.a11y_hidden()` with no tab stops, so the
//! host fallback spans remain the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, row, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `ScheduleList.tsx`.
pub const MIN_SEAT: i32 = 60;
pub const MAX_SEAT: i32 = 480;

/// Conservative DejaVu-cautious character columns for the narrowest 262 pt row
/// text column (320 px viewport − 32 pt page `px-4` − 2 pt `li` border − 24 pt
/// `p-3`). Mirrored by `ScheduleList.tsx`.
pub const TITLE_COLUMNS: usize = 23; // full-width wrapped title, 14 px medium
pub const TITLE_FIRST_COLUMNS: usize = 15; // beside the status badge + gap-2
pub const PROMPT_COLUMNS: usize = 26; // 14 px regular
/// One meta span has at most 262 - 16 = 246 pt after budgeting one `gap-x-4`;
/// one full 13 px em per character gives floor(246 / 13) = 18 columns.
pub const META_COLUMNS: usize = 18;

/// React's `text-sm` / `--text-sm--line-height` (14 px, 20 px) and `text-xs` /
/// `--text-xs--line-height` (13 px, 17 px); `badge-sm` is 12/400/18 pt.
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 500.0).lh(20.0);
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
pub const META_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);
pub const BADGE_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(18.0);

/// Host `mt-1` gap, line heights, `gap-x-4`, and `badge-sm` geometry
/// (`--size-selector` = 0.25 rem → 20 pt height, `--radius-selector` = 1 rem).
pub const GAP: f32 = 4.0;
pub const HEADER_LINE: i32 = 20;
pub const PROMPT_LINE: i32 = 20;
pub const META_LINE: i32 = 17;
pub const META_GAP: f32 = 16.0;
pub const HEADER_GAP: f32 = 8.0;
pub const BADGE_HEIGHT: f32 = 20.0;
pub const BADGE_PAD_X: f32 = 6.0;
pub const BADGE_RADIUS: f32 = 16.0;
pub const BADGE_BORDER: f32 = 1.0;

/// Minimum WCAG AA contrast for the small meta ink in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ScheduleRowCopyProps {
    /// `schedule.title` — arbitrary-length user data (may be empty).
    pub title_text: String,
    /// Host-localized `tasks.status.*` badge text.
    pub status_text: String,
    /// Host-localized `tasks.schedules.prompt` line.
    pub prompt_text: String,
    /// Host-localized timing/meta spans in host DOM order.
    pub meta_lines: Vec<String>,
    /// Host-localized `tasks.schedules.error` line, when `lastError` is set.
    pub error_text: Option<String>,
    /// Host-localized `tasks.schedules.errorKept`, when `lastError` is set.
    pub error_kept_text: Option<String>,
    /// Host-localized `tasks.schedules.noSession`, when `sessionID` is absent.
    pub no_session_text: Option<String>,
    /// Host-computed text-block height in points, 60..=480. If pathological
    /// copy exceeds the cap, the host's normal-flow min-height still grows the
    /// row and keeps following controls below it; only the painted canvas ends
    /// at the cap.
    pub seat: i32,
}

/// Exact mirror of `scheduleRowCopySeat(...)` in `ScheduleList.tsx`.
pub fn host_seat(p: &ScheduleRowCopyProps) -> i32 {
    let title_chars = p.title_text.chars().count();
    let wide_lines = title_chars.div_ceil(TITLE_COLUMNS).max(1);
    let first_lines = title_chars.div_ceil(TITLE_FIRST_COLUMNS).max(1);
    // With `flex-wrap`, a long title's hypothetical main size pushes the badge
    // onto its own line; a short title shares the first line with the badge.
    let header_lines = if first_lines <= 1 { 1 } else { wide_lines + 1 };
    let mut height = HEADER_LINE * header_lines as i32;
    height += GAP as i32
        + PROMPT_LINE * p.prompt_text.chars().count().div_ceil(PROMPT_COLUMNS).max(1) as i32;

    let mut items: Vec<&str> = p.meta_lines.iter().map(String::as_str).collect();
    if let Some(error) = &p.error_text {
        items.push(error);
    }
    if !items.is_empty() {
        // The host uses a flex-wrap row of separately wrapping spans. Their
        // max-content widths cannot safely be packed from character counts.
        let lines: usize = items
            .iter()
            .map(|item| item.chars().count().div_ceil(META_COLUMNS).max(1))
            .sum();
        height += GAP as i32 + META_LINE * lines as i32;
    }
    for optional in [&p.error_kept_text, &p.no_session_text] {
        if let Some(line) = optional {
            height += GAP as i32
                + META_LINE * line.chars().count().div_ceil(META_COLUMNS).max(1) as i32;
        }
    }
    height.clamp(MIN_SEAT, MAX_SEAT)
}

fn required_string(value: &Value, name: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| format!("schedule row copy needs a string `{name}`"))
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = required_string(value, name)?;
    if text.trim().is_empty() {
        return Err(format!("schedule row copy needs a non-empty `{name}`"));
    }
    Ok(text)
}

fn optional_non_empty(value: &Value, name: &str) -> Result<Option<String>, String> {
    match value.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) if !text.trim().is_empty() => Ok(Some(text.clone())),
        Some(Value::String(_)) => {
            Err(format!("schedule row copy `{name}` must be a non-empty string or null"))
        }
        Some(_) => Err(format!("schedule row copy `{name}` must be a string or null")),
    }
}

fn meta_lines(value: &Value) -> Result<Vec<String>, String> {
    match value.get("metaLines") {
        Some(Value::Array(items)) => items
            .iter()
            .enumerate()
            .map(|(index, item)| match item {
                Value::String(text) if !text.trim().is_empty() => Ok(text.clone()),
                Value::String(_) => Err(format!(
                    "schedule row copy `metaLines[{index}]` must be non-empty"
                )),
                _ => Err(format!("schedule row copy `metaLines[{index}]` must be a string")),
            })
            .collect(),
        _ => Err("schedule row copy needs an array `metaLines`".into()),
    }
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
        _ => Err(format!("schedule row copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}")),
    }
}

/// Strictly decodes the eight host props, rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<ScheduleRowCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("schedule row copy props must be an object".into()),
    };
    let props = ScheduleRowCopyProps {
        title_text: required_string(&value, "titleText")?,
        status_text: required_non_empty(&value, "statusText")?,
        prompt_text: required_non_empty(&value, "promptText")?,
        meta_lines: meta_lines(&value)?,
        error_text: optional_non_empty(&value, "errorText")?,
        error_kept_text: optional_non_empty(&value, "errorKeptText")?,
        no_session_text: optional_non_empty(&value, "noSessionText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 8 {
        return Err(
            "schedule row copy needs exactly titleText, statusText, promptText, metaLines, errorText, errorKeptText, noSessionText and seat"
                .into(),
        );
    }
    Ok(props)
}

pub struct ScheduleRowCopyState {
    pub props: ScheduleRowCopyProps,
}

impl ScheduleRowCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ScheduleRowCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ScheduleRowCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ScheduleRowCopyState,
    props: ScheduleRowCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card ground matching the host `<li className="… bg-surface p-3">`.
/// The host's `rounded-card border border-subtle` frame stays visible around
/// the overlay, so the island paints no border of its own.
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Opaque AA-safe meta ink derived from `text_muted`, darkened toward
/// `text_primary` where muted falls below 4.5:1 on `bg_surface` (3.23:1 light,
/// 4.48:1 dark). Mirrors `request_age.rs`.
pub fn muted_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

/// Opaque `badge-sm` pill background mirroring daisyUI's `--color-base-100`.
pub fn badge_fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque `badge-sm` border mirroring daisyUI's `--color-base-200`.
pub fn badge_border(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Localized error line ink (`text-error` on the host span); AA on `bg_surface`
/// in both themes.
pub fn error_ink(t: &Tokens) -> Color {
    t.danger()
}

pub fn view(state: &ScheduleRowCopyState, cx: &mut Cx<ScheduleRowCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let background = fill(&t);
    let muted = muted_ink(&t);
    let error = error_ink(&t);
    // No `center_y()` (wave-6 R2): left/top aligned to track the host text.
    // No scroll viewport inside `aria-hidden`; the host-sized seat bounds every
    // real en/de line and `.wrap_anywhere()` handles arbitrary user data.
    let mut root = col()
        .key("schedule-row-copy")
        .test_id("schedule-row-copy")
        .w_full()
        .h_full()
        .gap(GAP)
        .fill(background)
        .a11y_hidden();

    let mut header = row()
        .key("schedule-row-copy-header")
        .test_id("schedule-row-copy-header")
        .w_full()
        .gap(HEADER_GAP)
        .center_y()
        .flex_wrap()
        .a11y_hidden();
    header = header.child(
        text(p.title_text.clone())
            .key("schedule-row-copy-title")
            .test_id("schedule-row-copy-title")
            .min_w(0.0)
            .max_w_frac(1.0)
            .wrap_anywhere()
            .align(Align::Start)
            .font(TITLE_FONT)
            .color(t.text_primary())
            .a11y_hidden(),
    );
    header = header.child(
        row()
            .key("schedule-row-copy-status")
            .test_id("schedule-row-copy-status")
            .h(BADGE_HEIGHT)
            .px(BADGE_PAD_X)
            .radius(BADGE_RADIUS)
            .fill(badge_fill(&t))
            .border(BADGE_BORDER, badge_border(&t))
            .center()
            .a11y_hidden()
            .child(
                text(p.status_text.clone())
                    .key("schedule-row-copy-status-text")
                    .test_id("schedule-row-copy-status-text")
                    .font(BADGE_FONT)
                    .color(t.text_primary())
                    .a11y_hidden(),
            ),
    );
    root = root.child(header).child(
        text(p.prompt_text.clone())
            .key("schedule-row-copy-prompt")
            .test_id("schedule-row-copy-prompt")
            .w_full()
            .min_w(0.0)
            .wrap_anywhere()
            .align(Align::Start)
            .font(BODY_FONT)
            .color(t.text_secondary())
            .a11y_hidden(),
    );

    let mut meta = row()
        .key("schedule-row-copy-meta")
        .test_id("schedule-row-copy-meta")
        .w_full()
        .gaps(0.0, META_GAP)
        .flex_wrap()
        .items_start()
        .a11y_hidden();
    for (index, line) in p.meta_lines.iter().enumerate() {
        meta = meta.child(
            text(line.clone())
                .key(format!("schedule-row-copy-meta-{index}"))
                .test_id(format!("schedule-row-copy-meta-{index}"))
                .min_w(0.0)
                .max_w_frac(1.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(META_FONT)
                .color(muted)
                .a11y_hidden(),
        );
    }
    if let Some(line) = &p.error_text {
        meta = meta.child(
            text(line.clone())
                .key("schedule-row-copy-error")
                .test_id("schedule-row-copy-error")
                .min_w(0.0)
                .max_w_frac(1.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(META_FONT)
                .color(error)
                .a11y_hidden(),
        );
    }
    root = root.child(meta);
    if let Some(line) = &p.error_kept_text {
        root = root.child(
            text(line.clone())
                .key("schedule-row-copy-error-kept")
                .test_id("schedule-row-copy-error-kept")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(META_FONT)
                .color(muted)
                .a11y_hidden(),
        );
    }
    if let Some(line) = &p.no_session_text {
        root = root.child(
            text(line.clone())
                .key("schedule-row-copy-no-session")
                .test_id("schedule-row-copy-no-session")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(META_FONT)
                .color(muted)
                .a11y_hidden(),
        );
    }
    root
}

/// Preview uses real en strings and their exact `scheduleRowCopySeat` result.
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Weekly summary",
    "statusText": "Active",
    "promptText": "Prompt: Summarise the notes",
    "metaLines": ["Next run: 20 Nov 2026, 09:30", "Ends: 20 Nov 2026, 09:30", "1 run"],
    "errorText": "Last run failed: The host did not answer in time.",
    "errorKeptText": "The failed run keeps its error above.",
    "noSessionText": "No session link",
    "seat": 280
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ScheduleRowCopyState {
    ScheduleRowCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_schedule_row_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Schedule Row Copy",
        (262.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "schedule_row_copy_tests.rs"]
mod tests;
