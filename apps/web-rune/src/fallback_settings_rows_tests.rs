//! Headless tests for the `openchat-fallback-settings-rows` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// 320 px viewport minus `SettingsLayout`'s `px-4` (16 px each side).
const NARROW_COLUMN: f32 = 288.0;

fn props_json() -> String {
    r#"{
        "capText": "3 paid turns per day",
        "paidTodayText": "2",
        "turnsTodayText": "4",
        "seat": 111
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<FallbackSettingsRowsState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: FallbackSettingsRowsProps, dark: bool) -> Runtime<FallbackSettingsRowsState> {
    let size = (NARROW_COLUMN, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(FallbackSettingsRowsState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<FallbackSettingsRowsState>,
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

fn assert_inside_seat(rt: &Runtime<FallbackSettingsRowsState>, context: &str) {
    for element in rt.elements() {
        let r = element.rect;
        assert!(
            r[0] >= -0.01
                && r[0] + r[2] <= NARROW_COLUMN + 0.01
                && r[1] >= -0.01
                && r[1] + r[3] <= SEAT as f32 + 0.01,
            "{} overflows {NARROW_COLUMN}x{SEAT}pt ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
    }
}

/// Measures the laid-out width of one host-resolved string under the same
/// `ROW_FONT` by placing it in the first value slot of a scratch runtime.
fn measure_text_width(text: &str, dark: bool) -> f32 {
    let mut props = parse_props(&props_json()).unwrap();
    props.cap_text = text.to_owned();
    let rt = runtime(props, dark);
    let value = elem(&rt, "fallback-settings-row-cap-value");
    assert_eq!(value.text.as_deref(), Some(text));
    assert!(!value.text_cut, "measurement of `{text}` must not be truncated");
    value.text_size.expect("laid-out text size")[0]
}

#[test]
fn parse_props_enforces_strict_four_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.cap_text, "3 paid turns per day");
    assert_eq!(parsed.paid_today_text, "2");
    assert_eq!(parsed.turns_today_text, "4");
    assert_eq!(parsed.seat, SEAT);
    assert_eq!((MIN_SEAT, MAX_SEAT), (111, 111));
    assert_eq!(ROWS * ROW_HEIGHT as usize, SEAT as usize);

    // Host-resolved German strings cross the boundary unchanged.
    let de = base
        .replace("\"3 paid turns per day\"", "\"3 kostenpflichtige Turns pro Tag\"")
        .replace("\"2\"", "\"12\"")
        .replace("\"4\"", "\"34\"");
    let de = parse_props(&de).unwrap();
    assert_eq!(de.cap_text, "3 kostenpflichtige Turns pro Tag");
    assert_eq!(de.paid_today_text, "12");
    assert_eq!(de.turns_today_text, "34");

    let replace = |from: &str, to: &str| base.replace(from, to);
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `capText`"),
        (replace("\"3 paid turns per day\"", "\"\""), "non-empty `capText`"),
        (replace("\"3 paid turns per day\"", "\"   \""), "non-empty `capText`"),
        (replace("\"3 paid turns per day\"", "3"), "string `capText`"),
        (replace("\"2\"", "null"), "string `paidTodayText`"),
        (replace("\"4\"", "true"), "string `turnsTodayText`"),
        (replace("\"paidTodayText\": \"2\",", ""), "string `paidTodayText`"),
        (replace("\"turnsTodayText\": \"4\",", ""), "string `turnsTodayText`"),
        (replace(",\n        \"seat\": 111", ""), "`seat`"),
        (replace("\"seat\": 111", "\"seat\": 110"), "must be the integer 111"),
        (replace("\"seat\": 111", "\"seat\": 112"), "must be the integer 111"),
        (replace("\"seat\": 111", "\"seat\": 0"), "must be the integer 111"),
        (replace("\"seat\": 111", "\"seat\": 110.5"), "must be the integer 111"),
        (replace("\"seat\": 111", "\"seat\": \"111\""), "must be the integer 111"),
        (replace("\"seat\": 111", "\"seat\": null"), "must be the integer 111"),
        (replace("\"seat\": 111", "\"seat\": true"), "must be the integer 111"),
        (
            replace("\"seat\": 111", "\"seat\": 111, \"chain\": []"),
            "needs exactly capText, paidTodayText, turnsTodayText and seat",
        ),
        (
            replace("\"seat\": 111", "\"seat\": 111, \"token\": \"secret\""),
            "needs exactly capText, paidTodayText, turnsTodayText and seat",
        ),
        (
            replace("\"seat\": 111", "\"seat\": 111, \"locale\": \"de\""),
            "needs exactly capText, paidTodayText, turnsTodayText and seat",
        ),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}`");
    }
}

#[test]
fn a11y_mirror_prunes_the_island_and_adds_no_tab_stops() {
    for dark in [false, true] {
        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> = rune_json::parse_owned(&raw)
            .expect("a11y_json is valid")
            .into_array()
            .expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert_eq!(elem(&rt, "fallback-settings-rows").label, None);
        assert_eq!(
            elem(&rt, "fallback-settings-rows").test_id.as_deref(),
            Some("fallback-settings-rows")
        );
        assert!(!rt.accessibility_json().to_string().contains("fallback-settings-rows"));
        for host_testid in [
            "fallback-settings",
            "fallback-status",
            "fallback-retry",
            "fallback-chain",
            "fallback-cap",
            "fallback-paid-today",
            "fallback-turns-today",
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
            "focus stays on the host (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = fill(&t);
        let sep = separator(&t);
        let label = label_ink(&t);
        let value = value_ink(&t);
        assert_eq!(bg, t.bg_app());
        assert_eq!(sep, opaque_over(t.border_subtle(), bg));
        assert_eq!(label, t.text_primary());
        assert_eq!(value, t.text_primary());
        assert_eq!([bg.a, sep.a, label.a, value.a], [1.0; 4]);

        for (ink, name) in [(label, "label"), (value, "value")] {
            let ratio = t.contrast(ink, bg);
            assert!(ratio >= MIN_TEXT_CONTRAST, "{name} ink in dark={dark}: {ratio:.3}:1");
            assert!(
                (ratio - if dark { 15.927 } else { 18.944 }).abs() < 0.01,
                "measured contrast of {name} ink in dark={dark}: {ratio:.3}:1"
            );
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        assert_eq!(elem(&rt, "fallback-settings-rows").fill, bg);
        assert_eq!(elem(&rt, "fallback-settings-rows").effective_fill, Some(bg));
        for row in [
            "fallback-settings-row-cap",
            "fallback-settings-row-paid-today",
            "fallback-settings-row-turns-today",
        ] {
            assert_eq!(elem(&rt, &format!("{row}-label")).text_color, Some(label));
            assert_eq!(elem(&rt, &format!("{row}-value")).text_color, Some(value));
            assert_eq!(
                elem(&rt, &format!("{row}-border")).fill,
                sep,
                "opaque separator in dark={dark}"
            );
        }
        assert_opaque_clear(&rt, bg, &format!("dark={dark}"));
    }
}

#[test]
fn three_row_blocks_and_separator_lines_match_exact_dl_seat() {
    let keys = [
        ("fallback-settings-row-cap", "Paid-turn cap", "3 paid turns per day"),
        ("fallback-settings-row-paid-today", "Paid turns today", "2"),
        ("fallback-settings-row-turns-today", "Turns today", "4"),
    ];
    for dark in [false, true] {
        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let t = Tokens::resolve(dark);
        assert_eq!(
            elem(&rt, "fallback-settings-rows").rect,
            [0.0, 0.0, NARROW_COLUMN, SEAT as f32]
        );

        for (index, (key, label, value)) in keys.iter().enumerate() {
            let top = (index as f32) * ROW_HEIGHT;
            assert_eq!(elem(&rt, *key).rect, [0.0, top, NARROW_COLUMN, ROW_HEIGHT]);
            assert_eq!(
                elem(&rt, &format!("{key}-line")).rect,
                [0.0, top, NARROW_COLUMN, ROW_CONTENT]
            );
            assert_eq!(
                elem(&rt, &format!("{key}-border")).rect,
                [0.0, top + ROW_CONTENT, NARROW_COLUMN, ROW_BORDER],
                "separator {index} repaints the host border-b at y={}",
                top + ROW_CONTENT
            );
            assert_eq!(
                elem(&rt, &format!("{key}-border")).effective_fill,
                Some(separator(&t))
            );

            let label_el = elem(&rt, &format!("{key}-label"));
            let value_el = elem(&rt, &format!("{key}-value"));
            assert_eq!(label_el.text.as_deref(), Some(*label));
            assert_eq!(value_el.text.as_deref(), Some(*value));
            assert_eq!(
                label_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((14.0, 400.0, 20.0))
            );
            assert_eq!(
                value_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((14.0, 400.0, 20.0))
            );
            for text_el in [&label_el, &value_el] {
                assert!(
                    text_el.rect[1] >= top && text_el.rect[1] + text_el.rect[3] <= top + ROW_CONTENT,
                    "text stays inside the 36 pt content box: {:?}",
                    text_el.rect
                );
                assert!(
                    text_el.text_size.expect("text size")[1] <= ROW_LINE + 0.5,
                    "single line"
                );
                assert!(!text_el.text_cut);
            }
        }
        assert_eq!(elem(&rt, "fallback-settings-row-turns-today-border").rect[1] + ROW_BORDER, SEAT as f32);
        assert_inside_seat(&rt, &format!("dark={dark}"));
        assert_eq!(rt.scroll_max_f64("fallback-settings-rows"), None);
    }
}

#[test]
fn narrow_column_fits_longest_en_and_de_label_value_combinations() {
    // All labels from `catalogs/app/{en,de}.json` and the longest localized
    // cap values plus conservative counter strings; labels use the same
    // `ROW_FONT` as values, so measuring them as values bounds their width.
    let labels = [
        "Paid-turn cap",
        "Paid turns today",
        "Turns today",
        "Limit für kostenpflichtige Turns",
        "Kostenpflichtige Turns heute",
        "Turns heute",
    ];
    let values = [
        "Off",
        "Aus",
        "3 paid turns per day",
        "12 paid turns per day",
        "3 kostenpflichtige Turns pro Tag",
        "12 kostenpflichtige Turns pro Tag",
        "2",
        "34",
        "999",
    ];
    // `(cap, paidToday, turnsToday, expect_no_ellipsis)`: the German cap row
    // ("Limit für kostenpflichtige Turns" + a long localized cap value) needs
    // ~444 pt > 288 pt, so the host `<dt>`/`<dd>` and island label truncate it
    // to keep all three rows at the fixed 37 pt single-line height.
    let combos = [
        ("Off", "0", "1", true),
        ("3 paid turns per day", "2", "4", true),
        ("12 paid turns per day", "12", "34", true),
        ("3 kostenpflichtige Turns pro Tag", "12", "34", false),
        ("12 kostenpflichtige Turns pro Tag", "999", "999", false),
    ];
    for dark in [false, true] {
        let max_label = labels.iter().map(|s| measure_text_width(s, dark)).fold(0.0_f32, f32::max);
        let max_value = values.iter().map(|s| measure_text_width(s, dark)).fold(0.0_f32, f32::max);
        // No value is ever truncated: the longest localized cap value fits the
        // 288 pt column, and counters are much shorter. The longest label alone
        // fits too, but paired with the longest cap value it exceeds 288 pt and
        // is truncated with an ellipsis (single line, inside the 37 pt row).
        assert!(max_value <= NARROW_COLUMN, "longest value {max_value:.2} pt overflows (dark={dark})");
        assert!(max_label <= NARROW_COLUMN, "longest label {max_label:.2} pt overflows (dark={dark})");
        assert!(
            max_label + COLUMN_GAP + max_value > NARROW_COLUMN,
            "the German cap pair is expected to truncate in the 288 pt column (dark={dark})"
        );

        for (cap, paid, turns, expect_no_ellipsis) in combos {
            let json = format!(
                r#"{{"capText":"{cap}","paidTodayText":"{paid}","turnsTodayText":"{turns}","seat":111}}"#
            );
            let rt = runtime(parse_props(&json).unwrap(), dark);
            for row in [
                "fallback-settings-row-cap",
                "fallback-settings-row-paid-today",
                "fallback-settings-row-turns-today",
            ] {
                let label = elem(&rt, &format!("{row}-label"));
                let value = elem(&rt, &format!("{row}-value"));
                let label_size = label.text_size.expect("label text size");
                let value_size = value.text_size.expect("value text size");
                assert!(!value.text_cut, "value in {row} must not truncate (dark={dark})");
                assert!(
                    label_size[1] <= ROW_LINE + 0.5 && value_size[1] <= ROW_LINE + 0.5,
                    "single line in {row}: label={label_size:?} value={value_size:?}"
                );
                assert!(label.rect[0] >= 0.0 && value.rect[0] + value.rect[2] <= NARROW_COLUMN + 0.01);
                if expect_no_ellipsis {
                    assert!(!label.text_cut, "no ellipsis in {row} (dark={dark})");
                    assert!(
                        label_size[0] + COLUMN_GAP + value_size[0] <= NARROW_COLUMN + 0.5,
                        "row {row} overflows {NARROW_COLUMN} pt (dark={dark}): {} + 16 + {}",
                        label_size[0],
                        value_size[0]
                    );
                } else if row == "fallback-settings-row-cap" {
                    assert!(label.text_cut, "long German cap label truncates (dark={dark})");
                }
            }
            assert_inside_seat(&rt, &format!("{cap}/{paid}/{turns}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("fallback-settings-rows"), None);
        }
    }
}
