//! Headless tests for the `openchat-schedule-row-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest in-shell schedule card text column: 320 px viewport − 32 pt
/// `px-4` on `TasksPage` − 2 pt `li` border − 24 pt `p-3`.
const NARROW_WIDTH: f32 = 262.0;
/// 390 px viewport minus 32 pt page padding minus 26 pt card chrome.
const PHONE_WIDTH: f32 = 332.0;

const TITLE_EN: &str = "Weekly summary";
const TITLE_DE: &str = "Wöchentliche Zusammenfassung";
const PROMPT_EN: &str = "Prompt: Summarise the notes";
const PROMPT_DE: &str = "Prompt: Notizen zusammenfassen";
const STATUS_EN: &str = "Active";
const STATUS_DE: &str = "Aktiv";

fn en_json() -> String {
    r#"{
        "titleText": "Weekly summary",
        "statusText": "Active",
        "promptText": "Prompt: Summarise the notes",
        "metaLines": ["Next run: 20 Nov 2026, 09:30", "Ends: 20 Nov 2026, 09:30", "1 run"],
        "errorText": null,
        "errorKeptText": null,
        "noSessionText": null,
        "seat": 153
    }"#
    .to_owned()
}

fn de_json() -> String {
    r#"{
        "titleText": "Wöchentliche Zusammenfassung",
        "statusText": "Aktiv",
        "promptText": "Prompt: Notizen zusammenfassen",
        "metaLines": ["Nächster Lauf: 20. Nov. 2026, 09:30", "Endet: 20. Nov. 2026, 09:30", "1 Lauf"],
        "errorText": "Letzter Lauf fehlgeschlagen: Der Host hat nicht geantwortet.",
        "errorKeptText": "Der fehlgeschlagene Lauf behält seinen Fehler oben.",
        "noSessionText": "Kein Chat verknüpft",
        "seat": 354
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<ScheduleRowCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: ScheduleRowCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<ScheduleRowCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ScheduleRowCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: ScheduleRowCopyProps, dark: bool) -> Runtime<ScheduleRowCopyState> {
    runtime_at(props, dark, NARROW_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<ScheduleRowCopyState>, expected: Color, context: &str) {
    assert_eq!(expected.a, 1.0, "expected fill must be opaque ({context})");
    let clear = rt.clear_color();
    assert!((clear[3] - 1.0).abs() < 1e-6, "canvas clear is opaque ({context})");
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
    rt: &Runtime<ScheduleRowCopyState>,
    width: f32,
    seat: i32,
    context: &str,
) {
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(
            element.rect[0] >= -0.1 && element.rect[0] + element.rect[2] <= width + 0.5,
            "{key} has no horizontal overflow inside {width}pt ({context}): {:?}",
            element.rect
        );
        assert!(
            element.rect[1] >= -0.1 && element.rect[1] + element.rect[3] <= seat as f32 + 0.5,
            "{key} fits the {seat}pt seat ({context}): {:?}",
            element.rect
        );
    }
}

