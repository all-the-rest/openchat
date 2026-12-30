//! Heading, note and optional weekly reminder copy of `MemoryPruneSection`
//! (`apps/web/src/pages/memory/MemoryPruneSection.tsx`) as one Rune island
//! (#165, #261). The React host keeps the `<section data-testid="memory-prune">`
//! frame, the always-mounted `sr-only` `role="status" aria-live="polite"
//! tabIndex={-1} data-testid="memory-prune-status"` parked focus region (never
//! covered), the Preview / Apply buttons, the apply panel with its warning and
//! confirm/cancel buttons, the result/empty/showing lines, the scrollable
//! candidate `<table>` region, the focus-settle effects, all `scopedStorage`
//! reminder logic and all i18n. Only the `h2` + `p` (+ optional reminder `p`)
//! copy block is painted here inside an `aria-hidden` overlay that covers that
//! block alone, stopping before the `mt-2` buttons. When the conservative host
//! estimate exceeds 460 pt, the host keeps the DOM copy visible and does not
//! mount the island.
//!
//! Props are strictly `{headingText, noteText, reminderText, seat}`: all three
//! strings are host-resolved via `t()` (`reminderText` is
//! `reminderDue ? t("memory.prune.reminder") : null`, so toggling the reminder
//! updates props on the SAME `RuneSurface` via `apply_props`), and `seat` is the
//! exact integer from `memoryPruneCopySeat` in `MemoryPruneSection.tsx`, mirrored
//! by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No candidate rows, counts,
//! ids, storage keys or `confirm: true` flags cross the boundary. The root is
//! `.a11y_hidden()` with no tab stops, so the host text remains the sole
//! accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `memoryPruneCopySeat` in
/// `MemoryPruneSection.tsx`.
pub const MIN_SEAT: i32 = 24;
pub const MAX_SEAT: i32 = 460;

/// Conservative code-point columns for the narrowest 262 pt copy column
/// (320 px viewport − 32 pt `MemoryPage` `px-4` − 2 pt section border − 24 pt
/// `p-3`). Mirrored by `MemoryPruneSection.tsx`. At 18 columns each column gets
/// 14.56 pt, wider than one em of the 14 px `text-sm` size (10.5 pt), leaving
/// margin for wide CJK and emoji glyphs; ZWJ sequences count their members.
pub const HEADING_COLUMNS: usize = 18;
pub const NOTE_COLUMNS: usize = 18;
pub const REMINDER_COLUMNS: usize = 18;

/// React's `text-sm` / `--text-sm--line-height` (14 px, 20 px); the heading is
/// `font-semibold`, the note and reminder are regular.
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const NOTE_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
pub const REMINDER_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host `mt-1` (4 pt) before the note, `mt-2` (8 pt) before the optional
/// reminder, and the 20 pt `text-sm` line height.
pub const NOTE_MARGIN: f32 = 4.0;
pub const REMINDER_MARGIN: f32 = 8.0;
pub const LINE: i32 = 20;

/// Minimum WCAG AA contrast for the `text_muted` note ink on `bg_app`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MemoryPruneCopyProps {
    /// Already localized `memory.prune.heading`.
    pub heading_text: String,
    /// Already localized `memory.prune.note`.
    pub note_text: String,
    /// Already localized `memory.prune.reminder` when `reminderDue` is true,
    /// else `None`.
    pub reminder_text: Option<String>,
    /// Exact host-computed copy height in points, 24..=460; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `memoryPruneCopySeat(heading, note, reminder)` in
