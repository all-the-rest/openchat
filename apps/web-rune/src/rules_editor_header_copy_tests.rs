//! Headless tests for the `openchat-rules-editor-header-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest settings column (320 px viewport − 32 pt `SettingsLayout` `px-4`).
const NARROW_WIDTH: f32 = 288.0;
/// 390 px viewport with the same 32 pt horizontal inset.
const PHONE_WIDTH: f32 = 358.0;

const HEADING_EN: &str = "Custom rules";
const HINT_EN: &str =
    "Rules decide how matching actions are handled. They never grant app or computer access, never override safety rules, and you can still make mistakes — review each rule before saving.";
const HEADING_DE: &str = "Eigene Regeln";
const HINT_DE: &str =
    "Regeln bestimmen, wie übereinstimmende Aktionen behandelt werden. Sie gewähren niemals Zugriff auf Apps oder den Computer, überschreiben niemals Sicherheitsregeln, und du kannst dich trotzdem irren — prüfe jede Regel vor dem Speichern.";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "headingText": "Custom rules",
    "hintText": "Rules decide how matching actions are handled. They never grant app or computer access, never override safety rules, and you can still make mistakes — review each rule before saving.",
    "seat": 143
}"#
    .to_owned()
}

fn elem(rt: &Runtime<RulesEditorHeaderCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: RulesEditorHeaderCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<RulesEditorHeaderCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(RulesEditorHeaderCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: RulesEditorHeaderCopyProps, dark: bool) -> Runtime<RulesEditorHeaderCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<RulesEditorHeaderCopyState>,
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
    rt: &Runtime<RulesEditorHeaderCopyState>,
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
    assert_eq!(text_in(en, key("settings.rules")), HEADING_EN);
    assert_eq!(text_in(en, key("settings.rulesHint")), HINT_EN);
    assert_eq!(text_in(de, key("settings.rules")), HEADING_DE);
    assert_eq!(text_in(de, key("settings.rulesHint")), HINT_DE);
}

