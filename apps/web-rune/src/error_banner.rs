//! The visual alert icon and message of `ErrorBanner` as one Rune island
//! (#165, #261). The React host keeps `role="alert"`, the `mb-2` wrapper,
//! its visible `<p>{message}</p>` fallback/mirror under the opaque canvas,
//! `onDismiss` and the localized dismiss button (`t("chat.dismiss")`,
//! coarse 44 pt target). The island paints the warning triangle, the tint,
//! the border and the message text, and is a11y-hidden with no tab stops so
//! every text / alert query stays on the host.
//!
//! Rune derives the canvas clear colour from the root fill and clears
//! unpainted seats to opaque black, so the translucent React tokens
//! `bg-error/10` and `border-error/40` are precomposited over `bg_app` with
//! `crate::theme::opaque_over`. Props are strictly `{message, seat}`: no ids,
//! events, labels or credentials cross the boundary. The host computes the
//! exact integer `seat` (40 pt fine / 48 pt coarse pointer; see
//! `ErrorBanner.tsx`), 32..=300.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, Color, El, LineCap, ScrollSpec, Shape, canvas, col, row, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds; mirrored by `ERROR_BANNER_SEAT` in `ErrorBanner.tsx`.
pub const MIN_SEAT: i32 = 32;
pub const MAX_SEAT: i32 = 300;

/// React's `text-sm` / `text-sm--line-height` (14 px / 20 px, 400).
pub const MESSAGE_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// React's `size-4` `AlertIcon` (16 pt square).
pub const GLYPH_SIZE: f32 = 16.0;
/// Base icons use `strokeWidth=1.8` in a 24×24 viewBox: 1.2 pt at 16 pt.
pub const STROKE_WIDTH: f32 = 1.8 * GLYPH_SIZE / 24.0;
/// `AlertIcon` in `apps/web/src/components/icons.tsx`, in a 24×24 viewBox.
pub const ALERT_PATH: &str = "M12 3 2.5 20h19L12 3Z M12 9v5 M12 17h.01";

/// Root border and vertical padding, matching React's `px-3 py-2`.
const BORDER: f32 = 1.0;
const PAD_X: f32 = 12.0;
const PAD_Y: f32 = 8.0;
const GAP: f32 = 12.0;

/// Minimum WCAG AA contrast for the message ink on the composited tint.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ErrorBannerProps {
    /// Already localized by the host; never empty.
    pub message: String,
    /// Exact host-computed canvas height in points, 32..=300.
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("error banner needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("error banner needs a non-empty `{name}`"));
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
            "error banner `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `message` and `seat`, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<ErrorBannerProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("error banner props must be an object".into()),
    };
    let props = ErrorBannerProps {
        message: required_non_empty(&value, "message")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("error banner needs exactly message and seat".into());
    }
    Ok(props)
}

pub struct ErrorBannerState {
    pub props: ErrorBannerProps,
}

impl ErrorBannerState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: ErrorBannerProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ErrorBannerProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ErrorBannerState,
    props: ErrorBannerProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque tint matching React's `bg-error/10` over `bg_app`. A translucent
/// root would derive a black canvas clear colour in the light theme and clear
/// unpainted seats to opaque black.
pub fn tint(t: &Tokens) -> Color {
    opaque_over(t.danger().alpha(0.1), t.bg_app())
}

/// Opaque border matching React's `border-error/40` over `bg_app`.
pub fn border(t: &Tokens) -> Color {
    opaque_over(t.danger().alpha(0.4), t.bg_app())
}

/// Opaque AA-safe message ink. Full `t.danger()` reaches 4.78:1 in light and
/// 5.14:1 in dark on the composited tint; if a token change ever breaks AA,
/// derive an opaque ink by mixing `danger` with `text_primary` instead.
pub fn text_ink(t: &Tokens) -> Color {
    let accent = t.danger();
    if t.contrast(accent, tint(t)) >= MIN_TEXT_CONTRAST {
        accent
    } else {
        opaque_over(accent.alpha(0.60), t.text_primary())
    }
}

/// Strokes `AlertIcon` from the 24×24 viewBox onto the 16×16 canvas in `color`.
pub fn glyph_shape(color: Color) -> Shape {
    Shape::new()
        .view_box(24.0, 24.0)
        .stroke_svg(ALERT_PATH, STROKE_WIDTH, LineCap::Round, color)
}

pub fn view(state: &ErrorBannerState, cx: &mut Cx<ErrorBannerState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let fill = tint(&t);
    let edge = border(&t);
    let ink = text_ink(&t);
    // Keep a short message on one line and cap a long one inside the seat.
    let viewport_cap = (p.seat as f32 - 2.0 * PAD_Y - 2.0 * BORDER).max(14.0);

    row()
        .key("error-banner")
        .test_id("error-banner")
        .w_full()
        .h_full()
        .center_y()
        .gap(GAP)
        .px(PAD_X)
        .py(PAD_Y)
        .radius(t.radius_md())
        .fill(fill)
        .border(BORDER, edge)
        // The host alert owns the accessible text and dismiss button; hiding
        // the mirror avoids duplicate announcements and adds no tab stops.
        .a11y_hidden()
        .child(
            canvas(glyph_shape(t.danger()))
                .key("error-banner-icon")
                .size(GLYPH_SIZE, GLYPH_SIZE)
                .a11y_hidden(),
        )
        .child(
            col()
                .key("error-banner-viewport")
                .grow(1.0)
                .min_w(0.0)
                .h_fit()
                .max_h(viewport_cap)
                .scroll(ScrollSpec::default())
                .a11y_hidden()
                .child(
                    text(p.message.clone())
                        .key("error-banner-message")
                        .test_id("error-banner-message")
                        .w_full()
                        .min_w(0.0)
                        .wrap_anywhere()
                        .font(MESSAGE_FONT)
                        .color(ink)
                        .a11y_hidden(),
                ),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ErrorBannerState {
    ErrorBannerState::from_props(
        parse_props(r#"{"message":"The host did not answer.","seat":40}"#)
            .expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_error_banner() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Error Banner",
        (390.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "error_banner_tests.rs"]
mod tests;
