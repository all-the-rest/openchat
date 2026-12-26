//! Heading and description copy of `MemoryPage` as one Rune island (#165, #261).
//! The React host keeps the `mx-auto w-full max-w-[1100px] px-4 py-6` page
//! frame, `MemoryDistinctionCards` (with its own Wave-10 island), the
//! `memory-export` link, the deferred `memory-data-notice` inline-`<Link>`
//! seam, the `memory-showing` / `memory-jump-announcement` live regions,
//! loading / error / empty branches, archive search with facts/audit sections,
//! `useMemoryPage()` and all i18n. Only the `h1` and description `p` are
//! painted here, inside an `aria-hidden` overlay on a `relative` header
//! wrapper that stops strictly before the 16 pt `mt-4` gap and
//! `MemoryDistinctionCards`. When the conservative host estimate exceeds
//! 240 pt, the host keeps the `break-words` DOM copy visible and does not
//! mount the island.
//!
//! Props are strictly `{headingText, descriptionText, seat}`: both strings are
//! host-resolved via `t()` (`memory.title` and `memory.description`), and `seat`
//! is the exact integer from `memoryPageHeaderCopySeat(headingText,
//! descriptionText)` in `MemoryPage.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` and
//! `host_seat` here. No fact ids, topics, counts, dates or URLs cross the
//! boundary. The root is `.a11y_hidden()` with no tab stops, so the host
//! h1 / p remain the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `memoryPageHeaderCopySeat` in
/// `MemoryPage.tsx`.
pub const MIN_SEAT: i32 = 54;
pub const MAX_SEAT: i32 = 240;

/// Conservative code-point columns for the narrowest 288 pt memory column
/// (`max-w-[1100px] px-4` at a 320 px viewport, `MemoryPage.tsx:175`).
/// Mirrored by `MemoryPage.tsx`. At 13 heading columns each gets 22.15 pt ≥
/// one full-width em of the 21 px `--text-xl` 1.3125rem `text-xl font-semibold`
/// size (stricter than the 14-column / 20 px settings convention), and at 20
/// description columns each gets 14.40 pt ≥ one full-width em of the 14 px
/// `text-sm` size, so CJK/emoji copy cannot be under-seated. ZWJ emoji
/// sequences count their component code points separately, erring toward a
/// taller seat.
pub const HEADING_COLUMNS: usize = 13;
pub const DESCRIPTION_COLUMNS: usize = 20;

/// React's `text-xl font-semibold` / `--text-xl--line-height` (21 px, 600,
/// 30 px) and `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const HEADING_FONT: TextStyle = TextStyle::new(21.0, 600.0).lh(30.0);
pub const DESCRIPTION_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host `mt-1` (4 pt), and the two line heights.
pub const DESCRIPTION_MARGIN: f32 = 4.0;
pub const HEADING_LINE: i32 = 30;
pub const DESCRIPTION_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the heading and description inks in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MemoryPageHeaderCopyProps {
    /// Already localized `memory.title`, e.g. "Memory" / "Gedächtnis".
    pub heading_text: String,
    /// Already localized `memory.description`.
    pub description_text: String,
    /// Exact host-computed copy height in points, 54..=240; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `memoryPageHeaderCopySeat(headingText, descriptionText)`
/// in `MemoryPage.tsx`: 30 pt per `text-xl` heading line over 13 conservative
/// columns, 4 pt `mt-1`, and 20 pt per `text-sm` description line over 20
/// columns. Return `None` when the uncapped height exceeds 240 pt so the host
/// can keep the `break-words` DOM copy visible and omit the canvas; otherwise
/// return the required height, floored at 54 pt.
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
        .ok_or_else(|| format!("memory page header copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("memory page header copy needs a non-empty `{name}`"));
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
            "memory page header copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `descriptionText` and `seat`,
/// rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<MemoryPageHeaderCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("memory page header copy props must be an object".into()),
    };
    let props = MemoryPageHeaderCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        description_text: required_non_empty(&value, "descriptionText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("memory page header copy needs exactly headingText, descriptionText and seat".into());
    }
    Ok(props)
}

pub struct MemoryPageHeaderCopyState {
    pub props: MemoryPageHeaderCopyProps,
}

impl MemoryPageHeaderCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: MemoryPageHeaderCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: MemoryPageHeaderCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut MemoryPageHeaderCopyState,
    props: MemoryPageHeaderCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque app background matching the host `bg-app`; the island paints no
/// border, so the surrounding React frame stays sole.
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// `text_primary` clears WCAG AA on `bg_app` in both themes.
pub fn heading_ink(t: &Tokens) -> Color {
    t.text_primary()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_app`. Mirrors `memory_settings_copy.rs`.
pub fn description_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(state: &MemoryPageHeaderCopyState, cx: &mut Cx<MemoryPageHeaderCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h1 / p.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("memory-page-header-copy")
        .test_id("memory-page-header-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("memory-page-header-copy-heading")
                .test_id("memory-page-header-copy-heading")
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
                .key("memory-page-header-copy-description")
                .test_id("memory-page-header-copy-description")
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
/// `memoryPageHeaderCopySeat` result (94 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Memory",
    "descriptionText": "Facts the agent remembers about you. You have the final say.",
    "seat": 94
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> MemoryPageHeaderCopyState {
    MemoryPageHeaderCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_memory_page_header_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Memory Page Header Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "memory_page_header_copy_tests.rs"]
mod tests;
