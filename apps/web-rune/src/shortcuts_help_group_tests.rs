//! Headless tests for the `openchat-shortcuts-help-group` Rune island (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;

/// Mirrors `SHORTCUT_GROUPS` / `SHORTCUTS` in `apps/web/src/components/shortcuts.ts`.
const GROUPS: [(&str, &str, &[(&str, &str)]); 3] = [
    (
        "navigation",
        "shortcuts.group.navigation",
        &[
            ("shortcuts.list.palette", "shortcuts.keys.palette"),
            ("shortcuts.list.newChat", "shortcuts.keys.newChat"),
            ("shortcuts.list.menuMove", "shortcuts.keys.menuMove"),
            ("shortcuts.list.menuChoose", "shortcuts.keys.menuChoose"),
        ],
    ),
    (
        "composer",
        "shortcuts.group.composer",
        &[
            ("shortcuts.list.send", "shortcuts.keys.send"),
            ("shortcuts.list.newline", "shortcuts.keys.newline"),
        ],
    ),
    (
        "overlays",
        "shortcuts.group.overlays",
        &[
            ("shortcuts.list.shortcutsHelp", "shortcuts.keys.shortcutsHelp"),
            ("shortcuts.list.escape", "shortcuts.keys.escape"),
        ],
    ),
];

fn props_json() -> String {
    r#"{
        "headingText": "NAVIGATION",
        "rows": [
            ["Open the command palette", "Ctrl/Cmd + K"],
            ["Start a new chat", "Shift + N"],
            ["Move through menus and lists", "Arrow keys / Home / End"],
            ["Choose the highlighted item", "Enter"]
        ],
        "seat": 153
    }"#
    .to_owned()
}

fn group_props(locale: &str, group_index: usize) -> ShortcutsHelpGroupProps {
    let locale = locale_index(locale);
    let (_, heading_key, entries) = GROUPS[group_index];
    ShortcutsHelpGroupProps {
        heading_text: text_in(locale, key(heading_key)).to_uppercase(),
        rows: entries
            .iter()
            .map(|(label, keys)| [text_in(locale, key(label)).to_owned(), text_in(locale, key(keys)).to_owned()])
            .collect(),
        seat: expected_seat(entries.len()),
    }
}

fn elem(rt: &Runtime<ShortcutsHelpGroupState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: ShortcutsHelpGroupProps, dark: bool) -> Runtime<ShortcutsHelpGroupState> {
    let size = (CANVAS_WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ShortcutsHelpGroupState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn assert_opaque_clear(rt: &Runtime<ShortcutsHelpGroupState>, expected: Color, context: &str) {
    assert_eq!(expected.a, 1.0, "expected fill is opaque ({context})");
    let clear = rt.clear_color();
    assert!((clear[3] - 1.0).abs() < 1e-6, "canvas clear is opaque ({context})");
    let hex = expected.hex();
    let srgb = [1, 3, 5].map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap() as f32 / 255.0);
    for (i, got) in clear[..3].iter().enumerate() {
        assert!((got - srgb[i]).abs() < 1e-5, "clear color ({context}): {clear:?} vs #{}", &hex[..7]);
    }
}

fn assert_inside_seat(rt: &Runtime<ShortcutsHelpGroupState>, seat: i32, context: &str) {
    for element in rt.elements() {
        let r = element.rect;
        assert!(
            r[0] >= -0.01
                && r[0] + r[2] <= CANVAS_WIDTH + 0.01
                && r[1] >= -0.01
                && r[1] + r[3] <= seat as f32 + 0.01,
            "{} overflows {CANVAS_WIDTH}x{seat}pt ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
    }
}

struct MeasureState {
    text: String,
}

fn measure_view(state: &MeasureState, _cx: &mut rune::Cx<MeasureState>) -> rune::El {
    rune::text(state.text.clone()).key("measure").font(ROW_FONT)
}

/// Measures the natural laid-out width of one host-resolved string under
/// `ROW_FONT` in a wide scratch runtime (the 254 pt row slot truncates the
/// long real labels, exactly like the host `dt`).
fn measure_text_width(text: &str, dark: bool) -> f32 {
    let size = (4000.0, ROW_FONT.line_height);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, measure_view)
        .with_state(MeasureState { text: text.to_owned() })
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    let label = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("measure"))
        .expect("measure element");
    assert_eq!(label.text.as_deref(), Some(text));
    assert!(!label.text_cut, "measurement of `{text}` must not be truncated");
    label.text_size.expect("laid-out text size")[0]
}

