//! Headless tests for the `openchat-system-message` Rune island (#165, #261).

use super::*;
use rune::{Color, Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// The 768 px transcript measure minus `px-4` on each side.
const WIDTH: f32 = 736.0;
const NOTICE: &str = "Context was compacted before sending your message.";

fn props_json() -> String {
    r#"{
        "text": "Context was compacted before sending your message.",
        "highlighted": false,
        "seat": 20
    }"#
    .to_owned()
}

fn state(props: SystemMessageProps) -> SystemMessageState {
    SystemMessageState::from_props(props)
}

fn runtime(props: SystemMessageProps, dark: bool) -> Runtime<SystemMessageState> {
    let size = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(state(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn elem(rt: &Runtime<SystemMessageState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<SystemMessageState>, expected: Color, context: &str) {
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
fn parse_props_requires_exact_text_highlighted_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.text, NOTICE);
    assert!(!parsed.highlighted);
    assert_eq!(parsed.seat, 20);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for seat in [MIN_SEAT, 36, 164, 600, MAX_SEAT] {
        let json = replace("\"seat\": 20", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }
    assert!(
        parse_props(&replace("\"highlighted\": false", "\"highlighted\": true"))
            .unwrap()
            .highlighted
    );
    assert_eq!(
        parse_props(&replace(
            "\"text\": \"Context was compacted before sending your message.\"",
            "\"text\": \"Kontext wurde vor dem Senden komprimiert.\""
        ))
        .unwrap()
        .text,
        "Kontext wurde vor dem Senden komprimiert."
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `text`"),
        (replace("\"text\": \"Context was compacted before sending your message.\"", "\"text\": \"\""), "non-empty `text`"),
        (replace("\"text\": \"Context was compacted before sending your message.\"", "\"text\": 7"), "string `text`"),
        (replace("\"text\": \"Context was compacted before sending your message.\",", ""), "string `text`"),
        (replace("\"highlighted\": false", "\"highlighted\": \"false\""), "boolean `highlighted`"),
        (replace("\"highlighted\": false,", ""), "boolean `highlighted`"),
        (replace("\"seat\": 20", "\"seat\": 19"), "20..=600"),
        (replace("\"seat\": 20", "\"seat\": 601"), "20..=600"),
        (replace("\"seat\": 20", "\"seat\": 0"), "20..=600"),
        (replace("\"seat\": 20", "\"seat\": -20"), "20..=600"),
        (replace("\"seat\": 20", "\"seat\": 20.5"), "20..=600"),
        (replace("\"seat\": 20", "\"seat\": \"20\""), "20..=600"),
        (replace("\"seat\": 20", "\"seat\": null"), "20..=600"),
        (replace("\"seat\": 20", "\"seat\": true"), "20..=600"),
        (replace("\"seat\": 20", "\"seat\": 20, \"sessionID\": \"ses_1\""), "exactly text"),
        (replace("\"seat\": 20", "\"seat\": 20, \"credential\": \"secret\""), "exactly text"),
        (base.replace(",\n        \"seat\": 20", ""), "20..=600"),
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
    for highlighted in [false, true] {
        let mut props = parse_props(&props_json()).unwrap();
        props.highlighted = highlighted;
        let mut rt = runtime(props, true);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> =
            rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert!(!raw.contains(NOTICE), "the host sr-only span owns the notice text");
        assert_eq!(elem(&rt, "system-message-text").text.as_deref(), Some(NOTICE));
        assert_eq!(elem(&rt, "system-message").label, None);

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "focus stays on the host <p> (highlighted={highlighted})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_text_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        for highlighted in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.highlighted = highlighted;
            let rt = runtime(props, dark);
            assert_opaque_clear(&rt, t.bg_app(), &format!("highlighted={highlighted}, dark={dark}"));

            let background = Color::srgb_u8(
                (rt.clear_color()[0] * 255.0).round() as u8,
                (rt.clear_color()[1] * 255.0).round() as u8,
                (rt.clear_color()[2] * 255.0).round() as u8,
            );
            let ink = if highlighted { t.text_primary() } else { t.text_secondary() };
            assert!(
                t.contrast(ink, background) >= 4.5,
                "12 px notice on the real clear colour (highlighted={highlighted}, dark={dark}): {:.2}",
                t.contrast(ink, background)
            );
            if !dark {
                // Why the island paints `text_secondary` instead of React's `text-muted`.
                assert!(t.contrast(t.text_muted(), background) < 4.5);
                assert!(t.contrast(t.text_secondary(), background) >= 4.5);
            }

            let root = elem(&rt, "system-message");
            assert_eq!(root.fill, t.bg_app(), "root fill in dark={dark}");
            assert_eq!(elem(&rt, "system-message-text").text_color, Some(ink));
        }
    }
}

#[test]
fn short_notice_uses_text_xs_and_fits_its_seat() {
    for dark in [false, true] {
        for highlighted in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.highlighted = highlighted;
            let rt = runtime(props, dark);

            assert_eq!(elem(&rt, "system-message").rect, [0.0, 0.0, WIDTH, 20.0]);
            let viewport = elem(&rt, "system-message-viewport");
            assert!(viewport.rect[3] <= 20.0, "short notice fits the 20 pt seat");
            let label = elem(&rt, "system-message-text");
            let font = label.text_style.clone().expect("text style");
            assert_eq!((font.size, font.weight, font.line_height), (12.0, 400.0, 16.0));
            assert_eq!(label.text.as_deref(), Some(NOTICE));
            assert!(label.rect[0] >= 0.0 && label.rect[0] + label.rect[2] <= WIDTH);
            if let Some((max_x, max_y)) = rt.scroll_max_f64("system-message-viewport") {
                assert_eq!((max_x, max_y), (0.0, 0.0), "short notice needs no scrolling");
            }
        }
    }
}

#[test]
fn long_text_wraps_and_scrolls_without_horizontal_overflow() {
    // 8 000 unbroken characters force many wrapped lines in the capped seat.
    let mut props = parse_props(&props_json()).unwrap();
    props.text = format!("Context was compacted: {}", "X".repeat(8_000));
    props.seat = MAX_SEAT;
    let rt = runtime(props, true);

    assert_eq!(elem(&rt, "system-message").rect, [0.0, 0.0, WIDTH, MAX_SEAT as f32]);
    let viewport = elem(&rt, "system-message-viewport");
    assert_eq!(viewport.rect[3], MAX_SEAT as f32, "viewport caps at the seat");
    let (max_x, max_y) = rt.scroll_max_f64("system-message-viewport").expect("viewport scrolls");
    assert_eq!(max_x, 0.0, "wrap_anywhere removes horizontal overflow");
    assert!(max_y > 0.0, "many wrapped lines overflow vertically");

    for element in rt.elements() {
        assert!(
            element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
            "{} wraps inside the transcript measure",
            element.key.unwrap_or_default()
        );
    }
}

#[test]
fn seat_bounds_hold_the_notice_in_both_themes() {
    for dark in [false, true] {
        for seat in [MIN_SEAT, 20, 36, 164, MAX_SEAT] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "system-message").rect, [0.0, 0.0, WIDTH, seat as f32]);
            assert!(
                elem(&rt, "system-message-viewport").rect[3] <= seat as f32,
                "viewport fits the {seat} pt seat (dark={dark})"
            );
            assert_opaque_clear(&rt, Tokens::resolve(dark).bg_app(), &format!("seat={seat}, dark={dark}"));
            for element in rt.elements() {
                assert!(
                    element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
                    "{} has no horizontal overflow (seat={seat}, dark={dark})",
                    element.key.unwrap_or_default()
                );
            }
        }
    }
}
