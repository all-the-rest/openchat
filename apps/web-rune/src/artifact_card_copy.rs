//! Title row and meta line of `ArtifactCard` as one Rune island (#165, #261).
//! The React host keeps the `<section>` framing, `figure` + signed `<img>`,
//! `PdfPreview` iframe, `card-actions` Open/Download buttons, `useDownload` /
//! `saveBlob`, `ErrorBanner`, all `data-testid`s, i18n and the `formatBytes` /
//! `formatArtifactDate` formatting. Only the copy block inside `card-body
//! gap-2 p-3` — the `<h3 class="card-title … text-sm">` title, the `badge
//! badge-outline badge-sm` kind pill, and the `text-xs text-muted` meta line —
//! is painted here, inside an `aria-hidden` overlay sized to the exact seat
//! reserved for that block alone.
//!
//! Props are strictly four plain fields resolved by the host:
//! `{titleText, kindText, metaText, seat}`. `titleText` is arbitrary-length
//! user data (empty allowed); `kindText` and `metaText` are host-localized /
//! host-formatted. `seat` is the exact integer from
//! `artifactCardCopySeat(...)` in `ArtifactCard.tsx`, mirrored by `host_seat`
//! here. No ids, URLs, events or credentials cross the boundary. The root is
//! `.a11y_hidden()` with no tab stops, so the host text remains the sole
//! accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Cx, Color, El, col, row, text};

use crate::theme::{Tokens, opaque_over};

/// Narrowest `card-body` column in points: 320 px viewport − 32 pt page `px-4`
/// − 2 pt card border − 24 pt `p-3`. Both mount contexts (the narrow session
/// rail and the wide 736 px viewer) share this 262 pt bound for seat derivation.
pub const NARROW_WIDTH: f32 = 262.0;
/// Widest viewer `card-body` column: `--container-image-card` (736 px) − 2 pt
/// card border − 24 pt `p-3`.
pub const WIDE_WIDTH: f32 = 710.0;

/// Host seat bounds in points, mirrored by `ARTIFACT_CARD_COPY_MIN_SEAT` and
/// `ARTIFACT_CARD_COPY_MAX_SEAT` in `ArtifactCard.tsx`. Above `MAX_SEAT` the
/// host does not mount the island and keeps the DOM copy.
pub const MIN_SEAT: i32 = 45;
pub const MAX_SEAT: i32 = 200;

/// Conservative DejaVu-cautious columns for the 13 px `text-xs` meta line in
/// the 262 pt column (one full em per character). Mirrored by
/// `ARTIFACT_CARD_COPY_META_COLUMNS` in `ArtifactCard.tsx`.
pub const META_COLUMNS: usize = 24;

/// React's `.card-title` + `text-sm` (`--text-sm--line-height`): 14 px, 600
/// weight, 20 pt, single-line truncated. `text-xs`: 13 px / 17 pt.
/// `badge-sm` mirrors daisyUI 5.8.1: 12 px / 400 / 18 pt.
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const META_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);
pub const BADGE_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(18.0);

/// `card-body gap-2` (8 pt), fixed 20 pt title row, `text-xs` line height, and
/// `badge-sm` geometry (`--size-selector` = 0.25 rem → 20 pt height,
/// `--radius-selector` = 1 rem → 16 pt radius, `--border` = 1 pt).
pub const GAP: f32 = 8.0;
pub const FIRST_ROW: i32 = 20;
pub const META_LINE: i32 = 17;
pub const HEADER_GAP: f32 = 8.0;
pub const BADGE_HEIGHT: f32 = 20.0;
pub const BADGE_PAD_X: f32 = 6.0;
pub const BADGE_RADIUS: f32 = 16.0;
pub const BADGE_BORDER: f32 = 1.0;

/// Minimum WCAG AA contrast for the small meta ink in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArtifactCardCopyProps {
    /// `artifact.title` — arbitrary-length user data (may be empty).
    pub title_text: String,
    /// Host-localized `artifacts.kind.*` badge text.
    pub kind_text: String,
    /// Host-resolved `artifacts.meta` (`formatBytes` + `formatArtifactDate`).
    pub meta_text: String,
    /// Exact host copy-block height in points, 45..=200. If conservative copy
    /// exceeds the cap, the host does not mount this island and keeps the DOM.
    pub seat: i32,
}

/// Exact mirror of `artifactCardCopySeat(...)` in `ArtifactCard.tsx`. The
/// title and kind badge share one fixed 20 pt single-line row, so only the
/// wrapped `text-xs` meta line grows the seat.
pub fn host_seat(p: &ArtifactCardCopyProps) -> i32 {
    let lines = p.meta_text.chars().count().div_ceil(META_COLUMNS).max(1);
    (FIRST_ROW + GAP as i32 + META_LINE * lines as i32).clamp(MIN_SEAT, MAX_SEAT)
}

