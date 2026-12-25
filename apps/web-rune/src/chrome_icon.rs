//! The icon only of the theme, sidebar and header overflow toggle buttons as a
//! Rune island (#165, #261). The React host keeps `<button>` with its classes, refs,
//! `data-testid`, `aria-label`, `title`, `aria-expanded`, `aria-controls`,
//! `onClick`, `useT()` and `useTheme()`, wraps the island in
//! `aria-hidden="true"` and sizes the seat (32 pt fine pointer, 44 pt coarse).
//!
//! The island is purely visual (`.a11y_hidden()`): the host button is the sole
//! accessible name, so existing a11y and e2e queries stay intact. There are no
//! interactive nodes or tab stops here. The glyph is drawn with Rune `Shape`
//! strokes mirroring the base SVG icons (`icons.tsx`), avoiding a font
//! dependency in the wasm bundle and staying crisp at both seats.

use rune::rune_json::{self, Value};
use rune::{Cx, El, LineCap, Shape, canvas, row};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds; mirrored by `ChromeIcon` in `controls.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 80;

/// Size of the base React `size-5` icons in points.
pub const GLYPH_SIZE: f32 = 20.0;
/// Base icons use `strokeWidth=1.8` in a 24×24 viewBox: 1.5 pt at 20 pt.
pub const STROKE_WIDTH: f32 = 1.8 * GLYPH_SIZE / 24.0;

/// The four chrome icons; only these exact lowercase strings are accepted.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum ChromeIconKind {
    Sun,
    Moon,
    Menu,
    Sliders,
}

impl ChromeIconKind {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "sun" => Some(Self::Sun),
            "moon" => Some(Self::Moon),
            "menu" => Some(Self::Menu),
            "sliders" => Some(Self::Sliders),
            _ => None,
        }
    }

    /// SVG 2 path data in a 24×24 viewBox, mirroring `apps/web/src/components/icons.tsx`.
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
        }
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

/// Strokes the icon path in `color`, stretched from the 24×24 viewBox to the
/// 20×20 canvas while stroke widths stay in points.
pub fn glyph_shape(icon: ChromeIconKind, color: rune::Color) -> Shape {
    Shape::new()
        .view_box(24.0, 24.0)
        .stroke_svg(icon.path(), STROKE_WIDTH, LineCap::Round, color)
}

pub fn view(state: &ChromeIconState, cx: &mut Cx<ChromeIconState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black. Keep the root opaque `bg_app` and
    // precomposite the translucent light `bg-hover` over it so pointer hover
    // on the seat still matches the host button's ghost hover.
    let fill = t.bg_app();
    let hover_fill = opaque_over(t.bg_hover(), fill);
    // `text_secondary` reaches AA on `bg_app` and on the composited hover tint
    // in both themes; `text_muted` drops below 4.5:1 on light `bg_app`.
    row()
        .key("chrome-icon")
        .test_id("chrome-icon")
        .w_full()
        .h_full()
        .center()
        .fill(fill)
        .hover_fill(hover_fill)
        // The host button's `aria-label` is the sole accessible name; hiding
        // the whole mirror also removes every potential focusable node.
        .a11y_hidden()
        .child(
            canvas(glyph_shape(state.props.icon, t.text_secondary()))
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
