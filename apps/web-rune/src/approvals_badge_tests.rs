//! Headless tests for the `openchat-approvals-badge` Rune island (#165, #261).

use super::*;
use rune::{Color, Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;

fn props_json() -> String {
    r#"{
        "count": 3,
        "seat": 24
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<ApprovalsBadgeState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn has_elem(rt: &Runtime<ApprovalsBadgeState>, key: &str) -> bool {
    rt.elements().iter().any(|el| el.key.as_deref() == Some(key))
}

fn runtime(props: ApprovalsBadgeProps, dark: bool) -> Runtime<ApprovalsBadgeState> {
    let size = (props.seat as f32, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ApprovalsBadgeState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

#[test]
fn parse_props_accepts_the_strict_count_and_seat_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.count, 3);
    assert_eq!(parsed.seat, 24);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for count in [0, 1, 3, 99, MAX_COUNT] {
        assert_eq!(
            parse_props(&replace("\"count\": 3", &format!("\"count\": {count}")))
                .unwrap()
                .count,
            count as u32
        );
    }
    for seat in [MIN_SEAT, 24, 44, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 24", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "`count`"),
        (replace("\"count\": 3", "\"count\": -1"), "0..=9999"),
        (replace("\"count\": 3", "\"count\": 10000"), "0..=9999"),
        (replace("\"count\": 3", "\"count\": 3.5"), "0..=9999"),
        (replace("\"count\": 3", "\"count\": \"3\""), "0..=9999"),
        (replace("\"count\": 3", "\"count\": null"), "0..=9999"),
        (replace("\"count\": 3", "\"count\": true"), "0..=9999"),
        (replace("\"count\": 3,", ""), "`count`"),
        (replace("\"seat\": 24", "\"seat\": 19"), "20..=80"),
        (replace("\"seat\": 24", "\"seat\": 81"), "20..=80"),
        (replace("\"seat\": 24", "\"seat\": 0"), "20..=80"),
        (replace("\"seat\": 24", "\"seat\": -44"), "20..=80"),
        (replace("\"seat\": 24", "\"seat\": 24.5"), "20..=80"),
        (replace("\"seat\": 24", "\"seat\": \"24\""), "20..=80"),
        (replace("\"seat\": 24", "\"seat\": null"), "20..=80"),
        (replace("\"seat\": 24", "\"seat\": false"), "20..=80"),
        (replace("\"count\": 3,\n        \"seat\": 24", "\"count\": 3"), "20..=80"),
        (
            replace("\"seat\": 24", "\"seat\": 24, \"sessionId\": \"ses_1\""),
            "unknown prop `sessionId`",
        ),
        (
            replace("\"seat\": 24", "\"seat\": 24, \"label\": \"Approvals\""),
            "unknown prop `label`",
        ),
        (
            replace("\"seat\": 24", "\"seat\": 24, \"token\": \"secret\""),
            "unknown prop `token`",
        ),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}`");
    }
}

#[test]
fn a11y_mirror_prunes_the_island_and_adds_no_tab_stops() {
    for count in [0, 3, MAX_COUNT as u32] {
        for seat in [24, 44] {
            for dark in [false, true] {
                let mut rt = runtime(ApprovalsBadgeProps { count, seat }, dark);
                rt.set_tab_visits_controls(true);

                let raw = rt.a11y_json();
                let entries: Vec<Value> = rune_json::parse_owned(&raw)
                    .expect("a11y_json is valid")
                    .into_array()
                    .expect("array");
                assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
                let tree = rt.accessibility_json();
                assert!(
                    !tree.to_string().contains("approvals-badge"),
                    "a11y tree must not contain the island: {tree}"
                );
                assert_eq!(elem(&rt, "approvals-badge").label, None);
                assert_eq!(
                    elem(&rt, "approvals-badge").test_id.as_deref(),
                    Some("approvals-badge")
                );
                assert_eq!(elem(&rt, "approvals-badge-glyph").label, None);

                for _ in 0..3 {
                    rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                    rt.frame(DT);
                }
                assert!(
                    rt.elements().iter().all(|el| !el.focusable && !el.focused),
                    "focus stays on the host link (count={count}, seat={seat}, dark={dark})"
                );
            }
        }
    }
}

#[test]
fn pill_metrics_always_fit_inside_the_seat() {
    for seat in [MIN_SEAT, 24, 44, MAX_SEAT] {
        for count in [1, 9, 99, 999, MAX_COUNT as u32] {
            let (w, h, font) = pill_metrics(count, seat);
            assert!(w > 0.0 && h > 0.0 && font > 0.0);
            assert!(w <= seat as f32 - 2.0, "pill width {w} overflows seat {seat}");
            assert!(h <= seat as f32, "pill height {h} overflows seat {seat}");
        }
    }
}

#[test]
fn shield_and_count_pill_draw_for_both_counts_and_seats() {
    for seat in [24, 44] {
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let glyph = (seat as f32 * 0.65).clamp(12.0, 32.0);

            let zero = runtime(ApprovalsBadgeProps { count: 0, seat }, dark);
            assert!(!has_elem(&zero, "approvals-badge-pill"), "count 0 has no pill");
            assert!(!has_elem(&zero, "approvals-badge-count"), "count 0 has no number");
            let shield = elem(&zero, "approvals-badge-glyph");
            assert!((shield.rect[2] - glyph).abs() < 0.05, "glyph width: {}", shield.rect[2]);
            assert!((shield.rect[3] - glyph).abs() < 0.05, "glyph height: {}", shield.rect[3]);
            assert!(shield.text_color.is_none(), "vector strokes carry their colour");

            for count in [1, 3, MAX_COUNT as u32] {
                let rt = runtime(ApprovalsBadgeProps { count, seat }, dark);
                let root = elem(&rt, "approvals-badge");
                assert_eq!(root.rect, [0.0, 0.0, seat as f32, seat as f32]);
                let shield = elem(&rt, "approvals-badge-glyph");
                assert!((shield.rect[2] - glyph).abs() < 0.05, "glyph width: {}", shield.rect[2]);
                assert!((shield.rect[3] - glyph).abs() < 0.05, "glyph height: {}", shield.rect[3]);
                assert!(
                    (shield.rect[0] - (seat as f32 - glyph) / 2.0).abs() < 0.01
                        && (shield.rect[1] - (seat as f32 - glyph) / 2.0).abs() < 0.01,
                    "shield centered in the {seat}pt seat: {:?}",
                    shield.rect
                );

                let (pill_w, pill_h, _) = pill_metrics(count, seat);
                let pill = elem(&rt, "approvals-badge-pill");
                assert_eq!(pill.fill, t.accent(), "count pill fills primary/accent");
                // Rune quantizes layout to 1/64 pt.
                assert!((pill.rect[2] - pill_w).abs() < 0.05, "pill width: {}", pill.rect[2]);
                assert!((pill.rect[3] - pill_h).abs() < 0.05, "pill height: {}", pill.rect[3]);
                assert!((pill.rect[0] - (seat as f32 - pill_w)).abs() < 0.05);
                assert!((pill.rect[1] - (seat as f32 - pill_h)).abs() < 0.05);

                let expected = count.to_string();
                let number = elem(&rt, "approvals-badge-count");
                assert_eq!(number.text.as_deref(), Some(expected.as_str()));
                // `--color-primary-content` is `#0b0d11` in both themes.
                assert_eq!(number.text_color, Some(Color::srgb_u8(0x0b, 0x0d, 0x11)));
                for key in ["approvals-badge", "approvals-badge-glyph", "approvals-badge-pill"] {
                    let rect = elem(&rt, key).rect;
                    assert!(
                        rect[0] >= 0.0
                            && rect[0] + rect[2] <= seat as f32
                            && rect[1] >= 0.0
                            && rect[1] + rect[3] <= seat as f32,
                        "{key} overflows the {seat}pt seat: {rect:?}"
                    );
                }
                assert_eq!(rt.scroll_max_f64("approvals-badge"), None);
            }
        }
    }
}