fn required_string(value: &Value, name: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| format!("artifact card copy needs a string `{name}`"))
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = required_string(value, name)?;
    if text.trim().is_empty() {
        return Err(format!("artifact card copy needs a non-empty `{name}`"));
    }
    Ok(text)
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
            "artifact card copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes the four host props, rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<ArtifactCardCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("artifact card copy props must be an object".into()),
    };
    let props = ArtifactCardCopyProps {
        title_text: required_string(&value, "titleText")?,
        kind_text: required_non_empty(&value, "kindText")?,
        meta_text: required_non_empty(&value, "metaText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 4 {
        return Err(
            "artifact card copy needs exactly titleText, kindText, metaText and seat".into(),
        );
    }
    Ok(props)
}

pub struct ArtifactCardCopyState {
    pub props: ArtifactCardCopyProps,
}

impl ArtifactCardCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ArtifactCardCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ArtifactCardCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ArtifactCardCopyState,
    props: ArtifactCardCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque `bg-surface` ground matching the host `<section … bg-surface>`.
/// The host's `rounded-card border border-subtle` frame stays visible around
/// the overlay, so the island paints no border of its own.
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Opaque AA-safe meta ink derived from `text_muted`, darkened toward
/// `text_primary` where muted falls below 4.5:1 on `bg_surface` (3.23:1 light,
/// 4.48:1 dark). Mirrors `schedule_row_copy` / `request_age`.
pub fn muted_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

/// Opaque `badge-outline` pill fill mirroring daisyUI 5.8.1's
/// `--badge-bg: #0000` over the card's `--color-surface` → `bg_surface`.
pub fn badge_fill(t: &Tokens) -> Color {
    let transparent = Color::srgb_u8(0, 0, 0).alpha(0.0);
    opaque_over(transparent, fill(t))
}

/// Opaque 1 pt `badge-outline` border mirroring `border-color: currentColor`
/// where `--badge-color` is undefined → inherited `--color-base-content` →
/// `text_primary`.
pub fn badge_border(t: &Tokens) -> Color {
    opaque_over(t.text_primary(), badge_fill(t))
}

/// Opaque `badge-outline` text ink; `text_primary` reaches AA on `bg_surface`
/// in both themes with no darkening.
pub fn badge_ink(t: &Tokens) -> Color {
    opaque_over(t.text_primary(), badge_fill(t))
}

pub fn view(state: &ArtifactCardCopyState, cx: &mut Cx<ArtifactCardCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let background = fill(&t);
    let muted = muted_ink(&t);
    let badge = badge_fill(&t);
    // No `center_y()` (wave-6 R2): left/top aligned to track the host h3/p.
    // The root gap is the host `card-body gap-2`, so meta starts at y = 28.
    col()
        .key("artifact-card-copy")
        .test_id("artifact-card-copy")
        .w_full()
        .h_full()
        .gap(GAP)
        .fill(background)
        .a11y_hidden()
        .child(
            row()
                .key("artifact-card-copy-header")
                .test_id("artifact-card-copy-header")
                .w_full()
                .h(FIRST_ROW as f32)
                .gap(HEADER_GAP)
                .items_start()
                .a11y_hidden()
                .child(
                    text(p.title_text.clone())
                        .key("artifact-card-copy-title")
                        .test_id("artifact-card-copy-title")
                        .grow(1.0)
                        .min_w(0.0)
                        .truncate()
                        .align(Align::Start)
                        .font(TITLE_FONT)
                        .color(t.text_primary())
                        .a11y_hidden(),
                )
                .child(
                    row()
                        .key("artifact-card-copy-kind")
                        .test_id("artifact-card-copy-kind")
                        .h(BADGE_HEIGHT)
                        .px(BADGE_PAD_X)
                        .radius(BADGE_RADIUS)
                        .fill(badge)
                        .border(BADGE_BORDER, badge_border(&t))
                        .shrink_by(0.0)
                        .center()
                        .a11y_hidden()
                        .child(
                            text(p.kind_text.clone())
                                .key("artifact-card-copy-kind-text")
                                .test_id("artifact-card-copy-kind-text")
                                .font(BADGE_FONT)
                                .color(badge_ink(&t))
                                .a11y_hidden(),
                        ),
                ),
        )
        .child(
            text(p.meta_text.clone())
                .key("artifact-card-copy-meta")
                .test_id("artifact-card-copy-meta")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(META_FONT)
                .color(muted)
                .a11y_hidden(),
        )
}

/// Preview uses real en strings and their exact `artifactCardCopySeat` result.
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Interest calculator",
    "kindText": "App",
    "metaText": "2kB · Nov 18, 2026, 1:00 PM",
    "seat": 62
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ArtifactCardCopyState {
    ArtifactCardCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_artifact_card_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Artifact Card Copy",
        (NARROW_WIDTH, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "artifact_card_copy_tests.rs"]
mod tests;
