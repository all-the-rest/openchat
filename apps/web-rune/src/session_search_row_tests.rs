//! Headless tests for the `openchat-session-search-row` Rune island (#165, #261).

use super::*;
use rune::{Color, Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 390.0;

fn props_json() -> String {
    r#"{
        "title": "Old plan",
        "timeText": "2 min ago",
        "archivedBadgeText": "Archived",
        "selected": false,
        "seat": 35
    }"#
    .to_owned()
}

fn state(props: SessionSearchRowProps) -> SessionSearchRowState {
    SessionSearchRowState::from_props(props)
}

fn elem(rt: &Runtime<SessionSearchRowState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: SessionSearchRowProps, dark: bool) -> Runtime<SessionSearchRowState> {
    let seat = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(state(props))
        .headless_runtime(seat, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

#[test]
fn parse_props_rejects_missing_blank_and_wrong_types() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.title, "Old plan");
    assert_eq!(parsed.time_text, "2 min ago");
    assert_eq!(parsed.archived_badge_text.as_deref(), Some("Archived"));
    assert!(!parsed.selected);
    assert_eq!(parsed.seat, 35);

    let plain = parse_props(&base.replace("\"archivedBadgeText\": \"Archived\"", "\"archivedBadgeText\": null"))
        .unwrap();
    assert_eq!(plain.archived_badge_text, None);
    assert_eq!(parse_props(&base.replace("\"seat\": 35", "\"seat\": 44")).unwrap().seat, 44);
    assert_eq!(parse_props(&base.replace("\"seat\": 35", "\"seat\": 20")).unwrap().seat, 20);
    assert_eq!(parse_props(&base.replace("\"seat\": 35", "\"seat\": 80")).unwrap().seat, 80);
    assert!(parse_props(&base.replace("\"selected\": false", "\"selected\": true")).unwrap().selected);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "`title`"),
        (replace("\"title\": \"Old plan\"", "\"title\": \"\""), "non-empty `title`"),
        (replace("\"title\": \"Old plan\"", "\"title\": 7"), "string `title`"),
        (replace("\"title\": \"Old plan\",", ""), "`title`"),
        (replace("\"timeText\": \"2 min ago\"", "\"timeText\": \"\""), "non-empty `timeText`"),
        (replace("\"timeText\": \"2 min ago\"", "\"timeText\": true"), "string `timeText`"),
        (replace("\"timeText\": \"2 min ago\",", ""), "`timeText`"),
        (replace("\"archivedBadgeText\": \"Archived\"", "\"archivedBadgeText\": \"\""), "`archivedBadgeText` must be a non-empty string"),
        (replace("\"archivedBadgeText\": \"Archived\"", "\"archivedBadgeText\": 0"), "`archivedBadgeText` must be a string"),
        (replace("\"archivedBadgeText\": \"Archived\"", "\"archivedBadgeText\": false"), "`archivedBadgeText` must be a string"),
        (replace("\"selected\": false", "\"selected\": \"false\""), "boolean `selected`"),
        (replace("\"selected\": false,", ""), "`selected`"),
        (replace("\"seat\": 35", "\"seat\": 19"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": 81"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": 0"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": -35"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": 35.5"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": \"35\""), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": null"), "20..=80"),
        (replace("\"seat\": 35", "\"seat\": true"), "20..=80"),
        (replace("\"selected\": false,\n        \"seat\": 35", "\"selected\": false"), "20..=80"),
        (base.trim_end_matches('}').to_owned() + ", \"sessionId\": \"ses_1\"}", "exactly"),
        (base.trim_end_matches('}').to_owned() + ", \"token\": \"secret\"}", "exactly"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}`");
    }
}

fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    if node.get("key").and_then(Value::as_str) == Some(key) {
        return Some(node);
    }
    node.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| by_key(child, key))
}

fn name(node: &Value) -> &str {
    node.get("name").and_then(Value::as_str).unwrap_or_default()
}

#[test]
fn a11y_mirror_exposes_test_ids_and_text_with_no_tab_stops() {
    for archived in [false, true] {
        let mut props = parse_props(&props_json()).unwrap();
        if !archived {
            props.archived_badge_text = None;
        }
        let mut rt = runtime(props, true);
        rt.set_tab_visits_controls(true);

        // The host wraps the mirror in `aria-hidden="true"` and owns the
        // NavLink `aria-label`; the mirror's a11y tree keeps the title, time
        // and optional badge nodes so Playwright testid hooks are emitted.
        let tree = rt.accessibility_json();
        assert_eq!(name(by_key(&tree, "session-row-title").unwrap()), "Old plan");
        assert_eq!(name(by_key(&tree, "session-row-time").unwrap()), "2 min ago");
        assert_eq!(
            by_key(&tree, "session-search-row-badge-text").is_none(),
            !archived
        );
        if archived {
            assert_eq!(name(by_key(&tree, "session-search-row-badge-text").unwrap()), "Archived");
        }

        assert_eq!(
            elem(&rt, "session-search-row-label").test_id.as_deref(),
            Some("session-search-row-label")
        );
        assert_eq!(elem(&rt, "session-row-title").test_id.as_deref(), Some("session-row-title"));
        assert_eq!(elem(&rt, "session-row-time").test_id.as_deref(), Some("session-row-time"));
        if archived {
            assert_eq!(
                elem(&rt, "session-search-row-badge").test_id.as_deref(),
                Some("session-archived-badge")
            );
        }

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "focus stays on the host NavLink (archived={archived})"
        );
    }
}

#[test]
fn long_title_truncates_inside_390pt_row_without_horizontal_overflow() {
    let mut props = parse_props(&props_json()).unwrap();
    props.title = "W".repeat(300);
    let rt = runtime(props, true);

    let title = elem(&rt, "session-row-title");
    assert!(
        title.truncate && title.text_cut,
        "the long title ellipsizes: truncate={} text_cut={} rect={:?} text_size={:?}",
        title.truncate,
        title.text_cut,
        title.rect,
        title.text_size
    );
    let root = elem(&rt, "session-search-row-label");
    assert_eq!(root.rect, [0.0, 0.0, WIDTH, 35.0]);
    let badge = elem(&rt, "session-search-row-badge");
    assert!(badge.rect[0] >= title.rect[0] + title.rect[2] - 0.5, "badge follows the title");
    let time = elem(&rt, "session-row-time");
    assert!(time.rect[0] >= badge.rect[0] + badge.rect[2] - 0.5, "time follows the badge");
    for element in rt.elements() {
        assert!(element.rect[0] >= 0.0, "{} starts inside", element.key.unwrap_or_default());
        assert!(
            element.rect[0] + element.rect[2] <= WIDTH,
            "{} fits 390pt width",
            element.key.unwrap_or_default()
        );
        assert!(
            element.rect[1] + element.rect[3] <= 35.0,
            "{} fits 35pt seat",
            element.key.unwrap_or_default()
        );
    }
    assert_eq!(rt.scroll_max_f64("session-search-row-label"), None);
}

#[test]
fn long_time_caps_at_half_the_row_and_keeps_title_readable() {
    let mut props = parse_props(&props_json()).unwrap();
    props.time_text = format!("{} ago", "T".repeat(120));
    let rt = runtime(props, true);

    let title = elem(&rt, "session-row-title");
    let time = elem(&rt, "session-row-time");
    assert!(title.rect[2] >= 80.0, "the title keeps visible width ({:.1} pt)", title.rect[2]);
    assert!(
        time.truncate && time.text_cut,
        "the long time ellipsizes: truncate={} text_cut={}",
        time.truncate,
        time.text_cut
    );
    assert!(
        time.rect[2] <= 0.5 * WIDTH + 0.5,
        "time stays within 50% of the row ({:.1} pt)",
        time.rect[2]
    );
    assert!(
        time.rect[0] + time.rect[2] <= WIDTH && time.rect[1] + time.rect[3] <= 35.0,
        "time stays inside the seat"
    );
    assert_eq!(rt.scroll_max_f64("session-search-row-label"), None);
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<SessionSearchRowState>, expected: Color, context: &str) {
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
fn fills_follow_selected_and_hover_states_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let unselected = t.bg_app();
        let selected = opaque_over(t.bg_selected(), t.bg_app());
        let hover = opaque_over(t.bg_hover(), t.bg_app());
        for (flag, expected) in [(false, unselected), (true, selected)] {
            let mut props = parse_props(&props_json()).unwrap();
            props.selected = flag;
            let rt = runtime(props, dark);
            let root = elem(&rt, "session-search-row-label");
            assert_eq!(root.fill, expected, "root fill (selected={flag}, dark={dark})");
            assert_opaque_clear(&rt, expected, &format!("selected={flag}, dark={dark}"));
            assert_eq!(root.radius, t.radius_sm());
            assert_eq!(
                elem(&rt, "session-row-title").text_color,
                Some(if flag { t.text_primary() } else { t.text_secondary() })
            );
            assert_eq!(elem(&rt, "session-row-time").text_color, Some(t.text_secondary()));
        }
        // Pointer hover on the unselected row picks up precomposited `bg_hover`.
        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        rt.pointer_move(100.0, 17.5);
        for _ in 0..45 {
            rt.frame(DT);
        }
        let root = elem(&rt, "session-search-row-label");
        assert!(root.hover > 0.9, "hover activates on the unselected row (dark={dark})");
        assert_eq!(root.effective_fill, Some(hover), "hover fill (dark={dark})");
        assert_eq!(hover.a, 1.0, "hover fill must be opaque (dark={dark})");
        assert_opaque_clear(&rt, unselected, &format!("unselected hover base, dark={dark}"));

        // Hovering the selected row must not dim `bg_selected` to `bg_hover`.
        let mut selected_props = parse_props(&props_json()).unwrap();
        selected_props.selected = true;
        let mut rt = runtime(selected_props, dark);
        rt.pointer_move(100.0, 17.5);
        for _ in 0..45 {
            rt.frame(DT);
        }
        let root = elem(&rt, "session-search-row-label");
        assert!(root.hover > 0.9, "hover activates on the selected row (dark={dark})");
        assert_eq!(root.effective_fill, Some(selected), "selected hover fill (dark={dark})");
        assert_opaque_clear(&rt, selected, &format!("selected hover base, dark={dark}"));
    }
}

#[test]
fn title_time_and_badge_reach_aa_on_every_row_background() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let hover = opaque_over(t.bg_hover(), t.bg_app());
        let selected = opaque_over(t.bg_selected(), t.bg_app());
        for background in [t.bg_app(), hover, selected, t.bg_surface()] {
            assert!(
                t.contrast(t.text_primary(), background) >= 4.5,
                "selected title on {background:?} in dark={dark}"
            );
            assert!(
                t.contrast(t.text_secondary(), background) >= 4.5,
                "unselected title / time / badge text on {background:?} in dark={dark}"
            );
        }
        // Document why the island prints `text_secondary` instead of
        // `text_muted`: muted drops below 4.5:1 on the light selected tint.
        if !dark {
            assert!(t.contrast(t.text_muted(), selected) < 4.5);
        }
        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        assert_eq!(elem(&rt, "session-search-row-badge").fill, t.bg_surface());
        assert_eq!(
            elem(&rt, "session-search-row-badge-text").text_color,
            Some(t.text_secondary())
        );
        assert_eq!(elem(&rt, "session-row-time").text_color, Some(t.text_secondary()));
    }
}

#[test]
fn fine_and_coarse_seats_fit_badge_title_and_time() {
    for seat in [35, 44] {
        for selected in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            props.selected = selected;
            let rt = runtime(props, true);
            let root = elem(&rt, "session-search-row-label");
            assert_eq!(root.rect, [0.0, 0.0, WIDTH, seat as f32]);
            for element in rt.elements() {
                assert!(
                    element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
                    "{} fits width at seat {seat}",
                    element.key.unwrap_or_default()
                );
                assert!(
                    element.rect[1] + element.rect[3] <= seat as f32,
                    "{} fits height at seat {seat}",
                    element.key.unwrap_or_default()
                );
            }
            assert!(elem(&rt, "session-row-title").rect[2] > 0.0);
            assert!(elem(&rt, "session-search-row-badge").rect[3] > 0.0);
            assert!(elem(&rt, "session-row-time").rect[2] > 0.0);
        }
    }
}
