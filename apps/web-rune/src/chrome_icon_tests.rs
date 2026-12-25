//! Headless tests for the `openchat-chrome-icon` Rune island (#165, #261).

use super::*;
use rune::{Color, Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const ALL_ICONS: [ChromeIconKind; 6] = [
    ChromeIconKind::Sun,
    ChromeIconKind::Moon,
    ChromeIconKind::Menu,
    ChromeIconKind::Sliders,
    ChromeIconKind::Send,
    ChromeIconKind::Stop,
];

fn props_json() -> String {
    r#"{
        "icon": "sun",
        "seat": 32
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<ChromeIconState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: ChromeIconProps, dark: bool) -> Runtime<ChromeIconState> {
    let size = (props.seat as f32, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ChromeIconState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

#[test]
fn parse_props_accepts_the_strict_icon_and_seat_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.icon, ChromeIconKind::Sun);
    assert_eq!(parsed.seat, 32);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for (name, kind) in [
        ("sun", ChromeIconKind::Sun),
        ("moon", ChromeIconKind::Moon),
        ("menu", ChromeIconKind::Menu),
        ("sliders", ChromeIconKind::Sliders),
        ("send", ChromeIconKind::Send),
        ("stop", ChromeIconKind::Stop),
    ] {
        assert_eq!(
            parse_props(&replace("\"sun\"", &format!("\"{name}\""))).unwrap().icon,
            kind
        );
    }
    for seat in [MIN_SEAT, 32, 44, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 32", &format!("\"seat\": {seat}"))).unwrap().seat,
            seat
        );
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "`icon`"),
        (replace("\"icon\": \"sun\"", "\"icon\": \"\""), "unknown `icon`"),
        (replace("\"icon\": \"sun\"", "\"icon\": \"Sun\""), "unknown `icon`"),
        (replace("\"icon\": \"sun\"", "\"icon\": \"search\""), "unknown `icon`"),
        (replace("\"icon\": \"sun\"", "\"icon\": \"sliders,sessionId\""), "unknown `icon`"),
        (replace("\"icon\": \"sun\"", "\"icon\": 7"), "string `icon`"),
        (replace("\"icon\": \"sun\",", ""), "`icon`"),
        (replace("\"seat\": 32", "\"seat\": 19"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": 81"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": 0"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": -44"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": 32.5"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": \"32\""), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": null"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": true"), "20..=80"),
        (replace("\"icon\": \"sun\",\n        \"seat\": 32", "\"icon\": \"sun\""), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": 32, \"sessionId\": \"ses_1\""), "unknown prop `sessionId`"),
        (replace("\"seat\": 32", "\"seat\": 32, \"label\": \"Toggle\""), "unknown prop `label`"),
        (replace("\"seat\": 32", "\"seat\": 32, \"token\": \"secret\""), "unknown prop `token`"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}`");
    }
}

#[test]
fn a11y_mirror_prunes_the_island_and_adds_no_tab_stops() {
    for icon in ALL_ICONS {
        for dark in [false, true] {
            let mut rt = runtime(ChromeIconProps { icon, seat: 32 }, dark);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> =
                rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
            let tree = rt.accessibility_json();
            assert!(
                !tree.to_string().contains("chrome-icon"),
                "a11y tree must not contain the island: {tree}"
            );
            assert_eq!(elem(&rt, "chrome-icon").label, None);
            assert_eq!(elem(&rt, "chrome-icon").test_id.as_deref(), Some("chrome-icon"));
            assert_eq!(elem(&rt, "chrome-icon-glyph").label, None);

            for _ in 0..3 {
                rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                rt.frame(DT);
            }
            assert!(
                rt.elements().iter().all(|el| !el.focusable && !el.focused),
                "focus stays on the host button (icon={icon:?}, dark={dark})"
            );
        }
    }
}

#[test]
fn all_six_icons_render_distinct_vector_glyphs() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let mut svg_by_icon = std::collections::BTreeMap::new();
        for icon in ALL_ICONS {
            let color = glyph_ink(icon, &t);
            let hex = color.hex();
            let shape = glyph_shape(icon, color);
            assert!(!shape.is_empty(), "{icon:?} drew no shape");
            assert_eq!(shape.view_box, Some([24.0, 24.0]));

            let mut rt = runtime(ChromeIconProps { icon, seat: 32 }, dark);
            rt.page_mode();
            rt.frame(0.0);
            let svg = rt
                .export_nodes()
                .into_iter()
                .find(|node| node.path.ends_with("chrome-icon-glyph"))
                .expect("glyph node in the web mirror")
                .inner;
            assert!(svg.starts_with("<svg "), "{icon:?} svg: {svg}");
            assert!(svg.contains("aria-hidden=\"true\""), "{icon:?} svg: {svg}");
            assert!(svg.contains("focusable=\"false\""), "{icon:?} svg: {svg}");
            if icon == ChromeIconKind::Stop {
                // A filled rounded rect, mirroring StopIcon's <rect ... rx="2">.
                assert!(
                    svg.contains("<rect x=\"6\" y=\"6\" width=\"12\" height=\"12\" rx=\"2\" ry=\"2\""),
                    "stop glyph svg: {svg}"
                );
            } else {
                assert!(
                    svg.contains("<path") || svg.contains("<polygon") || svg.contains("<polyline"),
                    "{icon:?} svg: {svg}"
                );
            }
            // The web mirror serializes sRGB hex in lower case.
            assert!(
                svg.contains(&hex[..7].to_ascii_lowercase()),
                "{icon:?} must paint its variant ink (#{}) in svg: {svg}",
                &hex[..7]
            );
            let previous = svg_by_icon.insert(icon, svg.clone());
            assert_ne!(previous, Some(svg.clone()), "distinct glyphs must differ");
        }
        assert_eq!(svg_by_icon.len(), ALL_ICONS.len());
    }
}

#[test]
fn send_and_stop_paths_mirror_the_svg_icon_geometry() {
    // `SendIcon` in `icons.tsx`: a vertical stroke plus an upward chevron.
    assert_eq!(ChromeIconKind::Send.path(), "M12 19V5 M5 12 L12 5 L19 12");
    // `StopIcon` in `icons.tsx`: <rect x="6" y="6" width="12" height="12" rx="2" />
    // in a 24×24 viewBox → 10 pt square at (5,5) with 1.667 pt corners at 20 pt.
    assert_eq!(
        ChromeIconKind::Stop.path(),
        "M8 6H16A2 2 0 0 1 18 8V16A2 2 0 0 1 16 18H8A2 2 0 0 1 6 16V8A2 2 0 0 1 8 6Z"
    );
    for dark in [false, true] {
        let color = glyph_ink(ChromeIconKind::Stop, &Tokens::resolve(dark));
        let shape = glyph_shape(ChromeIconKind::Stop, color);
        assert_eq!(shape.ops.len(), 1, "stop is one filled rounded rect");
        match &shape.ops[0] {
            rune::shape::Op::Rect { rect, radius, color: op_color } => {
                assert_eq!(*rect, [6.0, 6.0, 12.0, 12.0]);
                assert_eq!(*radius, 2.0);
                assert_eq!(*op_color, color);
            }
            other => panic!("expected a filled rounded rect, got {other:?}"),
        }
    }
}

#[test]
fn sliders_path_mirrors_the_svg_icon_geometry() {
    // `SlidersIcon` in `icons.tsx`: three tracks and knobs at (16,6), (10,12),
    // (18,18) with r=3 in a 24×24 viewBox, stroked at 1.8.
    let path = ChromeIconKind::Sliders.path();
    assert_eq!(STROKE_WIDTH, 1.8 * GLYPH_SIZE / 24.0);
    assert!(path.contains("M4 6H13 M19 6A3 3 0 1 1 13 6A3 3 0 1 1 19 6Z"));
    assert!(path.contains("M4 12H7 M13 12A3 3 0 1 1 7 12A3 3 0 1 1 13 12Z M16 12H20"));
    assert!(path.contains("M4 18H15 M21 18A3 3 0 1 1 15 18A3 3 0 1 1 21 18Z"));
}

#[test]
fn fine_and_coarse_seats_center_the_20pt_glyph_without_overflow() {
    for seat in [32, 44] {
        for icon in ALL_ICONS {
            let rt = runtime(ChromeIconProps { icon, seat }, true);
            assert_eq!(elem(&rt, "chrome-icon").rect, [0.0, 0.0, seat as f32, seat as f32]);
            let glyph = elem(&rt, "chrome-icon-glyph");
            assert_eq!(glyph.rect[2], GLYPH_SIZE);
            assert_eq!(glyph.rect[3], GLYPH_SIZE);
            assert!(
                (glyph.rect[0] - (seat as f32 - GLYPH_SIZE) / 2.0).abs() < 0.01
                    && (glyph.rect[1] - (seat as f32 - GLYPH_SIZE) / 2.0).abs() < 0.01,
                "glyph centered in the {seat}pt seat: {:?}",
                glyph.rect
            );
            for element in rt.elements() {
                assert!(
                    element.rect[0] >= 0.0
                        && element.rect[0] + element.rect[2] <= seat as f32
                        && element.rect[1] >= 0.0
                        && element.rect[1] + element.rect[3] <= seat as f32,
                    "{} overflows the {seat}pt seat: {:?}",
                    element.key.unwrap_or_default(),
                    element.rect
                );
            }
            assert_eq!(rt.scroll_max_f64("chrome-icon"), None);
        }
    }
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<ChromeIconState>, expected: Color, context: &str) {
    assert_eq!(expected.a, 1.0, "expected fill must be opaque ({context})");
    let clear = rt.clear_color();
    assert!((clear[3] - 1.0).abs() < 1e-6, "canvas clear is opaque ({context})");
    // `Color` is linear sRGB; `clear_color()` reports sRGB-encoded channels.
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
fn clear_color_and_glyph_color_are_opaque_and_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        // Ghost icons print `text_secondary` on `bg_app` (or composited hover);
        // primary send/stop print the AA inverse ink on `accent` (`--color-primary-content`).
        assert!(t.contrast(t.text_secondary(), t.bg_app()) >= 4.5);
        assert!(t.contrast(t.text_secondary(), opaque_over(t.bg_hover(), t.bg_app())) >= 4.5);
        assert!(t.contrast(primary_ink(&t), t.accent()) >= 4.5, "primary ink on accent in dark={dark}");
        assert!(t.contrast(primary_ink(&t), t.accent_hover()) >= 4.5, "primary ink on accent-hover in dark={dark}");
        if !dark {
            // Why the island prints `text_secondary` instead of `text_muted`.
            assert!(t.contrast(t.text_muted(), t.bg_app()) < 4.5);
            // Why the primary ink falls back to `text_primary` instead of `text_inverse`.
            assert!(t.contrast(t.text_inverse(), t.accent()) < 4.5);
        } else {
            assert!(t.contrast(t.text_primary(), t.accent()) < 4.5);
        }

        for seat in [32, 44] {
            for icon in ALL_ICONS {
                let (fill, hover) = ground_fill(icon, &t);
                let ink = glyph_ink(icon, &t);
                assert_eq!(fill.a, 1.0);
                assert_eq!(hover.a, 1.0, "hover fill is opaque in dark={dark}, icon={icon:?}");
                assert!(t.contrast(ink, fill) >= 4.5, "glyph AA on ground in dark={dark}, icon={icon:?}");
                assert!(t.contrast(ink, hover) >= 4.5, "glyph AA on hover in dark={dark}, icon={icon:?}");

                let rt = runtime(ChromeIconProps { icon, seat }, dark);
                let root = elem(&rt, "chrome-icon");
                assert_eq!(root.fill, fill, "root fill in dark={dark}, seat={seat}, icon={icon:?}");
                assert_eq!(root.effective_fill, Some(fill));
                let glyph = elem(&rt, "chrome-icon-glyph");
                assert!(
                    glyph.text_color.is_none(),
                    "vector shapes carry their colour, not a text run"
                );
                assert_opaque_clear(
                    &rt,
                    fill,
                    &format!("icon={icon:?}, seat={seat}, dark={dark}"),
                );
            }
        }

        for icon in ALL_ICONS {
            let (fill, hover) = ground_fill(icon, &t);
            let mut rt = runtime(ChromeIconProps { icon, seat: 32 }, dark);
            rt.pointer_move(16.0, 16.0);
            for _ in 0..45 {
                rt.frame(DT);
            }
            let root = elem(&rt, "chrome-icon");
            assert!(root.hover > 0.9, "hover activates (icon={icon:?}, dark={dark})");
            assert_eq!(root.effective_fill, Some(hover), "hover fill in dark={dark}, icon={icon:?}");
            assert_opaque_clear(&rt, fill, &format!("hover icon={icon:?}, dark={dark}"));
        }
    }
}