#[test]
fn web_mirror_exports_the_hidden_vector_shield() {
    let t = Tokens::resolve(true);
    let hex = t.text_primary().hex();
    let mut rt = runtime(ApprovalsBadgeProps { count: 3, seat: 44 }, true);
    rt.page_mode();
    rt.frame(0.0);
    let svg = rt
        .export_nodes()
        .into_iter()
        .find(|node| node.path.ends_with("approvals-badge-glyph"))
        .expect("glyph node in the web mirror")
        .inner;
    assert!(svg.starts_with("<svg "), "svg: {svg}");
    assert!(svg.contains("aria-hidden=\"true\""), "svg: {svg}");
    assert!(svg.contains("focusable=\"false\""), "svg: {svg}");
    assert!(
        svg.contains("<polygon") || svg.contains("<polyline") || svg.contains("<path"),
        "svg: {svg}"
    );
    assert!(
        svg.contains(&hex[..7].to_ascii_lowercase()),
        "shield must paint text_primary (#{}) in svg: {svg}",
        &hex[..7]
    );
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<ApprovalsBadgeState>, expected: Color, context: &str) {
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

#[test]
fn clear_color_and_ink_are_opaque_and_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let fill = t.bg_app();
        let hover = opaque_over(t.bg_hover(), fill);
        assert_eq!(fill.a, 1.0);
        assert_eq!(hover.a, 1.0, "composited hover fill is opaque in dark={dark}");
        assert!(t.contrast(t.text_primary(), fill) >= 4.5, "shield on bg_app in dark={dark}");
        assert!(t.contrast(t.text_primary(), hover) >= 4.5, "shield on hover tint in dark={dark}");
        let count_ink = Color::srgb_u8(0x0b, 0x0d, 0x11);
        assert!(t.contrast(count_ink, t.accent()) >= 4.5, "count on primary in dark={dark}");

        for seat in [24, 44] {
            for count in [0, 3, MAX_COUNT as u32] {
                let rt = runtime(ApprovalsBadgeProps { count, seat }, dark);
                let root = elem(&rt, "approvals-badge");
                assert_eq!(root.fill, fill, "root fill in dark={dark}, seat={seat}, count={count}");
                assert_eq!(root.effective_fill, Some(fill));
                assert_opaque_clear(&rt, fill, &format!("count={count}, seat={seat}, dark={dark}"));
            }
        }

        for seat in [24, 44] {
            let mut rt = runtime(ApprovalsBadgeProps { count: 3, seat }, dark);
            rt.pointer_move(seat as f32 / 2.0, seat as f32 / 2.0);
            for _ in 0..45 {
                rt.frame(DT);
            }
            let root = elem(&rt, "approvals-badge");
            assert!(root.hover > 0.9, "hover activates (seat={seat}, dark={dark})");
            assert_eq!(root.effective_fill, Some(hover), "hover fill in dark={dark}");
            assert_opaque_clear(&rt, fill, &format!("hover seat={seat}, dark={dark}"));
        }
    }
}
