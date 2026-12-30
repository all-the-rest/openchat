//! Headless tests for the `openchat-companion-status-line` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 240.0;
const NARROW_WIDTH: f32 = 90.0;
const LONG_EN: &str = "Waiting for you";
const LONG_DE: &str = "Wartet auf dich";

fn props_json() -> String {
    r#"{"text":"Waiting for you","status":"waiting","seat":17,"selected":false}"#.to_owned()
}

fn elem(rt: &Runtime<CompanionStatusLineState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: CompanionStatusLineProps, dark: bool, width: f32) -> Runtime<CompanionStatusLineState> {
    let seat = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(CompanionStatusLineState::from_props(props))
        .headless_runtime(seat, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<CompanionStatusLineState>, expected: Color, context: &str) {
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

fn background_from_clear(rt: &Runtime<CompanionStatusLineState>) -> Color {
    let clear = rt.clear_color();
    Color::srgb_u8(
        (clear[0] * 255.0).round() as u8,
        (clear[1] * 255.0).round() as u8,
        (clear[2] * 255.0).round() as u8,
    )
}

#[test]
fn parse_props_requires_exact_text_status_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.text, LONG_EN);
    assert_eq!(parsed.status, Status::Waiting);
    assert_eq!(parsed.seat, SEAT);
    assert!(!parsed.selected);
    assert!(parse_props(&base.replace("\"selected\":false", "\"selected\":true"))
        .unwrap()
        .selected);
    assert_eq!(SEAT, 17, "mirrors --text-xs--line-height: 1.0625rem = 17pt");

    let replace = |from: &str, to: &str| base.replace(from, to);
    for status in ["active", "paused", "waiting"] {
        let json = replace("\"waiting\"", &format!("\"{status}\""));
        assert_eq!(parse_props(&json).unwrap().status, Status::parse(status).unwrap());
    }
    assert_eq!(
        parse_props(&replace("\"Waiting for you\"", "\"Wartet auf dich\""))
            .unwrap()
            .text,
        LONG_DE
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `text`"),
        (replace("\"Waiting for you\"", "\"\""), "non-empty `text`"),
        (replace("\"Waiting for you\"", "\"  \\n \""), "non-empty `text`"),
        (replace("\"Waiting for you\"", "42"), "string `text`"),
        (replace("\"text\":\"Waiting for you\",", ""), "string `text`"),
        (replace("\"waiting\"", "\"running\""), "`status`"),
        (replace("\"waiting\"", "\"WAITING\""), "`status`"),
        (replace("\"status\":\"waiting\"", "\"status\":1"), "string `status`"),
        (replace("\"status\":\"waiting\",", ""), "string `status`"),
        (replace("\"seat\":17", "\"seat\":16"), "`seat` must be the integer 17"),
        (replace("\"seat\":17", "\"seat\":18"), "`seat` must be the integer 17"),
        (replace("\"seat\":17", "\"seat\":0"), "`seat` must be the integer 17"),
        (replace("\"seat\":17", "\"seat\":-17"), "`seat` must be the integer 17"),
        (replace("\"seat\":17", "\"seat\":17.5"), "`seat` must be the integer 17"),
        (replace("\"seat\":17", "\"seat\":\"17\""), "`seat` must be the integer 17"),
        (replace("\"seat\":17", "\"seat\":null"), "`seat` must be the integer 17"),
        (replace("\"seat\":17", "\"seat\":true"), "`seat` must be the integer 17"),
        (replace("\"seat\":17", "\"seat\":17,\"statusText\":\"Active\""), "exactly text, status, seat and selected"),
        (
            replace("\"seat\":17", "\"seat\":17,\"credential\":\"secret\""),
            "exactly text, status, seat and selected",
        ),
        (
            replace("\"status\":\"waiting\",\"seat\":17", "\"status\":\"waiting\""),
            "`seat` must be the integer 17",
        ),
        (replace(",\"selected\":false", ""), "boolean `selected`"),
        (replace("\"selected\":false", "\"selected\":1"), "boolean `selected`"),
        (replace("\"selected\":false", "\"selected\":\"false\""), "boolean `selected`"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(
            err.contains(expected),
            "error `{err}` should mention `{expected}` for `{json}`"
        );
    }
}

#[test]
fn a11y_mirror_is_empty_and_adds_no_tab_stops() {
    for dark in [false, true] {
        for status in [Status::Active, Status::Paused, Status::Waiting] {
            let mut props = parse_props(&props_json()).unwrap();
            props.status = status;
            let mut rt = runtime(props, dark, WIDTH);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> = rune_json::parse_owned(&raw)
                .expect("a11y_json is valid")
                .into_array()
                .expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into the mirror: {raw}");
            assert!(
                !raw.contains(LONG_EN),
                "the host status span is the sole accessible label"
            );

            let root = elem(&rt, "companion-status-line");
            let dot = elem(&rt, "companion-status-dot");
            let label = elem(&rt, "companion-status-text");
            assert_eq!(root.test_id.as_deref(), Some("companion-status-line"));
            assert_eq!(dot.test_id.as_deref(), Some("companion-status-dot"));
            assert_eq!(label.test_id.as_deref(), Some("companion-status-text"));
            assert_eq!(label.text.as_deref(), Some(LONG_EN));
            assert_eq!(root.label, None);
            assert!(label.truncate, "single-line status text ellipsizes");

            for _ in 0..3 {
                rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                rt.frame(DT);
            }
            assert!(
                rt.elements().iter().all(|el| !el.focusable && !el.focused),
                "no interactive nodes or tab stops in dark={dark}, status={status:?}"
            );
        }
    }
}

#[test]
fn dot_colors_match_tokens_exactly_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        for (status, expected) in [
            (Status::Active, t.success()),
            (Status::Paused, t.warning()),
            (Status::Waiting, t.accent()),
        ] {
            let mut props = parse_props(&props_json()).unwrap();
            props.status = status;
            let rt = runtime(props, dark, WIDTH);
            let dot = elem(&rt, "companion-status-dot");
            assert_eq!(
                dot.fill, expected,
                "dot matches the exact Rune token in dark={dark}, status={status:?}"
            );
            assert_eq!(expected.a, 1.0, "dot token is opaque");
            assert_eq!(dot.rect[2], DOT_SIZE, "8pt dot width");
            assert_eq!(dot.rect[3], DOT_SIZE, "8pt dot height");
            assert_eq!(dot.radius, t.radius_full(), "dot is radius-full");

            let label = elem(&rt, "companion-status-text");
            assert!(
                (dot.rect[0] + dot.rect[2] + GAP - label.rect[0]).abs() < 0.5,
                "4pt gap between dot and text (dark={dark}, status={status:?})"
            );
        }
    }
}

