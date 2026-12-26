//! Headless tests for the `openchat-error-banner` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 390.0;
const MESSAGE: &str = "The host did not answer.";

fn props_json() -> String {
    r#"{
        "message": "The host did not answer.",
        "seat": 40
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<ErrorBannerState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: ErrorBannerProps, dark: bool) -> Runtime<ErrorBannerState> {
    let size = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ErrorBannerState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<ErrorBannerState>, expected: Color, context: &str) {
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

fn assert_no_horizontal_overflow(rt: &Runtime<ErrorBannerState>, context: &str) {
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(
            element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
            "{key} has no horizontal overflow inside 390pt ({context})"
        );
    }
}

fn assert_inside_seat(rt: &Runtime<ErrorBannerState>, seat: i32, context: &str) {
    assert_no_horizontal_overflow(rt, context);
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(
            element.rect[1] >= 0.0 && element.rect[1] + element.rect[3] <= seat as f32,
            "{key} fits the {seat}pt seat ({context})"
        );
    }
}

#[test]
fn parse_props_requires_exact_message_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.message, MESSAGE);
    assert_eq!(parsed.seat, 40);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for seat in [MIN_SEAT, 32, 40, 48, 164, 300, MAX_SEAT] {
        let json = replace("\"seat\": 40", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }
    assert_eq!(
        parse_props(&replace(
            "\"message\": \"The host did not answer.\"",
            "\"message\": \"Der Host hat nicht geantwortet.\""
        ))
        .unwrap()
        .message,
        "Der Host hat nicht geantwortet."
    );
    // Long unbroken messages are valid; wrapping is the island's job.
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(
            "\"message\": \"The host did not answer.\"",
            &format!("\"message\": \"{long}\"")
        ))
        .unwrap()
        .message,
        long
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `message`"),
        (replace("\"message\": \"The host did not answer.\"", "\"message\": \"\""), "non-empty `message`"),
        (replace("\"message\": \"The host did not answer.\"", "\"message\": \"   \""), "non-empty `message`"),
        (replace("\"message\": \"The host did not answer.\"", "\"message\": 7"), "string `message`"),
        (replace("\"message\": \"The host did not answer.\",", ""), "string `message`"),
        (replace("\"seat\": 40", "\"seat\": 31"), "32..=300"),
        (replace("\"seat\": 40", "\"seat\": 301"), "32..=300"),
        (replace("\"seat\": 40", "\"seat\": 0"), "32..=300"),
        (replace("\"seat\": 40", "\"seat\": -40"), "32..=300"),
        (replace("\"seat\": 40", "\"seat\": 40.5"), "32..=300"),
        (replace("\"seat\": 40", "\"seat\": \"40\""), "32..=300"),
        (replace("\"seat\": 40", "\"seat\": null"), "32..=300"),
        (replace("\"seat\": 40", "\"seat\": true"), "32..=300"),
        (replace("\"seat\": 40", "\"seat\": 40, \"sessionID\": \"ses_1\""), "exactly message and seat"),
        (replace("\"seat\": 40", "\"seat\": 40, \"credential\": \"secret\""), "exactly message and seat"),
        (replace("\"seat\": 40", "\"seat\": 40, \"dismissLabel\": \"Dismiss\""), "exactly message and seat"),
        (base.replace(",\n        \"seat\": 40", ""), "32..=300"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(
            err.contains(expected),
            "error `{err}` should mention `{expected}` for `{json}`"
        );
    }
}

#[test]
fn a11y_mirror_is_pruned_and_adds_no_tab_stops() {
    for seat in [40, 48] {
        for dark in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let mut rt = runtime(props, dark);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> =
                rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
            assert!(!raw.contains(MESSAGE), "the host <p> owns the alert text");
            let tree = rt.accessibility_json();
            assert!(
                !tree.to_string().contains("error-banner"),
                "a11y tree must not contain the island: {tree}"
            );
            assert_eq!(elem(&rt, "error-banner").label, None);
            assert_eq!(elem(&rt, "error-banner").test_id.as_deref(), Some("error-banner"));
            assert_eq!(elem(&rt, "error-banner-message").text.as_deref(), Some(MESSAGE));

            for _ in 0..3 {
                rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                rt.frame(DT);
            }
            assert!(
                rt.elements().iter().all(|el| !el.focusable && !el.focused),
                "focus stays with the host dismiss button (seat={seat}, dark={dark})"
            );
        }
    }
}

