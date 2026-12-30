//! Headless tests for the `openchat-add-server-created-copy` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest copy column: 320 px viewport − 32 pt fixed inset `p-4` sides −
/// 32 pt card `p-4` − 2 pt card `border-subtle`.
const NARROW_WIDTH: f32 = 254.0;
/// 390 px viewport with the same insets, padding and border.
const PHONE_WIDTH: f32 = 324.0;

const BODY_EN_ACTIVE: &str = "Server added.";
const BODY_EN_DISABLED: &str = "Server added. It starts disabled until it connects.";
const BODY_DE_ACTIVE: &str = "Server hinzugefügt.";
const BODY_DE_DISABLED: &str = "Server hinzugefügt. Er bleibt deaktiviert, bis er sich verbindet.";

fn props_json() -> String {
    r#"{
    "bodyText": "Server added. It starts disabled until it connects.",
    "seat": 60
}"#
    .to_owned()
}

fn elem(rt: &Runtime<AddServerCreatedCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: AddServerCreatedCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<AddServerCreatedCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(AddServerCreatedCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: AddServerCreatedCopyProps, dark: bool) -> Runtime<AddServerCreatedCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<AddServerCreatedCopyState>,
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
    rt: &Runtime<AddServerCreatedCopyState>,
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
fn parse_props_enforces_strict_two_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, AddServerCreatedCopyProps {
        body_text: BODY_EN_DISABLED.to_owned(),
        seat: 60,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (20, 160));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let body_quoted = format!("\"{BODY_EN_DISABLED}\"");
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{BODY_EN_ACTIVE}\"")))
            .unwrap()
            .body_text,
        BODY_EN_ACTIVE
    );
    // German fixtures replace BOTH the localized body and the exact seat.
    let de_active = replace(&body_quoted, &format!("\"{BODY_DE_ACTIVE}\""))
        .replace("\"seat\": 60", "\"seat\": 40");
    assert_eq!(parse_props(&de_active).unwrap(), AddServerCreatedCopyProps {
        body_text: BODY_DE_ACTIVE.to_owned(),
        seat: 40,
    });
    let de_disabled = replace(&body_quoted, &format!("\"{BODY_DE_DISABLED}\""))
        .replace("\"seat\": 60", "\"seat\": 80");
    assert_eq!(parse_props(&de_disabled).unwrap(), AddServerCreatedCopyProps {
        body_text: BODY_DE_DISABLED.to_owned(),
        seat: 80,
    });
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{long}\"")))
            .unwrap()
            .body_text,
        long
    );

    for seat in [MIN_SEAT, 40, 60, 80, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 60", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `bodyText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\"   \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "7"), "string `bodyText`"),
        (replace(&body_quoted, "null"), "string `bodyText`"),
        (replace("\"bodyText\": \"Server added. It starts disabled until it connects.\",", ""), "string `bodyText`"),
        (replace("\"seat\": 60", "\"seat\": 19"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": 161"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": 0"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": -20"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": 60.5"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": \"60\""), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": null"), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": true"), "20..=160"),
        (base.replace(",\n    \"seat\": 60", ""), "20..=160"),
        (replace("\"seat\": 60", "\"seat\": 60, \"name\": \"docs-mcp\""), "exactly bodyText and seat"),
        (replace("\"seat\": 60", "\"seat\": 60, \"status\": \"disabled\""), "exactly bodyText and seat"),
        (replace("\"seat\": 60", "\"seat\": 60, \"onClose\": \"close\""), "exactly bodyText and seat"),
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
        assert!(
            !raw.contains(BODY_EN_ACTIVE) && !raw.contains(BODY_EN_DISABLED),
            "the host p owns the accessible text"
        );
        assert!(
            !rt.accessibility_json().to_string().contains("add-server-created-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "add-server-created-copy").label, None);
        assert_eq!(
            elem(&rt, "add-server-created-copy").test_id.as_deref(),
            Some("add-server-created-copy")
        );
        assert_eq!(
            elem(&rt, "add-server-created-copy-body").text.as_deref(),
            Some(BODY_EN_DISABLED)
        );
        for host_testid in [
            "apps-add-test-ready",
            "apps-add-tool",
            "apps-add-test",
            "apps-add-done",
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
            "heading focus and controls stay host-owned (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_body_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = fill(&t);
        let body = body_ink(&t);
        assert_eq!(bg, t.bg_elevated());
        assert_eq!(body, t.text_secondary());
        assert_eq!([bg.a, body.a], [1.0; 2]);
        assert!(
            t.contrast(body, bg) >= MIN_TEXT_CONTRAST,
            "body AA on bg_elevated (dark={dark}): {:.3}:1",
            t.contrast(body, bg)
        );
        for seat in [MIN_SEAT, 40, 60, 80, MAX_SEAT] {
            let rt = runtime(
                AddServerCreatedCopyProps {
                    body_text: BODY_EN_ACTIVE.to_owned(),
                    seat,
                },
                dark,
            );
            let root = elem(&rt, "add-server-created-copy");
            assert_eq!(root.fill, bg, "root fill dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(bg));
            assert_eq!(elem(&rt, "add-server-created-copy-body").text_color, Some(body));
            assert_opaque_clear(&rt, bg, &format!("dark={dark}, seat={seat}"));
        }
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!(demo.body_text, BODY_EN_DISABLED);
        assert_eq!(host_seat(&demo.body_text), Some(demo.seat));
        assert_eq!(demo.seat, 60);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from the real en/de catalog strings with 18 conservative
    // code-point columns at 20 pt per text-sm line in the 254 pt column:
    // en active 13→1 = 20; en disabled 51→3 = 60;
    // de active 19→2 = 40; de disabled 65→4 = 80.
    let cases = [
        (BODY_EN_ACTIVE, 1, 20),
        (BODY_EN_DISABLED, 3, 60),
        (BODY_DE_ACTIVE, 2, 40),
        (BODY_DE_DISABLED, 4, 80),
    ];
    for (body, lines, expected) in cases {
        assert_eq!(body.chars().count().div_ceil(BODY_COLUMNS).max(1), lines);
        assert_eq!(host_seat(body), Some(expected), "{body}");
    }
    assert_eq!(BODY_EN_ACTIVE.chars().count(), 13);
    assert_eq!(BODY_EN_DISABLED.chars().count(), 51);
    assert_eq!(BODY_DE_ACTIVE.chars().count(), 19);
    assert_eq!(BODY_DE_DISABLED.chars().count(), 65);
    assert_eq!(host_seat("x"), Some(MIN_SEAT));
    assert_eq!(host_seat(""), Some(MIN_SEAT));
    // 8 lines = 160 pt cap; 9 lines = 180 pt > 160 pt cap.
    assert_eq!(host_seat(&"x".repeat(BODY_COLUMNS * 8)), Some(MAX_SEAT));
    assert_eq!(host_seat(&"x".repeat(BODY_COLUMNS * 9)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400)), None, "oversized {glyph:?}");
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for (body, seat) in [
        (BODY_EN_ACTIVE, 20),
        (BODY_EN_DISABLED, 60),
        (BODY_DE_ACTIVE, 40),
        (BODY_DE_DISABLED, 80),
    ] {
        let props = AddServerCreatedCopyProps {
            body_text: body.to_owned(),
            seat,
        };
        assert_eq!(host_seat(body), Some(seat));
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "add-server-created-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let b = elem(&rt, "add-server-created-copy-body");
            assert_eq!(b.text.as_deref(), Some(body));
            assert_eq!(
                b.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            assert_eq!(b.text_color, Some(body_ink(&t)));
            assert_eq!(b.rect[1], 0.0, "body top-aligned (dark={dark}, {body})");
            assert!(!b.truncate && !b.text_cut, "no clipped lines in {body} (dark={dark})");
            let size = b.text_size.expect("laid-out text size");
            assert!(
                size[1] <= b.rect[1] + b.rect[3] + 1.0,
                "wrapped lines fit the box (dark={dark}): {size:?} vs {:?}",
                b.rect
            );
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("{body}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("add-server-created-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t), &format!("{body}, dark={dark}"));

            // The same seat also fits the 390 px viewport (324 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let wide_body = elem(&wide, "add-server-created-copy-body");
            assert!(!wide_body.truncate && !wide_body.text_cut, "no clipped lines at 390 px");
            assert_inside_seat(&wide, PHONE_WIDTH, seat, &format!("390px {body}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("add-server-created-copy"), None);
        }
    }
}

#[test]
fn web_mirror_paints_body_a11y_hidden_and_escapes_text() {
    let body = "Server added — O'Brien & Co stays disabled.";
    let seat = host_seat(body).expect("fixture fits the capped canvas");
    let props = AddServerCreatedCopyProps {
        body_text: body.to_owned(),
        seat,
    };
    let escaped = body.replace('&', "&amp;").replace('\'', "&#39;");
    for dark in [false, true] {
        let mut rt = runtime(props.clone(), dark);
        rt.page_mode();
        rt.frame(0.0);
        let nodes = rt.export_nodes();
        for suffix in ["add-server-created-copy", "add-server-created-copy-body"] {
            let node = nodes.iter().find(|node| node.path.ends_with(suffix))
                .unwrap_or_else(|| panic!("{suffix} node in the web mirror"));
            assert!(node.attrs.contains("aria-hidden=\"true\""), "mirror {suffix}: {}", node.attrs);
            if suffix == "add-server-created-copy-body" {
                assert!(node.inner.contains(escaped.as_str()), "mirror {suffix}: {}", node.inner);
            }
        }
    }
}

#[test]
fn seat_bounds_hold_in_both_themes() {
    // Minimal copy (one 20 pt text-sm line) so EVERY seat in the sweep fits.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 40, 60, 80, MAX_SEAT] {
            let rt = runtime(
                AddServerCreatedCopyProps {
                    body_text: "x".to_owned(),
                    seat,
                },
                dark,
            );
            assert_eq!(elem(&rt, "add-server-created-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
