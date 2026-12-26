//! Header and status copy of `EmailCard` on `/apps` as one Rune island
//! (#165, #261). The React host keeps the `<section data-testid="apps-email-card"
//! aria-labelledby="apps-email-heading">` framing, the `<h2 id="apps-email-heading"
//! ref={headingRef} tabIndex={-1}>` fallback focus target, the `role="note"`
//! status semantics as visible fallback, the `break-words` DOM copy, the
//! load/gone/error branching, the accounts list and all buttons, both forms,
//! the remaining status lines and i18n. Only the flex-col `gap-1` title +
//! description block and the following `rounded-box bg-base-200 p-2 text-xs`
//! status note are painted here, inside an `aria-hidden` overlay that covers
//! that block alone (never the accounts list or any control). When the
//! conservative host estimate exceeds 360 pt, the host keeps the DOM copy
//! visible and does not mount the island rather than clipping it.
//!
//! Props are strictly `{titleText, descriptionText, statusText, seat}`: all
//! three strings are host-resolved via `t()` (no ids, events or credentials
//! cross the boundary), and `seat` is the exact integer from
//! `emailCardCopySeat(title, description, status)` in `EmailCard.tsx`, mirrored
//! by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. The root is `.a11y_hidden()`
//! with no tab stops, so the host h2 / p / note remain the sole accessible
//! representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `emailCardCopySeat` in
/// `EmailCard.tsx`.
pub const MIN_SEAT: i32 = 89;
pub const MAX_SEAT: i32 = 360;

/// Conservative code-point columns for the narrowest 254 pt copy column
/// (320 px viewport − 32 pt `AppsPage` `px-4` − 2 pt section border − 32 pt
/// section `p-4`). Mirrored by `EmailCard.tsx`. At 18 columns, each column gets
/// 14.1 pt, wider than one em of the 14 px `text-sm` size (10.5 pt), leaving
/// margin for wide CJK and emoji glyphs; ZWJ sequences count their members.
pub const TITLE_COLUMNS: usize = 18;
pub const DESCRIPTION_COLUMNS: usize = 18;
/// The note has `p-2` (8 pt each side), leaving 254 − 16 = 238 pt; at 24
/// columns each gets 9.92 pt, wider than one em of the 13 px `text-xs` size
/// (9.75 pt).
pub const STATUS_COLUMNS: usize = 24;

/// React's `text-sm font-semibold` / `--text-sm--line-height` (14 px, 600, 20 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const DESCRIPTION_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
/// React's `text-xs` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const STATUS_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Host `gap-1` (4 pt) between the title and description, `gap-3` (12 pt)
/// before the note, `p-2` (8 pt each side → 16 pt vertical padding), and the
/// three line heights above.
pub const HEADER_GAP: f32 = 4.0;
pub const NOTE_GAP: f32 = 12.0;
pub const NOTE_PAD: f32 = 8.0;
pub const TITLE_LINE: i32 = 20;
pub const DESCRIPTION_LINE: i32 = 20;
pub const STATUS_LINE: i32 = 17;
pub const NOTE_PAD_Y: i32 = 16;

/// Minimum WCAG AA contrast for both secondary inks over their own backgrounds.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EmailCardCopyProps {
    /// Already localized `apps.email.title`, e.g. "Email" / "E-Mail".
    pub title_text: String,
    /// Already localized `apps.email.description`.
    pub description_text: String,
    /// Already localized `apps.email.shared` or `apps.email.inactive`.
    pub status_text: String,
    /// Exact host-computed copy height in points, 89..=360; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `emailCardCopySeat(title, description, status)` in
/// `EmailCard.tsx`: 20 pt per `text-sm` title line over 18 columns, 4 pt
/// `gap-1`, 20 pt per `text-sm` description line over 18 columns, 12 pt
/// `gap-3`, `p-2` (16 pt vertical padding), and 17 pt per `text-xs` status
/// line over 24 columns. Return `None` when the uncapped height exceeds 360 pt
/// so the host can keep the `break-words` DOM copy visible and omit the canvas;
/// otherwise return the required height, floored at 89 pt.
pub fn host_seat(title: &str, description: &str, status: &str) -> Option<i32> {
    let title_lines = title.chars().count().div_ceil(TITLE_COLUMNS).max(1);
    let description_lines = description.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1);
    let status_lines = status.chars().count().div_ceil(STATUS_COLUMNS).max(1);
    let required = (TITLE_LINE * title_lines as i32)
        .saturating_add(HEADER_GAP as i32)
        .saturating_add(DESCRIPTION_LINE * description_lines as i32)
        .saturating_add(NOTE_GAP as i32)
        .saturating_add(NOTE_PAD_Y)
        .saturating_add(STATUS_LINE * status_lines as i32);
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
        .ok_or_else(|| format!("email card copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("email card copy needs a non-empty `{name}`"));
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
        _ => Err(format!("email card copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}")),
    }
}

