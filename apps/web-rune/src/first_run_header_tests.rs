//! Headless tests for the `openchat-first-run-header` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest in-shell header text column: 320 px viewport − 32 pt
/// `ps/pe-[max(1rem,...)]` from `ChatComposerDock`/`LandingPage` − 40 pt `p-5`
/// from the `FirstRunCard` section.
const NARROW_WIDTH: f32 = 248.0;
/// 390 px viewport minus 32 pt page padding minus 40 pt card padding.
const PHONE_WIDTH: f32 = 318.0;
const TITLE_EN: &str = "Connect a provider";
const TITLE_DE: &str = "Provider verbinden";
const BODY_EN: &str = "No model is available yet. Connect a provider to start chatting.";
const BODY_DE: &str = "Es ist noch kein Modell verfügbar. Verbinde einen Provider, um zu chatten.";

fn props_json() -> String {
    r#"{
        "titleText": "Connect a provider",
        "bodyText": "No model is available yet. Connect a provider to start chatting.",
        "seat": 92
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<FirstRunHeaderState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: FirstRunHeaderProps,
    dark: bool,
    width: f32,
) -> Runtime<FirstRunHeaderState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(FirstRunHeaderState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: FirstRunHeaderProps, dark: bool) -> Runtime<FirstRunHeaderState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<FirstRunHeaderState>, expected: Color, context: &str) {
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
    rt: &Runtime<FirstRunHeaderState>,
    width: f32,
    seat: i32,
    context: &str,
) {
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(
            element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= width,
            "{key} has no horizontal overflow inside {width}pt ({context})"
        );
        assert!(
            element.rect[1] >= 0.0 && element.rect[1] + element.rect[3] <= seat as f32,
            "{key} fits the {seat}pt seat ({context}): {:?}",
            element.rect
        );
    }
}

