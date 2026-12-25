//! The three `<dl>` rows of `FallbackSettings` in
//! `apps/web/src/components/FallbackSettings.tsx` as a Rune island (#165, #261).
//! The React host keeps the `<section aria-label>` / `data-testid="fallback-settings"`,
//! the `<h2 ref={headingRef} tabIndex={-1}>` focus target, the `role="status"`
//! live paragraph, the retry button and its `useSettleFocus` logic, the
//! loading/error/invalid/unconfigured branches, the `<ol data-testid="fallback-chain">`
//! entries, the `<dl>` with its `<dt>`/`<dd>` and three `fallback-*` testids,
//! the `mt-2` gap above the `<dl>` and the read-only hint. The island overlays
//! the `<dl>` only and paints the three host-resolved label/value pairs and
//! their `border-subtle` separators over an opaque `bg_app` canvas.
//!
//! Props are strictly `{capText, paidTodayText, turnsTodayText, seat}`: all
//! three strings are host-resolved and localized (`capText` from
//! `settings.fallbackCapOff` or `settings.fallbackCapValue`, the two counters as
//! display strings), and `seat` is the exact `<dl>` height from
//! `FALLBACK_SETTINGS_ROWS_SEAT` in `FallbackSettings.tsx`, mirrored by
//! `SEAT`/`MIN_SEAT`/`MAX_SEAT` here. No ids, events or credentials cross the
//! boundary. The root is `.a11y_hidden()` with no tab stops, so AT and heading
//! focus stay with the host.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Cx, Color, El, col, el, row, text};

use crate::theme::{Tokens, opaque_over};

/// Exact `<dl>` height in points; mirrored by `FALLBACK_SETTINGS_ROWS_SEAT` in
/// `FallbackSettings.tsx`. The `<dl>` renders only when the server policy is
/// loaded, configured and valid; in that branch it has exactly three constant
/// `ROW` divs (cap, paid turns today, turns today). Each row is `py-2`
/// (8 + 8) + `text-sm` line-height (20) + `border-b` (1) = 37 pt, so three
/// rows = 111 pt. The host's `mt-2` (8 pt) is a margin on the `<dl>` outside
/// its box and stays host-owned above the overlay.
pub const SEAT: i32 = 111;
pub const MIN_SEAT: i32 = SEAT;
pub const MAX_SEAT: i32 = SEAT;
pub const ROWS: usize = 3;

/// React's `text-sm` / `--text-sm--line-height` (14 px / 20 px, 400 weight).
pub const ROW_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
/// `py-2` (8 pt top + 8 pt bottom), `text-sm` line height and `gap-4` (16 pt).
pub const ROW_PAD_Y: f32 = 8.0;
pub const ROW_LINE: f32 = 20.0;
pub const COLUMN_GAP: f32 = 16.0;
/// `border-b` (1 pt), also the height of each painted separator line.
pub const ROW_BORDER: f32 = 1.0;
/// Content box of one host row (`py-2` + `text-sm` line).
pub const ROW_CONTENT: f32 = ROW_PAD_Y + ROW_LINE + ROW_PAD_Y;
/// Border-box height of one host row (36 pt content + 1 pt bottom border).
pub const ROW_HEIGHT: f32 = ROW_CONTENT + ROW_BORDER;

/// Minimum WCAG AA contrast for both label and value inks in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FallbackSettingsRowsProps {
    /// Host-resolved `settings.fallbackCapOff` or `settings.fallbackCapValue`.
    pub cap_text: String,
    /// `fallback.paidTurnsToday` as a display string.
    pub paid_today_text: String,
    /// `fallback.turnsToday` as a display string.
    pub turns_today_text: String,
    /// Exact `<dl>` height in points (`111`).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("fallback settings rows needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("fallback settings rows needs a non-empty `{name}`"));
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
            "fallback settings rows `seat` must be the integer {SEAT} for three `py-2 text-sm border-b` rows"
        )),
    }
}

/// Strictly decodes exactly the four host props, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<FallbackSettingsRowsProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("fallback settings rows props must be an object".into()),
    };
    let props = FallbackSettingsRowsProps {
        cap_text: required_non_empty(&value, "capText")?,
        paid_today_text: required_non_empty(&value, "paidTodayText")?,
        turns_today_text: required_non_empty(&value, "turnsTodayText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err(
            "fallback settings rows needs exactly capText, paidTodayText, turnsTodayText and seat"
                .into(),
        );
    }
    Ok(props)
}