/// Strictly decodes exactly `titleText`, `descriptionText`, `statusText` and
/// `seat`, rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<EmailCardCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("email card copy props must be an object".into()),
    };
    let props = EmailCardCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        description_text: required_non_empty(&value, "descriptionText")?,
        status_text: required_non_empty(&value, "statusText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err(
            "email card copy needs exactly titleText, descriptionText, statusText and seat".into(),
        );
    }
    Ok(props)
}

pub struct EmailCardCopyState {
    pub props: EmailCardCopyProps,
}

impl EmailCardCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: EmailCardCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: EmailCardCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut EmailCardCopyState,
    props: EmailCardCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque section background (`AppShell` uses `bg-app`/`--color-base-100`,
/// mapped to Rune `bg_app`).
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque `--color-base-200` note background, with `rounded-box`
/// (`--radius-box: 1rem` = `radius_md` = 16 pt). Dark preserves the host's
/// exact `#1b1b1b` (Rune `bg_surface` dark is `#161a21`; pending-share-chip
/// precedent), light is `bg_surface` (`#ffffff`, matching `--color-base-200`).
pub fn note_fill(t: &Tokens) -> Color {
    if t.is_dark() {
        Color::srgb_u8(0x1b, 0x1b, 0x1b)
    } else {
        t.bg_surface()
    }
}

/// Title inherits `--color-base-content` → Rune `text_primary` (AA on `bg_app`
/// in both themes).
pub fn title_ink(t: &Tokens) -> Color {
    t.text_primary()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// in 5% steps until it clears 4.5:1 on `bg` (standing-rule-text /
/// shortcuts-help-group pattern).
fn muted_ink_on(t: &Tokens, bg: Color) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, bg) >= MIN_TEXT_CONTRAST {
        return muted;
    }
    let primary = t.text_primary();
    for step in (1..=19).rev() {
        let candidate = opaque_over(muted.alpha(step as f32 / 20.0), primary);
        if t.contrast(candidate, bg) >= MIN_TEXT_CONTRAST {
            return candidate;
        }
    }
    primary
}

/// Description ink over the opaque `bg_app` canvas.
pub fn description_ink(t: &Tokens) -> Color {
    muted_ink_on(t, fill(t))
}

/// Note status ink over the opaque `bg_surface` note sub-rect.
pub fn status_ink(t: &Tokens) -> Color {
    muted_ink_on(t, note_fill(t))
}

pub fn view(state: &EmailCardCopyState, cx: &mut Cx<EmailCardCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned to track the host
    // h2 + p + note edges. No scroll viewport inside `aria-hidden`: the host
    // reserves exactly the conservative seat, so the German 297-character
    // inactive status wraps on its own in host DOM when the seat exceeds cap.
    col()
        .key("email-card-copy")
        .test_id("email-card-copy")
        .w_full()
        .h_full()
        .gap(NOTE_GAP)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            col()
                .key("email-card-copy-header")
                .w_full()
                .gap(HEADER_GAP)
                .a11y_hidden()
                .child(
                    text(p.title_text.clone())
                        .key("email-card-copy-title")
                        .test_id("email-card-copy-title")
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
                        .key("email-card-copy-description")
                        .test_id("email-card-copy-description")
                        .w_full()
                        .min_w(0.0)
                        .wrap_anywhere()
                        .align(Align::Start)
                        .font(DESCRIPTION_FONT)
                        .color(description_ink(&t))
                        .a11y_hidden(),
                ),
        )
        .child(
            col()
                .key("email-card-copy-note")
                .test_id("email-card-copy-note")
                .w_full()
                .px(NOTE_PAD)
                .py(NOTE_PAD)
                .radius(t.radius_md())
                .fill(note_fill(&t))
                .a11y_hidden()
                .child(
                    text(p.status_text.clone())
                        .key("email-card-copy-status")
                        .test_id("email-card-copy-status")
                        .w_full()
                        .min_w(0.0)
                        .wrap_anywhere()
                        .align(Align::Start)
                        .font(STATUS_FONT)
                        .color(status_ink(&t))
                        .a11y_hidden(),
                ),
        )
}

/// Native preview uses the real en locale strings and their exact
/// `emailCardCopySeat` result (234 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Email",
    "descriptionText": "Mailboxes the agent may read and send from, and who it may send to.",
    "statusText": "One email sidecar serves this deployment: the agent's email tools use your mailboxes, and every super-admin can invoke them in chat.",
    "seat": 234
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> EmailCardCopyState {
    EmailCardCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_email_card_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Email Card Copy",
        (254.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "email_card_copy_tests.rs"]
mod tests;
