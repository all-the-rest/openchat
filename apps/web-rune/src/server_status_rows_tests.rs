//! Headless tests for the `openchat-server-status-rows` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// 320 px viewport minus `SettingsLayout`'s `px-4` (16 px each side).
const NARROW_COLUMN: f32 = 288.0;

fn props_json() -> String {
    r#"{
        "versionText": "2.2.0",
        "hostText": "Host reachable",
        "dictationText": "Available",
        "documentsText": "Unavailable",
        "seat": 148
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<ServerStatusRowsState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: ServerStatusRowsProps, dark: bool) -> Runtime<ServerStatusRowsState> {
    let size = (NARROW_COLUMN, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ServerStatusRowsState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<ServerStatusRowsState>,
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

fn assert_inside_seat(rt: &Runtime<ServerStatusRowsState>, context: &str) {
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
    props.version_text = text.to_owned();
    let rt = runtime(props, dark);
    let value = elem(&rt, "server-status-row-version-value");
    assert_eq!(value.text.as_deref(), Some(text));
    assert!(!value.text_cut, "measurement of `{text}` must not be truncated");
    value.text_size.expect("laid-out text size")[0]
}

#[test]
fn parse_props_enforces_strict_five_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.version_text, "2.2.0");
    assert_eq!(parsed.host_text, "Host reachable");
    assert_eq!(parsed.dictation_text, "Available");
    assert_eq!(parsed.documents_text, "Unavailable");
    assert_eq!(parsed.seat, SEAT);
    assert_eq!((MIN_SEAT, MAX_SEAT), (148, 148));
    assert_eq!(ROWS * ROW_HEIGHT as usize, SEAT as usize);

    // Host-resolved German strings cross the boundary unchanged.
    let de = base
        .replace("\"2.2.0\"", "\"Nicht verfügbar\"")
        .replace("\"Host reachable\"", "\"Host nicht erreichbar\"")
        .replace("\"Available\"", "\"Verfügbar\"")
        .replace("\"Unavailable\"", "\"Nicht verfügbar\"");
    let de = parse_props(&de).unwrap();
    assert_eq!(de.version_text, "Nicht verfügbar");
    assert_eq!(de.host_text, "Host nicht erreichbar");
    assert_eq!(de.dictation_text, "Verfügbar");
    assert_eq!(de.documents_text, "Nicht verfügbar");

    let replace = |from: &str, to: &str| base.replace(from, to);
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `versionText`"),
        (replace("\"2.2.0\"", "\"\""), "non-empty `versionText`"),
        (replace("\"2.2.0\"", "\"   \""), "non-empty `versionText`"),
        (replace("\"2.2.0\"", "7"), "string `versionText`"),
        (replace("\"Host reachable\"", "null"), "string `hostText`"),
        (replace("\"Available\"", "true"), "string `dictationText`"),
        (replace("\"Unavailable\"", "[]"), "string `documentsText`"),
        (replace("\"hostText\": \"Host reachable\",", ""), "string `hostText`"),
        (replace("\"dictationText\": \"Available\",", ""), "string `dictationText`"),
        (replace("\"documentsText\": \"Unavailable\",", ""), "string `documentsText`"),
        (replace(",\n        \"seat\": 148", ""), "`seat`"),
        (replace("\"seat\": 148", "\"seat\": 147"), "must be the integer 148"),
        (replace("\"seat\": 148", "\"seat\": 149"), "must be the integer 148"),
        (replace("\"seat\": 148", "\"seat\": 0"), "must be the integer 148"),
        (replace("\"seat\": 148", "\"seat\": 147.5"), "must be the integer 148"),
        (replace("\"seat\": 148", "\"seat\": \"148\""), "must be the integer 148"),
        (replace("\"seat\": 148", "\"seat\": null"), "must be the integer 148"),
        (replace("\"seat\": 148", "\"seat\": true"), "must be the integer 148"),
        (
            replace("\"seat\": 148", "\"seat\": 148, \"info\": {\"host\": \"x\"}"),
            "needs exactly versionText, hostText, dictationText, documentsText and seat",
        ),
        (
            replace("\"seat\": 148", "\"seat\": 148, \"token\": \"secret\""),
            "needs exactly versionText, hostText, dictationText, documentsText and seat",
        ),
        (
            replace("\"seat\": 148", "\"seat\": 148, \"locale\": \"de\""),
            "needs exactly versionText, hostText, dictationText, documentsText and seat",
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
        assert_eq!(elem(&rt, "server-status-rows").label, None);
        assert_eq!(
            elem(&rt, "server-status-rows").test_id.as_deref(),
            Some("server-status-rows")
        );
        assert!(!rt.accessibility_json().to_string().contains("server-status-rows"));
        for host_testid in ["server-status", "status-version", "status-host", "status-dictation", "status-documents"] {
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
        assert_eq!(elem(&rt, "server-status-rows").fill, bg);
        assert_eq!(elem(&rt, "server-status-rows").effective_fill, Some(bg));
        for row in [
            "server-status-row-version",
            "server-status-row-host",
            "server-status-row-dictation",
            "server-status-row-documents",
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
fn four_row_blocks_and_separator_lines_match_exact_dl_seat() {
    let keys = [
        ("server-status-row-version", "Version", "2.2.0"),
        ("server-status-row-host", "Host reachable", "Host reachable"),
        ("server-status-row-dictation", "Dictation", "Available"),
        ("server-status-row-documents", "Documents", "Unavailable"),
    ];
    for dark in [false, true] {
        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let t = Tokens::resolve(dark);
        assert_eq!(
            elem(&rt, "server-status-rows").rect,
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
        assert_eq!(elem(&rt, "server-status-row-documents-border").rect[1] + ROW_BORDER, SEAT as f32);
        assert_inside_seat(&rt, &format!("dark={dark}"));
        assert_eq!(rt.scroll_max_f64("server-status-rows"), None);
    }
}

#[test]
fn narrow_column_fits_longest_en_and_de_label_value_combinations() {
    // Longest labels from `catalogs/app/{en,de}.json` and longest localized
    // values, plus a conservative version string; labels use the same `ROW_FONT`
    // as values, so measuring them as values bounds their rendered width.
    let labels = ["Version", "Host reachable", "Dictation", "Documents", "Diktat", "Dokumente", "Host erreichbar"];
    let values = [
        "2.2.0",
        "1.2.3-beta.1",
        "Host reachable",
        "Host not reachable",
        "Available",
        "Unavailable",
        "Host erreichbar",
        "Host nicht erreichbar",
        "Verfügbar",
        "Nicht verfügbar",
    ];
    let combos = [
        ("2.2.0", "Host reachable", "Available", "Unavailable"),
        ("1.2.3-beta.1", "Host not reachable", "Unavailable", "Unavailable"),
        ("Nicht verfügbar", "Host nicht erreichbar", "Verfügbar", "Nicht verfügbar"),
    ];
    for dark in [false, true] {
        let max_label = labels.iter().map(|s| measure_text_width(s, dark)).fold(0.0_f32, f32::max);
        let max_value = values.iter().map(|s| measure_text_width(s, dark)).fold(0.0_f32, f32::max);
        assert!(
            max_label + COLUMN_GAP + max_value <= NARROW_COLUMN,
            "worst-case row at 320 px needs {} pt > {NARROW_COLUMN} pt (dark={dark})",
            max_label + COLUMN_GAP + max_value
        );

        for (version, host, dictation, documents) in combos {
            let json = format!(
                r#"{{"versionText":"{version}","hostText":"{host}","dictationText":"{dictation}","documentsText":"{documents}","seat":148}}"#
            );
            let rt = runtime(parse_props(&json).unwrap(), dark);
            for row in [
                "server-status-row-version",
                "server-status-row-host",
                "server-status-row-dictation",
                "server-status-row-documents",
            ] {
                let label = elem(&rt, &format!("{row}-label"));
                let value = elem(&rt, &format!("{row}-value"));
                assert!(!label.text_cut && !value.text_cut, "no ellipsis in {row} (dark={dark})");
                let label_size = label.text_size.expect("label text size");
                let value_size = value.text_size.expect("value text size");
                assert!(
                    label_size[1] <= ROW_LINE + 0.5 && value_size[1] <= ROW_LINE + 0.5,
                    "single line in {row}: label={label_size:?} value={value_size:?}"
                );
                assert!(
                    label_size[0] + COLUMN_GAP + value_size[0] <= NARROW_COLUMN + 0.5,
                    "row {row} overflows {NARROW_COLUMN} pt (dark={dark}): {} + 16 + {}",
                    label_size[0],
                    value_size[0]
                );
                assert!(label.rect[0] >= 0.0 && value.rect[0] + value.rect[2] <= NARROW_COLUMN + 0.01);
            }
            assert_inside_seat(&rt, &format!("{version}/{host}/{dictation}/{documents}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("server-status-rows"), None);
        }
    }
}
