//! The name + size + status text row of one `PendingShareFiles` chip as a Rune
//! island (#165, #261). The React host keeps the `<ul>` / `<li data-status>`,
//! daisyUI `badge` classes, `title`, name fallback span with `max-w-48 truncate`,
//! visible size/status fallback spans, `formatChatFileSize(file.size, locale)`,
//! i18n and the remove `<button>` with its `onRemove(index)` handler. Only the
//! three text spans are covered by the `aria-hidden` island overlay; the button
//! is a sibling outside it, so its focus ring and clicks stay host-owned.
//!
//! Strict props `{nameText, sizeText, statusText, failed, seat}`: all three
//! strings are host-resolved (including `Intl` size and localized pending /
//! failed status), `failed` is a strict boolean and `seat` is the exact 24 pt
//! chip text-row height mirrored by `PENDING_SHARE_CHIP_SEAT` in
//! `PendingShareFiles.tsx`. No ids, events or credentials cross the boundary.
//! The root is `.a11y_hidden()` with no tab stops.
//!
//! Backdrop derivation (daisyUI 5.8.1 `.badge` / `.badge-ghost` /
//! `.badge-error` in `apps/web/src/styles.css`): the base `.badge` sets
//! `--size: calc(var(--size-selector, .25rem) * 6)` = 24 px (with
//! `--size-selector: 0.25rem`), `height: var(--size)` and
//! `border: 1px solid var(--badge-color, var(--color-base-200))`.
//! `.badge-ghost` sets `background-color: var(--color-base-200)` — the
//! composer's `--color-surface`, opaque `#ffffff` light / `#1b1b1b` dark —
//! mapped to Rune `bg_surface` (`#ffffff` light / `#161a21` dark; the dark
//! divergence matches the other badge islands). `.badge-error` sets
//! `--badge-color: var(--color-error)`, so `--badge-bg` resolves to the full
//! opaque error colour (`#c22b22` light / `#f85149` dark), mapped exactly to
//! Rune `danger` — not a tinted approximation. Both fills are opaque, so
//! `clear_color()` is never black; no precompositing or island border is
//! needed (the host badge border is sole).

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, Color, El, row, text};

use crate::theme::{Tokens, opaque_over};

/// daisyUI `.badge` (md) `height: var(--size)` = `0.25rem * 6` = 24 px.
/// `py-1` (4 pt each side) and the 1 pt border bound the name span's 21 pt
/// line (14 px `.badge` font × Tailwind preflight's unitless 1.5 line-height),
/// which is centered inside the fixed 24 pt pill; the seat covers the whole
/// text-bearing box without spilling past the pill's top/bottom edges.
/// Mirrored by `PENDING_SHARE_CHIP_SEAT` in `PendingShareFiles.tsx`.
pub const SEAT: i32 = 24;
pub const MIN_SEAT: i32 = SEAT;
pub const MAX_SEAT: i32 = SEAT;

/// Name span inherits `.badge`'s `.875rem` = 14 px font size and Tailwind
/// preflight's `line-height: 1.5` → 21 pt. Meta spans use `text-xs`: 13 px /
/// 17 pt (`styles.css --text-xs--line-height: 1.0625rem`).
pub const NAME_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(21.0);
pub const META_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Host `gap-1.5` between the three text spans.
pub const GAP: f32 = 6.0;
/// Host name span's `max-w-48` (192 px / 192 pt).
pub const NAME_MAX_W: f32 = 192.0;

/// Minimum WCAG AA contrast for both inks on the chip fill.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PendingShareChipProps {
    /// Full host file name (ellipsized inside the seat by Rune; `title` stays host-side).
    pub name_text: String,
    /// `formatChatFileSize(file.size, locale)`, host-resolved.
    pub size_text: String,
    /// `t("composer.sharedFilePending")` or `t("composer.sharedFileFailed")`.
    pub status_text: String,
    /// Mirrors `failed.includes(file.name)` (`badge-error` vs `badge-ghost`).
    pub failed: bool,
    /// Exact host chip text-row height in points (`24`).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("pending share chip needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("pending share chip needs a non-empty `{name}`"));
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
            "pending share chip `seat` must be the integer {SEAT} for the `.badge` height"
        )),
    }
}

