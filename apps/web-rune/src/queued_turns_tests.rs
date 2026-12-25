//! Headless tests for the `openchat-queued-turns` Rune island (#165, #261).

use super::*;
use rune::{Color, Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 390.0;
const BADGE: &str = "Queued";
const TEXT: &str = "waiting turn";

fn props_json() -> String {
    r#"{
        "badgeText": "Queued",
        "text": "waiting turn",
        "seat": 28
    }"#
    .to_owned()
}

fn state(props: QueuedTurnsProps) -> QueuedTurnsState {
    QueuedTurnsState::from_props(props)
}

fn elem(rt: &Runtime<QueuedTurnsState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: QueuedTurnsProps, dark: bool) -> Runtime<QueuedTurnsState> {
    let seat = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(state(props))
        .headless_runtime(seat, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<QueuedTurnsState>, expected: Color, context: &str) {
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
fn parse_props_requires_exact_badge_text_text_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.badge_text, BADGE);
    assert_eq!(parsed.text, TEXT);
    assert_eq!(parsed.seat, 28);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for seat in [MIN_SEAT, 28, 44, MAX_SEAT] {
        let json = replace("\"seat\": 28", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }
    assert_eq!(
        parse_props(&replace("\"text\": \"waiting turn\"", "\"text\": \"Ausstehender Schritt: äöü\""))
            .unwrap()
            .text,
        "Ausstehender Schritt: äöü"
    );
    assert_eq!(
        parse_props(&replace("\"badgeText\": \"Queued\"", "\"badgeText\": \"Wartend\""))
            .unwrap()
            .badge_text,
        "Wartend"
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `badgeText`"),
        (
            replace("\"badgeText\": \"Queued\"", "\"badgeText\": \"\""),
            "non-empty `badgeText`",
        ),
        (
            replace("\"badgeText\": \"Queued\"", "\"badgeText\": \"   \\n  \""),
            "non-empty `badgeText`",
        ),
        (
            replace("\"badgeText\": \"Queued\"", "\"badgeText\": 7"),
            "string `badgeText`",
        ),
        (
            replace("\"badgeText\": \"Queued\",", ""),
            "string `badgeText`",
        ),
        (
            replace("\"text\": \"waiting turn\"", "\"text\": \"\""),
            "non-empty `text`",
        ),
        (
            replace("\"text\": \"waiting turn\"", "\"text\": \"  \\t \""),
            "non-empty `text`",
        ),
        (
            replace("\"text\": \"waiting turn\"", "\"text\": 7"),
            "string `text`",
        ),
        (
            replace("\"text\": \"waiting turn\",", ""),
            "string `text`",
        ),
        (replace("\"seat\": 28", "\"seat\": 23"), "24..=80"),
        (replace("\"seat\": 28", "\"seat\": 81"), "24..=80"),
        (replace("\"seat\": 28", "\"seat\": 0"), "24..=80"),
        (replace("\"seat\": 28", "\"seat\": -28"), "24..=80"),
        (replace("\"seat\": 28", "\"seat\": 28.5"), "24..=80"),
        (replace("\"seat\": 28", "\"seat\": \"28\""), "24..=80"),
        (replace("\"seat\": 28", "\"seat\": null"), "24..=80"),
        (replace("\"seat\": 28", "\"seat\": true"), "24..=80"),
        (
            replace("\"seat\": 28", "\"seat\": 28, \"messageID\": \"msg_1\""),
            "exactly badgeText, text and seat",
        ),
        (
            replace("\"seat\": 28", "\"seat\": 28, \"credential\": \"secret\""),
            "exactly badgeText, text and seat",
        ),
        (
            replace("\"text\": \"waiting turn\",\n        \"seat\": 28", "\"text\": \"waiting turn\""),
            "24..=80",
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
        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> =
            rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into the mirror: {raw}");
        assert!(!raw.contains(BADGE), "the host sr-only span is the sole accessible badge");
        assert!(!raw.contains(TEXT), "the host sr-only span is the sole accessible text");

        let root = elem(&rt, "queued-turn-row");
        let badge = elem(&rt, "queued-turn-badge");
        let badge_text = elem(&rt, "queued-turn-badge-text");
        let entry = elem(&rt, "queued-turn-text");
        assert_eq!(root.test_id.as_deref(), Some("queued-turn-row"));
        assert_eq!(badge.test_id.as_deref(), Some("queued-turn-badge"));
        assert_eq!(badge_text.test_id.as_deref(), Some("queued-turn-badge-text"));
        assert_eq!(entry.test_id.as_deref(), Some("queued-turn-text"));
        assert_eq!(badge_text.text.as_deref(), Some(BADGE));
        assert_eq!(entry.text.as_deref(), Some(TEXT));
        assert_eq!(root.label, None);

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "no interactive nodes or tab stops in dark={dark}"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_text_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let fill = t.bg_surface();
        let border = opaque_over(t.border_subtle(), fill);
        let pill = opaque_over(t.bg_hover(), fill);
        assert_eq!(fill.a, 1.0, "bg_surface is opaque in dark={dark}");
        assert_eq!(border.a, 1.0, "precomposited border_subtle is opaque in dark={dark}");
        assert_eq!(pill.a, 1.0, "precomposited bg_hover is opaque in dark={dark}");
        for background in [fill, pill] {
            assert!(
                t.contrast(t.text_secondary(), background) >= 4.5,
                "text_secondary on {background:?} in dark={dark}: {:.2}",
                t.contrast(t.text_secondary(), background)
            );
        }
        if !dark {
            // Why the island prints `text_secondary` instead of React's `text-muted`.
            assert!(
                t.contrast(t.text_muted(), fill) < 4.5,
                "text_muted fails AA on light bg_surface"
            );
            assert!(
                t.contrast(t.text_muted(), pill) < 4.5,
                "text_muted fails AA on the light badge pill"
            );
        }

        for seat in [28, 44] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            let root = elem(&rt, "queued-turn-row");
            assert_eq!(root.fill, fill, "root fill in dark={dark}, seat={seat}");
            assert_eq!(root.border_color, Some(border), "border in dark={dark}, seat={seat}");
            assert_eq!(root.radius, t.radius_sm(), "radius in dark={dark}, seat={seat}");
            assert_eq!(
                elem(&rt, "queued-turn-badge").fill,
                pill,
                "badge pill fill in dark={dark}, seat={seat}"
            );
            for key in ["queued-turn-badge-text", "queued-turn-text"] {
                assert_eq!(
                    elem(&rt, key).text_color,
                    Some(t.text_secondary()),
                    "{key} colour in dark={dark}, seat={seat}"
                );
            }
            assert_opaque_clear(&rt, fill, &format!("seat={seat}, dark={dark}"));
            // Assert AA against the real canvas clear colour, not only the token.
            let clear = rt.clear_color();
            let background = Color::srgb_u8(
                (clear[0] * 255.0).round() as u8,
                (clear[1] * 255.0).round() as u8,
                (clear[2] * 255.0).round() as u8,
            );
            for key in ["queued-turn-badge-text", "queued-turn-text"] {
                assert!(
                    t.contrast(t.text_secondary(), background) >= 4.5,
                    "{key} on the real clear colour in dark={dark}, seat={seat}"
                );
            }
        }
    }
}

#[test]
fn fine_and_coarse_seats_fit_the_row_without_scroll() {
    for dark in [false, true] {
        for seat in [28, 44] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);

            assert_eq!(elem(&rt, "queued-turn-row").rect, [0.0, 0.0, WIDTH, seat as f32]);
            for element in rt.elements() {
                assert!(
                    element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
                    "{} has no horizontal overflow (dark={dark}, seat={seat})",
                    element.key.unwrap_or_default()
                );
                assert!(
                    element.rect[1] + element.rect[3] <= seat as f32,
                    "{} fits the {seat}pt seat (dark={dark})",
                    element.key.unwrap_or_default()
                );
            }
            assert_eq!(rt.scroll_max_f64("queued-turn-row"), None);
        }
    }
}

