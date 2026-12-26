//! Headless tests for the `openchat-subagent-run-list-heading-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest transcript column: `max-w-[768px] px-4` at a 320 px viewport.
const NARROW_WIDTH: f32 = 288.0;
/// 390 px viewport with the same 32 pt horizontal inset.
const PHONE_WIDTH: f32 = 358.0;

/// Byte-exact mirror of the host-uppercased en/de `chat.subagents.sectionLabel`.
const HEADING_EN: &str = "SUBAGENT RUNS";
const HEADING_DE: &str = "SUBAGENTEN-LÄUFE";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "headingText": "SUBAGENT RUNS",
    "seat": 17
}"#
    .to_owned()
}

fn elem(rt: &Runtime<SubagentRunListHeadingCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: SubagentRunListHeadingCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<SubagentRunListHeadingCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(SubagentRunListHeadingCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(
    props: SubagentRunListHeadingCopyProps,
    dark: bool,
) -> Runtime<SubagentRunListHeadingCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<SubagentRunListHeadingCopyState>,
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
    rt: &Runtime<SubagentRunListHeadingCopyState>,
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
fn fixtures_match_the_shipped_en_de_catalog_uppercased() {
    let en = locale_index("en");
    let de = locale_index("de");
    assert_eq!(text_in(en, key("chat.subagents.sectionLabel")).to_uppercase(), HEADING_EN);
    assert_eq!(text_in(de, key("chat.subagents.sectionLabel")).to_uppercase(), HEADING_DE);
    // German `ä` uppercases to a single `Ä` in both JS and Rust.
    assert_eq!(HEADING_EN.chars().count(), 13);
    assert_eq!(HEADING_DE.chars().count(), 16);
}

#[test]
fn parse_props_enforces_strict_two_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, SubagentRunListHeadingCopyProps {
        heading_text: HEADING_EN.to_owned(),
        seat: 17,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (17, 120));
    assert_eq!(HEADING_COLUMNS, 22);
    assert!(CANVAS_WIDTH / HEADING_COLUMNS as f32 >= HEADING_FONT.size);

    let replace = |from: &str, to: &str| base.replace(from, to);
    let heading_quoted = format!("\"{HEADING_EN}\"");
    let heading_field = format!("\"headingText\": {heading_quoted},");

    // Host-resolved German uppercase string crosses unchanged, with its own seat.
    let de = replace(&heading_quoted, &format!("\"{HEADING_DE}\""))
        .replace("\"seat\": 17", "\"seat\": 34");
    let de = parse_props(&de).unwrap();
    assert_eq!((de.heading_text.as_str(), de.seat), (HEADING_DE, 34));
    assert_eq!(host_seat(HEADING_DE), Some(17));

    for seat in [MIN_SEAT, 34, 51, 68, 85, 102, 119, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 17", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `headingText`"),
        (replace(&heading_quoted, "\"\""), "non-empty `headingText`"),
        (replace(&heading_quoted, "\"   \""), "non-empty `headingText`"),
        (replace(&heading_quoted, "7"), "string `headingText`"),
        (replace(&heading_quoted, "null"), "string `headingText`"),
        (replace(&heading_field, ""), "string `headingText`"),
        (replace("\"seat\": 17", "\"seat\": 16"), "17..=120"),
        (replace("\"seat\": 17", "\"seat\": 121"), "17..=120"),
        (replace("\"seat\": 17", "\"seat\": 0"), "17..=120"),
        (replace("\"seat\": 17", "\"seat\": -17"), "17..=120"),
        (replace("\"seat\": 17", "\"seat\": 17.5"), "17..=120"),
        (replace("\"seat\": 17", "\"seat\": \"17\""), "17..=120"),
        (replace("\"seat\": 17", "\"seat\": true"), "17..=120"),
        (base.replace(",\n    \"seat\": 17", ""), "17..=120"),
        (
            replace("\"seat\": 17", "\"seat\": 17, \"jobId\": \"job_1\""),
            "exactly headingText and seat",
        ),
        (
            replace("\"seat\": 17", "\"seat\": 17, \"sessionID\": \"ses_child\""),
            "exactly headingText and seat",
        ),
        (
            replace("\"seat\": 17", "\"seat\": 17, \"title\": \"Secret task\""),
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
    for (heading, seat) in [(HEADING_EN, 17), (HEADING_DE, 17)] {
        let props = SubagentRunListHeadingCopyProps {
            heading_text: heading.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let mut rt = runtime(props.clone(), dark);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> =
                rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
            assert!(
                !raw.contains(heading),
                "the host h3 owns the accessible heading and aria-labelledby target"
            );
            assert!(
                !rt.accessibility_json().to_string().contains("subagent-run-list-heading-copy"),
                "a11y tree must not contain the island"
            );
            assert_eq!(elem(&rt, "subagent-run-list-heading-copy").label, None);
            assert_eq!(
                elem(&rt, "subagent-run-list-heading-copy").test_id.as_deref(),
                Some("subagent-run-list-heading-copy")
            );
            assert_eq!(
                elem(&rt, "subagent-run-list-heading-copy-heading").text.as_deref(),
                Some(heading)
            );
            for host_testid in [
                "subagent-runs",
                "subagent-run-status",
                "subagent-run-detail",
                "subagent-run-open",
                "subagent-status-trigger",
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
                "no tab stops in the island (dark={dark})"
            );
        }
    }
}

#[test]
fn clear_color_is_opaque_and_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let heading = heading_ink(&t);
        assert_eq!(background, t.bg_app());
        assert_eq!([background.a, heading.a], [1.0; 2]);

        assert!(
            t.contrast(heading, background) >= MIN_TEXT_CONTRAST,
            "heading AA on bg_app in dark={dark}: {:.3}:1",
            t.contrast(heading, background)
        );
        if t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST {
            assert_ne!(heading, t.text_muted(), "muted ink darkened in dark={dark}");
        } else {
            assert_eq!(heading, t.text_muted(), "raw muted already clears AA in dark={dark}");
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        assert_eq!(elem(&rt, "subagent-run-list-heading-copy").fill, background);
        assert_eq!(elem(&rt, "subagent-run-list-heading-copy").effective_fill, Some(background));
        assert_eq!(elem(&rt, "subagent-run-list-heading-copy-heading").text_color, Some(heading));
        assert_opaque_clear(&rt, background, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        assert_eq!(parse_props(DEMO_PROPS).unwrap(), parse_props(&props_json()).unwrap());
        let demo = demo_state().props;
        assert_eq!(demo.heading_text.as_str(), HEADING_EN);
        assert_eq!(host_seat(&demo.heading_text), Some(demo.seat));
        assert_eq!(demo.seat, 17);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from the uppercased en/de catalogs at 22 conservative
    // columns (288 pt / 22 = 13.09 pt/col ≥ full-width 13 px em) and 17 pt/line:
    // en "SUBAGENT RUNS" 13 -> 1 line = 17 pt
    // de "SUBAGENTEN-LÄUFE" 16 -> 1 line = 17 pt
    assert_eq!(host_seat(HEADING_EN), Some(17));
    assert_eq!(host_seat(HEADING_DE), Some(17));
    assert_eq!(HEADING_EN.chars().count().div_ceil(HEADING_COLUMNS).max(1), 1);
    assert_eq!(HEADING_DE.chars().count().div_ceil(HEADING_COLUMNS).max(1), 1);
    assert_eq!(HEADING_LINE, MIN_SEAT);

    // Floor = formula minimum (one line), defensive for empty input too.
    assert_eq!(host_seat("x"), Some(MIN_SEAT));
    assert_eq!(host_seat(""), Some(MIN_SEAT));

    // Cap boundary: 7 lines = 119 pt mounts; 8 lines = 136 pt does not.
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 7)), Some(119));
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 7 + 1)), None);
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 8)), None);
    assert_eq!(host_seat(&"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for heading in [HEADING_EN, HEADING_DE] {
        let seat = host_seat(heading).unwrap();
        let props = SubagentRunListHeadingCopyProps {
            heading_text: heading.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(
                elem(&rt, "subagent-run-list-heading-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]
            );
            let heading_el = elem(&rt, "subagent-run-list-heading-copy-heading");
            assert_eq!(heading_el.text.as_deref(), Some(heading));
            assert_eq!(
                heading_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((HEADING_FONT.size, HEADING_FONT.weight, HEADING_FONT.line_height))
            );
            assert_eq!(heading_el.text_color, Some(heading_ink(&t)));
            assert_eq!(heading_el.rect[0], 0.0, "heading left-aligned (dark={dark})");
            assert_eq!(heading_el.rect[1], 0.0, "heading top-aligned (dark={dark}, {heading})");
            assert_eq!(heading_el.rect[3], HEADING_LINE as f32);
            assert!(
                !heading_el.truncate && !heading_el.text_cut,
                "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}",
                heading_el.text
            );
            let size = heading_el.text_size.expect("laid-out text size");
            assert!(
                size[1] <= heading_el.rect[3] + 1.0,
                "the line fits its 17 pt box (dark={dark}): {size:?} vs {:?}",
                heading_el.rect
            );
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("{heading}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("subagent-run-list-heading-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t), &format!("{heading}, dark={dark}"));

            // The same seat also fits a 390 px viewport (358 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let wide_heading = elem(&wide, "subagent-run-list-heading-copy-heading");
            assert!(!wide_heading.truncate && !wide_heading.text_cut, "no clipping at 390 px");
            assert_inside_seat(&wide, PHONE_WIDTH, seat, &format!("390px {heading}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("subagent-run-list-heading-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    let heading = "AGENT'S RUNS & MORE";
    let props = SubagentRunListHeadingCopyProps {
        heading_text: heading.to_owned(),
        seat: host_seat(heading).unwrap(),
    };
    assert_eq!(props.seat, 17);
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
        for (suffix, expected) in [
            ("subagent-run-list-heading-copy", ""),
            ("subagent-run-list-heading-copy-heading", escaped.as_str()),
        ] {
            let node = nodes.iter()
                .find(|node| node.path.ends_with(suffix))
                .unwrap_or_else(|| panic!("mirror node {suffix}"));
            if !expected.is_empty() {
                assert!(node.inner.contains(expected), "mirror {suffix}: {}", node.inner);
            }
            assert!(node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Minimal one-line copy (17 pt) so EVERY seat in the sweep fits;
    // 17 pt is both the formula minimum and the defensive floor.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 34, 51, 68, 85, 102, 119, MAX_SEAT] {
            let props = SubagentRunListHeadingCopyProps {
                heading_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(
                elem(&rt, "subagent-run-list-heading-copy").rect,
                [0.0, 0.0, PHONE_WIDTH, seat as f32]
            );
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
