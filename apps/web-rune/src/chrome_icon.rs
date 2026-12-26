//! The icon only of the theme, sidebar and header overflow toggle buttons and
//! the composer's primary send/stop buttons as a Rune island (#165, #261). The
//! React host keeps `<button>` with its classes, refs, `data-testid`,
//! `aria-label`, `title`, `aria-expanded`, `aria-controls`, `onClick`, `useT()`
//! and `useTheme()`, wraps the island in `aria-hidden="true"` and sizes the seat
//! (32 pt fine pointer, 44 pt coarse).
//!
//! The island is purely visual (`.a11y_hidden()`): the host button is the sole
//! accessible name, so existing a11y and e2e queries stay intact. There are no
//! interactive nodes or tab stops here. The glyph is drawn with Rune `Shape`
//! strokes (or a filled rounded rect for Stop) mirroring the base SVG icons
//! (`icons.tsx`), avoiding a font dependency in the wasm bundle and staying
//! crisp at both seats.

use rune::rune_json::{self, Value};
use rune::{Color, Cx, El, LineCap, Shape, canvas, row};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds; mirrored by `ChromeIcon` in `controls.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 80;

/// Size of the base React `size-5` icons in points.
pub const GLYPH_SIZE: f32 = 20.0;
/// Base icons use `strokeWidth=1.8` in a 24×24 viewBox: 1.5 pt at 20 pt.
pub const STROKE_WIDTH: f32 = 1.8 * GLYPH_SIZE / 24.0;

/// The six chrome icons; only these exact lowercase strings are accepted.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum ChromeIconKind {
    Sun,
    Moon,
    Menu,
    Sliders,
    Send,
    Stop,
}

impl ChromeIconKind {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "sun" => Some(Self::Sun),
            "moon" => Some(Self::Moon),
            "menu" => Some(Self::Menu),
            "sliders" => Some(Self::Sliders),
            "send" => Some(Self::Send),
            "stop" => Some(Self::Stop),
            _ => None,
        }
    }

    /// SVG 2 path data in a 24×24 viewBox, mirroring `apps/web/src/components/icons.tsx`.
    /// `Stop` is documented here as the equivalent rounded-rect path; `glyph_shape`
    /// paints it with `Shape::rounded_rect` (a filled box primitive).
    pub fn path(self) -> &'static str {
        match self {
            // Circle cx=12 cy=12 r=4 plus eight rays.
            Self::Sun => concat!(
                "M16 12A4 4 0 1 1 8 12A4 4 0 1 1 16 12Z ",
                "M12 2V4 M12 20V22 M4.9 4.9L6.3 6.3 M17.7 17.7L19.1 19.1 ",
                "M2 12H4 M20 12H22 M4.9 19.1L6.3 17.7 M17.7 6.3L19.1 4.9"
            ),
            Self::Moon => "M21 12.8A8.5 8.5 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z",
            Self::Menu => "M4 7H20 M4 12H20 M4 17H20",
            // Three horizontal tracks with knobs at (16,6), (10,12), (18,18), r=3.
            Self::Sliders => concat!(
                "M4 6H13 M19 6A3 3 0 1 1 13 6A3 3 0 1 1 19 6Z ",
                "M4 12H7 M13 12A3 3 0 1 1 7 12A3 3 0 1 1 13 12Z M16 12H20 ",
                "M4 18H15 M21 18A3 3 0 1 1 15 18A3 3 0 1 1 21 18Z"
            ),
            // `SendIcon`: a vertical stroke plus an upward chevron (two subpaths).
            Self::Send => "M12 19V5 M5 12 L12 5 L19 12",
            // `StopIcon`: <rect x="6" y="6" width="12" height="12" rx="2" />.
            Self::Stop => "M8 6H16A2 2 0 0 1 18 8V16A2 2 0 0 1 16 18H8A2 2 0 0 1 6 16V8A2 2 0 0 1 8 6Z",
        }
    }
}

/// Whether the icon sits inside a `btn-primary btn-circle` composer button.
pub fn is_primary(icon: ChromeIconKind) -> bool {
    matches!(icon, ChromeIconKind::Send | ChromeIconKind::Stop)
}

/// AA ink for glyphs on the primary `accent` fill. Host `--color-primary-content`
/// is `#0b0d11` in both themes; the Rune tokens resolve that dark ink from
/// `text-inverse` in dark and `text_primary` in light (6.04:1 on `accent`),
/// choosing the token that actually clears 4.5:1 rather than assuming a name.
pub fn primary_ink(t: &Tokens) -> Color {
    if t.contrast(t.text_inverse(), t.accent()) >= 4.5 {
        t.text_inverse()
    } else {
        t.text_primary()
    }
}

