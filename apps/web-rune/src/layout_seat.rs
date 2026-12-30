//! Shared layout-centering and conservative text-seat sizing helpers.
//!
//! Centering aligns an element's box. Text inside a text element can separately
//! use `.align(rune::Align::Center)`; that text-only alignment is not forced on
//! arbitrary child elements here.
//! `El::child` consumes `self` (`rune-el/src/el.rs:707`); the `&mut self`
//! child in `el/layout.rs:671` belongs to a different builder type—do not
//! pattern-match on it.

use rune::{El, col, row};

/// Horizontally centers `el` in a full-width column.
///
/// The wrapper has no key, so a key on the inner child remains findable in
/// Rune's keyed and accessibility trees.
pub fn centered_x(el: El) -> El {
    col().w_full().items_center().child(el)
}

/// Vertically centers `el` in a full-size row.
///
/// Vertical centering requires a bounded-height parent because `.h_full()`
/// requests 100% of the parent's height. In unbounded scroll content, that
/// height can follow the content, so no centering box is guaranteed. This is
/// why ADR-0014 §3.2 keeps vertical centering host-side for islands.
///
/// The wrapper has no key, so a key on the inner child remains findable in
/// Rune's keyed and accessibility trees.
pub fn centered_y(el: El) -> El {
    row().w_full().h_full().center_y().child(el)
}

/// Centers `el` on both axes by composing the single-axis wrappers.
///
/// Each wrapper aligns on only one axis; no container combines cross-axis and
/// main-axis alignment. The wrappers have no keys, so a key on the inner child
/// remains findable in Rune's keyed and accessibility trees.
///
/// Vertical centering requires a bounded-height parent because `.h_full()`
/// requests 100% of the parent's height. In unbounded scroll content, that
/// height can follow the content, so no centering box is guaranteed. This is
/// why ADR-0014 §3.2 keeps vertical centering host-side for islands.
pub fn centered(el: El) -> El {
    centered_y(centered_x(el))
}

/// Returns the conservative width in points for a text seat.
///
/// Per ADR-0014 §2, budget one `font_px` point for each full-width glyph
/// column (14px → 14pt/column, 13px → 13pt/column, and 21px `text-xl` →
/// 21pt/column). This conservative rule is intended for the narrowest 320px
/// layout; tracking applied by a caller needs additional seat allowance. A
/// zero column count, non-positive font size, or non-finite font size returns
/// `0.0`.
pub fn seat_min_width(cols: usize, font_px: f32) -> f32 {
    if cols == 0 || !font_px.is_finite() || font_px <= 0.0 {
        return 0.0;
    }

    cols as f32 * font_px
}

/// Reports whether a seat has enough columns for the requested content.
///
/// A positive, finite `font_px` is required; invalid font sizes fail closed.
/// For valid font sizes, the current seat-count rule is
/// `needed_cols <= seat_cols`; the font size is retained for call-site clarity
/// and future tracking support.
pub fn fits_seat(seat_cols: usize, font_px: f32, needed_cols: usize) -> bool {
    font_px.is_finite() && font_px > 0.0 && needed_cols <= seat_cols
}

/// Reports whether a finite seat width covers the requested text columns.
///
/// A non-finite or negative seat width is rejected. For non-empty content, a
/// non-positive or non-finite font size is rejected (fails closed) because it
/// cannot provide a meaningful width budget.
pub fn fits_width(seat_width: f32, font_px: f32, needed_cols: usize) -> bool {
    if !seat_width.is_finite() || seat_width < 0.0 {
        return false;
    }
    if needed_cols == 0 {
        return true;
    }
    if !font_px.is_finite() || font_px <= 0.0 {
        return false;
    }

    let needed_width = seat_min_width(needed_cols, font_px);
    needed_width.is_finite() && needed_width <= seat_width
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Cx, Env, Runtime, rune_json::Value};

    const SIZE: (f32, f32) = (390.0, 760.0);

    fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
        if node.get("key").and_then(Value::as_str) == Some(key) {
            return Some(node);
        }
        node.get("children")?
            .as_array()?
            .iter()
            .find_map(|child| by_key(child, key))
    }

    fn assert_child_renders(view: fn(&(), &mut Cx<()>) -> El, key: &str) {
        let mut runtime = Runtime::new((), view, SIZE, Env::new(true, 1.0));
        runtime.frame(0.0);

        let tree = runtime.accessibility_json();
        assert!(by_key(&tree, key).is_some());
    }

    #[test]
    fn seat_width_uses_one_font_point_per_column() {
        assert_eq!(seat_min_width(14, 14.0), 196.0);
        assert_eq!(seat_min_width(0, 14.0), 0.0);
        assert_eq!(seat_min_width(14, 0.0), 0.0);
        assert_eq!(seat_min_width(14, -1.0), 0.0);
        assert_eq!(seat_min_width(14, f32::NAN), 0.0);
        assert_eq!(seat_min_width(14, f32::INFINITY), 0.0);
    }

    #[test]
    fn seat_fit_checks_column_boundaries() {
        assert!(fits_seat(14, 14.0, 14));
        assert!(fits_seat(14, 14.0, 13));
        assert!(!fits_seat(14, 14.0, 15));
        assert!(!fits_seat(14, 0.0, 14));
        assert!(!fits_seat(14, -1.0, 14));
        assert!(!fits_seat(14, f32::NAN, 14));
        assert!(!fits_seat(14, f32::INFINITY, 14));
        assert!(fits_seat(0, 14.0, 0));
        assert!(!fits_seat(0, 0.0, 0));
    }

    #[test]
    fn width_fit_checks_finite_width_and_font_size() {
        assert!(fits_width(196.0, 14.0, 14));
        assert!(!fits_width(195.0, 14.0, 14));
        assert!(fits_width(0.0, 14.0, 0));
        assert!(!fits_width(0.0, 0.0, 1));
        assert!(!fits_width(196.0, -1.0, 14));
        assert!(!fits_width(196.0, f32::NAN, 14));
        assert!(!fits_width(-1.0, 14.0, 1));
        assert!(!fits_width(f32::NAN, 14.0, 1));
        assert!(!fits_width(f32::INFINITY, 14.0, 1));
        assert!(!fits_width(196.0, f32::INFINITY, 14));
    }

    #[test]
    fn centered_helpers_keep_inner_child_keys_findable() {
        assert_child_renders(
            |_: &(), _: &mut Cx<()>| centered_x(rune::text("test").key("centered-x-child")),
            "centered-x-child",
        );
        assert_child_renders(
            |_: &(), _: &mut Cx<()>| centered_y(rune::text("test").key("centered-y-child")),
            "centered-y-child",
        );
        assert_child_renders(
            |_: &(), _: &mut Cx<()>| centered(rune::text("test").key("centered-child")),
            "centered-child",
        );
    }

    #[test]
    fn nested_centering_keeps_inner_child_key_findable() {
        assert_child_renders(
            |_: &(), _: &mut Cx<()>| {
                centered(centered_x(rune::text("test").key("nested-centered-child")))
            },
            "nested-centered-child",
        );
    }
}
