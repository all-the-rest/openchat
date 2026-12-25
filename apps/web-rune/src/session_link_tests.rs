//! Headless tests for the `openchat-session-link` Rune island (#165, #261).

use super::*;
use rune::{Color, Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Typical approval-card width.
const WIDTH: f32 = 240.0;
/// Narrow card / viewport for the single-line fit test.
const NARROW_WIDTH: f32 = 120.0;
const TEXT: &str = "Draft chat";
/// Long German `session.untitled`-style title used to force truncation.
const LONG_DE: &str = "Unbenannt — sehr langer Sitzungstitel über die Freigabe von Werkzeugen und Dateien";

fn props_json() -> String {
    r#"{
        "text": "Draft chat",
        "seat": 17
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<SessionLinkState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: SessionLinkProps, dark: bool, width: f32) -> Runtime<SessionLinkState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(SessionLinkState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<SessionLinkState>, expected: Color, context: &str) {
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
fn parse_props_requires_exact_text_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.text, TEXT);
    assert_eq!(parsed.seat, SEAT);
    assert_eq!(parsed.seat, MIN_SEAT);
    assert_eq!(parsed.seat, MAX_SEAT);

    let replace = |from: &str, to: &str| base.replace(from, to);
    assert_eq!(
        parse_props(&replace("\"text\": \"Draft chat\"", "\"text\": \"Unbenannt\""))
            .unwrap()
            .text,
        "Unbenannt"
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `text`"),
        (
            replace("\"text\": \"Draft chat\"", "\"text\": \"\""),
            "non-empty `text`",
        ),
        (
            replace("\"text\": \"Draft chat\"", "\"text\": \"   \\n  \""),
            "non-empty `text`",
        ),
        (
            replace("\"text\": \"Draft chat\"", "\"text\": 7"),
            "string `text`",
        ),
        (replace("\"text\": \"Draft chat\",\n        ", ""), "string `text`"),
        (replace("\"seat\": 17", "\"seat\": 16"), "17..=17"),
        (replace("\"seat\": 17", "\"seat\": 26"), "17..=17"),
        (replace("\"seat\": 17", "\"seat\": 81"), "17..=17"),
        (replace("\"seat\": 17", "\"seat\": 0"), "17..=17"),
        (replace("\"seat\": 17", "\"seat\": -17"), "17..=17"),
        (replace("\"seat\": 17", "\"seat\": 17.5"), "17..=17"),
        (replace("\"seat\": 17", "\"seat\": \"17\""), "17..=17"),
        (replace("\"seat\": 17", "\"seat\": null"), "17..=17"),
        (replace("\"seat\": 17", "\"seat\": true"), "17..=17"),
        (
            replace("\"text\": \"Draft chat\",\n        \"seat\": 17", "\"text\": \"Draft chat\""),
            "17..=17",
        ),
        (
            replace("\"seat\": 17", "\"seat\": 17, \"sessionId\": \"ses_1\""),
            "exactly text and seat",
        ),
        (
            replace("\"seat\": 17", "\"seat\": 17, \"href\": \"/c/ses_1\""),
            "exactly text and seat",
        ),
        (
            replace("\"seat\": 17", "\"seat\": 17, \"label\": \"Draft chat\""),
            "exactly text and seat",
        ),
        (
            replace("\"seat\": 17", "\"seat\": 17, \"credential\": \"secret\""),
            "exactly text and seat",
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
fn a11y_mirror_is_empty_and_adds_no_tab_stops() {
    for dark in [false, true] {
        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark, WIDTH);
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
            !tree.to_string().contains("session-link"),
            "a11y tree must not contain the island: {tree}"
        );

        let root = elem(&rt, "session-link");
        let label = elem(&rt, "session-link-text");
        assert_eq!(root.test_id.as_deref(), Some("session-link-island"));
        assert_eq!(label.test_id.as_deref(), Some("session-link-text"));
        assert_eq!(root.label, None);
        assert_eq!(label.label, None);
        assert_eq!(label.text.as_deref(), Some(TEXT));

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
fn localized_text_is_present_in_the_web_mirror() {
    for text in [TEXT, "Unbenannt"] {
        for dark in [false, true] {
            let props = SessionLinkProps { text: text.to_owned(), seat: SEAT };
            let mut rt = runtime(props, dark, WIDTH);
            rt.page_mode();
            rt.frame(0.0);
            let node = rt
                .export_nodes()
                .into_iter()
                .find(|node| node.path.ends_with("session-link-text"))
                .expect("text node in the web mirror");
            assert!(
                node.inner.contains(text),
                "mirror must paint the title `{text}`: {}",
                node.inner
            );
            assert!(
                node.attrs.contains("aria-hidden=\"true\""),
                "mirror text stays a11y-hidden: {}",
                node.attrs
            );
        }
    }
}

#[test]
fn opaque_surface_and_secondary_ink_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let fill = t.bg_surface();
        let rt = runtime(parse_props(&props_json()).unwrap(), dark, WIDTH);
        let root = elem(&rt, "session-link");
        let label = elem(&rt, "session-link-text");

        assert_eq!(root.fill, fill);
        assert_eq!(root.effective_fill, Some(fill));
        assert_eq!(label.text_color, Some(t.text_secondary()));
        assert_eq!(label.text.as_deref(), Some(TEXT));
        assert_eq!(
            label.text_style.as_ref().map(|style| (style.size, style.weight, style.line_height)),
            Some((TEXT_FONT.size, TEXT_FONT.weight, TEXT_FONT.line_height)),
            "inherited text-xs / font-medium typography in dark={dark}"
        );
        assert_opaque_clear(&rt, fill, &format!("dark={dark}"));

        let clear = rt.clear_color();
        let background = Color::srgb_u8(
            (clear[0] * 255.0).round() as u8,
            (clear[1] * 255.0).round() as u8,
            (clear[2] * 255.0).round() as u8,
        );
        assert!(
            t.contrast(t.text_secondary(), background) >= MIN_TEXT_CONTRAST,
            "secondary ink on clear colour in dark={dark}: {:.2}",
            t.contrast(t.text_secondary(), background)
        );
    }
}

#[test]
fn long_german_title_fits_one_line_without_overflow_at_120pt() {
    for text in [LONG_DE, "Unbenannt"] {
        for dark in [false, true] {
            let props = SessionLinkProps { text: text.to_owned(), seat: SEAT };
            let rt = runtime(props, dark, NARROW_WIDTH);
            assert_eq!(
                elem(&rt, "session-link").rect,
                [0.0, 0.0, NARROW_WIDTH, SEAT as f32]
            );
            let label = elem(&rt, "session-link-text");
            assert!(label.truncate, "label is single-line ellipsized");
            assert!(!label.wrap, "label never wraps");
            assert_eq!(label.text.as_deref(), Some(text), "a11y/copy text stays intact");
            let size = label.text_size.expect("laid-out label size");
            assert!(
                size[0] <= NARROW_WIDTH && size[1] <= SEAT as f32,
                "single-line truncated size must fit 120x17: {size:?} for `{text}`"
            );
            assert_eq!(rt.scroll_max_f64("session-link"), None, "no scroll viewport");

            for element in rt.elements() {
                assert!(
                    element.rect[0] >= -1e-4
                        && element.rect[0] + element.rect[2] <= NARROW_WIDTH + 1e-4
                        && element.rect[1] >= -1e-4
                        && element.rect[1] + element.rect[3] <= SEAT as f32 + 1e-4,
                    "{} overflows the 120x17 seat: {:?}",
                    element.key.unwrap_or_default(),
                    element.rect
                );
                assert!(
                    element.rect[3] <= SEAT as f32 + 1e-4,
                    "{} wraps to a second line: {:?}",
                    element.key.unwrap_or_default(),
                    element.rect
                );
            }
        }
    }
}
