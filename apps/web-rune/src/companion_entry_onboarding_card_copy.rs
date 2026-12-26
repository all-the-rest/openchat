//! The first-run `companion-onboarding-card` copy of `CompanionEntry` as one
//! Rune island (#165, #261). The React host keeps the `<nav
//! aria-label={t("companion.entry.navLabel")} data-testid="companion-nav">`
//! frame, the loading / retry branches, `companion-list` rows, the `mt-2`
//! `companion-onboarding-start` button, `companion-new`, `companion.entry.capHint`,
//! `CompanionCreateDialog`, `CompanionOnboarding`, `useCompanions` / `useSessions`
//! / `usePendingApprovals` and all i18n. Only the `text-sm font-medium` title
//! and `mt-0.5 text-xs text-muted` body are painted here, and only in the
//! `!loading && !failed && companions.length === 0` branch.
//!
//! Props are strictly `{titleText, bodyText, seat}`: both strings are
//! host-resolved via `t("companion.onboarding.cardTitle")` and
//! `t("companion.onboarding.cardBody")` (no companion ids, display names,
//! statuses or approvals cross the boundary), and `seat` mirrors
//! `companionEntryOnboardingCardCopySeat` in `CompanionEntry.tsx`, which also
//! reserves `min-h-[var(--companion-entry-onboarding-card-copy-seat)]` on the
//! copy wrapper so the `mt-2` start button stays below the opaque overlay. The
//! overlay sits at `inset-x-0 top-0` of the padded card (1 px inside the host
//! border) with height `seat + 8` (host `p-2` top padding plus the copy seat)
//! and `radius_sm() - 1.0` = 7 pt so the host border stays sole; above 240 pt the
//! host keeps the visible `break-words` DOM copy and omits the canvas. The
//! `.a11y_hidden()` root has no tab stops, so the host paragraphs remain the
//! sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `companionEntryOnboardingCardCopySeat`
/// in `CompanionEntry.tsx`.
pub const MIN_SEAT: i32 = 39;
pub const MAX_SEAT: i32 = 240;

/// Conservative code-point columns for the narrowest 230 pt card text column:
/// `SessionSidebar.tsx`'s `w-[340px] max-w-[85vw]` resolves to
/// `min(340, 0.85 · 320) = 272 pt` at a 320 px viewport, minus 24 pt nav
/// `px-3` = 248 pt card, minus 2 pt `border-subtle` and 16 pt `p-2` = 230 pt.
/// At 16 title columns each gets 14.375 pt ≥ one full-width 14 px glyph
/// advance at the 14 px `text-sm` size; at 17 body columns each gets 13.5 pt
/// ≥ one full-width 13 px glyph advance at the 13 px `text-xs` size, so CJK
/// and emoji body copy cannot be under-seated. Wide glyphs count component
/// code points, erring toward a taller seat. Mirrored by `CompanionEntry.tsx`.
pub const TITLE_COLUMNS: usize = 16;
pub const BODY_COLUMNS: usize = 17;

/// React's `text-sm font-medium` / `--text-sm--line-height` (14 px, 500, 20 px)
/// and `text-xs text-muted` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 500.0).lh(20.0);
pub const BODY_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Host `mt-0.5` (2 pt) and the two line heights; `MIN_SEAT` is their sum with
/// one line of title and one line of body.
pub const BODY_MARGIN: f32 = 2.0;
pub const TITLE_LINE: i32 = 20;
pub const BODY_LINE: i32 = 17;

/// Host card `p-2` insets (8 pt): horizontal padding aligns the text edge and
/// `COPY_PAD_TOP` aligns the painted copy with the host text below the `p-2`
/// top padding. The seat is the two-paragraph copy height alone; the host
/// overlay adds the 8 pt top padding (`seat + 8`), so the canvas covers the
/// host copy exactly and the sweep from `MIN_SEAT` fits without clipping.
pub const CARD_PAD_X: f32 = 8.0;
pub const COPY_PAD_TOP: f32 = 8.0;

/// Minimum WCAG AA contrast for the title and body inks on `bg_surface`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompanionEntryOnboardingCardCopyProps {
    /// Already localized `companion.onboarding.cardTitle`.
    pub title_text: String,
    /// Already localized `companion.onboarding.cardBody`.
    pub body_text: String,
    /// Exact host-computed copy height in points, 39..=240; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `companionEntryOnboardingCardCopySeat(titleText, bodyText)`
