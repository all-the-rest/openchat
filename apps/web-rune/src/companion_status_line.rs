//! The dot + status text of `CompanionStatusLine` as a Rune island (#165, #261).
//! The React host keeps `data-testid="companion-status"`, `data-status`, i18n
//! (`t(COMPANION_STATUS_KEY[status])`), the visible dot span (`aria-hidden`) and
//! the localized status text as the accessible fallback under the opaque canvas,
//! plus the absolute `aria-hidden="true"` / `pointer-events-none` overlay
//! (`inset-0`, a `<span>` with `group-hover:hidden`). Strict props
//! `{text, status, seat, selected}`: `status` is exactly `"active"` /
//! `"paused"` / `"waiting"`, `seat` is the exact 17 pt host `text-xs`
//! line-height seat (`--companion-status-seat`, mirrored by
//! `COMPANION_STATUS_SEAT` in `apps/web/src/companion/companion-status.ts`),
//! and `selected` mirrors the active NavLink row so the island precomposites
//! the `bg-selected` row tint instead of cutting a `bg_app` strip across it.
//!
//! The island row paints the 8 pt decorative dot (`radius-full`), a 4 pt gap
//! and single-line truncated text at `text-xs` (13 px / 17 px line height from
//! `apps/web/src/styles.css`). `text_muted` starts from the host token and is
//! mixed toward `text_primary` with `opaque_over` where it falls below AA on
//! the row background. Dot colors are the exact Rune `success` / `warning` /
//! `accent` tokens (decorative; the text label carries the status meaning).
//!
//! Accepted caveat: the host's `motion-safe:animate-pulse` on the waiting dot
//! has no Rune equivalent, so the waiting dot is static (the wave-4
//! running-dot pattern). Row hover is handled host-side: the overlay hides on
//! `group-hover` and the fallback ink switches to AA-safe `text-secondary`,
//! so the host `bg-hover` tint shows through. The pinned Rune light-theme
//! `success`/`warning` values differ from CSS `--color-success`/`--color-warning`
//! (#268).
//!
//! The island root is `.a11y_hidden()` with no tab stops: the host span owns
//! the accessible status text and existing `companion-status` queries.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, Color, El, el, row, text};

use crate::theme::{Tokens, opaque_over};

/// `styles.css --text-xs: 0.8125rem` (13 px) and
/// `--text-xs--line-height: 1.0625rem` (17 px); 1 CSS px = 1 Rune pt.
pub const TEXT_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Exact host span height in points, mirrored by `COMPANION_STATUS_SEAT` in
/// `apps/web/src/companion/companion-status.ts`.
pub const SEAT: i32 = 17;
pub const MIN_SEAT: i32 = SEAT;
pub const MAX_SEAT: i32 = SEAT;

/// Host `size-2` dot and `gap-1` spacing in the `text-xs` helper line.
pub const DOT_SIZE: f32 = 8.0;
pub const GAP: f32 = 4.0;

/// Minimum WCAG AA contrast for the status text on the row background.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Active,
    Paused,
    Waiting,
}

impl Status {
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw {
            "active" => Ok(Self::Active),
            "paused" => Ok(Self::Paused),
            "waiting" => Ok(Self::Waiting),
            other => Err(format!(
                "companion status line `status` must be \"active\", \"paused\" or \"waiting\", got {other:?}"
            )),
        }
    }

    /// Decorative dot ink mirroring host `COMPANION_STATUS_DOT`:
    /// `bg-success`, `bg-warning`, `bg-primary` (Rune `accent` is `#4f8cff`,
    /// the same value as CSS `--color-primary` in both themes).
    pub fn dot_color(self, t: &Tokens) -> Color {
        match self {
            Self::Active => t.success(),
            Self::Paused => t.warning(),
            Self::Waiting => t.accent(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompanionStatusLineProps {
    /// `t(COMPANION_STATUS_KEY[status])`, already host-localized; never empty.
    pub text: String,
    pub status: Status,
    /// Exact host span height in points (`17`).
    pub seat: i32,
    /// Active companion row: the island fill is the composited `bg-selected`
    /// tint instead of resting `bg_app`.
    pub selected: bool,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("companion status line needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("companion status line needs a non-empty `{name}`"));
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
            "companion status line `seat` must be the integer {SEAT} for the `text-xs` line-height"
        )),
    }
}

/// Strict contract: exactly `{text, status, seat, selected}`, no ids, events
/// or credentials.
pub fn parse_props(raw: &str) -> Result<CompanionStatusLineProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("companion status line props must be an object".into()),
    };
    let props = CompanionStatusLineProps {
        text: required_non_empty(&value, "text")?,
        status: Status::parse(
            value
                .get("status")
                .and_then(Value::as_str)
                .ok_or_else(|| "companion status line needs a string `status`".to_owned())?,
        )?,
        seat: seat(&value)?,
        selected: value
            .get("selected")
            .and_then(Value::as_bool)
            .ok_or_else(|| "companion status line needs a boolean `selected`".to_owned())?,
    };
    if fields.len() != 4 {
        return Err("companion status line needs exactly text, status, seat and selected".into());
    }
    Ok(props)
}

pub struct CompanionStatusLineState {
    pub props: CompanionStatusLineProps,
}

impl CompanionStatusLineState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: CompanionStatusLineProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: CompanionStatusLineProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut CompanionStatusLineState,
    props: CompanionStatusLineProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque companion-row background: resting `bg_app`, or the active row's
/// `bg_selected` precomposited over `bg_app` when `selected`, so Rune's
/// derived canvas `clear_color()` is opaque and matches the row tint.
pub fn fill(t: &Tokens, selected: bool) -> Color {
    if selected {
        opaque_over(t.bg_selected(), t.bg_app())
    } else {
        t.bg_app()
    }
}

/// Opaque AA-safe ink derived from the host's `text_muted`, mixed toward
/// `text_primary` with `opaque_over` when muted falls below 4.5:1 on ANY row
/// background (resting `bg_app` or the composited `bg_selected`/`bg_hover`
/// tints; muted reaches only 3.34:1 dark / 2.82:1 light on `bg_selected`,
/// even though dark muted passes on `bg_app` alone at 4.85:1).
pub fn text_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    let backgrounds = [
        fill(t, false),
        fill(t, true),
        opaque_over(t.bg_hover(), t.bg_app()),
    ];
    if backgrounds.iter().all(|bg| t.contrast(muted, *bg) >= MIN_TEXT_CONTRAST) {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &CompanionStatusLineState,
    cx: &mut Cx<CompanionStatusLineState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    row()
        .key("companion-status-line")
        .test_id("companion-status-line")
        .w_full()
        .h_full()
        .min_w(0.0)
        .center_y()
        .gap(GAP)
        .fill(fill(&t, p.selected))
        // The host span is the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            el()
                .key("companion-status-dot")
                .test_id("companion-status-dot")
                .size(DOT_SIZE, DOT_SIZE)
                .radius(t.radius_full())
                .fill(p.status.dot_color(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.text.clone())
                .key("companion-status-text")
                .test_id("companion-status-text")
                .truncate()
                .grow(1.0)
                .min_w(0.0)
                .font(TEXT_FONT)
                .color(text_ink(&t))
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> CompanionStatusLineState {
    CompanionStatusLineState::from_props(
        parse_props(r#"{"text":"Waiting for you","status":"waiting","seat":17,"selected":false}"#)
            .expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_companion_status_line() {
    rune::run(rune::AppSpec::new(
        "OpenChat Companion Status Line",
        (120.0, SEAT as f32),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "companion_status_line_tests.rs"]
mod tests;
