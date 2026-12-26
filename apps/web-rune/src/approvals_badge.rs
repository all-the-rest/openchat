//! The approvals sidebar entry's shield icon and pending-count pill as a Rune
//! island (#165, #261). The React host keeps `NavLink`, routing, `data-testid`,
//! `onClick`, active/focus classes, `usePendingApprovals`, `useLocation`, i18n,
//! the always-mounted polite live span and the `sr-only` count mirror; it wraps
//! this island in `aria-hidden="true"` and gives it an explicit square seat
//! (`--approvals-badge-seat`: 24 pt fine pointer, 44 pt coarse pointer).
//!
//! The island is purely visual (`.a11y_hidden()`): the host link and its live
//! span are the sole accessible name, so existing a11y and e2e queries stay
//! intact. There are no interactive nodes or tab stops. The shield is stroked
//! with Rune `Shape` path data mirroring `ShieldIcon` (`icons.tsx`) and the
//! count pill uses the same primary/primary-content pair as Tailwind's
//! `bg-primary` / `text-primary-content` (Rune `accent` + `#0b0d11`, matching
//! `--color-primary-content` in both themes), painted on opaque `bg_app` so
//! `clear_color()` never turns black.

use rune::rune_json::{self, Value};
use rune::Color;
use rune::{Cx, El, LineCap, Shape, TextStyle, canvas, row, text};

use crate::theme::{Tokens, opaque_over};

/// Strict host seat bounds; mirrored by `ApprovalsNavLink` in `chat/`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 80;
/// Strict count ceiling; the host polls at most this many pending requests.
pub const MAX_COUNT: i32 = 9999;

/// SVG 2 path data in a 24×24 viewBox, mirroring `ShieldIcon` in `icons.tsx`.
pub const SHIELD_PATH: &str =
    "M12 3l7 2.5V11c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V5.5L12 3Z M9 11.5l2 2 4-4.5";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ApprovalsBadgeProps {
    pub count: u32,
    pub seat: i32,
}

/// Strict contract: exactly the integer `count` in `0..=9999` and the integer
/// `seat` in `20..=80`. No ids, labels or credentials in props.
pub fn parse_props(raw: &str) -> Result<ApprovalsBadgeProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = value
        .as_object()
        .ok_or_else(|| "approvals badge props must be an object".to_owned())?;
    for (name, _) in fields {
        if name != "count" && name != "seat" {
            return Err(format!("approvals badge unknown prop `{name}`"));
        }
    }
    let count = integer(&value, "count", 0, MAX_COUNT)? as u32;
    let seat = integer(&value, "seat", MIN_SEAT, MAX_SEAT)?;
    Ok(ApprovalsBadgeProps { count, seat })
}

fn integer(value: &Value, name: &str, min: i32, max: i32) -> Result<i32, String> {
    match value.get(name).and_then(Value::as_f64) {
        Some(number)
            if number.is_finite()
                && number.fract() == 0.0
                && (min as f64..=max as f64).contains(&number) =>
        {
            Ok(number as i32)
        }
        _ => Err(format!("approvals badge `{name}` must be an integer in {min}..={max}")),
    }
}

pub struct ApprovalsBadgeState {
    pub props: ApprovalsBadgeProps,
}

impl ApprovalsBadgeState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: ApprovalsBadgeProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ApprovalsBadgeProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ApprovalsBadgeState,
    props: ApprovalsBadgeProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Strokes the shield glyph from the 24×24 viewBox at `glyph` points, keeping
/// stroke widths in points (`1.8` at 24 pt, matching `icons.tsx`).
pub fn shield_shape(color: rune::Color, glyph: f32) -> Shape {
    Shape::new()
        .view_box(24.0, 24.0)
        .stroke_svg(SHIELD_PATH, 1.8 * glyph / 24.0, LineCap::Round, color)
}

/// `[width, height, font_size]` of the count pill inside a square `seat`.
/// The pill is capped to `seat - 2` and the font shrinks for multi-digit counts
/// so even `9999` stays inside the seat (the host's live span carries the full
/// localized count sentence for assistive tech).
pub fn pill_metrics(count: u32, seat: i32) -> (f32, f32, f32) {
    let s = seat as f32;
    let digits = count.to_string().len() as f32;
    let max_w = (s - 2.0).max(1.0);
    let pill_h = (s * 0.55).clamp(12.0, 18.0);
    // ~0.62 em per digit + 6 pt of horizontal padding.
    let font = (pill_h * 0.75).min(((max_w - 6.0) / (digits * 0.62)).max(4.0));
    let pill_w = (digits * font * 0.62 + 6.0).min(max_w);
    (pill_w, pill_h, font)
}

pub fn view(state: &ApprovalsBadgeState, cx: &mut Cx<ApprovalsBadgeState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black; light `bg_hover` is translucent, so
    // precomposite it over opaque `bg_app` before handing it to `hover_fill`.
    let fill = t.bg_app();
    let hover_fill = opaque_over(t.bg_hover(), fill);
    // daisyUI's `--color-primary-content` is `#0b0d11` in both themes; the
    // light `text-inverse` token (`#ffffff`) is only 3.22:1 on `accent`.
    let count_ink = Color::srgb_u8(0x0b, 0x0d, 0x11);
    let seat = state.props.seat as f32;
    let glyph = (seat * 0.65).clamp(12.0, 32.0);
    // `text_primary` reaches AA on `bg_app` and on the composited hover tint
    // in both themes; `text_inverse` reaches AA on `accent` (`bg-primary`).
    let mut root = row()
        .key("approvals-badge")
        .test_id("approvals-badge")
        .w_full()
        .h_full()
        .center()
        .fill(fill)
        .hover_fill(hover_fill)
        // The host link's accessible name is the sole AT name; hiding the
        // whole mirror also removes every potential focusable node.
        .a11y_hidden()
        .child(
            canvas(shield_shape(t.text_primary(), glyph))
                .key("approvals-badge-glyph")
                .size(glyph, glyph)
                .a11y_hidden(),
        );
    if state.props.count > 0 {
        let (pill_w, pill_h, font) = pill_metrics(state.props.count, state.props.seat);
        root = root.child(
            row()
                .key("approvals-badge-pill")
                .test_id("approvals-badge-pill")
                .absolute(seat - pill_w, seat - pill_h)
                .size(pill_w, pill_h)
                .radius(t.radius_full())
                .fill(t.accent())
                .center()
                .a11y_hidden()
                .child(
                    text(state.props.count.to_string())
                        .key("approvals-badge-count")
                        .font(TextStyle::new(font, 600.0).lh(pill_h))
                        .color(count_ink)
                        .a11y_hidden(),
                ),
        );
    }
    root
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ApprovalsBadgeState {
    ApprovalsBadgeState::from_props(
        parse_props(r#"{"count":3,"seat":44}"#).expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_approvals_badge() {
    rune::run(rune::AppSpec::new(
        "OpenChat Approvals Badge",
        (44.0, 44.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "approvals_badge_tests.rs"]
mod tests;