/// in `CompanionEntry.tsx`: 20 pt per title line over 16 conservative columns,
/// `mt-0.5` 2 pt, and 17 pt per body line over 17 columns. Return `None` above
/// 240 pt so the host can keep the `break-words` DOM copy and omit the canvas;
/// otherwise return the required height, floored at 39 pt.
pub fn host_seat(title: &str, body: &str) -> Option<i32> {
    let title_lines = title.chars().count().div_ceil(TITLE_COLUMNS).max(1);
    let body_lines = body.chars().count().div_ceil(BODY_COLUMNS).max(1);
    let required = TITLE_LINE * title_lines as i32
        + BODY_MARGIN as i32
        + BODY_LINE * body_lines as i32;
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
        .ok_or_else(|| format!("companion entry onboarding card copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("companion entry onboarding card copy needs a non-empty `{name}`"));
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
            "companion entry onboarding card copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `bodyText` and `seat`, rejecting
/// missing or extra fields.
pub fn parse_props(raw: &str) -> Result<CompanionEntryOnboardingCardCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("companion entry onboarding card copy props must be an object".into()),
    };
    let props = CompanionEntryOnboardingCardCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err(
            "companion entry onboarding card copy needs exactly titleText, bodyText and seat".into(),
        );
    }
    Ok(props)
}

pub struct CompanionEntryOnboardingCardCopyState {
    pub props: CompanionEntryOnboardingCardCopyProps,
}

impl CompanionEntryOnboardingCardCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: CompanionEntryOnboardingCardCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: CompanionEntryOnboardingCardCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut CompanionEntryOnboardingCardCopyState,
    props: CompanionEntryOnboardingCardCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card ground matching the host `bg-surface`. The 1 px
/// `rounded-row border-subtle` host border is outside the overlay and remains
/// sole; `radius_sm() - 1.0` (7 pt) matches the 8 pt host radius inset 1 px.
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Host `text_primary` clears WCAG AA on `bg_surface` in both themes.
pub fn title_ink(t: &Tokens) -> Color {
    t.text_primary()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_surface` (as in `memory_settings_copy.rs`).
pub fn body_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

/// Inner radius of the 1 px inset overlay (`rounded-row` 8 pt − 1 pt).
pub fn inner_radius(t: &Tokens) -> f32 {
    t.radius_sm() - 1.0
}

pub fn view(
    state: &CompanionEntryOnboardingCardCopyState,
    cx: &mut Cx<CompanionEntryOnboardingCardCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host card's
    // copy block. No scroll viewport inside `aria-hidden`: the host reserves
    // the conservative seat before the `mt-2` start button, and
    // `.wrap_anywhere()` handles long localized copy. Horizontal `p-2` aligns
    // with the host text edge and `pt(COPY_PAD_TOP)` puts the painted copy
    // exactly below the host `p-2` top padding; the seat is copy height alone
    // and the host overlay adds the 8 pt top padding. Root radius 7 pt keeps
    // the host border sole.
    col()
        .key("companion-entry-onboarding-card-copy")
        .test_id("companion-entry-onboarding-card-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .px(CARD_PAD_X)
        .pt(COPY_PAD_TOP)
        .radius(inner_radius(&t))
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("companion-entry-onboarding-card-copy-title")
                .test_id("companion-entry-onboarding-card-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(TITLE_FONT)
                .color(title_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.body_text.clone())
                .key("companion-entry-onboarding-card-copy-body")
                .test_id("companion-entry-onboarding-card-copy-body")
                .mt(BODY_MARGIN)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(body_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en strings and their exact
/// `companionEntryOnboardingCardCopySeat` result (144 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Meet your Companion",
    "bodyText": "An always-on helper with one long-lived conversation. Set it up in a few skippable steps.",
    "seat": 144
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> CompanionEntryOnboardingCardCopyState {
    CompanionEntryOnboardingCardCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_companion_entry_onboarding_card_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Companion Entry Onboarding Card Copy",
        (246.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "companion_entry_onboarding_card_copy_tests.rs"]
mod tests;
