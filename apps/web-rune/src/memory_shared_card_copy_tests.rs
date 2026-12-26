//! Headless tests for the `openchat-memory-shared-card-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest overlay width: the `md` 768 px three-column grid gives
/// (736 − 2·12 gap) / 3 = 237.33 pt per card, minus 2 pt `border-subtle` and
/// 24 pt `p-3` = 211.33 pt text column (narrower than the 332 pt single-column
/// phone overlay at 390 px).
const NARROW_WIDTH: f32 = 211.0;
const PHONE_WIDTH: f32 = 332.0;

const HEADING_EN: &str = "Shared memory";
const BODY_EN: &str = "Facts stored here are shared with the agent and can be included in new chats. Changing a setting does not rewrite facts that are already saved here.";
const WINDOW_EN: &str = "The list below shows the newest loaded facts; older facts may not be loaded.";
const HEADING_DE: &str = "Gemeinsames Gedächtnis";
const BODY_DE: &str = "Hier gespeicherte Fakten werden mit dem Agenten geteilt und können in neue Chats übernommen werden. Eine Einstellung zu ändern, schreibt bereits gespeicherte Fakten hier nicht um.";
const WINDOW_DE: &str = "Die Liste unten zeigt die neuesten geladenen Fakten; ältere Fakten fehlen möglicherweise.";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "headingText": "Shared memory",
    "bodyText": "Facts stored here are shared with the agent and can be included in new chats. Changing a setting does not rewrite facts that are already saved here.",
    "windowText": "The list below shows the newest loaded facts; older facts may not be loaded.",
    "seat": 272
}"#
    .to_owned()
}

fn elem(rt: &Runtime<MemorySharedCardCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: MemorySharedCardCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<MemorySharedCardCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(MemorySharedCardCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: MemorySharedCardCopyProps, dark: bool) -> Runtime<MemorySharedCardCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<MemorySharedCardCopyState>,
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
    rt: &Runtime<MemorySharedCardCopyState>,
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
    assert_eq!(text_in(en, key("memory.shared.heading")), HEADING_EN);
    assert_eq!(text_in(en, key("memory.shared.body")), BODY_EN);
    assert_eq!(text_in(en, key("memory.shared.window")), WINDOW_EN);
    assert_eq!(text_in(de, key("memory.shared.heading")), HEADING_DE);
    assert_eq!(text_in(de, key("memory.shared.body")), BODY_DE);
    assert_eq!(text_in(de, key("memory.shared.window")), WINDOW_DE);
}

