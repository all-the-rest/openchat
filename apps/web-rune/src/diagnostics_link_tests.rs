//! Headless tests for the `openchat-diagnostics-link` Rune island (#165, #261).

use super::*;
use rune::{Color, Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Shrink-to-content button width for "Diagnostics" (11 glyphs at 12 pt + 2×12 pt padding).
const WIDTH: f32 = 112.0;
const TEXT: &str = "Diagnostics";

fn props_json() -> String {
    r#"{
        "labelText": "Diagnostics",
        "seat": 32
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<DiagnosticsLinkState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: DiagnosticsLinkProps, dark: bool) -> Runtime<DiagnosticsLinkState> {
    let size = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(DiagnosticsLinkState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<DiagnosticsLinkState>, expected: Color, context: &str) {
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
fn parse_props_requires_exact_label_text_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.label_text, TEXT);
    assert_eq!(parsed.seat, 32);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for seat in [MIN_SEAT, 32, 44, MAX_SEAT] {
        let json = replace("\"seat\": 32", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }
    assert_eq!(
        parse_props(&replace("\"labelText\": \"Diagnostics\"", "\"labelText\": \"Diagnose\""))
            .unwrap()
            .label_text,
        "Diagnose"
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `labelText`"),
        (
            replace("\"labelText\": \"Diagnostics\"", "\"labelText\": \"\""),
            "non-empty `labelText`",
        ),
        (
            replace("\"labelText\": \"Diagnostics\"", "\"labelText\": \"   \\n  \""),
            "non-empty `labelText`",
        ),
        (
            replace("\"labelText\": \"Diagnostics\"", "\"labelText\": 7"),
            "string `labelText`",
        ),
        (
            replace("\"labelText\": \"Diagnostics\",\n        ", ""),
            "string `labelText`",
        ),
        (replace("\"seat\": 32", "\"seat\": 19"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": 81"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": 0"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": -44"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": 32.5"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": \"32\""), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": null"), "20..=80"),
        (replace("\"seat\": 32", "\"seat\": true"), "20..=80"),
        (
            replace("\"labelText\": \"Diagnostics\",\n        \"seat\": 32", "\"labelText\": \"Diagnostics\""),
            "20..=80",
        ),
        (
            replace("\"seat\": 32", "\"seat\": 32, \"sessionId\": \"ses_1\""),
            "exactly labelText and seat",
        ),
        (
            replace("\"seat\": 32", "\"seat\": 32, \"label\": \"Diagnostics\""),
            "exactly labelText and seat",
        ),
        (
            replace("\"seat\": 32", "\"seat\": 32, \"href\": \"/settings\""),
            "exactly labelText and seat",
        ),
        (
            replace("\"seat\": 32", "\"seat\": 32, \"credential\": \"secret\""),
            "exactly labelText and seat",
        ),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(
            err.contains(expected),
            "error `{err}` should mention `{expected}` for `{json}`"
        );
    }
}

#[test]
fn a11y_mirror_prunes_the_island_and_adds_no_tab_stops() {
    for dark in [false, true] {
        for seat in [32, 44] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let mut rt = runtime(props, dark);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> = rune_json::parse_owned(&raw)
                .expect("a11y_json is valid")
                .into_array()
                .expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into the mirror: {raw}");
            assert!(!raw.contains(TEXT), "the host link is the sole accessible text");
            let tree = rt.accessibility_json();
            assert!(
                !tree.to_string().contains("diagnostics-link"),
                "a11y tree must not contain the island: {tree}"
            );

            let root = elem(&rt, "diagnostics-link");
            let label = elem(&rt, "diagnostics-link-label");
            assert_eq!(root.test_id.as_deref(), Some("diagnostics-link-island"));
            assert_eq!(label.test_id.as_deref(), Some("diagnostics-link-label"));
            assert_eq!(root.label, None);
            assert_eq!(label.label, None);
            assert_eq!(label.text.as_deref(), Some(TEXT));

            for _ in 0..3 {
                rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                rt.frame(DT);
            }
            assert!(
                rt.elements().iter().all(|el| !el.focusable && !el.focused),
                "no interactive nodes or tab stops in dark={dark}, seat={seat}"
            );
        }
    }
}

#[test]
fn label_text_is_present_in_the_web_mirror() {
    for (label_text, seat) in [(TEXT, 32), ("Diagnose", 44)] {
        for dark in [false, true] {
            let props = DiagnosticsLinkProps { label_text: label_text.to_owned(), seat };
            let mut rt = runtime(props, dark);
            rt.page_mode();
            rt.frame(0.0);
            let node = rt
                .export_nodes()
                .into_iter()
                .find(|node| node.path.ends_with("diagnostics-link-label"))
                .expect("label node in the web mirror");
            assert!(
                node.inner.contains(label_text),
                "mirror must paint the localized label `{label_text}`: {}",
                node.inner
            );
            assert!(
                node.attrs.contains("aria-hidden=\"true\""),
                "mirror label stays a11y-hidden: {}",
                node.attrs
            );
        }
    }
}

