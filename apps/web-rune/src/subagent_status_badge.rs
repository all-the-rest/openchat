//! The `badge badge-sm` status pill of `SubagentRunRow` as a Rune island
//! (#165, #261). The React host keeps the `<span data-testid="subagent-run-status"
//! class="badge badge-sm relative">`, its visible localized status text as the
//! accessible name and fallback under the opaque canvas, `subagentStatusKey` +
//! `t(...)` i18n and the absolute `aria-hidden="true"` / `pointer-events-none`
//! island wrapper (`inset-0`). Only the localized string and the exact badge
//! height cross the boundary as strict `{statusText, seat}` props.
//!
//! Colours mirror daisyUI 5.8.1's `.badge` with no colour variant in
//! `apps/web/src/styles.css`: `--badge-bg: var(--badge-color,
//! var(--color-base-100))`, `--badge-fg: var(--color-base-content)` and
//! `border: var(--border) solid var(--badge-color, var(--color-base-200))`.
//! OpenChat maps those to Rune `bg_app`, `text_primary` and `bg_surface`
//! (`--color-surface` is `--color-base-200`). All three are opaque in both
//! themes, so no precompositing is needed and `clear_color()` stays opaque.
//! `text_primary` reaches AA on `bg_app` in both themes (15.93:1 dark,
//! 18.94:1 light), so no ink adjustment is needed either.
//!
//! The island root is `.a11y_hidden()` with no tab stops: the host span owns
//! the status text for assistive tech and existing e2e queries.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, Color, El, row, text};

use crate::theme::Tokens;

/// daisyUI `.badge-sm` sets `--size: calc(var(--size-selector, .25rem) * 5)`
/// and `height: var(--size)`; `styles.css` pins `--size-selector: 0.25rem`
/// (4 px), so the border-box height is 20 px = 20 pt, single line only.
pub const SEAT: i32 = 20;
pub const MIN_SEAT: i32 = SEAT;
pub const MAX_SEAT: i32 = SEAT;

/// daisyUI `.badge-sm` typography: `font-size: .75rem` (12 px / 12 pt),
/// inherited weight 400 and Tailwind preflight's `line-height: 1.5` (18 pt).
pub const BADGE_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(18.0);

/// daisyUI `--radius-selector: 1rem` (16 px / 16 pt), mirrored by `radius-md`.
pub const RADIUS: f32 = 16.0;
/// daisyUI `--border: 1px`, mirrored in points.
pub const BORDER: f32 = 1.0;

/// Minimum WCAG AA contrast for the status ink on the badge fill.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubagentStatusBadgeProps {
    /// Already localized by the host via `t(subagentStatusKey(status))`.
    pub status_text: String,
    /// Exact host badge height in points (`badge-sm` = 20).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("subagent status badge needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("subagent status badge needs a non-empty `{name}`"));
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
            "subagent status badge `seat` must be the integer {SEAT} for `badge-sm`"
        )),
    }
}

/// Strict contract: exactly `{statusText, seat}`, no ids, events or credentials.
pub fn parse_props(raw: &str) -> Result<SubagentStatusBadgeProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("subagent status badge props must be an object".into()),
    };
    let props = SubagentStatusBadgeProps {
        status_text: required_non_empty(&value, "statusText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("subagent status badge needs exactly statusText and seat".into());
    }
    Ok(props)
}

pub struct SubagentStatusBadgeState {
    pub props: SubagentStatusBadgeProps,
}

impl SubagentStatusBadgeState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: SubagentStatusBadgeProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SubagentStatusBadgeProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SubagentStatusBadgeState,
    props: SubagentStatusBadgeProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque pill background mirroring daisyUI's `--color-base-100`
/// (`#000000` dark, `#fcfcfc` light) with Rune `bg_app` (`#0f1115` dark,
/// `#fcfcfc` light): the Rune theme's app canvas token is the semantic mirror
/// used by every other island, and is opaque in both appearances.
pub fn badge_fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque 1 pt border mirroring daisyUI's `--color-base-200`
/// (`#1b1b1b` dark, `#ffffff` light), which `styles.css` exposes as
/// `--color-surface` (`#161a21` dark, `#ffffff` light in Rune).
pub fn badge_border(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Status ink mirroring daisyUI's `--color-base-content` (`#ededed` dark,
/// `#0d0d0d` light) with Rune `text_primary` (`#e8ecf1` dark, `#0d0d0d`
/// light). The stock pair reaches AA on `badge_fill` in both themes
/// (15.93:1 dark, 18.94:1 light), so it is used directly without the ink
/// darkening/lightening needed by `banner_notice.rs` or `error_banner.rs`.
pub fn text_ink(t: &Tokens) -> Color {
    t.text_primary()
}

pub fn view(state: &SubagentStatusBadgeState, cx: &mut Cx<SubagentStatusBadgeState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    row()
        .key("subagent-status-badge")
        .test_id("subagent-status-badge")
        .w_full()
        .h_full()
        .center()
        .radius(RADIUS)
        .fill(badge_fill(&t))
        .border(BORDER, badge_border(&t))
        // The host span carries the localized status word; hiding the mirror
        // avoids duplicate announcements and adds no tab stops.
        .a11y_hidden()
        .child(
            text(state.props.status_text.clone())
                .key("subagent-status-badge-text")
                .test_id("subagent-status-badge-text")
                .font(BADGE_FONT)
                .color(text_ink(&t))
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SubagentStatusBadgeState {
    SubagentStatusBadgeState::from_props(
        parse_props(r#"{"statusText":"Running","seat":20}"#).expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_subagent_status_badge() {
    rune::run(rune::AppSpec::new(
        "OpenChat Subagent Status Badge",
        (100.0, SEAT as f32),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "subagent_status_badge_tests.rs"]
mod tests;
