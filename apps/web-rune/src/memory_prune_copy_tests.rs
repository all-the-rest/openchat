//! Headless tests for the `openchat-memory-prune-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// 320 px viewport − 32 pt `MemoryPage` `px-4` − 2 pt section border − 24 pt `p-3`.
const NARROW_WIDTH: f32 = 262.0;
/// 390 px viewport with the same insets, border and padding.
const PHONE_WIDTH: f32 = 332.0;

const HEADING_EN: &str = "Prune preview";
const NOTE_EN: &str = "Preview never deletes facts. Applying a prune asks for confirmation, removes the listed candidates and cannot be undone here.";
const REMINDER_EN: &str = "Weekly prune check: no prune preview has been run in the last 7 days. Preview candidates to see what can be pruned.";
const HEADING_DE: &str = "Aufräum-Vorschau";
const NOTE_DE: &str = "Die Vorschau löscht niemals Fakten. Das Anwenden eines Aufräumvorgangs verlangt eine Bestätigung, entfernt die aufgeführten Kandidaten und kann hier nicht rückgängig gemacht werden.";
const REMINDER_DE: &str = "Wöchentliche Aufräum-Prüfung: In den letzten 7 Tagen wurde keine Aufräum-Vorschau ausgeführt. Zeige Kandidaten an, um zu sehen, was aufgeräumt werden kann.";

fn props_json() -> String {
    r#"{
    "headingText": "Prune preview",
    "noteText": "Preview never deletes facts. Applying a prune asks for confirmation, removes the listed candidates and cannot be undone here.",
    "reminderText": "Weekly prune check: no prune preview has been run in the last 7 days. Preview candidates to see what can be pruned.",
    "seat": 312
}"#
    .to_owned()
}

fn elem(rt: &Runtime<MemoryPruneCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements().into_iter().find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(props: MemoryPruneCopyProps, dark: bool, width: f32) -> Runtime<MemoryPruneCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(MemoryPruneCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: MemoryPruneCopyProps, dark: bool) -> Runtime<MemoryPruneCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<MemoryPruneCopyState>, expected: Color, context: &str) {
    assert_eq!(expected.a, 1.0, "expected fill must be opaque ({context})");
    let clear = rt.clear_color();
    assert!((clear[3] - 1.0).abs() < 1e-6, "canvas clear is opaque ({context})");
    // `Color` is linear sRGB; `clear_color()` reports sRGB-encoded channels.
    let hex = expected.hex();
    let srgb = [1, 3, 5].map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap() as f32 / 255.0);
    for (i, got) in clear[..3].iter().enumerate() {
        assert!((got - srgb[i]).abs() < 1e-5,
            "clear color ({context}): clear={clear:?} expected=#{} ({expected:?})", &hex[..7]);
    }
}

fn assert_inside_seat(rt: &Runtime<MemoryPruneCopyState>, width: f32, seat: i32, context: &str) {
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(element.rect[0] >= -0.01 && element.rect[0] + element.rect[2] <= width + 0.01,
            "{key} has no horizontal overflow inside {width}pt ({context}): {:?}", element.rect);
        assert!(element.rect[1] >= -0.01 && element.rect[1] + element.rect[3] <= seat as f32 + 0.01,
            "{key} fits the {seat}pt seat ({context}): {:?}", element.rect);
    }
}

const CASES: [(&str, &str, Option<&str>, usize, usize, usize, i32); 4] = [
    (HEADING_EN, NOTE_EN, Some(REMINDER_EN), 1, 7, 7, 312),
    (HEADING_EN, NOTE_EN, None, 1, 7, 0, 164),
    (HEADING_DE, NOTE_DE, Some(REMINDER_DE), 1, 11, 9, 432),
    (HEADING_DE, NOTE_DE, None, 1, 11, 0, 244),
];

