//! Heading copy of `ServerList` on `/apps` as one Rune island (#165, #261).
//! The React host keeps the `<section aria-labelledby="apps-servers-heading"
//! class="flex flex-col gap-2">` framing, the `<h2
//! id="apps-servers-heading" class="text-sm font-semibold">` fallback copy (the
//! sole accessible name target for the section), the conditional
//! `apps.noServers` empty note, `actionFor` / `isUserManaged` helpers, every
//! dynamic `ServerRow` button, badge, error / `apps.disabledNote` /
//! `apps.hostOwnedNote`, `ServerTools` and all i18n. Only the `h2` copy is
//! painted here, inside an `aria-hidden` overlay that covers that block alone
//! and stops strictly before the 8 pt `gap-2` and the empty note / server
//! `<ul>`. When the conservative host estimate exceeds 120 pt, the host keeps
//! the `break-words` DOM copy visible and does not mount the island.
//!
//! Props are strictly `{headingText, seat}`: `headingText` is host-resolved via
//! `t("apps.servers")` and `seat` is the exact integer from
//! `serverListHeadingCopySeat(headingText)` in `ServerList.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No server names, statuses,
//! errors, URLs, ids or events cross the boundary. The root is `.a11y_hidden()`
//! with no tab stops, so the host h2 stays the sole accessible heading; `id`
//! remains on the host h2 exactly as in the proven `first_run_header.rs`,
//! `email_card_copy.rs` and `shortcuts_help_group.rs` precedents.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `serverListHeadingCopySeat` in
/// `ServerList.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 120;

/// Conservative code-point columns for the narrowest 288 pt copy column
/// (320 px viewport − 32 pt `AppsPage` `px-4`; the `max-w-3xl` seat is wider).
/// Mirrored by `ServerList.tsx`. At 20 columns each gets 14.40 pt, wider than
/// one full-width 14 px glyph advance of the `text-sm font-semibold` heading.
/// ZWJ emoji sequences count their component code points separately, erring
/// toward a taller seat.
pub const HEADING_COLUMNS: usize = 20;

/// React's `text-sm font-semibold` / `--text-sm--line-height` (14 px, 600, 20 px).
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const HEADING_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the heading ink in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ServerListHeadingCopyProps {
    /// Already localized `apps.servers`, e.g. "Servers" / "Server".
    pub heading_text: String,
    /// Exact host-computed heading height in points, 20..=120; oversized copy
    /// is kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `serverListHeadingCopySeat(headingText)` in
/// `ServerList.tsx`: 20 pt per `text-sm font-semibold` heading line over 20
/// conservative columns. Return `None` when the uncapped height exceeds 120 pt
/// so the host can keep the `break-words` DOM copy visible and omit the canvas;
/// otherwise return the required height, floored at 20 pt.
pub fn host_seat(heading: &str) -> Option<i32> {
    let heading_lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let required = (HEADING_LINE as usize).saturating_mul(heading_lines);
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
        .ok_or_else(|| format!("server list heading copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("server list heading copy needs a non-empty `{name}`"));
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
            "server list heading copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText` and `seat`, rejecting missing or
/// extra fields.
pub fn parse_props(raw: &str) -> Result<ServerListHeadingCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("server list heading copy props must be an object".into()),
    };
    let props = ServerListHeadingCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("server list heading copy needs exactly headingText and seat".into());
    }
    Ok(props)
}

pub struct ServerListHeadingCopyState {
    pub props: ServerListHeadingCopyProps,
}

impl ServerListHeadingCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ServerListHeadingCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ServerListHeadingCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ServerListHeadingCopyState,
    props: ServerListHeadingCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque app background matching the host `bg-app`; the island paints no
/// border, so the host section framing stays sole.
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// `text_primary` clears WCAG AA on `bg_app` in both themes.
pub fn heading_ink(t: &Tokens) -> Color {
    t.text_primary()
}

pub fn view(state: &ServerListHeadingCopyState, cx: &mut Cx<ServerListHeadingCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h2.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("server-list-heading-copy")
        .test_id("server-list-heading-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("server-list-heading-copy-heading")
                .test_id("server-list-heading-copy-heading")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HEADING_FONT)
                .color(heading_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en strings and their exact
/// `serverListHeadingCopySeat` result (20 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Servers",
    "seat": 20
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ServerListHeadingCopyState {
    ServerListHeadingCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_server_list_heading_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Server List Heading Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "server_list_heading_copy_tests.rs"]
mod tests;