#[test]
fn parse_props_enforces_exact_array_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.heading_text, "NAVIGATION");
    assert_eq!(parsed.rows.len(), 4);
    assert_eq!(parsed.rows[0], ["Open the command palette", "Ctrl/Cmd + K"]);
    assert_eq!(parsed.rows[3], ["Choose the highlighted item", "Enter"]);
    assert_eq!(parsed.seat, expected_seat(4));
    assert_eq!((MIN_SEAT, MAX_SEAT), (expected_seat(1), expected_seat(MAX_ROWS)));
    assert_eq!(
        (expected_seat(1), expected_seat(2), expected_seat(4), expected_seat(MAX_ROWS)),
        (51, 85, 153, 425)
    );

    // German strings cross the boundary unchanged (already host-localized).
    let de = group_props("de", 2);
    let json = format!(
        r#"{{"headingText":"{}","rows":{},"seat":{}}}"#,
        de.heading_text,
        serde_like_rows(&de.rows),
        de.seat
    );
    let parsed_de = parse_props(&json).unwrap();
    assert_eq!(parsed_de, de);

    // Minimum and maximum row counts are accepted.
    for count in [1, MAX_ROWS] {
        let rows = vec![[format!("label-{count}"), "Enter".to_owned()]; count];
        let json = format!(
            r#"{{"headingText":"NAVIGATION","rows":{},"seat":{}}}"#,
            serde_like_rows(&rows),
            expected_seat(count)
        );
        assert_eq!(parse_props(&json).unwrap().rows.len(), count);
    }

    let replace = |from: &str, to: &str| base.replace(from, to);
    let bad = [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `headingText`"),
        (replace("\"NAVIGATION\"", "\" \""), "non-empty `headingText`"),
        (replace("\"NAVIGATION\"", "7"), "string `headingText`"),
        (r#"{"headingText":"NAVIGATION","rows":{},"seat":153}"#.to_owned(), "must be an array"),
        (r#"{"headingText":"NAVIGATION","rows":"x","seat":153}"#.to_owned(), "must be an array"),
        (r#"{"headingText":"NAVIGATION","rows":[],"seat":153}"#.to_owned(), "1..=12"),
        (replace("\"headingText\": \"NAVIGATION\",", "\"headingText\": \"NAVIGATION\", \"extra\": 1,"), "exactly headingText, rows and seat"),
        (replace("\"seat\": 153", "\"seat\": 153, \"credential\": \"secret\""), "exactly headingText, rows and seat"),
        (replace("[\"Open the command palette\", \"Ctrl/Cmd + K\"]", "[\"Open the command palette\"]"), "2-element array"),
        (replace("[\"Open the command palette\", \"Ctrl/Cmd + K\"]", "[\"Open the command palette\", \"Ctrl/Cmd + K\", \"extra\"]"), "2-element array"),
        (replace("[\"Open the command palette\", \"Ctrl/Cmd + K\"]", "[{\"label\":\"x\",\"keys\":\"y\"}]"), "2-element array"),
        (replace("\"Open the command palette\"", "\"  \""), "rows[0][0]"),
        (replace("\"Ctrl/Cmd + K\"", "\"\""), "rows[0][1]"),
        (replace("\"Ctrl/Cmd + K\"", "42"), "rows[0][1]"),
        (replace("\"Enter\"", "null"), "rows[3][1]"),
        (replace("\"seat\": 153", "\"seat\": 50"), "51..=425"),
        (replace("\"seat\": 153", "\"seat\": 426"), "51..=425"),
        (replace("\"seat\": 153", "\"seat\": 153.5"), "51..=425"),
        (replace("\"seat\": 153", "\"seat\": \"153\""), "51..=425"),
        (replace("\"seat\": 153", "\"seat\": 85"), "4-row layout (153)"),
        (r#"{"headingText":"NAVIGATION","rows":[["Open the command palette","Ctrl/Cmd + K"],["Start a new chat","Shift + N"],["Move through menus and lists","Arrow keys / Home / End"],["Choose the highlighted item","Enter"]]}"#.to_owned(), "51..=425"),
    ];
    for (json, expected) in bad {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}`");
    }
    let too_many = format!(
        r#"{{"headingText":"NAVIGATION","rows":{},"seat":{}}}"#,
        serde_like_rows(&vec![["x".to_owned(), "Enter".to_owned()]; MAX_ROWS + 1]),
        expected_seat(MAX_ROWS + 1)
    );
    assert!(parse_props(&too_many).unwrap_err().contains("1..=12"));
}

fn serde_like_rows(rows: &[[String; 2]]) -> String {
    let items = rows
        .iter()
        .map(|[label, keys]| format!("[{:?},{:?}]", label, keys))
        .collect::<Vec<_>>()
        .join(",");
    format!("[{items}]")
}

#[test]
fn a11y_mirror_is_pruned_and_adds_no_tab_stops() {
    for locale in ["en", "de"] {
        for group_index in 0..GROUPS.len() {
            for dark in [false, true] {
                let props = group_props(locale, group_index);
                let mut rt = runtime(props, dark);
                rt.set_tab_visits_controls(true);

                let raw = rt.a11y_json();
                let entries: Vec<Value> = rune_json::parse_owned(&raw).unwrap().into_array().unwrap();
                assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
                assert!(!rt.accessibility_json().to_string().contains("shortcuts-help-group"));
                assert_eq!(elem(&rt, "shortcuts-help-group").label, None);
                assert_eq!(
                    elem(&rt, "shortcuts-help-group").test_id.as_deref(),
                    Some("shortcuts-help-group")
                );
                for host_testid in ["shortcuts-group-navigation", "shortcut-palette", "shortcut-shortcutsHelp"] {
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
        let bg = fill(&t);
        let border = kbd_border(&t);
        let heading = heading_ink(&t);
        let label = label_ink(&t);
        let keys = keys_ink(&t);
        assert_eq!([bg.a, border.a, heading.a, label.a, keys.a], [1.0; 5]);
        for (ink, name) in [(heading, "heading"), (label, "label"), (keys, "keys")] {
            assert!(
                t.contrast(ink, bg) >= MIN_TEXT_CONTRAST,
                "{name} ink on bg_elevated in dark={dark}: {:.2}",
                t.contrast(ink, bg)
            );
        }
        assert!(
            t.contrast(border, bg) >= 1.10,
            "kbd border must be visible on bg_elevated in dark={dark}: {:.2}",
            t.contrast(border, bg)
        );

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "shortcuts-help-group");
        assert_eq!(root.fill, bg);
        assert_eq!(root.effective_fill, Some(bg));
        assert_eq!(elem(&rt, "shortcuts-help-group-heading").text_color, Some(heading));
        assert_eq!(elem(&rt, "shortcuts-help-group-row-0-label").text_color, Some(label));
        assert_eq!(elem(&rt, "shortcuts-help-group-row-0-kbd-text").text_color, Some(keys));
        assert_eq!(elem(&rt, "shortcuts-help-group-row-0-kbd").border_color, Some(border));
        assert_opaque_clear(&rt, bg, &format!("dark={dark}"));
    }
}

#[test]
fn real_en_and_de_groups_fit_seat_at_254pt() {
    for locale in ["en", "de"] {
        for (group_index, (group_id, _, _)) in GROUPS.iter().enumerate() {
            let props = group_props(locale, group_index);
            for dark in [false, true] {
                let seat = props.seat;
                let rt = runtime(props.clone(), dark);
                let context = format!("{locale}/{group_id}, dark={dark}");
                assert_eq!(elem(&rt, "shortcuts-help-group").rect, [0.0, 0.0, CANVAS_WIDTH, seat as f32]);
                let heading = elem(&rt, "shortcuts-help-group-heading");
                assert_eq!(heading.text.as_deref(), Some(props.heading_text.as_str()));
                assert_eq!(heading.rect, [0.0, 0.0, CANVAS_WIDTH, HEADING_LINE]);
                assert_eq!(
                    heading.text_style.map(|s| (s.size, s.weight, s.line_height, s.tracking)),
                    Some((13.0, 600.0, 17.0, 0.325))
                );

                for (index, [label, keys]) in props.rows.iter().enumerate() {
                    let row_key = format!("shortcuts-help-group-row-{index}");
                    let y = HEADING_LINE + DL_MARGIN + index as f32 * (ROW_HEIGHT + ROW_GAP);
                    let row = elem(&rt, &row_key);
                    assert_eq!(row.rect, [0.0, y, CANVAS_WIDTH, ROW_HEIGHT], "{row_key} ({context})");
                    let label_el = elem(&rt, &format!("{row_key}-label"));
                    let kbd = elem(&rt, &format!("{row_key}-kbd"));
                    let kbd_text = elem(&rt, &format!("{row_key}-kbd-text"));
                    assert_eq!(label_el.text.as_deref(), Some(label.as_str()));
                    assert_eq!(kbd_text.text.as_deref(), Some(keys.as_str()));
                    assert_eq!(
                        label_el.text_style.map(|s| (s.size, s.weight, s.line_height)),
                        Some((14.0, 400.0, 20.0))
                    );
                    assert_eq!(
                        kbd_text.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                        Some((14.0, 400.0, 20.0))
                    );
                    // Authored style carries the mono slot (Tailwind's kbd reset);
                    // the resolved snapshot only exposes the shaped family name.
                    assert_eq!(KBD_FONT.family, rune::Family::Mono, "kbd follows Tailwind's monospace reset ({context})");
                    assert!(
                        kbd_text.text_style.as_ref().is_some_and(|s| s.family.is_some()),
                        "kbd text shapes with a resolved family ({context})"
                    );
                    assert!(label_el.rect[1] >= y - 0.01 && label_el.rect[1] + label_el.rect[3] <= y + ROW_HEIGHT + 0.01);
                    assert_eq!(kbd.rect[1], y);
                    assert_eq!(kbd.rect[3], KBD_HEIGHT);
                    assert!(
                        kbd.rect[1] + kbd.rect[3] <= seat as f32 + 0.01,
                        "kbd stays inside the reserved seat ({context}): {:?}",
                        kbd.rect
                    );

                    // At 254 pt, a pair whose combined single-line width exceeds the
                    // column truncates its label rather than wrapping or overflowing.
                    let label_width = measure_text_width(label, dark);
                    let keys_width = kbd_text.text_size.expect("laid-out monospace key text")[0];
                    let available = CANVAS_WIDTH - COLUMN_GAP - (keys_width + KBD_WIDTH_OVERHEAD);
                    assert_eq!(
                        label_el.text_cut,
                        label_width > available,
                        "truncation of `{label}` / `{keys}` ({context}): label={label_width:.1}, available={available:.1}"
                    );
                    assert!(
                        (kbd.rect[2] - (keys_width + KBD_WIDTH_OVERHEAD)).abs() < 0.5,
                        "kbd width of `{keys}` ({context}): {} vs {}",
                        kbd.rect[2],
                        keys_width + KBD_WIDTH_OVERHEAD
                    );
                }
                let last_row = elem(
                    &rt,
                    &format!("shortcuts-help-group-row-{}", props.rows.len() - 1),
                );
                assert!(
                    (last_row.rect[1] + last_row.rect[3] - seat as f32).abs() < 0.01,
                    "last row ends at the wrapper seat ({context}): {:?} vs {seat}",
                    last_row.rect
                );
                assert_inside_seat(&rt, seat, &context);
                assert_eq!(rt.scroll_max_f64("shortcuts-help-group"), None);
            }
        }
    }
}

#[test]
fn kbd_box_geometry_matches_host_px_1_5_py_0_5_border() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let kbd = elem(&rt, "shortcuts-help-group-row-0-kbd");
        let kbd_text = elem(&rt, "shortcuts-help-group-row-0-kbd-text");
        assert_eq!(kbd.rect[3], 26.0);
        assert_eq!(kbd.radius, KBD_RADIUS);
        assert_eq!(kbd.radius, t.radius_sm());
        // Rune paints border inside the rect, so `px(7)` / `py(3)` keeps at
        // least the host's 6/2 pt padding inside the 1 pt stroke.
        assert!(kbd.inset[0] >= KBD_PAD_X && kbd.inset[1] >= KBD_PAD_Y, "kbd inset {:?}", kbd.inset);
        assert!(kbd.inset[0] <= KBD_PAD_X + KBD_BORDER + 0.01 && kbd.inset[1] <= KBD_PAD_Y + KBD_BORDER + 0.01);
        assert_eq!(kbd.border_color, Some(kbd_border(&t)));
        assert_eq!(kbd.fill, fill(&t));
        assert_eq!(KBD_FONT.family, rune::Family::Mono);
        assert!(kbd_text.text_style.as_ref().is_some_and(|s| s.family.is_some()));
        let expected_width = kbd_text.text_size.expect("laid-out monospace key text")[0]
            + KBD_WIDTH_OVERHEAD;
        assert!((kbd.rect[2] - expected_width).abs() < 0.5);
    }
}

#[test]
fn documented_overflow_pairs_truncate_on_the_single_line_seat() {
    // Real longest en/de pairs (overlays: shortcutsHelp) exceed the 254 pt
    // column at a 320 px viewport, so the host `dt` truncates to match the
    // island's single-line seat; the full string stays in the DOM/AT/testids.
    for (locale, label, keys) in [
        ("en", "Open or close this shortcut reference", "Ctrl/Cmd + /"),
        ("de", "Diese Tastenkürzel-Übersicht öffnen oder schließen", "Strg/Cmd + /"),
    ] {
        let props = group_props(locale, 2);
        let rt = runtime(props.clone(), false);
        let row = props
            .rows
            .iter()
            .position(|pair| pair[0] == label && pair[1] == keys)
            .expect("real shortcut pair");
        let label_el = elem(&rt, &format!("shortcuts-help-group-row-{row}-label"));
        assert!(label_el.text_cut, "expected `{label}` / `{keys}` to truncate in {locale} at 254 pt");
        assert_eq!(label_el.rect[3], ROW_FONT.line_height);
        assert_inside_seat(&rt, props.seat, &format!("{locale} overlays"));
    }
}
