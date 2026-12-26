//! Standalone `text-xs text-muted` export note of `DataSettings` on
//! `/settings/data` as one Rune island (#165, #261). The React host keeps the
//! `<div data-testid="settings-data" class="flex flex-col gap-6">` frame,
//! `useHeadingFocus()`, the Wave-13 `data-settings-header-copy` island,
//! the `data-status` live region, the loading / `data-retry` branch, the
//! `data-export-all` button and `data-session-row` / `data-export-session`
//! controls, `DataDeletionSection` (Wave-10 island), `useDataSettings()` and
//! all i18n. Only the standalone note `<p>` is painted here, inside an
//! `aria-hidden` overlay covering that paragraph alone; the 24 pt `gap-6` on
//! both sides keeps the overlay strictly clear of the export controls above
//! and the destructive `DataDeletionSection` below. When the conservative host
//! estimate exceeds 160 pt, the host keeps the `break-words` DOM copy visible
//! and does not mount the island rather than clipping it.
//!
//! Props are strictly `{noteText, seat}`: `noteText` is host-resolved via
//! `t("settings.dataNote")`, and `seat` is the exact integer from
//! `dataSettingsNoteCopySeat(noteText)` in `DataSettings.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No chat titles, export payloads,
//! callbacks or events cross the boundary. The root is `.a11y_hidden()` with no
//! tab stops, so the host `<p>` remains the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `dataSettingsNoteCopySeat` in
/// `DataSettings.tsx`.
pub const MIN_SEAT: i32 = 17;
pub const MAX_SEAT: i32 = 160;

/// Conservative code-point columns for the narrowest 288 pt settings column
/// (320 px viewport − 32 pt `SettingsLayout` `px-4`). Mirrored by
/// `DataSettings.tsx`. At 22 columns each gets 13.09 pt/col, wider than one
/// full-width 13 px glyph advance (`text-xs`), so CJK and emoji copy cannot be
/// under-seated. ZWJ emoji sequences count their component code points
/// separately, erring toward a taller seat.
pub const NOTE_COLUMNS: usize = 22;

/// React's `text-xs` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const NOTE_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);
pub const NOTE_LINE: i32 = 17;

/// Minimum WCAG AA contrast for the muted ink on `bg_app`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DataSettingsNoteCopyProps {
    /// Already localized `settings.dataNote`.
    pub note_text: String,
    /// Exact host-computed copy height in points, 17..=160; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `dataSettingsNoteCopySeat(noteText)` in `DataSettings.tsx`:
/// 17 pt per `text-xs` line over 22 conservative columns. Return `None` when
/// the uncapped height exceeds 160 pt so the host can keep the `break-words`
/// DOM note visible and omit the canvas; otherwise return the required height,
/// floored at 17 pt (the formula minimum).
pub fn host_seat(note: &str) -> Option<i32> {
    let lines = note.chars().count().div_ceil(NOTE_COLUMNS).max(1);
    let required = NOTE_LINE as usize * lines;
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
        .ok_or_else(|| format!("data settings note copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("data settings note copy needs a non-empty `{name}`"));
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
            "data settings note copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `noteText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<DataSettingsNoteCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("data settings note copy props must be an object".into()),
    };
    let props = DataSettingsNoteCopyProps {
        note_text: required_non_empty(&value, "noteText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("data settings note copy needs exactly noteText and seat".into());
    }
    Ok(props)
}

pub struct DataSettingsNoteCopyState {
    pub props: DataSettingsNoteCopyProps,
}

impl DataSettingsNoteCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: DataSettingsNoteCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: DataSettingsNoteCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut DataSettingsNoteCopyState,
    props: DataSettingsNoteCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque app background matching the host `bg_app`; the island paints no
/// border, so the surrounding React frame stays sole.
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_app` (3.15:1 light). Mirrors
/// `agents_browser_default_hint_copy.rs` / `data_deletion_copy.rs`.
pub fn note_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &DataSettingsNoteCopyState,
    cx: &mut Cx<DataSettingsNoteCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host `<p>`.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("data-settings-note-copy")
        .test_id("data-settings-note-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.note_text.clone())
                .key("data-settings-note-copy-text")
                .test_id("data-settings-note-copy-text")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(NOTE_FONT)
                .color(note_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale string and its exact
/// `dataSettingsNoteCopySeat` result (85 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "noteText": "Exports contain message text plus tool and artifact names with their status — no tool bodies.",
    "seat": 85
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> DataSettingsNoteCopyState {
    DataSettingsNoteCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_data_settings_note_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Data Settings Note Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "data_settings_note_copy_tests.rs"]
mod tests;
