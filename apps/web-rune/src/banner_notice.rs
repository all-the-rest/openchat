//! Shell-wide offline / host-unreachable notice as one Rune visual island
//! (#165, #261). `OfflineBanner` and `HostStatusBanner` in `apps/web` both mount
//! `openchat-banner-notice` and keep the accessible `role="status"` region, the
//! safe-area padding, i18n strings and (for the host outage) the Retry button in
//! React. The island paints the warning triangle and the two localized lines on
//! an opaque precomposited tint; the React text underneath is the accessible
//! representation and the visible fallback when the wasm bundle cannot load.
//!
//! Props are deliberately plain: `titleText`, `hintText`, `tone` (`"danger"` or
//! `"warning"`) and an exact integer `seat` (56 pt for OfflineBanner; 56 pt fine
//! / 64 pt coarse for HostStatusBanner). No ids, events or credentials cross the
//! boundary. The root is `.a11y_hidden()` and contains no focusable nodes or tab
//! stops: focus stays with the host Retry button, so no 3 pt Rune focus-ring
//! slack is required inside the island.

use rune::rune_json::{self, Value};
use rune::tok::{TextStyle, type_};
use rune::{Cx, El, Color, col, row, text};

use crate::theme::{Tokens, opaque_over};

/// React's `text-sm font-medium` title (14 px, 500) and `text-xs` hint (12 px, 400).
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 500.0);
pub const HINT_FONT: TextStyle = TextStyle::new(12.0, 400.0);

/// Host seat bounds; mirrored by `BANNER_NOTICE_SEAT` in the React hosts.
pub const MIN_SEAT: i32 = 40;
pub const MAX_SEAT: i32 = 144;

/// Minimum WCAG AA contrast for both text lines on the composited tint.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    Danger,
    Warning,
}

impl Tone {
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw {
            "danger" => Ok(Self::Danger),
            "warning" => Ok(Self::Warning),
            other => Err(format!("banner notice `tone` must be \"danger\" or \"warning\", got {other:?}")),
        }
    }

    pub fn color(self, t: &Tokens) -> Color {
        match self {
            Self::Danger => t.danger(),
            Self::Warning => t.warning(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BannerNoticeProps {
    /// Already localized heading, e.g. "You are offline".
    pub title_text: String,
    /// Already localized second line, e.g. "Reconnect to continue".
    pub hint_text: String,
    pub tone: Tone,
    /// Exact host seat height in points.
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("banner notice needs a string `{name}`"))?;
    if text.is_empty() {
        return Err(format!("banner notice needs a non-empty `{name}`"));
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
        _ => Err(format!("banner notice `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}")),
    }
}

pub fn parse_props(raw: &str) -> Result<BannerNoticeProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    if !matches!(value, Value::Object(_)) {
        return Err("banner notice props must be an object".into());
    }
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("banner notice props must be an object".into()),
    };
    let props = BannerNoticeProps {
        title_text: required_non_empty(&value, "titleText")?,
        hint_text: required_non_empty(&value, "hintText")?,
        tone: Tone::parse(
            value
                .get("tone")
                .and_then(Value::as_str)
                .ok_or_else(|| "banner notice needs a string `tone`".to_owned())?,
        )?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err("banner notice needs exactly titleText, hintText, tone and seat".into());
    }
    Ok(props)
}

pub struct BannerNoticeState {
    pub props: BannerNoticeProps,
}

impl BannerNoticeState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: BannerNoticeProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: BannerNoticeProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut BannerNoticeState,
    props: BannerNoticeProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque tint matching React's `bg-error/10` / `bg-warning/10` over `bg-app`.
/// Rune derives the canvas clear colour from the root fill and clears unpainted
/// seats to opaque black, so a translucent light token must be precomposited.
pub fn tone_fill(t: &Tokens, tone: Tone) -> Color {
    opaque_over(tone.color(t).alpha(0.1), t.bg_app())
}

/// Opaque border matching React's `border-error/40` / `border-warning/40`.
pub fn tone_border(t: &Tokens, tone: Tone) -> Color {
    opaque_over(tone.color(t).alpha(0.4), t.bg_app())
}

/// Opaque AA-safe text ink for both lines. Full `t.danger()` / `t.warning()`
/// reaches 4.5:1 on its tint in every case except the pinned light `warning`
/// token (`#d29922`, 2.26:1 on `#f8f2e6`); there the tone is darkened with the
/// opaque `text_primary` token (5.10:1) rather than used translucently.
pub fn text_ink(t: &Tokens, tone: Tone) -> Color {
    let accent = tone.color(t);
    let tint = tone_fill(t, tone);
    if t.contrast(accent, tint) >= MIN_TEXT_CONTRAST {
        accent
    } else {
        opaque_over(accent.alpha(0.60), t.text_primary())
    }
}

pub fn view(state: &BannerNoticeState, cx: &mut Cx<BannerNoticeState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let fill = tone_fill(&t, p.tone);
    let border = tone_border(&t, p.tone);
    let ink = text_ink(&t, p.tone);
    row()
        .key("banner-notice")
        .test_id("banner-notice")
        .w_full()
        .h_full()
        .center_y()
        .gap(12.0)
        .px(12.0)
        .py(4.0)
        .fill(fill)
        .border(1.0, border)
        // The host React text is the sole accessible representation; hiding the
        // mirror avoids duplicating the notice and adds no tab stops.
        .a11y_hidden()
        .child(
            text("⚠")
                .key("banner-notice-icon")
                .font(type_::LABEL)
                // Use the AA ink, not the raw light `warning` token (2.26:1).
                .color(ink)
                .a11y_hidden(),
        )
        .child(
            col()
                .key("banner-notice-text")
                .grow(1.0)
                .min_w(0.0)
                .gap(0.0)
                .a11y_hidden()
                .child(
                    text(p.title_text.clone())
                        .key("banner-notice-title")
                        .test_id("banner-notice-title")
                        .w_full()
                        .min_w(0.0)
                        .wrap_anywhere()
                        .font(TITLE_FONT)
                        .color(ink)
                        .a11y_hidden(),
                )
                .child(
                    text(p.hint_text.clone())
                        .key("banner-notice-hint")
                        .test_id("banner-notice-hint")
                        .w_full()
                        .min_w(0.0)
                        .wrap_anywhere()
                        .font(HINT_FONT)
                        .color(ink)
                        .a11y_hidden(),
                ),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> BannerNoticeState {
    BannerNoticeState::from_props(
        parse_props(
            r#"{
                "titleText": "OpenCode host not reachable",
                "hintText": "The app is running, but the OpenCode host did not answer.",
                "tone": "warning",
                "seat": 64
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_banner_notice() {
    rune::run(rune::AppSpec::new(
        "OpenChat Banner Notice",
        (390.0, 64.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "banner_notice_tests.rs"]
mod tests;
