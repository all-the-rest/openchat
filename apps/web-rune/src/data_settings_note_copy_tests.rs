//! Headless tests for the `openchat-data-settings-note-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest settings column: 320 px viewport − 32 pt `SettingsLayout` `px-4`.
const NARROW_WIDTH: f32 = 288.0;
/// 390 px viewport with the same 32 pt horizontal inset.
const PHONE_WIDTH: f32 = 358.0;

const NOTE_EN: &str =
    "Exports contain message text plus tool and artifact names with their status — no tool bodies.";
const NOTE_DE: &str =
    "Exporte enthalten Nachrichtentext sowie Namen und Status von Werkzeugen und Artefakten — keine Werkzeuginhalte.";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "noteText": "Exports contain message text plus tool and artifact names with their status — no tool bodies.",
    "seat": 85
}"#
    .to_owned()
}

fn elem(rt: &Runtime<DataSettingsNoteCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: DataSettingsNoteCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<DataSettingsNoteCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(DataSettingsNoteCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(
    props: DataSettingsNoteCopyProps,
    dark: bool,
) -> Runtime<DataSettingsNoteCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<DataSettingsNoteCopyState>,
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
    rt: &Runtime<DataSettingsNoteCopyState>,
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
    assert_eq!(text_in(en, key("settings.dataNote")), NOTE_EN);
    assert_eq!(text_in(de, key("settings.dataNote")), NOTE_DE);
}

#[test]
fn parse_props_enforces_strict_two_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, DataSettingsNoteCopyProps {
        note_text: NOTE_EN.to_owned(),
        seat: 85,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (17, 160));
    assert_eq!(NOTE_COLUMNS, 22);
    assert_eq!(NOTE_LINE, 17);

    let replace = |from: &str, to: &str| base.replace(from, to);
    let note_quoted = format!("\"{NOTE_EN}\"");
    let note_field = format!("\"noteText\": {note_quoted},");

    // Host-resolved German string and its exact seat cross the boundary unchanged.
    let de = replace(&note_quoted, &format!("\"{NOTE_DE}\""))
        .replace("\"seat\": 85", "\"seat\": 102");
    let de = parse_props(&de).unwrap();
    assert_eq!((de.note_text.as_str(), de.seat), (NOTE_DE, 102));

    for seat in [MIN_SEAT, 68, 85, 102, 153, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 85", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    // Quotes, apostrophes and ampersands in future translations still decode.
    let markup = "A & B's \"note\" <tag>";
    let json = replace(&note_quoted, "\"A & B's \\\"note\\\" <tag>\"");
    assert_eq!(parse_props(&json).unwrap().note_text, markup);

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `noteText`"),
        (replace(&note_quoted, "\"\""), "non-empty `noteText`"),
        (replace(&note_quoted, "\"   \""), "non-empty `noteText`"),
        (replace(&note_quoted, "7"), "string `noteText`"),
        (replace(&note_field, ""), "string `noteText`"),
        (replace("\"seat\": 85", "\"seat\": 16"), "17..=160"),
        (replace("\"seat\": 85", "\"seat\": 161"), "17..=160"),
        (replace("\"seat\": 85", "\"seat\": 0"), "17..=160"),
        (replace("\"seat\": 85", "\"seat\": -85"), "17..=160"),
        (replace("\"seat\": 85", "\"seat\": 85.5"), "17..=160"),
        (replace("\"seat\": 85", "\"seat\": \"85\""), "17..=160"),
        (replace("\"seat\": 85", "\"seat\": null"), "17..=160"),
        (replace("\"seat\": 85", "\"seat\": true"), "17..=160"),
        (base.replace(",\n    \"seat\": 85", ""), "17..=160"),
        (
            replace("\"seat\": 85", "\"seat\": 85, \"sessionID\": \"s1\""),
            "exactly noteText and seat",
        ),
        (
            replace("\"seat\": 85", "\"seat\": 85, \"exportAll\": true"),
            "exactly noteText and seat",
        ),
        (
            replace("\"seat\": 85", "\"seat\": 85, \"chatTitle\": \"Work\""),
            "exactly noteText and seat",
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
        assert!(!raw.contains(NOTE_EN), "the host p owns the accessible text");
        assert!(
            !rt.accessibility_json().to_string().contains("data-settings-note-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "data-settings-note-copy").label, None);
        assert_eq!(
            elem(&rt, "data-settings-note-copy").test_id.as_deref(),
            Some("data-settings-note-copy")
        );
        assert_eq!(
            elem(&rt, "data-settings-note-copy-text").text.as_deref(),
            Some(NOTE_EN)
        );
        for host_testid in [
            "settings-data",
            "data-status",
            "data-retry",
            "data-export-all",
            "data-session-row",
            "data-export-session",
            "data-delete-section",
            "data-delete-confirm",
            "data-delete-button",
            "data-delete-status",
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
            "host buttons and links stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_muted_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let ink = note_ink(&t);
        assert_eq!(background, t.bg_app());
        assert_eq!([background.a, ink.a], [1.0; 2]);
        assert!(
            t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
            "note ink AA on bg_app in dark={dark}: {:.3}:1",
            t.contrast(ink, background)
        );
        if t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST {
            assert_ne!(ink, t.text_muted(), "muted ink darkened in dark={dark}");
        } else {
            assert_eq!(ink, t.text_muted(), "raw muted already clears AA in dark={dark}");
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "data-settings-note-copy");
        let copy = elem(&rt, "data-settings-note-copy-text");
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
        assert_eq!(demo.note_text, NOTE_EN);
        assert_eq!(host_seat(&demo.note_text), Some(demo.seat));
        assert_eq!(demo.seat, 85);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from the en/de catalogs at 22 conservative columns:
    // en: 93 / 22 = 5 lines -> 17*5 = 85
    // de: 111 / 22 = 6 lines -> 17*6 = 102
    assert_eq!((NOTE_EN.chars().count(), NOTE_DE.chars().count()), (93, 111));
    assert_eq!(NOTE_EN.chars().count().div_ceil(NOTE_COLUMNS), 5);
    assert_eq!(NOTE_DE.chars().count().div_ceil(NOTE_COLUMNS), 6);
    assert_eq!(host_seat(NOTE_EN), Some(85));
    assert_eq!(host_seat(NOTE_DE), Some(102));
    // One line is both the formula minimum and the defensive floor.
    assert_eq!(host_seat("x"), Some(MIN_SEAT));
    assert_eq!(host_seat(""), Some(MIN_SEAT));

    // Cap boundary: 9 lines = 153 pt mounts; 10 lines = 170 pt does not.
    assert_eq!(host_seat(&"x".repeat(NOTE_COLUMNS * 9)), Some(153));
    assert_eq!(host_seat(&"x".repeat(NOTE_COLUMNS * 10)), None);
    assert_eq!(host_seat(&"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for (note, seat) in [(NOTE_EN, 85), (NOTE_DE, 102)] {
        let props = DataSettingsNoteCopyProps {
            note_text: note.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "data-settings-note-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let copy = elem(&rt, "data-settings-note-copy-text");

            assert_eq!(copy.text.as_deref(), Some(note));
            assert_eq!(
                copy.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((NOTE_FONT.size, NOTE_FONT.weight, NOTE_FONT.line_height))
            );
            assert_eq!(copy.text_color, Some(note_ink(&t)));
            assert_eq!(copy.rect[0], 0.0, "note left-aligned (dark={dark})");
            assert_eq!(copy.rect[1], 0.0, "note top-aligned (dark={dark})");
            assert!(!copy.truncate && !copy.text_cut,
                "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}", copy.text);
            let size = copy.text_size.expect("laid-out text size");
            assert!(size[1] <= copy.rect[3] + 1.0,
                "every wrapped line fits its box (dark={dark}): {size:?} vs {:?}", copy.rect);
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow note {} chars, dark={dark}", note.chars().count()));
            assert_eq!(rt.scroll_max_f64("data-settings-note-copy"), None,
                "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t),
                &format!("narrow note {} chars, dark={dark}", note.chars().count()));

            // The same seat also fits a 390 px viewport (358 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let wide_copy = elem(&wide, "data-settings-note-copy-text");
            assert!(!wide_copy.truncate && !wide_copy.text_cut, "no clipped lines at 390 px");
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px note {} chars, dark={dark}", note.chars().count()));
            assert_eq!(wide.scroll_max_f64("data-settings-note-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    let note = "Exports & Ada's tool bodies stay outside.";
    let props = DataSettingsNoteCopyProps {
        note_text: note.to_owned(),
        seat: host_seat(note).unwrap(),
    };
    let escaped = note.replace('&', "&amp;").replace('\'', "&#39;");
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
            .find(|node| node.path.ends_with("data-settings-note-copy-text"))
            .unwrap_or_else(|| panic!("mirror note text node"));
        assert!(copy.inner.contains(escaped.as_str()), "mirror note: {}", copy.inner);
        assert!(copy.attrs.contains("aria-hidden=\"true\""));
    }
}

#[test]
fn seat_sweep_from_formula_min_stays_within_canvas() {
    // Minimal one-line copy so EVERY seat in the sweep fits; 17 pt is both the
    // formula minimum and the defensive floor.
    let mut seats: Vec<i32> = (MIN_SEAT..=MAX_SEAT).step_by(17).collect();
    seats.extend([MIN_SEAT, 153, MAX_SEAT]);
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        for &seat in &seats {
            let props = DataSettingsNoteCopyProps {
                note_text: "x".to_owned(),
                seat,
            };
            let rt = runtime_at(props, dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "data-settings-note-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32], "seat sweep {seat}, dark={dark}");
            assert!(!elem(&rt, "data-settings-note-copy-text").truncate,
                "short copy fits {seat}pt");
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("seat sweep {seat}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("data-settings-note-copy"), None);
            assert_opaque_clear(&rt, fill(&t), &format!("seat sweep {seat}, dark={dark}"));
        }
    }
}
