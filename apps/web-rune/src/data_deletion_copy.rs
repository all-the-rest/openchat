//! Destructive-section copy of `DataDeletionSection` on `/settings/data` as one
//! Rune island (#165, #261). The React host keeps the
//! `<section data-testid="data-delete-section" class="rounded-card border
//! border-error/40 bg-surface p-4">` frame, both export `<a>` links, the
//! `<label>` + confirm `<input>`, the `data-delete-button` (token comparison,
//! `aria-busy`), the `data-delete-status` live region, the `data-delete-reload`
//! button, `useDataDeletion()` state and all i18n. Only the three static copy
//! lines above the links/confirm form are painted here, inside an `aria-hidden`
//! overlay covering that block alone, so the `mt-2` links row and `mt-4`
//! confirm input stay host-owned and focusable. When the conservative host
//! estimate exceeds 600 pt, the host keeps the `break-words` DOM copy visible
//! and does not mount the island rather than clipping it.
//!
//! Props are strictly `{titleText, warningText, reminderText, seat}`: all three
//! strings are host-resolved via `t()` (`settings.dataDeleteTitle`,
//! `settings.dataDeleteWarning`, `settings.dataDeleteReminder`), and `seat` is
//! the exact integer from `dataDeletionCopySeat(title, warning, reminder)` in
//! `DataDeletionSection.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat`
//! here. The delete token, input value and deletion phase never cross the
//! boundary, and no ids or events do either. The root is `.a11y_hidden()` with
//! no tab stops, so the host h3 / p remain the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `dataDeletionCopySeat` in
/// `DataDeletionSection.tsx`.
pub const MIN_SEAT: i32 = 60;
pub const MAX_SEAT: i32 = 600;

/// Conservative code-point columns for the narrowest 254 pt copy column
/// (320 px viewport − 32 pt `SettingsLayout` `px-4` − 2 pt `border-error/40` −
/// 32 pt section `p-4`). Mirrored by `DataDeletionSection.tsx`. At 16 title
/// columns each gets 15.9 pt, wider than one em of the 18 px (13.5 pt)
/// `text-lg font-semibold` size; at 18 body columns each gets 14.1 pt, wider
/// than one em of the 14 px (10.5 pt) `text-sm` size. ZWJ emoji sequences count
/// their component code points separately, erring toward a taller seat.
pub const TITLE_COLUMNS: usize = 16;
pub const BODY_COLUMNS: usize = 18;

/// React's `text-lg font-semibold` / `--text-lg--line-height` (18 px, 600, 28 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(18.0, 600.0).lh(28.0);
/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host `mt-1` (4 pt), `mt-2` (8 pt), and the line heights above.
pub const WARNING_MARGIN: f32 = 4.0;
pub const REMINDER_MARGIN: f32 = 8.0;
pub const TITLE_LINE: i32 = 28;
pub const BODY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the warning and reminder inks in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DataDeletionCopyProps {
    /// Already localized `settings.dataDeleteTitle`, e.g. "Delete all data".
    pub title_text: String,
    /// Already localized `settings.dataDeleteWarning`.
    pub warning_text: String,
    /// Already localized `settings.dataDeleteReminder`.
    pub reminder_text: String,
    /// Exact host-computed copy height in points, 60..=600; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `dataDeletionCopySeat(title, warning, reminder)` in
/// `DataDeletionSection.tsx`: 28 pt per `text-lg` title line over 16
/// conservative columns, 4 pt `mt-1`, 20 pt per `text-sm` warning line over 18
/// columns, 8 pt `mt-2`, and 20 pt per `text-sm` reminder line over 18 columns.
/// Return `None` when the uncapped height exceeds 600 pt so the host can keep
/// the `break-words` DOM copy visible and omit the canvas; otherwise return the
/// required height, floored at 60 pt.
pub fn host_seat(title: &str, warning: &str, reminder: &str) -> Option<i32> {
    let title_lines = title.chars().count().div_ceil(TITLE_COLUMNS).max(1);
    let warning_lines = warning.chars().count().div_ceil(BODY_COLUMNS).max(1);
    let reminder_lines = reminder.chars().count().div_ceil(BODY_COLUMNS).max(1);
    let required = (TITLE_LINE as usize)
        .saturating_mul(title_lines)
        .saturating_add(WARNING_MARGIN as usize)
        .saturating_add((BODY_LINE as usize).saturating_mul(warning_lines))
        .saturating_add(REMINDER_MARGIN as usize)
        .saturating_add((BODY_LINE as usize).saturating_mul(reminder_lines));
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
        .ok_or_else(|| format!("data deletion copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("data deletion copy needs a non-empty `{name}`"));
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
            "data deletion copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `warningText`, `reminderText` and
/// `seat`, rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<DataDeletionCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("data deletion copy props must be an object".into()),
    };
    let props = DataDeletionCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        warning_text: required_non_empty(&value, "warningText")?,
        reminder_text: required_non_empty(&value, "reminderText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err(
            "data deletion copy needs exactly titleText, warningText, reminderText and seat".into(),
        );
    }
    Ok(props)
}

pub struct DataDeletionCopyState {
    pub props: DataDeletionCopyProps,
}

impl DataDeletionCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: DataDeletionCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: DataDeletionCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut DataDeletionCopyState,
    props: DataDeletionCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque section background matching the host `bg-surface`. The host's
/// `border-error/40` tint is outside the copy seat, so the island paints no
/// red fill and no border of its own (no seam against the section ground).
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

pub fn title_ink(t: &Tokens) -> Color {
    t.text_primary()
}

/// Host `text-error` maps to `--color-error` / Rune `danger()`, which clears
/// WCAG AA (4.5:1) on `bg_surface` in both themes (5.73:1 light, 5.20:1 dark).
pub fn warning_ink(t: &Tokens) -> Color {
    t.danger()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// (3.23:1 light, 4.48:1 dark on `bg_surface`, so both need the blend).
/// Mirrors `permission_request_copy.rs` / `schedule_row_copy.rs`.
pub fn reminder_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(state: &DataDeletionCopyState, cx: &mut Cx<DataDeletionCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h3 / p.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    // Individual `.mt()` on the warning and reminder reproduces the host
    // `mt-1` / `mt-2` margins rather than a uniform flex gap.
    col()
        .key("data-deletion-copy")
        .test_id("data-deletion-copy")
        .w_full()
        .h_full()
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("data-deletion-copy-title")
                .test_id("data-deletion-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(TITLE_FONT)
                .color(title_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.warning_text.clone())
                .key("data-deletion-copy-warning")
                .test_id("data-deletion-copy-warning")
                .mt(WARNING_MARGIN)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(warning_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.reminder_text.clone())
                .key("data-deletion-copy-reminder")
                .test_id("data-deletion-copy-reminder")
                .mt(REMINDER_MARGIN)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(reminder_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale strings and their exact
/// `dataDeletionCopySeat` result (480 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Delete all data",
    "warningText": "This permanently deletes all chats and their schedules, working files, artifacts, memory facts with their audit log and index, push subscriptions and preferences, and Companion records. It cannot be undone. Browser-local settings and host configuration are not affected.",
    "reminderText": "Back up anything you want to keep first: download the memory export and save artifacts one by one in the Library.",
    "seat": 480
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> DataDeletionCopyState {
    DataDeletionCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_data_deletion_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Data Deletion Copy",
        (254.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "data_deletion_copy_tests.rs"]
mod tests;