#[test]
fn clear_color_is_opaque_and_text_reaches_aa_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let resting_fill = fill(&t, false);
        assert_eq!(fill(&t, true), opaque_over(t.bg_selected(), t.bg_app()),
            "selected fill precomposites bg_selected in dark={dark}");
        let ink = text_ink(&t);
        assert_eq!(resting_fill.a, 1.0, "bg_app is opaque in dark={dark}");
        assert_eq!(ink.a, 1.0, "AA ink is opaque in dark={dark}");
        // Host companion row background tokens: `bg_app` (resting sidebar) and
        // the composited `bg_selected` / `bg_hover` tints on active/hover rows.
        let selected = opaque_over(t.bg_selected(), t.bg_app());
        let hover = opaque_over(t.bg_hover(), t.bg_app());
        for background in [resting_fill, selected, hover] {
            assert!(
                t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
                "AA ink on companion row background {background:?} in dark={dark}: {:.2}",
                t.contrast(ink, background)
            );
        }
        if !dark {
            assert!(
                t.contrast(t.text_muted(), selected) < MIN_TEXT_CONTRAST,
                "raw muted fails AA on the light selected row tint"
            );
            assert!(t.bg_selected().a < 1.0);
            assert!(t.bg_hover().a < 1.0);
        }

        for status in [Status::Active, Status::Paused, Status::Waiting] {
            let mut props = parse_props(&props_json()).unwrap();
            props.status = status;
            let rt = runtime(props, dark, WIDTH);
            let root = elem(&rt, "companion-status-line");
            assert_eq!(root.fill, resting_fill, "root fill in dark={dark}, status={status:?}");
            assert_eq!(
                elem(&rt, "companion-status-text").text_color,
                Some(ink),
                "status ink in dark={dark}, status={status:?}"
            );
            assert_opaque_clear(&rt, resting_fill, &format!("status={status:?}, dark={dark}"));
            assert!(
                t.contrast(ink, background_from_clear(&rt)) >= MIN_TEXT_CONTRAST,
                "text on the real clear colour in dark={dark}, status={status:?}"
            );
        }

        // The selected row tone crosses as a strict prop: the canvas fill and
        // clear colour follow it instead of cutting a `bg_app` strip.
        for selected in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.selected = selected;
            let rt = runtime(props, dark, WIDTH);
            let expected = fill(&t, selected);
            assert_eq!(elem(&rt, "companion-status-line").fill, expected,
                "root fill for selected={selected} in dark={dark}");
            assert_opaque_clear(&rt, expected, &format!("selected={selected}, dark={dark}"));
            assert!(
                t.contrast(ink, background_from_clear(&rt)) >= MIN_TEXT_CONTRAST,
                "AA ink on selected={selected} clear colour in dark={dark}"
            );
        }
    }
}

