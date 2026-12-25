//! Headless tests for the `openchat-subagent-status-badge` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;

/// Width of the host's shrink-to-content `<span class="badge badge-sm">` for a
/// status word: 12 pt CSS text plus 9 pt inline padding on each side and 1 pt
/// border on each side (20 pt of chrome). 8.5 pt/char is a conservative upper
/// bound for 12 pt system-ui and Rune's headless glyph advances (7.5 pt/char).
fn host_width(status_text: &str) -> f32 {
    status_text.chars().count() as f32 * 8.5 + 20.0
}

fn props_json() -> String {
    r#"{
        "statusText": "Running",
        "seat": 20
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<SubagentStatusBadgeState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: SubagentStatusBadgeProps, dark: bool) -> Runtime<SubagentStatusBadgeState> {
    let size = (host_width(&props.status_text), props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(SubagentStatusBadgeState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<SubagentStatusBadgeState>, expected: Color, context: &str) {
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
fn parse_props_enforces_strict_status_text_and_seat_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.status_text, "Running");
    assert_eq!(parsed.seat, SEAT);

    for status in ["Running", "Done", "Failed", "Stopped", "Unknown state", "Läuft", "Fehlgeschlagen", "Unbekannter Status"] {
        let json = base.replace("Running", status);
        assert_eq!(parse_props(&json).unwrap().status_text, status);
    }

    let replace = |from: &str, to: &str| base.replace(from, to);
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "`statusText`"),
        (replace("\"Running\"", "\"\""), "non-empty `statusText`"),
        (replace("\"Running\"", "\"   \""), "non-empty `statusText`"),
        (replace("\"Running\"", "7"), "string `statusText`"),
        (replace("\"Running\"", "null"), "string `statusText`"),
        (replace("\"Running\"", "true"), "string `statusText`"),
        (
            replace("\"Running\",\n        \"seat\": 20", "\"Running\""),
            "`seat`",
        ),
        (replace("\"seat\": 20", "\"seat\": 19"), "must be the integer 20"),
        (replace("\"seat\": 20", "\"seat\": 21"), "must be the integer 20"),
        (replace("\"seat\": 20", "\"seat\": 0"), "must be the integer 20"),
        (replace("\"seat\": 20", "\"seat\": 20.5"), "must be the integer 20"),
        (replace("\"seat\": 20", "\"seat\": \"20\""), "must be the integer 20"),
        (replace("\"seat\": 20", "\"seat\": null"), "must be the integer 20"),
        (replace("\"seat\": 20", "\"seat\": true"), "must be the integer 20"),
        (replace("\"statusText\": \"Running\",\n        ", ""), "`statusText`"),
        (
            replace("\"seat\": 20", "\"seat\": 20, \"jobId\": \"job_check\""),
            "needs exactly statusText and seat",
        ),
        (
            replace("\"seat\": 20", "\"seat\": 20, \"locale\": \"de\""),
            "needs exactly statusText and seat",
        ),
        (
            replace("\"seat\": 20", "\"seat\": 20, \"token\": \"secret\""),
            "needs exactly statusText and seat",
        ),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}`");
    }
}

#[test]
fn a11y_mirror_prunes_the_island_and_adds_no_tab_stops() {
    for status_text in ["Running", "Unbekannter Status"] {
        for dark in [false, true] {
            let mut rt = runtime(
                SubagentStatusBadgeProps {
                    status_text: status_text.to_owned(),
                    seat: SEAT,
                },
                dark,
            );
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> = rune_json::parse_owned(&raw)
                .expect("a11y_json is valid")
                .into_array()
                .expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
            let tree = rt.accessibility_json();
            assert!(
                !tree.to_string().contains("subagent-status-badge"),
                "a11y tree must not contain the island: {tree}"
            );
            assert_eq!(elem(&rt, "subagent-status-badge").label, None);
            assert_eq!(
                elem(&rt, "subagent-status-badge").test_id.as_deref(),
                Some("subagent-status-badge")
            );
            assert_eq!(elem(&rt, "subagent-status-badge-text").label, None);
            assert_eq!(
                elem(&rt, "subagent-status-badge-text").test_id.as_deref(),
                Some("subagent-status-badge-text")
            );

            for _ in 0..3 {
                rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                rt.frame(DT);
            }
            assert!(
                rt.elements().iter().all(|el| !el.focusable && !el.focused),
                "focus stays on the host (status={status_text}, dark={dark})"
            );
        }
    }
}

#[test]
fn clear_color_is_opaque_and_mirrors_daisyui_badge_colors_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let fill = badge_fill(&t);
        let border = badge_border(&t);
        let ink = text_ink(&t);
        assert_eq!(fill, t.bg_app());
        assert_eq!(border, t.bg_surface());
        assert_eq!(ink, t.text_primary());
        assert_eq!(fill.a, 1.0);
        assert_eq!(border.a, 1.0);
        assert_eq!(ink.a, 1.0);

        for status_text in ["Running", "Unbekannter Status"] {
            let rt = runtime(
                SubagentStatusBadgeProps {
                    status_text: status_text.to_owned(),
                    seat: SEAT,
                },
                dark,
            );
            let root = elem(&rt, "subagent-status-badge");
            assert_eq!(root.fill, fill);
            assert_eq!(root.effective_fill, Some(fill));
            assert_eq!(root.border_color, Some(border));
            assert_eq!(root.radius, RADIUS);
            assert_eq!(root.text_color, None);
            assert_eq!(
                elem(&rt, "subagent-status-badge-text").text_color,
                Some(ink),
                "status ink in dark={dark}"
            );
            assert_opaque_clear(&rt, fill, &format!("status={status_text}, dark={dark}"));
        }
    }
}

#[test]
fn status_ink_reaches_measured_aa_on_the_badge_fill_in_both_themes() {
    // `bg_app` (`#0f1115` dark, `#fcfcfc` light) with `text_primary`
    // (`#e8ecf1` dark, `#0d0d0d` light), mirroring daisyUI's
    // `--color-base-100` / `--color-base-content` pair.
    for (dark, expected) in [(false, 18.944), (true, 15.927)] {
        let t = Tokens::resolve(dark);
        let ratio = t.contrast(text_ink(&t), badge_fill(&t));
        assert!(ratio >= MIN_TEXT_CONTRAST, "AA in dark={dark}: {ratio:.3}:1");
        assert!(
            (ratio - expected).abs() < 0.01,
            "measured contrast in dark={dark}: {ratio:.3}:1 (expected {expected:.3}:1)"
        );
    }
}