pub struct FallbackSettingsRowsState {
    pub props: FallbackSettingsRowsProps,
}

impl FallbackSettingsRowsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: FallbackSettingsRowsProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: FallbackSettingsRowsProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut FallbackSettingsRowsState,
    props: FallbackSettingsRowsProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque settings page background (`AppShell` uses `bg-app`/`--color-base-100`,
/// mapped to Rune `bg_app`).
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque `border-subtle` separator precomposited over the page background so
/// every separator pixel is fully opaque. The canvas covers all three host
/// `border-b` lines (the last at y = 110..111), so the island repaints them at
/// each row boundary instead of letting the opaque root hide them.
pub fn separator(t: &Tokens) -> Color {
    opaque_over(t.border_subtle(), fill(t))
}

/// The host `ROW` class has no text colour: both `<dt>` and `<dd>` inherit
/// `AppShell`'s `--color-base-content`, mapped to Rune `text_primary` (AA on
/// `bg_app` in both themes: 18.94:1 light, 15.93:1 dark).
pub fn label_ink(t: &Tokens) -> Color {
    t.text_primary()
}

pub fn value_ink(t: &Tokens) -> Color {
    t.text_primary()
}

fn dl_row(
    key: &str,
    label: String,
    value: String,
    line: Color,
    label_color: Color,
    value_color: Color,
) -> El {
    col()
        .key(key)
        .w_full()
        .h(ROW_HEIGHT)
        .a11y_hidden()
        .child(
            row()
                .key(format!("{key}-line"))
                .w_full()
                .h(ROW_CONTENT)
                .gap(COLUMN_GAP)
                .justify_between()
                .items_center()
                .a11y_hidden()
                .child(
                    text(label)
                        .key(format!("{key}-label"))
                        .min_w(0.0)
                        .truncate()
                        .font(ROW_FONT)
                        .color(label_color)
                        .a11y_hidden(),
                )
                .child(
                    text(value)
                        .key(format!("{key}-value"))
                        .align(Align::End)
                        .shrink_by(0.0)
                        .font(ROW_FONT)
                        .color(value_color)
                        .a11y_hidden(),
                ),
        )
        .child(
            el()
                .key(format!("{key}-border"))
                .w_full()
                .h(ROW_BORDER)
                .fill(line)
                .a11y_hidden(),
        )
}

pub fn view(state: &FallbackSettingsRowsState, cx: &mut Cx<FallbackSettingsRowsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let surface = fill(&t);
    let line = separator(&t);
    let label_color = label_ink(&t);
    let value_color = value_ink(&t);

    col()
        .key("fallback-settings-rows")
        .test_id("fallback-settings-rows")
        .w_full()
        .h_full()
        .fill(surface)
        .a11y_hidden()
        .child(dl_row(
            "fallback-settings-row-cap",
            crate::t!("settings.fallbackPaidCap").to_owned(),
            p.cap_text.clone(),
            line,
            label_color,
            value_color,
        ))
        .child(dl_row(
            "fallback-settings-row-paid-today",
            crate::t!("settings.fallbackPaidTurnsToday").to_owned(),
            p.paid_today_text.clone(),
            line,
            label_color,
            value_color,
        ))
        .child(dl_row(
            "fallback-settings-row-turns-today",
            crate::t!("settings.fallbackTurnsToday").to_owned(),
            p.turns_today_text.clone(),
            line,
            label_color,
            value_color,
        ))
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> FallbackSettingsRowsState {
    FallbackSettingsRowsState::from_props(
        parse_props(
            r#"{
                "capText": "3 paid turns per day",
                "paidTodayText": "2",
                "turnsTodayText": "4",
                "seat": 111
            }"#,
        )
        .expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_fallback_settings_rows() {
    let p = &demo_state().props;
    rune::run(rune::AppSpec::new(
        "OpenChat Fallback Settings Rows",
        (288.0, p.seat as f32),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "fallback_settings_rows_tests.rs"]
mod tests;