/// `MemoryPruneSection.tsx`: 20 pt per `text-sm` line at 18 columns, `mt-1`
/// before the note, and `mt-2` + 20 pt per line before the optional reminder.
/// Return `None` above 460 pt so the host keeps the `break-words` DOM copy
/// visible and omits the canvas; otherwise return the height floored at 24 pt.
pub fn host_seat(heading: &str, note: &str, reminder: Option<&str>) -> Option<i32> {
    let heading_lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let note_lines = note.chars().count().div_ceil(NOTE_COLUMNS).max(1);
    let mut required = LINE * heading_lines as i32 + NOTE_MARGIN as i32 + LINE * note_lines as i32;
    if let Some(reminder) = reminder {
        let reminder_lines = reminder.chars().count().div_ceil(REMINDER_COLUMNS).max(1);
        required += REMINDER_MARGIN as i32 + LINE * reminder_lines as i32;
    }
    if required > MAX_SEAT {
        None
    } else {
        Some(required.max(MIN_SEAT))
    }
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("memory prune copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("memory prune copy needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn optional_non_empty(value: &Value, name: &str) -> Result<Option<String>, String> {
    match value.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) if !text.trim().is_empty() => Ok(Some(text.clone())),
        Some(Value::String(_)) => {
            Err(format!("memory prune copy `{name}` must be a non-empty string or null"))
        }
        Some(_) => Err(format!("memory prune copy `{name}` must be a string or null")),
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
        _ => Err(format!(
            "memory prune copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `noteText`, `reminderText` and
/// `seat`, rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<MemoryPruneCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("memory prune copy props must be an object".into()),
    };
    let props = MemoryPruneCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        note_text: required_non_empty(&value, "noteText")?,
        reminder_text: optional_non_empty(&value, "reminderText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err(
            "memory prune copy needs exactly headingText, noteText, reminderText and seat".into(),
        );
    }
    Ok(props)
}

pub struct MemoryPruneCopyState {
    pub props: MemoryPruneCopyProps,
}

impl MemoryPruneCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: MemoryPruneCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: MemoryPruneCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut MemoryPruneCopyState,
    props: MemoryPruneCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque section background: `MemoryPruneSection` inherits the page `bg-app`,
/// and the host `rounded-row border-subtle` frame stays sole (no island border).
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Heading and reminder inherit `text-secondary`, which reaches AA on `bg_app`
/// in both themes without adjustment.
pub fn copy_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// in 5% steps until it clears 4.5:1 on `bg` (standing-rule-text pattern).
fn muted_ink_on(t: &Tokens, bg: Color) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, bg) >= MIN_TEXT_CONTRAST {
        return muted;
    }
    let primary = t.text_primary();
    for step in (1..=19).rev() {
        let candidate = opaque_over(muted.alpha(step as f32 / 20.0), primary);
        if t.contrast(candidate, bg) >= MIN_TEXT_CONTRAST {
            return candidate;
        }
    }
    primary
}

/// Note ink over the opaque `bg_app` canvas.
pub fn note_ink(t: &Tokens) -> Color {
    muted_ink_on(t, fill(t))
}

fn copy_line(key: &str, content: String, margin: f32, font: TextStyle, color: Color) -> El {
    let mut line = text(content)
        .key(key)
        .test_id(key)
        .w_full()
        .min_w(0.0)
        .wrap_anywhere()
        .align(Align::Start)
        .font(font)
        .color(color)
        .a11y_hidden();
    if margin > 0.0 {
        line = line.mt(margin);
    }
    line
}

pub fn view(state: &MemoryPruneCopyState, cx: &mut Cx<MemoryPruneCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned to track the host
    // h2 / p / reminder edges. No scroll viewport inside `aria-hidden`: the
    // host reserves the conservative seat and caps oversized copy in DOM.
    let mut root = col()
        .key("memory-prune-copy")
        .test_id("memory-prune-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(copy_line(
            "memory-prune-copy-heading",
            p.heading_text.clone(),
            0.0,
            HEADING_FONT,
            copy_ink(&t),
        ))
        .child(copy_line(
            "memory-prune-copy-note",
            p.note_text.clone(),
            NOTE_MARGIN,
            NOTE_FONT,
            note_ink(&t),
        ));
    if let Some(reminder) = &p.reminder_text {
        root = root.child(copy_line(
            "memory-prune-copy-reminder",
            reminder.clone(),
            REMINDER_MARGIN,
            REMINDER_FONT,
            copy_ink(&t),
        ));
    }
    root
}

/// Native preview uses the real en strings with the weekly reminder and their
/// exact `memoryPruneCopySeat` result (312 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Prune preview",
    "noteText": "Preview never deletes facts. Applying a prune asks for confirmation, removes the listed candidates and cannot be undone here.",
    "reminderText": "Weekly prune check: no prune preview has been run in the last 7 days. Preview candidates to see what can be pruned.",
    "seat": 312
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> MemoryPruneCopyState {
    MemoryPruneCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_memory_prune_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Memory Prune Copy",
        (262.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "memory_prune_copy_tests.rs"]
mod tests;
