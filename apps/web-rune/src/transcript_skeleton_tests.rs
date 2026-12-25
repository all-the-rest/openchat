//! Headless tests for the `openchat-transcript-skeleton` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 390.0;

fn props_json() -> String {
    r#"{
        "seat": 72,
        "widths": ["2/3", "1/2", "3/5"]
    }"#
    .to_owned()
}

fn state(props: TranscriptSkeletonProps) -> TranscriptSkeletonState {
    TranscriptSkeletonState::from_props(props)
}

fn elem(rt: &Runtime<TranscriptSkeletonState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: TranscriptSkeletonProps, dark: bool) -> Runtime<TranscriptSkeletonState> {
    let seat = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(state(props))
        .headless_runtime(seat, Env::new(dark, 1.0));
    assert!(!rt.frame(0.0), "static bars need no animation");
    rt
}

#[test]
fn parse_props_accepts_the_host_contract_and_seat_bounds() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.seat, SEAT);
    assert_eq!(parsed.widths, [(2, 3), (1, 2), (3, 5)]);

    for seat in [MIN_SEAT, 44, SEAT, 96, MAX_SEAT] {
        let json = base.replace("\"seat\": 72", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }
    let custom = base.replace(
        r#"["2/3", "1/2", "3/5"]"#,
        r#"["1/2", "1/3", "1/1"]"#,
    );
    assert_eq!(parse_props(&custom).unwrap().widths, [(1, 2), (1, 3), (1, 1)]);
}

