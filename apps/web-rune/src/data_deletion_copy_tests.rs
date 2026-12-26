//! Headless tests for the `openchat-data-deletion-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest copy column: 320 px viewport − 32 pt `SettingsLayout` `px-4` −
/// 32 pt section `p-4` − 2 pt `border-error/40`.
const NARROW_WIDTH: f32 = 254.0;
/// 390 px viewport with the same insets, padding and border.
const PHONE_WIDTH: f32 = 324.0;

const TITLE_EN: &str = "Delete all data";
const WARNING_EN: &str = "This permanently deletes all chats and their schedules, working files, artifacts, memory facts with their audit log and index, push subscriptions and preferences, and Companion records. It cannot be undone. Browser-local settings and host configuration are not affected.";
const REMINDER_EN: &str = "Back up anything you want to keep first: download the memory export and save artifacts one by one in the Library.";
const TITLE_DE: &str = "Alle Daten löschen";
const WARNING_DE: &str = "Dies löscht dauerhaft alle Chats und ihre Zeitpläne, Arbeitsdateien, Artefakte, Memory-Fakten samt Audit-Log und Index, Push-Abonnements und Einstellungen sowie Companion-Datensätze. Dies kann nicht rückgängig gemacht werden. Browser-lokale Einstellungen und die Host-Konfiguration sind nicht betroffen.";
const REMINDER_DE: &str = "Sichere zuerst, was du behalten möchtest: lade den Memory-Export herunter und speichere Artefakte einzeln in der Bibliothek.";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "titleText": "Delete all data",
    "warningText": "This permanently deletes all chats and their schedules, working files, artifacts, memory facts with their audit log and index, push subscriptions and preferences, and Companion records. It cannot be undone. Browser-local settings and host configuration are not affected.",
    "reminderText": "Back up anything you want to keep first: download the memory export and save artifacts one by one in the Library.",
    "seat": 480
}"#
    .to_owned()
}

