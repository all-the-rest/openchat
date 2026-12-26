//! Headless tests for the `openchat-subagent-run-detail` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest transcript detail column: 320 px viewport − 32 pt transcript
/// `px-4` − 24 pt `li p-3`.
const NARROW_WIDTH: f32 = 264.0;
/// 390 px viewport minus 32 pt transcript padding minus 24 pt `li p-3`.
const PHONE_WIDTH: f32 = 334.0;

const STARTED_EN: &str = "Started: Dec 26, 2025, 12:53 PM";
const FINISHED_EN: &str = "Finished: Dec 26, 2025, 12:55 PM";
const STARTED_DE: &str = "Gestartet: 26.12.2025, 12:53";
const FINISHED_DE: &str = "Beendet: 26.12.2025, 12:55";
const BODY_EN: &str =
    "The result and replies stay in the subagent's conversation — open the thread to read them.";
const BODY_DE: &str = "Ergebnis und Antworten bleiben im Gespräch des Subagenten — öffne den Thread, um sie zu lesen.";

fn props_json() -> String {
    r#"{
        "startedText": "Started: Dec 26, 2025, 12:53 PM",
        "finishedText": "Finished: Dec 26, 2025, 12:55 PM",
        "bodyText": "The result and replies stay in the subagent's conversation — open the thread to read them.",
        "seat": 139
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<SubagentRunDetailState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: SubagentRunDetailProps,
    dark: bool,
    width: f32,
) -> Runtime<SubagentRunDetailState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(SubagentRunDetailState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: SubagentRunDetailProps, dark: bool) -> Runtime<SubagentRunDetailState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<SubagentRunDetailState>, expected: Color, context: &str) {
    assert_eq!(expected.a, 1.0, "expected fill must be opaque ({context})");
    let clear = rt.clear_color();
    assert!(
        (clear[3] - 1.0).abs() < 1e-6,
        "canvas clear is opaque ({context})"
    );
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

fn assert_inside_seat(rt: &Runtime<SubagentRunDetailState>, width: f32, seat: i32, context: &str) {
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(
            element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= width,
            "{key} has no horizontal overflow inside {width}pt ({context})"
        );
        assert!(
            element.rect[1] >= 0.0 && element.rect[1] + element.rect[3] <= seat as f32,
            "{key} fits the {seat}pt seat ({context}): {:?}",
            element.rect
        );
    }
}

