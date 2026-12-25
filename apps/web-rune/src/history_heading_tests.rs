//! Headless tests for the `openchat-history-section-toggle` Rune island
//! (#165, #261).

use super::*;
use rune::{Color, Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 390.0;

fn props_json() -> String {
    r#"{
        "label": "Pinned",
        "collapsed": false,
        "seat": 35
    }"#
    .to_owned()
}

fn state(props: HistoryHeadingProps) -> HistoryHeadingState {
    HistoryHeadingState::from_props(props)
}

fn elem(rt: &Runtime<HistoryHeadingState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: HistoryHeadingProps, dark: bool) -> Runtime<HistoryHeadingState> {
    let seat = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(state(props))
        .headless_runtime(seat, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

#[test]
fn parse_props_accepts_plain_contract_and_rejects_bad_values() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.label, "Pinned");
    assert!(!parsed.collapsed);
    assert_eq!(parsed.seat, 35);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for seat in [MIN_SEAT, 35, 44, MAX_SEAT] {
        let json = replace("\"seat\": 35", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }
    assert!(parse_props(&replace("\"collapsed\": false", "\"collapsed\": true")).unwrap().collapsed);
    assert_eq!(
        parse_props(&replace("\"label\": \"Pinned\"", "\"label\": \"Angeheftet\"")).unwrap().label,
        "Angeheftet"
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "`label`"),
        (replace("\"label\": \"Pinned\"", "\"label\": \"\""), "non-empty `label`"),
        (replace("\"label\": \"Pinned\"", "\"label\": 7"), "string `label`"),
        (replace("\"label\": \"Pinned\",", ""), "`label`"),
        (replace("\"collapsed\": false", "\"collapsed\": \"false\""), "boolean `collapsed`"),
        (replace("\"collapsed\": false,", ""), "`collapsed`"),
        (replace("\"seat\": 35", "\"seat\": 19"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": 81"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": 0"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": -44"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": 35.5"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": \"35\""), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": null"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": true"), "20..=80"),
        (replace("\"collapsed\": false,\n        \"seat\": 35", "\"collapsed\": false"), "20..=80"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}`");
    }
}

#[test]
fn collapsed_turns_the_chevron_a_quarter_turn() {
    assert!((chevron_rotation(true) + FRAC_PI_2).abs() < 1e-6);
    assert_eq!(chevron_rotation(false), 0.0);
}

#[test]
fn a11y_mirror_prunes_the_island_and_adds_no_tab_stops() {
    for collapsed in [false, true] {
        let mut props = parse_props(&props_json()).unwrap();
        props.collapsed = collapsed;
        let mut rt = runtime(props, true);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> =
            rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert!(!raw.contains("Pinned"), "the label must not duplicate the host aria-label");
        assert!(!raw.contains("▾"), "the chevron must not duplicate in the mirror");
        assert_eq!(elem(&rt, "history-heading").label, None);
        assert_eq!(elem(&rt, "history-heading-chevron").text.as_deref(), Some("▾"));
        assert_eq!(elem(&rt, "history-heading-label").text.as_deref(), Some("Pinned"));
        assert_eq!(elem(&rt, "history-heading").test_id.as_deref(), Some("history-heading"));

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "focus stays on the host button (collapsed={collapsed})"
        );
    }
}

#[test]
fn long_label_truncates_inside_390pt_seat_without_overflow() {
    for collapsed in [false, true] {
        let mut props = parse_props(&props_json()).unwrap();
        props.label = "Pinned and recently active chats ".repeat(12);
        props.collapsed = collapsed;
        let rt = runtime(props, true);

        let label = elem(&rt, "history-heading-label");
        assert!(
            label.truncate && label.text_cut,
            "long label ellipsizes: truncate={} text_cut={} rect={:?} text_size={:?}",
            label.truncate,
            label.text_cut,
            label.rect,
            label.text_size
        );
        let root = elem(&rt, "history-heading");
        assert_eq!(root.rect, [0.0, 0.0, WIDTH, 35.0]);
        let chevron = elem(&rt, "history-heading-chevron");
        assert!(
            label.rect[0] >= chevron.rect[0] + chevron.rect[2] - 0.5,
            "label follows the chevron"
        );
        for element in rt.elements() {
            assert!(element.rect[0] >= 0.0, "{} starts inside", element.key.unwrap_or_default());
            assert!(
                element.rect[0] + element.rect[2] <= WIDTH,
                "{} fits 390pt width",
                element.key.unwrap_or_default()
            );
            assert!(
                element.rect[1] + element.rect[3] <= 35.0,
                "{} fits 35pt seat",
                element.key.unwrap_or_default()
            );
        }
        assert_eq!(rt.scroll_max_f64("history-heading"), None);
    }
}

#[test]
fn fine_and_coarse_seats_fit_chevron_and_label() {
    for seat in [35, 44] {
        for collapsed in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            props.collapsed = collapsed;
            let rt = runtime(props, true);
            assert_eq!(elem(&rt, "history-heading").rect, [0.0, 0.0, WIDTH, seat as f32]);
            assert!(elem(&rt, "history-heading-chevron").rect[2] > 0.0);
            assert!(elem(&rt, "history-heading-label").rect[2] > 0.0);
            for element in rt.elements() {
                assert!(
                    element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
                    "{} has no horizontal overflow at seat {seat}, collapsed={collapsed}",
                    element.key.unwrap_or_default()
                );
                assert!(
                    element.rect[1] + element.rect[3] <= seat as f32,
                    "{} fits the {seat}pt seat",
                    element.key.unwrap_or_default()
                );
            }
        }
    }
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<HistoryHeadingState>, expected: Color, context: &str) {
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
fn clear_color_and_hover_fill_are_opaque_and_text_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let fill = t.bg_app();
        let hover = opaque_over(t.bg_hover(), fill);
        assert_eq!(fill.a, 1.0);
        assert_eq!(hover.a, 1.0, "composited hover fill is opaque in dark={dark}");
        assert!(
            t.contrast(t.text_secondary(), fill) >= 4.5,
            "label on bg_app in dark={dark}"
        );
        assert!(
            t.contrast(t.text_secondary(), hover) >= 4.5,
            "label on composited hover in dark={dark}"
        );
        if !dark {
            // Why the island prints `text_secondary` instead of React's `text-muted`.
            assert!(t.contrast(t.text_muted(), fill) < 4.5);
            assert!(t.contrast(t.text_muted(), hover) < 4.5);
        }

        for collapsed in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.collapsed = collapsed;
            let rt = runtime(props, dark);
            let root = elem(&rt, "history-heading");
            assert_eq!(root.fill, fill, "root fill in dark={dark}, collapsed={collapsed}");
            assert_eq!(root.radius, t.radius_sm());
            assert_eq!(elem(&rt, "history-heading-label").text_color, Some(t.text_secondary()));
            assert_eq!(elem(&rt, "history-heading-chevron").text_color, Some(t.text_secondary()));
            assert_opaque_clear(&rt, fill, &format!("collapsed={collapsed}, dark={dark}"));
        }

        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        rt.pointer_move(100.0, 17.5);
        for _ in 0..45 {
            rt.frame(DT);
        }
        let root = elem(&rt, "history-heading");
        assert!(root.hover > 0.9, "hover activates (dark={dark})");
        assert_eq!(root.effective_fill, Some(hover), "hover fill in dark={dark}");
        assert_opaque_clear(&rt, fill, &format!("hover base, dark={dark}"));
    }
}
