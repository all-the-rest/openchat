//! Headless tests for the `openchat-update-notice` Rune island (#165, #261).

use super::*;
use rune::{Color, Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 390.0;
const TITLE: &str = "A new version is available";
const HINT: &str = "Reload when you are ready. Nothing changes until you do.";
const STREAMING_HINT: &str = "Wait for the current answer to finish before reloading.";

fn props_json() -> String {
    r#"{
        "titleText": "A new version is available",
        "hintText": "Reload when you are ready. Nothing changes until you do.",
        "streamingHintText": null,
        "seat": 48
    }"#
    .to_owned()
}

fn state(props: UpdateNoticeProps) -> UpdateNoticeState {
    UpdateNoticeState::from_props(props)
}

fn elem(rt: &Runtime<UpdateNoticeState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: UpdateNoticeProps, dark: bool) -> Runtime<UpdateNoticeState> {
    let seat = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(state(props))
        .headless_runtime(seat, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<UpdateNoticeState>, expected: Color, context: &str) {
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

fn clear_as_color(rt: &Runtime<UpdateNoticeState>) -> Color {
    let clear = rt.clear_color();
    Color::srgb_u8(
        (clear[0] * 255.0).round() as u8,
        (clear[1] * 255.0).round() as u8,
        (clear[2] * 255.0).round() as u8,
    )
}

#[test]
fn parse_props_requires_exact_localized_strings_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.title_text, TITLE);
    assert_eq!(parsed.hint_text, HINT);
    assert_eq!(parsed.streaming_hint_text, None);
    assert_eq!(parsed.seat, FINE_SEAT);
    assert_eq!(STREAMING_SEAT, 76);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for seat in [MIN_SEAT, FINE_SEAT, COARSE_SEAT, STREAMING_SEAT, MAX_SEAT] {
        let json = replace("\"seat\": 48", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }
    let streaming = replace("\"streamingHintText\": null", &format!("\"streamingHintText\": \"{STREAMING_HINT}\""));
    assert_eq!(
        parse_props(&streaming).unwrap().streaming_hint_text.as_deref(),
        Some(STREAMING_HINT)
    );
    assert_eq!(
        parse_props(&replace("\"titleText\": \"A new version is available\"", "\"titleText\": \"Eine neue Version ist verfügbar\""))
            .unwrap()
            .title_text,
        "Eine neue Version ist verfügbar"
    );
    assert_eq!(
        parse_props(&replace("\"hintText\": \"Reload when you are ready. Nothing changes until you do.\"", "\"hintText\": \"Lade neu, wenn du bereit bist.\""))
            .unwrap()
            .hint_text,
        "Lade neu, wenn du bereit bist."
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "`titleText`"),
        (
            replace("\"titleText\": \"A new version is available\"", "\"titleText\": \"\""),
            "non-empty `titleText`",
        ),
        (
            replace("\"titleText\": \"A new version is available\"", "\"titleText\": \"   \\n \""),
            "non-empty `titleText`",
        ),
        (
            replace("\"titleText\": \"A new version is available\"", "\"titleText\": 7"),
            "string `titleText`",
        ),
        (
            replace("\"titleText\": \"A new version is available\",", ""),
            "`titleText`",
        ),
        (
            replace("\"hintText\": \"Reload when you are ready. Nothing changes until you do.\"", "\"hintText\": \"\""),
            "non-empty `hintText`",
        ),
        (
            replace("\"hintText\": \"Reload when you are ready. Nothing changes until you do.\"", "\"hintText\": false"),
            "string `hintText`",
        ),
        (
            replace("\"hintText\": \"Reload when you are ready. Nothing changes until you do.\",", ""),
            "`hintText`",
        ),
        (
            replace("\"streamingHintText\": null", "\"streamingHintText\": \"\""),
            "`streamingHintText` must be a non-empty string or null",
        ),
        (
            replace("\"streamingHintText\": null", "\"streamingHintText\": 1"),
            "string or null",
        ),
        (replace("\"streamingHintText\": null,", ""), "string or null"),
        (replace("\"seat\": 48", "\"seat\": 39"), "40..=160"),
        (replace("\"seat\": 48", "\"seat\": 161"), "40..=160"),
        (replace("\"seat\": 48", "\"seat\": 0"), "40..=160"),
        (replace("\"seat\": 48", "\"seat\": -48"), "40..=160"),
        (replace("\"seat\": 48", "\"seat\": 48.5"), "40..=160"),
        (replace("\"seat\": 48", "\"seat\": \"48\""), "40..=160"),
        (replace("\"seat\": 48", "\"seat\": null"), "40..=160"),
        (replace("\"seat\": 48", "\"seat\": true"), "40..=160"),
        (
            replace("\"seat\": 48", "\"seat\": 48, \"sessionID\": \"ses_1\""),
            "exactly titleText, hintText, streamingHintText and seat",
        ),
        (
            replace("\"seat\": 48", "\"seat\": 48, \"credential\": \"secret\""),
            "exactly titleText, hintText, streamingHintText and seat",
        ),
        (
            replace("\"seat\": 48", "\"seat\": 48, \"streaming\": true"),
            "exactly titleText, hintText, streamingHintText and seat",
        ),
        (
            replace(
                "\"streamingHintText\": null,\n        \"seat\": 48",
                "\"streamingHintText\": null",
            ),
            "40..=160",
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
        for streaming in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            if streaming {
                props.streaming_hint_text = Some(STREAMING_HINT.to_owned());
                props.seat = STREAMING_SEAT;
            }
            let mut rt = runtime(props, dark);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> = rune_json::parse_owned(&raw)
                .expect("a11y_json is valid")
                .into_array()
                .expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
            assert!(!raw.contains(TITLE), "the host sr-only mirror is the sole accessible text");

            let root = elem(&rt, "update-notice-canvas");
            let title = elem(&rt, "update-notice-title");
            let hint = elem(&rt, "update-notice-hint");
            assert_eq!(root.test_id.as_deref(), Some("update-notice-canvas"));
            assert_eq!(root.label, None);
            assert_eq!(title.test_id.as_deref(), Some("update-notice-title"));
            assert_eq!(title.text.as_deref(), Some(TITLE));
            assert_eq!(hint.test_id.as_deref(), Some("update-notice-hint"));
            assert_eq!(hint.text.as_deref(), Some(HINT));
            assert!(title.wrap && hint.wrap, "localized lines wrap inside the canvas");
            if streaming {
                let stream = elem(&rt, "update-notice-streaming-hint");
                assert_eq!(stream.test_id.as_deref(), Some("update-notice-streaming-hint"));
                assert_eq!(stream.text.as_deref(), Some(STREAMING_HINT));
                assert!(stream.wrap);
            } else {
                assert!(
                    rt.elements()
                        .iter()
                        .all(|el| el.key.as_deref() != Some("update-notice-streaming-hint")),
                    "no streaming line when the host passes null"
                );
            }

            for _ in 0..3 {
                rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                rt.frame(DT);
            }
            assert!(
                rt.elements().iter().all(|el| !el.focusable && !el.focused),
                "no interactive nodes or tab stops (dark={dark}, streaming={streaming})"
            );
        }
    }
}