#[test]
fn parse_props_requires_exact_fields_and_allows_empty_finished_text() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(
        parsed,
        SubagentRunDetailProps {
            started_text: STARTED_EN.to_owned(),
            finished_text: FINISHED_EN.to_owned(),
            body_text: BODY_EN.to_owned(),
            seat: 139,
        }
    );

    let replace = |from: &str, to: &str| base.replace(from, to);
    let started_quoted = format!("\"{STARTED_EN}\"");
    let finished_quoted = format!("\"{FINISHED_EN}\"");
    let body_quoted = format!("\"{BODY_EN}\"");
    // Running rows pass an explicit empty `finishedText`.
    let running = replace(&finished_quoted, "\"\"");
    assert_eq!(parse_props(&running).unwrap().finished_text, "");
    assert_eq!(
        parse_props(&replace(&started_quoted, &format!("\"{STARTED_DE}\"")))
            .unwrap()
            .started_text,
        STARTED_DE
    );
    assert_eq!(
        parse_props(&replace(&finished_quoted, &format!("\"{FINISHED_DE}\"")))
            .unwrap()
            .finished_text,
        FINISHED_DE
    );
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{BODY_DE}\"")))
            .unwrap()
            .body_text,
        BODY_DE
    );
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{long}\"")))
            .unwrap()
            .body_text,
        long
    );
    for seat in [MIN_SEAT, 139, 200, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 139", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `startedText`"),
        (replace(&started_quoted, "\"\""), "non-empty `startedText`"),
        (
            replace(&started_quoted, "\"   \""),
            "non-empty `startedText`",
        ),
        (replace(&started_quoted, "7"), "string `startedText`"),
        (
            replace("\"startedText\": \"Started: Dec 26, 2025, 12:53 PM\",", ""),
            "string `startedText`",
        ),
        (replace(&finished_quoted, "null"), "string `finishedText`"),
        (replace(&finished_quoted, "4"), "string `finishedText`"),
        (
            replace(
                "\"finishedText\": \"Finished: Dec 26, 2025, 12:55 PM\",",
                "",
            ),
            "string `finishedText`",
        ),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\"  \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "3"), "string `bodyText`"),
        (
            replace(
                "\"bodyText\": \"The result and replies stay in the subagent's conversation — open the thread to read them.\",",
                "",
            ),
            "string `bodyText`",
        ),
        (replace("\"seat\": 139", "\"seat\": 44"), "45..=320"),
        (replace("\"seat\": 139", "\"seat\": 321"), "45..=320"),
        (replace("\"seat\": 139", "\"seat\": 0"), "45..=320"),
        (replace("\"seat\": 139", "\"seat\": -45"), "45..=320"),
        (replace("\"seat\": 139", "\"seat\": 139.5"), "45..=320"),
        (replace("\"seat\": 139", "\"seat\": \"139\""), "45..=320"),
        (replace("\"seat\": 139", "\"seat\": null"), "45..=320"),
        (replace("\"seat\": 139", "\"seat\": true"), "45..=320"),
        (
            replace("\"seat\": 139", "\"seat\": 139, \"id\": \"detail\""),
            "exactly startedText, finishedText, bodyText and seat",
        ),
        (
            replace(
                "\"seat\": 139",
                "\"seat\": 139, \"onClick\": \"openThread\"",
            ),
            "exactly startedText, finishedText, bodyText and seat",
        ),
        (
            replace("\"seat\": 139", "\"seat\": 139, \"credential\": \"secret\""),
            "exactly startedText, finishedText, bodyText and seat",
        ),
        (base.replace(",\n        \"seat\": 139", ""), "45..=320"),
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
        let props = parse_props(&props_json()).unwrap();
        let mut rt = runtime(props, dark);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> = rune_json::parse_owned(&raw)
            .expect("a11y_json is valid")
            .into_array()
            .expect("array");
        assert!(
            entries.is_empty(),
            "a11y-hidden island leaks into mirror: {raw}"
        );
        assert!(
            !raw.contains(STARTED_EN) && !raw.contains(FINISHED_EN) && !raw.contains(BODY_EN),
            "the host spans and p own the accessible text"
        );
        let tree = rt.accessibility_json();
        assert!(
            !tree.to_string().contains("subagent-run-detail"),
            "a11y tree must not contain the island: {tree}"
        );
        assert_eq!(elem(&rt, "subagent-run-detail").label, None);
        assert_eq!(
            elem(&rt, "subagent-run-detail").test_id.as_deref(),
            Some("subagent-run-detail")
        );
        assert_eq!(
            elem(&rt, "subagent-run-detail-times").text.as_deref(),
            Some(join_times(STARTED_EN, FINISHED_EN).as_str())
        );
        assert_eq!(
            elem(&rt, "subagent-run-detail-body").text.as_deref(),
            Some(BODY_EN)
        );

        for _ in 0..3 {
            rt.key(KeyEvent {
                key: Key::Tab,
                mods: Mods::default(),
            });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "toggle, badge and link focus stay with the host (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_both_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let times = times_ink(&t);
        let body = body_ink(&t);
        assert_eq!(background.a, 1.0);
        assert_eq!(times.a, 1.0);
        assert_eq!(body.a, 1.0);
        assert!(
            t.contrast(times, background) >= MIN_TEXT_CONTRAST,
            "times AA (dark={dark}): {:.2}",
            t.contrast(times, background)
        );
        assert!(
            t.contrast(body, background) >= MIN_TEXT_CONTRAST,
            "body AA (dark={dark}): {:.2}",
            t.contrast(body, background)
        );
        assert_eq!(
            body,
            t.text_secondary(),
            "body keeps the host text-secondary token"
        );
        if t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST {
            assert_ne!(
                times,
                t.text_muted(),
                "raw muted is darkened to AA (dark={dark})"
            );
        }

        for seat in [MIN_SEAT, 122, 139, MAX_SEAT] {
            let props = SubagentRunDetailProps {
                started_text: STARTED_EN.to_owned(),
                finished_text: "".to_owned(),
                body_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            let root = elem(&rt, "subagent-run-detail");
            assert_eq!(
                root.fill, background,
                "root fill in dark={dark}, seat={seat}"
            );
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(
                elem(&rt, "subagent-run-detail-times").text_color,
                Some(times)
            );
            assert_eq!(elem(&rt, "subagent-run-detail-body").text_color, Some(body));
            assert_opaque_clear(&rt, background, &format!("dark={dark}, seat={seat}"));
        }
    }
}

