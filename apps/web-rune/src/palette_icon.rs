//! The leading glyph of command-palette options as a Rune island (#165, #261).
//! The React host keeps `<li role="option">` with `id`, `aria-selected`,
//! `aria-disabled`, `data-testid`, mouse handlers, localized label/hint and
//! `text-secondary` / `bg-selected` / `opacity-60` classes, and replaces the
//! old `<svg>` icon with an `aria-hidden="true"` span wrapping this island.
//!
//! The island is purely visual (`.a11y_hidden()`): the option row is the sole
//! accessible representation, so existing a11y and e2e queries stay intact.
//! There are no interactive nodes or tab stops. Props are strictly `{icon,
//! seat}` — no ids, labels or credentials cross the boundary. The nine glyphs
//! are drawn with Rune `Shape` strokes mirroring `apps/web/src/components/icons.tsx`
//! in a 24×24 viewBox at 16 pt (1.2 pt stroke), avoiding a font dependency in
//! the wasm bundle.
//!
//! Like `chrome_icon`, the root carries an opaque fill matching the host row
//! background (Rune derives the canvas clear colour from the first opaque
//! ground rect and would otherwise clear an unpainted seat to opaque black):
//! resting `bg_elevated` matches the dialog, and `hover_fill` precomposites
//! the active row's `bg_selected` over it so the glyph seat tracks the active
//! tint under pointer hover. The host's `opacity-60` disabled class applies to
//! the whole `<li>` stacking context, so the island canvas fades with the row.

use rune::rune_json::{self, Value};
use rune::{Cx, El, LineCap, Shape, canvas, row};

use crate::theme::{Tokens, opaque_over};

/// Minimum WCAG AA contrast for the glyph ink in both appearances.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

/// Exact `size-4` glyph box in `PaletteOption.tsx`, mirrored by
/// `paletteIconSeat` there. Both bounds are fixed to 16 pt.
pub const SEAT: i32 = 16;
pub const MIN_SEAT: i32 = SEAT;
pub const MAX_SEAT: i32 = SEAT;

/// Size of the base React `size-4` icons in points.
pub const GLYPH_SIZE: f32 = 16.0;
/// Base icons use `strokeWidth=1.8` in a 24×24 viewBox: 1.2 pt at 16 pt.
pub const STROKE_WIDTH: f32 = 1.8 * GLYPH_SIZE / 24.0;

/// The nine palette glyphs; only these exact lowercase strings are accepted.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum PaletteIconKind {
    Plus,
    Search,
    Settings,
    Apps,
    Artifacts,
    Tool,
    Sun,
    ChevronDown,
    Copy,
}