#[test]
fn parse_props_enforces_strict_three_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, RulesEditorHeaderCopyProps {
        heading_text: HEADING_EN.to_owned(),
        hint_text: HINT_EN.to_owned(),
        seat: 143,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (41, 260));
    assert_eq!((HEADING_COLUMNS, HINT_COLUMNS), (18, 28));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let heading_quoted = format!("\"{HEADING_EN}\"");
    let hint_quoted = format!("\"{HINT_EN}\"");
    let heading_field = format!("\"headingText\": {heading_quoted},");
    let hint_field = format!("\"hintText\": {hint_quoted},");

    // Host-resolved German strings and their exact seat cross the boundary unchanged.
    let de = replace(&heading_quoted, &format!("\"{HEADING_DE}\""))
        .replace(&hint_quoted, &format!("\"{HINT_DE}\""))
        .replace("\"seat\": 143", "\"seat\": 177");
    let de = parse_props(&de).unwrap();
    assert_eq!((de.heading_text.as_str(), de.hint_text.as_str(), de.seat),
        (HEADING_DE, HINT_DE, 177));

    for seat in [MIN_SEAT, 143, 177, 245, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 143", &format!("\"seat\": {seat}")))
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
        (replace(&heading_field, ""), "string `headingText`"),
        (replace(&hint_quoted, "\"\""), "non-empty `hintText`"),
        (replace(&hint_quoted, "\" \""), "non-empty `hintText`"),
        (replace(&hint_quoted, "null"), "string `hintText`"),
        (replace(&hint_field, ""), "string `hintText`"),
        (replace("\"seat\": 143", "\"seat\": 40"), "41..=260"),
        (replace("\"seat\": 143", "\"seat\": 261"), "41..=260"),
        (replace("\"seat\": 143", "\"seat\": 0"), "41..=260"),
        (replace("\"seat\": 143", "\"seat\": -143"), "41..=260"),
        (replace("\"seat\": 143", "\"seat\": 143.5"), "41..=260"),
        (replace("\"seat\": 143", "\"seat\": \"143\""), "41..=260"),
        (replace("\"seat\": 143", "\"seat\": null"), "41..=260"),
        (replace("\"seat\": 143", "\"seat\": true"), "41..=260"),
        (base.replace(",\n    \"seat\": 143", ""), "41..=260"),
        (
            replace("\"seat\": 143", "\"seat\": 143, \"rules\": []"),
            "exactly headingText, hintText and seat",
        ),
        (
            replace("\"seat\": 143", "\"seat\": 143, \"confirmDeleteID\": null"),
            "exactly headingText, hintText and seat",
        ),
        (
            replace("\"seat\": 143", "\"seat\": 143, \"status\": \"loading\""),
            "exactly headingText, hintText and seat",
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
            !raw.contains(HEADING_EN) && !raw.contains(HINT_EN),
            "the host h4 / p own the accessible text"
        );
        assert!(
            !rt.accessibility_json().to_string().contains("rules-editor-header-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "rules-editor-header-copy").label, None);
        assert_eq!(
            elem(&rt, "rules-editor-header-copy").test_id.as_deref(),
            Some("rules-editor-header-copy")
        );
        assert_eq!(elem(&rt, "rules-editor-header-copy-heading").text.as_deref(), Some(HEADING_EN));
        assert_eq!(elem(&rt, "rules-editor-header-copy-hint").text.as_deref(), Some(HINT_EN));
        for host_testid in [
            "rules-editor",
            "rules-status",
            "rules-unsupported",
            "rules-retry",
            "rule-row",
            "rule-delete-confirm",
            "rule-delete-confirm-button",
            "rule-delete-cancel",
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
            "the /apps link, rule buttons and form stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_every_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let heading = heading_ink(&t);
        let hint = hint_ink(&t);
        assert_eq!(background, t.bg_app());
        assert_eq!(heading, t.text_primary());
        assert_eq!([background.a, heading.a, hint.a], [1.0; 3]);

        assert!(t.contrast(heading, background) >= MIN_TEXT_CONTRAST, "heading AA (dark={dark})");
        assert!(
            t.contrast(hint, background) >= MIN_TEXT_CONTRAST,
            "hint AA on bg_app in dark={dark}: {:.3}:1",
            t.contrast(hint, background)
        );
        if t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST {
            assert_ne!(hint, t.text_muted(), "hint ink darkened in dark={dark}");
        } else {
            assert_eq!(hint, t.text_muted(), "raw muted already clears AA in dark={dark}");
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        assert_eq!(elem(&rt, "rules-editor-header-copy").fill, background);
        assert_eq!(elem(&rt, "rules-editor-header-copy").effective_fill, Some(background));
        assert_eq!(elem(&rt, "rules-editor-header-copy-heading").text_color, Some(heading));
        assert_eq!(elem(&rt, "rules-editor-header-copy-hint").text_color, Some(hint));
        assert_opaque_clear(&rt, background, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        assert_eq!(parse_props(DEMO_PROPS).unwrap(), parse_props(&props_json()).unwrap());
        let demo = demo_state().props;
        assert_eq!((demo.heading_text.as_str(), demo.hint_text.as_str()), (HEADING_EN, HINT_EN));
        assert_eq!(host_seat(&demo.heading_text, &demo.hint_text), Some(demo.seat));
        assert_eq!(demo.seat, 143);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from the en/de catalogs at 18 heading / 28 hint
    // conservative columns:
    // en: heading 12 -> 1, hint 182 -> 7 => 20 + 4 + 17*7 = 143
    // de: heading 13 -> 1, hint 235 -> 9 => 20 + 4 + 17*9 = 177
    assert_eq!((HEADING_EN.chars().count(), HINT_EN.chars().count()), (12, 182));
    assert_eq!((HEADING_DE.chars().count(), HINT_DE.chars().count()), (13, 235));
    assert_eq!(host_seat(HEADING_EN, HINT_EN), Some(143));
    assert_eq!(host_seat(HEADING_DE, HINT_DE), Some(177));
    assert_eq!(HEADING_EN.chars().count().div_ceil(HEADING_COLUMNS).max(1), 1);
    assert_eq!(HINT_EN.chars().count().div_ceil(HINT_COLUMNS).max(1), 7);
    assert_eq!(HEADING_DE.chars().count().div_ceil(HEADING_COLUMNS).max(1), 1);
    assert_eq!(HINT_DE.chars().count().div_ceil(HINT_COLUMNS).max(1), 9);
    // Minimum one heading line + mt-1 + one hint line = 20 + 4 + 17 = 41,
    // which equals the defensive floor.
    assert_eq!(host_seat("x", "y"), Some(MIN_SEAT));
    assert_eq!(host_seat("", ""), Some(MIN_SEAT));

    // Cap boundary: 20 + 4 + 17*13 = 245 mounts; 14 hint lines = 262 does not.
    assert_eq!(host_seat("x", &"x".repeat(HINT_COLUMNS * 13)), Some(245));
    assert_eq!(host_seat("x", &"x".repeat(HINT_COLUMNS * 14)), None);
    // 11 heading lines + 4 + 17 = 241 mounts; 12 heading lines = 261 does not.
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 11), "y"), Some(241));
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 12), "y"), None);
    assert_eq!(host_seat("x", &"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400), "y"), None);
        assert_eq!(host_seat("x", &glyph.repeat(600)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for (heading, hint, seat) in [
        (HEADING_EN, HINT_EN, 143),
        (HEADING_DE, HINT_DE, 177),
    ] {
        let props = RulesEditorHeaderCopyProps {
            heading_text: heading.to_owned(),
            hint_text: hint.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "rules-editor-header-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let heading_el = elem(&rt, "rules-editor-header-copy-heading");
            let hint_el = elem(&rt, "rules-editor-header-copy-hint");

            assert_eq!(heading_el.text.as_deref(), Some(heading));
            assert_eq!(hint_el.text.as_deref(), Some(hint));
            assert_eq!(
                heading_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((HEADING_FONT.size, HEADING_FONT.weight, HEADING_FONT.line_height))
            );
            assert_eq!(
                hint_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((HINT_FONT.size, HINT_FONT.weight, HINT_FONT.line_height))
            );
            assert_eq!(heading_el.text_color, Some(heading_ink(&t)));
            assert_eq!(hint_el.text_color, Some(hint_ink(&t)));

            // Top-aligned: heading at y=0, hint follows by mt-1.
            assert_eq!(heading_el.rect[0], 0.0, "heading left-aligned (dark={dark})");
            assert_eq!(heading_el.rect[1], 0.0, "heading top-aligned (dark={dark}, {heading})");
            assert_eq!(hint_el.rect[0], 0.0);
            assert!(
                (hint_el.rect[1]
                    - (heading_el.rect[1] + heading_el.rect[3] + HINT_MARGIN))
                    .abs()
                    < 0.5,
                "hint follows heading by mt-1 (dark={dark}, {heading}): heading={:?} hint={:?}",
                heading_el.rect,
                hint_el.rect
            );

            for text_el in [&heading_el, &hint_el] {
                assert!(!text_el.truncate && !text_el.text_cut,
                    "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}", text_el.text);
                let size = text_el.text_size.expect("laid-out text size");
                assert!(size[1] <= text_el.rect[3] + 1.0,
                    "every wrapped line fits its box (dark={dark}): {size:?} vs {:?}", text_el.rect);
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow copy {heading} / {} chars, dark={dark}", hint.chars().count()));
            assert_eq!(rt.scroll_max_f64("rules-editor-header-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t), &format!("narrow copy {heading}, dark={dark}"));

            // The same seat also fits a 390 px viewport (358 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            for key in ["rules-editor-header-copy-heading", "rules-editor-header-copy-hint"] {
                let text_el = elem(&wide, key);
                assert!(!text_el.truncate && !text_el.text_cut, "no clipped lines at 390 px");
            }
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px copy {heading}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("rules-editor-header-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    let hint = "Rules & Ada's own notes are never rewritten.";
    let props = RulesEditorHeaderCopyProps {
        heading_text: HEADING_DE.to_owned(),
        hint_text: hint.to_owned(),
        seat: host_seat(HEADING_DE, hint).unwrap(),
    };
    let escaped = hint.replace('&', "&amp;").replace('\'', "&#39;");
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
            ("rules-editor-header-copy-heading", HEADING_DE),
            ("rules-editor-header-copy-hint", escaped.as_str()),
        ] {
            let node = nodes.iter()
                .find(|node| node.path.ends_with(suffix))
                .unwrap_or_else(|| panic!("mirror node {suffix}"));
            assert!(node.inner.contains(expected), "mirror {suffix}: {}", node.inner);
            assert!(node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Minimal copy (20 + 4 + 17 = 41 pt) so EVERY seat in the sweep fits;
    // 41 pt is both the formula minimum and the defensive floor.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 143, 177, MAX_SEAT] {
            let props = RulesEditorHeaderCopyProps {
                heading_text: "x".to_owned(),
                hint_text: "y".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "rules-editor-header-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
