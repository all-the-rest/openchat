//! Standalone `text-xs text-muted` read-ask note of `ToolPolicyRow` on
//! `/apps` as one Rune island (#165, #261). The React host keeps the
//! `data-testid="apps-tool"` `<li>` frame, `useId()` mode/rule/runPanel ids,
//! `classificationKey` and `MODE_LABELS`/`RULE_KEYS`, `closeRunForm` focus
//! restore, the enable toggle, the permission `<select aria-describedby={ruleID}>`,
//! `tool.description`, dynamic `apps-tool-rule` copy, conditional
//! `apps.toolWriteDefault` (W16 island), `data-testid="apps-tool-run-open"`,
//! `ToolRunForm` and all i18n. Only the static note `<p>` painted when
//! `!tool.pending && tool.classification === "read" && tool.mode === "ask"` is
//! covered here, inside an `aria-hidden` overlay confined to that paragraph's
//! border box within the `<li>` content box (`px-3` inset keeps the host
//! `rounded-row border border-subtle bg-surface` sole). The 4 pt `gap-1` above
//! and below keeps the overlay strictly clear of `apps-tool-rule` and the Run
//! button / `ToolRunForm`. This condition is mutually exclusive with the W16
//! write-default note, so at most one of the two overlays mounts per row. When
//! the conservative host estimate exceeds 160 pt, the host keeps the
//! `break-words` DOM copy visible and does not mount the island rather than
//! clipping it.
//!
//! Props are strictly `{noteText, seat}`: `noteText` is host-resolved via
//! `t("apps.toolReadAskNote")`, and `seat` is the exact integer from
//! `toolPolicyReadAskNoteCopySeat(noteText)` in `ToolPolicyRow.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No tool names, classifications,
//! modes, form args or callbacks cross the boundary. The root is
//! `.a11y_hidden()` with no tab stops, so the host `<p>` remains the sole
//! accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `toolPolicyReadAskNoteCopySeat` in
/// `ToolPolicyRow.tsx`.
pub const MIN_SEAT: i32 = 17;
pub const MAX_SEAT: i32 = 160;

/// Conservative code-point columns for the narrowest 236 pt policy-row column
/// (320 px viewport − 32 pt `AppsPage` `px-4` = 288 pt, − 2 pt `ServerRow`
/// `border` − 24 pt `px-3` = 262 pt, − 2 pt `ToolPolicyRow` `border` − 24 pt
/// `px-3` = 236 pt). Mirrored by `ToolPolicyRow.tsx`. At 18 columns each gets
/// 13.11 pt/col, wider than one full-width 13 px glyph advance (`text-xs`), so
/// CJK and emoji copy cannot be under-seated. ZWJ emoji sequences count their
/// component code points separately, erring toward a taller seat.
pub const NOTE_COLUMNS: usize = 18;

/// React's `text-xs` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const NOTE_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);
pub const NOTE_LINE: i32 = 17;

/// Minimum WCAG AA contrast for the muted ink on `bg_surface`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToolPolicyReadAskNoteCopyProps {
    /// Already localized `apps.toolReadAskNote`.
    pub note_text: String,
    /// Exact host-computed copy height in points, 17..=160; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `toolPolicyReadAskNoteCopySeat(noteText)` in
/// `ToolPolicyRow.tsx`: 17 pt per `text-xs` line over 18 conservative columns.
/// Return `None` when the uncapped height exceeds 160 pt so the host can keep
/// the `break-words` DOM note visible and omit the canvas; otherwise return the
/// required height, floored at 17 pt (the formula minimum).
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
        .ok_or_else(|| format!("tool policy read ask note copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!(
            "tool policy read ask note copy needs a non-empty `{name}`"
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
            "tool policy read ask note copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `noteText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<ToolPolicyReadAskNoteCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("tool policy read ask note copy props must be an object".into()),
    };
    let props = ToolPolicyReadAskNoteCopyProps {
        note_text: required_non_empty(&value, "noteText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("tool policy read ask note copy needs exactly noteText and seat".into());
    }
    Ok(props)
}

pub struct ToolPolicyReadAskNoteCopyState {
    pub props: ToolPolicyReadAskNoteCopyProps,
}

impl ToolPolicyReadAskNoteCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ToolPolicyReadAskNoteCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ToolPolicyReadAskNoteCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ToolPolicyReadAskNoteCopyState,
    props: ToolPolicyReadAskNoteCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque ground matching the host `<li>` `bg-surface` (the note has no
/// background of its own). The host `border-subtle` and `rounded-row` stay
/// outside the overlay and remain sole.
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_surface` (3.23:1 light, 4.48:1 dark, so
/// both need the blend). Mirrors `tool_policy_write_default_note_copy.rs` /
/// `pet_delete_confirm_copy.rs`.
pub fn note_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &ToolPolicyReadAskNoteCopyState,
    cx: &mut Cx<ToolPolicyReadAskNoteCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host `<p>`.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    // The Rune root has no padding: the 4 pt `gap-1` seams demand exact
    // min-h/overlay height with no pt/pb drift.
    col()
        .key("tool-policy-read-ask-note-copy")
        .test_id("tool-policy-read-ask-note-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.note_text.clone())
                .key("tool-policy-read-ask-note-copy-text")
                .test_id("tool-policy-read-ask-note-copy-text")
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
/// `toolPolicyReadAskNoteCopySeat` result (68 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "noteText": "A read tool set to ask still needs approval before it runs.",
    "seat": 68
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ToolPolicyReadAskNoteCopyState {
    ToolPolicyReadAskNoteCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_tool_policy_read_ask_note_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Tool Policy Read Ask Note Copy",
        (236.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "tool_policy_read_ask_note_copy_tests.rs"]
mod tests;