#[test]
fn extreme_accepted_seats_keep_the_opaque_row_inside_390pt() {
    for seat in [MIN_SEAT, MAX_SEAT] {
        let mut props = parse_props(&props_json()).unwrap();
        props.seat = seat;
        let rt = runtime(props, false);
        assert_eq!(elem(&rt, "queued-turn-row").rect, [0.0, 0.0, WIDTH, seat as f32]);
        for element in rt.elements() {
            assert!(
                element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
                "{} stays inside 390pt at seat={seat}",
                element.key.unwrap_or_default()
            );
        }
        assert_opaque_clear(&rt, Tokens::resolve(false).bg_surface(), &format!("seat={seat}"));
    }
}

#[test]
fn long_unbroken_text_truncates_inside_390pt() {
    for dark in [false, true] {
        for seat in [28, 44] {
            let mut props = parse_props(&props_json()).unwrap();
            props.text = "x".repeat(180);
            props.seat = seat;
            let rt = runtime(props, dark);

            let entry = elem(&rt, "queued-turn-text");
            assert!(
                entry.truncate && entry.text_cut,
                "long unbroken entry text ellipsizes (dark={dark}, seat={seat})"
            );
            let badge = elem(&rt, "queued-turn-badge");
            assert!(
                badge.rect[2] >= 30.0,
                "the badge keeps visible width (dark={dark}, seat={seat}): {:?}",
                badge.rect
            );
            assert!(
                entry.rect[2] >= 80.0,
                "the entry keeps visible width (dark={dark}, seat={seat}): {:?}",
                entry.rect
            );
            for element in rt.elements() {
                assert!(
                    element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
                    "{} stays inside 390pt (dark={dark}, seat={seat})",
                    element.key.unwrap_or_default()
                );
                assert!(
                    element.rect[1] + element.rect[3] <= seat as f32,
                    "{} stays inside the {seat}pt seat (dark={dark})",
                    element.key.unwrap_or_default()
                );
            }
            assert_eq!(
                rt.scroll_max_f64("queued-turn-row"),
                None,
                "no horizontal scroll for an unbroken entry string (dark={dark}, seat={seat})"
            );
        }
    }
}

#[test]
fn long_localized_badge_caps_at_half_the_row_and_keeps_the_entry_readable() {
    let mut props = parse_props(&props_json()).unwrap();
    props.badge_text = "W".repeat(80);
    let rt = runtime(props, true);

    let badge_text = elem(&rt, "queued-turn-badge-text");
    let badge = elem(&rt, "queued-turn-badge");
    let entry = elem(&rt, "queued-turn-text");
    assert!(badge_text.truncate && badge_text.text_cut, "long badge ellipsizes");
    assert!(
        badge.rect[2] <= 0.5 * WIDTH + 0.5,
        "badge is capped at half the row ({:.1} pt)",
        badge.rect[2]
    );
    assert!(entry.rect[2] >= 80.0, "entry text keeps readable width");
    for element in rt.elements() {
        assert!(
            element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
            "{} stays inside 390pt",
            element.key.unwrap_or_default()
        );
    }
    assert_eq!(rt.scroll_max_f64("queued-turn-row"), None);
}