#[test]
fn clear_color_is_opaque_and_label_reaches_aa_in_both_themes_and_seats() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let fill = t.bg_app();
        let hover = opaque_over(t.bg_hover(), fill);
        assert_eq!(fill.a, 1.0);
        assert_eq!(hover.a, 1.0, "composited hover fill is opaque in dark={dark}");

        for seat in [32, 44] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            let root = elem(&rt, "diagnostics-link");
            let label = elem(&rt, "diagnostics-link-label");

            assert_eq!(root.fill, fill, "root fill in dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(fill));
            assert_eq!(root.radius, t.radius_sm(), "daisyUI btn-sm corners in dark={dark}, seat={seat}");
            assert_eq!(label.text_color, Some(t.text_primary()));
            assert_eq!(label.text.as_deref(), Some(TEXT));
            assert_eq!(
                label.text_style.as_ref().map(|style| (style.size, style.weight, style.line_height)),
                Some((LABEL_FONT.size, LABEL_FONT.weight, LABEL_FONT.line_height)),
                "btn-sm typography in dark={dark}, seat={seat}"
            );
            assert_opaque_clear(&rt, fill, &format!("seat={seat}, dark={dark}"));

            // Assert AA against the real canvas clear colour, not only the token.
            let clear = rt.clear_color();
            let background = Color::srgb_u8(
                (clear[0] * 255.0).round() as u8,
                (clear[1] * 255.0).round() as u8,
                (clear[2] * 255.0).round() as u8,
            );
            assert!(
                t.contrast(t.text_primary(), background) >= MIN_TEXT_CONTRAST,
                "label ink on clear colour in dark={dark}, seat={seat}: {:.2}",
                t.contrast(t.text_primary(), background)
            );
            assert!(
                t.contrast(t.text_primary(), hover) >= MIN_TEXT_CONTRAST,
                "label ink on composited hover tint in dark={dark}, seat={seat}"
            );
        }

        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        rt.pointer_move(WIDTH / 2.0, 16.0);
        for _ in 0..45 {
            rt.frame(DT);
        }
        let root = elem(&rt, "diagnostics-link");
        assert!(root.hover > 0.9, "hover activates in dark={dark}");
        assert_eq!(root.effective_fill, Some(hover), "composited hover fill in dark={dark}");
        assert_opaque_clear(&rt, fill, &format!("hover, dark={dark}"));
    }
}

#[test]
fn fine_and_coarse_seats_center_the_label_without_overflow() {
    for seat in [32, 44] {
        for dark in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);

            assert_eq!(
                elem(&rt, "diagnostics-link").rect,
                [0.0, 0.0, WIDTH, seat as f32]
            );
            let label = elem(&rt, "diagnostics-link-label");
            let size = label.text_size.expect("laid-out label size");
            assert!(size[0] > 0.0 && size[1] > 0.0, "label has a size");
            assert!(
                (label.rect[0] - (WIDTH - size[0]) / 2.0).abs() < 1.0
                    && (label.rect[1] - (seat as f32 - size[1]) / 2.0).abs() < 1.0,
                "label centered in the {seat}pt seat: rect={:?}, size={size:?}",
                label.rect
            );
            for element in rt.elements() {
                assert!(
                    element.rect[0] >= 0.0
                        && element.rect[0] + element.rect[2] <= WIDTH
                        && element.rect[1] >= 0.0
                        && element.rect[1] + element.rect[3] <= seat as f32,
                    "{} overflows the {seat}pt seat: {:?}",
                    element.key.unwrap_or_default(),
                    element.rect
                );
            }
            assert_eq!(rt.scroll_max_f64("diagnostics-link"), None);
        }
    }
}

#[test]
fn extreme_accepted_seats_stay_opaque_without_overflow() {
    for seat in [MIN_SEAT, MAX_SEAT] {
        let mut props = parse_props(&props_json()).unwrap();
        props.seat = seat;
        let rt = runtime(props, false);
        assert_eq!(
            elem(&rt, "diagnostics-link").rect,
            [0.0, 0.0, WIDTH, seat as f32]
        );
        assert_opaque_clear(&rt, Tokens::resolve(false).bg_app(), &format!("seat={seat}"));
        for element in rt.elements() {
            assert!(
                element.rect[1] + element.rect[3] <= seat as f32,
                "{} fits the {seat}pt seat",
                element.key.unwrap_or_default()
            );
        }
    }
}