#[test]
fn clear_color_is_opaque_and_message_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let fill = tint(&t);
        let edge = border(&t);
        let ink = text_ink(&t);
        assert_eq!(fill.a, 1.0, "composited tint is opaque in dark={dark}");
        assert_eq!(edge.a, 1.0, "composited border is opaque in dark={dark}");
        assert_eq!(ink.a, 1.0, "message ink is opaque in dark={dark}");
        assert_eq!(t.danger().a, 1.0, "glyph colour is opaque in dark={dark}");
        assert_eq!(ink, t.danger(), "full danger token is AA on the tint in dark={dark}");
        assert!(
            t.contrast(ink, fill) >= MIN_TEXT_CONTRAST,
            "message contrast in dark={dark}: {:.2}",
            t.contrast(ink, fill)
        );
        assert!(
            t.contrast(t.danger(), fill) >= MIN_TEXT_CONTRAST,
            "glyph contrast in dark={dark}: {:.2}",
            t.contrast(t.danger(), fill)
        );

        for seat in [40, 48] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            let root = elem(&rt, "error-banner");
            assert_eq!(root.fill, fill, "root fill in dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(fill));
            assert_eq!(elem(&rt, "error-banner-message").text_color, Some(ink));
            assert_eq!(root.radius, t.radius_md(), "rounded-card matches 16 pt");
            assert_opaque_clear(&rt, fill, &format!("dark={dark}, seat={seat}"));
        }
    }
}

#[test]
fn vector_glyph_matches_alert_icon_without_font_dependency() {
    for dark in [false, true] {
        let color = Tokens::resolve(dark).danger();
        let hex = color.hex();
        let shape = glyph_shape(color);
        assert!(!shape.is_empty(), "alert shape drew no path");
        assert_eq!(shape.view_box, Some([24.0, 24.0]));

        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        rt.page_mode();
        rt.frame(0.0);
        let svg = rt
            .export_nodes()
            .into_iter()
            .find(|node| node.path.ends_with("error-banner-icon"))
            .expect("glyph node in the web mirror")
            .inner;
        assert!(svg.starts_with("<svg "), "glyph svg: {svg}");
        assert!(svg.contains("aria-hidden=\"true\""), "glyph svg: {svg}");
        assert!(svg.contains("focusable=\"false\""), "glyph svg: {svg}");
        assert!(
            svg.contains("<polygon") || svg.contains("<polyline") || svg.contains("<path"),
            "glyph svg: {svg}"
        );
        assert!(
            svg.contains(&hex[..7].to_ascii_lowercase()),
            "glyph must paint danger (#{}) in svg: {svg}",
            &hex[..7]
        );
    }
}

#[test]
fn exact_host_seats_fit_icon_and_message_without_overflow() {
    // 40 pt fine: 2*8 (py-2) + 20 (text-sm line) + 2 (border) + 2 (slack).
    // 48 pt coarse: 44 (touch-target dismiss button) + 2 (border) + 2 (slack).
    for seat in [40, 48] {
        for dark in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);

            assert_eq!(elem(&rt, "error-banner").rect, [0.0, 0.0, WIDTH, seat as f32]);
            let icon = elem(&rt, "error-banner-icon");
            let message = elem(&rt, "error-banner-message");
            assert_eq!((icon.rect[2], icon.rect[3]), (GLYPH_SIZE, GLYPH_SIZE));
            assert!(icon.rect[0] >= PAD_X - 0.5, "icon sits after the left padding");
            assert!(icon.rect[0] + icon.rect[2] <= message.rect[0], "icon precedes the message");
            assert!(message.rect[3] > 0.0, "message has a size");
            let style = message.text_style.clone().expect("text style");
            assert_eq!((style.size, style.weight, style.line_height), (14.0, 400.0, 20.0));
            assert_inside_seat(&rt, seat, &format!("short message, seat={seat}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("error-banner-message"), None, "no scroll viewport");
            assert_eq!(rt.scroll_max_f64("error-banner"), None, "the root does not scroll");
        }
    }
}

#[test]
fn long_message_wraps_inside_its_host_sized_seat_without_scrolling() {
    // Mirrors `errorBannerSeat` in `ErrorBanner.tsx`: 20 pt per line at
    // 28 columns + 18 pt padding/border. 260 chars -> 10 estimated lines.
    let message = format!("Error: {} ", "X".repeat(252));
    let lines = (message.chars().count() as i32 + 27) / 28;
    let seat = 20 * lines + 18;
    let mut props = parse_props(&props_json()).unwrap();
    props.message = message;
    props.seat = seat;
    for dark in [false, true] {
        let rt = runtime(props.clone(), dark);
        assert_eq!(elem(&rt, "error-banner").rect, [0.0, 0.0, WIDTH, seat as f32]);
        assert_inside_seat(&rt, seat, &format!("long message, dark={dark}"));
        assert_eq!(
            rt.scroll_max_f64("error-banner-message"),
            None,
            "wrapped lines fit the seat; no unreachable scroll viewport (dark={dark})"
        );
        assert_eq!(rt.scroll_max_f64("error-banner"), None, "the root does not scroll");
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    for dark in [false, true] {
        for seat in [MIN_SEAT, 32, 40, 48, 96, 164, 300, MAX_SEAT] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "error-banner").rect, [0.0, 0.0, WIDTH, seat as f32]);
            assert!(elem(&rt, "error-banner-message").rect[3] <= seat as f32);
            assert_opaque_clear(
                &rt,
                tint(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"),
            );
            assert_inside_seat(&rt, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
