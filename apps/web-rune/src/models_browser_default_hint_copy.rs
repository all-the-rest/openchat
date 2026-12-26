//! Standalone `text-xs text-muted` browser-default hint of `ModelsSettings` on
//! `/settings/models` as one Rune island (#165, #261). The React host keeps the
//! `<div data-testid="settings-models" class="flex flex-col gap-6">` frame,
//! `useHeadingFocus()`, the Wave-13 `models-settings-header-copy` island, the
//! `models-status` live region, the loading / `models-retry` error branch,
//! the provider groups with model rows and `model-set-default` /
//! `model-clear-default` buttons, the Wave-14
//! `models-host-default-copy` island, `useModelsSettings()` and all i18n. Only
//! the standalone hint `<p>` is painted here, inside an `aria-hidden` overlay
//! covering that paragraph alone; the 24 pt `gap-6` on both sides keeps the
//! overlay strictly clear of the `model-clear-default` button and the Wave-14
//! host-default island. When the conservative host estimate exceeds 160 pt,
//! the host keeps the `break-words` DOM copy visible and does not mount the
//! island rather than clipping it.
//!
//! Props are strictly `{hintText, seat}`: `hintText` is host-resolved via
//! `t("settings.modelsBrowserDefaultHint")`, and `seat` is the exact integer
//! from `modelsBrowserDefaultHintCopySeat(hintText)` in `ModelsSettings.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No model ids,
//! provider names, default flags, callbacks or events cross the boundary. The
//! root is `.a11y_hidden()` with no tab stops, so the host `<p>` remains the
//! sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `modelsBrowserDefaultHintCopySeat`
/// in `ModelsSettings.tsx`.
pub const MIN_SEAT: i32 = 17;
pub const MAX_SEAT: i32 = 160;

/// Conservative code-point columns for the narrowest 288 pt settings column
/// (320 px viewport − 32 pt `SettingsLayout` `px-4`). Mirrored by
/// `ModelsSettings.tsx`. At 22 columns each gets 13.09 pt/col, wider than one
/// full-width 13 px glyph advance (`text-xs`), so CJK and emoji copy cannot be
/// under-seated. ZWJ emoji sequences count their component code points
/// separately, erring toward a taller seat.
pub const HINT_COLUMNS: usize = 22;

/// React's `text-xs` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const HINT_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);
pub const HINT_LINE: i32 = 17;

/// Minimum WCAG AA contrast for the muted ink on `bg_app`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ModelsBrowserDefaultHintCopyProps {
    /// Already localized `settings.modelsBrowserDefaultHint`.
    pub hint_text: String,
    /// Exact host-computed copy height in points, 17..=160; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `modelsBrowserDefaultHintCopySeat(hintText)` in
/// `ModelsSettings.tsx`: 17 pt per `text-xs` line over 22 conservative columns.
/// Return `None` when the uncapped height exceeds 160 pt so the host can keep
/// the `break-words` DOM hint visible and omit the canvas; otherwise return the
/// required height, floored at 17 pt (the formula minimum).
pub fn host_seat(hint: &str) -> Option<i32> {
    let lines = hint.chars().count().div_ceil(HINT_COLUMNS).max(1);
    let required = HINT_LINE as usize * lines;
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
        .ok_or_else(|| format!("models browser default hint copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("models browser default hint copy needs a non-empty `{name}`"));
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
            "models browser default hint copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `hintText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<ModelsBrowserDefaultHintCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("models browser default hint copy props must be an object".into()),
    };
    let props = ModelsBrowserDefaultHintCopyProps {
        hint_text: required_non_empty(&value, "hintText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("models browser default hint copy needs exactly hintText and seat".into());
    }
    Ok(props)
}

pub struct ModelsBrowserDefaultHintCopyState {
    pub props: ModelsBrowserDefaultHintCopyProps,
}

impl ModelsBrowserDefaultHintCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ModelsBrowserDefaultHintCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ModelsBrowserDefaultHintCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ModelsBrowserDefaultHintCopyState,
    props: ModelsBrowserDefaultHintCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque app background matching the host `bg_app`; the island paints no
/// border, so the surrounding React frame stays sole.
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_app` (3.15:1 light). Mirrors
/// `agents_browser_default_hint_copy.rs` / `data_settings_note_copy.rs`.
pub fn hint_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &ModelsBrowserDefaultHintCopyState,
    cx: &mut Cx<ModelsBrowserDefaultHintCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host `<p>`.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("models-browser-default-hint-copy")
        .test_id("models-browser-default-hint-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.hint_text.clone())
                .key("models-browser-default-hint-copy-text")
                .test_id("models-browser-default-hint-copy-text")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HINT_FONT)
                .color(hint_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale string and its exact
/// `modelsBrowserDefaultHintCopySeat` result (68 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "hintText": "This choice applies only in this browser; the host default below is unchanged.",
    "seat": 68
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ModelsBrowserDefaultHintCopyState {
    ModelsBrowserDefaultHintCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_models_browser_default_hint_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Models Browser Default Hint Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "models_browser_default_hint_copy_tests.rs"]
mod tests;
