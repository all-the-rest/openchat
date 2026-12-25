//! The visual icon and message of `ConnectionNotice` as one Rune island
//! (#165, #261). The React host keeps both always-mounted `aria-live` regions
//! (`connection-lost` assertive / `connection-reconnected` polite), their
//! `empty:absolute` hidden behaviour, focus tracking/restore effects, the
//! dismiss / sign-in buttons, timers, all i18n strings and the visible `<p>`
//! text plus `AlertIcon`/`CheckIcon` fallback under the opaque canvas. The
//! island paints the matching icon, tint and message text (no border of its
//! own — the host notice border stays sole), and is a11y-hidden with no tab
//! stops so every live-region and focus query stays on the host.
//!
//! Props are strictly `{text, tone, seat}`: `tone` is `"warning"` (outage,
//! alert triangle) or `"success"` (recovery, check mark) and determines both
//! the icon and the colours; no ids, events, labels or credentials cross the
//! boundary. The host computes the exact integer `seat` from the wrapped line
//! count of the actual notice text (`connectionNoticeSeat(text, coarse,
//! signInAction)` in `ConnectionNotice.tsx`; 15 columns, or 10 for the wider
//! header-mode sign-in action, 20 pt per line + 18 pt padding/border, floors
//! 40 fine / 48 coarse, capped at 300) and fixes the
//! visible region height to it. Translucent React tokens are precomposited over
//! `bg_app` with `crate::theme::opaque_over` so Rune's canvas clear colour
//! stays opaque; both text and icon use opaque AA ink in every theme.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, Color, El, LineCap, Shape, canvas, row, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds; mirrored by `connectionNoticeSeat` in `ConnectionNotice.tsx`.
pub const MIN_SEAT: i32 = 40;
pub const MAX_SEAT: i32 = 300;

/// React's `text-sm` / `text-sm--line-height` (14 px / 20 px, 400).
pub const MESSAGE_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// React's `size-4` `AlertIcon` / `CheckIcon` (16 pt square).
pub const GLYPH_SIZE: f32 = 16.0;
/// Base icons use `strokeWidth=1.8` in a 24×24 viewBox: 1.2 pt at 16 pt.
pub const STROKE_WIDTH: f32 = 1.8 * GLYPH_SIZE / 24.0;
/// `AlertIcon` in `apps/web/src/components/icons.tsx`, in a 24×24 viewBox.
pub const ALERT_PATH: &str = "M12 3 2.5 20h19L12 3Z M12 9v5 M12 17h.01";
/// `CheckIcon` in `apps/web/src/components/icons.tsx`, in a 24×24 viewBox.
pub const CHECK_PATH: &str = "m4 12 5 5L20 6";

/// Root vertical padding, matching React's `px-3 py-2`.
const PAD_X: f32 = 12.0;
const PAD_Y: f32 = 8.0;
const GAP: f32 = 12.0;

/// Minimum WCAG AA contrast for the message ink and icon on the tint.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    /// Connection lost: `AlertIcon` + `bg-warning/10` / `border-warning/40`.
    Warning,
    /// Reconnected: `CheckIcon` + `bg-success/10` / `border-success/40`.
    Success,
}

