//! Standalone `py-6 text-sm text-muted` idle prompt of `SearchResults` as one
//! Rune island (#165, #261). The React host keeps the `SearchResults` container
//! with `resultsRef`, `onKeyDown` ArrowDown/ArrowUp navigation over
//! `[data-search-result]`, `aria-busy`, the `role="status"` count line, the
//! error / loading / ready branches with retry button, `GroupSection`
//! `<section aria-label>`, `h2` and group status/count spans, `HitRow` links and
//! unarchive controls, the W15 `search-disabled-hint-copy` island, and all i18n.
//! Only the idle `<p>` is painted here, inside an `aria-hidden` overlay covering
//! that paragraph alone, including its 24 pt `py-6` top and bottom padding.
//! The 20 pt `gap-5` above in `SearchPage` keeps the overlay strictly clear of
//! the search `<form>`. No island is mounted outside the idle branch. When the
//! conservative host estimate exceeds 200 pt, the host keeps the `break-words`
//! DOM copy visible and does not mount the island rather than clipping it.
//!
//! Props are strictly `{promptText, seat}`: `promptText` is host-resolved via
//! `t("search.prompt")` (static, no query interpolation), and `seat` is the
//! exact integer from `searchIdlePromptCopySeat(promptText)` in
//! `SearchResults.tsx`, mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here.
//! No search query, source id, hit title, snippet or URL crosses the boundary.
//! The root is `.a11y_hidden()` with no tab stops, so the host `<p>` remains
//! the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `searchIdlePromptCopySeat` in
/// `SearchResults.tsx`. The seat includes the 24 pt `py-6` top and bottom
/// padding, so its formula minimum is 24 + 20 + 24 = 68 pt.
pub const MIN_SEAT: i32 = 68;
pub const MAX_SEAT: i32 = 200;

/// Conservative code-point columns for the narrowest 288 pt search column
/// (`SearchPage.tsx` `max-w-3xl px-4` at a 320 px viewport → 288 pt; the
/// `SearchResults` idle `<p>` is full width, `py-6` is vertical only).
/// Mirrored by `SearchResults.tsx`. At 20 columns each gets 14.40 pt/col, wider
/// than one full-width 14 px glyph advance (`text-sm`), so CJK and emoji copy
/// cannot be under-seated. ZWJ emoji sequences count their component code
/// points separately, erring toward a taller seat.
pub const PROMPT_COLUMNS: usize = 20;

/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const PROMPT_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
pub const PROMPT_LINE: i32 = 20;

/// Host `py-6` (24 pt each side); mirrored by the Rune root so text y-aligns.
pub const COPY_PAD_Y: f32 = 24.0;

/// Minimum WCAG AA contrast for the muted ink on `bg_app`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SearchIdlePromptCopyProps {
    /// Already localized `search.prompt`.
    pub prompt_text: String,
    /// Exact host-computed copy height in points, 68..=200 (including `py-6`);
    /// oversized copy is kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `searchIdlePromptCopySeat(promptText)` in
/// `SearchResults.tsx`: 24 pt `py-6` top, 20 pt per `text-sm` line over 20
/// conservative columns, 24 pt `py-6` bottom. Return `None` when the uncapped
/// height exceeds 200 pt so the host can keep the `break-words` DOM prompt
/// visible and omit the canvas; otherwise return the required height, floored
/// at 68 pt (the formula minimum).
pub fn host_seat(prompt: &str) -> Option<i32> {
    let lines = prompt.chars().count().div_ceil(PROMPT_COLUMNS).max(1);
    let required = 2 * (COPY_PAD_Y as usize) + (PROMPT_LINE as usize) * lines;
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
        .ok_or_else(|| format!("search idle prompt copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("search idle prompt copy needs a non-empty `{name}`"));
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
            "search idle prompt copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `promptText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<SearchIdlePromptCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("search idle prompt copy props must be an object".into()),
    };
    let props = SearchIdlePromptCopyProps {
        prompt_text: required_non_empty(&value, "promptText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("search idle prompt copy needs exactly promptText and seat".into());
    }
    Ok(props)
}

pub struct SearchIdlePromptCopyState {
    pub props: SearchIdlePromptCopyProps,
}

impl SearchIdlePromptCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: SearchIdlePromptCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SearchIdlePromptCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SearchIdlePromptCopyState,
    props: SearchIdlePromptCopyProps,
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
/// `search_disabled_hint_copy.rs` / `agents_browser_default_hint_copy.rs`.
pub fn prompt_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &SearchIdlePromptCopyState,
    cx: &mut Cx<SearchIdlePromptCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host `<p>`.
    // The seat already includes the 48 pt `py-6` vertical padding, mirrored by
    // `.pt(24.0)` / `.pb(24.0)` so the text y-aligns with the host paragraph.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("search-idle-prompt-copy")
        .test_id("search-idle-prompt-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .pt(COPY_PAD_Y)
        .pb(COPY_PAD_Y)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.prompt_text.clone())
                .key("search-idle-prompt-copy-text")
                .test_id("search-idle-prompt-copy-text")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(PROMPT_FONT)
                .color(prompt_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale string and its exact
/// `searchIdlePromptCopySeat` result (68 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "promptText": "Type a search term.",
    "seat": 68
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SearchIdlePromptCopyState {
    SearchIdlePromptCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_search_idle_prompt_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Search Idle Prompt Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "search_idle_prompt_copy_tests.rs"]
mod tests;