#[test]
fn parse_props_enforces_strict_four_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, MemorySharedCardCopyProps {
        heading_text: HEADING_EN.to_owned(),
        body_text: BODY_EN.to_owned(),
        window_text: WINDOW_EN.to_owned(),
        seat: 272,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (72, 400));
    assert_eq!((HEADING_COLUMNS, BODY_COLUMNS, WINDOW_COLUMNS), (15, 20, 20));
    assert_eq!((HEADING_LINE, BODY_LINE, WINDOW_LINE, BODY_MARGIN, WINDOW_MARGIN),
        (20, 20, 20, 4.0, 8.0));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let heading_quoted = format!("\"{HEADING_EN}\"");
    let body_quoted = format!("\"{BODY_EN}\"");
    let window_quoted = format!("\"{WINDOW_EN}\"");
    let heading_field = format!("\"headingText\": {heading_quoted},");
    let body_field = format!("\"bodyText\": {body_quoted},");
    let window_field = format!("\"windowText\": {window_quoted},");

    // Host-resolved German strings and their exact seat cross the boundary unchanged.
    let de = replace(&heading_quoted, &format!("\"{HEADING_DE}\""))
        .replace(&body_quoted, &format!("\"{BODY_DE}\""))
        .replace(&window_quoted, &format!("\"{WINDOW_DE}\""))
        .replace("\"seat\": 272", "\"seat\": 332");
    let de = parse_props(&de).unwrap();
    assert_eq!(
        (de.heading_text.as_str(), de.body_text.as_str(), de.window_text.as_str(), de.seat),
        (HEADING_DE, BODY_DE, WINDOW_DE, 332)
    );

    for seat in [MIN_SEAT, 272, 332, 392, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 272", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    // Quotes, apostrophes and ampersands in future translations still decode.
    let markup = "A & B's \"note\" <tag>";
    let json = replace(&window_quoted, "\"A & B's \\\"note\\\" <tag>\"");
    assert_eq!(parse_props(&json).unwrap().window_text, markup);

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `headingText`"),
        (replace(&heading_quoted, "\"\""), "non-empty `headingText`"),
        (replace(&heading_quoted, "\"   \""), "non-empty `headingText`"),
        (replace(&heading_quoted, "7"), "string `headingText`"),
        (replace(&heading_field, ""), "string `headingText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\" \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "null"), "string `bodyText`"),
        (replace(&body_field, ""), "string `bodyText`"),
        (replace(&window_quoted, "\"\""), "non-empty `windowText`"),
        (replace(&window_quoted, "\"  \""), "non-empty `windowText`"),
        (replace(&window_quoted, "false"), "string `windowText`"),
        (replace(&window_field, ""), "string `windowText`"),
        (replace("\"seat\": 272", "\"seat\": 71"), "72..=400"),
        (replace("\"seat\": 272", "\"seat\": 401"), "72..=400"),
        (replace("\"seat\": 272", "\"seat\": 0"), "72..=400"),
        (replace("\"seat\": 272", "\"seat\": -272"), "72..=400"),
        (replace("\"seat\": 272", "\"seat\": 272.5"), "72..=400"),
        (replace("\"seat\": 272", "\"seat\": \"272\""), "72..=400"),
        (replace("\"seat\": 272", "\"seat\": null"), "72..=400"),
        (replace("\"seat\": 272", "\"seat\": true"), "72..=400"),
        (base.replace(",\n    \"seat\": 272", ""), "72..=400"),
        (
            replace("\"seat\": 272", "\"seat\": 272, \"scope\": \"shared\""),
            "exactly headingText, bodyText, windowText and seat",
        ),
        (
            replace("\"seat\": 272", "\"seat\": 272, \"factID\": \"fact_1\""),
            "exactly headingText, bodyText, windowText and seat",
        ),
        (
            replace("\"seat\": 272", "\"seat\": 272, \"auditRows\": []"),
            "exactly headingText, bodyText, windowText and seat",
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
        assert!(
            !raw.contains(HEADING_EN) && !raw.contains(BODY_EN) && !raw.contains(WINDOW_EN),
            "the host section aria-label and copy own the accessible text"
        );
        assert!(
            !rt.accessibility_json().to_string().contains("memory-shared-card-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "memory-shared-card-copy").label, None);
        assert_eq!(
            elem(&rt, "memory-shared-card-copy").test_id.as_deref(),
            Some("memory-shared-card-copy")
        );
        assert_eq!(
            elem(&rt, "memory-shared-card-copy-heading").text.as_deref(),
            Some(HEADING_EN)
        );
        assert_eq!(
            elem(&rt, "memory-shared-card-copy-body").text.as_deref(),
            Some(BODY_EN)
        );
        assert_eq!(
            elem(&rt, "memory-shared-card-copy-window").text.as_deref(),
            Some(WINDOW_EN)
        );
        for host_testid in [
            "memory-shared-card",
            "memory-own-notes-card",
            "memory-context-card",
            "memory-context-search",
            "memory-audit",
            "memory-own-notes",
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
            "the context search link and host regions stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_every_ink_reaches_aa_and_radius_is_inset() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let heading = heading_ink(&t);
        let muted = muted_ink(&t);
        assert_eq!(background, t.bg_app());
        assert_eq!(heading, t.text_secondary());
        assert_eq!([background.a, heading.a, muted.a], [1.0; 3]);
        assert_eq!(t.radius_sm(), 8.0, "rounded-row token");
        assert_eq!(inner_radius(&t), 7.0, "8 pt host radius inset 1 px");

        assert!(t.contrast(heading, background) >= MIN_TEXT_CONTRAST, "heading AA (dark={dark})");
        assert!(
            t.contrast(muted, background) >= MIN_TEXT_CONTRAST,
            "muted AA on bg_app in dark={dark}: {:.3}:1",
            t.contrast(muted, background)
        );
        if t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST {
            assert_ne!(muted, t.text_muted(), "muted ink darkened in dark={dark}");
        } else {
            assert_eq!(muted, t.text_muted(), "raw muted already clears AA in dark={dark}");
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "memory-shared-card-copy");
        assert_eq!(root.fill, background);
        assert_eq!(root.effective_fill, Some(background));
        assert_eq!(root.radius, inner_radius(&t));
        assert_eq!(elem(&rt, "memory-shared-card-copy-heading").text_color, Some(heading));
        assert_eq!(elem(&rt, "memory-shared-card-copy-body").text_color, Some(muted));
        assert_eq!(elem(&rt, "memory-shared-card-copy-window").text_color, Some(muted));
        assert_opaque_clear(&rt, background, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        assert_eq!(parse_props(DEMO_PROPS).unwrap(), parse_props(&props_json()).unwrap());
        let demo = demo_state().props;
        assert_eq!(
            (demo.heading_text.as_str(), demo.body_text.as_str(), demo.window_text.as_str()),
            (HEADING_EN, BODY_EN, WINDOW_EN)
        );
        assert_eq!(host_seat(&demo.heading_text, &demo.body_text, &demo.window_text), Some(demo.seat));
        assert_eq!(demo.seat, 272);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from the en/de catalogs at 15 heading / 20 body / 20 window
    // conservative columns:
    // en: heading 13 -> 1, body 148 -> 8, window 76 -> 4
    //     => 20 + 4 + 20*8 + 8 + 20*4 = 272
    // de: heading 22 -> 2, body 179 -> 9, window 89 -> 5
    //     => 40 + 4 + 20*9 + 8 + 20*5 = 332
    assert_eq!(
        (HEADING_EN.chars().count(), BODY_EN.chars().count(), WINDOW_EN.chars().count()),
        (13, 148, 76)
    );
    assert_eq!(
        (HEADING_DE.chars().count(), BODY_DE.chars().count(), WINDOW_DE.chars().count()),
        (22, 179, 89)
    );
    assert_eq!(host_seat(HEADING_EN, BODY_EN, WINDOW_EN), Some(272));
    assert_eq!(host_seat(HEADING_DE, BODY_DE, WINDOW_DE), Some(332));
    assert_eq!(HEADING_EN.chars().count().div_ceil(HEADING_COLUMNS), 1);
    assert_eq!(BODY_EN.chars().count().div_ceil(BODY_COLUMNS), 8);
    assert_eq!(WINDOW_EN.chars().count().div_ceil(WINDOW_COLUMNS), 4);
    assert_eq!(HEADING_DE.chars().count().div_ceil(HEADING_COLUMNS), 2);
    assert_eq!(BODY_DE.chars().count().div_ceil(BODY_COLUMNS), 9);
    assert_eq!(WINDOW_DE.chars().count().div_ceil(WINDOW_COLUMNS), 5);
    // Formula minimum: one line of each copy + 4 + 8 = 72 pt, equal to floor.
    assert_eq!(host_seat("x", "y", "z"), Some(MIN_SEAT));
    assert_eq!(host_seat("", "", ""), Some(MIN_SEAT));

    // Cap boundary: 20 + 4 + 20*17 + 8 + 20 = 392 mounts; 18 body lines = 412 does not.
    assert_eq!(host_seat("x", &"z".repeat(BODY_COLUMNS * 17), "y"), Some(392));
    assert_eq!(host_seat("x", &"z".repeat(BODY_COLUMNS * 18), "y"), None);
    assert_eq!(host_seat("x", "y", &"z".repeat(WINDOW_COLUMNS * 18)), None);
    assert_eq!(host_seat(&"z".repeat(HEADING_COLUMNS * 18), "y", "z"), None);
    assert_eq!(host_seat("x", &"z".repeat(1_000), "y"), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400), "y", "z"), None);
        assert_eq!(host_seat("x", &glyph.repeat(600), "z"), None);
        assert_eq!(host_seat("x", "y", &glyph.repeat(600)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    let cases = [(HEADING_EN, BODY_EN, WINDOW_EN, 272), (HEADING_DE, BODY_DE, WINDOW_DE, 332)];
    for (heading, body, window, seat) in cases {
        let props = MemorySharedCardCopyProps {
            heading_text: heading.to_owned(),
            body_text: body.to_owned(),
            window_text: window.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            let root = elem(&rt, "memory-shared-card-copy");
            let heading_el = elem(&rt, "memory-shared-card-copy-heading");
            let body_el = elem(&rt, "memory-shared-card-copy-body");
            let window_el = elem(&rt, "memory-shared-card-copy-window");

            assert_eq!(root.rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            assert_eq!(root.radius, inner_radius(&t));
            assert_eq!(root.fill, fill(&t));
            assert_eq!(heading_el.text.as_deref(), Some(heading));
            assert_eq!(body_el.text.as_deref(), Some(body));
            assert_eq!(window_el.text.as_deref(), Some(window));
            for (el, font) in [
                (&heading_el, HEADING_FONT),
                (&body_el, BODY_FONT),
                (&window_el, BODY_FONT),
            ] {
                assert_eq!(
                    el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                    Some((font.size, font.weight, font.line_height))
                );
            }
            assert_eq!(heading_el.text_color, Some(heading_ink(&t)));
            assert_eq!(body_el.text_color, Some(muted_ink(&t)));
            assert_eq!(window_el.text_color, Some(muted_ink(&t)));

            // Top/left aligned: heading at y=0, body follows by mt-1, window
            // follows body's y+h by mt-2 (never h+gap).
            assert_eq!(heading_el.rect[0], 0.0, "heading left-aligned (dark={dark})");
            assert_eq!(heading_el.rect[1], 0.0, "heading top-aligned (dark={dark})");
            assert_eq!(body_el.rect[0], 0.0);
            assert_eq!(window_el.rect[0], 0.0);
            assert!(
                (body_el.rect[1] - (heading_el.rect[1] + heading_el.rect[3] + BODY_MARGIN)).abs()
                    < 0.5,
                "body follows heading by mt-1 (dark={dark}): heading={:?} body={:?}",
                heading_el.rect,
                body_el.rect
            );
            assert!(
                (window_el.rect[1] - (body_el.rect[1] + body_el.rect[3] + WINDOW_MARGIN)).abs()
                    < 0.5,
                "window follows body by mt-2 (dark={dark}): body={:?} window={:?}",
                body_el.rect,
                window_el.rect
            );

            for text_el in [&heading_el, &body_el, &window_el] {
                assert!(
                    !text_el.truncate && !text_el.text_cut,
                    "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}",
                    text_el.text
                );
                let size = text_el.text_size.expect("laid-out text size");
                assert!(
                    size[1] <= text_el.rect[3] + 1.0,
                    "every wrapped line fits its box (dark={dark}): {size:?} vs {:?}",
                    text_el.rect
                );
            }
            assert_inside_seat(
                &rt,
                NARROW_WIDTH,
                seat,
                &format!("narrow copy {heading} / {} chars, dark={dark}", body.chars().count()),
            );
            assert_eq!(rt.scroll_max_f64("memory-shared-card-copy"), None, "no scroll viewport");
            assert_opaque_clear(
                &rt,
                fill(&t),
                &format!("narrow copy {heading}, dark={dark}"),
            );

            // The same seat also fits the 390 px single-column viewport (332 pt).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            for key in [
                "memory-shared-card-copy-heading",
                "memory-shared-card-copy-body",
                "memory-shared-card-copy-window",
            ] {
                let text_el = elem(&wide, key);
                assert!(!text_el.truncate && !text_el.text_cut, "no clipped lines at 390 px");
            }
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px copy {heading}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("memory-shared-card-copy"), None);
        }
    }
}

#[test]
fn seat_sweep_from_formula_min_stays_within_canvas() {
    let mut seats: Vec<i32> = (MIN_SEAT..=MAX_SEAT).step_by(20).collect();
    seats.extend([MIN_SEAT, 392, MAX_SEAT]);
    for seat in seats {
        let props = MemorySharedCardCopyProps {
            heading_text: "x".to_owned(),
            body_text: "y".to_owned(),
            window_text: "z".to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(root_rect(&rt), [0.0, 0.0, NARROW_WIDTH, seat as f32],
                "seat sweep {seat}, dark={dark}");
            assert_eq!(elem(&rt, "memory-shared-card-copy").radius, inner_radius(&t),
                "radius on every seat sweep {seat}");
            assert!(!elem(&rt, "memory-shared-card-copy-body").truncate, "short copy fits {seat}pt");
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("seat sweep {seat}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("memory-shared-card-copy"), None);
            assert_opaque_clear(&rt, fill(&t), &format!("seat sweep {seat}, dark={dark}"));
        }
    }
}

fn root_rect(rt: &Runtime<MemorySharedCardCopyState>) -> [f32; 4] {
    elem(rt, "memory-shared-card-copy").rect
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    let window = "A & B's loaded facts; older facts may be missing.";
    let props = MemorySharedCardCopyProps {
        heading_text: HEADING_DE.to_owned(),
        body_text: BODY_DE.to_owned(),
        window_text: window.to_owned(),
        seat: host_seat(HEADING_DE, BODY_DE, window).unwrap(),
    };
    let escaped = window.replace('&', "&amp;").replace('\'', "&#39;");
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
            ("memory-shared-card-copy-heading", HEADING_DE),
            ("memory-shared-card-copy-body", BODY_DE),
            ("memory-shared-card-copy-window", escaped.as_str()),
        ] {
            let node = nodes.iter()
                .find(|node| node.path.ends_with(suffix))
                .unwrap_or_else(|| panic!("mirror node {suffix}"));
            assert!(node.inner.contains(expected), "mirror {suffix}: {}", node.inner);
            assert!(node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}
