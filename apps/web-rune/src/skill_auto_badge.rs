//! The `badge badge-sm badge-outline` "Auto" pill of `SkillList` as a Rune
//! island (#165, #261). The React host keeps the `<div data-testid="apps-skill-auto"
//! title class="badge badge-sm badge-outline relative">`, its visible localized
//! `t("apps.auto")` text as the accessible name and fallback under the opaque
//! canvas, and the absolute `aria-hidden="true"` / `pointer-events-none` island
//! wrapper (`inset-0`). Only the localized badge text and the exact badge height
//! cross the boundary as strict `{text, seat}` props.
//!
//! Colours mirror daisyUI 5.8.1's `.badge` + `.badge-outline` in
//! `apps/web/src/styles.css`: `--badge-bg: #0000` (transparent, so the card's
//! `bg-surface` shows through), `.badge-outline` sets `color: var(--badge-color)`
//! and `border-color: currentColor`. With no `--badge-color` variant class the
//! custom property is undefined, so `color` falls back to the inherited
//! `--color-base-content` and the 1 px `var(--border)` outline is the same
//! full-alpha colour (not a reduced-alpha border). OpenChat maps those to Rune
//! `bg_surface` and `text_primary`. `--badge-bg` is precomposited over
//! `bg_surface` with [`crate::theme::opaque_over`] so `clear_color()` stays
//! opaque; `text_primary` reaches AA on `bg_surface` in both themes
//! (14.70:1 dark, 19.44:1 light), so no ink darkening is needed.
//!
//! The island root is `.a11y_hidden()` with no tab stops: the host div owns the
//! badge text and `title` hint for assistive tech and existing e2e queries.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, Color, El, row, text};

use crate::theme::{Tokens, opaque_over};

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

/// Minimum WCAG AA contrast for the outline ink on the badge fill.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SkillAutoBadgeProps {
    /// Already localized by the host via `t("apps.auto")`.
    pub text: String,
    /// Exact host badge height in points (`badge-sm` = 20).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("skill auto badge needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("skill auto badge needs a non-empty `{name}`"));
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
            "skill auto badge `seat` must be the integer {SEAT} for `badge-sm`"
        )),
    }
}

/// Strict contract: exactly `{text, seat}`, no ids, events or credentials.
pub fn parse_props(raw: &str) -> Result<SkillAutoBadgeProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("skill auto badge props must be an object".into()),
    };
    let props = SkillAutoBadgeProps {
        text: required_non_empty(&value, "text")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("skill auto badge needs exactly text and seat".into());
    }
    Ok(props)
}

pub struct SkillAutoBadgeState {
    pub props: SkillAutoBadgeProps,
}

impl SkillAutoBadgeState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: SkillAutoBadgeProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SkillAutoBadgeProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SkillAutoBadgeState,
    props: SkillAutoBadgeProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque fill mirroring daisyUI's `--badge-bg: #0000` (transparent) over the
/// skill card's `--color-surface` (`#1b1b1b` dark, `#ffffff` light), mapped to
/// Rune `bg_surface` (`#161a21` dark, `#ffffff` light). Precompositing the
/// transparent badge background over `bg_surface` keeps `clear_color()` opaque.
pub fn badge_fill(t: &Tokens) -> Color {
    let transparent = Color::srgb_u8(0, 0, 0).alpha(0.0);
    opaque_over(transparent, t.bg_surface())
}

/// Opaque 1 pt outline mirroring `.badge-outline`'s `border-color: currentColor`
/// where `--badge-color` is undefined, i.e. the inherited `--color-base-content`
/// (`#ededed` dark, `#0d0d0d` light) → Rune `text_primary`.
pub fn badge_border(t: &Tokens) -> Color {
    opaque_over(t.text_primary(), badge_fill(t))
}

/// Centered outline text mirroring the inherited `--color-base-content` →
/// Rune `text_primary`, which reaches AA on `badge_fill` in both themes
/// (14.70:1 dark, 19.44:1 light).
pub fn text_ink(t: &Tokens) -> Color {
    opaque_over(t.text_primary(), badge_fill(t))
}

pub fn view(state: &SkillAutoBadgeState, cx: &mut Cx<SkillAutoBadgeState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    row()
        .key("skill-auto-badge")
        .test_id("skill-auto-badge")
        .w_full()
        .h_full()
        .center()
        .radius(RADIUS)
        .fill(badge_fill(&t))
        .border(BORDER, badge_border(&t))
        // The host div carries the localized badge text and title hint; hiding
        // the mirror avoids duplicate announcements and adds no tab stops.
        .a11y_hidden()
        .child(
            text(state.props.text.clone())
                .key("skill-auto-badge-text")
                .test_id("skill-auto-badge-text")
                .font(BADGE_FONT)
                .color(text_ink(&t))
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SkillAutoBadgeState {
    SkillAutoBadgeState::from_props(
        parse_props(r#"{"text":"Auto","seat":20}"#).expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_skill_auto_badge() {
    rune::run(rune::AppSpec::new(
        "OpenChat Skill Auto Badge",
        (100.0, SEAT as f32),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "skill_auto_badge_tests.rs"]
mod tests;
