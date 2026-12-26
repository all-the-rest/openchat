//! Title and two body paragraphs of `RemoveWorktreeDialog` as one Rune island
//! (#165, #261). The React host keeps the sole `<h2 id="worktree-remove-title">`
//! (the alertdialog's `aria-labelledby` target), both `<p>` paragraphs with
//! their localized fallback text, the fixed overlay, the
//! `rounded-card border border-subtle bg-elevated p-4` card and every
//! interactive child — `ErrorBanner`, Cancel / Remove / Force buttons, busy
//! logic, Escape handler and focus-wrapping `keydown` stay 100% host DOM. When
//! the conservative host estimate fits in 320 pt, the island paints only the
//! localized title and both paragraphs over an opaque `bg_elevated` canvas
//! inside an `aria-hidden` `pointer-events-none absolute inset-0` overlay
//! covering only the h2 + two p block (never the error banner or buttons).
//! Oversized copy stays visible in the host DOM; the card scrolls and no island
//! is mounted.
//!
//! Props are strictly `{titleText, bodyText, dirtyBodyText, seat}`: all three
//! strings are host-resolved via `t()` (`bodyText` interpolates the worktree's
//! arbitrary-length directory host-side, so user text never crosses as a
//! separate field) and `seat` is the exact integer from
//! `removeWorktreeCopySeat(titleText, bodyText, dirtyBodyText)` in
//! `RemoveWorktreeDialog.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat`
//! here. No ids, events or credentials cross the boundary. The root is
//! `.a11y_hidden()` with no tab stops, so the host h2 / p are the sole
//! accessible representation and the dialog's Tab cycle remains host-owned.
//! No scroll viewport and no `center_y()`: the column stays top- and
//! left-aligned with the host h2 / p block.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `removeWorktreeCopySeat` in
/// `RemoveWorktreeDialog.tsx`.
pub const MIN_SEAT: i32 = 88;
pub const MAX_SEAT: i32 = 320;

/// Conservative code-point columns for the narrowest 254 pt dialog copy column
/// (320 px viewport − 32 pt fixed inset `p-4` sides − 32 pt card `p-4` −
/// 2 pt card `border`), mirrored by `RemoveWorktreeDialog.tsx`. At 18 columns,
/// each column gets 14.1 pt; that exceeds one em for the 16 px (12 pt) title
/// and 14 px (10.5 pt) body, leaving margin for wide CJK and emoji glyphs.
pub const TITLE_COLUMNS: usize = 18;
/// The interpolated body uses the same conservative estimate. ZWJ emoji
/// sequences count their component code points separately, which errs toward a
/// taller seat.
pub const BODY_COLUMNS: usize = 18;
/// The fixed dirty-body paragraph uses the same conservative estimate.
pub const DIRTY_COLUMNS: usize = 18;
/// React's `text-base font-semibold` / `--text-base--line-height` (16 px, 600, 24 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(16.0, 600.0).lh(24.0);
/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// React's `flex-col gap-3` between the title and each paragraph.
const GAP: f32 = 12.0;
const TITLE_LINE: i32 = 24;
const BODY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for all three lines on the opaque `bg_elevated` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoveWorktreeCopyProps {
    /// Already localized `worktrees.remove.title`, e.g. "Remove this worktree?".
    pub title_text: String,
    /// Already localized `worktrees.remove.body` with `{directory}`
    /// interpolated by the host.
    pub body_text: String,
    /// Already localized `worktrees.remove.dirtyBody`.
    pub dirty_body_text: String,
    /// Exact host-computed copy height in points, 88..=320; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `removeWorktreeCopySeat(titleText, bodyText, dirtyBodyText)`
/// in `RemoveWorktreeDialog.tsx`: 24 pt per `text-base` title line over 18
/// conservative columns, 12 pt `gap-3`, 20 pt per `text-sm` body line over 18
/// columns, 12 pt `gap-3`, and 20 pt per `text-sm` dirty-body line over 18
/// columns. Return `None` when the uncapped height exceeds 320 pt so the host
/// can keep the DOM copy visible and omit the canvas; otherwise return the
/// required height, floored at 88 pt. `bodyText` already includes the full
/// arbitrary-length directory, so its code-point count drives line wrapping.
pub fn host_seat(title: &str, body: &str, dirty: &str) -> Option<i32> {
    let title_lines = (title.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS;
    let body_lines = (body.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS;
    let dirty_lines = (dirty.chars().count() + DIRTY_COLUMNS - 1) / DIRTY_COLUMNS;
    let required = (TITLE_LINE as usize)
        .saturating_mul(title_lines.max(1))
        .saturating_add(GAP as usize)
        .saturating_add((BODY_LINE as usize).saturating_mul(body_lines.max(1)))
        .saturating_add(GAP as usize)
        .saturating_add((BODY_LINE as usize).saturating_mul(dirty_lines.max(1)));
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
        .ok_or_else(|| format!("remove worktree copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("remove worktree copy needs a non-empty `{name}`"));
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
            "remove worktree copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `bodyText`, `dirtyBodyText` and
/// `seat`, rejecting extra fields.
pub fn parse_props(raw: &str) -> Result<RemoveWorktreeCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("remove worktree copy props must be an object".into()),
    };
    let props = RemoveWorktreeCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        dirty_body_text: required_non_empty(&value, "dirtyBodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err(
            "remove worktree copy needs exactly titleText, bodyText, dirtyBodyText and seat"
                .into(),
        );
    }
    Ok(props)
}

pub struct RemoveWorktreeCopyState {
    pub props: RemoveWorktreeCopyProps,
}

impl RemoveWorktreeCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: RemoveWorktreeCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: RemoveWorktreeCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut RemoveWorktreeCopyState,
    props: RemoveWorktreeCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card background matching the host's `bg-elevated`, with no island
/// border (the host card's `border-subtle` is the sole border).
pub fn fill(t: &Tokens) -> Color {
    t.bg_elevated()
}

pub fn view(state: &RemoveWorktreeCopyState, cx: &mut Cx<RemoveWorktreeCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so the opaque `bg_elevated` is used
    // directly. No scroll viewport: the host sizes the seat from the wrapped
    // line count, so every line fits inside the canvas with no tab stops
    // inside `aria-hidden`. Top- and left-aligned (no `center_y`, no
    // `Align::Center`) to mirror the host h2 / p block.
    col()
        .key("remove-worktree-copy")
        .test_id("remove-worktree-copy")
        .w_full()
        .h_full()
        .gap(GAP)
        .fill(fill(&t))
        // The host h2 / p are the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("remove-worktree-copy-title")
                .test_id("remove-worktree-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(TITLE_FONT)
                .color(t.text_primary())
                .a11y_hidden(),
        )
        .child(
            text(p.body_text.clone())
                .key("remove-worktree-copy-body")
                .test_id("remove-worktree-copy-body")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(t.text_secondary())
                .a11y_hidden(),
        )
        .child(
            text(p.dirty_body_text.clone())
                .key("remove-worktree-copy-dirty-body")
                .test_id("remove-worktree-copy-dirty-body")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(t.text_secondary())
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale strings with a short directory
/// ("foo") and their exact `removeWorktreeCopySeat` result (292 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Remove this worktree?",
    "bodyText": "Removing foo deletes the working directory; the branch itself stays.",
    "dirtyBodyText": "The removal is refused while the worktree has uncommitted changes. Forcing it discards those changes permanently.",
    "seat": 292
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> RemoveWorktreeCopyState {
    RemoveWorktreeCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_remove_worktree_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Remove Worktree Copy",
        (254.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "remove_worktree_copy_tests.rs"]
mod tests;
