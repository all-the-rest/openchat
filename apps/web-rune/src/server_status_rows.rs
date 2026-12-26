//! The four `<dl>` status rows of `ServerStatus` in
//! `apps/web/src/settings/SettingsIndex.tsx` as a Rune island (#165, #261).
//! The React host keeps the `<section aria-label>` / `data-testid="server-status"`,
//! the `<h2 ref={headingRef} tabIndex={-1}>` focus-on-mount, the loading-error
//! branch, the `<dl>` with its `<dt>`/`<dd>` and four `status-*` testids, the
//! `mt-2` gap above the `<dl>` and `FallbackSettings`. The island overlays the
//! `<dl>` only and paints the four host-resolved label/value pairs and their
//! `border-subtle` separators over an opaque `bg_app` canvas.
//!
//! Props are strictly `{versionText, hostText, dictationText, documentsText,
//! seat}`: all five strings are host-resolved (version falls back to the
//! localized unavailable text, host to reachable/unreachable, dictation and
//! documents to available/unavailable), and `seat` is the exact `<dl>` height
//! from `SERVER_STATUS_ROWS_SEAT` in `SettingsIndex.tsx`, mirrored by
//! `SEAT`/`MIN_SEAT`/`MAX_SEAT` here. No ids, events or credentials cross the
//! boundary. The root is `.a11y_hidden()` with no tab stops, so AT reads the
//! host `<dl>`.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Cx, Color, El, col, el, row, text};

use crate::theme::{Tokens, opaque_over};

/// Exact `<dl>` height in points; mirrored by `SERVER_STATUS_ROWS_SEAT` in
/// `SettingsIndex.tsx`. Four rows of `py-2` (8 + 8) + `text-sm` line-height
/// (20) + `border-b` (1) = 4 × 37 = 148 pt. The host's `mt-2` (8 pt) is a
/// margin on the `<dl>` outside its box and stays host-owned above the overlay.
pub const SEAT: i32 = 148;
pub const MIN_SEAT: i32 = SEAT;
pub const MAX_SEAT: i32 = SEAT;
pub const ROWS: usize = 4;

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
pub struct ServerStatusRowsProps {
    /// Host-resolved `settings.version` value (`info.server?.version` or the
    /// localized `settings.unavailable`).
    pub version_text: String,
    /// Host-resolved `settings.hostReachable` / `settings.hostUnreachable`.
    pub host_text: String,
    /// Host-resolved `settings.available` / `settings.unavailable`.
    pub dictation_text: String,
    /// Host-resolved `settings.available` / `settings.unavailable`.
    pub documents_text: String,
    /// Exact `<dl>` height in points (`148`).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("server status rows needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("server status rows needs a non-empty `{name}`"));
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
            "server status rows `seat` must be the integer {SEAT} for four `py-2 text-sm border-b` rows"
        )),
    }
}

/// Strictly decodes exactly the five host props, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<ServerStatusRowsProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("server status rows props must be an object".into()),
    };
    let props = ServerStatusRowsProps {
        version_text: required_non_empty(&value, "versionText")?,
        host_text: required_non_empty(&value, "hostText")?,
        dictation_text: required_non_empty(&value, "dictationText")?,
        documents_text: required_non_empty(&value, "documentsText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 5 {
        return Err(
            "server status rows needs exactly versionText, hostText, dictationText, documentsText and seat"
                .into(),
        );
    }
    Ok(props)
}

pub struct ServerStatusRowsState {
    pub props: ServerStatusRowsProps,
}

impl ServerStatusRowsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ServerStatusRowsProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ServerStatusRowsProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ServerStatusRowsState,
    props: ServerStatusRowsProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque settings page background (`body` uses `--color-base-100`, mapped to
/// Rune `bg_app`).
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque `border-subtle` separator precomposited over the page background so
/// every separator pixel is fully opaque. The canvas covers all four host
/// `border-b` lines (the last at y = 147..148), so the island repaints them at
/// each row boundary instead of letting the opaque root hide them.
pub fn separator(t: &Tokens) -> Color {
    opaque_over(t.border_subtle(), fill(t))
}

/// The host `ROW` class has no text colour: both `<dt>` and `<dd>` inherit
/// `body`'s `--color-base-content`, mapped to Rune `text_primary` (AA on
/// `bg_app` in both themes: 18.94:1 light, 15.93:1 dark).
pub fn label_ink(t: &Tokens) -> Color {
    t.text_primary()
}

pub fn value_ink(t: &Tokens) -> Color {
    t.text_primary()
}

fn status_row(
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

pub fn view(state: &ServerStatusRowsState, cx: &mut Cx<ServerStatusRowsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let surface = fill(&t);
    let line = separator(&t);
    let label_color = label_ink(&t);
    let value_color = value_ink(&t);

    col()
        .key("server-status-rows")
        .test_id("server-status-rows")
        .w_full()
        .h_full()
        .fill(surface)
        .a11y_hidden()
        .child(status_row(
            "server-status-row-version",
            crate::t!("settings.version").to_owned(),
            p.version_text.clone(),
            line,
            label_color,
            value_color,
        ))
        .child(status_row(
            "server-status-row-host",
            crate::t!("settings.hostReachable").to_owned(),
            p.host_text.clone(),
            line,
            label_color,
            value_color,
        ))
        .child(status_row(
            "server-status-row-dictation",
            crate::t!("settings.dictation").to_owned(),
            p.dictation_text.clone(),
            line,
            label_color,
            value_color,
        ))
        .child(status_row(
            "server-status-row-documents",
            crate::t!("settings.documents").to_owned(),
            p.documents_text.clone(),
            line,
            label_color,
            value_color,
        ))
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ServerStatusRowsState {
    ServerStatusRowsState::from_props(
        parse_props(
            r#"{
                "versionText": "2.2.0",
                "hostText": "Host reachable",
                "dictationText": "Available",
                "documentsText": "Unavailable",
                "seat": 148
            }"#,
        )
        .expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_server_status_rows() {
    let p = &demo_state().props;
    rune::run(rune::AppSpec::new(
        "OpenChat Server Status Rows",
        (288.0, p.seat as f32),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "server_status_rows_tests.rs"]
mod tests;