#[test]
fn parse_props_requires_exact_title_text_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, FirstRunHeaderProps {
        title_text: TITLE_EN.to_owned(),
        body_text: BODY_EN.to_owned(),
        seat: 92,
    });

    let replace = |from: &str, to: &str| base.replace(from, to);
    let title_quoted = format!("\"{TITLE_EN}\"");
    let body_quoted = format!("\"{BODY_EN}\"");
    assert_eq!(
        parse_props(&replace(&title_quoted, &format!("\"{TITLE_DE}\"")))
            .unwrap()
            .title_text,
        TITLE_DE
    );
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{BODY_DE}\"")))
            .unwrap()
            .body_text,
        BODY_DE
    );
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{long}\"")))
            .unwrap()
            .body_text,
        long
    );
    for seat in [MIN_SEAT, 92, 112, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 92", &format!("\"seat\": {seat}")))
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
        (replace("\"titleText\": \"Connect a provider\",", ""), "string `titleText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\"  \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "3"), "string `bodyText`"),
        (replace("\"bodyText\": \"No model is available yet. Connect a provider to start chatting.\",", ""), "string `bodyText`"),
        (replace("\"seat\": 92", "\"seat\": 51"), "52..=320"),
        (replace("\"seat\": 92", "\"seat\": 321"), "52..=320"),
        (replace("\"seat\": 92", "\"seat\": 0"), "52..=320"),
        (replace("\"seat\": 92", "\"seat\": -92"), "52..=320"),
        (replace("\"seat\": 92", "\"seat\": 92.5"), "52..=320"),
        (replace("\"seat\": 92", "\"seat\": \"92\""), "52..=320"),
        (replace("\"seat\": 92", "\"seat\": null"), "52..=320"),
        (replace("\"seat\": 92", "\"seat\": true"), "52..=320"),
        (replace("\"seat\": 92", "\"seat\": 92, \"id\": \"first-run-title\""), "exactly titleText, bodyText and seat"),
        (replace("\"seat\": 92", "\"seat\": 92, \"credential\": \"secret\""), "exactly titleText, bodyText and seat"),
        (replace("\"seat\": 92", "\"seat\": 92, \"onClick\": \"verify\""), "exactly titleText, bodyText and seat"),
        (base.replace(",\n        \"seat\": 92", ""), "52..=320"),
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
        assert!(!raw.contains(TITLE_EN) && !raw.contains(BODY_EN),
            "the host h2 and p own the accessible text");
        let tree = rt.accessibility_json();
        assert!(
            !tree.to_string().contains("first-run-header"),
            "a11y tree must not contain the island: {tree}"
        );
        assert_eq!(elem(&rt, "first-run-header").label, None);
        assert_eq!(elem(&rt, "first-run-header").test_id.as_deref(), Some("first-run-header"));
        assert_eq!(elem(&rt, "first-run-header-title").text.as_deref(), Some(TITLE_EN));
        assert_eq!(elem(&rt, "first-run-header-body").text.as_deref(), Some(BODY_EN));

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "catalogue/form focus stays with the host (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_both_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let title_ink = t.text_primary();
        let body = t.text_secondary();
        assert_eq!(background.a, 1.0);
        assert_eq!(title_ink.a, 1.0);
        assert_eq!(body.a, 1.0);
        assert!(t.contrast(title_ink, background) >= MIN_TEXT_CONTRAST,
            "title AA (dark={dark}): {:.2}", t.contrast(title_ink, background));
        assert!(t.contrast(body, background) >= MIN_TEXT_CONTRAST,
            "body AA (dark={dark}): {:.2}", t.contrast(body, background));

        for seat in [MIN_SEAT, 92, 112, MAX_SEAT] {
            let props = FirstRunHeaderProps {
                title_text: TITLE_EN.to_owned(),
                body_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            let root = elem(&rt, "first-run-header");
            assert_eq!(root.fill, background, "root fill in dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(elem(&rt, "first-run-header-title").text_color, Some(title_ink));
            assert_eq!(elem(&rt, "first-run-header-body").text_color, Some(body));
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
        assert_eq!(demo.body_text, BODY_EN);
        assert_eq!(host_seat(&demo.title_text, &demo.body_text), demo.seat);
        assert_eq!(demo.seat, 92);
    }
}

#[test]
fn host_seat_formula_matches_real_en_and_de_copy() {
    let short = (TITLE_EN, BODY_EN, 92);
    let short_de = (TITLE_DE, BODY_DE, 92);
    let empty = ("x", "", MIN_SEAT);
    let repeated = "x".repeat(4_000);
    let long = (TITLE_EN, repeated.as_str(), MAX_SEAT);
    for (title, body, expected) in [short, short_de, empty, long] {
        assert_eq!(host_seat(title, body), expected,
            "seat for {title:?} / {} chars", body.chars().count());
        assert!((MIN_SEAT..=MAX_SEAT).contains(&expected));
    }
    // Both real titles stay on one line at 22 conservative columns, and both
    // real bodies need three lines at 25 conservative columns:
    // 28 + 4 + 3*20 = 92 pt.
    assert_eq!((TITLE_EN.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS, 1);
    assert_eq!((TITLE_DE.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS, 1);
    assert_eq!((BODY_EN.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS, 3);
    assert_eq!((BODY_DE.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS, 3);
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    // At 320 px the header text column is 248 pt. Both locales' real copy
    // must fit their formula seat with no clipped lines, no scrolling and
    // top-left alignment (no vertical centering from `center_y()`).
    for (title, body) in [(TITLE_EN, BODY_EN), (TITLE_DE, BODY_DE)] {
        let seat = host_seat(title, body);
        let props = FirstRunHeaderProps {
            title_text: title.to_owned(),
            body_text: body.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "first-run-header").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let heading = elem(&rt, "first-run-header-title");
            let desc = elem(&rt, "first-run-header-body");
            assert_eq!(heading.text.as_deref(), Some(title));
            assert_eq!(desc.text.as_deref(), Some(body));
            assert_eq!(
                heading.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            assert_eq!(
                desc.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            assert_eq!(heading.text_color, Some(Tokens::resolve(dark).text_primary()));
            assert_eq!(desc.text_color, Some(Tokens::resolve(dark).text_secondary()));
            // Top-aligned: the title starts at y=0 and the description right
            // after the 28 pt title plus the 4 pt `mt-1` gap.
            assert_eq!(heading.rect[1], 0.0, "title top-aligned (dark={dark}, {title})");
            assert!(heading.rect[3] <= TITLE_FONT.line_height + 1.0,
                "title stays on one {}pt line at {NARROW_WIDTH}pt: {:?}", TITLE_FONT.line_height, heading.rect);
            assert_eq!(desc.rect[1], heading.rect[3] + GAP,
                "description follows the title by mt-1 (dark={dark}, {title})");
            assert!(!desc.truncate && !desc.text_cut,
                "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {title}");
            let body_size = desc.text_size.expect("laid-out body size");
            assert!(body_size[1] <= desc.rect[3] + 1.0,
                "every wrapped body line fits its box (dark={dark}): {:?} vs {:?}",
                body_size, desc.rect);
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("real copy {title}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("first-run-header"), None, "no scroll viewport");
            assert_eq!(rt.scroll_max_f64("first-run-header-body"), None);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("real copy {title}, dark={dark}"));

            // The same seat also fits the 390 px viewport (318 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let desc = elem(&wide, "first-run-header-body");
            assert!(!desc.truncate && !desc.text_cut, "no clipped lines at 390 px");
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px real copy {title}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("first-run-header"), None);
        }
    }
}

#[test]
fn web_mirror_paints_both_lines_a11y_hidden() {
    for (title, body) in [(TITLE_EN, BODY_EN), (TITLE_DE, BODY_DE)] {
        let props = FirstRunHeaderProps {
            title_text: title.to_owned(),
            body_text: body.to_owned(),
            seat: host_seat(title, body),
        };
        for dark in [false, true] {
            let mut rt = runtime(props.clone(), dark);
            rt.page_mode();
            rt.frame(0.0);
            let title_node = rt.export_nodes().into_iter()
                .find(|node| node.path.ends_with("first-run-header-title"))
                .expect("title node in the web mirror");
            let body_node = rt.export_nodes().into_iter()
                .find(|node| node.path.ends_with("first-run-header-body"))
                .expect("body node in the web mirror");
            assert!(title_node.inner.contains(title), "mirror title: {}", title_node.inner);
            assert!(body_node.inner.contains(body), "mirror body: {}", body_node.inner);
            assert!(title_node.attrs.contains("aria-hidden=\"true\""));
            assert!(body_node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Minimal copy (one title line + one body line = the 52 pt minimum seat)
    // so EVERY seat in the sweep can fit its content.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 92, 112, MAX_SEAT] {
            let props = FirstRunHeaderProps {
                title_text: TITLE_EN.to_owned(),
                body_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "first-run-header").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