#[test]
fn parse_props_requires_exact_eight_host_fields() {
    let base = en_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, ScheduleRowCopyProps {
        title_text: TITLE_EN.to_owned(),
        status_text: STATUS_EN.to_owned(),
        prompt_text: PROMPT_EN.to_owned(),
        meta_lines: vec![
            "Next run: 20 Nov 2026, 09:30".into(),
            "Ends: 20 Nov 2026, 09:30".into(),
            "1 run".into(),
        ],
        error_text: None,
        error_kept_text: None,
        no_session_text: None,
        seat: 153,
    });

    let de = parse_props(&de_json()).unwrap();
    assert_eq!(de.title_text, TITLE_DE);
    assert_eq!(de.status_text, STATUS_DE);
    assert_eq!(de.meta_lines.len(), 3);
    assert!(de.error_text.is_some() && de.error_kept_text.is_some() && de.no_session_text.is_some());
    assert_eq!(de.seat, 354);

    // User schedule names are arbitrary-length data; an empty title is legal.
    let long = "S".repeat(4_000);
    let replaced = base.replace(&format!("\"{TITLE_EN}\""), &format!("\"{long}\""));
    assert_eq!(parse_props(&replaced).unwrap().title_text, long);
    assert_eq!(parse_props(&base.replace(&format!("\"{TITLE_EN}\""), "\"\"")).unwrap().title_text, "");

    let replace = |from: &str, to: &str| base.replace(from, to);
    for seat in [MIN_SEAT, 85, 184, MAX_SEAT] {
        assert_eq!(parse_props(&replace("\"seat\": 153", &format!("\"seat\": {seat}"))).unwrap().seat, seat);
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `titleText`"),
        (replace("\"titleText\": \"Weekly summary\",", ""), "string `titleText`"),
        (replace(&format!("\"{TITLE_EN}\""), "7"), "string `titleText`"),
        (replace("\"statusText\": \"Active\",", ""), "string `statusText`"),
        (replace(&format!("\"{STATUS_EN}\""), "\" \""), "non-empty `statusText`"),
        (replace(&format!("\"{STATUS_EN}\""), "null"), "string `statusText`"),
        (replace("\"promptText\": \"Prompt: Summarise the notes\",", ""), "string `promptText`"),
        (replace(&format!("\"{PROMPT_EN}\""), "\"\""), "non-empty `promptText`"),
        (replace("\"metaLines\": [\"Next run: 20 Nov 2026, 09:30\", \"Ends: 20 Nov 2026, 09:30\", \"1 run\"],", ""), "array `metaLines`"),
        (replace("\"metaLines\": [", "\"metaLines\": [null, "), "metaLines[0]"),
        (replace("\"metaLines\": [", "\"metaLines\": [\"\", "), "metaLines[0]"),
        (replace("\"errorText\": null", "\"errorText\": \"\""), "non-empty string or null"),
        (replace("\"errorText\": null", "\"errorText\": 1"), "string or null"),
        (replace("\"errorKeptText\": null", "\"errorKeptText\": false"), "string or null"),
        (replace("\"noSessionText\": null", "\"noSessionText\": \"  \""), "non-empty string or null"),
        (replace("\"seat\": 153", "\"seat\": 59"), "60..=480"),
        (replace("\"seat\": 153", "\"seat\": 481"), "60..=480"),
        (replace("\"seat\": 153", "\"seat\": 153.5"), "60..=480"),
        (replace("\"seat\": 153", "\"seat\": \"102\""), "60..=480"),
        (replace("\"seat\": 153", "\"seat\": null"), "60..=480"),
        (replace("\"seat\": 153", "\"seat\": 153, \"sessionID\": \"ses_1\""), "exactly"),
        (replace("\"seat\": 153", "\"seat\": 153, \"onClick\": \"delete\""), "exactly"),
        (base.replace(",\n        \"seat\": 153", ""), "60..=480"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(
            err.contains(expected),
            "error `{err}` should mention `{expected}` for `{json}`"
        );
    }

    // Empty metaLines (no trigger, timezone, dates or runs) is still valid JSON
    // when all optional fields are null.
    let empty_meta = parse_props(&base.replace(
        "\"metaLines\": [\"Next run: 20 Nov 2026, 09:30\", \"Ends: 20 Nov 2026, 09:30\", \"1 run\"]",
        "\"metaLines\": []",
    ))
    .unwrap();
    assert!(empty_meta.meta_lines.is_empty());
    assert_eq!(host_seat(&empty_meta), 64, "20 header + 4 gap + 2x20 prompt lines (27 chars / 26 columns)");
}

