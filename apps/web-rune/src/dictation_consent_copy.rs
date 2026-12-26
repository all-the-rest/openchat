//! Title and body copy of the on-device speech-model consent dialog as one
//! Rune island (#165, #261). The React host keeps the sole native
//! `<dialog open aria-label={...} className="modal modal-open">`, the daisyUI
//! `.modal-box` shell (rounded corners, box-shadow, backdrop/top-layer
//! semantics), the `<h3>` and `<p>` accessible fallback copy, the path row,
//! download progress, busy/notice/error lines, and every interactive child —
//! `modal-action` with Download / Use server STT / Cancel buttons and all
//! `chooseLocal` / `chooseServer` / `decline` callbacks stay 100% host DOM.
//! When the conservative host estimate fits in 320 pt, the island paints only
//! the localized heading and body over an opaque `bg_app` canvas inside an
//! `aria-hidden` `pointer-events-none absolute inset-0` overlay covering only
//! that copy block (never `modal-action`, whose own `margin-top: 1.5rem` stays
//! host-owned). Oversized copy stays visible in the host DOM and no island is
//! mounted.
//!
//! Props are strictly `{titleText, bodyText, seat}`: both strings are
//! host-resolved via `t()` (`bodyText` interpolates
//! `formatBytes(STT_MODEL_TOTAL_BYTES)` host-side, so no byte count, progress,
//! audio or credential crosses as a separate field) and `seat` is the exact
//! integer from `dictationConsentCopySeat(titleText, bodyText)` in
//! `DictationFeedback.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat`
//! here. No ids, events or credentials cross the boundary. The root is
//! `.a11y_hidden()` with no tab stops and no scroll viewport, so the host
//! heading/body own the accessible representation and the dialog's choice
//! buttons keep focus and pointer hits. No border or shadow is repainted; the
//! host `.modal-box` keeps its rounded corners and shadow.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `dictationConsentCopySeat` in
/// `DictationFeedback.tsx`.
pub const MIN_SEAT: i32 = 86;
pub const MAX_SEAT: i32 = 320;

/// Conservative code-point columns for the narrowest 245 pt `.modal-box`
/// content column (320 px viewport × daisyUI `width: 91.6667%` = 293.3 px −
/// 48 pt daisyUI `padding: 1.5rem`; `.modal` itself has `padding: 0`),
/// mirrored by `DictationFeedback.tsx`. At 16 columns, each column gets
/// 15.3 pt; that exceeds one em for the 18 px (13.5 pt) `text-lg` title,
/// leaving margin for wide CJK and emoji glyphs. ZWJ sequences count their
/// component code points separately, which errs toward a taller seat.
pub const TITLE_COLUMNS: usize = 16;
/// At 15 columns, each column gets 16.3 pt, wider than one em of the 16 px
/// (12 pt) base body text.
pub const BODY_COLUMNS: usize = 15;
/// React's `text-lg font-bold` / `--text-lg--line-height` (18 px, 700, 28 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(18.0, 700.0).lh(28.0);
/// React's base-16 body / `--text-base--line-height` (16 px, 400, 26 px).
pub const BODY_FONT: TextStyle = TextStyle::new(16.0, 400.0).lh(26.0);

/// React's `p py-4` (16 pt each side → 32 pt vertical padding).
pub const BODY_PAD: f32 = 16.0;
pub const BODY_PAD_Y: i32 = 32;
pub const TITLE_LINE: i32 = 28;
pub const BODY_LINE: i32 = 26;

/// Minimum WCAG AA contrast for both lines on the opaque `bg_app` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DictationConsentCopyProps {
    /// Already localized `dictation.download.title`, e.g.
    /// "Download the speech model?" / "Sprachmodell herunterladen?".
    pub title_text: String,
    /// Already localized `dictation.download.body` with `{size}` interpolated
    /// by the host from `formatBytes(STT_MODEL_TOTAL_BYTES)`.
    pub body_text: String,
    /// Exact host-computed copy height in points, 86..=320; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `dictationConsentCopySeat(titleText, bodyText)` in
/// `DictationFeedback.tsx`: 28 pt per `text-lg` title line over 16
/// conservative columns, 32 pt `py-4` vertical padding, and 26 pt per base-16
/// body line over 15 columns. Return `None` when the uncapped height exceeds
/// 320 pt so the host can keep the DOM copy visible and omit the canvas;
/// otherwise return the required height, floored at 86 pt. The body already
/// includes the full host-formatted `{size}`, so its code-point count drives
/// line wrapping.
pub fn host_seat(title: &str, body: &str) -> Option<i32> {
    let title_lines = title.chars().count().div_ceil(TITLE_COLUMNS).max(1);
    let body_lines = body.chars().count().div_ceil(BODY_COLUMNS).max(1);
    let required = (TITLE_LINE * title_lines as i32)
        .saturating_add(BODY_PAD_Y)
        .saturating_add(BODY_LINE * body_lines as i32);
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
        .ok_or_else(|| format!("dictation consent copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("dictation consent copy needs a non-empty `{name}`"));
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
            "dictation consent copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `bodyText` and `seat`, rejecting extra
/// fields.
pub fn parse_props(raw: &str) -> Result<DictationConsentCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("dictation consent copy props must be an object".into()),
    };
    let props = DictationConsentCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("dictation consent copy needs exactly titleText, bodyText and seat".into());
    }
    Ok(props)
}

pub struct DictationConsentCopyState {
    pub props: DictationConsentCopyProps,
}

impl DictationConsentCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: DictationConsentCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: DictationConsentCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut DictationConsentCopyState,
    props: DictationConsentCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque `.modal-box` background (`--color-base-100`), with no island border
/// or shadow (the host dialog keeps its rounded corners and box-shadow).
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

pub fn view(state: &DictationConsentCopyState, cx: &mut Cx<DictationConsentCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so the opaque `bg_app` is used
    // directly. No scroll viewport and no `center_y()`: the host sizes the
    // seat from the wrapped line count, so every line fits inside the canvas
    // with no tab stops inside `aria-hidden`. Top- and left-aligned to mirror
    // the host h3 + p block. The p's `py-4` is carried by the body box's
    // `.py(BODY_PAD)`.
    col()
        .key("dictation-consent-copy")
        .test_id("dictation-consent-copy")
        .w_full()
        .h_full()
        .fill(fill(&t))
        // The host h3 / p are the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("dictation-consent-copy-title")
                .test_id("dictation-consent-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(TITLE_FONT)
                .color(t.text_primary())
                .a11y_hidden(),
        )
        .child(
            col()
                .key("dictation-consent-copy-body-box")
                .w_full()
                .py(BODY_PAD)
                .a11y_hidden()
                .child(
                    text(p.body_text.clone())
                        .key("dictation-consent-copy-body")
                        .test_id("dictation-consent-copy-body")
                        .w_full()
                        .min_w(0.0)
                        .wrap_anywhere()
                        .align(Align::Start)
                        .font(BODY_FONT)
                        .color(t.text_primary())
                        .a11y_hidden(),
                ),
        )
}

/// Native preview uses the real en locale strings with the host-formatted size
/// ("129 MB" from `formatBytes(STT_MODEL_TOTAL_BYTES)`) and their exact
/// `dictationConsentCopySeat` result (218 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Download the speech model?",
    "bodyText": "The 129 MB model runs only on this device. Audio never leaves it.",
    "seat": 218
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> DictationConsentCopyState {
    DictationConsentCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_dictation_consent_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Dictation Consent Copy",
        (245.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "dictation_consent_copy_tests.rs"]
mod tests;
