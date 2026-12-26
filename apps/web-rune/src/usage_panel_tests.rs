//! Headless tests for the `openchat-usage-panel` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;

fn props_json() -> String {
    r#"{
        "inputLabel": "Input",
        "inputValue": "1,200",
        "outputLabel": "Output",
        "outputValue": "333",
        "cachedLabel": "Cached",
        "cachedValue": "500",
        "limitLabel": "Context limit",
        "limitText": "128,000",
        "fillPermille": 13,
        "seat": 134
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<UsagePanelState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: UsagePanelProps, dark: bool) -> Runtime<UsagePanelState> {
    let size = (CANVAS_WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(UsagePanelState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn assert_opaque_clear(rt: &Runtime<UsagePanelState>, expected: Color, context: &str) {
    assert_eq!(expected.a, 1.0, "expected fill is opaque ({context})");
    let clear = rt.clear_color();
    assert!((clear[3] - 1.0).abs() < 1e-6, "canvas clear is opaque ({context})");
    let hex = expected.hex();
    let srgb = [1, 3, 5].map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap() as f32 / 255.0);
    for (i, got) in clear[..3].iter().enumerate() {
        assert!((got - srgb[i]).abs() < 1e-5, "clear color ({context}): {clear:?} vs #{}", &hex[..7]);
    }
}

fn assert_inside_seat(rt: &Runtime<UsagePanelState>, seat: i32, context: &str) {
    for element in rt.elements() {
        let r = element.rect;
        assert!(
            r[0] >= -0.01 && r[0] + r[2] <= CANVAS_WIDTH + 0.01
                && r[1] >= -0.01 && r[1] + r[3] <= seat as f32 + 0.01,
            "{} overflows {CANVAS_WIDTH}x{seat}pt ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
    }
}

#[test]
fn parse_props_requires_exact_fields_and_valid_values() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.input_value, "1,200");
    assert_eq!(parsed.cached_value, "500");
    assert_eq!(parsed.fill_permille, 13);
    assert_eq!(parsed.seat, expected_seat(true, true));
    assert_eq!((MIN_SEAT, MAX_SEAT), (expected_seat(false, false), expected_seat(true, true)));
    assert_eq!(
        (
            expected_seat(false, false),
            expected_seat(true, false),
            expected_seat(false, true),
            expected_seat(true, true)
        ),
        (92, 116, 110, 134)
    );

    let replace = |from: &str, to: &str| base.replace(from, to);
    for permille in [0, 1, 13, 500, 999, MAX_PERMILLE] {
        assert_eq!(
            parse_props(&replace("\"fillPermille\": 13", &format!("\"fillPermille\": {permille}")))
                .unwrap()
                .fill_permille,
            permille
        );
    }
    // No cached row and no fill bar: empty cached strings, -1 permille, 92 pt.
    let minimal = replace("\"cachedLabel\": \"Cached\"", "\"cachedLabel\": \"\"")
        .replace("\"cachedValue\": \"500\"", "\"cachedValue\": \"\"")
        .replace("\"fillPermille\": 13", "\"fillPermille\": -1")
        .replace("\"seat\": 134", "\"seat\": 92");
    let minimal = parse_props(&minimal).unwrap();
    assert_eq!(minimal.cached_label, "");
    assert_eq!(minimal.cached_value, "");
    assert_eq!(minimal.fill_permille, NO_FILL);
    assert_eq!(minimal.seat, 92);
    // German strings cross the boundary unchanged; the host owns formatting.
    assert_eq!(
        parse_props(&replace("\"limitText\": \"128,000\"", "\"limitText\": \"Nicht gemeldet\""))
            .unwrap()
            .limit_text,
        "Nicht gemeldet"
    );

    let bad = [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `inputLabel`"),
        (replace("\"inputLabel\": \"Input\"", "\"inputLabel\": \"\""), "non-empty `inputLabel`"),
        (replace("\"inputValue\": \"1,200\"", "\"inputValue\": \"  \""), "non-empty `inputValue`"),
        (replace("\"limitText\": \"128,000\"", "\"limitText\": 7"), "string `limitText`"),
        (replace("\"inputLabel\": \"Input\",", ""), "string `inputLabel`"),
        (replace("\"fillPermille\": 13", "\"fillPermille\": -2"), "-1..=1000"),
        (replace("\"fillPermille\": 13", "\"fillPermille\": 1001"), "-1..=1000"),
        (replace("\"fillPermille\": 13", "\"fillPermille\": 13.5"), "-1..=1000"),
        (replace("\"fillPermille\": 13", "\"fillPermille\": \"13\""), "-1..=1000"),
        (replace("\"fillPermille\": 13", "\"fillPermille\": null"), "-1..=1000"),
        (replace("\"seat\": 134", "\"seat\": 91"), "92..=134"),
        (replace("\"seat\": 134", "\"seat\": 135"), "92..=134"),
        (replace("\"seat\": 134", "\"seat\": 134.5"), "92..=134"),
        (replace("\"seat\": 134", "\"seat\": \"134\""), "92..=134"),
        (replace("\"seat\": 134", "\"seat\": 134, \"sessionID\": \"ses_1\""), "exactly ten props"),
        (replace("\"seat\": 134", "\"seat\": 134, \"credential\": \"secret\""), "exactly ten props"),
        (replace("\"cachedLabel\": \"Cached\"", "\"cachedLabel\": \"\""), "must both be empty"),
        (replace("\"cachedValue\": \"500\"", "\"cachedValue\": \"\""), "must both be empty"),
        (replace("\"seat\": 134", "\"seat\": 110"), "must match the row and fill layout"),
        (base.replace(",\n        \"seat\": 134", ""), "92..=134"),
    ];
    for (json, expected) in bad {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}`");
    }
}

#[test]
fn a11y_mirror_is_pruned_and_adds_no_tab_stops() {
    for has_cached in [false, true] {
        for fill_permille in [NO_FILL, 13] {
            for dark in [false, true] {
                let mut props = parse_props(&props_json()).unwrap();
                props.cached_label = has_cached.then(|| "Cached".to_owned()).unwrap_or_default();
                props.cached_value = has_cached.then(|| "500".to_owned()).unwrap_or_default();
                props.fill_permille = fill_permille;
                props.seat = expected_seat(has_cached, fill_permille >= 0);
                let mut rt = runtime(props.clone(), dark);
                rt.set_tab_visits_controls(true);

                let raw = rt.a11y_json();
                let entries: Vec<Value> = rune_json::parse_owned(&raw).unwrap().into_array().unwrap();
                assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
                assert!(!raw.contains("Input"), "the host <dl> owns the text");
                assert!(!rt.accessibility_json().to_string().contains("usage-panel"));
                assert_eq!(elem(&rt, "usage-panel-island").label, None);
                assert_eq!(elem(&rt, "usage-panel-island").test_id.as_deref(), Some("usage-panel-island"));
                for host_testid in ["usage-input", "usage-output", "usage-cached", "usage-limit"] {
                    assert!(rt.elements().iter().all(|el| el.test_id.as_deref() != Some(host_testid)));
                }
                for _ in 0..3 {
                    rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                    rt.frame(DT);
                }
                assert!(rt.elements().iter().all(|el| !el.focusable && !el.focused), "no tab stops");
            }
        }
    }
}

#[test]
fn clear_color_is_opaque_and_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = panel_fill(&t);
        let track = track_fill(&t);
        let label = label_ink(&t);
        let value = value_ink(&t, "128,000");
        let placeholder = value_ink(&t, crate::t!("usage.notReportedShort"));
        assert_eq!([bg.a, track.a, label.a, value.a, placeholder.a, t.accent().a], [1.0; 6]);
        for (ink, name) in [(label, "label"), (value, "value"), (placeholder, "placeholder")] {
            assert!(
                t.contrast(ink, bg) >= MIN_TEXT_CONTRAST,
                "{name} ink on bg_elevated in dark={dark}: {:.2}",
                t.contrast(ink, bg)
            );
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "usage-panel-island");
        assert_eq!(root.fill, bg);
        assert_eq!(root.effective_fill, Some(bg));
        assert_eq!(root.radius, t.radius_sm());
        assert_eq!(elem(&rt, "usage-panel-fill-track").fill, track);
        assert_eq!(elem(&rt, "usage-panel-fill-bar").fill, t.accent());
        assert_eq!(elem(&rt, "usage-panel-row-input-label").text_color, Some(label));
        assert_eq!(elem(&rt, "usage-panel-row-input-value").text_color, Some(value));
        assert_eq!(
            elem(&rt, "usage-panel-row-limit-value").text.as_deref(),
            Some("128,000")
        );
        assert_opaque_clear(&rt, bg, &format!("dark={dark}"));
    }
}

#[test]
fn rows_and_fill_fit_the_exact_formula_seats() {
    for has_cached in [false, true] {
        for fill_permille in [NO_FILL, 0, 13, MAX_PERMILLE] {
            let has_fill = fill_permille >= 0;
            for dark in [false, true] {
                let mut props = parse_props(&props_json()).unwrap();
                props.cached_label = has_cached.then(|| "Cached".to_owned()).unwrap_or_default();
                props.cached_value = has_cached.then(|| "500".to_owned()).unwrap_or_default();
                props.fill_permille = fill_permille;
                props.seat = expected_seat(has_cached, has_fill);
                let seat = props.seat;
                let rt = runtime(props, dark);
                let rows = if has_cached { 4 } else { 3 };
                let row_block = rows * ROW_HEIGHT as i32 + (rows - 1) * ROW_GAP as i32;

                assert_eq!(elem(&rt, "usage-panel-island").rect, [0.0, 0.0, CANVAS_WIDTH, seat as f32]);
                let keys = ["usage-panel-row-input", "usage-panel-row-output"];
                let mut expected_keys = keys.to_vec();
                if has_cached {
                    expected_keys.push("usage-panel-row-cached");
                }
                expected_keys.push("usage-panel-row-limit");
                for (index, key) in expected_keys.iter().enumerate() {
                    let row = elem(&rt, key);
                    assert_eq!(
                        row.rect,
                        [
                            PANEL_PAD,
                            PANEL_PAD + (index as f32) * (ROW_HEIGHT + ROW_GAP),
                            CONTENT_WIDTH,
                            ROW_HEIGHT
                        ],
                        "{key} sits in its grid slot (dark={dark})"
                    );
                    for suffix in ["-label", "-value"] {
                        let e = elem(&rt, &format!("{key}{suffix}"));
                        assert_eq!(e.text_style.map(|s| (s.size, s.weight, s.line_height)), Some((14.0, 400.0, 20.0)));
                        assert!(e.rect[0] >= PANEL_PAD - 0.01 && e.rect[0] + e.rect[2] <= PANEL_PAD + CONTENT_WIDTH + 0.01);
                    }
                }
                if has_fill {
                    assert_eq!(
                        elem(&rt, "usage-panel-fill-track").rect,
                        [PANEL_PAD, PANEL_PAD + row_block as f32 + FILL_GAP, CONTENT_WIDTH, FILL_HEIGHT]
                    );
                    let bar = elem(&rt, "usage-panel-fill-bar");
                    let expected_w = CONTENT_WIDTH * fill_permille as f32 / MAX_PERMILLE as f32;
                    assert!((bar.rect[2] - expected_w).abs() < 1.0, "bar {} ~= {expected_w} for {fill_permille}‰", bar.rect[2]);
                } else {
                    assert!(rt.elements().iter().all(|el| el.key.as_deref() != Some("usage-panel-fill-track")));
                }
                assert_inside_seat(&rt, seat, &format!("cached={has_cached}, fill={fill_permille}, dark={dark}"));
                assert_eq!(rt.scroll_max_f64("usage-panel-island"), None);
            }
        }
    }
}