/// Glyph ink derived from the variant; the strict `{icon, seat}` contract stays
/// unchanged (no colour or state props).
pub fn glyph_ink(icon: ChromeIconKind, t: &Tokens) -> Color {
    if is_primary(icon) {
        primary_ink(t)
    } else {
        t.text_secondary()
    }
}

/// Opaque seat ground and hover ground for one variant. Rune islands render to a
/// `<canvas>` cleared to the root fill, so the ground cannot be transparent:
/// ghost buttons use `bg_app` (with `bg-hover` precomposited on hover), while
/// primary composer buttons paint `accent` / `accent-hover` and the host clips
/// the square seat to `rounded-full` to match `btn-circle`.
pub fn ground_fill(icon: ChromeIconKind, t: &Tokens) -> (Color, Color) {
    if is_primary(icon) {
        (t.accent(), t.accent_hover())
    } else {
        (t.bg_app(), opaque_over(t.bg_hover(), t.bg_app()))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ChromeIconProps {
    pub icon: ChromeIconKind,
    pub seat: i32,
}

/// Strict contract: exactly `icon` and `seat`, no ids, labels or credentials.
pub fn parse_props(raw: &str) -> Result<ChromeIconProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = value
        .as_object()
        .ok_or_else(|| "chrome icon props must be an object".to_owned())?;
    for (name, _) in fields {
        if name != "icon" && name != "seat" {
            return Err(format!("chrome icon unknown prop `{name}`"));
        }
    }
    let icon_name = value
        .get("icon")
        .and_then(Value::as_str)
        .ok_or_else(|| "chrome icon needs a string `icon`".to_owned())?;
    let icon = ChromeIconKind::parse(icon_name)
        .ok_or_else(|| format!("chrome icon unknown `icon` `{icon_name}`"))?;
    let seat = match value.get("seat").and_then(Value::as_f64) {
        Some(number)
            if number.is_finite()
                && number.fract() == 0.0
                && (MIN_SEAT as f64..=MAX_SEAT as f64).contains(&number) =>
        {
            number as i32
        }
        _ => {
            return Err(format!("chrome icon `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"))
        }
    };
    if fields.len() != 2 {
        return Err("chrome icon needs exactly icon and seat".into());
    }
    Ok(ChromeIconProps { icon, seat })
}

pub struct ChromeIconState {
    pub props: ChromeIconProps,
}

impl ChromeIconState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: ChromeIconProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ChromeIconProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut ChromeIconState, props: ChromeIconProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Draws the glyph in `color`, stretched from the 24×24 viewBox to the 20×20
/// canvas while stroke widths stay in points. Stroked icons use `stroke_svg`;
/// the filled Stop square uses `Shape::rounded_rect([6, 6, 12, 12], 2, color)`,
/// which maps to a 10 pt box with a 1.667 pt corner radius at 20 pt.
pub fn glyph_shape(icon: ChromeIconKind, color: Color) -> Shape {
    let shape = Shape::new().view_box(24.0, 24.0);
    match icon {
        ChromeIconKind::Stop => shape.rounded_rect([6.0, 6.0, 12.0, 12.0], 2.0, color),
        _ => shape.stroke_svg(icon.path(), STROKE_WIDTH, LineCap::Round, color),
    }
}

pub fn view(state: &ChromeIconState, cx: &mut Cx<ChromeIconState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let icon = state.props.icon;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so both grounds are opaque: `bg_app`
    // with `bg-hover` precomposited for ghost chrome buttons, `accent` /
    // `accent-hover` for the primary composer circles.
    let (fill, hover_fill) = ground_fill(icon, &t);
    // Ghost icons use `text_secondary` (AA on both `bg_app` and the composited
    // hover tint); primary icons use the AA inverse ink on `accent`.
    let ink = glyph_ink(icon, &t);
    let mut root = row()
        .key("chrome-icon")
        .test_id("chrome-icon")
        .w_full()
        .h_full()
        .center()
        .fill(fill)
        .hover_fill(hover_fill);
    if is_primary(icon) {
        root = root.radius(t.radius_full());
    }
    root
        // The host button's `aria-label` is the sole accessible name; hiding
        // the whole mirror also removes every potential focusable node.
        .a11y_hidden()
        .child(
            canvas(glyph_shape(icon, ink))
                .key("chrome-icon-glyph")
                .size(GLYPH_SIZE, GLYPH_SIZE)
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ChromeIconState {
    ChromeIconState::from_props(
        parse_props(r#"{"icon":"sun","seat":32}"#).expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_chrome_icon() {
    rune::run(rune::AppSpec::new(
        "OpenChat Chrome Icon",
        (32.0, 32.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "chrome_icon_tests.rs"]
mod tests;