#[test]
fn en_and_de_status_lines_fit_the_17pt_seat_even_at_90pt_width() {
    for dark in [false, true] {
        for text in [LONG_EN, LONG_DE, "A", "Active", "Paused", "Wartet auf dich"] {
            for width in [WIDTH, NARROW_WIDTH] {
                for status in [Status::Active, Status::Paused, Status::Waiting] {
                    let mut props = parse_props(&props_json()).unwrap();
                    props.text = text.to_owned();
                    props.status = status;
                    let rt = runtime(props, dark, width);

                    let root = elem(&rt, "companion-status-line");
                    assert_eq!(root.rect, [0.0, 0.0, width, SEAT as f32]);
                    for element in rt.elements() {
                        assert!(
                            element.rect[0] >= 0.0
                                && element.rect[0] + element.rect[2] <= width + 0.5,
                            "{} has no horizontal overflow (dark={dark}, width={width}, text={text:?})",
                            element.key.unwrap_or_default()
                        );
                        assert!(
                            element.rect[1] >= 0.0
                                && element.rect[1] + element.rect[3] <= SEAT as f32 + 0.5,
                            "{} fits the {SEAT}pt seat (dark={dark}, width={width}, text={text:?})",
                            element.key.unwrap_or_default()
                        );
                    }
                    let label = elem(&rt, "companion-status-text");
                    let text_size = label.text_size.expect("laid-out text size");
                    assert!(
                        text_size[1] <= SEAT as f32 + 0.5,
                        "single line only at {width}pt for {text:?}: text_size={text_size:?}"
                    );
                    assert_eq!(label.text.as_deref(), Some(text));
                    assert_eq!(
                        rt.scroll_max_f64("companion-status-line"),
                        None,
                        "no scroll viewport inside aria-hidden"
                    );
                    assert_opaque_clear(
                        &rt,
                        Tokens::resolve(dark).bg_app(),
                        &format!("width={width}, text={text:?}, dark={dark}"),
                    );
                }
            }
        }
    }
}

#[test]
fn very_long_status_text_ellipsizes_without_second_line_or_overflow() {
    let long = "Wartet auf dich — bitte eine sehr lange Statusmeldung".repeat(4);
    for dark in [false, true] {
        for width in [WIDTH, NARROW_WIDTH] {
            let mut props = parse_props(&props_json()).unwrap();
            props.text = long.clone();
            let rt = runtime(props, dark, width);

            let label = elem(&rt, "companion-status-text");
            assert!(
                label.truncate && label.text_cut,
                "long status ellipsizes (dark={dark}, width={width})"
            );
            let text_size = label.text_size.expect("laid-out text size");
            assert!(
                text_size[1] <= SEAT as f32 + 0.5,
                "never wraps to a second line: text_size={text_size:?}"
            );
            assert!(
                label.rect[0] >= DOT_SIZE + GAP - 0.5
                    && label.rect[0] + label.rect[2] <= width + 0.5,
                "truncated text stays inside the seat beside the dot: rect={:?}",
                label.rect
            );
            assert_eq!(rt.scroll_max_f64("companion-status-line"), None);
        }
    }
}
