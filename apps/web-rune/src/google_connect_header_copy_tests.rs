//! Headless tests for the `openchat-google-connect-header-copy` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest copy column: 320 px viewport − 32 pt `AppsPage` `px-4` −
/// 2 pt section border − 24 pt section `px-3`.
const NARROW_WIDTH: f32 = 262.0;
/// 390 px viewport with the same insets, padding and border.
const PHONE_WIDTH: f32 = 332.0;

const TITLE_EN: &str = "Google";
const TITLE_DE: &str = "Google";
const DESCRIPTION_EN: &str =
    "Connect your Google account so the agent can work with Gmail and Calendar.";
const DESCRIPTION_DE: &str =
    "Verbinde dein Google-Konto, damit der Agent mit Gmail und Kalender arbeiten kann.";

/// Exact compact JSON the React host produces via `JSON.stringify(props)`.
fn props_json() -> String {
    r#"{"titleText":"Google","descriptionText":"Connect your Google account so the agent can work with Gmail and Calendar.","seat":128}"#
        .to_owned()
}

fn elem(rt: &Runtime<GoogleConnectHeaderCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: GoogleConnectHeaderCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<GoogleConnectHeaderCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(GoogleConnectHeaderCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: GoogleConnectHeaderCopyProps, dark: bool) -> Runtime<GoogleConnectHeaderCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<GoogleConnectHeaderCopyState>,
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
    rt: &Runtime<GoogleConnectHeaderCopyState>,
    width: f32,
    seat: i32,
    context: &str,
) {
    for element in rt.elements() {
        let r = element.rect;
        assert!(
            r[0] >= -0.01
                && r[0] + r[2] <= width + 0.01
                && r[1] >= -0.01
                && r[1] + r[3] <= seat as f32 + 0.01,
            "{} overflows {width}x{seat}pt ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
    }
}

#[test]
fn parse_props_enforces_strict_three_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, GoogleConnectHeaderCopyProps {
        title_text: TITLE_EN.to_owned(),
        description_text: DESCRIPTION_EN.to_owned(),
        seat: 128,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (48, 220));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let title_quoted = format!("\"{TITLE_EN}\"");
    let description_quoted = format!("\"{DESCRIPTION_EN}\"");
    let title_field = format!("\"titleText\":{title_quoted},");
    let description_field = format!("\"descriptionText\":{description_quoted},");

    // Host-resolved German strings cross the boundary unchanged.
    let de = replace(&description_quoted, &format!("\"{DESCRIPTION_DE}\""));
    let de = parse_props(&de).unwrap();
    assert_eq!(de.title_text, TITLE_DE);
    assert_eq!(de.description_text, DESCRIPTION_DE);
    assert_eq!(de.seat, 128);

    for seat in [MIN_SEAT, 88, 128, 208, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\":128", &format!("\"seat\":{seat}")))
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
        (replace(&title_field, ""), "string `titleText`"),
        (replace(&description_quoted, "\"\""), "non-empty `descriptionText`"),
        (replace(&description_quoted, "\"  \""), "non-empty `descriptionText`"),
        (replace(&description_quoted, "null"), "string `descriptionText`"),
        (replace(&description_field, ""), "string `descriptionText`"),
        (replace("\"seat\":128", "\"seat\":47"), "48..=220"),
        (replace("\"seat\":128", "\"seat\":221"), "48..=220"),
        (replace("\"seat\":128", "\"seat\":0"), "48..=220"),
        (replace("\"seat\":128", "\"seat\":-128"), "48..=220"),
        (replace("\"seat\":128", "\"seat\":128.5"), "48..=220"),
        (replace("\"seat\":128", "\"seat\":\"128\""), "48..=220"),
        (replace("\"seat\":128", "\"seat\":null"), "48..=220"),
        (replace("\"seat\":128", "\"seat\":true"), "48..=220"),
        (replace(",\"seat\":128", ""), "48..=220"),
        (
            replace("\"seat\":128", "\"seat\":128,\"id\":\"apps-google-heading\""),
            "exactly titleText, descriptionText and seat",
        ),
        (
            replace("\"seat\":128", "\"seat\":128,\"loginUrl\":\"https://accounts.google.com\""),
            "exactly titleText, descriptionText and seat",
        ),
        (
            replace("\"seat\":128", "\"seat\":128,\"account\":\"owner@gmail.example\""),
            "exactly titleText, descriptionText and seat",
        ),
        (
            replace("\"seat\":128", "\"seat\":128,\"scopes\":[\"gmail.modify\"]"),
            "exactly titleText, descriptionText and seat",
        ),
        (
            replace("\"seat\":128", "\"seat\":128,\"token\":\"secret\""),
            "exactly titleText, descriptionText and seat",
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
fn a11y_mirror_is_pruned_and_adds_no_tab_stops() {
    for dark in [false, true] {
        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> =
            rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert!(!raw.contains(TITLE_EN) && !raw.contains(DESCRIPTION_EN),
            "the host h2 and p own the accessible text");
        assert!(
            !rt.accessibility_json().to_string().contains("google-connect-header-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "google-connect-header-copy").label, None);
        assert_eq!(
            elem(&rt, "google-connect-header-copy").test_id.as_deref(),
            Some("google-connect-header-copy")
        );
        assert_eq!(
            elem(&rt, "google-connect-header-copy-title").text.as_deref(),
            Some(TITLE_EN)
        );
        assert_eq!(
            elem(&rt, "google-connect-header-copy-description").text.as_deref(),
            Some(DESCRIPTION_EN)
        );
        for host_testid in [
            "apps-google-card",
            "apps-google-heading",
            "apps-google-connect",
            "apps-google-reconnect",
            "apps-google-disconnect",
        ] {
            assert!(
                rt.elements().iter().all(|el| el.test_id.as_deref() != Some(host_testid)),
                "island must not claim the host testid {host_testid}"
            );
        }

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "connect/disconnect/retry buttons stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_every_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = fill(&t);
        let title = title_ink(&t);
        let description = description_ink(&t);
        assert_eq!(bg, t.bg_surface());
        assert_eq!(title, t.text_primary());
        assert_eq!([bg.a, title.a, description.a], [1.0; 3]);

        assert!(t.contrast(title, bg) >= MIN_TEXT_CONTRAST, "title AA (dark={dark})");
        assert!(
            t.contrast(description, bg) >= MIN_TEXT_CONTRAST,
            "description AA on bg_surface in dark={dark}: {:.2}",
            t.contrast(description, bg)
        );
        if t.contrast(t.text_muted(), bg) < MIN_TEXT_CONTRAST {
            assert_ne!(description, t.text_muted(), "description ink darkened in dark={dark}");
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        assert_eq!(elem(&rt, "google-connect-header-copy").fill, bg);
        assert_eq!(elem(&rt, "google-connect-header-copy").effective_fill, Some(bg));
        assert_eq!(elem(&rt, "google-connect-header-copy-title").text_color, Some(title));
        assert_eq!(
            elem(&rt, "google-connect-header-copy-description").text_color,
            Some(description)
        );
        assert_opaque_clear(&rt, bg, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!(demo.title_text, TITLE_EN);
        assert_eq!(demo.description_text, DESCRIPTION_EN);
        assert_eq!(host_seat(&demo.title_text, &demo.description_text), Some(demo.seat));
        assert_eq!(demo.seat, 128);
    }
}

#[test]
fn host_seat_formula_matches_real_en_and_de_copy() {
    let cases = [
        (TITLE_EN, DESCRIPTION_EN, Some(128)),
        (TITLE_DE, DESCRIPTION_DE, Some(128)),
        ("x", "y", Some(MIN_SEAT)),
    ];
    for (title, description, expected) in cases {
        assert_eq!(
            host_seat(title, description),
            expected,
            "seat for {title:?} / {} chars",
            description.chars().count()
        );
        if let Some(seat) = expected {
            assert!((MIN_SEAT..=MAX_SEAT).contains(&seat));
        }
    }
    // Hand-checked conservative line counts: 20*t + 8 + 20*d.
    assert_eq!(TITLE_EN.chars().count().div_ceil(TITLE_COLUMNS).max(1), 1);
    assert_eq!(TITLE_DE.chars().count().div_ceil(TITLE_COLUMNS).max(1), 1);
    assert_eq!(DESCRIPTION_EN.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1), 5);
    assert_eq!(DESCRIPTION_DE.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1), 5);

    // Cap boundary with a minimal title or description (28 + 20 per line).
    assert_eq!(host_seat("x", &"z".repeat(DESCRIPTION_COLUMNS * 9)), Some(208));
    assert_eq!(host_seat("x", &"z".repeat(DESCRIPTION_COLUMNS * 10)), None);
    assert_eq!(host_seat(&"z".repeat(TITLE_COLUMNS * 9), "y"), Some(208));
    assert_eq!(host_seat(&"z".repeat(TITLE_COLUMNS * 10), "y"), None);
    assert_eq!(host_seat(DESCRIPTION_EN, &"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400), "y"), None);
        assert_eq!(host_seat("x", &glyph.repeat(400)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    let cases = [
        (TITLE_EN, DESCRIPTION_EN, 128),
        (TITLE_DE, DESCRIPTION_DE, 128),
    ];
    for (title, description, seat) in cases {
        let props = GoogleConnectHeaderCopyProps {
            title_text: title.to_owned(),
            description_text: description.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(
                elem(&rt, "google-connect-header-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]
            );
            let title_el = elem(&rt, "google-connect-header-copy-title");
            let desc_el = elem(&rt, "google-connect-header-copy-description");

            assert_eq!(title_el.text.as_deref(), Some(title));
            assert_eq!(desc_el.text.as_deref(), Some(description));
            assert_eq!(
                title_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            assert_eq!(
                desc_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((DESCRIPTION_FONT.size, DESCRIPTION_FONT.weight, DESCRIPTION_FONT.line_height))
            );
            assert_eq!(title_el.text_color, Some(title_ink(&t)));
            assert_eq!(desc_el.text_color, Some(description_ink(&t)));

            // Top- and left-aligned: title starts at y=0 and the description
            // follows by the host `gap-2` (8 pt).
            assert_eq!(title_el.rect[0], 0.0);
            assert_eq!(title_el.rect[1], 0.0, "title top-aligned (dark={dark}, {title})");
            assert_eq!(title_el.rect[2], NARROW_WIDTH);
            assert!(
                (title_el.rect[3] - LINE as f32).abs() < 0.5,
                "single 20 pt title line: {:?}",
                title_el.rect
            );
            assert_eq!(
                desc_el.rect[1],
                title_el.rect[1] + title_el.rect[3] + GAP,
                "description follows the title by gap-2 (dark={dark}, {title})"
            );
            assert_eq!(desc_el.rect[0], 0.0);
            assert_eq!(desc_el.rect[2], NARROW_WIDTH);

            for text_el in [&title_el, &desc_el] {
                assert!(!text_el.truncate && !text_el.text_cut,
                    "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}",
                    text_el.text);
                let size = text_el.text_size.expect("laid-out text size");
                assert!(size[1] <= text_el.rect[3] + 1.0,
                    "every wrapped line fits its box (dark={dark}): {:?} vs {:?}",
                    size, text_el.rect);
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow copy {title}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("google-connect-header-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t), &format!("narrow copy {title}, dark={dark}"));

            // The same seat also fits the 390 px viewport (332 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            for key in ["google-connect-header-copy-title", "google-connect-header-copy-description"] {
                let text_el = elem(&wide, key);
                assert!(!text_el.truncate && !text_el.text_cut, "no clipped lines at 390 px");
            }
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px copy {title}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("google-connect-header-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden() {
    for (title, description, seat) in [
        (TITLE_EN, DESCRIPTION_EN, 128),
        (TITLE_DE, DESCRIPTION_DE, 128),
        ("O'Brien & Co", "A & B's calendar sync", 48),
    ] {
        let props = GoogleConnectHeaderCopyProps {
            title_text: title.to_owned(),
            description_text: description.to_owned(),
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
                .find(|node| node.path.ends_with("google-connect-header-copy-title"))
                .expect("title node in the web mirror");
            let desc_node = nodes.iter()
                .find(|node| node.path.ends_with("google-connect-header-copy-description"))
                .expect("description node in the web mirror");
            // The web mirror HTML-escapes text (`'` → `&#39;`, `&` → `&amp;`).
            let escaped = |s: &str| s.replace('&', "&amp;").replace('\'', "&#39;");
            assert!(title_node.inner.contains(escaped(title).as_str()),
                "mirror title: {}", title_node.inner);
            assert!(desc_node.inner.contains(escaped(description).as_str()),
                "mirror description: {}", desc_node.inner);
            assert!(title_node.attrs.contains("aria-hidden=\"true\""));
            assert!(desc_node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Minimal copy (one title line + one description line = the 48 pt minimum
    // seat) so EVERY seat in the sweep fits its content.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 88, 128, MAX_SEAT] {
            let props = GoogleConnectHeaderCopyProps {
                title_text: "x".to_owned(),
                description_text: "y".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(
                elem(&rt, "google-connect-header-copy").rect,
                [0.0, 0.0, PHONE_WIDTH, seat as f32]
            );
            assert_opaque_clear(
                &rt,
                fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"),
            );
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