#[test]
fn typography_and_seat_mirror_badge_sm() {
    for dark in [false, true] {
        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "subagent-status-badge");
        let label = elem(&rt, "subagent-status-badge-text");
        let style = label.text_style.clone().expect("laid-out text style");
        assert_eq!((style.size, style.weight, style.line_height), (12.0, 400.0, 18.0));
        assert_eq!(root.rect[3], SEAT as f32, "badge-sm height is 20 pt");
        assert_eq!(label.text.as_deref(), Some("Running"));
        assert!(!label.truncate && !label.text_cut);
        assert_eq!(rt.scroll_max_f64("subagent-status-badge"), None);
        let text_size = label.text_size.expect("laid-out text size");
        assert!(text_size[1] <= style.line_height + 0.5, "one text line: {text_size:?}");
        assert!(label.rect[1] >= 0.0 && label.rect[1] + label.rect[3] <= SEAT as f32);
    }
}

#[test]
fn all_status_strings_en_de_fit_single_line_at_seat() {
    let statuses = [
        // en.json
        "Running",
        "Done",
        "Failed",
        "Stopped",
        "Unknown state",
        // de.json
        "Läuft",
        "Fertig",
        "Fehlgeschlagen",
        "Gestoppt",
        "Unbekannter Status",
    ];
    for dark in [false, true] {
        for status_text in statuses {
            let rt = runtime(
                SubagentStatusBadgeProps {
                    status_text: status_text.to_owned(),
                    seat: SEAT,
                },
                dark,
            );
            let root = elem(&rt, "subagent-status-badge");
            let label = elem(&rt, "subagent-status-badge-text");
            assert_eq!(label.text.as_deref(), Some(status_text));
            assert!(!label.truncate && !label.text_cut, "no ellipsis for `{status_text}`");
            let text_size = label.text_size.expect("laid-out text size");
            assert!(
                text_size[1] <= BADGE_FONT.line_height + 0.5 && text_size[1] <= SEAT as f32,
                "`{status_text}` must stay one line in the 20 pt seat: {text_size:?}"
            );
            assert!(
                text_size[0] <= host_width(status_text) - 20.0 + 0.5,
                "`{status_text}` text width {:.1} exceeds the host's shrink-to-content box {:.1}",
                text_size[0],
                host_width(status_text) - 20.0
            );
            // Rune quantizes layout to 1/64 pt.
            assert_eq!((root.rect[0], root.rect[1], root.rect[3]), (0.0, 0.0, SEAT as f32));
            assert!(
                (root.rect[2] - host_width(status_text)).abs() < 0.05,
                "host canvas width for `{status_text}`: {:?}",
                root.rect
            );
            assert!(label.rect[0] >= 0.0 && label.rect[0] + label.rect[2] <= root.rect[2]);
            assert!(label.rect[1] >= 0.0 && label.rect[1] + label.rect[3] <= SEAT as f32);
            assert_eq!(
                rt.scroll_max_f64("subagent-status-badge"),
                None,
                "`{status_text}` must not scroll"
            );
        }
    }
}
