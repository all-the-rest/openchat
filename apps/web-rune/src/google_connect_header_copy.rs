//! Header copy of `GoogleConnectCard` on `/apps` as one Rune island (#165, #261).
//! The React host keeps the `<section data-testid="apps-google-card"
//! aria-labelledby="apps-google-heading" aria-busy>` framing, the `<h2
//! id="apps-google-heading" ref={headingRef} tabIndex={-1}>` fallback focus
//! target, the `break-words` DOM copy, the settled/load/status/busy branching,
//! the `connectingStatus` spinner and `role="status"` lines, `ErrorBanner` +
//! Retry, all three status branches and scopes list, the connect/reconnect/
//! disconnect buttons, `GoogleDisconnectDialog`, `api.googleLoginUrl()` /
//! OAuth redirect and all i18n. Only the `gap-2` h2 + description block is
//! painted here, inside an `aria-hidden` overlay sized to that block alone so
//! it ends strictly before the status, loading, error and button branches in
//! every card state. When the conservative host estimate exceeds 220 pt, the
//! host keeps the DOM copy visible and does not mount the island.
//!
//! Props are strictly `{titleText, descriptionText, seat}`: both strings are
//! host-resolved via `t()` (no ids, events, login URL, account email, scopes or
//! tokens cross the boundary), and `seat` is the exact integer from
//! `googleConnectHeaderCopySeat(title, description)` in `GoogleConnectCard.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. The root is
//! `.a11y_hidden()` with no tab stops, so the host h2 / p remain the sole
//! accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `googleConnectHeaderCopySeat` in
/// `GoogleConnectCard.tsx`.
pub const MIN_SEAT: i32 = 48;
pub const MAX_SEAT: i32 = 220;

/// Conservative code-point columns for the narrowest 262 pt copy column
/// (320 px viewport − 32 pt `AppsPage` `px-4` − 2 pt section border − 24 pt
/// section `px-3`). Mirrored by `GoogleConnectCard.tsx`. At 18 columns, each
/// column gets 14.6 pt, wider than one em of the 14 px `text-sm` size
/// (10.5 pt), leaving margin for wide CJK and emoji glyphs; ZWJ sequences
/// count their members.
pub const TITLE_COLUMNS: usize = 18;
pub const DESCRIPTION_COLUMNS: usize = 18;

/// React's `text-sm font-semibold` / `--text-sm--line-height` (14 px, 600, 20 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const DESCRIPTION_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host `gap-2` (8 pt) between the title and description, and the `text-sm`
/// line height (20 pt).
pub const GAP: f32 = 8.0;
pub const LINE: i32 = 20;

/// Minimum WCAG AA contrast for the description ink over its own background.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GoogleConnectHeaderCopyProps {
    /// Already localized `apps.google.title`, e.g. "Google".
    pub title_text: String,
    /// Already localized `apps.google.description`.
    pub description_text: String,
    /// Exact host-computed copy height in points, 48..=220; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `googleConnectHeaderCopySeat(title, description)` in
/// `GoogleConnectCard.tsx`: 20 pt per `text-sm` title line over 18 columns,
/// 8 pt `gap-2`, 20 pt per `text-sm` description line over 18 columns.
/// Return `None` when the uncapped height exceeds 220 pt so the host can keep
/// the `break-words` DOM copy visible and omit the canvas; otherwise return
/// the required height, floored at 48 pt.
pub fn host_seat(title: &str, description: &str) -> Option<i32> {
    let title_lines = title.chars().count().div_ceil(TITLE_COLUMNS).max(1);
    let description_lines = description.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1);
    let required = (LINE * title_lines as i32)
        .saturating_add(GAP as i32)
        .saturating_add(LINE * description_lines as i32);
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
        .ok_or_else(|| format!("google connect header copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("google connect header copy needs a non-empty `{name}`"));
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
            "google connect header copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `descriptionText` and `seat`,
/// rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<GoogleConnectHeaderCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("google connect header copy props must be an object".into()),
    };
    let props = GoogleConnectHeaderCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        description_text: required_non_empty(&value, "descriptionText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err(
            "google connect header copy needs exactly titleText, descriptionText and seat".into(),
        );
    }
    Ok(props)
}

pub struct GoogleConnectHeaderCopyState {
    pub props: GoogleConnectHeaderCopyProps,
}

impl GoogleConnectHeaderCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: GoogleConnectHeaderCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: GoogleConnectHeaderCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut GoogleConnectHeaderCopyState,
    props: GoogleConnectHeaderCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card background matching the host's `bg-surface`; the host
/// `rounded-row border-subtle` frame stays sole (no island border).
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Title inherits `--color-base-content` → Rune `text_primary` (AA on
/// `bg_surface` in both themes).
pub fn title_ink(t: &Tokens) -> Color {
    t.text_primary()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// in 5% steps until it clears 4.5:1 on `fill(t)` (standing-rule-text /
/// email-card-copy pattern).
pub fn description_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        return muted;
    }
    let primary = t.text_primary();
    for step in (1..=19).rev() {
        let candidate = opaque_over(muted.alpha(step as f32 / 20.0), primary);
        if t.contrast(candidate, fill(t)) >= MIN_TEXT_CONTRAST {
            return candidate;
        }
    }
    primary
}

pub fn view(state: &GoogleConnectHeaderCopyState, cx: &mut Cx<GoogleConnectHeaderCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned to track the host
    // h2 + description edges. No scroll viewport inside `aria-hidden`: the host
    // reserves exactly the conservative seat, so the description wraps on its
    // own in host DOM when the seat exceeds the cap.
    col()
        .key("google-connect-header-copy")
        .test_id("google-connect-header-copy")
        .w_full()
        .h_full()
        .gap(GAP)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("google-connect-header-copy-title")
                .test_id("google-connect-header-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(TITLE_FONT)
                .color(title_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.description_text.clone())
                .key("google-connect-header-copy-description")
                .test_id("google-connect-header-copy-description")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(DESCRIPTION_FONT)
                .color(description_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale strings and their exact
/// `googleConnectHeaderCopySeat` result (128 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Google",
    "descriptionText": "Connect your Google account so the agent can work with Gmail and Calendar.",
    "seat": 128
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> GoogleConnectHeaderCopyState {
    GoogleConnectHeaderCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_google_connect_header_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Google Connect Header Copy",
        (262.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "google_connect_header_copy_tests.rs"]
mod tests;
