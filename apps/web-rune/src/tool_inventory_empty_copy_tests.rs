//! Headless tests for the `openchat-tool-inventory-empty-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest tools-panel column: 320 px viewport − 32 pt `AppsPage` `px-4` −
/// 2 pt `ServerRow` `border` − 24 pt `ServerRow` `px-3`.
const NARROW_WIDTH: f32 = 262.0;
/// 390 px viewport with the same 32 + 2 + 24 pt horizontal insets.
const PHONE_WIDTH: f32 = 332.0;

const EMPTY_EN: &str = "No tools are available for this server.";
const EMPTY_DE: &str = "Für diesen Server sind keine Werkzeuge verfügbar.";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "emptyText": "No tools are available for this server.",
    "seat": 60
}"#
    .to_owned()
}

fn elem(rt: &Runtime<ToolInventoryEmptyCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: ToolInventoryEmptyCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<ToolInventoryEmptyCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ToolInventoryEmptyCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(
    props: ToolInventoryEmptyCopyProps,
    dark: bool,
) -> Runtime<ToolInventoryEmptyCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<ToolInventoryEmptyCopyState>,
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
    rt: &Runtime<ToolInventoryEmptyCopyState>,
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
    assert_eq!(text_in(en, key("apps.tools.empty")), EMPTY_EN);
    assert_eq!(text_in(de, key("apps.tools.empty")), EMPTY_DE);
}

