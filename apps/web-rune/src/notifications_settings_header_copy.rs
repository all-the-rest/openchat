//! Heading and description copy of `NotificationsSettings` as one Rune island
//! (#165, #261). The React host keeps the `<section
//! aria-label={t("notifications.title")}
//! data-testid="notifications-settings">` frame, the `useHeadingFocus()`
//! lifecycle, the `notifications-unsupported` branch, the master
//! `notifications-master` `<Switch>` and category switches (`turns`,
//! `automations`, `permissions`) with their `aria-*`, busy and disabled state,
//! the `notifications-denied` / `notifications-error` / `notifications-retry`
//! branches, `notifications.backgroundHint`, `usePushSettings()` BFF and browser
//! permission calls and all i18n. Only the `h2` (a `tabIndex={-1}`
//! `outline-none` programmatic focus target) and the description `p` are painted
//! here, inside an `aria-hidden` overlay on a `relative` header wrapper that
//! stops strictly before the `mt-4` unsupported/controls branches, so every
//! `role="switch"` stays interactive. When the conservative host estimate
//! exceeds 240 pt, the host keeps the `break-words` DOM copy visible and does
//! not mount the island.
//!
//! Props are strictly `{headingText, descriptionText, seat}`: both strings are
//! host-resolved via `t()` (`notifications.title` and
//! `notifications.description`), and `seat` is the exact integer from
//! `notificationsSettingsHeaderCopySeat(headingText, descriptionText)` in
//! `NotificationsSettings.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat`
//! here. No push subscription endpoints, permission state or VAPID details cross
//! the boundary. The root is `.a11y_hidden()` with no tab stops, so the host
//! h2 / p remain the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `notificationsSettingsHeaderCopySeat`
/// in `NotificationsSettings.tsx`.
pub const MIN_SEAT: i32 = 44;
pub const MAX_SEAT: i32 = 240;

/// Conservative code-point columns for the narrowest 288 pt settings column
/// (320 px viewport − 32 pt `SettingsLayout` `px-4`). Mirrored by
/// `NotificationsSettings.tsx`. At 20 heading / description columns each gets
/// 14.40 pt, wider than one full-width 14 px glyph advance at both the
/// `text-sm font-semibold` heading (10.5 pt em) and the `text-sm` description
/// (10.5 pt em), so CJK and emoji copy cannot be under-seated. ZWJ emoji
/// sequences count their component code points separately, erring toward a
/// taller seat.
pub const HEADING_COLUMNS: usize = 20;
pub const DESCRIPTION_COLUMNS: usize = 20;

/// React's `text-sm font-semibold` / `--text-sm--line-height` (14 px, 600, 20 px)
/// and `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const DESCRIPTION_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host `mt-1` (4 pt), and the two line heights.
pub const DESCRIPTION_MARGIN: f32 = 4.0;
pub const HEADING_LINE: i32 = 20;
pub const DESCRIPTION_LINE: i32 = 20;

/// Minimum WCAG AA contrast for both `text_secondary` inks on `bg_app` in both
/// themes (6.58:1 light, 7.96:1 dark).
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NotificationsSettingsHeaderCopyProps {
    /// Already localized `notifications.title`, e.g. "Notifications" /
    /// "Benachrichtigungen".
    pub heading_text: String,
    /// Already localized `notifications.description`.
    pub description_text: String,
    /// Exact host-computed copy height in points, 44..=240; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `notificationsSettingsHeaderCopySeat(headingText,
/// descriptionText)` in `NotificationsSettings.tsx`: 20 pt per `text-sm` heading
/// line over 20 conservative columns, 4 pt `mt-1`, and 20 pt per `text-sm`
/// description line over 20 columns. Return `None` when the uncapped height
/// exceeds 240 pt so the host can keep the `break-words` DOM copy visible and
/// omit the canvas; otherwise return the required height, floored at 44 pt.
pub fn host_seat(heading: &str, description: &str) -> Option<i32> {
    let heading_lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let description_lines = description.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1);
    let required = (HEADING_LINE as usize)
        .saturating_mul(heading_lines)
        .saturating_add(DESCRIPTION_MARGIN as usize)
        .saturating_add((DESCRIPTION_LINE as usize).saturating_mul(description_lines));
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
        .ok_or_else(|| format!("notifications settings header copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("notifications settings header copy needs a non-empty `{name}`"));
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
            "notifications settings header copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `descriptionText` and `seat`,
/// rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<NotificationsSettingsHeaderCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("notifications settings header copy props must be an object".into()),
    };
    let props = NotificationsSettingsHeaderCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        description_text: required_non_empty(&value, "descriptionText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err(
            "notifications settings header copy needs exactly headingText, descriptionText and seat"
                .into(),
        );
    }
    Ok(props)
}

pub struct NotificationsSettingsHeaderCopyState {
    pub props: NotificationsSettingsHeaderCopyProps,
}

impl NotificationsSettingsHeaderCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: NotificationsSettingsHeaderCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: NotificationsSettingsHeaderCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut NotificationsSettingsHeaderCopyState,
    props: NotificationsSettingsHeaderCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque app background matching the host `bg-app`; the island paints no
/// border, so the surrounding React section frame stays sole.
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Host `text-secondary` clears WCAG AA on `bg_app` in both themes (6.58:1
/// light, 7.96:1 dark), so neither ink needs darkening.
pub fn heading_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

pub fn description_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

pub fn view(
    state: &NotificationsSettingsHeaderCopyState,
    cx: &mut Cx<NotificationsSettingsHeaderCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h2 / p.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("notifications-settings-header-copy")
        .test_id("notifications-settings-header-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("notifications-settings-header-copy-heading")
                .test_id("notifications-settings-header-copy-heading")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HEADING_FONT)
                .color(heading_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.description_text.clone())
                .key("notifications-settings-header-copy-description")
                .test_id("notifications-settings-header-copy-description")
                .mt(DESCRIPTION_MARGIN)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(DESCRIPTION_FONT)
                .color(description_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en strings and their exact
/// `notificationsSettingsHeaderCopySeat` result (84 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Notifications",
    "descriptionText": "Choose which finished events reach this device.",
    "seat": 84
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> NotificationsSettingsHeaderCopyState {
    NotificationsSettingsHeaderCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_notifications_settings_header_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Notifications Settings Header Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "notifications_settings_header_copy_tests.rs"]
mod tests;
