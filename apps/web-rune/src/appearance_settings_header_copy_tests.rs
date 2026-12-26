//! Headless tests for the `openchat-appearance-settings-header-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest settings column: 320 px viewport − 32 pt `SettingsLayout` `px-4`.
const NARROW_WIDTH: f32 = 288.0;
/// 390 px viewport with the same 32 pt horizontal inset.
const PHONE_WIDTH: f32 = 358.0;

const HEADING_EN: &str = "Appearance";
const DESCRIPTION_EN: &str = "Theme, language and motion for this browser.";
const HEADING_DE: &str = "Aussehen";
const DESCRIPTION_DE: &str = "Design, Sprache und Bewegung für diesen Browser.";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "headingText": "Appearance",
    "descriptionText": "Theme, language and motion for this browser.",
    "seat": 94
}"#
    .to_owned()
}

fn elem(
    rt: &Runtime<AppearanceSettingsHeaderCopyState>,
    key: &str,
) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: AppearanceSettingsHeaderCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<AppearanceSettingsHeaderCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(AppearanceSettingsHeaderCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(
    props: AppearanceSettingsHeaderCopyProps,
    dark: bool,
) -> Runtime<AppearanceSettingsHeaderCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<AppearanceSettingsHeaderCopyState>,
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
    rt: &Runtime<AppearanceSettingsHeaderCopyState>,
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
    assert_eq!(text_in(en, key("settings.navAppearance")), HEADING_EN);
    assert_eq!(text_in(en, key("settings.appearanceDescription")), DESCRIPTION_EN);
    assert_eq!(text_in(de, key("settings.navAppearance")), HEADING_DE);
    assert_eq!(text_in(de, key("settings.appearanceDescription")), DESCRIPTION_DE);
}