#[test]
fn running_times_join_omits_the_separator() {
    assert_eq!(join_times(STARTED_EN, ""), STARTED_EN);
    assert_eq!(
        join_times(STARTED_EN, FINISHED_EN),
        format!("{STARTED_EN}  {FINISHED_EN}")
    );
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!(demo.started_text, STARTED_EN);
        assert_eq!(demo.finished_text, FINISHED_EN);
        assert_eq!(demo.body_text, BODY_EN);
        assert_eq!(
            host_seat(&demo.started_text, &demo.finished_text, &demo.body_text),
            demo.seat
        );
        assert_eq!(demo.seat, 139);
    }
}

#[test]
fn host_seat_formula_matches_real_en_and_de_running_and_finished_states() {
    // Narrow 264 pt column, 30 conservative times columns / 28 body columns,
    // 17 pt times line, 8 pt gap-2, 20 pt body line, 45..=320 pt.
    let cases = [
        // en running: 31 chars -> 2 times lines, 90 chars -> 4 body lines.
        (STARTED_EN, "", BODY_EN, 17 * 2 + 8 + 20 * 4),
        // en finished: 65 joined chars -> 3 times lines.
        (STARTED_EN, FINISHED_EN, BODY_EN, 17 * 3 + 8 + 20 * 4),
        // de running: 29 chars -> 1 times line, 94 chars -> 4 body lines.
        (STARTED_DE, "", BODY_DE, 17 * 1 + 8 + 20 * 4),
        // de finished: 29 + 2 + 26 = 57 joined chars -> 2 times lines.
        (STARTED_DE, FINISHED_DE, BODY_DE, 17 * 2 + 8 + 20 * 4),
        // Minimal copy hits the 45 pt floor.
        ("Started: now", "", "Result in thread.", MIN_SEAT),
    ];
    for (started, finished, body, expected) in cases {
        assert_eq!(
            host_seat(started, finished, body),
            expected,
            "seat for {started:?} / {finished:?} / {} chars",
            body.chars().count()
        );
        assert!((MIN_SEAT..=MAX_SEAT).contains(&expected));
    }
    let repeated = "x".repeat(4_000);
    assert_eq!(host_seat(STARTED_EN, "", &repeated), MAX_SEAT);
    assert_eq!(host_seat(&repeated, &repeated, &repeated), MAX_SEAT);
    assert_eq!(
        (STARTED_EN.chars().count() + TIMES_COLUMNS - 1) / TIMES_COLUMNS,
        2
    );
    assert_eq!(
        (join_times(STARTED_EN, FINISHED_EN).chars().count() + TIMES_COLUMNS - 1) / TIMES_COLUMNS,
        3
    );
    assert_eq!(
        (STARTED_DE.chars().count() + TIMES_COLUMNS - 1) / TIMES_COLUMNS,
        1
    );
    assert_eq!(
        (BODY_EN.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS,
        4
    );
    assert_eq!(
        (BODY_DE.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS,
        4
    );
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_in_running_and_finished_states() {
    // At 320 px the detail text column is 264 pt. Every real localized state
    // must fit its formula seat with no clipped lines, no scrolling and
    // top-left alignment (no vertical centering from `center_y()`).
    for (started, finished, body) in [
        (STARTED_EN, "", BODY_EN),
        (STARTED_EN, FINISHED_EN, BODY_EN),
        (STARTED_DE, "", BODY_DE),
        (STARTED_DE, FINISHED_DE, BODY_DE),
    ] {
        let seat = host_seat(started, finished, body);
        let props = SubagentRunDetailProps {
            started_text: started.to_owned(),
            finished_text: finished.to_owned(),
            body_text: body.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(
                elem(&rt, "subagent-run-detail").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]
            );
            let times = elem(&rt, "subagent-run-detail-times");
            let paragraph = elem(&rt, "subagent-run-detail-body");
            assert_eq!(
                times.text.as_deref(),
                Some(join_times(started, finished).as_str())
            );
            assert_eq!(paragraph.text.as_deref(), Some(body));
            assert_eq!(
                times
                    .text_style
                    .as_ref()
                    .map(|s| (s.size, s.weight, s.line_height)),
                Some((TIMES_FONT.size, TIMES_FONT.weight, TIMES_FONT.line_height))
            );
            assert_eq!(
                paragraph
                    .text_style
                    .as_ref()
                    .map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            assert_eq!(times.text_color, Some(times_ink(&Tokens::resolve(dark))));
            assert_eq!(paragraph.text_color, Some(body_ink(&Tokens::resolve(dark))));
            assert_eq!(
                times.rect[1], 0.0,
                "times top-aligned (dark={dark}, {started})"
            );
            assert_eq!(
                paragraph.rect[1],
                times.rect[3] + GAP,
                "paragraph follows the times row by gap-2 (dark={dark}, {started})"
            );
            assert!(
                !times.truncate && !times.text_cut,
                "no clipped times lines at {NARROW_WIDTH}pt (dark={dark}): {started}"
            );
            assert!(
                !paragraph.truncate && !paragraph.text_cut,
                "no clipped body lines at {NARROW_WIDTH}pt (dark={dark}): {started}"
            );
            let times_size = times.text_size.expect("laid-out times size");
            assert!(
                times_size[1] <= times.rect[3] + 1.0,
                "every wrapped times line fits its box (dark={dark}): {:?} vs {:?}",
                times_size,
                times.rect
            );
            let body_size = paragraph.text_size.expect("laid-out body size");
            assert!(
                body_size[1] <= paragraph.rect[3] + 1.0,
                "every wrapped body line fits its box (dark={dark}): {:?} vs {:?}",
                body_size,
                paragraph.rect
            );
            assert_inside_seat(
                &rt,
                NARROW_WIDTH,
                seat,
                &format!("real copy {started} / {finished}, dark={dark}"),
            );
            assert_eq!(
                rt.scroll_max_f64("subagent-run-detail"),
                None,
                "no scroll viewport"
            );
            assert_eq!(rt.scroll_max_f64("subagent-run-detail-body"), None);
            assert_opaque_clear(
                &rt,
                fill(&Tokens::resolve(dark)),
                &format!("real copy {started} / {finished}, dark={dark}"),
            );

            // The same seat also fits the 390 px viewport (334 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let times = elem(&wide, "subagent-run-detail-times");
            let paragraph = elem(&wide, "subagent-run-detail-body");
            assert!(
                !times.truncate && !times.text_cut,
                "no clipped times at 390 px"
            );
            assert!(
                !paragraph.truncate && !paragraph.text_cut,
                "no clipped body at 390 px"
            );
            assert_inside_seat(
                &wide,
                PHONE_WIDTH,
                seat,
                &format!("390px real copy {started} / {finished}, dark={dark}"),
            );
            assert_eq!(wide.scroll_max_f64("subagent-run-detail"), None);
        }
    }
}

#[test]
fn web_mirror_paints_both_lines_a11y_hidden() {
    for (started, finished, body) in [
        (STARTED_EN, "", BODY_EN),
        (STARTED_DE, FINISHED_DE, BODY_DE),
    ] {
        let props = SubagentRunDetailProps {
            started_text: started.to_owned(),
            finished_text: finished.to_owned(),
            body_text: body.to_owned(),
            seat: host_seat(started, finished, body),
        };
        for dark in [false, true] {
            let mut rt = runtime(props.clone(), dark);
            rt.page_mode();
            rt.frame(0.0);
            let times_node = rt
                .export_nodes()
                .into_iter()
                .find(|node| node.path.ends_with("subagent-run-detail-times"))
                .expect("times node in the web mirror");
            let body_node = rt
                .export_nodes()
                .into_iter()
                .find(|node| node.path.ends_with("subagent-run-detail-body"))
                .expect("body node in the web mirror");
            assert!(
                times_node
                    .inner
                    .contains(join_times(started, finished).as_str()),
                "mirror times: {}",
                times_node.inner
            );
            // The web mirror HTML-escapes text (`'` → `&#39;`, `&` → `&amp;`).
            let expected_body = body.replace('&', "&amp;").replace('\'', "&#39;");
            assert!(
                body_node.inner.contains(expected_body.as_str()),
                "mirror body: {}",
                body_node.inner
            );
            assert!(times_node.attrs.contains("aria-hidden=\"true\""));
            assert!(body_node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    for dark in [false, true] {
        for seat in [MIN_SEAT, 122, 139, MAX_SEAT] {
            let props = SubagentRunDetailProps {
                started_text: STARTED_EN.to_owned(),
                finished_text: "".to_owned(),
                body_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(
                elem(&rt, "subagent-run-detail").rect,
                [0.0, 0.0, PHONE_WIDTH, seat as f32]
            );
            assert_opaque_clear(
                &rt,
                fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"),
            );
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
