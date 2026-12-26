//! Headless tests for the `openchat-dictation-consent-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest `.modal-box` copy column: 320 px viewport × daisyUI 91.6667% −
/// 48 pt daisyUI `padding: 1.5rem` (`.modal` has `padding: 0`).
const NARROW_WIDTH: f32 = 245.0;
/// 390 px viewport with the same daisyUI modal box sizing.
const PHONE_WIDTH: f32 = 310.0;
/// `formatBytes(STT_MODEL_TOTAL_BYTES)` for 134,978,761 bytes.
const SIZE: &str = "129 MB";
const TITLE_EN: &str = "Download the speech model?";
const TITLE_DE: &str = "Sprachmodell herunterladen?";

fn body_en(size: &str) -> String {
    format!("The {size} model runs only on this device. Audio never leaves it.")
}

fn body_de(size: &str) -> String {
    format!("Das {size} große Modell läuft nur auf diesem Gerät. Audio verlässt es nie.")
}

fn props_json() -> String {
    r#"{
        "titleText": "Download the speech model?",
        "bodyText": "The 129 MB model runs only on this device. Audio never leaves it.",
        "seat": 218
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<DictationConsentCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: DictationConsentCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<DictationConsentCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(DictationConsentCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: DictationConsentCopyProps, dark: bool) -> Runtime<DictationConsentCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<DictationConsentCopyState>,
    expected: Color,
    context: &str,
) {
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

fn assert_inside_seat(
    rt: &Runtime<DictationConsentCopyState>,
    width: f32,
    seat: i32,
    context: &str,
) {
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(
            element.rect[0] >= -0.01 && element.rect[0] + element.rect[2] <= width + 0.01,
            "{key} has no horizontal overflow inside {width}pt ({context})"
        );
        assert!(
            element.rect[1] >= -0.01 && element.rect[1] + element.rect[3] <= seat as f32 + 0.01,
            "{key} fits the {seat}pt seat ({context}): {:?}",
            element.rect
        );
    }
}