impl Tone {
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw {
            "warning" => Ok(Self::Warning),
            "success" => Ok(Self::Success),
            other => Err(format!(
                "connection notice `tone` must be \"warning\" or \"success\", got {other:?}"
            )),
        }
    }

    pub fn color(self, t: &Tokens) -> Color {
        match self {
            Self::Warning => t.warning(),
            Self::Success => t.success(),
        }
    }

    /// SVG path data in the 24×24 viewBox, mirroring `icons.tsx`.
    pub fn path(self) -> &'static str {
        match self {
            Self::Warning => ALERT_PATH,
            Self::Success => CHECK_PATH,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConnectionNoticeProps {
    /// Already localized by the host; never empty.
    pub text: String,
    /// Selects both the icon and the semantic colour.
    pub tone: Tone,
    /// Exact host-computed canvas height in points, 40..=300.
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("connection notice needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("connection notice needs a non-empty `{name}`"));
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
            "connection notice `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `text`, `tone` and `seat`, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<ConnectionNoticeProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("connection notice props must be an object".into()),
    };
    let props = ConnectionNoticeProps {
        text: required_non_empty(&value, "text")?,
        tone: Tone::parse(
            value
                .get("tone")
                .and_then(Value::as_str)
                .ok_or_else(|| "connection notice needs a string `tone`".to_owned())?,
        )?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("connection notice needs exactly text, tone and seat".into());
    }
    Ok(props)
}

pub struct ConnectionNoticeState {
    pub props: ConnectionNoticeProps,
}

impl ConnectionNoticeState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: ConnectionNoticeProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ConnectionNoticeProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ConnectionNoticeState,
    props: ConnectionNoticeProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque tint matching React's `bg-warning/10` / `bg-success/10` over `bg_app`.
/// Rune derives the canvas clear colour from the root fill and clears unpainted
/// seats to opaque black, so a translucent light token must be precomposited.
pub fn tone_fill(t: &Tokens, tone: Tone) -> Color {
    opaque_over(tone.color(t).alpha(0.1), t.bg_app())
}

/// Opaque border matching React's `border-warning/40` / `border-success/40`.
pub fn tone_border(t: &Tokens, tone: Tone) -> Color {
    opaque_over(tone.color(t).alpha(0.4), t.bg_app())
}

/// Opaque AA-safe ink for both the message and the icon. The pinned light
/// `warning` (`#d29922`, 2.26:1) and `success` (`#3fb950`, 2.27:1) tokens fall
/// below AA on their own tints, so both are darkened toward `text_primary`
/// (5.10:1 / 5.13:1) while dark themes use the full opaque semantic token.
pub fn text_ink(t: &Tokens, tone: Tone) -> Color {
    let accent = tone.color(t);
    let fill = tone_fill(t, tone);
    if t.contrast(accent, fill) >= MIN_TEXT_CONTRAST {
        accent
    } else {
        opaque_over(accent.alpha(0.60), t.text_primary())
    }
}

/// Strokes the tone's `AlertIcon` or `CheckIcon` from the 24×24 viewBox onto
/// the 16×16 canvas in `color`.
pub fn glyph_shape(tone: Tone, color: Color) -> Shape {
    Shape::new()
        .view_box(24.0, 24.0)
        .stroke_svg(tone.path(), STROKE_WIDTH, LineCap::Round, color)
}

pub fn view(state: &ConnectionNoticeState, cx: &mut Cx<ConnectionNoticeState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let fill = tone_fill(&t, p.tone);
    // No island border: the host notice div's warning/success border is the
    // sole border (an island border would double it inside the overlay).
    let ink = text_ink(&t, p.tone);
    // No scroll viewport: the host sizes the seat from the wrapped line count,
    // so every line fits inside the canvas (a pointer-only scroll region inside
    // `aria-hidden` would make wrapped lines unreachable).

    row()
        .key("connection-notice")
        .test_id("connection-notice")
        .w_full()
        .h_full()
        .center_y()
        .gap(GAP)
        .px(PAD_X)
        .py(PAD_Y)
        .radius(t.radius_md())
        .fill(fill)
        // The host live regions own the accessible text and action button;
        // hiding the mirror avoids duplicate announcements and adds no tab stops.
        .a11y_hidden()
        .child(
            canvas(glyph_shape(p.tone, ink))
                .key("connection-notice-icon")
                .size(GLYPH_SIZE, GLYPH_SIZE)
                .a11y_hidden(),
        )
        .child(
            text(p.text.clone())
                .key("connection-notice-text")
                .test_id("connection-notice-text")
                .grow(1.0)
                .min_w(0.0)
                .wrap_anywhere()
                .font(MESSAGE_FONT)
                .color(ink)
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ConnectionNoticeState {
    ConnectionNoticeState::from_props(
        parse_props(r#"{"text":"Connection lost — reconnecting…","tone":"warning","seat":58}"#)
            .expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_connection_notice() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Connection Notice",
        (390.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "connection_notice_tests.rs"]
mod tests;