#[test]
fn clear_color_is_opaque_and_text_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let fill = accent_fill(&t);
        let border = accent_border(&t);
        let title_ink = t.text_primary();
        let hint_ink = t.text_secondary();
        assert_eq!(fill.a, 1.0, "composited accent tint is opaque (dark={dark})");
        assert_eq!(border.a, 1.0, "composited accent border is opaque (dark={dark})");
        assert_eq!(title_ink.a, 1.0, "title ink is opaque (dark={dark})");
        assert_eq!(hint_ink.a, 1.0, "hint ink is opaque (dark={dark})");
        assert!(
            t.contrast(title_ink, fill) >= MIN_TEXT_CONTRAST,
            "title AA on tint in dark={dark}: {:.2}",
            t.contrast(title_ink, fill)
        );
        assert!(
            t.contrast(hint_ink, fill) >= MIN_TEXT_CONTRAST,
            "hint AA on tint in dark={dark}: {:.2}",
            t.contrast(hint_ink, fill)
        );

        for (seat, streaming) in [
            (FINE_SEAT, false),
            (COARSE_SEAT, false),
            (STREAMING_SEAT, true),
            (MIN_SEAT, false),
            (MAX_SEAT, true),
        ] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            if streaming {
                props.streaming_hint_text = Some(STREAMING_HINT.to_owned());
            }
            let rt = runtime(props, dark);
            let context = format!("dark={dark}, seat={seat}, streaming={streaming}");
            let root = elem(&rt, "update-notice-canvas");
            assert_eq!(root.fill, fill, "root fill ({context})");
            assert_eq!(root.border_color, Some(border), "border ({context})");
            assert_eq!(elem(&rt, "update-notice-title").text_color, Some(title_ink), "title ink ({context})");
            assert_eq!(elem(&rt, "update-notice-hint").text_color, Some(hint_ink), "hint ink ({context})");
            if streaming {
                assert_eq!(
                    elem(&rt, "update-notice-streaming-hint").text_color,
                    Some(hint_ink),
                    "streaming ink ({context})"
                );
            }
            assert_opaque_clear(&rt, fill, &context);
            // Assert AA against the real canvas clear colour, not only the token.
            let background = clear_as_color(&rt);
            assert!(
                t.contrast(title_ink, background) >= MIN_TEXT_CONTRAST,
                "title on real clear colour ({context}): {:.2}",
                t.contrast(title_ink, background)
            );
            assert!(
                t.contrast(hint_ink, background) >= MIN_TEXT_CONTRAST,
                "hint on real clear colour ({context}): {:.2}",
                t.contrast(hint_ink, background)
            );
        }
    }
}

