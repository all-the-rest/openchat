//! Heading and description copy of `FirstRunCard` as one Rune island
//! (#165, #261). The React host keeps the sole `<h2 id="first-run-title">`
//! (the section's `aria-labelledby` target), the localized fallback `<p>`,
//! the card's `border-subtle` / `rounded-card` framing and every interactive
//! child — provider catalogue, method forms, OAuth, notices and the verify
//! row stay React/DOM untouched. The island paints only the localized title
//! and description over an opaque `bg_surface` canvas inside an `aria-hidden`
//! overlay sized to `--first-run-header-seat`, covering the header block only.
//!
//! Props are strictly `{titleText, bodyText, seat}`: both strings are
//! host-resolved via `t()` and `seat` is the exact integer from
//! `firstRunHeaderSeat(titleText, bodyText)` in `FirstRunCard.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No ids, events or credentials
//! cross the boundary. The root is `.a11y_hidden()` with no focusable nodes,
//! so the host h2 stays the sole accessible heading. No scroll viewport: the
//! host-sized seat covers every wrapped line in the narrowest 320 px column.
//! Left- and top-aligned (no `center_y()` — see wave-6 R2 lesson): the column
//! tracks the host h2 / p top and left edges even when the conservative seat
//! exceeds the laid-out need.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `firstRunHeaderSeat` in
/// `FirstRunCard.tsx`.
pub const MIN_SEAT: i32 = 52;
pub const MAX_SEAT: i32 = 320;

/// Conservative character columns for the narrowest 248 pt text column
/// (320 px viewport − 32 pt dock/landing `ps/pe-[max(1rem,...)]` − 40 pt card
/// `p-5`), mirrored by `FirstRunCard.tsx`.
pub const TITLE_COLUMNS: usize = 22; // 248 / ~11 pt per glyph at 18 px semibold
pub const BODY_COLUMNS: usize = 25; // 248 / ~9.9 pt per glyph at 14 px regular
/// React's `text-lg` / `--text-lg--line-height` (18 px, 600, 28 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(18.0, 600.0).lh(28.0);
/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// React's `mt-1` between the heading and the description.
const GAP: f32 = 4.0;
const TITLE_LINE: i32 = 28;
const BODY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for both lines on the opaque `bg_surface` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FirstRunHeaderProps {
    /// Already localized `firstRun.title`, e.g. "Connect a provider".
    pub title_text: String,
    /// Already localized `firstRun.description`.
    pub body_text: String,
    /// Exact host-computed header height in points, 52..=320.
    pub seat: i32,
}

/// Exact mirror of `firstRunHeaderSeat(titleText, bodyText)` in
/// `FirstRunCard.tsx`: 28 pt per `text-lg` title line over 22 conservative
/// columns, 4 pt `mt-1`, 20 pt per `text-sm` body line over 25 conservative
/// columns, clamped to 52..=320 pt.
pub fn host_seat(title: &str, body: &str) -> i32 {
    let title_lines = (title.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS;
    let body_lines = (body.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS;
    (TITLE_LINE * title_lines.max(1) as i32
        + GAP as i32
        + BODY_LINE * body_lines.max(1) as i32)
        .clamp(MIN_SEAT, MAX_SEAT)
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("first-run header needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("first-run header needs a non-empty `{name}`"));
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
            "first-run header `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `bodyText` and `seat`, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<FirstRunHeaderProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("first-run header props must be an object".into()),
    };
    let props = FirstRunHeaderProps {
        title_text: required_non_empty(&value, "titleText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("first-run header needs exactly titleText, bodyText and seat".into());
    }
    Ok(props)
}

pub struct FirstRunHeaderState {
    pub props: FirstRunHeaderProps,
}

impl FirstRunHeaderState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: FirstRunHeaderProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: FirstRunHeaderProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut FirstRunHeaderState,
    props: FirstRunHeaderProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card background, matching the host section's `bg-surface`
/// (the island paints no border of its own).
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

pub fn view(state: &FirstRunHeaderState, cx: &mut Cx<FirstRunHeaderState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so the opaque `bg_surface` is used
    // directly. No scroll viewport: the host sizes the seat from the wrapped
    // line count, so every line fits inside the canvas with no tab stops
    // inside `aria-hidden`. No `center_y()` (wave-6 R2): the column stays
    // top- and left-aligned so the island tracks the host `<h2>` and `<p>`
    // even when the conservative seat exceeds the laid-out need.
    col()
        .key("first-run-header")
        .test_id("first-run-header")
        .w_full()
        .h_full()
        .gap(GAP)
        .fill(fill(&t))
        // The host h2 / p are the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("first-run-header-title")
                .test_id("first-run-header-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(TITLE_FONT)
                .color(t.text_primary())
                .a11y_hidden(),
        )
        .child(
            text(p.body_text.clone())
                .key("first-run-header-body")
                .test_id("first-run-header-body")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(t.text_secondary())
                .a11y_hidden(),
        )
}

/// Preview uses the real en locale strings and their exact
/// `firstRunHeaderSeat` result (92 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Connect a provider",
    "bodyText": "No model is available yet. Connect a provider to start chatting.",
    "seat": 92
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> FirstRunHeaderState {
    FirstRunHeaderState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_first_run_header() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat First Run Header",
        (248.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "first_run_header_tests.rs"]
mod tests;
