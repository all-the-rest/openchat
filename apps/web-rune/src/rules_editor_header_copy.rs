//! Header and honesty-rule hint copy of `RulesEditor` as one Rune island
//! (#165, #261). The React host keeps the `<div ref={rootRef}
//! data-testid="rules-editor" class="mt-4">` frame, the `<h4 ref={headingRef}
//! tabIndex={-1} class="text-sm font-medium outline-none">` fallback focus
//! target, the `mt-1` `/apps` `<Link>` with its `min-h-11` touch target, the
//! `rules-status` live region, the unsupported / loading / empty branches, the
//! rule list with `settings.ruleDeleteBody`, `RuleForm`, the `headingRef`
//! focus-settle / displaced-focus lifecycle and all i18n. Only the `h4` + `p`
//! copy block is painted here, inside an `aria-hidden` overlay that covers that
//! block alone and stops strictly before the `mt-1` `/apps` link and its focus
//! ring. When the conservative host estimate exceeds 260 pt, the host keeps
//! the `break-words` DOM copy visible and does not mount the island.
//!
//! Props are strictly `{headingText, hintText, seat}`: both strings are
//! host-resolved via `t()` (`settings.rules` and `settings.rulesHint`), and
//! `seat` is the exact integer from
//! `rulesEditorHeaderCopySeat(headingText, hintText)` in `RulesEditor.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No rule rows, modes,
//! delete state, callbacks, ids or events cross the boundary. The root is
//! `.a11y_hidden()` with no tab stops, so the host h4 / p remain the sole
//! accessible representation; the h4 is `outline-none`, so programmatic focus
//! settling on the host heading under the canvas removes no visible indicator
//! (same precedent as `email_card_copy.rs`).

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `rulesEditorHeaderCopySeat` in
/// `RulesEditor.tsx`.
pub const MIN_SEAT: i32 = 41;
pub const MAX_SEAT: i32 = 260;

/// Conservative code-point columns for the narrowest 288 pt settings column
/// (320 px viewport − 32 pt `SettingsLayout` `px-4`; the `lg:max-w-[768px]`
/// seat is wider). Mirrored by `RulesEditor.tsx`. At 18 heading columns each
/// gets 16.0 pt, wider than one em of the 14 px `text-sm font-medium` size
/// (10.5 pt); at 28 hint columns each gets 10.29 pt, wider than one em of the
/// 13 px `text-xs` size (9.75 pt). ZWJ emoji sequences count their component
/// code points separately, erring toward a taller seat.
pub const HEADING_COLUMNS: usize = 18;
pub const HINT_COLUMNS: usize = 28;

/// React's `text-sm font-medium` / `--text-sm--line-height` (14 px, 500, 20 px)
/// and `text-xs` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 500.0).lh(20.0);
pub const HINT_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Host `mt-1` (4 pt), and the two line heights.
pub const HINT_MARGIN: f32 = 4.0;
pub const HEADING_LINE: i32 = 20;
pub const HINT_LINE: i32 = 17;

/// Minimum WCAG AA contrast for the heading and hint inks in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RulesEditorHeaderCopyProps {
    /// Already localized `settings.rules`, e.g. "Custom rules" / "Eigene Regeln".
    pub heading_text: String,
    /// Already localized `settings.rulesHint` (the honesty rule).
    pub hint_text: String,
    /// Exact host-computed copy height in points, 41..=260; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `rulesEditorHeaderCopySeat(headingText, hintText)` in
/// `RulesEditor.tsx`: 20 pt per `text-sm font-medium` heading line over 18
/// conservative columns, 4 pt `mt-1`, and 17 pt per `text-xs` hint line over 28
/// columns. Return `None` when the uncapped height exceeds 260 pt so the host
/// can keep the `break-words` DOM copy visible and omit the canvas; otherwise
/// return the required height, floored at 41 pt.
pub fn host_seat(heading: &str, hint: &str) -> Option<i32> {
    let heading_lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let hint_lines = hint.chars().count().div_ceil(HINT_COLUMNS).max(1);
    let required = (HEADING_LINE as usize)
        .saturating_mul(heading_lines)
        .saturating_add(HINT_MARGIN as usize)
        .saturating_add((HINT_LINE as usize).saturating_mul(hint_lines));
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
        .ok_or_else(|| format!("rules editor header copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("rules editor header copy needs a non-empty `{name}`"));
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
            "rules editor header copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `hintText` and `seat`, rejecting
/// missing or extra fields.
pub fn parse_props(raw: &str) -> Result<RulesEditorHeaderCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("rules editor header copy props must be an object".into()),
    };
    let props = RulesEditorHeaderCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        hint_text: required_non_empty(&value, "hintText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("rules editor header copy needs exactly headingText, hintText and seat".into());
    }
    Ok(props)
}

pub struct RulesEditorHeaderCopyState {
    pub props: RulesEditorHeaderCopyProps,
}

impl RulesEditorHeaderCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: RulesEditorHeaderCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: RulesEditorHeaderCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut RulesEditorHeaderCopyState,
    props: RulesEditorHeaderCopyProps,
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
/// `memory_settings_copy.rs` / `data_deletion_copy.rs`.
pub fn hint_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(state: &RulesEditorHeaderCopyState, cx: &mut Cx<RulesEditorHeaderCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h4 / p.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("rules-editor-header-copy")
        .test_id("rules-editor-header-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("rules-editor-header-copy-heading")
                .test_id("rules-editor-header-copy-heading")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HEADING_FONT)
                .color(heading_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.hint_text.clone())
                .key("rules-editor-header-copy-hint")
                .test_id("rules-editor-header-copy-hint")
                .mt(HINT_MARGIN)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HINT_FONT)
                .color(hint_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en strings and their exact
/// `rulesEditorHeaderCopySeat` result (143 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Custom rules",
    "hintText": "Rules decide how matching actions are handled. They never grant app or computer access, never override safety rules, and you can still make mistakes — review each rule before saving.",
    "seat": 143
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> RulesEditorHeaderCopyState {
    RulesEditorHeaderCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_rules_editor_header_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Rules Editor Header Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "rules_editor_header_copy_tests.rs"]
mod tests;
