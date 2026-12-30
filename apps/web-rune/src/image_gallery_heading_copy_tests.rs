//! Headless tests for the `openchat-image-gallery-heading-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest library column: `max-w-[768px] px-4` at a 320 px viewport.
const NARROW_WIDTH: f32 = 288.0;
/// 390 px viewport with the same 32 pt horizontal inset.
const PHONE_WIDTH: f32 = 358.0;

const HEADING_EN: &str = "Image gallery";
const HEADING_DE: &str = "Bildergalerie";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "headingText": "Image gallery",
    "seat": 20
}"#
    .to_owned()
}

fn elem(rt: &Runtime<ImageGalleryHeadingCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: ImageGalleryHeadingCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<ImageGalleryHeadingCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ImageGalleryHeadingCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(
    props: ImageGalleryHeadingCopyProps,
    dark: bool,
) -> Runtime<ImageGalleryHeadingCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<ImageGalleryHeadingCopyState>,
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
    rt: &Runtime<ImageGalleryHeadingCopyState>,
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
fn fixtures_match_the_shipped_en_de_catalog() {
    let en = locale_index("en");
    let de = locale_index("de");
    assert_eq!(text_in(en, key("artifacts.galleryTitle")), HEADING_EN);
    assert_eq!(text_in(de, key("artifacts.galleryTitle")), HEADING_DE);
}

#[test]
fn parse_props_enforces_strict_two_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, ImageGalleryHeadingCopyProps {
        heading_text: HEADING_EN.to_owned(),
        seat: 20,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (20, 120));
    assert_eq!(HEADING_COLUMNS, 20);
    assert_eq!(HEADING_LINE, 20);

    let replace = |from: &str, to: &str| base.replace(from, to);
    let heading_quoted = format!("\"{HEADING_EN}\"");
    let heading_field = format!("\"headingText\": {heading_quoted},");

    // Host-resolved German string and its exact seat cross the boundary unchanged.
    let de = replace(&heading_quoted, &format!("\"{HEADING_DE}\""));
    let de = parse_props(&de).unwrap();
    assert_eq!((de.heading_text.as_str(), de.seat), (HEADING_DE, 20));

    for seat in [MIN_SEAT, 40, 60, 100, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 20", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    // Quotes, apostrophes and ampersands in future translations still decode.
    let markup = "A & B's \"gallery\" <tag>";
    let json = replace(&heading_quoted, "\"A & B's \\\"gallery\\\" <tag>\"");
    assert_eq!(parse_props(&json).unwrap().heading_text, markup);

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `headingText`"),
        (replace(&heading_quoted, "\"\""), "non-empty `headingText`"),
        (replace(&heading_quoted, "\"   \""), "non-empty `headingText`"),
        (replace(&heading_quoted, "7"), "string `headingText`"),
        (replace(&heading_field, ""), "string `headingText`"),
        (replace("\"seat\": 20", "\"seat\": 19"), "20..=120"),
        (replace("\"seat\": 20", "\"seat\": 121"), "20..=120"),
        (replace("\"seat\": 20", "\"seat\": 0"), "20..=120"),
        (replace("\"seat\": 20", "\"seat\": -20"), "20..=120"),
        (replace("\"seat\": 20", "\"seat\": 20.5"), "20..=120"),
        (replace("\"seat\": 20", "\"seat\": \"20\""), "20..=120"),
        (replace("\"seat\": 20", "\"seat\": null"), "20..=120"),
        (replace("\"seat\": 20", "\"seat\": true"), "20..=120"),
        (base.replace(",\n    \"seat\": 20", ""), "20..=120"),
        (
            replace("\"seat\": 20", "\"seat\": 20, \"artifactID\": \"a\""),
            "exactly headingText and seat",
        ),
        (
            replace("\"seat\": 20", "\"seat\": 20, \"artifactTitle\": \"Chart\""),
            "exactly headingText and seat",
        ),
        (
            replace("\"seat\": 20", "\"seat\": 20, \"signedUrl\": \"https://artifacts.example.test/a\""),
            "exactly headingText and seat",
        ),
        (
            replace("\"seat\": 20", "\"seat\": 20, \"showHeading\": false"),
            "exactly headingText and seat",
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
        assert!(!raw.contains(HEADING_EN), "the host h2 owns the accessible text");
        assert!(
            !rt.accessibility_json().to_string().contains("image-gallery-heading-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "image-gallery-heading-copy").label, None);
        assert_eq!(
            elem(&rt, "image-gallery-heading-copy").test_id.as_deref(),
            Some("image-gallery-heading-copy")
        );
        assert_eq!(
            elem(&rt, "image-gallery-heading-copy-heading").text.as_deref(),
            Some(HEADING_EN)
        );
        for host_testid in [
            "artifact-gallery",
            "artifact-gallery-item",
            "artifact-gallery-image",
            "library-view-all-images",
            "library-status",
            "library-document-item",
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
            "host thumbnail links stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_heading_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let ink = heading_ink(&t);
        assert_eq!(background, t.bg_app());
        assert_eq!(ink, t.text_primary());
        assert_eq!([background.a, ink.a], [1.0; 2]);
        assert!(
            t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
            "heading ink AA on bg_app in dark={dark}: {:.3}:1",
            t.contrast(ink, background)
        );

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "image-gallery-heading-copy");
        let heading = elem(&rt, "image-gallery-heading-copy-heading");
        assert_eq!(root.fill, background);
        assert_eq!(root.effective_fill, Some(background));
        assert_eq!(heading.text_color, Some(ink));
        assert_opaque_clear(&rt, background, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        assert_eq!(parse_props(DEMO_PROPS).unwrap(), parse_props(&props_json()).unwrap());
        let demo = demo_state().props;
        assert_eq!(demo.heading_text, HEADING_EN);
        assert_eq!(host_seat(&demo.heading_text), Some(demo.seat));
        assert_eq!(demo.seat, 20);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from the en/de catalogs at 20 conservative columns:
    // en: 13 / 20 = 1 line -> 20*1 = 20
    // de: 13 / 20 = 1 line -> 20*1 = 20
    assert_eq!((HEADING_EN.chars().count(), HEADING_DE.chars().count()), (13, 13));
    assert_eq!(host_seat(HEADING_EN), Some(20));
    assert_eq!(host_seat(HEADING_DE), Some(20));
    // One line is both the formula minimum and the defensive floor.
    assert_eq!(host_seat("x"), Some(MIN_SEAT));
    assert_eq!(host_seat(""), Some(MIN_SEAT));

    // Cap boundary: 6 lines = 120 pt mounts; 7 lines = 140 pt does not.
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 6)), Some(120));
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 7)), None);
    assert_eq!(host_seat(&"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for heading in [HEADING_EN, HEADING_DE] {
        let props = ImageGalleryHeadingCopyProps {
            heading_text: heading.to_owned(),
            seat: 20,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "image-gallery-heading-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, 20.0]);
            let heading_el = elem(&rt, "image-gallery-heading-copy-heading");

            assert_eq!(heading_el.text.as_deref(), Some(heading));
            assert_eq!(
                heading_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((HEADING_FONT.size, HEADING_FONT.weight, HEADING_FONT.line_height))
            );
            assert_eq!(heading_el.text_color, Some(heading_ink(&t)));
            assert_eq!(heading_el.rect[0], 0.0, "heading left-aligned (dark={dark})");
            assert_eq!(heading_el.rect[1], 0.0, "heading top-aligned (dark={dark})");
            assert!(!heading_el.truncate && !heading_el.text_cut,
                "no clipped lines at {NARROW_WIDTH}pt (dark={dark})");
            let size = heading_el.text_size.expect("laid-out text size");
            assert!(size[1] <= heading_el.rect[3] + 1.0,
                "every wrapped line fits its box (dark={dark}): {size:?} vs {:?}", heading_el.rect);
            assert_inside_seat(&rt, NARROW_WIDTH, 20,
                &format!("narrow heading {heading}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("image-gallery-heading-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t),
                &format!("narrow heading {heading}, dark={dark}"));

            // The same seat also fits a 390 px viewport (358 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let wide_heading = elem(&wide, "image-gallery-heading-copy-heading");
            assert!(!wide_heading.truncate && !wide_heading.text_cut, "no clipped lines at 390 px");
            assert_inside_seat(&wide, PHONE_WIDTH, 20,
                &format!("390px heading {heading}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("image-gallery-heading-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    let heading = "Image & Ada's gallery";
    let props = ImageGalleryHeadingCopyProps {
        heading_text: heading.to_owned(),
        seat: host_seat(heading).unwrap(),
    };
    let escaped = heading.replace('&', "&amp;").replace('\'', "&#39;");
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
        let copy = nodes.iter()
            .find(|node| node.path.ends_with("image-gallery-heading-copy-heading"))
            .unwrap_or_else(|| panic!("mirror heading node"));
        assert!(copy.inner.contains(escaped.as_str()), "mirror heading: {}", copy.inner);
        assert!(copy.attrs.contains("aria-hidden=\"true\""));
    }
}

#[test]
fn seat_sweep_from_formula_min_stays_within_canvas() {
    // Minimal one-line copy so EVERY seat in the sweep fits; 20 pt is both the
    // formula minimum and the defensive floor.
    let mut seats: Vec<i32> = (MIN_SEAT..=MAX_SEAT).step_by(HEADING_LINE as usize).collect();
    seats.extend([MIN_SEAT, 100, MAX_SEAT]);
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        for &seat in &seats {
            let props = ImageGalleryHeadingCopyProps {
                heading_text: "x".to_owned(),
                seat,
            };
            let rt = runtime_at(props, dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "image-gallery-heading-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32], "seat sweep {seat}, dark={dark}");
            assert!(!elem(&rt, "image-gallery-heading-copy-heading").truncate,
                "short copy fits {seat}pt");
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("seat sweep {seat}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("image-gallery-heading-copy"), None);
            assert_opaque_clear(&rt, fill(&t), &format!("seat sweep {seat}, dark={dark}"));
        }
    }
}