/// Strict contract: exactly `{nameText, sizeText, statusText, failed, seat}`.
pub fn parse_props(raw: &str) -> Result<PendingShareChipProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("pending share chip props must be an object".into()),
    };
    let props = PendingShareChipProps {
        name_text: required_non_empty(&value, "nameText")?,
        size_text: required_non_empty(&value, "sizeText")?,
        status_text: required_non_empty(&value, "statusText")?,
        failed: value
            .get("failed")
            .and_then(Value::as_bool)
            .ok_or_else(|| "pending share chip needs a boolean `failed`".to_owned())?,
        seat: seat(&value)?,
    };
    if fields.len() != 5 {
        return Err(
            "pending share chip needs exactly nameText, sizeText, statusText, failed and seat"
                .into(),
        );
    }
    Ok(props)
}

pub struct PendingShareChipState {
    pub props: PendingShareChipProps,
}

impl PendingShareChipState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: PendingShareChipProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: PendingShareChipProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut PendingShareChipState,
    props: PendingShareChipProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque chip fill: `bg_surface` for `badge-ghost`, `danger` for `badge-error`.
pub fn fill(t: &Tokens, failed: bool) -> Color {
    if failed {
        t.danger()
    } else {
        t.bg_surface()
    }
}

/// `--color-base-content` (`text_primary`) for pending, `--color-error-content`
/// (`text_inverse`) for failed; both reach AA on their fill in both themes.
pub fn name_ink(t: &Tokens, failed: bool) -> Color {
    if failed {
        t.text_inverse()
    } else {
        t.text_primary()
    }
}

/// Opaque AA-safe ink for the size/status spans, derived from the host's
/// `opacity-70` on the name ink over the chip fill. Pending reaches AA at 0.70
/// alpha in both themes (7.34:1 light, 7.74:1 dark). On the full `danger` fill
/// the same 0.70 alpha falls below AA (3.49:1 light, 3.92:1 dark), so the
/// failed meta is brightened toward full `text_inverse` at 0.90 alpha
/// (4.91:1 light, 5.29:1 dark) while staying dimmer than the name.
pub fn meta_ink(t: &Tokens, failed: bool) -> Color {
    let bg = fill(t, failed);
    let ink = name_ink(t, failed);
    let host_like = opaque_over(ink.alpha(0.70), bg);
    if t.contrast(host_like, bg) >= MIN_TEXT_CONTRAST {
        host_like
    } else {
        opaque_over(ink.alpha(0.90), bg)
    }
}

pub fn view(state: &PendingShareChipState, cx: &mut Cx<PendingShareChipState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    row()
        .key("pending-share-chip")
        .test_id("pending-share-chip")
        .w_full()
        .h_full()
        .min_w(0.0)
        .center_y()
        .gap(GAP)
        .fill(fill(&t, p.failed))
        // The host spans are the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.name_text.clone())
                .key("pending-share-chip-name")
                .test_id("pending-share-chip-name")
                // One ellipsized line capped like the host's `max-w-48 truncate`.
                .truncate()
                .min_w(0.0)
                .max_w(NAME_MAX_W)
                .font(NAME_FONT)
                .color(name_ink(&t, p.failed))
                .a11y_hidden(),
        )
        .child(
            text(p.size_text.clone())
                .key("pending-share-chip-size")
                .test_id("pending-share-chip-size")
                .font(META_FONT)
                .color(meta_ink(&t, p.failed))
                .a11y_hidden(),
        )
        .child(
            text(p.status_text.clone())
                .key("pending-share-chip-status")
                .test_id("pending-share-chip-status")
                .font(META_FONT)
                .color(meta_ink(&t, p.failed))
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> PendingShareChipState {
    PendingShareChipState::from_props(
        parse_props(
            r#"{"nameText":"shared-photo-from-phone.png","sizeText":"1.2 MB","statusText":"Waits for send","failed":false,"seat":24}"#,
        )
        .expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_pending_share_chip() {
    rune::run(rune::AppSpec::new(
        "OpenChat Pending Share Chip",
        (280.0, SEAT as f32),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "pending_share_chip_tests.rs"]
mod tests;
