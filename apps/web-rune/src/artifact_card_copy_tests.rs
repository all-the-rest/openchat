//! Headless tests for the `openchat-artifact-card-copy` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;

const TITLE_EN: &str = "Interest calculator";
const TITLE_DE: &str = "Zinsrechner für das Quartal";
const KIND_APP: &str = "App";
const KIND_PDF: &str = "PDF";
const META_EN: &str = "2kB · Nov 18, 2026, 1:00 PM";
const META_DE: &str = "12,4 kB · 18.11.2026, 13:00";
/// 27 code points → ceil(27 / 24) = 2 `text-xs` lines → 20 + 8 + 2*17 = 62 pt.
const SEAT_EN_DE: i32 = 62;

fn en_json() -> String {
    r#"{
        "titleText": "Interest calculator",
        "kindText": "App",
        "metaText": "2kB · Nov 18, 2026, 1:00 PM",
        "seat": 62
    }"#
    .to_owned()
}

fn de_json() -> String {
    r#"{
        "titleText": "Zinsrechner für das Quartal",
        "kindText": "PDF",
        "metaText": "12,4 kB · 18.11.2026, 13:00",
        "seat": 62
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<ArtifactCardCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: ArtifactCardCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<ArtifactCardCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ArtifactCardCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: ArtifactCardCopyProps, dark: bool) -> Runtime<ArtifactCardCopyState> {
    runtime_at(props, dark, NARROW_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<ArtifactCardCopyState>,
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
    rt: &Runtime<ArtifactCardCopyState>,
    width: f32,
    seat: i32,
    context: &str,
) {
    for element in rt.elements() {
        let r = element.rect;
        assert!(
            r[0] >= -0.1 && r[0] + r[2] <= width + 0.5,
            "{} has no horizontal overflow inside {width}pt ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
        assert!(
            r[1] >= -0.1 && r[1] + r[3] <= seat as f32 + 0.5,
            "{} fits the {seat}pt seat ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
    }
}

#[test]
fn parse_props_enforces_strict_four_field_contract() {
    let base = en_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, ArtifactCardCopyProps {
        title_text: TITLE_EN.to_owned(),
        kind_text: KIND_APP.to_owned(),
        meta_text: META_EN.to_owned(),
        seat: SEAT_EN_DE,
    });

    let de = parse_props(&de_json()).unwrap();
    assert_eq!(de.title_text, TITLE_DE);
    assert_eq!(de.kind_text, KIND_PDF);
    assert_eq!(de.meta_text, META_DE);
    assert_eq!(de.seat, SEAT_EN_DE);
    assert_eq!(host_seat(&de), SEAT_EN_DE);

    // Arbitrary-length user artifact titles (and empty ones) are legal; the
    // 20 pt first row is single-line truncated, so they never grow the seat.
    let long = "X".repeat(4_000);
    let replaced = base.replace(&format!("\"{TITLE_EN}\""), &format!("\"{long}\""));
    assert_eq!(parse_props(&replaced).unwrap().title_text, long);
    assert_eq!(parse_props(&base.replace(&format!("\"{TITLE_EN}\""), "\"\"")).unwrap().title_text, "");

    let replace = |from: &str, to: &str| base.replace(from, to);
    for seat in [MIN_SEAT, 45, 62, 198, MAX_SEAT] {
        assert_eq!(parse_props(&replace("\"seat\": 62", &format!("\"seat\": {seat}"))).unwrap().seat, seat);
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `titleText`"),
        (replace("\"titleText\": \"Interest calculator\",", ""), "string `titleText`"),
        (replace(&format!("\"{TITLE_EN}\""), "7"), "string `titleText`"),
        (replace("\"kindText\": \"App\",", ""), "string `kindText`"),
        (replace(&format!("\"{KIND_APP}\""), "\" \""), "non-empty `kindText`"),
        (replace(&format!("\"{KIND_APP}\""), "null"), "string `kindText`"),
        (replace("\"metaText\": \"2kB · Nov 18, 2026, 1:00 PM\",", ""), "string `metaText`"),
        (replace(&format!("\"{META_EN}\""), "\"\""), "non-empty `metaText`"),
        (replace(&format!("\"{META_EN}\""), "true"), "string `metaText`"),
        (replace("\"seat\": 62", "\"seat\": 44"), "45..=200"),
        (replace("\"seat\": 62", "\"seat\": 201"), "45..=200"),
        (replace("\"seat\": 62", "\"seat\": 62.5"), "45..=200"),
        (replace("\"seat\": 62", "\"seat\": \"62\""), "45..=200"),
        (replace("\"seat\": 62", "\"seat\": null"), "45..=200"),
        (replace("\"seat\": 62", "\"seat\": 62, \"url\": \"https://artifacts.example/a/1\""), "exactly"),
        (replace("\"seat\": 62", "\"seat\": 62, \"id\": \"a\""), "exactly"),
        (base.replace(",\n        \"seat\": 62", ""), "45..=200"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(
            err.contains(expected),
            "error `{err}` should mention `{expected}` for `{json}`"
        );
    }
}

#[test]
fn host_seat_formula_matches_real_en_de_and_long_meta() {
    let en = parse_props(&en_json()).unwrap();
    // 27 chars / 24 columns = 2 lines → 20 (row) + 8 (gap-2) + 2*17 = 62 pt.
    assert_eq!(host_seat(&en), 62);
    assert_eq!(en.seat, 62);

    let de = parse_props(&de_json()).unwrap();
    assert_eq!(host_seat(&de), 62);
    assert_eq!(de.seat, 62);

    let mut short = en.clone();
    short.meta_text = "2 kB".into();
    assert_eq!(host_seat(&short), MIN_SEAT);

    // 10 lines of 24 code points = 240 chars → 20 + 8 + 10*17 = 198 pt.
    let mut capped_floor = en.clone();
    capped_floor.meta_text = "W".repeat(240);
    assert_eq!(host_seat(&capped_floor), 198);

    // Above the 200 pt cap the host does not mount the island at all; Rust
    // still bounds any parsed props to MAX_SEAT.
    let mut above = en;
    above.meta_text = "W".repeat(241);
    assert_eq!(host_seat(&above), MAX_SEAT);
}

#[test]
fn a11y_mirror_is_pruned_and_adds_no_tab_stops() {
    for dark in [false, true] {
        let props = parse_props(&de_json()).unwrap();
        let mut rt = runtime(props, dark);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> =
            rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert!(!raw.contains(TITLE_DE), "the host spans own the accessible text");
        let tree = rt.accessibility_json();
        assert!(
            !tree.to_string().contains("artifact-card-copy"),
            "a11y tree must not contain the island: {tree}"
        );
        assert_eq!(elem(&rt, "artifact-card-copy").label, None);
        assert_eq!(
            elem(&rt, "artifact-card-copy").test_id.as_deref(),
            Some("artifact-card-copy")
        );
        assert_eq!(elem(&rt, "artifact-card-copy-title").text.as_deref(), Some(TITLE_DE));
        assert_eq!(
            elem(&rt, "artifact-card-copy-kind").test_id.as_deref(),
            Some("artifact-card-copy-kind")
        );
        assert!(rt.elements().iter().all(|el| el.test_id.as_deref() != Some("artifact-card-kind")),
            "island must not claim the host's artifact-card-kind testid");

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "Open/Download buttons stay host-side (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_all_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let muted = muted_ink(&t);
        let badge = badge_fill(&t);
        let border = badge_border(&t);

        assert_eq!(background, t.bg_surface());
        for ink in [t.text_primary(), badge_ink(&t), muted] {
            assert_eq!(ink.a, 1.0);
            assert!(
                t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
                "ink {ink:?} on {background:?} (dark={dark}): {:.2}",
                t.contrast(ink, background)
            );
        }
        assert_eq!([background.a, badge.a, border.a], [1.0; 3]);

        let props = parse_props(&de_json()).unwrap();
        let rt = runtime(props, dark);
        assert_eq!(elem(&rt, "artifact-card-copy").fill, background);
        assert_eq!(elem(&rt, "artifact-card-copy").effective_fill, Some(background));
        assert_eq!(elem(&rt, "artifact-card-copy-title").text_color, Some(t.text_primary()));
        assert_eq!(elem(&rt, "artifact-card-copy-kind").fill, badge);
        assert_eq!(
            elem(&rt, "artifact-card-copy-kind").effective_fill,
            Some(badge)
        );
        assert_eq!(elem(&rt, "artifact-card-copy-kind-text").text_color, Some(badge_ink(&t)));
        assert_eq!(elem(&rt, "artifact-card-copy-meta").text_color, Some(muted));
        assert_opaque_clear(&rt, background, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!(demo.seat, host_seat(&demo));
        assert_eq!(demo.seat, 62);
    }
}

#[test]
fn narrow_and_wide_columns_fit_real_en_de_copy_with_reserved_badge_width() {
    for raw in [en_json(), de_json()] {
        let props = parse_props(&raw).unwrap();
        let seat = props.seat;
        assert_eq!(seat, host_seat(&props));
        for dark in [false, true] {
            for width in [NARROW_WIDTH, WIDE_WIDTH] {
                let rt = runtime_at(props.clone(), dark, width);
                let context = format!("width={width} dark={dark}");
                assert_eq!(elem(&rt, "artifact-card-copy").rect, [0.0, 0.0, width, seat as f32]);
                assert_eq!(
                    elem(&rt, "artifact-card-copy-header").rect,
                    [0.0, 0.0, width, FIRST_ROW as f32]
                );
                let title = elem(&rt, "artifact-card-copy-title");
                let badge = elem(&rt, "artifact-card-copy-kind");
                let meta = elem(&rt, "artifact-card-copy-meta");
                assert_eq!(title.text.as_deref(), Some(props.title_text.as_str()));
                assert_eq!(
                    elem(&rt, "artifact-card-copy-kind-text").text.as_deref(),
                    Some(props.kind_text.as_str())
                );
                assert_eq!(meta.text.as_deref(), Some(props.meta_text.as_str()));
                assert_eq!(title.rect[0], 0.0, "title starts at the left edge");
                assert_eq!(title.rect[1], 0.0, "title starts at the top edge (no center_y)");
                assert!(title.truncate, "title ellipsizes on one line");
                assert_eq!(badge.rect[3], BADGE_HEIGHT);
                assert!(
                    title.rect[1] + title.rect[3] <= FIRST_ROW as f32 + 0.5,
                    "title stays on the single 20 pt line ({context}): {:?}",
                    title.rect
                );
                assert!(
                    title.rect[0] + title.rect[2] + HEADER_GAP <= badge.rect[0] + 0.5,
                    "badge reserves its width beside the title ({context}): title={:?} badge={:?}",
                    title.rect,
                    badge.rect
                );
                assert!(
                    badge.rect[0] + badge.rect[2] <= width + 0.5,
                    "badge stays inside the column ({context}): {:?}",
                    badge.rect
                );
                assert_eq!(meta.rect[1], (FIRST_ROW + GAP as i32) as f32, "gap-2 below the title row");
                assert_eq!(
                    title.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                    Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
                );
                assert_eq!(
                    elem(&rt, "artifact-card-copy-kind-text").text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                    Some((BADGE_FONT.size, BADGE_FONT.weight, BADGE_FONT.line_height))
                );
                assert_eq!(
                    meta.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                    Some((META_FONT.size, META_FONT.weight, META_FONT.line_height))
                );
                for element in rt.elements() {
                    assert!(
                        element.text_size.map(|size| size[1] <= element.rect[3] + 1.0).unwrap_or(true),
                        "wrapped/clipped text fits its box: {} {:?} vs {:?}",
                        element.key.unwrap_or_default(),
                        element.text_size,
                        element.rect
                    );
                }
                assert_inside_seat(&rt, width, seat, &context);
                assert_eq!(rt.scroll_max_f64("artifact-card-copy"), None, "no scroll viewport");
                assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &context);
            }
        }
    }
}

#[test]
fn long_user_title_ellipsizes_beside_badge_without_growing_the_seat() {
    let mut props = parse_props(&en_json()).unwrap();
    props.title_text = "Quarterly infrastructure and deployment review notes for the whole platform".into();
    props.seat = host_seat(&props);
    assert_eq!(props.seat, SEAT_EN_DE);
    for dark in [false, true] {
        let rt = runtime(props.clone(), dark);
        let title = elem(&rt, "artifact-card-copy-title");
        let badge = elem(&rt, "artifact-card-copy-kind");
        assert!(title.truncate && title.text_cut, "long title is ellipsized ({dark})");
        assert!(
            title.rect[0] + title.rect[2] + HEADER_GAP <= badge.rect[0] + 0.5,
            "badge stays beside an ellipsized title: title={:?} badge={:?}",
            title.rect,
            badge.rect
        );
        assert_inside_seat(&rt, NARROW_WIDTH, props.seat, &format!("long title dark={dark}"));
        assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("long title dark={dark}"));
    }
    // A single 4 000-character unbroken user title stays horizontally bounded
    // by the truncated title slot even in the wide viewer.
    props.title_text = "X".repeat(4_000);
    assert_eq!(host_seat(&props), SEAT_EN_DE);
    for width in [NARROW_WIDTH, WIDE_WIDTH] {
        let rt = runtime_at(props.clone(), true, width);
        assert!(elem(&rt, "artifact-card-copy-title").text_cut);
        assert_inside_seat(&rt, width, props.seat, &format!("extreme title width={width}"));
    }
}

#[test]
fn seat_bounds_hold_both_themes_at_extremes() {
    let base = parse_props(&en_json()).unwrap();
    for dark in [false, true] {
        for seat in [MIN_SEAT, 62, 198, MAX_SEAT] {
            let mut props = base.clone();
            props.seat = seat;
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "artifact-card-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("seat={seat}, dark={dark}"));
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden() {
    let props = parse_props(&de_json()).unwrap();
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
    }
}
