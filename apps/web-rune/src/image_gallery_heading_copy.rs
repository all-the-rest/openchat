//! The `mb-2 text-sm font-semibold` `h2` heading of `ImageGallery` as one Rune
//! island (#165, #261). The React host keeps the `<section
//! data-testid="artifact-gallery">` frame, the `images.length === 0` early
//! return, `focusKey` / `saveFocusArtifact` opener tracking, the thumbnail `<ul>`
//! grid with BFF-signed `src`, `referrerPolicy`, `aspect-[4/3]` tiles,
//! `aria-label={t("artifacts.open", { title })}`, `artifact-gallery-item` /
//! `artifact-gallery-image` testids and all i18n. Only the static
//! `t("artifacts.galleryTitle")` heading is painted here, inside an `aria-hidden`
//! overlay on a `relative` heading wrapper that carries `mb-2` and reserves
//! `min-h-[var(--image-gallery-heading-copy-seat)]`, so the overlay stops
//! strictly before `mb-2` and the first thumbnail link (whose `aria-label` and
//! focus ring stay sole). `/images` passes `showHeading={false}`, so the island
//! never mounts there. When the conservative host estimate exceeds 120 pt, the
//! host keeps the `break-words` DOM copy visible and does not mount the island.
//!
//! Props are strictly `{headingText, seat}`: `headingText` is host-resolved via
//! `t("artifacts.galleryTitle")`, and `seat` is the exact integer from
//! `imageGalleryHeadingCopySeat(headingText)` in `ImageGallery.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No artifact ids, titles or signed
//! URLs cross the boundary. The root is `.a11y_hidden()` with no tab stops, so
//! the host `<h2>` remains the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `imageGalleryHeadingCopySeat` in
/// `ImageGallery.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 120;

/// Conservative code-point columns for the narrowest 288 pt library column
/// (`max-w-[768px] px-4` at a 320 px viewport). Mirrored by
/// `ImageGallery.tsx`. At 20 columns each gets 14.40 pt/col, wider than one
/// full-width 14 px glyph advance (`text-sm font-semibold`), so CJK and emoji
/// copy cannot be under-seated. ZWJ emoji sequences count their component code
/// points separately, erring toward a taller seat.
pub const HEADING_COLUMNS: usize = 20;

/// React's `text-sm font-semibold` / `--text-sm--line-height` (14 px, 600, 20 px).
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const HEADING_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the heading ink on `bg_app` in both themes
/// (18.94:1 light, 15.93:1 dark).
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImageGalleryHeadingCopyProps {
    /// Already localized `artifacts.galleryTitle`, e.g. "Image gallery" /
    /// "Bildergalerie".
    pub heading_text: String,
    /// Exact host-computed copy height in points, 20..=120; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `imageGalleryHeadingCopySeat(headingText)` in
/// `ImageGallery.tsx`: 20 pt per `text-sm` heading line over 20 conservative
/// columns. Return `None` when the uncapped height exceeds 120 pt so the host
/// can keep the `break-words` DOM copy visible and omit the canvas; otherwise
/// return the required height, floored at 20 pt (the formula minimum).
pub fn host_seat(heading: &str) -> Option<i32> {
    let lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let required = HEADING_LINE as usize * lines;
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
        .ok_or_else(|| format!("image gallery heading copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("image gallery heading copy needs a non-empty `{name}`"));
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
            "image gallery heading copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<ImageGalleryHeadingCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("image gallery heading copy props must be an object".into()),
    };
    let props = ImageGalleryHeadingCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("image gallery heading copy needs exactly headingText and seat".into());
    }
    Ok(props)
}

pub struct ImageGalleryHeadingCopyState {
    pub props: ImageGalleryHeadingCopyProps,
}

impl ImageGalleryHeadingCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ImageGalleryHeadingCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ImageGalleryHeadingCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ImageGalleryHeadingCopyState,
    props: ImageGalleryHeadingCopyProps,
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

/// Host `text-primary` clears WCAG AA on `bg_app` in both themes (18.94:1
/// light, 15.93:1 dark), so no ink darkening is needed.
pub fn heading_ink(t: &Tokens) -> Color {
    t.text_primary()
}

pub fn view(
    state: &ImageGalleryHeadingCopyState,
    cx: &mut Cx<ImageGalleryHeadingCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h2.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("image-gallery-heading-copy")
        .test_id("image-gallery-heading-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("image-gallery-heading-copy-heading")
                .test_id("image-gallery-heading-copy-heading")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HEADING_FONT)
                .color(heading_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en string and its exact
/// `imageGalleryHeadingCopySeat` result (20 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Image gallery",
    "seat": 20
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ImageGalleryHeadingCopyState {
    ImageGalleryHeadingCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_image_gallery_heading_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Image Gallery Heading Copy",
        (288.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "image_gallery_heading_copy_tests.rs"]
mod tests;
