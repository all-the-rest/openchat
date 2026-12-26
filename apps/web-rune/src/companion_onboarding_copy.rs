//! The active-step copy block of `CompanionOnboarding` as one Rune island
//! (#165, #261). The React host keeps the fixed overlay, `role="dialog"`
//! `aria-modal="true"` `aria-labelledby` panel, focus-on-open/returnFocus,
//! Escape/Tab handling, step header (`h2` + `aria-live` counter), close button,
//! step state, the whole `name` step, the `/apps` link, error alert, actions,
//! `create()` call, all `data-testid`s and i18n. For `intro`, `apps` and
//! `finish`, the island paints only that step's `h3` + `p` (+ finish summary)
//! over an opaque `bg_surface` canvas inside an `aria-hidden`
//! `pointer-events-none absolute inset-0` overlay covering that block alone.
//!
//! Props are strictly `{headingText, bodyText, summaryText, seat}`: all strings
//! host-resolved (`summaryText` is `companion.onboarding.finish.named` with
//! `{name}` interpolated host-side on `finish`, else `null`) and `seat` mirrors
//! `companionOnboardingCopySeat` in `CompanionOnboarding.tsx`. No step enum,
//! name field, ids or events cross the boundary: one island handles all copy
//! steps, updating props via `apply_props`. The `.a11y_hidden()` root has no
//! tab stops, so the host text remains the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `companionOnboardingCopySeat`.
pub const MIN_SEAT: i32 = 44;
pub const MAX_SEAT: i32 = 320;

/// Conservative code-point columns for the narrowest 246 pt copy column
/// (320 px − 32 `p-4` − 40 `p-5` − 2 border), mirrored by the host. At 18
/// heading columns each gets 13.67 pt > one em at 14 px (10.5 pt), leaving
/// margin for wide CJK and emoji; ZWJ sequences count component code points.
pub const HEADING_COLUMNS: usize = 18;
pub const BODY_COLUMNS: usize = 22;
pub const SUMMARY_COLUMNS: usize = 20;

/// React's `text-sm` / 20 pt line height with semibold, regular, medium weights.
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
pub const SUMMARY_FONT: TextStyle = TextStyle::new(14.0, 500.0).lh(20.0);

/// Host `mt-1` / `mt-2` margins and 20 pt `text-sm` lines.
pub const BODY_MARGIN: f32 = 4.0;
pub const SUMMARY_MARGIN: f32 = 8.0;
pub const HEADING_LINE: i32 = 20;
pub const BODY_LINE: i32 = 20;
pub const SUMMARY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for all three lines on the opaque `bg_surface`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompanionOnboardingCopyProps {
    /// Already localized `companion.onboarding.<step>.title`.
    pub heading_text: String,
    /// Already localized `companion.onboarding.<step>.body`.
    pub body_text: String,
    /// Already localized `companion.onboarding.finish.named` with the chosen
    /// name interpolated by the host; `None` for the `intro` and `apps` steps.
    pub summary_text: Option<String>,
    /// Exact host-computed copy height in points, 44..=320; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `companionOnboardingCopySeat`: 20 pt per line, `mt-1`
/// before the body and `mt-2` before the optional summary; `None` above 320 pt
/// so the host keeps DOM copy and omits the canvas, floored at 44 pt.
pub fn host_seat(heading: &str, body: &str, summary: Option<&str>) -> Option<i32> {
    let heading_lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let body_lines = body.chars().count().div_ceil(BODY_COLUMNS).max(1);
    let mut required = HEADING_LINE * heading_lines as i32
        + BODY_MARGIN as i32
        + BODY_LINE * body_lines as i32;
    if let Some(summary) = summary {
        let summary_lines = summary.chars().count().div_ceil(SUMMARY_COLUMNS).max(1);
        required += SUMMARY_MARGIN as i32 + SUMMARY_LINE * summary_lines as i32;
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
        .ok_or_else(|| format!("companion onboarding copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("companion onboarding copy needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn optional_non_empty(value: &Value, name: &str) -> Result<Option<String>, String> {
    match value.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) if !text.trim().is_empty() => Ok(Some(text.clone())),
        Some(Value::String(_)) => {
            Err(format!("companion onboarding copy `{name}` must be a non-empty string or null"))
        }
        Some(_) => Err(format!("companion onboarding copy `{name}` must be a string or null")),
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
            "companion onboarding copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `bodyText`, `summaryText` and `seat`,
/// rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<CompanionOnboardingCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("companion onboarding copy props must be an object".into()),
    };
    let props = CompanionOnboardingCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        summary_text: optional_non_empty(&value, "summaryText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err(
            "companion onboarding copy needs exactly headingText, bodyText, summaryText and seat"
                .into(),
        );
    }
    Ok(props)
}

pub struct CompanionOnboardingCopyState {
    pub props: CompanionOnboardingCopyProps,
}

impl CompanionOnboardingCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: CompanionOnboardingCopyProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: CompanionOnboardingCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut CompanionOnboardingCopyState,
    props: CompanionOnboardingCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card background matching the host's `bg-surface`, with no island
/// border (the host card's `border-subtle` stays sole).
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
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

pub fn view(state: &CompanionOnboardingCopyState, cx: &mut Cx<CompanionOnboardingCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No scroll viewport: the host sizes the seat from the wrapped line count.
    // Top-left aligned (no `center_y`, no `Align::Center`) to track the host
    // h3 / p / summary edges; every container and text node is `.a11y_hidden()`.
    let mut root = col()
        .key("companion-onboarding-copy").test_id("companion-onboarding-copy")
        .w_full().h_full().gap(0.0).fill(fill(&t)).a11y_hidden()
        .child(copy_line("companion-onboarding-copy-heading", p.heading_text.clone(), 0.0, HEADING_FONT, t.text_primary()))
        .child(copy_line("companion-onboarding-copy-body", p.body_text.clone(), BODY_MARGIN, BODY_FONT, t.text_secondary()));
    if let Some(summary) = &p.summary_text {
        root = root.child(copy_line(
            "companion-onboarding-copy-summary", summary.clone(), SUMMARY_MARGIN, SUMMARY_FONT, t.text_primary(),
        ));
    }
    root
}

/// Native preview uses the real en intro strings and their exact
/// `companionOnboardingCopySeat` result (164 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "An always-on helper",
    "bodyText": "Your Companion keeps one conversation across visits and works between chats. Nothing is sent until you write to it.",
    "summaryText": null,
    "seat": 164
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> CompanionOnboardingCopyState {
    CompanionOnboardingCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_companion_onboarding_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Companion Onboarding Copy", (246.0, seat), demo_state, view,
    ));
}

#[cfg(test)]
#[path = "companion_onboarding_copy_tests.rs"]
mod tests;