impl PaletteIconKind {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "plus" => Some(Self::Plus),
            "search" => Some(Self::Search),
            "settings" => Some(Self::Settings),
            "apps" => Some(Self::Apps),
            "artifacts" => Some(Self::Artifacts),
            "tool" => Some(Self::Tool),
            "sun" => Some(Self::Sun),
            "chevron-down" => Some(Self::ChevronDown),
            "copy" => Some(Self::Copy),
            _ => None,
        }
    }

    /// SVG 2 path data in a 24×24 viewBox, mirroring `icons.tsx`. Circles and
    /// rounded rects are expressed as arcs so one `stroke_svg` call draws each
    /// glyph; the `settings` path is verbatim from `SettingsIcon`.
    pub fn path(self) -> &'static str {
        match self {
            // PlusIcon: M12 5v14, M5 12h14.
            Self::Plus => "M12 5V19 M5 12H19",
            // SearchIcon: circle cx=11 cy=11 r=7, m20 20-3.6-3.6.
            Self::Search => "M18 11A7 7 0 1 1 4 11A7 7 0 1 1 18 11Z M20 20L16.4 16.4",
            // SettingsIcon: circle cx=12 cy=12 r=3 + the gear outline.
            Self::Settings => concat!(
                "M15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12Z ",
                "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68h.09A1.65 1.65 0 0 0 10.1 3.17V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.14.61.67 1.05 1.29 1.05H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
            ),
            // AppsIcon: four rects (4/13, 4/13, 7×7, rx=1.5).
            Self::Apps => concat!(
                "M5.5 4H9.5A1.5 1.5 0 0 1 11 5.5V9.5A1.5 1.5 0 0 1 9.5 11H5.5A1.5 1.5 0 0 1 4 9.5V5.5A1.5 1.5 0 0 1 5.5 4Z ",
                "M14.5 4H18.5A1.5 1.5 0 0 1 20 5.5V9.5A1.5 1.5 0 0 1 18.5 11H14.5A1.5 1.5 0 0 1 13 9.5V5.5A1.5 1.5 0 0 1 14.5 4Z ",
                "M5.5 13H9.5A1.5 1.5 0 0 1 11 14.5V18.5A1.5 1.5 0 0 1 9.5 20H5.5A1.5 1.5 0 0 1 4 18.5V14.5A1.5 1.5 0 0 1 5.5 13Z ",
                "M14.5 13H18.5A1.5 1.5 0 0 1 20 14.5V18.5A1.5 1.5 0 0 1 18.5 20H14.5A1.5 1.5 0 0 1 13 18.5V14.5A1.5 1.5 0 0 1 14.5 13Z"
            ),
            // ArtifactsIcon: rect (3,4,18,16,rx=3), M3 9h18, play triangle.
            Self::Artifacts => concat!(
                "M6 4H18A3 3 0 0 1 21 7V17A3 3 0 0 1 18 20H6A3 3 0 0 1 3 17V7A3 3 0 0 1 6 4Z ",
                "M3 9H21 M10 12.5L14 15L10 17.5Z"
            ),
            // ToolIcon: rect (3,4,18,16,rx=4), chevron and horizontal rule.
            Self::Tool => concat!(
                "M7 4H17A4 4 0 0 1 21 8V16A4 4 0 0 1 17 20H7A4 4 0 0 1 3 16V8A4 4 0 0 1 7 4Z ",
                "M7 10L10 12L7 14 M12 15H17"
            ),
            // SunIcon: circle cx=12 cy=12 r=4 plus eight rays.
            Self::Sun => concat!(
                "M16 12A4 4 0 1 1 8 12A4 4 0 1 1 16 12Z ",
                "M12 2V4 M12 20V22 M4.9 4.9L6.3 6.3 M17.7 17.7L19.1 19.1 ",
                "M2 12H4 M20 12H22 M4.9 19.1L6.3 17.7 M17.7 6.3L19.1 4.9"
            ),
            // ChevronDownIcon: m6 9 6 6 6-6.
            Self::ChevronDown => "M6 9L12 15L18 9",
            // CopyIcon: rect (9,9,11,11,rx=2) and M15 5H6a2 2 0 0 0-2 2v9.
            Self::Copy => concat!(
                "M11 9H18A2 2 0 0 1 20 11V18A2 2 0 0 1 18 20H11A2 2 0 0 1 9 18V11A2 2 0 0 1 11 9Z ",
                "M15 5H6A2 2 0 0 0 4 7V16"
            ),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PaletteIconProps {
    pub icon: PaletteIconKind,
    pub seat: i32,
}

/// Strict contract: exactly `icon` and `seat`, no ids, labels or credentials.
pub fn parse_props(raw: &str) -> Result<PaletteIconProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = value
        .as_object()
        .ok_or_else(|| "palette icon props must be an object".to_owned())?;
    for (name, _) in fields {
        if name != "icon" && name != "seat" {
            return Err(format!("palette icon unknown prop `{name}`"));
        }
    }
    let icon_name = value
        .get("icon")
        .and_then(Value::as_str)
        .ok_or_else(|| "palette icon needs a string `icon`".to_owned())?;
    let icon = PaletteIconKind::parse(icon_name)
        .ok_or_else(|| format!("palette icon unknown `icon` `{icon_name}`"))?;
    let seat = match value.get("seat").and_then(Value::as_f64) {
        Some(number)
            if number.is_finite()
                && number.fract() == 0.0
                && (MIN_SEAT as f64..=MAX_SEAT as f64).contains(&number) =>
        {
            number as i32
        }
        _ => return Err(format!("palette icon `seat` must be {SEAT}")),
    };
    if fields.len() != 2 {
        return Err("palette icon needs exactly icon and seat".into());
    }
    Ok(PaletteIconProps { icon, seat })
}

pub struct PaletteIconState {
    pub props: PaletteIconProps,
}

impl PaletteIconState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: PaletteIconProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: PaletteIconProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut PaletteIconState,
    props: PaletteIconProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque resting and active row backgrounds of the palette dialog.
pub fn row_fills(t: &Tokens) -> (rune::Color, rune::Color) {
    let resting = t.bg_elevated();
    (resting, opaque_over(t.bg_selected(), resting))
}

/// Ink mirroring the host option row's `text-secondary`, darkened toward
/// `text_primary` only if a row background (dialog `bg_elevated`, composited
/// `bg_selected`, or `bg_app`) falls below AA in either theme.
pub fn ink(t: &Tokens) -> rune::Color {
    let secondary = t.text_secondary();
    let (resting, selected) = row_fills(t);
    let backgrounds = [resting, selected, opaque_over(t.bg_selected(), t.bg_app()), t.bg_app()];
    if backgrounds.iter().all(|bg| t.contrast(secondary, *bg) >= MIN_TEXT_CONTRAST) {
        secondary
    } else {
        opaque_over(secondary.alpha(0.60), t.text_primary())
    }
}

/// Strokes the icon path in `color`, stretched from the 24×24 viewBox to the
/// 16×16 canvas while stroke widths stay in points.
pub fn glyph_shape(icon: PaletteIconKind, color: rune::Color) -> Shape {
    Shape::new()
        .view_box(24.0, 24.0)
        .stroke_svg(icon.path(), STROKE_WIDTH, LineCap::Round, color)
}

pub fn view(state: &PaletteIconState, cx: &mut Cx<PaletteIconState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let (fill, active_fill) = row_fills(&t);
    row()
        .key("palette-icon")
        .test_id("palette-icon")
        .w_full()
        .h_full()
        .center()
        // Opaque root prevents Rune's opaque-black clear on unpainted seats;
        // the fill matches the host row so only the glyph is visible.
        .fill(fill)
        .hover_fill(active_fill)
        .a11y_hidden()
        .child(
            canvas(glyph_shape(state.props.icon, ink(&t)))
                .key("palette-icon-glyph")
                .size(GLYPH_SIZE, GLYPH_SIZE)
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> PaletteIconState {
    PaletteIconState::from_props(
        parse_props(r#"{"icon":"plus","seat":16}"#).expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_palette_icon() {
    rune::run(rune::AppSpec::new(
        "OpenChat Palette Icon",
        (SEAT as f32, SEAT as f32),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "palette_icon_tests.rs"]
mod tests;