#[test]
fn parse_props_rejects_malformed_or_extra_values() {
    let base = props_json();
    let replace = |from: &str, to: &str| base.replace(from, to);
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "`seat`"),
        (replace("\"seat\": 72,", ""), "`seat`"),
        (replace("\"seat\": 72", "\"seat\": 39"), "40..=160"),
        (replace("\"seat\": 72", "\"seat\": 161"), "40..=160"),
        (replace("\"seat\": 72", "\"seat\": 0"), "40..=160"),
        (replace("\"seat\": 72", "\"seat\": -72"), "40..=160"),
        (replace("\"seat\": 72", "\"seat\": 72.5"), "40..=160"),
        (replace("\"seat\": 72", "\"seat\": \"72\""), "40..=160"),
        (replace("\"seat\": 72", "\"seat\": null"), "40..=160"),
        (replace("\"seat\": 72", "\"seat\": true"), "40..=160"),
        (
            replace(
                "\"seat\": 72,\n        \"widths\": [\"2/3\", \"1/2\", \"3/5\"]",
                "\"seat\": 72",
            ),
            "`widths`",
        ),
        (replace("\"widths\": [\"2/3\", \"1/2\", \"3/5\"]", "\"widths\": \"2/3\""), "`widths`"),
        (replace(r#"["2/3", "1/2", "3/5"]"#, r#"["2/3", "1/2"]"#), "exactly 3"),
        (replace(r#"["2/3", "1/2", "3/5"]"#, r#"["2/3", "1/2", "3/5", "1/4"]"#), "exactly 3"),
        (replace("\"2/3\"", "2"), "widths[0]"),
        (replace("\"2/3\"", "\"2/3 \""), "widths[0]"),
        (replace("\"2/3\"", "\"2/3/4\""), "widths[0]"),
        (replace("\"2/3\"", "\"2/-3\""), "widths[0]"),
        (replace("\"2/3\"", "\"+2/3\""), "widths[0]"),
        (replace("\"2/3\"", "\"0/3\""), "widths[0]"),
        (replace("\"2/3\"", "\"3/0\""), "widths[0]"),
        (replace("\"2/3\"", "\"4/3\""), "widths[0]"),
        (replace("\"2/3\"", "\"99999/1\""), "widths[0]"),
        (replace("\"3/5\"", "\"6/5\""), "widths[2]"),
        (replace("\"seat\": 72,", "\"seat\": 72, \"sessionId\": \"abc\","), "exactly seat and widths"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}`");
    }
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<TranscriptSkeletonState>, expected: Color, context: &str) {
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
fn opaque_root_and_tinted_bars_match_both_themes_without_black_clear() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = t.bg_app();
        let bar = bar_fill(&t);
        assert_eq!(bg.a, 1.0);
        assert_eq!(bar.a, 1.0, "bar tint must be opaque in dark={dark}");
        assert_eq!(&bar.hex()[..7], if dark { "#232935" } else { "#efefef" });

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        assert_eq!(elem(&rt, "transcript-skeleton").fill, bg);
        assert_eq!(elem(&rt, "transcript-skeleton").radius, 0.0);
        for i in 0..3 {
            let bar_el = elem(&rt, &format!("transcript-skeleton-bar-{i}"));
            assert_eq!(bar_el.fill, bar, "bar {i} in dark={dark}");
            assert_eq!(bar_el.radius, t.radius_sm());
        }
        assert_opaque_clear(&rt, bg, &format!("dark={dark}"));
    }
}

#[test]
fn three_bars_have_the_host_fractions_inside_the_72pt_seat() {
    for dark in [false, true] {
        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "transcript-skeleton");
        assert_eq!(root.rect, [0.0, 0.0, WIDTH, SEAT as f32]);

        let fractions = [(2.0 / 3.0, 0.0), (1.0 / 2.0, 28.0), (3.0 / 5.0, 56.0)];
        for (i, (fraction, y)) in fractions.iter().enumerate() {
            let bar = elem(&rt, &format!("transcript-skeleton-bar-{i}"));
            assert!(
                (bar.rect[0] - 0.0).abs() < 0.5,
                "bar {i} starts at the left edge: {:?}",
                bar.rect
            );
            assert!(
                (bar.rect[1] - y).abs() < 0.5,
                "bar {i} follows `h-4 gap-3` stacking: {:?}",
                bar.rect
            );
            assert!(
                (bar.rect[2] - WIDTH * fraction).abs() < 1.0,
                "bar {i} is {fraction} of the width: rect={:?}",
                bar.rect
            );
            assert!(
                (bar.rect[3] - BAR_HEIGHT).abs() < 0.5,
                "bar {i} is 16pt tall: {:?}",
                bar.rect
            );
        }
        for element in rt.elements() {
            let key = element.key.unwrap_or_default();
            assert!(element.rect[0] >= 0.0, "{key} starts inside");
            assert!(element.rect[0] + element.rect[2] <= WIDTH, "{key} fits width");
            assert!(element.rect[1] >= 0.0, "{key} starts inside seat");
            assert!(
                element.rect[1] + element.rect[3] <= SEAT as f32 + 0.01,
                "{key} fits 72pt seat"
            );
        }
        assert_eq!(rt.scroll_max_f64("transcript-skeleton"), None);

        let before: Vec<[f32; 4]> = (0..3)
            .map(|i| elem(&rt, &format!("transcript-skeleton-bar-{i}")).rect)
            .collect();
        assert!(!rt.frame(DT), "static bars stay quiet");
        let after: Vec<[f32; 4]> = (0..3)
            .map(|i| elem(&rt, &format!("transcript-skeleton-bar-{i}")).rect)
            .collect();
        assert_eq!(before, after, "no shimmer animation in the pinned revision");
    }
}

#[test]
fn seat_bounds_and_custom_fractions_fit_without_overflow() {
    for seat in [MIN_SEAT, 48, SEAT, 120, MAX_SEAT] {
        for dark in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let mut rt = runtime(props, dark);
            assert_eq!(
                elem(&rt, "transcript-skeleton").rect,
                [0.0, 0.0, WIDTH, seat as f32]
            );
            let scale = (seat as f32 / SEAT as f32).min(1.0);
            for i in 0..3 {
                let bar = elem(&rt, &format!("transcript-skeleton-bar-{i}"));
                assert!(bar.rect[2] > 0.0, "bar {i} has positive width at seat {seat}");
                assert!(
                    (bar.rect[3] - BAR_HEIGHT * scale).abs() < 0.5,
                    "bar {i} scales to the {seat}pt seat"
                );
            }
            for element in rt.elements() {
                let key = element.key.unwrap_or_default();
                assert!(element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH, "{key} fits width at seat {seat}");
                assert!(element.rect[1] >= 0.0 && element.rect[1] + element.rect[3] <= seat as f32 + 0.01, "{key} fits height at seat {seat}");
            }
            assert_eq!(rt.scroll_max_f64("transcript-skeleton"), None);
            assert_opaque_clear(&rt, Tokens::resolve(dark).bg_app(), &format!("seat={seat}, dark={dark}"));
        }
    }

    let custom = props_json().replace(r#"["2/3", "1/2", "3/5"]"#, r#"["1/2", "1/3", "1/1"]"#);
    let rt = runtime(parse_props(&custom).unwrap(), false);
    for (i, fraction) in [(1.0 / 2.0), (1.0 / 3.0), 1.0].iter().enumerate() {
        let bar = elem(&rt, &format!("transcript-skeleton-bar-{i}"));
        assert!(
            (bar.rect[2] - WIDTH * fraction).abs() < 1.0,
            "custom bar {i} width: {:?}",
            bar.rect
        );
    }
}

#[test]
fn a11y_hidden_island_leaves_no_mirror_entries_or_tab_stops() {
    for dark in [false, true] {
        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        rt.set_tab_visits_controls(true);
        let raw = rt.a11y_json();
        let entries: Vec<Value> =
            rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert_eq!(elem(&rt, "transcript-skeleton").label, None);
        assert_eq!(elem(&rt, "transcript-skeleton").test_id, None);

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "no tab stops in dark={dark}"
        );
    }
}