#[test]
fn parse_props_enforces_strict_three_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, AppearanceSettingsHeaderCopyProps {
        heading_text: HEADING_EN.to_owned(),
        description_text: DESCRIPTION_EN.to_owned(),
        seat: 94,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (54, 240));
    assert_eq!((HEADING_COLUMNS, DESCRIPTION_COLUMNS), (14, 20));
    assert_eq!((HEADING_LINE, DESCRIPTION_LINE), (30, 20));
    assert_eq!(DESCRIPTION_MARGIN, 4.0);

    let replace = |from: &str, to: &str| base.replace(from, to);
    let heading_quoted = format!("\"{HEADING_EN}\"");
    let description_quoted = format!("\"{DESCRIPTION_EN}\"");
    let heading_field = format!("\"headingText\": {heading_quoted},");
    let description_field = format!("\"descriptionText\": {description_quoted},");

    // Host-resolved German strings and their exact 94 pt seat cross unchanged.
    let de_seat = host_seat(HEADING_DE, DESCRIPTION_DE).unwrap();
    let de = replace(&heading_quoted, &format!("\"{HEADING_DE}\""))
        .replace(&description_quoted, &format!("\"{DESCRIPTION_DE}\""))
        .replace("\"seat\": 94", &format!("\"seat\": {de_seat}"));
    let de = parse_props(&de).unwrap();
    assert_eq!((de.heading_text.as_str(), de.description_text.as_str(), de.seat),
        (HEADING_DE, DESCRIPTION_DE, 94));

    // Optional fields must be present (null) rather than omitted.
    for seat in [MIN_SEAT, 94, 234, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 94", &format!("\"seat\": {seat}")))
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
        (replace(&description_quoted, "\"\""), "non-empty `descriptionText`"),
        (replace(&description_quoted, "\" \""), "non-empty `descriptionText`"),
        (replace(&description_quoted, "null"), "string `descriptionText`"),
        (replace(&description_field, ""), "string `descriptionText`"),
        (replace("\"seat\": 94", "\"seat\": 53"), "54..=240"),
        (replace("\"seat\": 94", "\"seat\": 241"), "54..=240"),
        (replace("\"seat\": 94", "\"seat\": 0"), "54..=240"),
        (replace("\"seat\": 94", "\"seat\": -94"), "54..=240"),
        (replace("\"seat\": 94", "\"seat\": 94.5"), "54..=240"),
        (replace("\"seat\": 94", "\"seat\": \"94\""), "54..=240"),
        (replace("\"seat\": 94", "\"seat\": null"), "54..=240"),
        (replace("\"seat\": 94", "\"seat\": true"), "54..=240"),
        (base.replace(",\n    \"seat\": 94", ""), "54..=240"),
        (
            replace("\"seat\": 94", "\"seat\": 94, \"themeSetting\": \"dark\""),
            "exactly headingText, descriptionText and seat",
        ),
        (
            replace("\"seat\": 94", "\"seat\": 94, \"locale\": \"de\""),
            "exactly headingText, descriptionText and seat",
        ),
        (
            replace("\"seat\": 94", "\"seat\": 94, \"motionSetting\": \"reduce\""),
            "exactly headingText, descriptionText and seat",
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
            !raw.contains(HEADING_EN) && !raw.contains(DESCRIPTION_EN),
            "the host h2 / p own the accessible text"
        );
        assert!(
            !rt.accessibility_json().to_string().contains("appearance-settings-header-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "appearance-settings-header-copy").label, None);
        assert_eq!(
            elem(&rt, "appearance-settings-header-copy").test_id.as_deref(),
            Some("appearance-settings-header-copy")
        );
        assert_eq!(elem(&rt, "appearance-settings-header-copy-heading").text.as_deref(), Some(HEADING_EN));
        assert_eq!(elem(&rt, "appearance-settings-header-copy-description").text.as_deref(), Some(DESCRIPTION_EN));
        for host_testid in [
            "settings-appearance",
            "theme-setting",
            "theme-current",
            "language-setting",
            "language-current",
            "motion-setting",
            "motion-hint",
            "motion-current",
            "appearance-preview",
            "preview-theme",
            "preview-motion",
            "motion-sample",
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
            "the choice groups, radio chips and preview stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_every_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let heading = heading_ink(&t);
        let description = description_ink(&t);
        assert_eq!(background, t.bg_app());
        assert_eq!(heading, t.text_primary());
        assert_eq!([background.a, heading.a, description.a], [1.0; 3]);

        assert!(t.contrast(heading, background) >= MIN_TEXT_CONTRAST, "heading AA (dark={dark})");
        assert!(
            t.contrast(description, background) >= MIN_TEXT_CONTRAST,
            "description AA on bg_app in dark={dark}: {:.3}:1",
            t.contrast(description, background)
        );
        if t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST {
            assert_ne!(description, t.text_muted(), "description ink darkened in dark={dark}");
        } else {
            assert_eq!(description, t.text_muted(), "raw muted already clears AA in dark={dark}");
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        assert_eq!(elem(&rt, "appearance-settings-header-copy").fill, background);
        assert_eq!(elem(&rt, "appearance-settings-header-copy").effective_fill, Some(background));
        assert_eq!(elem(&rt, "appearance-settings-header-copy-heading").text_color, Some(heading));
        assert_eq!(elem(&rt, "appearance-settings-header-copy-description").text_color, Some(description));
        assert_opaque_clear(&rt, background, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        assert_eq!(parse_props(DEMO_PROPS).unwrap(), parse_props(&props_json()).unwrap());
        let demo = demo_state().props;
        assert_eq!((demo.heading_text.as_str(), demo.description_text.as_str()),
            (HEADING_EN, DESCRIPTION_EN));
        assert_eq!(host_seat(&demo.heading_text, &demo.description_text), Some(demo.seat));
        assert_eq!(demo.seat, 94);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from the en/de catalogs at 14 heading / 20 description
    // conservative columns:
    // en: heading 10 -> 1, description 44 -> 3 => 30 + 4 + 20*3 = 94
    // de: heading 8 -> 1, description 48 -> 3 => 30 + 4 + 20*3 = 94
    assert_eq!((HEADING_EN.chars().count(), DESCRIPTION_EN.chars().count()), (10, 44));
    assert_eq!((HEADING_DE.chars().count(), DESCRIPTION_DE.chars().count()), (8, 48));
    assert_eq!(host_seat(HEADING_EN, DESCRIPTION_EN), Some(94));
    assert_eq!(host_seat(HEADING_DE, DESCRIPTION_DE), Some(94));
    assert_eq!(HEADING_EN.chars().count().div_ceil(HEADING_COLUMNS).max(1), 1);
    assert_eq!(DESCRIPTION_EN.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1), 3);
    assert_eq!(HEADING_DE.chars().count().div_ceil(HEADING_COLUMNS).max(1), 1);
    assert_eq!(DESCRIPTION_DE.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1), 3);
    // Minimum one heading line + mt-1 + one description line = 30 + 4 + 20 = 54,
    // which equals the defensive floor.
    assert_eq!(host_seat("x", "y"), Some(MIN_SEAT));
    assert_eq!(host_seat("", ""), Some(MIN_SEAT));

    // Cap boundary: 30 + 4 + 20*10 = 234 mounts; 11 description lines = 254 does not.
    assert_eq!(host_seat("x", &"x".repeat(DESCRIPTION_COLUMNS * 10)), Some(234));
    assert_eq!(host_seat("x", &"x".repeat(DESCRIPTION_COLUMNS * 11)), None);
    // 7 heading lines + 4 + 20 = 234 mounts; 8 heading lines = 264 does not.
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 7), "y"), Some(234));
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 8), "y"), None);
    assert_eq!(host_seat("x", &"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400), "y"), None);
        assert_eq!(host_seat("x", &glyph.repeat(600)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for (heading, description, seat) in [
        (HEADING_EN, DESCRIPTION_EN, 94),
        (HEADING_DE, DESCRIPTION_DE, 94),
    ] {
        let props = AppearanceSettingsHeaderCopyProps {
            heading_text: heading.to_owned(),
            description_text: description.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "appearance-settings-header-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let heading_el = elem(&rt, "appearance-settings-header-copy-heading");
            let description_el = elem(&rt, "appearance-settings-header-copy-description");

            assert_eq!(heading_el.text.as_deref(), Some(heading));
            assert_eq!(description_el.text.as_deref(), Some(description));
            assert_eq!(
                heading_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((HEADING_FONT.size, HEADING_FONT.weight, HEADING_FONT.line_height))
            );
            assert_eq!(
                description_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((DESCRIPTION_FONT.size, DESCRIPTION_FONT.weight, DESCRIPTION_FONT.line_height))
            );
            assert_eq!(heading_el.text_color, Some(heading_ink(&t)));
            assert_eq!(description_el.text_color, Some(description_ink(&t)));

            // Top-aligned: heading at y=0, description follows by mt-1 from
            // the heading's bottom edge (y + h + gap).
            assert_eq!(heading_el.rect[0], 0.0, "heading left-aligned (dark={dark})");
            assert_eq!(heading_el.rect[1], 0.0, "heading top-aligned (dark={dark}, {heading})");
            assert_eq!(description_el.rect[0], 0.0);
            assert!(
                (description_el.rect[1]
                    - (heading_el.rect[1] + heading_el.rect[3] + DESCRIPTION_MARGIN))
                    .abs()
                    < 0.5,
                "description follows heading by mt-1 (dark={dark}, {heading}): heading={:?} description={:?}",
                heading_el.rect,
                description_el.rect
            );

            for text_el in [&heading_el, &description_el] {
                assert!(!text_el.truncate && !text_el.text_cut,
                    "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}", text_el.text);
                let size = text_el.text_size.expect("laid-out text size");
                assert!(size[1] <= text_el.rect[3] + 1.0,
                    "every wrapped line fits its box (dark={dark}): {size:?} vs {:?}", text_el.rect);
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow copy {heading} / {} chars, dark={dark}", description.chars().count()));
            assert_eq!(rt.scroll_max_f64("appearance-settings-header-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t), &format!("narrow copy {heading}, dark={dark}"));

            // The same seat also fits a 390 px viewport (358 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            for key in ["appearance-settings-header-copy-heading", "appearance-settings-header-copy-description"] {
                let text_el = elem(&wide, key);
                assert!(!text_el.truncate && !text_el.text_cut, "no clipped lines at 390 px");
            }
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px copy {heading}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("appearance-settings-header-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    let description = "Host's theme & motion stay here.";
    let props = AppearanceSettingsHeaderCopyProps {
        heading_text: HEADING_DE.to_owned(),
        description_text: description.to_owned(),
        seat: host_seat(HEADING_DE, description).unwrap(),
    };
    let escaped = description.replace('&', "&amp;").replace('\'', "&#39;");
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
            ("appearance-settings-header-copy-heading", HEADING_DE),
            ("appearance-settings-header-copy-description", escaped.as_str()),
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
    // Minimal copy (30 + 4 + 20 = 54 pt) so EVERY seat in the sweep fits;
    // 54 pt is both the formula minimum and the defensive floor.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 94, 234, MAX_SEAT] {
            let props = AppearanceSettingsHeaderCopyProps {
                heading_text: "x".to_owned(),
                description_text: "y".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "appearance-settings-header-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
