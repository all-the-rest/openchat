//! Host-default model copy block of `ModelsSettings` as one Rune island
//! (#165, #261). The React host keeps the `<div className="flex flex-col gap-6"
//! data-testid="settings-models">` frame, the `useHeadingFocus()` lifecycle,
//! the Wave-13 `models-settings-header-copy` island, the `models-status`
//! `role="status" aria-live="polite"` region, the loading / `role="alert"` +
//! `models-retry` branch, the browser-default hint, provider groups and model
//! rows, the `aria-label` on the section, `data-testid="host-default"` and
//! `data-testid="host-default-model"` (sole accessible/DOM fallback),
//! `useModelsSettings()` BFF round trips and all i18n. Only the `h3`, the
//! host-resolved status / display-label `<p>` and the honesty-rule hint `<p>`
//! are painted here, inside an `aria-hidden` overlay that covers that text
//! block alone and stops strictly inside the last `gap-6` child. When the
//! conservative host estimate exceeds 240 pt, the host keeps the `break-words`
//! DOM copy visible and does not mount the island.
//!
//! Props are strictly `{headingText, modelText, hintText, seat}`: all three
//! strings are host-resolved display strings (`settings.hostDefault`, the
//! already-localized loading / unavailable / unset text or the displayed host
//! model label, and `settings.hostDefaultHint`), and `seat` is the exact
//! integer from `modelsHostDefaultCopySeat(...)` in `ModelsSettings.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No model ids,
//! provider names, context limits, default flags, credentials or callbacks
//! cross the boundary. The root is `.a11y_hidden()` with no tab stops, so the
//! host section remains the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `modelsHostDefaultCopySeat` in
/// `ModelsSettings.tsx`.
pub const MIN_SEAT: i32 = 69;
pub const MAX_SEAT: i32 = 240;

/// Conservative code-point columns for the narrowest 288 pt settings column
/// (320 px viewport − 32 pt `SettingsLayout` `px-4`). Mirrored by
/// `ModelsSettings.tsx`. At 16 heading/model columns each gets 18.00 pt/col ≥
/// one full-width em of the 14 px `text-sm` size — extra conservative for
/// arbitrary localized host model labels. At 22 hint columns each gets
/// 13.09 pt/col ≥ one full-width em of the 13 px `text-xs` size. ZWJ emoji
/// sequences count their component code points separately, erring toward a
/// taller seat.
pub const HEADING_COLUMNS: usize = 16;
pub const MODEL_COLUMNS: usize = 16;
pub const HINT_COLUMNS: usize = 22;

/// React's `text-sm font-semibold` (14 px, 600, 20 px line), `text-sm` (14 px,
/// 400, 20 px line) and `text-xs` (13 px, 400, 17 px line).
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const MODEL_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
pub const HINT_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Host `mt-2` (8 pt), `mt-1` (4 pt) and the three line heights.
pub const MODEL_MARGIN: f32 = 8.0;
pub const HINT_MARGIN: f32 = 4.0;
pub const HEADING_LINE: i32 = 20;
pub const MODEL_LINE: i32 = 20;
pub const HINT_LINE: i32 = 17;

/// Minimum WCAG AA contrast for the heading, model and hint inks in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ModelsHostDefaultCopyProps {
    /// Already localized `settings.hostDefault`, e.g. "Host default model" /
    /// "Standardmodell des Hosts".
    pub heading_text: String,
    /// Host-resolved display string: `settings.loading`,
    /// `settings.hostDefaultUnavailable`, `settings.hostDefaultUnset` or the
    /// displayed `hostDefault.name` label.
    pub model_text: String,
    /// Already localized `settings.hostDefaultHint`.
    pub hint_text: String,
    /// Exact host-computed copy height in points, 69..=240; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `modelsHostDefaultCopySeat(headingText, modelText, hintText)`
/// in `ModelsSettings.tsx`: 20 pt per `text-sm` heading line over 16
/// conservative columns, 8 pt `mt-2`, 20 pt per `text-sm` model line over 16
/// columns, 4 pt `mt-1`, and 17 pt per `text-xs` hint line over 22 columns.
/// Return `None` when the uncapped height exceeds 240 pt so the host can keep
/// the `break-words` DOM copy visible and omit the canvas; otherwise return
/// the required height, floored at 69 pt.
pub fn host_seat(heading: &str, model: &str, hint: &str) -> Option<i32> {
    let heading_lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let model_lines = model.chars().count().div_ceil(MODEL_COLUMNS).max(1);
    let hint_lines = hint.chars().count().div_ceil(HINT_COLUMNS).max(1);
    let required = (HEADING_LINE as usize)
        .saturating_mul(heading_lines)
        .saturating_add(MODEL_MARGIN as usize)
        .saturating_add((MODEL_LINE as usize).saturating_mul(model_lines))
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
        .ok_or_else(|| format!("models host default copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("models host default copy needs a non-empty `{name}`"));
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
            "models host default copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `modelText`, `hintText` and `seat`,
/// rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<ModelsHostDefaultCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("models host default copy props must be an object".into()),
    };
    let props = ModelsHostDefaultCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        model_text: required_non_empty(&value, "modelText")?,
        hint_text: required_non_empty(&value, "hintText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err(
            "models host default copy needs exactly headingText, modelText, hintText and seat"
                .into(),
        );
    }
    Ok(props)
}

pub struct ModelsHostDefaultCopyState {
    pub props: ModelsHostDefaultCopyProps,
}

impl ModelsHostDefaultCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ModelsHostDefaultCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ModelsHostDefaultCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ModelsHostDefaultCopyState,
    props: ModelsHostDefaultCopyProps,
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

/// `text_secondary` clears WCAG AA on `bg_app` in both themes.
pub fn heading_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

pub fn model_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_app` (3.15:1 light, 4.85:1 dark). Mirrors
/// `models_settings_header_copy.rs`.
pub fn hint_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &ModelsHostDefaultCopyState,
    cx: &mut Cx<ModelsHostDefaultCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h3 / p.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("models-host-default-copy")
        .test_id("models-host-default-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("models-host-default-copy-heading")
                .test_id("models-host-default-copy-heading")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HEADING_FONT)
                .color(heading_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.model_text.clone())
                .key("models-host-default-copy-model")
                .test_id("models-host-default-copy-model")
                .mt(MODEL_MARGIN)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(MODEL_FONT)
                .color(model_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.hint_text.clone())
                .key("models-host-default-copy-hint")
                .test_id("models-host-default-copy-hint")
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
/// `modelsHostDefaultCopySeat` result (157 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Host default model",
    "modelText": "Not set",
    "hintText": "OpenCode chooses this on the host. Change it in the OpenCode configuration; OpenChat only reads it.",
    "seat": 157
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ModelsHostDefaultCopyState {
    ModelsHostDefaultCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_models_host_default_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Models Host Default Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "models_host_default_copy_tests.rs"]
mod tests;