#[test]
fn exact_host_seats_fit_two_or_three_lines_without_overflow() {
    for dark in [false, true] {
        for (seat, streaming) in [
            (FINE_SEAT, false),
            (COARSE_SEAT, false),
            (STREAMING_SEAT, true),
        ] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            if streaming {
                props.streaming_hint_text = Some(STREAMING_HINT.to_owned());
            }
            let rt = runtime(props, dark);

            assert_eq!(
                elem(&rt, "update-notice-canvas").rect,
                [0.0, 0.0, WIDTH, seat as f32]
            );
            let title = elem(&rt, "update-notice-title");
            let hint = elem(&rt, "update-notice-hint");
            assert!(title.rect[3] > 0.0 && hint.rect[3] > 0.0, "both lines have a size");
            assert!(
                title.rect[1] + title.rect[3] <= hint.rect[1] + 0.5,
                "title sits above the hint (seat={seat})"
            );
            if streaming {
                let stream = elem(&rt, "update-notice-streaming-hint");
                assert!(
                    hint.rect[1] + hint.rect[3] <= stream.rect[1] + 0.5,
                    "hint sits above the streaming line (seat={seat})"
                );
            }
            for element in rt.elements() {
                assert!(element.rect[0] >= 0.0, "{} starts inside", element.key.unwrap_or_default());
                assert!(
                    element.rect[0] + element.rect[2] <= WIDTH,
                    "{} fits 390pt width (dark={dark}, seat={seat})",
                    element.key.unwrap_or_default()
                );
                assert!(
                    element.rect[1] + element.rect[3] <= seat as f32,
                    "{} fits the {seat}pt seat (dark={dark})",
                    element.key.unwrap_or_default()
                );
            }
            assert_eq!(rt.scroll_max_f64("update-notice-canvas"), None);
        }
    }
}

#[test]
fn typography_matches_the_react_notice_lines() {
    let mut props = parse_props(&props_json()).unwrap();
    props.streaming_hint_text = Some(STREAMING_HINT.to_owned());
    props.seat = STREAMING_SEAT;
    let rt = runtime(props, true);
    let style = |key: &str| elem(&rt, key).text_style.clone().expect("text style");
    let title = style("update-notice-title");
    assert_eq!((title.size, title.weight), (14.0, 500.0));
    let hint = style("update-notice-hint");
    assert_eq!((hint.size, hint.weight), (12.0, 400.0));
    let stream = style("update-notice-streaming-hint");
    assert_eq!((stream.size, stream.weight), (12.0, 400.0));
}

#[test]
fn real_german_copy_fits_its_host_computed_seat_at_390pt() {
    // The host gives the text block its own full-width row below `sm` and
    // computes the seat from the wrapped line counts (34 title / 48 hint
    // columns; 20/16 pt lines + 2 pt gaps + 4 pt py + 2 pt border + 4 pt
    // slack). Real de strings: title 31 chars = 1 line, hint 57 = 2 lines,
    // streaming hint 70 = 2 lines -> 64 pt, or 98 pt while streaming.
    let de_title = "Eine neue Version ist verfügbar";
    let de_hint = "Lade neu, wenn du bereit bist. Vorher ändert sich nichts.";
    let de_streaming = "Warte, bis die aktuelle Antwort abgeschlossen ist, bevor du neu lädst.";
    for dark in [false, true] {
        for (seat, streaming) in [(64, false), (98, true)] {
            let mut props = parse_props(&props_json()).unwrap();
            props.title_text = de_title.to_owned();
            props.hint_text = de_hint.to_owned();
            props.streaming_hint_text = streaming.then(|| de_streaming.to_owned());
            props.seat = seat;
            let rt = runtime(props, dark);
            for element in rt.elements() {
                assert!(
                    element.rect[1] + element.rect[3] <= seat as f32,
                    "{} fits the {seat}pt seat (dark={dark}, streaming={streaming})",
                    element.key.unwrap_or_default()
                );
            }
        }
    }
}

#[test]
fn long_localized_lines_wrap_without_horizontal_overflow_in_390pt() {
    for dark in [false, true] {
        for seat in [FINE_SEAT, COARSE_SEAT, STREAMING_SEAT] {
            let mut props = parse_props(&props_json()).unwrap();
            props.title_text = "Eine neue Version ist verfügbar ".repeat(8);
            props.hint_text = "Lade neu, wenn du bereit bist. ".repeat(12);
            props.streaming_hint_text = Some("Warte, bis die aktuelle Antwort abgeschlossen ist. ".repeat(12));
            props.seat = seat;
            let rt = runtime(props, dark);

            for key in [
                "update-notice-title",
                "update-notice-hint",
                "update-notice-streaming-hint",
            ] {
                let line = elem(&rt, key);
                assert!(line.wrap, "{key} wraps (dark={dark}, seat={seat})");
                let text_size = line.text_size.expect("laid-out text size");
                assert!(
                    text_size[0] <= line.rect[2] + 0.5,
                    "{key} wraps inside its width (dark={dark}, seat={seat}): {text_size:?}, {:?}",
                    line.rect
                );
            }
            // Long copy wraps without horizontal overflow; the explicit seat
            // caps the canvas (the host's sr-only mirror keeps the full text).
            for element in rt.elements() {
                assert!(
                    element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
                    "{} stays inside 390pt (dark={dark}, seat={seat})",
                    element.key.unwrap_or_default()
                );
            }
            assert_eq!(rt.clear_color()[3], 1.0, "opaque clear with long copy");
        }
    }
}
