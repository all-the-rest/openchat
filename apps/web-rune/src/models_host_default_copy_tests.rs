//! Headless tests for the `openchat-models-host-default-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest 288 pt column shared by `ModelsSettings` (320 px viewport − 32 pt
/// `SettingsLayout` `px-4`).
const NARROW_WIDTH: f32 = 288.0;
/// 390 px viewport with the same 32 pt horizontal inset.
const PHONE_WIDTH: f32 = 358.0;

const HEADING_EN: &str = "Host default model";
const MODEL_EN: &str = "Not set";
const HINT_EN: &str =
    "OpenCode chooses this on the host. Change it in the OpenCode configuration; OpenChat only reads it.";
const HEADING_DE: &str = "Standardmodell des Hosts";
const MODEL_DE: &str = "Nicht gesetzt";
const HINT_DE: &str =
    "OpenCode legt das auf dem Host fest. Ändere es in der OpenCode-Konfiguration; OpenChat liest es nur.";
const MODEL_EN_UNAVAILABLE: &str = "The host default could not be read.";
const MODEL_DE_UNAVAILABLE: &str = "Das Standardmodell des Hosts konnte nicht gelesen werden.";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "headingText": "Host default model",
    "modelText": "Not set",
    "hintText": "OpenCode chooses this on the host. Change it in the OpenCode configuration; OpenChat only reads it.",
    "seat": 157
}"#
    .to_owned()
}

fn elem(rt: &Runtime<ModelsHostDefaultCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: ModelsHostDefaultCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<ModelsHostDefaultCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ModelsHostDefaultCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: ModelsHostDefaultCopyProps, dark: bool) -> Runtime<ModelsHostDefaultCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<ModelsHostDefaultCopyState>,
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
    rt: &Runtime<ModelsHostDefaultCopyState>,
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
    assert_eq!(text_in(en, key("settings.hostDefault")), HEADING_EN);
    assert_eq!(text_in(en, key("settings.hostDefaultUnset")), MODEL_EN);
    assert_eq!(text_in(en, key("settings.hostDefaultUnavailable")), MODEL_EN_UNAVAILABLE);
    assert_eq!(text_in(en, key("settings.hostDefaultHint")), HINT_EN);
    assert_eq!(text_in(de, key("settings.hostDefault")), HEADING_DE);
    assert_eq!(text_in(de, key("settings.hostDefaultUnset")), MODEL_DE);
    assert_eq!(text_in(de, key("settings.hostDefaultUnavailable")), MODEL_DE_UNAVAILABLE);
    assert_eq!(text_in(de, key("settings.hostDefaultHint")), HINT_DE);
}

