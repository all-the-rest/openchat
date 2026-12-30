//! Standalone `role="note"` callout of `WorktreesPage` on `/worktrees` as one
//! Rune island (#165, #261). The React host keeps the scroll column and
//! `max-w-3xl px-4 py-6` wrapper, the `<header>` (`h1 ref={headingRef}
//! tabIndex={-1}` + `worktrees.description`), `worktrees.project`, the
//! `role="status"` loading strip, `ErrorBanner` + Retry, `worktrees-empty`, the
//! `<section>` rows with `<code>` directory/branch and Remove buttons,
//! `worktrees-notice`, `RemoveWorktreeDialog`, the create `<form>`,
//! `finishRemoveFocus`, BFF handling and all i18n. Only the `p role="note"
//! data-testid="worktrees-note"` callout is painted here, inside an
//! `aria-hidden` overlay inset 1 px from the host `rounded-row border-subtle`
//! so the host border stays sole and the overlay height covers `py-2` plus the
//! wrapped lines without painting over the bottom border. When the conservative
//! host estimate exceeds 320 pt, the host keeps the DOM copy visible and does
//! not mount the island rather than clipping it.
//!
//! Props are strictly `{noteText, seat}`: `noteText` is host-resolved via
//! `t("worktrees.note")` (no directory, branch, project id or remove event
//! crosses the boundary), and `seat` is the exact integer from
//! `worktreesNoteCopySeat(noteText)` in `WorktreesPage.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. The root is `.a11y_hidden()` with
//! no tab stops, so the host `p role="note"` remains the sole accessible
//! representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `worktreesNoteCopySeat` in
/// `WorktreesPage.tsx`.
pub const MIN_SEAT: i32 = 36;
pub const MAX_SEAT: i32 = 320;

/// Conservative code-point columns for the narrowest 262 pt text column
/// (320 px viewport − 32 pt parent `px-4` − 2 pt `border-subtle` − 24 pt
/// `px-3`). Mirrored by `WorktreesPage.tsx`. At 18 columns each gets 14.56 pt,
/// wider than one em of the 14 px `text-sm` size (10.5 pt), leaving margin for
/// wide CJK and emoji glyphs; ZWJ sequences count their members.
pub const NOTE_COLUMNS: usize = 18;

/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const NOTE_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
/// Host `px-3` (12 pt each side) and `py-2` (8 pt each side). The overlay is
/// inset 1 px from the host border, so these paddings track the host text edge
/// exactly; `NOTE_PAD_Y` is the 16 pt vertical padding included in `seat`.
pub const NOTE_PAD_X: f32 = 12.0;
pub const NOTE_PAD_Y: f32 = 8.0;
pub const NOTE_PAD_Y_TOTAL: i32 = 16;
pub const NOTE_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the secondary ink on the opaque `bg_surface`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorktreesNoteCopyProps {
    /// Already localized `worktrees.note`.
    pub note_text: String,
    /// Exact host-computed copy height in points, 36..=320; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `worktreesNoteCopySeat(noteText)` in `WorktreesPage.tsx`:
/// 20 pt per `text-sm` line over 18 conservative columns plus `py-2` 16 pt.
/// Return `None` when the uncapped height exceeds 320 pt so the host can keep
/// the visible DOM note and omit the canvas; otherwise return the required
/// height, floored at 36 pt.
pub fn host_seat(note: &str) -> Option<i32> {
    let lines = note.chars().count().div_ceil(NOTE_COLUMNS).max(1);
    let required = NOTE_LINE * lines as i32 + NOTE_PAD_Y_TOTAL;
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
        .ok_or_else(|| format!("worktrees note copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("worktrees note copy needs a non-empty `{name}`"));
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
            "worktrees note copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `noteText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<WorktreesNoteCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("worktrees note copy props must be an object".into()),
    };
    let props = WorktreesNoteCopyProps {
        note_text: required_non_empty(&value, "noteText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("worktrees note copy needs exactly noteText and seat".into());
    }
    Ok(props)
}

pub struct WorktreesNoteCopyState {
    pub props: WorktreesNoteCopyProps,
}

impl WorktreesNoteCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: WorktreesNoteCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: WorktreesNoteCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut WorktreesNoteCopyState,
    props: WorktreesNoteCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque callout ground matching the host `bg-surface`. The 1 px
/// `rounded-row border-subtle` host border is outside the overlay and remains
/// sole; `radius_sm() - 1.0` (7 pt) matches the 8 pt host radius inset 1 px.
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Host `text-secondary` clears WCAG AA on `bg_surface` in both themes
/// (6.58:1 light, 7.96:1 dark).
pub fn note_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

/// Inner radius of the 1 px inset overlay (`rounded-row` 8 pt − 1 pt).
pub fn inner_radius(t: &Tokens) -> f32 {
    t.radius_sm() - 1.0
}

pub fn view(state: &WorktreesNoteCopyState, cx: &mut Cx<WorktreesNoteCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host
    // `px-3 py-2` text edge. No scroll viewport inside `aria-hidden`: the host
    // reserves the exact conservative seat, and `.wrap_anywhere()` handles long
    // localized copy. Root radius is 7 pt so the host 8 pt `rounded-row` border
    // stays continuous at the inset edge.
    col()
        .key("worktrees-note-copy")
        .test_id("worktrees-note-copy")
        .w_full()
        .h_full()
        .px(NOTE_PAD_X)
        .py(NOTE_PAD_Y)
        .radius(inner_radius(&t))
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.note_text.clone())
                .key("worktrees-note-copy-text")
                .test_id("worktrees-note-copy-text")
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
/// `worktreesNoteCopySeat` result (176 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "noteText": "Parallel tasks should each run in their own worktree. Removal is refused while uncommitted changes exist; forcing it discards them.",
    "seat": 176
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> WorktreesNoteCopyState {
    WorktreesNoteCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_worktrees_note_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Worktrees Note Copy",
        (286.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "worktrees_note_copy_tests.rs"]
mod tests;