fn elem(rt: &Runtime<DataDeletionCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: DataDeletionCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<DataDeletionCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(DataDeletionCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: DataDeletionCopyProps, dark: bool) -> Runtime<DataDeletionCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<DataDeletionCopyState>,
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
    rt: &Runtime<DataDeletionCopyState>,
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
fn parse_props_enforces_strict_four_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, DataDeletionCopyProps {
        title_text: TITLE_EN.to_owned(),
        warning_text: WARNING_EN.to_owned(),
        reminder_text: REMINDER_EN.to_owned(),
        seat: 480,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (60, 600));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let title_quoted = format!("\"{TITLE_EN}\"");
    let warning_quoted = format!("\"{WARNING_EN}\"");
    let reminder_quoted = format!("\"{REMINDER_EN}\"");
    let title_field = format!("\"titleText\": {title_quoted},");
    let warning_field = format!("\"warningText\": {warning_quoted},");
    let reminder_field = format!("\"reminderText\": {reminder_quoted},");

    // Host-resolved German strings cross the boundary unchanged.
    let de = replace(title_quoted.as_str(), &format!("\"{TITLE_DE}\""))
        .replace(warning_quoted.as_str(), &format!("\"{WARNING_DE}\""))
        .replace(reminder_quoted.as_str(), &format!("\"{REMINDER_DE}\""))
        .replace("\"seat\": 480", "\"seat\": 548");
    let de = parse_props(&de).unwrap();
    assert_eq!(de.title_text, TITLE_DE);
    assert_eq!(de.warning_text, WARNING_DE);
    assert_eq!(de.reminder_text, REMINDER_DE);
    assert_eq!(de.seat, 548);

    for seat in [MIN_SEAT, 240, 480, 548, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 480", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `titleText`"),
        (replace(&title_quoted, "\"\""), "non-empty `titleText`"),
        (replace(&title_quoted, "\"   \""), "non-empty `titleText`"),
        (replace(&title_quoted, "7"), "string `titleText`"),
        (replace(&title_field, ""), "string `titleText`"),
        (replace(&warning_quoted, "\"\""), "non-empty `warningText`"),
        (replace(&warning_quoted, "\" \""), "non-empty `warningText`"),
        (replace(&warning_quoted, "null"), "string `warningText`"),
        (replace(&warning_field, ""), "string `warningText`"),
        (replace(&reminder_quoted, "\"\""), "non-empty `reminderText`"),
        (replace(&reminder_quoted, "\"  \""), "non-empty `reminderText`"),
        (replace(&reminder_quoted, "true"), "string `reminderText`"),
        (replace(&reminder_field, ""), "string `reminderText`"),
        (replace("\"seat\": 480", "\"seat\": 59"), "60..=600"),
        (replace("\"seat\": 480", "\"seat\": 601"), "60..=600"),
        (replace("\"seat\": 480", "\"seat\": 0"), "60..=600"),
        (replace("\"seat\": 480", "\"seat\": -480"), "60..=600"),
        (replace("\"seat\": 480", "\"seat\": 480.5"), "60..=600"),
        (replace("\"seat\": 480", "\"seat\": \"480\""), "60..=600"),
        (replace("\"seat\": 480", "\"seat\": null"), "60..=600"),
        (replace("\"seat\": 480", "\"seat\": true"), "60..=600"),
        (replace(",\n    \"seat\": 480", ""), "60..=600"),
        (
            replace("\"seat\": 480", "\"seat\": 480, \"token\": \"DELETE\""),
            "exactly titleText, warningText, reminderText and seat",
        ),
        (
            replace("\"seat\": 480", "\"seat\": 480, \"phase\": \"pending\""),
            "exactly titleText, warningText, reminderText and seat",
        ),
        (
            replace("\"seat\": 480", "\"seat\": 480, \"id\": \"data-delete-confirm\""),
            "exactly titleText, warningText, reminderText and seat",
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
            !raw.contains(TITLE_EN) && !raw.contains(WARNING_EN) && !raw.contains(REMINDER_EN),
            "the host h3, p and p own the accessible text"
        );
        assert!(
            !rt.accessibility_json().to_string().contains("data-deletion-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "data-deletion-copy").label, None);
        assert_eq!(elem(&rt, "data-deletion-copy").test_id.as_deref(), Some("data-deletion-copy"));
        assert_eq!(elem(&rt, "data-deletion-copy-title").text.as_deref(), Some(TITLE_EN));
        assert_eq!(elem(&rt, "data-deletion-copy-warning").text.as_deref(), Some(WARNING_EN));
        assert_eq!(elem(&rt, "data-deletion-copy-reminder").text.as_deref(), Some(REMINDER_EN));
        for host_testid in [
            "data-delete-section",
            "data-delete-memory-link",
            "data-delete-artifacts-link",
            "data-delete-confirm",
            "data-delete-button",
            "data-delete-status",
            "data-delete-reload",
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
            "export links and delete controls stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_every_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = fill(&t);
        let title = title_ink(&t);
        let warning = warning_ink(&t);
        let reminder = reminder_ink(&t);
        assert_eq!(bg, t.bg_surface());
        assert_eq!(title, t.text_primary());
        assert_eq!(warning, t.danger());
        assert_eq!([bg.a, title.a, warning.a, reminder.a], [1.0; 4]);

        assert!(t.contrast(title, bg) >= MIN_TEXT_CONTRAST, "title AA (dark={dark})");
        assert!(
            t.contrast(warning, bg) >= MIN_TEXT_CONTRAST,
            "warning danger() AA on bg_surface in dark={dark}: {:.2}",
            t.contrast(warning, bg)
        );
        assert!(
            t.contrast(reminder, bg) >= MIN_TEXT_CONTRAST,
            "reminder AA on bg_surface in dark={dark}: {:.2}",
            t.contrast(reminder, bg)
        );
        assert_ne!(reminder, t.text_muted(), "reminder ink darkened in dark={dark}");

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        assert_eq!(elem(&rt, "data-deletion-copy").fill, bg);
        assert_eq!(elem(&rt, "data-deletion-copy").effective_fill, Some(bg));
        assert_eq!(elem(&rt, "data-deletion-copy-title").text_color, Some(title));
        assert_eq!(elem(&rt, "data-deletion-copy-warning").text_color, Some(warning));
        assert_eq!(elem(&rt, "data-deletion-copy-reminder").text_color, Some(reminder));
        assert_opaque_clear(&rt, bg, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        assert_eq!(parse_props(DEMO_PROPS).unwrap(), parse_props(&props_json()).unwrap());
        let demo = demo_state().props;
        assert_eq!(demo.title_text, TITLE_EN);
        assert_eq!(demo.warning_text, WARNING_EN);
        assert_eq!(demo.reminder_text, REMINDER_EN);
        assert_eq!(
            host_seat(&demo.title_text, &demo.warning_text, &demo.reminder_text),
            Some(demo.seat)
        );
        assert_eq!(demo.seat, 480);
    }
}

#[test]
fn host_seat_formula_matches_real_en_and_de_copy() {
    // Hand-computed from the en/de catalogs:
    // en: title 15 -> 1, warning 270 -> 15, reminder 113 -> 7
    // => 28*1 + 4 + 20*15 + 8 + 20*7 = 480
    // de: title 18 -> 2, warning 303 -> 17, reminder 124 -> 7
    // => 28*2 + 4 + 20*17 + 8 + 20*7 = 548
    assert_eq!((TITLE_EN.chars().count(), WARNING_EN.chars().count(), REMINDER_EN.chars().count()), (15, 270, 113));
    assert_eq!((TITLE_DE.chars().count(), WARNING_DE.chars().count(), REMINDER_DE.chars().count()), (18, 303, 124));
    assert_eq!(host_seat(TITLE_EN, WARNING_EN, REMINDER_EN), Some(480));
    assert_eq!(host_seat(TITLE_DE, WARNING_DE, REMINDER_DE), Some(548));
    // Minimum three one-line blocks = 28 + 4 + 20 + 8 + 20 = 80 pt (above the 60 pt floor).
    assert_eq!(host_seat("x", "y", "z"), Some(80));
    assert_eq!(TITLE_EN.chars().count().div_ceil(TITLE_COLUMNS).max(1), 1);
    assert_eq!(WARNING_EN.chars().count().div_ceil(BODY_COLUMNS).max(1), 15);
    assert_eq!(REMINDER_EN.chars().count().div_ceil(BODY_COLUMNS).max(1), 7);
    assert_eq!(TITLE_DE.chars().count().div_ceil(TITLE_COLUMNS).max(1), 2);
    assert_eq!(WARNING_DE.chars().count().div_ceil(BODY_COLUMNS).max(1), 17);
    assert_eq!(REMINDER_DE.chars().count().div_ceil(BODY_COLUMNS).max(1), 7);

    // Cap boundary: 28 + 4 + 20 + 8 + 20*27 = 600 still mounts; 28 lines = 620 does not.
    assert_eq!(host_seat("x", "y", &"z".repeat(BODY_COLUMNS * 27)), Some(MAX_SEAT));
    assert_eq!(host_seat("x", "y", &"z".repeat(BODY_COLUMNS * 28)), None);
    assert_eq!(host_seat(TITLE_EN, WARNING_EN, &"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400), "y", "z"), None);
        assert_eq!(host_seat("x", &glyph.repeat(600), "z"), None);
        assert_eq!(host_seat("x", "y", &glyph.repeat(600)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    let cases = [
        (TITLE_EN, WARNING_EN, REMINDER_EN, 480),
        (TITLE_DE, WARNING_DE, REMINDER_DE, 548),
    ];
    for (title, warning, reminder, seat) in cases {
        let props = DataDeletionCopyProps {
            title_text: title.to_owned(),
            warning_text: warning.to_owned(),
            reminder_text: reminder.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "data-deletion-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let title_el = elem(&rt, "data-deletion-copy-title");
            let warning_el = elem(&rt, "data-deletion-copy-warning");
            let reminder_el = elem(&rt, "data-deletion-copy-reminder");

            assert_eq!(title_el.text.as_deref(), Some(title));
            assert_eq!(warning_el.text.as_deref(), Some(warning));
            assert_eq!(reminder_el.text.as_deref(), Some(reminder));
            assert_eq!(
                title_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            for body in [&warning_el, &reminder_el] {
                assert_eq!(
                    body.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                    Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
                );
            }
            assert_eq!(title_el.text_color, Some(title_ink(&t)));
            assert_eq!(warning_el.text_color, Some(warning_ink(&t)));
            assert_eq!(reminder_el.text_color, Some(reminder_ink(&t)));

            // Top-aligned: title at y=0, warning after `mt-1`, reminder after `mt-2`.
            assert_eq!(title_el.rect[0], 0.0, "title left-aligned (dark={dark})");
            assert_eq!(title_el.rect[1], 0.0, "title top-aligned (dark={dark}, {title})");
            assert_eq!(warning_el.rect[0], 0.0);
            assert!(
                (warning_el.rect[1] - (title_el.rect[1] + title_el.rect[3] + WARNING_MARGIN)).abs() < 0.1,
                "warning follows title by mt-1 (dark={dark}, {title}): title={:?} warning={:?}",
                title_el.rect,
                warning_el.rect
            );
            assert_eq!(reminder_el.rect[0], 0.0);
            assert!(
                (reminder_el.rect[1] - (warning_el.rect[1] + warning_el.rect[3] + REMINDER_MARGIN)).abs() < 0.1,
                "reminder follows warning by mt-2 (dark={dark}, {title}): warning={:?} reminder={:?}",
                warning_el.rect,
                reminder_el.rect
            );

            for text_el in [&title_el, &warning_el, &reminder_el] {
                assert!(!text_el.truncate && !text_el.text_cut,
                    "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}",
                    text_el.text);
                let size = text_el.text_size.expect("laid-out text size");
                assert!(size[1] <= text_el.rect[3] + 1.0,
                    "every wrapped line fits its box (dark={dark}): {:?} vs {:?}",
                    size, text_el.rect);
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow copy {title} / {} chars, dark={dark}", warning.chars().count()));
            assert_eq!(rt.scroll_max_f64("data-deletion-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t),
                &format!("narrow copy {title}, dark={dark}"));

            // The same seat also fits the 390 px viewport (324 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            for key in ["data-deletion-copy-title", "data-deletion-copy-warning", "data-deletion-copy-reminder"] {
                let text_el = elem(&wide, key);
                assert!(!text_el.truncate && !text_el.text_cut, "no clipped lines at 390 px");
            }
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px copy {title}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("data-deletion-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden() {
    for (title, warning, reminder, seat) in [
        (TITLE_EN, WARNING_EN, REMINDER_EN, 480),
        (TITLE_DE, WARNING_DE, REMINDER_DE, 548),
    ] {
        let props = DataDeletionCopyProps {
            title_text: title.to_owned(),
            warning_text: warning.to_owned(),
            reminder_text: reminder.to_owned(),
            seat,
        };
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
            let escaped = |s: &str| s.replace('&', "&amp;").replace('\'', "&#39;");
            for (key, text) in [
                ("data-deletion-copy-title", title),
                ("data-deletion-copy-warning", warning),
                ("data-deletion-copy-reminder", reminder),
            ] {
                let node = nodes.iter()
                    .find(|node| node.path.ends_with(key))
                    .unwrap_or_else(|| panic!("mirror node {key}"));
                assert!(node.inner.contains(escaped(text).as_str()),
                    "mirror {key}: {}", node.inner);
                assert!(node.attrs.contains("aria-hidden=\"true\""));
            }
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Minimal copy (one title line + mt-1 + one warning line + mt-2 + one
    // reminder line = 80 pt) so EVERY seat in the sweep fits; 60 pt is the
    // defensive floor and remains accepted by strict `parse_props`.
    for dark in [false, true] {
        for seat in [80, 240, 480, MAX_SEAT] {
            let props = DataDeletionCopyProps {
                title_text: "x".to_owned(),
                warning_text: "y".to_owned(),
                reminder_text: "z".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "data-deletion-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