#[test]
fn parse_props_enforces_strict_four_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, ModelsHostDefaultCopyProps {
        heading_text: HEADING_EN.to_owned(),
        model_text: MODEL_EN.to_owned(),
        hint_text: HINT_EN.to_owned(),
        seat: 157,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (69, 240));
    assert_eq!((HEADING_COLUMNS, MODEL_COLUMNS, HINT_COLUMNS), (16, 16, 22));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let heading_quoted = format!("\"{HEADING_EN}\"");
    let model_quoted = format!("\"{MODEL_EN}\"");
    let hint_quoted = format!("\"{HINT_EN}\"");
    let heading_field = format!("\"headingText\": {heading_quoted},");
    let model_field = format!("\"modelText\": {model_quoted},");
    let hint_field = format!("\"hintText\": {hint_quoted},");

    // Host-resolved German strings and their exact seat cross the boundary unchanged.
    // The DE fixture replaces every text AND the seat (157 -> 217 for the longer
    // unavailable model label), mirroring the host's dynamic apply_props update.
    let de = replace(&heading_quoted, &format!("\"{HEADING_DE}\""))
        .replace(&model_quoted, &format!("\"{MODEL_DE_UNAVAILABLE}\""))
        .replace(&hint_quoted, &format!("\"{HINT_DE}\""))
        .replace("\"seat\": 157", "\"seat\": 217");
    let de = parse_props(&de).unwrap();
    assert_eq!(
        (de.heading_text.as_str(), de.model_text.as_str(), de.hint_text.as_str(), de.seat),
        (HEADING_DE, MODEL_DE_UNAVAILABLE, HINT_DE, 217)
    );
    let de_unset = replace(&heading_quoted, &format!("\"{HEADING_DE}\""))
        .replace(&model_quoted, &format!("\"{MODEL_DE}\""))
        .replace(&hint_quoted, &format!("\"{HINT_DE}\""))
        .replace("\"seat\": 157", "\"seat\": 157");
    let de_unset = parse_props(&de_unset).unwrap();
    assert_eq!((de_unset.model_text.as_str(), de_unset.seat), (MODEL_DE, 157));

    for seat in [MIN_SEAT, 157, 197, 217, 239, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 157", &format!("\"seat\": {seat}")))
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
        (replace(&model_quoted, "\"\""), "non-empty `modelText`"),
        (replace(&model_quoted, "\" \""), "non-empty `modelText`"),
        (replace(&model_quoted, "null"), "string `modelText`"),
        (replace(&model_field, ""), "string `modelText`"),
        (replace(&hint_quoted, "\"\""), "non-empty `hintText`"),
        (replace(&hint_quoted, "\" \""), "non-empty `hintText`"),
        (replace(&hint_quoted, "false"), "string `hintText`"),
        (replace(&hint_field, ""), "string `hintText`"),
        (replace("\"seat\": 157", "\"seat\": 68"), "69..=240"),
        (replace("\"seat\": 157", "\"seat\": 241"), "69..=240"),
        (replace("\"seat\": 157", "\"seat\": 0"), "69..=240"),
        (replace("\"seat\": 157", "\"seat\": -157"), "69..=240"),
        (replace("\"seat\": 157", "\"seat\": 157.5"), "69..=240"),
        (replace("\"seat\": 157", "\"seat\": \"157\""), "69..=240"),
        (replace("\"seat\": 157", "\"seat\": null"), "69..=240"),
        (replace("\"seat\": 157", "\"seat\": true"), "69..=240"),
        (base.replace(",\n    \"seat\": 157", ""), "69..=240"),
        (
            replace("\"seat\": 157", "\"seat\": 157, \"modelId\": \"gpt-x\""),
            "exactly headingText, modelText, hintText and seat",
        ),
        (
            replace("\"seat\": 157", "\"seat\": 157, \"providerName\": \"OpenAI\""),
            "exactly headingText, modelText, hintText and seat",
        ),
        (
            replace("\"seat\": 157", "\"seat\": 157, \"setDefault\": true"),
            "exactly headingText, modelText, hintText and seat",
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
            !raw.contains(HEADING_EN) && !raw.contains(MODEL_EN) && !raw.contains(HINT_EN),
            "the host section owns the accessible text"
        );
        assert!(
            !rt.accessibility_json().to_string().contains("models-host-default-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "models-host-default-copy").label, None);
        assert_eq!(
            elem(&rt, "models-host-default-copy").test_id.as_deref(),
            Some("models-host-default-copy")
        );
        assert_eq!(elem(&rt, "models-host-default-copy-heading").text.as_deref(), Some(HEADING_EN));
        assert_eq!(elem(&rt, "models-host-default-copy-model").text.as_deref(), Some(MODEL_EN));
        assert_eq!(elem(&rt, "models-host-default-copy-hint").text.as_deref(), Some(HINT_EN));
        for host_testid in [
            "settings-models",
            "host-default",
            "host-default-model",
            "models-status",
            "models-retry",
            "model-row",
            "model-set-default",
            "model-clear-default",
            "models-settings-header-copy",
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
            "the select, buttons and retry stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_every_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let heading = heading_ink(&t);
        let model = model_ink(&t);
        let hint = hint_ink(&t);
        assert_eq!(background, t.bg_app());
        assert_eq!(heading, t.text_secondary());
        assert_eq!(model, t.text_secondary());
        assert_eq!([background.a, heading.a, model.a, hint.a], [1.0; 4]);

        for (name, ink) in [("heading", heading), ("model", model), ("hint", hint)] {
            assert!(
                t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
                "{name} AA on bg_app in dark={dark}: {:.3}:1",
                t.contrast(ink, background)
            );
        }
        if t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST {
            assert_ne!(hint, t.text_muted(), "hint ink darkened in dark={dark}");
        } else {
            assert_eq!(hint, t.text_muted(), "raw muted already clears AA in dark={dark}");
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        assert_eq!(elem(&rt, "models-host-default-copy").fill, background);
        assert_eq!(elem(&rt, "models-host-default-copy").effective_fill, Some(background));
        assert_eq!(elem(&rt, "models-host-default-copy-heading").text_color, Some(heading));
        assert_eq!(elem(&rt, "models-host-default-copy-model").text_color, Some(model));
        assert_eq!(elem(&rt, "models-host-default-copy-hint").text_color, Some(hint));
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
            (demo.heading_text.as_str(), demo.model_text.as_str(), demo.hint_text.as_str()),
            (HEADING_EN, MODEL_EN, HINT_EN)
        );
        assert_eq!(
            host_seat(&demo.heading_text, &demo.model_text, &demo.hint_text),
            Some(demo.seat)
        );
        assert_eq!(demo.seat, 157);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from the en/de catalogs at 16 heading/model and 22 hint
    // conservative columns:
    // en unset: heading 18 -> 2, model 7 -> 1, hint 99 -> 5
    //   => 40 + 8 + 20 + 4 + 85 = 157
    // de unset: heading 24 -> 2, model 13 -> 1, hint 100 -> 5
    //   => 40 + 8 + 20 + 4 + 85 = 157
    // en unavailable: 18 -> 2, 35 -> 3, 99 -> 5 => 40 + 8 + 60 + 4 + 85 = 197
    // de unavailable: 24 -> 2, 57 -> 4, 100 -> 5 => 40 + 8 + 80 + 4 + 85 = 217
    assert_eq!(
        (HEADING_EN.chars().count(), MODEL_EN.chars().count(), HINT_EN.chars().count()),
        (18, 7, 99)
    );
    assert_eq!(
        (HEADING_DE.chars().count(), MODEL_DE.chars().count(), HINT_DE.chars().count()),
        (24, 13, 100)
    );
    assert_eq!(host_seat(HEADING_EN, MODEL_EN, HINT_EN), Some(157));
    assert_eq!(host_seat(HEADING_DE, MODEL_DE, HINT_DE), Some(157));
    assert_eq!(host_seat(HEADING_EN, MODEL_EN_UNAVAILABLE, HINT_EN), Some(197));
    assert_eq!(host_seat(HEADING_DE, MODEL_DE_UNAVAILABLE, HINT_DE), Some(217));
    for (heading, model, hint, h, m, t) in [
        (HEADING_EN, MODEL_EN, HINT_EN, 2, 1, 5),
        (HEADING_DE, MODEL_DE, HINT_DE, 2, 1, 5),
        (HEADING_EN, MODEL_EN_UNAVAILABLE, HINT_EN, 2, 3, 5),
        (HEADING_DE, MODEL_DE_UNAVAILABLE, HINT_DE, 2, 4, 5),
    ] {
        assert_eq!(heading.chars().count().div_ceil(HEADING_COLUMNS).max(1), h);
        assert_eq!(model.chars().count().div_ceil(MODEL_COLUMNS).max(1), m);
        assert_eq!(hint.chars().count().div_ceil(HINT_COLUMNS).max(1), t);
    }
    // Minimum one heading line + mt-2 + one model line + mt-1 + one hint line
    // = 20 + 8 + 20 + 4 + 17 = 69, which equals the defensive floor.
    assert_eq!(host_seat("x", "y", "z"), Some(MIN_SEAT));
    assert_eq!(host_seat("", "", ""), Some(MIN_SEAT));

    // Cap boundary (20*h + 8 + 20*m + 4 + 17*t <= 240):
    // 11 hint lines -> 239 mounts; 12 -> 256 does not.
    assert_eq!(host_seat("x", "y", &"x".repeat(HINT_COLUMNS * 11)), Some(239));
    assert_eq!(host_seat("x", "y", &"x".repeat(HINT_COLUMNS * 12)), None);
    // 9 model lines with a one-line hint -> 229 mounts; 10 -> 249 does not.
    assert_eq!(host_seat("x", &"x".repeat(MODEL_COLUMNS * 9), "z"), Some(229));
    assert_eq!(host_seat("x", &"x".repeat(MODEL_COLUMNS * 10), "z"), None);
    // 9 heading lines with a one-line model and hint -> 229 mounts; 10 -> 249.
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 9), "y", "z"), Some(229));
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 10), "y", "z"), None);
    assert_eq!(host_seat("x", &"x".repeat(1_000), "z"), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400), "y", "z"), None);
        assert_eq!(host_seat("x", &glyph.repeat(400), "z"), None);
        assert_eq!(host_seat("x", "y", &glyph.repeat(600)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for (heading, model, hint, seat) in [
        (HEADING_EN, MODEL_EN, HINT_EN, 157),
        (HEADING_DE, MODEL_DE, HINT_DE, 157),
        (HEADING_EN, MODEL_EN_UNAVAILABLE, HINT_EN, 197),
        (HEADING_DE, MODEL_DE_UNAVAILABLE, HINT_DE, 217),
    ] {
        let props = ModelsHostDefaultCopyProps {
            heading_text: heading.to_owned(),
            model_text: model.to_owned(),
            hint_text: hint.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(
                elem(&rt, "models-host-default-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]
            );
            let heading_el = elem(&rt, "models-host-default-copy-heading");
            let model_el = elem(&rt, "models-host-default-copy-model");
            let hint_el = elem(&rt, "models-host-default-copy-hint");

            assert_eq!(heading_el.text.as_deref(), Some(heading));
            assert_eq!(model_el.text.as_deref(), Some(model));
            assert_eq!(hint_el.text.as_deref(), Some(hint));
            assert_eq!(
                heading_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((HEADING_FONT.size, HEADING_FONT.weight, HEADING_FONT.line_height))
            );
            assert_eq!(
                model_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((MODEL_FONT.size, MODEL_FONT.weight, MODEL_FONT.line_height))
            );
            assert_eq!(
                hint_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((HINT_FONT.size, HINT_FONT.weight, HINT_FONT.line_height))
            );
            assert_eq!(heading_el.text_color, Some(heading_ink(&t)));
            assert_eq!(model_el.text_color, Some(model_ink(&t)));
            assert_eq!(hint_el.text_color, Some(hint_ink(&t)));

            // Top-aligned: heading at y=0, model follows by mt-2, hint by mt-1.
            assert_eq!(heading_el.rect[0], 0.0, "heading left-aligned (dark={dark})");
            assert_eq!(heading_el.rect[1], 0.0, "heading top-aligned (dark={dark}, {heading})");
            assert_eq!(model_el.rect[0], 0.0);
            assert!(
                (model_el.rect[1]
                    - (heading_el.rect[1] + heading_el.rect[3] + MODEL_MARGIN))
                    .abs()
                    < 0.5,
                "model follows heading by mt-2 (dark={dark}, {heading}): heading={:?} model={:?}",
                heading_el.rect,
                model_el.rect
            );
            assert_eq!(hint_el.rect[0], 0.0);
            assert!(
                (hint_el.rect[1] - (model_el.rect[1] + model_el.rect[3] + HINT_MARGIN)).abs()
                    < 0.5,
                "hint follows model by mt-1 (dark={dark}, {model}): model={:?} hint={:?}",
                model_el.rect,
                hint_el.rect
            );

            for text_el in [&heading_el, &model_el, &hint_el] {
                assert!(!text_el.truncate && !text_el.text_cut,
                    "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}", text_el.text);
                let size = text_el.text_size.expect("laid-out text size");
                assert!(size[1] <= text_el.rect[3] + 1.0,
                    "every wrapped line fits its box (dark={dark}): {size:?} vs {:?}", text_el.rect);
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow copy {heading} / {model} / {} chars, dark={dark}", hint.chars().count()));
            assert_eq!(rt.scroll_max_f64("models-host-default-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t), &format!("narrow copy {model}, dark={dark}"));

            // The same seat also fits a 390 px viewport (358 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            for key in [
                "models-host-default-copy-heading",
                "models-host-default-copy-model",
                "models-host-default-copy-hint",
            ] {
                let text_el = elem(&wide, key);
                assert!(!text_el.truncate && !text_el.text_cut, "no clipped lines at 390 px");
            }
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px copy {model}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("models-host-default-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    let model = "Ada's & Bob's very long display model name with & symbols";
    let props = ModelsHostDefaultCopyProps {
        heading_text: HEADING_DE.to_owned(),
        model_text: model.to_owned(),
        hint_text: HINT_DE.to_owned(),
        seat: host_seat(HEADING_DE, model, HINT_DE).unwrap(),
    };
    assert!(props.seat <= MAX_SEAT);
    let escaped = model.replace('&', "&amp;").replace('\'', "&#39;");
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
            ("models-host-default-copy-heading", HEADING_DE),
            ("models-host-default-copy-model", escaped.as_str()),
            ("models-host-default-copy-hint", HINT_DE),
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
    // Minimal copy (20 + 8 + 20 + 4 + 17 = 69 pt) so EVERY seat in the sweep
    // fits; 69 pt is both the formula minimum and the defensive floor.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 157, 200, MAX_SEAT] {
            let props = ModelsHostDefaultCopyProps {
                heading_text: "x".to_owned(),
                model_text: "y".to_owned(),
                hint_text: "z".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(
                elem(&rt, "models-host-default-copy").rect,
                [0.0, 0.0, PHONE_WIDTH, seat as f32]
            );
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
