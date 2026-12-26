//! Heading and description copy of `AgentsSettings` as one Rune island
//! (#165, #261). The React host keeps the `<div className="flex flex-col gap-6"
//! data-testid="settings-agents">` frame, `useHeadingFocus(location.hash === "")`,
//! the `#custom-rules` deep-link `useEffect`, the `agents-status`
//! `role="status" aria-live="polite"` region, the loading / `role="alert"` +
//! `agents-retry` branch, the `agent-row` list and `agent-set-default` /
//! `agent-clear-default` buttons, the Wave-13
//! `agents-browser-default-hint-copy` island, the `/approvals` `<Link>`, the
//! Personalization section (`MemorySettings`, `AgentInstructionsEditor`,
//! `RulesEditor`), `useAgentsSettings()` BFF round trips and all i18n. Only the
//! `h2` (a `tabIndex={-1} outline-none` programmatic focus target with no
//! `aria-labelledby` pointing at it, also used as `retry` fallback, so no
//! visible focus ring is hidden) and the description `p` are painted here,
//! inside an `aria-hidden` overlay on a `relative` header wrapper that stops
//! strictly before the `gap-6` and `agents-status` live region. When the
//! conservative host estimate exceeds 240 pt, the host keeps the `break-words`
//! DOM copy visible and does not mount the island.
//!
//! Props are strictly `{headingText, descriptionText, seat}`: both strings are
//! host-resolved via `t()` (`settings.navAgents` and
//! `settings.agentsDescription`), and `seat` is the exact integer from
//! `agentsSettingsHeaderCopySeat(headingText, descriptionText)` in
//! `AgentsSettings.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here.
//! No agent ids, names, browser-default state or callbacks cross the boundary.
//! The root is `.a11y_hidden()` with no tab stops, so the host h2 / p remain
//! the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `agentsSettingsHeaderCopySeat` in
/// `AgentsSettings.tsx`.
pub const MIN_SEAT: i32 = 54;
pub const MAX_SEAT: i32 = 240;

/// Conservative code-point columns for the narrowest 288 pt settings column
/// (320 px viewport − 32 pt `SettingsLayout` `px-4`). Mirrored by
/// `AgentsSettings.tsx`. At 14 heading columns each gets 20.57 pt ≥ one
/// full-width em of the 20 px `text-xl font-semibold` size, and at 20
/// description columns each gets 14.40 pt ≥ one full-width em of the 14 px
/// `text-sm` size, so CJK/emoji copy cannot be under-seated. ZWJ emoji
/// sequences count their component code points separately, erring toward a
/// taller seat.
pub const HEADING_COLUMNS: usize = 14;
pub const DESCRIPTION_COLUMNS: usize = 20;

/// React's `text-xl font-semibold` / `--text-xl--line-height` (20 px, 600,
/// 30 px) and `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const HEADING_FONT: TextStyle = TextStyle::new(20.0, 600.0).lh(30.0);
pub const DESCRIPTION_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host `mt-1` (4 pt), and the two line heights.
pub const DESCRIPTION_MARGIN: f32 = 4.0;
pub const HEADING_LINE: i32 = 30;
pub const DESCRIPTION_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the heading and description inks in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AgentsSettingsHeaderCopyProps {
    /// Already localized `settings.navAgents`, e.g. "Agents" / "Agenten".
    pub heading_text: String,
    /// Already localized `settings.agentsDescription` (the honesty rule).
    pub description_text: String,
    /// Exact host-computed copy height in points, 54..=240; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `agentsSettingsHeaderCopySeat(headingText, descriptionText)`
/// in `AgentsSettings.tsx`: 30 pt per `text-xl` heading line over 14 conservative
/// columns, 4 pt `mt-1`, and 20 pt per `text-sm` description line over 20
/// columns. Return `None` when the uncapped height exceeds 240 pt so the host
/// can keep the `break-words` DOM copy visible and omit the canvas; otherwise
/// return the required height, floored at 54 pt.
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
        .ok_or_else(|| format!("agents settings header copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("agents settings header copy needs a non-empty `{name}`"));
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
            "agents settings header copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `descriptionText` and `seat`,
/// rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<AgentsSettingsHeaderCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("agents settings header copy props must be an object".into()),
    };
    let props = AgentsSettingsHeaderCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        description_text: required_non_empty(&value, "descriptionText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("agents settings header copy needs exactly headingText, descriptionText and seat".into());
    }
    Ok(props)
}

pub struct AgentsSettingsHeaderCopyState {
    pub props: AgentsSettingsHeaderCopyProps,
}

impl AgentsSettingsHeaderCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: AgentsSettingsHeaderCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: AgentsSettingsHeaderCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut AgentsSettingsHeaderCopyState,
    props: AgentsSettingsHeaderCopyProps,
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
/// when it falls below 4.5:1 on `bg_app`. Mirrors `memory_settings_copy.rs`.
pub fn description_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &AgentsSettingsHeaderCopyState,
    cx: &mut Cx<AgentsSettingsHeaderCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h2 / p.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("agents-settings-header-copy")
        .test_id("agents-settings-header-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("agents-settings-header-copy-heading")
                .test_id("agents-settings-header-copy-heading")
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
                .key("agents-settings-header-copy-description")
                .test_id("agents-settings-header-copy-description")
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
/// `agentsSettingsHeaderCopySeat` result (114 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Agents",
    "descriptionText": "Agents reported by the host, plus your personalization for them.",
    "seat": 114
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> AgentsSettingsHeaderCopyState {
    AgentsSettingsHeaderCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_agents_settings_header_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Agents Settings Header Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "agents_settings_header_copy_tests.rs"]
mod tests;