#[test]
fn parse_props_enforces_strict_four_field_contract() {
    let base = props_json();
    assert_eq!(parse_props(&base).unwrap(), MemoryPruneCopyProps {
        heading_text: HEADING_EN.to_owned(),
        note_text: NOTE_EN.to_owned(),
        reminder_text: Some(REMINDER_EN.to_owned()),
        seat: 312,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (24, 460));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let heading_quoted = format!("\"{HEADING_EN}\"");
    let note_quoted = format!("\"{NOTE_EN}\"");
    let reminder_quoted = format!("\"{REMINDER_EN}\"");
    let de = replace(&heading_quoted, &format!("\"{HEADING_DE}\""))
        .replace(&note_quoted, &format!("\"{NOTE_DE}\""))
        .replace(&reminder_quoted, &format!("\"{REMINDER_DE}\""))
        .replace("\"seat\": 312", "\"seat\": 432");
    let de = parse_props(&de).unwrap();
    assert_eq!((de.heading_text.as_str(), de.note_text.as_str(), de.reminder_text.as_deref(), de.seat),
        (HEADING_DE, NOTE_DE, Some(REMINDER_DE), 432));

    let no_reminder = replace(&format!(",\n    \"reminderText\": {reminder_quoted}"), "")
        .replace("\"seat\": 312", "\"seat\": 164");
    assert_eq!(parse_props(&no_reminder).unwrap(), MemoryPruneCopyProps {
        heading_text: HEADING_EN.to_owned(),
        note_text: NOTE_EN.to_owned(),
        reminder_text: None,
        seat: 164,
    });
    assert_eq!(parse_props(&replace(&reminder_quoted, "null")).unwrap().reminder_text, None);

    for seat in [MIN_SEAT, 164, 312, 432, MAX_SEAT] {
        assert_eq!(parse_props(&replace("\"seat\": 312", &format!("\"seat\": {seat}"))).unwrap().seat, seat);
    }
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `headingText`"),
        (replace(&heading_quoted, "\"\""), "non-empty `headingText`"),
        (replace(&heading_quoted, "\"   \""), "non-empty `headingText`"),
        (replace(&heading_quoted, "7"), "string `headingText`"),
        (replace("\"headingText\": \"Prune preview\",", ""), "string `headingText`"),
        (replace(&note_quoted, "\"\""), "non-empty `noteText`"),
        (replace(&note_quoted, "\" \""), "non-empty `noteText`"),
        (replace(&note_quoted, "false"), "string `noteText`"),
        (replace(&format!("\"noteText\": {note_quoted},"), ""), "string `noteText`"),
        (replace(&reminder_quoted, "\"\""), "non-empty string or null"),
        (replace(&reminder_quoted, "\"  \""), "non-empty string or null"),
        (replace(&reminder_quoted, "3"), "string or null"),
        (replace(&reminder_quoted, "true"), "string or null"),
        (replace(&format!(",\n    \"reminderText\": {reminder_quoted}"), ""), "exactly headingText, noteText, reminderText and seat"),
        (replace("\"seat\": 312", "\"seat\": 23"), "24..=460"),
        (replace("\"seat\": 312", "\"seat\": 461"), "24..=460"),
        (replace("\"seat\": 312", "\"seat\": 312.5"), "24..=460"),
        (replace("\"seat\": 312", "\"seat\": \"312\""), "24..=460"),
        (replace("\"seat\": 312", "\"seat\": null"), "24..=460"),
        (base.replace(",\n    \"seat\": 312", ""), "24..=460"),
        (replace("\"seat\": 312", "\"seat\": 312, \"candidates\": 3"), "exactly headingText, noteText, reminderText and seat"),
        (replace("\"seat\": 312", "\"seat\": 312, \"confirm\": true"), "exactly headingText, noteText, reminderText and seat"),
        (replace("\"seat\": 312", "\"seat\": 312, \"storageKey\": \"openchat.memory.prunePreviewAt\""), "exactly headingText, noteText, reminderText and seat"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}` for `{json}`");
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
        assert!(!raw.contains(HEADING_EN) && !raw.contains(NOTE_EN) && !raw.contains(REMINDER_EN),
            "the host h2/p own the accessible text");
        assert!(!rt.accessibility_json().to_string().contains("memory-prune-copy"));
        assert_eq!(elem(&rt, "memory-prune-copy").label, None);
        assert_eq!(elem(&rt, "memory-prune-copy").test_id.as_deref(),
            Some("memory-prune-copy"));
        for host_testid in [
            "memory-prune", "memory-prune-status", "memory-prune-preview",
            "memory-prune-apply", "memory-prune-apply-panel",
            "memory-prune-apply-confirm", "memory-prune-apply-cancel",
            "memory-prune-result", "memory-prune-empty", "memory-prune-showing",
            "memory-prune-candidate", "memory-prune-reminder",
        ] {
            assert!(rt.elements().iter().all(|el| el.test_id.as_deref() != Some(host_testid)),
                "island must not claim the host testid {host_testid}");
        }
        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "focus stays with the host (dark={dark})");
    }
}

#[test]
fn clear_color_is_opaque_and_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let secondary = copy_ink(&t);
        let note = note_ink(&t);
        assert_eq!(background, t.bg_app());
        assert_eq!([background.a, secondary.a, note.a], [1.0; 3]);
        assert!(t.contrast(secondary, background) >= MIN_TEXT_CONTRAST,
            "heading/reminder AA on bg_app (dark={dark}): {:.3}:1", t.contrast(secondary, background));
        assert!(t.contrast(note, background) >= MIN_TEXT_CONTRAST,
            "note AA on bg_app (dark={dark}): {:.3}:1", t.contrast(note, background));
        for seat in [MIN_SEAT, 164, 312, 432, MAX_SEAT] {
            let rt = runtime(MemoryPruneCopyProps {
                heading_text: HEADING_EN.to_owned(),
                note_text: "x".to_owned(),
                reminder_text: None,
                seat,
            }, dark);
            let root = elem(&rt, "memory-prune-copy");
            assert_eq!(root.fill, background, "root fill dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(elem(&rt, "memory-prune-copy-heading").text_color, Some(secondary));
            assert_eq!(elem(&rt, "memory-prune-copy-note").text_color, Some(note));
            assert_opaque_clear(&rt, background, &format!("dark={dark}, seat={seat}"));
        }
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!((demo.heading_text.as_str(), demo.note_text.as_str(), demo.reminder_text.as_deref()),
            (HEADING_EN, NOTE_EN, Some(REMINDER_EN)));
        assert_eq!(host_seat(&demo.heading_text, &demo.note_text, demo.reminder_text.as_deref()),
            Some(demo.seat));
        assert_eq!(demo.seat, 312);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from actual catalog strings with 18 conservative columns
    // for all three lines in the 262 pt copy column.
    for (heading, note, reminder, h_lines, n_lines, r_lines, expected) in CASES {
        assert_eq!(heading.chars().count().div_ceil(HEADING_COLUMNS).max(1), h_lines);
        assert_eq!(note.chars().count().div_ceil(NOTE_COLUMNS).max(1), n_lines);
        assert_eq!(reminder.map(|s| s.chars().count().div_ceil(REMINDER_COLUMNS).max(1)).unwrap_or(0), r_lines);
        assert_eq!(host_seat(heading, note, reminder), Some(expected), "{heading}");
    }
    // The defensive 24 pt floor sits below the formula's 44 pt minimum.
    assert_eq!(host_seat("x", "x", None), Some(44));
    assert_eq!(host_seat("", "", None), Some(44));
    assert_eq!(host_seat("x", "x", Some("x")), Some(72));
    // Above the cap the host keeps DOM copy and never mounts the island.
    assert_eq!(host_seat("x", &"x".repeat(18 * 21), None), Some(444));
    assert_eq!(host_seat("x", &"x".repeat(18 * 22), None), None);
    assert_eq!(host_seat("x", &"x".repeat(18 * 19), Some(&"x".repeat(18 * 2))), Some(452));
    assert_eq!(host_seat("x", &"x".repeat(18 * 20), Some(&"x".repeat(18 * 2))), None);
    assert_eq!(host_seat(&"x".repeat(400), "x", None), None);
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_with_and_without_reminder() {
    for (heading, note, reminder, _, _, _, seat) in CASES {
        let props = MemoryPruneCopyProps {
            heading_text: heading.to_owned(),
            note_text: note.to_owned(),
            reminder_text: reminder.map(str::to_owned),
            seat,
        };
        for dark in [false, true] {
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "memory-prune-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let h = elem(&rt, "memory-prune-copy-heading");
            let n = elem(&rt, "memory-prune-copy-note");
            assert_eq!(h.text.as_deref(), Some(heading));
            assert_eq!(n.text.as_deref(), Some(note));
            assert_eq!(h.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((HEADING_FONT.size, HEADING_FONT.weight, HEADING_FONT.line_height)));
            assert_eq!(n.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((NOTE_FONT.size, NOTE_FONT.weight, NOTE_FONT.line_height)));
            assert_eq!(h.rect[1], 0.0, "heading top-aligned (dark={dark}, {heading})");
            assert!((n.rect[1] - (h.rect[1] + h.rect[3] + NOTE_MARGIN)).abs() < 0.5,
                "note follows by mt-1: {} vs {}", n.rect[1], h.rect[1] + h.rect[3] + NOTE_MARGIN);
            match reminder {
                None => assert!(rt.elements().iter().all(|el| el.key.as_deref() != Some("memory-prune-copy-reminder"))),
                Some(reminder) => {
                    let r = elem(&rt, "memory-prune-copy-reminder");
                    assert_eq!(r.text.as_deref(), Some(reminder));
                    assert_eq!(r.text_style.as_ref().map(|x| (x.size, x.weight, x.line_height)),
                        Some((REMINDER_FONT.size, REMINDER_FONT.weight, REMINDER_FONT.line_height)));
                    assert_eq!(r.text_color, Some(copy_ink(&Tokens::resolve(dark))));
                    assert!((r.rect[1] - (n.rect[1] + n.rect[3] + REMINDER_MARGIN)).abs() < 0.5,
                        "reminder follows by mt-2: {} vs {}", r.rect[1], n.rect[1] + n.rect[3] + REMINDER_MARGIN);
                }
            }
            for element in [&h, &n] {
                assert!(!element.truncate && !element.text_cut, "no clipped lines in {heading} (dark={dark})");
                let size = element.text_size.expect("laid-out text size");
                assert!(size[1] <= element.rect[3] + 1.0,
                    "wrapped lines fit the box (dark={dark}): {size:?} vs {:?}", element.rect);
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("{heading}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("memory-prune-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("{heading}, dark={dark}"));

            // The same seat also fits a 390 px viewport.
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            assert_inside_seat(&wide, PHONE_WIDTH, seat, &format!("390px {heading}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("memory-prune-copy"), None);
        }
    }
}

#[test]
fn web_mirror_paints_all_lines_a11y_hidden_and_escapes_text() {
    let reminder = "Weekly check: can Ada & Bob's facts be pruned?";
    let props = MemoryPruneCopyProps {
        heading_text: HEADING_EN.to_owned(),
        note_text: NOTE_EN.to_owned(),
        reminder_text: Some(reminder.to_owned()),
        seat: host_seat(HEADING_EN, NOTE_EN, Some(reminder)).unwrap(),
    };
    let escaped = reminder.replace('&', "&amp;").replace('\'', "&#39;");
    for dark in [false, true] {
        let mut rt = runtime(props.clone(), dark);
        rt.page_mode();
        rt.frame(0.0);
        let nodes = rt.export_nodes();
        for (suffix, expected) in [
            ("memory-prune-copy-heading", HEADING_EN),
            ("memory-prune-copy-note", NOTE_EN),
            ("memory-prune-copy-reminder", escaped.as_str()),
        ] {
            let node = nodes.iter().find(|node| node.path.ends_with(suffix))
                .unwrap_or_else(|| panic!("{suffix} node in the web mirror"));
            assert!(node.inner.contains(expected), "mirror {suffix}: {}", node.inner);
            assert!(node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}

#[test]
fn seat_bounds_hold_in_both_themes() {
    for dark in [false, true] {
        for seat in [MIN_SEAT, 164, 312, 432, MAX_SEAT] {
            let rt = runtime(MemoryPruneCopyProps {
                heading_text: "x".to_owned(),
                note_text: "x".to_owned(),
                reminder_text: Some("x".to_owned()),
                seat,
            }, dark);
            assert_eq!(elem(&rt, "memory-prune-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
