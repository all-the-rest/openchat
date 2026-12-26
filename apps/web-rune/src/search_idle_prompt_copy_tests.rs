//! Headless tests for the `openchat-search-idle-prompt-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest search column: `SearchPage` `max-w-3xl px-4` at 320 px → 288 pt.
const NARROW_WIDTH: f32 = 288.0;
/// 390 px viewport with the same 32 pt horizontal inset.
const PHONE_WIDTH: f32 = 358.0;

const PROMPT_EN: &str = "Type a search term.";
const PROMPT_DE: &str = "Gib einen Suchbegriff ein.";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "promptText": "Type a search term.",
    "seat": 68
}"#
    .to_owned()
}

fn elem(rt: &Runtime<SearchIdlePromptCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

/// Rust runtime height is the exact host `seat` (already includes the 48 pt
/// `py-6` vertical padding — no extra adjustment).
fn runtime_at(
    props: SearchIdlePromptCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<SearchIdlePromptCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(SearchIdlePromptCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(
    props: SearchIdlePromptCopyProps,
    dark: bool,
) -> Runtime<SearchIdlePromptCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<SearchIdlePromptCopyState>,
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
    rt: &Runtime<SearchIdlePromptCopyState>,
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
    assert_eq!(text_in(en, key("search.prompt")), PROMPT_EN);
    assert_eq!(text_in(de, key("search.prompt")), PROMPT_DE);
}

#[test]
fn parse_props_enforces_strict_two_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, SearchIdlePromptCopyProps {
        prompt_text: PROMPT_EN.to_owned(),
        seat: 68,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (68, 200));
    assert_eq!(PROMPT_COLUMNS, 20);
    assert_eq!(PROMPT_LINE, 20);
    assert_eq!(COPY_PAD_Y, 24.0);

    let replace = |from: &str, to: &str| base.replace(from, to);
    let prompt_quoted = format!("\"{PROMPT_EN}\"");
    let prompt_field = format!("\"promptText\": {prompt_quoted},");

    // Host-resolved German string and its exact seat cross the boundary unchanged.
    let de = replace(&prompt_quoted, &format!("\"{PROMPT_DE}\""))
        .replace("\"seat\": 68", "\"seat\": 88");
    let de = parse_props(&de).unwrap();
    assert_eq!((de.prompt_text.as_str(), de.seat), (PROMPT_DE, 88));

    for seat in [MIN_SEAT, 88, 188, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 68", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    // Quotes, apostrophes and ampersands in future translations still decode.
    let markup = "A & B's \"prompt\" <tag>";
    let json = replace(&prompt_quoted, "\"A & B's \\\"prompt\\\" <tag>\"");
    assert_eq!(parse_props(&json).unwrap().prompt_text, markup);

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `promptText`"),
        (replace(&prompt_quoted, "\"\""), "non-empty `promptText`"),
        (replace(&prompt_quoted, "\"   \""), "non-empty `promptText`"),
        (replace(&prompt_quoted, "7"), "string `promptText`"),
        (replace(&prompt_field, ""), "string `promptText`"),
        (replace("\"seat\": 68", "\"seat\": 67"), "68..=200"),
        (replace("\"seat\": 68", "\"seat\": 201"), "68..=200"),
        (replace("\"seat\": 68", "\"seat\": 0"), "68..=200"),
        (replace("\"seat\": 68", "\"seat\": -68"), "68..=200"),
        (replace("\"seat\": 68", "\"seat\": 68.5"), "68..=200"),
        (replace("\"seat\": 68", "\"seat\": \"68\""), "68..=200"),
        (replace("\"seat\": 68", "\"seat\": null"), "68..=200"),
        (replace("\"seat\": 68", "\"seat\": true"), "68..=200"),
        (base.replace(",\n    \"seat\": 68", ""), "68..=200"),
        (
            replace("\"seat\": 68", "\"seat\": 68, \"query\": \"alpha\""),
            "exactly promptText and seat",
        ),
        (
            replace("\"seat\": 68", "\"seat\": 68, \"source\": \"web\""),
            "exactly promptText and seat",
        ),
        (
            replace("\"seat\": 68", "\"seat\": 68, \"hitTitle\": \"Alpha chat\""),
            "exactly promptText and seat",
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
        assert!(!raw.contains(PROMPT_EN), "the host p owns the accessible text");
        assert!(
            !rt.accessibility_json().to_string().contains("search-idle-prompt-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "search-idle-prompt-copy").label, None);
        assert_eq!(
            elem(&rt, "search-idle-prompt-copy").test_id.as_deref(),
            Some("search-idle-prompt-copy")
        );
        assert_eq!(
            elem(&rt, "search-idle-prompt-copy-text").text.as_deref(),
            Some(PROMPT_EN)
        );
        for host_testid in [
            "search-source-web",
            "search-unarchive",
            "search-archived-badge",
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
            "host links and buttons stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_muted_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let ink = prompt_ink(&t);
        assert_eq!(background, t.bg_app());
        assert_eq!([background.a, ink.a], [1.0; 2]);
        assert!(
            t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
            "prompt ink AA on bg_app in dark={dark}: {:.3}:1",
            t.contrast(ink, background)
        );
        if t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST {
            assert_ne!(ink, t.text_muted(), "muted ink darkened in dark={dark}");
        } else {
            assert_eq!(ink, t.text_muted(), "raw muted already clears AA in dark={dark}");
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "search-idle-prompt-copy");
        let copy = elem(&rt, "search-idle-prompt-copy-text");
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
        assert_eq!(demo.prompt_text, PROMPT_EN);
        assert_eq!(host_seat(&demo.prompt_text), Some(demo.seat));
        assert_eq!(demo.seat, 68);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from the en/de catalogs at 20 conservative columns:
    // seat = 24 + 20*lines + 24 = 48 + 20*lines.
    // en: 19 / 20 = 1 line -> 48 + 20 = 68
    // de: 26 / 20 = 2 lines -> 48 + 40 = 88
    assert_eq!((PROMPT_EN.chars().count(), PROMPT_DE.chars().count()), (19, 26));
    assert_eq!(PROMPT_EN.chars().count().div_ceil(PROMPT_COLUMNS), 1);
    assert_eq!(PROMPT_DE.chars().count().div_ceil(PROMPT_COLUMNS), 2);
    assert_eq!(host_seat(PROMPT_EN), Some(68));
    assert_eq!(host_seat(PROMPT_DE), Some(88));
    // One line is both the formula minimum and the defensive floor.
    assert_eq!(host_seat("x"), Some(MIN_SEAT));
    assert_eq!(host_seat(""), Some(MIN_SEAT));

    // Cap boundary: 7 lines = 188 pt mounts; 8 lines = 208 pt does not.
    assert_eq!(host_seat(&"x".repeat(PROMPT_COLUMNS * 7)), Some(188));
    assert_eq!(host_seat(&"x".repeat(PROMPT_COLUMNS * 8)), None);
    assert_eq!(host_seat(&"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for (prompt, seat) in [(PROMPT_EN, 68), (PROMPT_DE, 88)] {
        let props = SearchIdlePromptCopyProps {
            prompt_text: prompt.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "search-idle-prompt-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let copy = elem(&rt, "search-idle-prompt-copy-text");

            assert_eq!(copy.text.as_deref(), Some(prompt));
            assert_eq!(
                copy.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((PROMPT_FONT.size, PROMPT_FONT.weight, PROMPT_FONT.line_height))
            );
            assert_eq!(copy.text_color, Some(prompt_ink(&t)));
            assert_eq!(copy.rect[0], 0.0, "prompt left-aligned (dark={dark})");
            assert_eq!(copy.rect[1], COPY_PAD_Y, "host py-6 top mirrored (dark={dark})");
            assert!(!copy.truncate && !copy.text_cut,
                "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}", copy.text);
            let size = copy.text_size.expect("laid-out text size");
            assert!(size[1] <= copy.rect[3] + 1.0,
                "every wrapped line fits its box (dark={dark}): {size:?} vs {:?}", copy.rect);
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow prompt {} chars, dark={dark}", prompt.chars().count()));
            assert_eq!(rt.scroll_max_f64("search-idle-prompt-copy"), None,
                "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t),
                &format!("narrow prompt {} chars, dark={dark}", prompt.chars().count()));

            // The same seat also fits a 390 px viewport (358 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let wide_copy = elem(&wide, "search-idle-prompt-copy-text");
            assert_eq!(wide_copy.rect[1], COPY_PAD_Y, "py-6 mirrored at 390 px");
            assert!(!wide_copy.truncate && !wide_copy.text_cut, "no clipped lines at 390 px");
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px prompt {} chars, dark={dark}", prompt.chars().count()));
            assert_eq!(wide.scroll_max_f64("search-idle-prompt-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    let prompt = "Type a search & Ada's term.";
    let props = SearchIdlePromptCopyProps {
        prompt_text: prompt.to_owned(),
        seat: host_seat(prompt).unwrap(),
    };
    let escaped = prompt.replace('&', "&amp;").replace('\'', "&#39;");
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
            .find(|node| node.path.ends_with("search-idle-prompt-copy-text"))
            .unwrap_or_else(|| panic!("mirror prompt text node"));
        assert!(copy.inner.contains(escaped.as_str()), "mirror prompt: {}", copy.inner);
        assert!(copy.attrs.contains("aria-hidden=\"true\""));
    }
}

#[test]
fn seat_sweep_from_formula_min_stays_within_canvas() {
    // Minimal one-line copy so EVERY seat in the sweep fits; 68 pt is both the
    // formula minimum and the defensive floor.
    let mut seats: Vec<i32> = (MIN_SEAT..=MAX_SEAT).step_by(PROMPT_LINE as usize).collect();
    seats.extend([MIN_SEAT, 188, MAX_SEAT]);
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        for &seat in &seats {
            let props = SearchIdlePromptCopyProps {
                prompt_text: "x".to_owned(),
                seat,
            };
            let rt = runtime_at(props, dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "search-idle-prompt-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32], "seat sweep {seat}, dark={dark}");
            assert_eq!(elem(&rt, "search-idle-prompt-copy-text").rect[1], COPY_PAD_Y,
                "seat sweep {seat}, dark={dark}");
            assert!(!elem(&rt, "search-idle-prompt-copy-text").truncate,
                "short copy fits {seat}pt");
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("seat sweep {seat}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("search-idle-prompt-copy"), None);
            assert_opaque_clear(&rt, fill(&t), &format!("seat sweep {seat}, dark={dark}"));
        }
    }
}
