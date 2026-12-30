//! Standalone `text-sm text-muted` unavailable note of `AppsPage` on `/apps` as
//! one Rune island (#165, #261). The React host keeps the outer `gap-5` column,
//! `<header>` with `apps.title` / `apps.description` and `apps-add-open`, the
//! `apps.addUnsupported` note, `ErrorBanner`, `DiagnosticsLink`, `apps-notice`
//! live region, `apps-loading` spinner, error/retry branch, `GoogleConnectCard`,
//! `EmailCard`, `ServerList`, `SkillList`, both dialogs, focus-restore refs and
//! all i18n. Only the standalone `<p>` rendered when `data && !data.available`
//! is painted here, inside an `aria-hidden` overlay covering that paragraph
//! alone; in this branch `apps-add-open` is absent, and the 20 pt `gap-5` above
//! keeps the overlay strictly clear of the `apps-notice` live region. When the
//! conservative host estimate exceeds 160 pt, the host keeps the `break-words`
//! DOM copy visible and does not mount the island rather than clipping it.
//!
//! Props are strictly `{noteText, seat}`: `noteText` is host-resolved via
//! `t("apps.unavailable")`, and `seat` is the exact integer from
//! `appsUnavailableCopySeat(noteText)` in `AppsPage.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No capability flags, server
//! data, notice text or callbacks cross the boundary. The root is
//! `.a11y_hidden()` with no tab stops, so the host `<p>` remains the sole
//! accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `appsUnavailableCopySeat` in
/// `AppsPage.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 160;

/// Conservative code-point columns for the narrowest 288 pt full-width column
/// (`AppsPage.tsx` `max-w-3xl px-4` at 320 px viewport). Mirrored by
/// `AppsPage.tsx`. At 20 columns each gets 14.40 pt/col, wider than one
/// full-width 14 px glyph advance (`text-sm`), so CJK and emoji copy cannot be
/// under-seated. ZWJ emoji sequences count their component code points
/// separately, erring toward a taller seat.
pub const NOTE_COLUMNS: usize = 20;

/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const NOTE_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
pub const NOTE_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the muted ink on `bg_app`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AppsUnavailableCopyProps {
    /// Already localized `apps.unavailable`.
    pub note_text: String,
    /// Exact host-computed copy height in points, 20..=160; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `appsUnavailableCopySeat(noteText)` in `AppsPage.tsx`:
/// 20 pt per `text-sm` line over 20 conservative columns. Return `None` when
/// the uncapped height exceeds 160 pt so the host can keep the `break-words`
/// DOM note visible and omit the canvas; otherwise return the required height,
/// floored at 20 pt (the formula minimum).
pub fn host_seat(note: &str) -> Option<i32> {
    let lines = note.chars().count().div_ceil(NOTE_COLUMNS).max(1);
    let required = NOTE_LINE as usize * lines;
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
        .ok_or_else(|| format!("apps unavailable copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("apps unavailable copy needs a non-empty `{name}`"));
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
            "apps unavailable copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `noteText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<AppsUnavailableCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("apps unavailable copy props must be an object".into()),
    };
    let props = AppsUnavailableCopyProps {
        note_text: required_non_empty(&value, "noteText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("apps unavailable copy needs exactly noteText and seat".into());
    }
    Ok(props)
}

pub struct AppsUnavailableCopyState {
    pub props: AppsUnavailableCopyProps,
}

impl AppsUnavailableCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: AppsUnavailableCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: AppsUnavailableCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut AppsUnavailableCopyState,
    props: AppsUnavailableCopyProps,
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
pub fn note_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &AppsUnavailableCopyState,
    cx: &mut Cx<AppsUnavailableCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host `<p>`.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("apps-unavailable-copy")
        .test_id("apps-unavailable-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.note_text.clone())
                .key("apps-unavailable-copy-text")
                .test_id("apps-unavailable-copy-text")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(NOTE_FONT)
                .color(note_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale string and its exact
/// `appsUnavailableCopySeat` result (60 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "noteText": "Apps are not available in this deployment.",
    "seat": 60
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> AppsUnavailableCopyState {
    AppsUnavailableCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_apps_unavailable_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Apps Unavailable Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "apps_unavailable_copy_tests.rs"]
mod tests;
