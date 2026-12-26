//! Headless tests for the `openchat-compaction-notice` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 390.0;
const SUMMARY: &str = "Compaction finished · Automatic";

fn props_json() -> String {
    r#"{
        "summaryLine": "Compaction finished · Automatic",
        "status": "ended",
        "seat": 24
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<CompactionNoticeState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: CompactionNoticeProps, dark: bool) -> Runtime<CompactionNoticeState> {
    let seat = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(CompactionNoticeState::from_props(props))
        .headless_runtime(seat, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<CompactionNoticeState>, expected: Color, context: &str) {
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

fn background_from_clear(rt: &Runtime<CompactionNoticeState>) -> Color {
    let clear = rt.clear_color();
    Color::srgb_u8(
        (clear[0] * 255.0).round() as u8,
        (clear[1] * 255.0).round() as u8,
        (clear[2] * 255.0).round() as u8,
    )
}

#[test]
fn parse_props_requires_exact_summary_line_status_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.summary_line, SUMMARY);
    assert_eq!(parsed.status, Status::Ended);
    assert_eq!(parsed.seat, 24);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for status in ["started", "ended", "failed"] {
        let json = replace("\"ended\"", &format!("\"{status}\""));
        assert_eq!(parse_props(&json).unwrap().status, Status::parse(status).unwrap());
    }
    for seat in [MIN_SEAT, 24, 44, MAX_SEAT] {
        let json = replace("\"seat\": 24", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }
    assert_eq!(
        parse_props(&replace(
            "\"Compaction finished · Automatic\"",
            "\"Komprimierung abgeschlossen · Automatisch\""
        ))
        .unwrap()
        .summary_line,
        "Komprimierung abgeschlossen · Automatisch"
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `summaryLine`"),
        (
            replace("\"Compaction finished · Automatic\"", "\"\""),
            "non-empty `summaryLine`",
        ),
        (
            replace("\"Compaction finished · Automatic\"", "\"   \\n  \""),
            "non-empty `summaryLine`",
        ),
        (
            replace("\"Compaction finished · Automatic\"", "42"),
            "string `summaryLine`",
        ),
        (
            replace("\"summaryLine\": \"Compaction finished · Automatic\",", ""),
            "string `summaryLine`",
        ),
        (replace("\"ended\"", "\"cancelled\""), "`status`"),
        (replace("\"ended\"", "\"ENDED\""), "`status`"),
        (replace("\"status\": \"ended\"", "\"status\": 1"), "string `status`"),
        (replace("\"status\": \"ended\",", ""), "string `status`"),
        (replace("\"seat\": 24", "\"seat\": 23"), "24..=96"),
        (replace("\"seat\": 24", "\"seat\": 97"), "24..=96"),
        (replace("\"seat\": 24", "\"seat\": 0"), "24..=96"),
        (replace("\"seat\": 24", "\"seat\": -24"), "24..=96"),
        (replace("\"seat\": 24", "\"seat\": 24.5"), "24..=96"),
        (replace("\"seat\": 24", "\"seat\": \"24\""), "24..=96"),
        (replace("\"seat\": 24", "\"seat\": null"), "24..=96"),
        (replace("\"seat\": 24", "\"seat\": true"), "24..=96"),
        (
            replace("\"seat\": 24", "\"seat\": 24, \"sessionID\": \"ses_1\""),
            "exactly summaryLine, status and seat",
        ),
        (
            replace("\"seat\": 24", "\"seat\": 24, \"credential\": \"secret\""),
            "exactly summaryLine, status and seat",
        ),
        (
            replace(
                "\"Compaction finished · Automatic\",\n        \"status\": \"ended\"",
                "\"Compaction finished · Automatic\"",
            ),
            "string `status`",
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
fn a11y_mirror_prunes_the_island_and_adds_no_tab_stops() {
    for dark in [false, true] {
        for status in [Status::Started, Status::Ended, Status::Failed] {
            let mut props = parse_props(&props_json()).unwrap();
            props.status = status;
            let mut rt = runtime(props, dark);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> = rune_json::parse_owned(&raw)
                .expect("a11y_json is valid")
                .into_array()
                .expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into the mirror: {raw}");
            assert!(
                !raw.contains(SUMMARY),
                "the host sr-only span is the sole accessible summary line"
            );

            let root = elem(&rt, "compaction-notice");
            let summary = elem(&rt, "compaction-notice-summary");
            assert_eq!(root.test_id.as_deref(), Some("compaction-notice"));
            assert_eq!(summary.test_id.as_deref(), Some("compaction-notice-summary"));
            assert_eq!(summary.text.as_deref(), Some(SUMMARY));
            assert_eq!(root.label, None);
            assert!(summary.wrap, "summary breaks anywhere when needed");
            assert!(summary.truncate, "summary is line-clamped to two lines");
            assert!(!summary.text_cut, "short summary is not cut");
            assert_eq!(elem(&rt, "compaction-notice-dot").test_id.as_deref(), Some("compaction-notice-dot"));

            for _ in 0..3 {
                rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                rt.frame(DT);
            }
            assert!(
                rt.elements().iter().all(|el| !el.focusable && !el.focused),
                "no interactive nodes or tab stops in dark={dark}, status={status:?}"
            );
        }
    }
}

#[test]
fn clear_color_is_opaque_and_summary_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let fill = t.bg_surface();
        let border = border_color(&t, fill);
        assert_eq!(fill.a, 1.0, "bg_surface is opaque in dark={dark}");
        assert_eq!(border.a, 1.0, "precomposited border_subtle is opaque in dark={dark}");
        assert!(
            t.contrast(t.text_secondary(), fill) >= MIN_TEXT_CONTRAST,
            "text_secondary on bg_surface in dark={dark}: {:.2}",
            t.contrast(t.text_secondary(), fill)
        );
        if !dark {
            assert!(
                t.contrast(t.text_muted(), fill) < MIN_TEXT_CONTRAST,
                "text_muted fails AA on light bg_surface"
            );
            // Translucent light tokens never reach the canvas directly.
            assert!(t.border_subtle().a < 1.0);
            assert!(t.bg_hover().a < 1.0);
            assert!(t.bg_selected().a < 1.0);
        }

        for status in [Status::Started, Status::Ended, Status::Failed] {
            let halo = dot_halo(&t, status, fill);
            assert_eq!(halo.a, 1.0, "status halo is opaque in dark={dark}, status={status:?}");
            assert_eq!(status.dot_color(&t).a, 1.0);
            for seat in [24, 44] {
                let mut props = parse_props(&props_json()).unwrap();
                props.status = status;
                props.seat = seat;
                let rt = runtime(props, dark);
                let root = elem(&rt, "compaction-notice");
                assert_eq!(root.fill, fill, "root fill in dark={dark}, status={status:?}, seat={seat}");
                assert_eq!(root.border_color, Some(border));
                assert_eq!(root.radius, t.radius_sm());
                assert_eq!(elem(&rt, "compaction-notice-dot").fill, halo);
                let core = dot_core_color(&t, status, fill);
                assert_eq!(elem(&rt, "compaction-notice-dot-core").fill, core);
                assert!(
                    t.contrast(core, halo) >= 3.0,
                    "dot core reaches 3:1 on its halo in dark={dark}, status={status:?}"
                );
                assert_eq!(
                    elem(&rt, "compaction-notice-summary").text_color,
                    Some(t.text_secondary()),
                    "summary ink in dark={dark}, status={status:?}, seat={seat}"
                );
                assert_opaque_clear(&rt, fill, &format!("status={status:?}, seat={seat}, dark={dark}"));
                assert!(
                    t.contrast(t.text_secondary(), background_from_clear(&rt)) >= MIN_TEXT_CONTRAST,
                    "text on the real clear colour in dark={dark}, status={status:?}, seat={seat}"
                );
            }
        }
    }
}

#[test]
fn fine_and_coarse_seats_fit_the_row_without_scroll() {
    for dark in [false, true] {
        for status in [Status::Started, Status::Ended, Status::Failed] {
            for seat in [24, 44] {
                let mut props = parse_props(&props_json()).unwrap();
                props.status = status;
                props.seat = seat;
                let rt = runtime(props, dark);

                assert_eq!(elem(&rt, "compaction-notice").rect, [0.0, 0.0, WIDTH, seat as f32]);
                for element in rt.elements() {
                    assert!(
                        element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
                        "{} has no horizontal overflow (dark={dark}, status={status:?}, seat={seat})",
                        element.key.unwrap_or_default()
                    );
                    assert!(
                        element.rect[1] >= 0.0 && element.rect[1] + element.rect[3] <= seat as f32,
                        "{} fits the {seat}pt seat (dark={dark}, status={status:?})",
                        element.key.unwrap_or_default()
                    );
                }
                assert_eq!(rt.scroll_max_f64("compaction-notice"), None);
            }
        }
    }
}

#[test]
fn extreme_accepted_seats_keep_the_opaque_row_inside_390pt() {
    for seat in [MIN_SEAT, MAX_SEAT] {
        let mut props = parse_props(&props_json()).unwrap();
        props.seat = seat;
        let rt = runtime(props, false);
        assert_eq!(elem(&rt, "compaction-notice").rect, [0.0, 0.0, WIDTH, seat as f32]);
        for element in rt.elements() {
            assert!(
                element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
                "{} stays inside 390pt at seat={seat}",
                element.key.unwrap_or_default()
            );
            assert!(
                element.rect[1] + element.rect[3] <= seat as f32,
                "{} stays inside the {seat}pt seat",
                element.key.unwrap_or_default()
            );
        }
        assert_opaque_clear(&rt, Tokens::resolve(false).bg_surface(), &format!("seat={seat}"));
    }
}

#[test]
fn long_summary_line_wraps_to_two_lines_without_horizontal_overflow() {
    let long_lines = [
        format!("Compaction finished · {}", "W".repeat(180)),
        "Komprimierung abgeschlossen · ".to_owned() + &"ÄÖÜäöü ".repeat(40),
    ];
    for dark in [false, true] {
        for summary in &long_lines {
            // Host seats for two wrapped lines: max(floor, 16*2+6).
            for seat in [38, 44] {
                let mut props = parse_props(&props_json()).unwrap();
                props.summary_line = summary.clone();
                props.seat = seat;
                let rt = runtime(props, dark);

                let label = elem(&rt, "compaction-notice-summary");
                assert_eq!(label.text.as_deref(), Some(summary.as_str()));
                assert!(
                    label.truncate && label.text_cut,
                    "very long summary ellipsizes after two lines (dark={dark}, seat={seat})"
                );
                assert!(label.wrap, "long unbroken type uses wrap_anywhere");
                let text_size = label.text_size.expect("laid-out text size");
                assert!(
                    text_size[1] <= 32.5,
                    "clamped to two lines (dark={dark}, seat={seat}): text_size={text_size:?}"
                );
                for element in rt.elements() {
                    assert!(
                        element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
                        "{} stays inside 390pt (dark={dark}, seat={seat})",
                        element.key.unwrap_or_default()
                    );
                    assert!(
                        element.rect[1] + element.rect[3] <= seat as f32,
                        "{} stays inside the {seat}pt seat (dark={dark})",
                        element.key.unwrap_or_default()
                    );
                }
                assert_eq!(
                    rt.scroll_max_f64("compaction-notice"),
                    None,
                    "no horizontal scroll for a long summary (dark={dark}, seat={seat})"
                );
            }
        }
    }
}
