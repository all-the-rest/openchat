//! Confirmation copy of the `PetRow` delete prompt on `/settings/pets` as one
//! Rune island (#165, #261). The React host keeps the `<li
//! data-testid="pet-row">` frame, active radio + sprite + `pet.description`,
//! the `actionsRef` menu with edit/download/`pet-menu-delete`, error
//! `role="alert"`, `cancelRef` `autoFocus` Cancel button (`pet-delete-cancel`,
//! focus restored to `actionsRef.current` on cancel), the
//! `pet-delete-confirm-button` BFF delete call and all i18n. Only the two
//! static copy lines inside the conditional
//! `data-testid="pet-delete-confirm"` box are painted here, in an
//! `aria-hidden` overlay that covers the host `p-2` top padding and the copy
//! seat alone, stopping strictly before `deleteFailed` `role="alert"` and the
//! `mt-2 flex gap-2` action row. The host `rounded-row border border-error/40`
//! stays sole (no red fill in Rune). When the conservative host estimate
//! exceeds 220 pt, the host keeps the `break-words` DOM copy visible and does
//! not mount the island rather than clipping it.
//!
//! Props are strictly `{titleText, bodyText, seat}`: both strings are
//! host-resolved via `t()` (`pets.delete.confirmTitle`,
//! `pets.delete.confirmBody`), and `seat` is the exact integer from
//! `petDeleteConfirmCopySeat(titleText, bodyText)` in `PetRow.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No pet id, pet name, sprite URL
//! or delete callback crosses the boundary, and the island mounts only while
//! the row is confirming. The root is `.a11y_hidden()` with no tab stops, so
//! the host `p` elements remain the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `petDeleteConfirmCopySeat` in
/// `PetRow.tsx`.
pub const MIN_SEAT: i32 = 38;
pub const MAX_SEAT: i32 = 220;

/// Conservative code-point columns for the narrowest 252 pt copy column
/// (320 px viewport − 32 pt `SettingsLayout` `px-4` − 2 pt `PetRow` `border` −
/// 16 pt `p-2` = 270 pt confirm box − 2 pt `border-error/40` − 16 pt confirm
/// `p-2` = 252 pt). Mirrored by `PetRow.tsx`. At 18 title columns each gets
/// 14.0 pt, wider than one em of the 13 px `text-xs font-medium` size (9.75 pt);
/// at 24 body columns each gets 10.5 pt, wider than one em of the 13 px
/// `text-xs` size (9.75 pt). ZWJ emoji sequences count their component code
/// points separately, erring toward a taller seat.
pub const TITLE_COLUMNS: usize = 18;
pub const BODY_COLUMNS: usize = 24;

/// React's `text-xs font-medium` / `--text-xs--line-height` (13 px, 500, 17 px)
/// and `text-xs` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(13.0, 500.0).lh(17.0);
pub const BODY_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Host `mt-1` (4 pt), and the two line heights.
pub const BODY_MARGIN: f32 = 4.0;
pub const TITLE_LINE: i32 = 17;
pub const BODY_LINE: i32 = 17;

/// Host confirm `p-2` (8 pt each side); the overlay spans the 1 px inset
/// padding box (left/right/top 1 px inside the host border) and includes the
/// top padding, so the Rune root tracks the host text edge exactly.
pub const COPY_PAD_X: f32 = 8.0;
pub const COPY_PAD_TOP: f32 = 8.0;

/// Minimum WCAG AA contrast for the title and body inks in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PetDeleteConfirmCopyProps {
    /// Already localized `pets.delete.confirmTitle`, e.g. "Delete this pet?".
    pub title_text: String,
    /// Already localized `pets.delete.confirmBody`.
    pub body_text: String,
    /// Exact host-computed copy height in points, 38..=220; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `petDeleteConfirmCopySeat(titleText, bodyText)` in
/// `PetRow.tsx`: 17 pt per `text-xs font-medium` title line over 18 conservative
/// columns, 4 pt `mt-1`, and 17 pt per `text-xs` body line over 24 columns.
/// Return `None` when the uncapped height exceeds 220 pt so the host can keep
/// the `break-words` DOM copy visible and omit the canvas; otherwise return the
/// required height, floored at 38 pt. The host `p-2` top padding is added by
/// the overlay (`seat + COPY_PAD_TOP`), not by the seat itself.
pub fn host_seat(title: &str, body: &str) -> Option<i32> {
    let title_lines = title.chars().count().div_ceil(TITLE_COLUMNS).max(1);
    let body_lines = body.chars().count().div_ceil(BODY_COLUMNS).max(1);
    let required = (TITLE_LINE as usize)
        .saturating_mul(title_lines)
        .saturating_add(BODY_MARGIN as usize)
        .saturating_add((BODY_LINE as usize).saturating_mul(body_lines));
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
        .ok_or_else(|| format!("pet delete confirm copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("pet delete confirm copy needs a non-empty `{name}`"));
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
            "pet delete confirm copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `bodyText` and `seat`, rejecting
/// missing or extra fields.
pub fn parse_props(raw: &str) -> Result<PetDeleteConfirmCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("pet delete confirm copy props must be an object".into()),
    };
    let props = PetDeleteConfirmCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("pet delete confirm copy needs exactly titleText, bodyText and seat".into());
    }
    Ok(props)
}

pub struct PetDeleteConfirmCopyState {
    pub props: PetDeleteConfirmCopyProps,
}

impl PetDeleteConfirmCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: PetDeleteConfirmCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: PetDeleteConfirmCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut PetDeleteConfirmCopyState,
    props: PetDeleteConfirmCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque ground matching the host `<li>` `bg-surface` (the confirm box has no
/// background of its own). The host `border-error/40` tint and `rounded-row`
/// radius stay outside the overlay and remain sole (no red fill in Rune).
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// `text_primary` clears WCAG AA on `bg_surface` in both themes.
pub fn title_ink(t: &Tokens) -> Color {
    t.text_primary()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_surface` (3.23:1 light, 4.48:1 dark, so
/// both need the blend). Mirrors `data_deletion_copy.rs` /
/// `memory_settings_copy.rs`.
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

pub fn view(state: &PetDeleteConfirmCopyState, cx: &mut Cx<PetDeleteConfirmCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host p lines.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    // The overlay sits at `inset-x-0 top-0` of the bordered relative confirm
    // box, i.e. 1 px inside the host border, and has height `seat + 8` (host
    // `p-2` top padding plus the copy seat), so it stops strictly before the
    // `deleteFailed` `role="alert"` and `mt-2` action row.
    col()
        .key("pet-delete-confirm-copy")
        .test_id("pet-delete-confirm-copy")
        .w_full()
        .h_full()
        .px(COPY_PAD_X)
        .pt(COPY_PAD_TOP)
        .radius(inner_radius(&t))
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("pet-delete-confirm-copy-title")
                .test_id("pet-delete-confirm-copy-title")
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
                .key("pet-delete-confirm-copy-body")
                .test_id("pet-delete-confirm-copy-body")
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
/// `petDeleteConfirmCopySeat` result (72 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Delete this pet?",
    "bodyText": "The sprite sheet and its details are removed. This cannot be undone.",
    "seat": 72
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> PetDeleteConfirmCopyState {
    PetDeleteConfirmCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_pet_delete_confirm_copy() {
    let seat = demo_state().props.seat as f32 + COPY_PAD_TOP;
    rune::run(rune::AppSpec::new(
        "OpenChat Pet Delete Confirm Copy",
        (268.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "pet_delete_confirm_copy_tests.rs"]
mod tests;
