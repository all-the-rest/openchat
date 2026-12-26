//! Shared-memory honesty-rule copy of `MemorySettings` as one Rune island
//! (#165, #261). The React host keeps the `<div data-testid="memory-settings"
//! class="mt-6">` frame, the always-mounted `role="status" aria-live="polite"
//! data-testid="memory-settings-status"` region (`min-h-5`), the loading /
//! `memory-settings-unsupported` / `role="alert"` error + retry branches, the
//! `memory-settings-shared` checkbox `<input>` + `<label>`, `memorySaveFailed`
//! alert, `settings.memorySharedHint`, the `/memory` archive `<Link
//! data-testid="memory-settings-archive">`, `useMemorySettings()` BFF round trip
//! and all i18n. Only the `h4` + `p` copy block is painted here, inside an
//! `aria-hidden` overlay that covers that block alone and stops strictly before
//! the live status region and the toggle/label/hint/link. When the conservative
//! host estimate exceeds 220 pt, the host keeps the `break-words` DOM copy
//! visible and does not mount the island.
//!
//! `MemorySettings` renders in two contexts (`AgentsSettings` and
//! `RuneAgentsPage`) with the same narrowest 288 pt column, so one seat bound
//! covers both. Props are strictly `{headingText, descriptionText, seat}`: both
//! strings are host-resolved via `t()` (`settings.memoryHeading` and
//! `settings.memoryDescription`), and `seat` is the exact integer from
//! `memorySettingsCopySeat(headingText, descriptionText)` in `MemorySettings.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No preference value,
//! BFF status, announcement, error, id or event crosses the boundary. The root
//! is `.a11y_hidden()` with no tab stops, so the host h4 / p remain the sole
//! accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `memorySettingsCopySeat` in
/// `MemorySettings.tsx`.
pub const MIN_SEAT: i32 = 41;
pub const MAX_SEAT: i32 = 220;

/// Conservative code-point columns for the narrowest 288 pt copy column
/// (320 px viewport − 32 pt `SettingsLayout` `px-4`; identical in
/// `RuneAgentsPage.tsx`'s `max-w-[768px] px-4` column where `MemorySettings`
/// also renders). Mirrored by `MemorySettings.tsx`. At 22 heading columns each
/// gets 13.09 pt, wider than one em of the 14 px `text-sm font-medium` size
/// (10.5 pt); at 28 description columns each gets 10.29 pt, wider than one em
/// of the 13 px `text-xs` size (9.75 pt). ZWJ emoji sequences count their
/// component code points separately, erring toward a taller seat.
pub const HEADING_COLUMNS: usize = 22;
pub const DESCRIPTION_COLUMNS: usize = 28;

/// React's `text-sm font-medium` / `--text-sm--line-height` (14 px, 500, 20 px)
/// and `text-xs` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 500.0).lh(20.0);
pub const DESCRIPTION_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Host `mt-1` (4 pt), and the two line heights.
pub const DESCRIPTION_MARGIN: f32 = 4.0;
pub const HEADING_LINE: i32 = 20;
pub const DESCRIPTION_LINE: i32 = 17;

/// Minimum WCAG AA contrast for the heading and description inks in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MemorySettingsCopyProps {
    /// Already localized `settings.memoryHeading`, e.g. "Memory" / "Gedächtnis".
    pub heading_text: String,
    /// Already localized `settings.memoryDescription` (the honesty rule).
    pub description_text: String,
    /// Exact host-computed copy height in points, 41..=220; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `memorySettingsCopySeat(headingText, descriptionText)` in
/// `MemorySettings.tsx`: 20 pt per `text-sm` heading line over 22 conservative
/// columns, 4 pt `mt-1`, and 17 pt per `text-xs` description line over 28
/// columns. Return `None` when the uncapped height exceeds 220 pt so the host
/// can keep the `break-words` DOM copy visible and omit the canvas; otherwise
/// return the required height, floored at 41 pt.
pub fn host_seat(heading: &str, description: &str) -> Option<i32> {
    let heading_lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let description_lines = description.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1);
    let required = (HEADING_LINE as usize)
        .saturating_mul(heading_lines)
        .saturating_add(DESCRIPTION_MARGIN as usize)
        .saturating_add((DESCRIPTION_LINE as usize).saturating_mul(description_lines));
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
        .ok_or_else(|| format!("memory settings copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("memory settings copy needs a non-empty `{name}`"));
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
            "memory settings copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `descriptionText` and `seat`,
/// rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<MemorySettingsCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("memory settings copy props must be an object".into()),
    };
    let props = MemorySettingsCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        description_text: required_non_empty(&value, "descriptionText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("memory settings copy needs exactly headingText, descriptionText and seat".into());
    }
    Ok(props)
}

pub struct MemorySettingsCopyState {
    pub props: MemorySettingsCopyProps,
}

impl MemorySettingsCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: MemorySettingsCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: MemorySettingsCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut MemorySettingsCopyState,
    props: MemorySettingsCopyProps,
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

/// `text_primary` clears WCAG AA on `bg_app` in both themes.
pub fn heading_ink(t: &Tokens) -> Color {
    t.text_primary()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_app` (3.15:1 light, 4.85:1 dark). Mirrors
/// `data_deletion_copy.rs` / `accounts_invite_copy.rs`.
pub fn description_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(state: &MemorySettingsCopyState, cx: &mut Cx<MemorySettingsCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h4 / p.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("memory-settings-copy")
        .test_id("memory-settings-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("memory-settings-copy-heading")
                .test_id("memory-settings-copy-heading")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HEADING_FONT)
                .color(heading_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.description_text.clone())
                .key("memory-settings-copy-description")
                .test_id("memory-settings-copy-description")
                .mt(DESCRIPTION_MARGIN)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(DESCRIPTION_FONT)
                .color(description_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en strings and their exact
/// `memorySettingsCopySeat` result (92 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Memory",
    "descriptionText": "Saved facts can be shared with agents across chats. These switches never change the facts themselves.",
    "seat": 92
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> MemorySettingsCopyState {
    MemorySettingsCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_memory_settings_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Memory Settings Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "memory_settings_copy_tests.rs"]
mod tests;
