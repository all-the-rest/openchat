//! Honesty-rule copy of the `memory-shared-card` distinction card on `/memory`
//! as one Rune island (#165, #261). The React host keeps the `mt-4 grid gap-3
//! md:grid-cols-3` grid, all three `rounded-row border border-subtle p-3`
//! section frames with their `aria-label`s, the sibling own-notes and context
//! cards (including the `<Link data-testid="memory-context-search">`),
//! `AuditView`, `OwnNotesSection`, `Th`, `boundRawText`, `statusLabel` and all
//! i18n. Only the `h2` + two `p` copy lines of `memory-shared-card` are painted
//! here, inside an `aria-hidden` overlay aligned with the host `p-3` text edge
//! so the host border, `rounded-row` radius and adjacent `gap-3` gutter stay
//! sole and untouched. When the conservative host estimate exceeds 400 pt, the
//! host keeps the `break-words` DOM copy visible and does not mount the island.
//!
//! Props are strictly `{headingText, bodyText, windowText, seat}`: the three
//! strings are host-resolved via `t("memory.shared.heading" |
//! "memory.shared.body" | "memory.shared.window")` (no memory facts, audit
//! rows or ids cross the boundary), and `seat` is the exact integer from
//! `memorySharedCardCopySeat(headingText, bodyText, windowText)` in
//! `MemorySections.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat`
//! here. The root is `.a11y_hidden()` with no tab stops, so the host `section`
//! `aria-label` and copy remain the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `memorySharedCardCopySeat` in
/// `MemorySections.tsx`.
pub const MIN_SEAT: i32 = 72;
pub const MAX_SEAT: i32 = 400;

/// Conservative code-point columns for the narrowest 211 pt copy column, which
/// occurs in the `md` three-column grid rather than the 262 pt single-column
/// phone layout: at 768 px, `max-w-[1100px] px-4` gives 736 pt, minus two
/// `gap-3` 12 pt gaps = 712 / 3 = 237.33 pt per card, minus 2 pt
/// `border-subtle` and 24 pt `p-3` = 211.33 pt. Mirrored by
/// `MemorySections.tsx`. At 15 heading columns each gets 14.09 pt (> 10.5 pt
/// em at 14 px `text-sm font-semibold`); at 20 body/window columns each gets
/// 10.55 pt (> 10.5 pt em at 14 px `text-sm`). ZWJ emoji sequences count their
/// component code points separately, erring toward a taller seat.
pub const HEADING_COLUMNS: usize = 15;
pub const BODY_COLUMNS: usize = 20;
pub const WINDOW_COLUMNS: usize = 20;

/// React's `text-sm font-semibold` / `--text-sm--line-height` (14 px, 600,
/// 20 px) and `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host `mt-1` (4 pt), `mt-2` (8 pt) and the three line heights.
pub const BODY_MARGIN: f32 = 4.0;
pub const WINDOW_MARGIN: f32 = 8.0;
pub const HEADING_LINE: i32 = 20;
pub const BODY_LINE: i32 = 20;
pub const WINDOW_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the heading and muted inks in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MemorySharedCardCopyProps {
    /// Already localized `memory.shared.heading`, e.g. "Shared memory" /
    /// "Gemeinsames Gedächtnis".
    pub heading_text: String,
    /// Already localized `memory.shared.body` (the honesty rule).
    pub body_text: String,
    /// Already localized `memory.shared.window` (the loaded-facts caveat).
    pub window_text: String,
    /// Exact host-computed copy height in points, 72..=400; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `memorySharedCardCopySeat(headingText, bodyText, windowText)`
/// in `MemorySections.tsx`: 20 pt per `text-sm` line over 15 heading / 20 body
/// / 20 window conservative columns, plus `mt-1` 4 pt and `mt-2` 8 pt. Return
/// `None` when the uncapped height exceeds 400 pt so the host can keep the
/// `break-words` DOM copy visible and omit the canvas; otherwise return the
/// required height, floored at 72 pt.
pub fn host_seat(heading: &str, body: &str, window: &str) -> Option<i32> {
    let heading_lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let body_lines = body.chars().count().div_ceil(BODY_COLUMNS).max(1);
    let window_lines = window.chars().count().div_ceil(WINDOW_COLUMNS).max(1);
    let required = (HEADING_LINE as usize)
        .saturating_mul(heading_lines)
        .saturating_add(BODY_MARGIN as usize)
        .saturating_add((BODY_LINE as usize).saturating_mul(body_lines))
        .saturating_add(WINDOW_MARGIN as usize)
        .saturating_add((WINDOW_LINE as usize).saturating_mul(window_lines));
    if required > MAX_SEAT as usize {
        None
    } else {
        Some(required.max(MIN_SEAT as usize) as i32)
    }
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("memory shared card copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("memory shared card copy needs a non-empty `{name}`"));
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
            "memory shared card copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `bodyText`, `windowText` and `seat`,
/// rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<MemorySharedCardCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("memory shared card copy props must be an object".into()),
    };
    let props = MemorySharedCardCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        window_text: required_non_empty(&value, "windowText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err(
            "memory shared card copy needs exactly headingText, bodyText, windowText and seat".into(),
        );
    }
    Ok(props)
}

pub struct MemorySharedCardCopyState {
    pub props: MemorySharedCardCopyProps,
}

impl MemorySharedCardCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: MemorySharedCardCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: MemorySharedCardCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut MemorySharedCardCopyState,
    props: MemorySharedCardCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque app background matching the host card interior (the
/// `rounded-row border-subtle` card has no background of its own). The host
/// 1 px border stays sole; `radius_sm() - 1.0` (7 pt) is the 8 pt host radius
/// inset 1 px.
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Host `text-secondary` clears WCAG AA on `bg_app` in both themes.
pub fn heading_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_app` (3.15:1 light; raw muted already
/// clears 4.85:1 in dark). Mirrors `memory_settings_copy.rs` /
/// `data_deletion_copy.rs`.
pub fn muted_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

/// Inner radius of the host `rounded-row` border (`radius-sm` 8 pt − 1 pt).
pub fn inner_radius(t: &Tokens) -> f32 {
    t.radius_sm() - 1.0
}

pub fn view(state: &MemorySharedCardCopyState, cx: &mut Cx<MemorySharedCardCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h2 / p.
    // The host `p-3` padding and `border-subtle` surround this overlay, so the
    // root has no padding of its own. No scroll viewport inside `aria-hidden`:
    // the host reserves the exact conservative seat, and `.wrap_anywhere()`
    // handles long localized copy.
    col()
        .key("memory-shared-card-copy")
        .test_id("memory-shared-card-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .radius(inner_radius(&t))
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("memory-shared-card-copy-heading")
                .test_id("memory-shared-card-copy-heading")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HEADING_FONT)
                .color(heading_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.body_text.clone())
                .key("memory-shared-card-copy-body")
                .test_id("memory-shared-card-copy-body")
                .mt(BODY_MARGIN)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(muted_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.window_text.clone())
                .key("memory-shared-card-copy-window")
                .test_id("memory-shared-card-copy-window")
                .mt(WINDOW_MARGIN)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(muted_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en strings and their exact
/// `memorySharedCardCopySeat` result (272 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Shared memory",
    "bodyText": "Facts stored here are shared with the agent and can be included in new chats. Changing a setting does not rewrite facts that are already saved here.",
    "windowText": "The list below shows the newest loaded facts; older facts may not be loaded.",
    "seat": 272
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> MemorySharedCardCopyState {
    MemorySharedCardCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_memory_shared_card_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Memory Shared Card Copy",
        (211.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "memory_shared_card_copy_tests.rs"]
mod tests;