#[test]
fn parse_props_enforces_strict_two_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, ToolInventoryEmptyCopyProps {
        empty_text: EMPTY_EN.to_owned(),
        seat: 60,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (20, 160));
    assert_eq!(EMPTY_COLUMNS, 18);
    assert_eq!(EMPTY_LINE, 20);

    let replace = |from: &str, to: &str| base.replace(from, to);
    let empty_quoted = format!("\"{EMPTY_EN}\"");
    let empty_field = format!("\"emptyText\": {empty_quoted},");

    // Host-resolved German string and its exact seat cross the boundary unchanged.
    let de = replace(&empty_quoted, &format!("\"{EMPTY_DE}\""));
    let de = parse_props(&de).unwrap();
    assert_eq!((de.empty_text.as_str(), de.seat), (EMPTY_DE, 60));

    for seat in [MIN_SEAT, 40, 60, 100, 140, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 60", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    // Quotes, apostrophes and ampersands in future translations still decode.
    let markup = "A & B's \"empty\" <tag>";
    let json = replace(&empty_quoted, "\"A & B's \\\"empty\\\" <tag>\"");
    assert_eq!(parse_props(&json).unwrap().empty_text, markup);

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `emptyText`"),
        (replace(&empty_quoted, "\"\""), "non-empty `emptyText`"),
        (replace(&empty_quoted, "\"   \""), "non-empty `emptyText`"),
        (replace(&empty_quoted, "7"), "string `emptyText`"),
        (replace(&empty_field, ""), "string `emptyText`"),
        (replace("\"seat\": 60", "\"seat\": 19"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": 161"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": 0"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": -60"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": 60.5"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": \"60\""), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": null"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": true"), "20..=160"),
        (base.replace(",\n    \"seat\": 60", ""), "20..=160"),
        (
            replace("\"seat\": 60", "\"seat\": 60, \"serverName\": \"fs\""),
            "exactly emptyText and seat",
        ),
        (
            replace("\"seat\": 60", "\"seat\": 60, \"toolNames\": [\"read\"]"),
            "exactly emptyText and seat",
        ),
        (
            replace("\"seat\": 60", "\"seat\": 60, \"onRefresh\": true"),
            "exactly emptyText and seat",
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
        assert!(!raw.contains(EMPTY_EN), "the host p owns the accessible text");
        assert!(
            !rt.accessibility_json().to_string().contains("tool-inventory-empty-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "tool-inventory-empty-copy").label, None);
        assert_eq!(
            elem(&rt, "tool-inventory-empty-copy").test_id.as_deref(),
            Some("tool-inventory-empty-copy")
        );
        assert_eq!(
            elem(&rt, "tool-inventory-empty-copy-text").text.as_deref(),
            Some(EMPTY_EN)
        );
        for host_testid in [
            "apps-servers-heading",
            "apps-server",
            "apps-server-owner",
            "apps-tools-toggle",
            "apps-tools-panel",
            "apps-tools-status",
            "apps-tools-review",
            "apps-tools-diff-item",
            "apps-tools-list",
            "apps-tool",
            "apps-tool-rule",
            "apps-tool-run-open",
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
            "host buttons and links stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_muted_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let ink = empty_ink(&t);
        assert_eq!(background, t.bg_surface());
        assert_ne!(background, t.bg_app(), "root fill must match the bg-surface row");
        assert_eq!([background.a, ink.a], [1.0; 2]);
        assert!(
            t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
            "empty ink AA on bg_surface in dark={dark}: {:.3}:1",
            t.contrast(ink, background)
        );
        if t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST {
            assert_ne!(ink, t.text_muted(), "muted ink darkened in dark={dark}");
        } else {
            assert_eq!(ink, t.text_muted(), "raw muted already clears AA in dark={dark}");
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "tool-inventory-empty-copy");
        let copy = elem(&rt, "tool-inventory-empty-copy-text");
        assert_eq!(root.fill, background);
        assert_eq!(root.effective_fill, Some(background));
        assert_eq!(copy.text_color, Some(ink));
        assert_opaque_clear(&rt, background, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        assert_eq!(parse_props(DEMO_PROPS).unwrap(), parse_props(&props_json()).unwrap());
        let demo = demo_state().props;
        assert_eq!(demo.empty_text, EMPTY_EN);
        assert_eq!(host_seat(&demo.empty_text), Some(demo.seat));
        assert_eq!(demo.seat, 60);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from the en/de catalogs at 18 conservative columns:
    // en: 39 / 18 = 3 lines -> 20*3 = 60
    // de: 49 / 18 = 3 lines -> 20*3 = 60
    assert_eq!((EMPTY_EN.chars().count(), EMPTY_DE.chars().count()), (39, 49));
    assert_eq!(EMPTY_EN.chars().count().div_ceil(EMPTY_COLUMNS), 3);
    assert_eq!(EMPTY_DE.chars().count().div_ceil(EMPTY_COLUMNS), 3);
    assert_eq!(host_seat(EMPTY_EN), Some(60));
    assert_eq!(host_seat(EMPTY_DE), Some(60));
    // One line is both the formula minimum and the defensive floor.
    assert_eq!(host_seat("x"), Some(MIN_SEAT));
    assert_eq!(host_seat(""), Some(MIN_SEAT));

    // Cap boundary: 8 lines = 160 pt mounts; 9 lines = 180 pt does not.
    assert_eq!(host_seat(&"x".repeat(EMPTY_COLUMNS * 8)), Some(160));
    assert_eq!(host_seat(&"x".repeat(EMPTY_COLUMNS * 9)), None);
    assert_eq!(host_seat(&"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for (empty, seat) in [(EMPTY_EN, 60), (EMPTY_DE, 60)] {
        let props = ToolInventoryEmptyCopyProps {
            empty_text: empty.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "tool-inventory-empty-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let copy = elem(&rt, "tool-inventory-empty-copy-text");

            assert_eq!(copy.text.as_deref(), Some(empty));
            assert_eq!(
                copy.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((EMPTY_FONT.size, EMPTY_FONT.weight, EMPTY_FONT.line_height))
            );
            assert_eq!(copy.text_color, Some(empty_ink(&t)));
            assert_eq!(copy.rect[0], 0.0, "empty note left-aligned (dark={dark})");
            assert_eq!(copy.rect[1], 0.0, "empty note top-aligned (dark={dark})");
            assert!(!copy.truncate && !copy.text_cut,
                "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}", copy.text);
            let size = copy.text_size.expect("laid-out text size");
            assert!(size[1] <= copy.rect[3] + 1.0,
                "every wrapped line fits its box (dark={dark}): {size:?} vs {:?}", copy.rect);
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow empty note {} chars, dark={dark}", empty.chars().count()));
            assert_eq!(rt.scroll_max_f64("tool-inventory-empty-copy"), None,
                "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t),
                &format!("narrow empty note {} chars, dark={dark}", empty.chars().count()));

            // The same seat also fits a 390 px viewport (332 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let wide_copy = elem(&wide, "tool-inventory-empty-copy-text");
            assert!(!wide_copy.truncate && !wide_copy.text_cut, "no clipped lines at 390 px");
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px empty note {} chars, dark={dark}", empty.chars().count()));
            assert_eq!(wide.scroll_max_f64("tool-inventory-empty-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    let empty = "No & Ada's tools are available.";
    let props = ToolInventoryEmptyCopyProps {
        empty_text: empty.to_owned(),
        seat: host_seat(empty).unwrap(),
    };
    let escaped = empty.replace('&', "&amp;").replace('\'', "&#39;");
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
            .find(|node| node.path.ends_with("tool-inventory-empty-copy-text"))
            .unwrap_or_else(|| panic!("mirror empty note text node"));
        assert!(copy.inner.contains(escaped.as_str()), "mirror empty note: {}", copy.inner);
        assert!(copy.attrs.contains("aria-hidden=\"true\""));
    }
}

#[test]
fn seat_sweep_from_formula_min_stays_within_canvas() {
    // Minimal one-line copy so EVERY seat in the sweep fits; 20 pt is both the
    // formula minimum and the defensive floor.
    let mut seats: Vec<i32> = (MIN_SEAT..=MAX_SEAT).step_by(20).collect();
    seats.extend([MIN_SEAT, 140, MAX_SEAT]);
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        for &seat in &seats {
            let props = ToolInventoryEmptyCopyProps {
                empty_text: "x".to_owned(),
                seat,
            };
            let rt = runtime_at(props, dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "tool-inventory-empty-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32], "seat sweep {seat}, dark={dark}");
            assert!(!elem(&rt, "tool-inventory-empty-copy-text").truncate,
                "short copy fits {seat}pt");
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("seat sweep {seat}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("tool-inventory-empty-copy"), None);
            assert_opaque_clear(&rt, fill(&t), &format!("seat sweep {seat}, dark={dark}"));
        }
    }
}
