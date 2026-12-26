//! Heading and description copy of `LibraryPage` as one Rune island
//! (#165, #261). The React host keeps the `library-scroll` container with
//! `useScrollRestoration`, the `useRestoreFocus` / `useHeadingFocus` /
//! `usePinSettleFocus` lifecycle landing on the host `h1` via a dual ref
//! callback, the `library-status` `role="status" aria-live="polite"` region,
//! the loading / `library-retry` branch, `LibrarySkeleton` / `LibraryError` /
//! `LibraryEmpty` and their `<Link>`s, `ArtifactSection` rows, `ImageGallery`,
//! `useArtifacts()` and all i18n. Unlike `ImagesPage`, this `<header>` has no
//! sibling button or link, and the `h1` has no `id` / `aria-labelledby`
//! pointing at it: its dual ref is a `tabIndex={-1} outline-none` programmatic
//! focus target exactly like the W13 settings headers, so the bounded `h1 + p`
//! header promotion is justified. Only the `h1` and description `p` are painted
//! here, inside an `aria-hidden` overlay on the `relative` `<header>` that
//! stops strictly before the `gap-5` and `library-status` live region. When the
//! conservative host estimate exceeds 240 pt, the host keeps the `break-words`
//! DOM copy visible and does not mount the island.
//!
//! Props are strictly `{headingText, descriptionText, seat}`: both strings are
//! host-resolved via `t()` (`library.title` and `library.description`), and
//! `seat` is the exact integer from
//! `libraryPageHeaderCopySeat(headingText, descriptionText)` in `LibraryPage.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No artifact ids,
//! titles, URLs, sizes or dates cross the boundary. The root is `.a11y_hidden()`
//! with no tab stops, so the host h1 / p remain the sole accessible
//! representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `libraryPageHeaderCopySeat` in
/// `LibraryPage.tsx`.
pub const MIN_SEAT: i32 = 52;
pub const MAX_SEAT: i32 = 240;

/// Conservative code-point columns for the narrowest 288 pt library column
/// (`max-w-[768px] px-4` at a 320 px viewport, `LibraryPage.tsx:79`). Mirrored
/// by `LibraryPage.tsx`. At 16 heading columns each gets 18.00 pt ≥ one
/// full-width em of the 18 px `text-lg font-semibold` size, and at 20
/// description columns each gets 14.40 pt ≥ one full-width em of the 14 px
/// `text-sm` size, so CJK/emoji copy cannot be under-seated. ZWJ emoji
/// sequences count their component code points separately, erring toward a
/// taller seat.
pub const HEADING_COLUMNS: usize = 16;
pub const DESCRIPTION_COLUMNS: usize = 20;

/// React's `text-lg font-semibold` / `--text-lg--line-height` (18 px, 600,
/// 28 px) and `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const HEADING_FONT: TextStyle = TextStyle::new(18.0, 600.0).lh(28.0);
pub const DESCRIPTION_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host `gap-1` (4 pt), and the two line heights.
pub const DESCRIPTION_MARGIN: f32 = 4.0;
pub const HEADING_LINE: i32 = 28;
pub const DESCRIPTION_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the heading and description inks in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LibraryPageHeaderCopyProps {
    /// Already localized `library.title`, e.g. "Library" / "Bibliothek".
    pub heading_text: String,
    /// Already localized `library.description`.
    pub description_text: String,
    /// Exact host-computed copy height in points, 52..=240; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `libraryPageHeaderCopySeat(headingText, descriptionText)`
/// in `LibraryPage.tsx`: 28 pt per `text-lg` heading line over 16 conservative
/// columns, 4 pt `gap-1`, and 20 pt per `text-sm` description line over 20
/// columns. Return `None` when the uncapped height exceeds 240 pt so the host
/// can keep the `break-words` DOM copy visible and omit the canvas; otherwise
/// return the required height, floored at 52 pt.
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
        .ok_or_else(|| format!("library page header copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("library page header copy needs a non-empty `{name}`"));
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
            "library page header copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `descriptionText` and `seat`,
/// rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<LibraryPageHeaderCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("library page header copy props must be an object".into()),
    };
    let props = LibraryPageHeaderCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        description_text: required_non_empty(&value, "descriptionText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("library page header copy needs exactly headingText, descriptionText and seat".into());
    }
    Ok(props)
}

pub struct LibraryPageHeaderCopyState {
    pub props: LibraryPageHeaderCopyProps,
}

impl LibraryPageHeaderCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: LibraryPageHeaderCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: LibraryPageHeaderCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut LibraryPageHeaderCopyState,
    props: LibraryPageHeaderCopyProps,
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

pub fn view(state: &LibraryPageHeaderCopyState, cx: &mut Cx<LibraryPageHeaderCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h1 / p.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("library-page-header-copy")
        .test_id("library-page-header-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("library-page-header-copy-heading")
                .test_id("library-page-header-copy-heading")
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
                .key("library-page-header-copy-description")
                .test_id("library-page-header-copy-description")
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
/// `libraryPageHeaderCopySeat` result (112 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Library",
    "descriptionText": "Everything your agent has written: documents, images and files.",
    "seat": 112
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> LibraryPageHeaderCopyState {
    LibraryPageHeaderCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_library_page_header_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Library Page Header Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "library_page_header_copy_tests.rs"]
mod tests;