#[test]
fn a11y_mirror_is_pruned_and_adds_no_tab_stops() {
    for dark in [false, true] {
        let props = parse_props(&de_json()).unwrap();
        let mut rt = runtime(props, dark);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> =
            rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert!(!raw.contains(TITLE_DE), "the host spans own the accessible text");
        let tree = rt.accessibility_json();
        assert!(
            !tree.to_string().contains("schedule-row-copy"),
            "a11y tree must not contain the island: {tree}"
        );
        assert_eq!(elem(&rt, "schedule-row-copy").label, None);
        assert_eq!(elem(&rt, "schedule-row-copy").test_id.as_deref(), Some("schedule-row-copy"));
        assert_eq!(elem(&rt, "schedule-row-copy-title").text.as_deref(), Some(TITLE_DE));
        assert_eq!(elem(&rt, "schedule-row-copy-status").test_id.as_deref(), Some("schedule-row-copy-status"));

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "row buttons and links stay host-side (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_all_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let muted = muted_ink(&t);
        let badge = badge_fill(&t);
        let border = badge_border(&t);
        for ink in [t.text_primary(), t.text_secondary(), muted, error_ink(&t)] {
            assert_eq!(ink.a, 1.0);
            assert!(
                t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
                "ink {ink:?} on {background:?} (dark={dark}): {:.2}",
                t.contrast(ink, background)
            );
        }
        assert!(t.contrast(t.text_primary(), badge) >= MIN_TEXT_CONTRAST);
        assert_eq!(background.a, 1.0);
        assert_eq!(badge.a, 1.0);
        assert_eq!(border.a, 1.0);

        let props = parse_props(&de_json()).unwrap();
        let rt = runtime(props, dark);
        assert_eq!(elem(&rt, "schedule-row-copy").fill, background);
        assert_eq!(elem(&rt, "schedule-row-copy").effective_fill, Some(background));
        assert_eq!(elem(&rt, "schedule-row-copy-title").text_color, Some(t.text_primary()));
        assert_eq!(elem(&rt, "schedule-row-copy-status-text").text_color, Some(t.text_primary()));
        assert_eq!(elem(&rt, "schedule-row-copy-status").fill, badge);
        assert_eq!(elem(&rt, "schedule-row-copy-prompt").text_color, Some(t.text_secondary()));
        assert_eq!(elem(&rt, "schedule-row-copy-meta-0").text_color, Some(muted));
        assert_eq!(elem(&rt, "schedule-row-copy-error").text_color, Some(error_ink(&t)));
        assert_eq!(elem(&rt, "schedule-row-copy-error-kept").text_color, Some(muted));
        assert_eq!(elem(&rt, "schedule-row-copy-no-session").text_color, Some(muted));
        assert_opaque_clear(&rt, background, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!(demo.seat, host_seat(&demo));
        assert_eq!(demo.seat, 280);
    }
}

#[test]
fn host_seat_formula_matches_real_en_de_and_long_user_names() {
    let en = parse_props(&en_json()).unwrap();
    assert_eq!(host_seat(&en), 153);
    // 20 (one header line) + 4 + 2*20 (prompt at 26 conservative columns) +
    // 4 + 17*(2 + 2 + 1) (each meta span wraps within its own row) = 153 pt.
    assert_eq!(en.seat, 153);

    let de = parse_props(&de_json()).unwrap();
    assert_eq!(host_seat(&de), 354);
    assert_eq!(de.seat, 354);

    // Regression: even when two wide metadata spans wrap onto separate rows,
    // the row seat reserves both lines instead of packing them as small chips.
    let mut wrapped_meta = en.clone();
    wrapped_meta.title_text = "Short".into();
    wrapped_meta.prompt_text = "Prompt: x".into();
    wrapped_meta.meta_lines = vec!["W".repeat(META_COLUMNS); 2];
    wrapped_meta.error_text = None;
    wrapped_meta.error_kept_text = None;
    wrapped_meta.no_session_text = None;
    wrapped_meta.seat = host_seat(&wrapped_meta);
    assert_eq!(wrapped_meta.seat, 82);
    let rt = runtime_at(wrapped_meta.clone(), false, NARROW_WIDTH);
    let first_meta = elem(&rt, "schedule-row-copy-meta-0");
    let second_meta = elem(&rt, "schedule-row-copy-meta-1");
    assert!(
        second_meta.rect[1] > first_meta.rect[1],
        "separately wrapping metadata spans occupy distinct rows: {:?} vs {:?}",
        first_meta.rect,
        second_meta.rect
    );
    assert_inside_seat(&rt, NARROW_WIDTH, wrapped_meta.seat, "two wrapped metadata rows");

    // Empty optional fields still produce a valid minimal seat.
    let mut minimal = en.clone();
    minimal.title_text.clear();
    minimal.prompt_text = "Prompt: x".into();
    minimal.meta_lines.clear();
    assert_eq!(host_seat(&minimal), MIN_SEAT);

    // Arbitrary-length user schedule name: the formula grows with wrapped title
    // lines and clamps at MAX_SEAT.
    let mut long = en.clone();
    long.title_text = "S".repeat(400);
    let long_seat = host_seat(&long);
    assert!(long_seat > 200 && long_seat <= MAX_SEAT, "long title seat={long_seat}");
    long.title_text = "S".repeat(20_000);
    assert_eq!(host_seat(&long), MAX_SEAT);
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for raw in [en_json(), de_json()] {
        let props = parse_props(&raw).unwrap();
        let seat = props.seat;
        assert_eq!(seat, host_seat(&props));
        for dark in [false, true] {
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            let root = elem(&rt, "schedule-row-copy");
            assert_eq!(root.rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let title = elem(&rt, "schedule-row-copy-title");
            let badge = elem(&rt, "schedule-row-copy-status");
            let prompt = elem(&rt, "schedule-row-copy-prompt");
            assert_eq!(title.text.as_deref(), Some(props.title_text.as_str()));
            assert_eq!(elem(&rt, "schedule-row-copy-status-text").text.as_deref(), Some(props.status_text.as_str()));
            assert_eq!(badge.rect[3], BADGE_HEIGHT);
            assert_eq!(prompt.text.as_deref(), Some(props.prompt_text.as_str()));
            assert_eq!(
                title.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            assert_eq!(
                prompt.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            assert_eq!(
                elem(&rt, "schedule-row-copy-meta-0").text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((META_FONT.size, META_FONT.weight, META_FONT.line_height))
            );
            assert_eq!(title.rect[0], 0.0, "title starts at the left edge");
            assert_eq!(title.rect[1], 0.0, "title starts at the top edge (no center_y)");
            assert!(!title.truncate && !title.text_cut, "long titles wrap, never ellipsize");
            assert!(!prompt.truncate && !prompt.text_cut, "prompt wraps inside the seat");
            for element in rt.elements() {
                assert!(
                    element.text_size.map(|size| size[1] <= element.rect[3] + 1.0).unwrap_or(true),
                    "wrapped text fits its box: {} {:?} vs {:?}",
                    element.key.unwrap_or_default(),
                    element.text_size,
                    element.rect
                );
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("dark={dark}"));
            assert_eq!(rt.scroll_max_f64("schedule-row-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("dark={dark}"));

            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            assert_inside_seat(&wide, PHONE_WIDTH, seat, &format!("390px dark={dark}"));
            assert_eq!(wide.scroll_max_f64("schedule-row-copy"), None);
        }
    }
}

#[test]
fn long_user_schedule_name_wraps_inside_narrow_column() {
    // 120 uppercase/word-separated code points of user data at 262 pt.
    let name = "Quarterly infrastructure and deployment review notes for the whole platform";
    let mut props = parse_props(&en_json()).unwrap();
    props.title_text = name.to_owned();
    props.seat = host_seat(&props);
    assert!(props.seat > 85 && props.seat < MAX_SEAT);
    for dark in [false, true] {
        let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
        assert!(!elem(&rt, "schedule-row-copy-title").truncate);
        assert_inside_seat(&rt, NARROW_WIDTH, props.seat, &format!("long title dark={dark}"));
        assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("long title dark={dark}"));
    }
    // A single 2 000-character unbroken user name stays horizontally bounded
    // via wrap_anywhere (the host `break-words` equivalent), even at MAX_SEAT.
    let mut extreme = props;
    extreme.title_text = "X".repeat(2_000);
    extreme.seat = host_seat(&extreme);
    assert_eq!(extreme.seat, MAX_SEAT);
    let rt = runtime_at(extreme, true, NARROW_WIDTH);
    for element in rt.elements() {
        assert!(
            element.rect[0] >= -0.1 && element.rect[0] + element.rect[2] <= NARROW_WIDTH + 0.5,
            "{} stays inside {NARROW_WIDTH}pt: {:?}",
            element.key.unwrap_or_default(),
            element.rect
        );
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden() {
    let props = parse_props(&de_json()).unwrap();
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
    }
}

#[test]
fn seat_bounds_hold_both_themes_at_extremes() {
    let base = parse_props(&en_json()).unwrap();
    for dark in [false, true] {
        for seat in [MIN_SEAT, 85, 184, MAX_SEAT] {
            let mut props = base.clone();
            props.seat = seat;
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "schedule-row-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("seat={seat}, dark={dark}"));
        }
    }
}
