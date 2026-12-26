//! Headless tests for the `openchat-palette-icon` Rune island (#165, #261).

use super::*;
use rune::{Color, Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const ALL_ICONS: [PaletteIconKind; 9] = [
    PaletteIconKind::Plus,
    PaletteIconKind::Search,
    PaletteIconKind::Settings,
    PaletteIconKind::Apps,
    PaletteIconKind::Artifacts,
    PaletteIconKind::Tool,
    PaletteIconKind::Sun,
    PaletteIconKind::ChevronDown,
    PaletteIconKind::Copy,
];
const NAMES: [(&str, PaletteIconKind); 9] = [
    ("plus", PaletteIconKind::Plus),
    ("search", PaletteIconKind::Search),
    ("settings", PaletteIconKind::Settings),
    ("apps", PaletteIconKind::Apps),
    ("artifacts", PaletteIconKind::Artifacts),
    ("tool", PaletteIconKind::Tool),
    ("sun", PaletteIconKind::Sun),
    ("chevron-down", PaletteIconKind::ChevronDown),
    ("copy", PaletteIconKind::Copy),
];

fn props_json() -> String {
    r#"{
        "icon": "plus",
        "seat": 16
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<PaletteIconState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: PaletteIconProps, dark: bool) -> Runtime<PaletteIconState> {
    let size = (props.seat as f32, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(PaletteIconState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

#[test]
fn parse_props_accepts_only_the_exact_icon_and_seat_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.icon, PaletteIconKind::Plus);
    assert_eq!(parsed.seat, SEAT);
    assert_eq!((MIN_SEAT, MAX_SEAT), (16, 16));

    let replace = |from: &str, to: &str| base.replace(from, to);
    for (name, kind) in NAMES {
        assert_eq!(
            parse_props(&replace("\"plus\"", &format!("\"{name}\""))).unwrap().icon,
            kind
        );
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "`icon`"),
        (replace("\"icon\": \"plus\"", "\"icon\": \"\""), "unknown `icon`"),
        (replace("\"icon\": \"plus\"", "\"icon\": \"Plus\""), "unknown `icon`"),
        (replace("\"icon\": \"plus\"", "\"icon\": \"moon\""), "unknown `icon`"),
        (replace("\"icon\": \"plus\"", "\"icon\": \"chevron_up\""), "unknown `icon`"),
        (replace("\"icon\": \"plus\"", "\"icon\": \"plus,sessionId\""), "unknown `icon`"),
        (replace("\"icon\": \"plus\"", "\"icon\": 7"), "string `icon`"),
        (replace("\"icon\": \"plus\",", ""), "`icon`"),
        (replace("\"seat\": 16", "\"seat\": 15"), "`seat` must be 16"),
        (replace("\"seat\": 16", "\"seat\": 17"), "`seat` must be 16"),
        (replace("\"seat\": 16", "\"seat\": 0"), "`seat` must be 16"),
        (replace("\"seat\": 16", "\"seat\": -16"), "`seat` must be 16"),
        (replace("\"seat\": 16", "\"seat\": 16.5"), "`seat` must be 16"),
        (replace("\"seat\": 16", "\"seat\": \"16\""), "`seat` must be 16"),
        (replace("\"seat\": 16", "\"seat\": null"), "`seat` must be 16"),
        (replace("\"seat\": 16", "\"seat\": true"), "`seat` must be 16"),
        (replace("\"icon\": \"plus\",\n        \"seat\": 16", "\"icon\": \"plus\""), "`seat` must be 16"),
        (replace("\"seat\": 16", "\"seat\": 16, \"sessionId\": \"ses_1\""), "unknown prop `sessionId`"),
        (replace("\"seat\": 16", "\"seat\": 16, \"label\": \"New chat\""), "unknown prop `label`"),
        (replace("\"seat\": 16", "\"seat\": 16, \"token\": \"secret\""), "unknown prop `token`"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}`");
    }
}

#[test]
fn a11y_mirror_prunes_the_island_and_adds_no_tab_stops() {
    for icon in ALL_ICONS {
        for dark in [false, true] {
            let mut rt = runtime(PaletteIconProps { icon, seat: SEAT }, dark);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> =
                rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
            let tree = rt.accessibility_json();
            assert!(
                !tree.to_string().contains("palette-icon"),
                "a11y tree must not contain the island: {tree}"
            );
            assert_eq!(elem(&rt, "palette-icon").label, None);
            assert_eq!(elem(&rt, "palette-icon").test_id.as_deref(), Some("palette-icon"));
            assert_eq!(elem(&rt, "palette-icon-glyph").label, None);

            for _ in 0..3 {
                rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                rt.frame(DT);
            }
            assert!(
                rt.elements().iter().all(|el| !el.focusable && !el.focused),
                "focus never enters the island (icon={icon:?}, dark={dark})"
            );
        }
    }
}

#[test]
fn all_nine_icons_render_distinct_vector_glyphs_in_secondary_ink() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let color = ink(&t);
        assert_eq!(color, t.text_secondary(), "text_secondary meets AA on every row");
        let hex = color.hex();
        let mut svg_by_icon = std::collections::BTreeMap::new();
        for icon in ALL_ICONS {
            let shape = glyph_shape(icon, color);
            assert!(!shape.is_empty(), "{icon:?} drew no shape");
            assert_eq!(shape.view_box, Some([24.0, 24.0]));

            let mut rt = runtime(PaletteIconProps { icon, seat: SEAT }, dark);
            rt.page_mode();
            rt.frame(0.0);
            let svg = rt
                .export_nodes()
                .into_iter()
                .find(|node| node.path.ends_with("palette-icon-glyph"))
                .expect("glyph node in the web mirror")
                .inner;
            assert!(svg.starts_with("<svg "), "{icon:?} svg: {svg}");
            assert!(svg.contains("aria-hidden=\"true\""), "{icon:?} svg: {svg}");
            assert!(svg.contains("focusable=\"false\""), "{icon:?} svg: {svg}");
            assert!(
                svg.contains("<path") || svg.contains("<polygon") || svg.contains("<polyline"),
                "{icon:?} svg: {svg}"
            );
            assert!(
                svg.contains(&hex[..7].to_ascii_lowercase()),
                "{icon:?} must paint text_secondary (#{}) in svg: {svg}",
                &hex[..7]
            );
            let previous = svg_by_icon.insert(icon, svg.clone());
            assert_ne!(previous, Some(svg.clone()), "distinct glyphs must differ");
        }
        assert_eq!(svg_by_icon.len(), ALL_ICONS.len());
    }
}

#[test]
fn glyph_paths_mirror_the_svg_icon_geometry_at_16pt() {
    assert_eq!(STROKE_WIDTH, 1.8 * GLYPH_SIZE / 24.0);
    assert!((STROKE_WIDTH - 1.2).abs() < 1e-6, "stroke width is 1.2pt: {STROKE_WIDTH}");
    assert!(PaletteIconKind::Plus.path().contains("M12 5V19 M5 12H19"));
    assert!(PaletteIconKind::Search.path().contains("M18 11A7 7 0 1 1 4 11A7 7 0 1 1 18 11Z"));
    assert!(PaletteIconKind::Search.path().contains("M20 20L16.4 16.4"));
    assert!(PaletteIconKind::Settings.path().contains("M15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12Z"));
    assert!(PaletteIconKind::Settings.path().contains("M19.4 15a1.65 1.65 0 0 0 .33 1.82"));
    assert_eq!(PaletteIconKind::Apps.path().matches("A1.5 1.5").count(), 16);
    assert!(PaletteIconKind::Artifacts.path().contains("M3 9H21 M10 12.5L14 15L10 17.5Z"));
    assert!(PaletteIconKind::Tool.path().contains("M7 10L10 12L7 14 M12 15H17"));
    // Eight rays: 2 vertical (V) + 2 horizontal (H) + 4 diagonal (L).
    assert_eq!(PaletteIconKind::Sun.path().matches("V").count() + PaletteIconKind::Sun.path().matches("H").count(), 4);
    assert_eq!(PaletteIconKind::ChevronDown.path(), "M6 9L12 15L18 9");
    assert!(PaletteIconKind::Copy.path().contains("M15 5H6A2 2 0 0 0 4 7V16"));
}

#[test]
fn the_16pt_seat_fits_the_glyph_without_overflow_or_scroll() {
    for icon in ALL_ICONS {
        for dark in [false, true] {
            let rt = runtime(PaletteIconProps { icon, seat: SEAT }, dark);
            assert_eq!(elem(&rt, "palette-icon").rect, [0.0, 0.0, 16.0, 16.0]);
            let glyph = elem(&rt, "palette-icon-glyph");
            assert_eq!(glyph.rect, [0.0, 0.0, GLYPH_SIZE, GLYPH_SIZE]);
            for element in rt.elements() {
                assert!(
                    element.rect[0] >= 0.0
                        && element.rect[0] + element.rect[2] <= SEAT as f32
                        && element.rect[1] >= 0.0
                        && element.rect[1] + element.rect[3] <= SEAT as f32,
                    "{} overflows the {SEAT}pt seat: {:?}",
                    element.key.unwrap_or_default(),
                    element.rect
                );
            }
            assert_eq!(rt.scroll_max_f64("palette-icon"), None);
        }
    }
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<PaletteIconState>, expected: Color, context: &str) {
    assert_eq!(expected.a, 1.0, "expected fill must be opaque ({context})");
    let clear = rt.clear_color();
    assert!((clear[3] - 1.0).abs() < 1e-6, "canvas clear is opaque ({context})");
    let hex = expected.hex();
    let srgb = [1, 3, 5].map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap() as f32 / 255.0);
    for (i, got) in clear[..3].iter().enumerate() {
        assert!(
            (got - srgb[i]).abs() < 1e-5,
            "clear color ({context}): clear={clear:?} expected=#{} ({expected:?})",
            &hex[..7]
        );
    }
}

#[test]
fn ink_reaches_aa_on_both_row_backgrounds_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let color = ink(&t);
        let (resting, selected) = row_fills(&t);
        let backgrounds = [
            ("bg_app", t.bg_app()),
            ("bg_elevated", resting),
            ("bg_selected over bg_elevated", selected),
            ("bg_selected over bg_app", opaque_over(t.bg_selected(), t.bg_app())),
        ];
        for (name, bg) in backgrounds {
            assert_eq!(bg.a, 1.0, "{name} must be opaque in dark={dark}");
            let ratio = t.contrast(color, bg);
            assert!(
                ratio >= MIN_TEXT_CONTRAST,
                "glyph ink vs {name} in dark={dark}: {ratio:.2}:1"
            );
        }
        // Why the island prints `text_secondary` rather than `text_muted`.
        let muted = t.text_muted();
        assert!(
            backgrounds.iter().any(|(_, bg)| t.contrast(muted, *bg) < MIN_TEXT_CONTRAST),
            "text_muted would fall below AA on a row background in dark={dark}"
        );

        for icon in ALL_ICONS {
            let rt = runtime(PaletteIconProps { icon, seat: SEAT }, dark);
            let root = elem(&rt, "palette-icon");
            assert_eq!(root.fill, resting, "root fill in dark={dark}, icon={icon:?}");
            assert_eq!(root.effective_fill, Some(resting));
            assert!(elem(&rt, "palette-icon-glyph").text_color.is_none());
            assert_opaque_clear(&rt, resting, &format!("icon={icon:?}, dark={dark}"));

            let mut rt = runtime(PaletteIconProps { icon, seat: SEAT }, dark);
            rt.pointer_move(8.0, 8.0);
            for _ in 0..45 {
                rt.frame(DT);
            }
            let root = elem(&rt, "palette-icon");
            assert!(root.hover > 0.9, "hover activates (icon={icon:?}, dark={dark})");
            assert_eq!(root.effective_fill, Some(selected), "active tint in dark={dark}");
            assert_opaque_clear(&rt, resting, &format!("hover icon={icon:?}, dark={dark}"));
        }
    }
}