#[test]
fn parse_props_requires_exact_title_text_and_seat() {
    let base = props_json();
    let body = body_en(SIZE);
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, DictationConsentCopyProps {
        title_text: TITLE_EN.to_owned(),
        body_text: body.clone(),
        seat: 218,
    });

    let replace = |from: &str, to: &str| base.replace(from, to);
    let title_quoted = format!("\"{TITLE_EN}\"");
    let body_quoted = format!("\"{body}\"");
    assert_eq!(
        parse_props(&replace(&title_quoted, &format!("\"{TITLE_DE}\"")))
            .unwrap()
            .title_text,
        TITLE_DE
    );
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{}\"", body_de(SIZE))))
            .unwrap()
            .body_text,
        body_de(SIZE)
    );
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{long}\"")))
            .unwrap()
            .body_text,
        long
    );
    for seat in [MIN_SEAT, 116, 218, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 218", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `titleText`"),
        (replace(&title_quoted, "\"\""), "non-empty `titleText`"),
        (replace(&title_quoted, "\"   \""), "non-empty `titleText`"),
        (replace(&title_quoted, "7"), "string `titleText`"),
        (replace("\"titleText\": \"Download the speech model?\",", ""), "string `titleText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\"  \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "3"), "string `bodyText`"),
        (replace(&body_quoted, "null"), "string `bodyText`"),
        (replace("\"bodyText\": \"The 129 MB model runs only on this device. Audio never leaves it.\",", ""), "string `bodyText`"),
        (replace("\"seat\": 218", "\"seat\": 85"), "86..=320"),
        (replace("\"seat\": 218", "\"seat\": 321"), "86..=320"),
        (replace("\"seat\": 218", "\"seat\": 0"), "86..=320"),
        (replace("\"seat\": 218", "\"seat\": -218"), "86..=320"),
        (replace("\"seat\": 218", "\"seat\": 218.5"), "86..=320"),
        (replace("\"seat\": 218", "\"seat\": \"218\""), "86..=320"),
        (replace("\"seat\": 218", "\"seat\": null"), "86..=320"),
        (replace("\"seat\": 218", "\"seat\": true"), "86..=320"),
        (replace("\"seat\": 218", "\"seat\": 218, \"id\": \"dictation-consent\""), "exactly titleText, bodyText and seat"),
        (replace("\"seat\": 218", "\"seat\": 218, \"bytes\": 134978761"), "exactly titleText, bodyText and seat"),
        (replace("\"seat\": 218", "\"seat\": 218, \"onClick\": \"chooseLocal\""), "exactly titleText, bodyText and seat"),
        (base.replace(",\n        \"seat\": 218", ""), "86..=320"),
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
    for dark in [false, true] {
        let props = parse_props(&props_json()).unwrap();
        let mut rt = runtime(props, dark);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> =
            rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert!(!raw.contains(TITLE_EN) && !raw.contains(&body_en(SIZE)),
            "the host h3 and p own the accessible text");
        let tree = rt.accessibility_json();
        assert!(
            !tree.to_string().contains("dictation-consent-copy"),
            "a11y tree must not contain the island: {tree}"
        );
        assert_eq!(elem(&rt, "dictation-consent-copy").label, None);
        assert_eq!(
            elem(&rt, "dictation-consent-copy").test_id.as_deref(),
            Some("dictation-consent-copy")
        );
        assert_eq!(
            elem(&rt, "dictation-consent-copy-title").text.as_deref(),
            Some(TITLE_EN)
        );
        assert_eq!(
            elem(&rt, "dictation-consent-copy-body").text.as_deref(),
            Some(body_en(SIZE).as_str())
        );

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "consent dialog buttons stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_both_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let ink = t.text_primary();
        assert_eq!(background, t.bg_app());
        assert_eq!(background.a, 1.0);
        assert_eq!(ink.a, 1.0);
        assert!(t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
            "title/body AA (dark={dark}): {:.2}", t.contrast(ink, background));

        for seat in [MIN_SEAT, 116, 218, MAX_SEAT] {
            let props = DictationConsentCopyProps {
                title_text: TITLE_EN.to_owned(),
                body_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            let root = elem(&rt, "dictation-consent-copy");
            assert_eq!(root.fill, background, "root fill in dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(root.radius, 0.0, "no island corner repaint");
            assert_eq!(elem(&rt, "dictation-consent-copy-title").text_color, Some(ink));
            assert_eq!(elem(&rt, "dictation-consent-copy-body").text_color, Some(ink));
            assert_opaque_clear(&rt, background, &format!("dark={dark}, seat={seat}"));
        }
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!(demo.title_text, TITLE_EN);
        assert_eq!(demo.body_text, body_en(SIZE));
        assert_eq!(host_seat(&demo.title_text, &demo.body_text), Some(demo.seat));
        assert_eq!(demo.seat, 218);
    }
}

#[test]
fn host_seat_formula_matches_real_en_and_de_copy_and_formatted_size() {
    let en = body_en(SIZE);
    let de = body_de(SIZE);
    let empty = ("x", "", MIN_SEAT);
    for (title, body, expected) in [(TITLE_EN, en.as_str(), 218), (TITLE_DE, de.as_str(), 218), empty] {
        assert_eq!(host_seat(title, body), Some(expected),
            "seat for {title:?} / {} chars", body.chars().count());
        assert!((MIN_SEAT..=MAX_SEAT).contains(&expected));
    }
    // Hand-computed conservative line counts from the actual interpolated
    // `{size}` string: 245 / 16 = 15.3 pt/col for the 18 px title,
    // 245 / 15 = 16.3 pt/col for the 16 px body.
    assert_eq!(TITLE_EN.chars().count().div_ceil(TITLE_COLUMNS), 2);
    assert_eq!(TITLE_DE.chars().count().div_ceil(TITLE_COLUMNS), 2);
    assert_eq!(en.chars().count().div_ceil(BODY_COLUMNS), 5);
    assert_eq!(de.chars().count().div_ceil(BODY_COLUMNS), 5);
    assert_eq!(28 * 2 + 32 + 26 * 5, 218);
    // The seat follows the host-formatted size string, not hardcoded lengths.
    for size in ["1 KB", "9 MB", "129 MB", "99999 MB"] {
        let title_lines = TITLE_EN.chars().count().div_ceil(TITLE_COLUMNS);
        let body_lines = body_en(size).chars().count().div_ceil(BODY_COLUMNS);
        assert_eq!(host_seat(TITLE_EN, &body_en(size)),
            Some((28 * title_lines + 32 + 26 * body_lines.max(1)) as i32));
        let de_lines = body_de(size).chars().count().div_ceil(BODY_COLUMNS);
        assert_eq!(host_seat(TITLE_DE, &body_de(size)),
            Some((28 * 2 + 32 + 26 * de_lines.max(1)) as i32));
    }
    // One title line + py-4 + one body line = the 86 pt minimum seat.
    assert_eq!(host_seat("x", "x"), Some(MIN_SEAT));
    assert_eq!(host_seat("", ""), Some(MIN_SEAT));
    // Exact 320 pt cap boundary (one title line + 10 body lines) and the next line.
    assert_eq!(host_seat(&"x".repeat(TITLE_COLUMNS), &"x".repeat(BODY_COLUMNS * 10)), Some(MAX_SEAT));
    assert_eq!(host_seat(&"x".repeat(TITLE_COLUMNS), &"x".repeat(BODY_COLUMNS * 11)), None);
    assert_eq!(host_seat(TITLE_EN, &"x".repeat(BODY_COLUMNS * 8)), Some(296));
    assert_eq!(host_seat(TITLE_EN, &"x".repeat(BODY_COLUMNS * 9)), None);
    assert_eq!(host_seat(TITLE_EN, &"x".repeat(1_000)), None);
}

#[test]
fn host_seat_rejects_long_ascii_cjk_and_emoji_without_clamping() {
    let oversized = ["A", "界", "🙂"].map(|glyph| glyph.repeat(400));
    for title in &oversized {
        assert_eq!(host_seat(title, "x"), None, "oversized title {title:?}");
        let body = format!("The {title} model runs only on this device.");
        assert_eq!(host_seat(TITLE_EN, &body), None, "oversized body {body:?}");
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    let cases = [
        (TITLE_EN, body_en(SIZE), 218),
        (TITLE_DE, body_de(SIZE), 218),
    ];
    for (title, body, seat) in cases {
        let props = DictationConsentCopyProps {
            title_text: title.to_owned(),
            body_text: body.clone(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "dictation-consent-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let heading = elem(&rt, "dictation-consent-copy-title");
            let body_box = elem(&rt, "dictation-consent-copy-body-box");
            let desc = elem(&rt, "dictation-consent-copy-body");
            assert_eq!(heading.text.as_deref(), Some(title));
            assert_eq!(desc.text.as_deref(), Some(body.as_str()));
            assert_eq!(
                heading.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            assert_eq!(
                desc.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            assert_eq!(heading.text_color, Some(t.text_primary()));
            assert_eq!(desc.text_color, Some(t.text_primary()));
            // Top-aligned: the h3 starts at y=0; the p's py-4 box follows
            // immediately, with 16 pt padding above and below the body text.
            assert_eq!(heading.rect[1], 0.0, "title top-aligned (dark={dark}, {title})");
            assert_eq!(body_box.rect[0], 0.0);
            assert_eq!(body_box.rect[2], NARROW_WIDTH);
            assert_eq!(body_box.rect[1], heading.rect[3], "body box follows title with no gap");
            assert_eq!(body_box.inset, [0.0, BODY_PAD, 0.0, BODY_PAD], "body py-4");
            assert_eq!(desc.rect[1], body_box.rect[1] + BODY_PAD,
                "body text starts after py-4 top padding");
            assert!(!heading.truncate && !heading.text_cut, "no clipped title lines");
            assert!(!desc.truncate && !desc.text_cut,
                "no clipped body lines at {NARROW_WIDTH}pt (dark={dark}): {body}");
            let title_size = heading.text_size.expect("laid-out title size");
            let body_size = desc.text_size.expect("laid-out body size");
            assert!(title_size[1] <= heading.rect[3] + 1.0,
                "every wrapped title line fits its box: {title_size:?} vs {:?}", heading.rect);
            assert!(body_size[1] <= desc.rect[3] + 1.0,
                "every wrapped body line fits its box: {body_size:?} vs {:?}", desc.rect);
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow copy {title}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("dictation-consent-copy"), None, "no scroll viewport");
            assert_eq!(rt.scroll_max_f64("dictation-consent-copy-body"), None);
            assert_opaque_clear(&rt, fill(&t), &format!("narrow copy {title}, dark={dark}"));

            // The same seat also fits the 390 px viewport (310 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let desc = elem(&wide, "dictation-consent-copy-body");
            assert!(!desc.truncate && !desc.text_cut, "no clipped lines at 390 px");
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px copy {title}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("dictation-consent-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    let body = body_en(SIZE);
    let escaped_title = "Download it's ready & safe?";
    let escaped_body = "The model's 129 MB & audio never leave this device.";
    for (title, body, seat) in [
        (TITLE_EN, body.as_str(), 218),
        (TITLE_DE, body_de(SIZE).as_str(), 218),
        (escaped_title, escaped_body, host_seat(escaped_title, escaped_body).unwrap()),
    ] {
        let props = DictationConsentCopyProps {
            title_text: title.to_owned(),
            body_text: body.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let mut rt = runtime(props.clone(), dark);
            rt.page_mode();
            rt.frame(0.0);
            let nodes = rt.export_nodes();
            assert!(!nodes.is_empty());
            for node in &nodes {
                assert!(
                    node.attrs.contains("aria-hidden=\"true\""),
                    "mirror node {} must be aria-hidden: {}",
                    node.path,
                    node.attrs
                );
            }
            let title_node = nodes.iter()
                .find(|node| node.path.ends_with("dictation-consent-copy-title"))
                .expect("title node in the web mirror");
            let body_node = nodes.iter()
                .find(|node| node.path.ends_with("dictation-consent-copy-body"))
                .expect("body node in the web mirror");
            // The web mirror HTML-escapes text (`'` → `&#39;`, `&` → `&amp;`).
            let escaped = |s: &str| s.replace('&', "&amp;").replace('\'', "&#39;");
            assert!(title_node.inner.contains(escaped(title).as_str()),
                "mirror title: {}", title_node.inner);
            assert!(body_node.inner.contains(escaped(body).as_str()),
                "mirror body: {}", body_node.inner);
            assert!(title_node.attrs.contains("aria-hidden=\"true\""));
            assert!(body_node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Minimal copy (one title line + py-4 + one body line = the 86 pt minimum
    // seat) so EVERY seat in the sweep can fit its content.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 116, 218, MAX_SEAT] {
            let props = DictationConsentCopyProps {
                title_text: "x".to_owned(),
                body_text: "y".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "dictation-consent-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
