//! Headless tests for the `openchat-companion-activity-header-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// 320 px viewport − 8 pt `max-w-[calc(100vw_-_2rem)]` inset = 288 pt popover
/// − 24 pt `p-3` − 8 pt `gap-2` − 24 pt close button = 232 pt copy column.
const NARROW_WIDTH: f32 = 232.0;
/// 390 px viewport with the same padding, gap and close button.
const PHONE_WIDTH: f32 = 302.0;

const HEADING_EN: &str = "Activity";
const HEADING_DE: &str = "Aktivität";
const SCOPED_EN: &str = "Activity for Mia.";
const SCOPED_DE: &str = "Aktivität von Mia.";
const WORKSPACE_EN: &str = "No activity belongs to Mia; showing all workspace activity.";
const WORKSPACE_DE: &str = "Keine Aktivität von Mia; alle Aktivitäten des Arbeitsbereichs werden angezeigt.";

fn long_name() -> String {
    "X".repeat(80)
}

fn scoped_en_long() -> String {
    format!("Activity for {}.", long_name())
}

fn scoped_de_long() -> String {
    format!("Aktivität von {}.", long_name())
}

fn workspace_en_long() -> String {
    format!("No activity belongs to {}; showing all workspace activity.", long_name())
}

fn workspace_de_long() -> String {
    format!(
        "Keine Aktivität von {}; alle Aktivitäten des Arbeitsbereichs werden angezeigt.",
        long_name()
    )
}

fn props_json() -> String {
    r#"{
    "headingText": "Activity",
    "scopeText": "No activity belongs to Mia; showing all workspace activity.",
    "seat": 71
}"#
    .to_owned()
}

fn elem(rt: &Runtime<CompanionActivityHeaderCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements().into_iter().find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: CompanionActivityHeaderCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<CompanionActivityHeaderCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(CompanionActivityHeaderCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(
    props: CompanionActivityHeaderCopyProps,
    dark: bool,
) -> Runtime<CompanionActivityHeaderCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<CompanionActivityHeaderCopyState>,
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
        assert!((got - srgb[i]).abs() < 1e-5,
            "clear color ({context}): clear={clear:?} expected=#{} ({expected:?})", &hex[..7]);
    }
}

fn assert_inside_seat(
    rt: &Runtime<CompanionActivityHeaderCopyState>,
    width: f32,
    seat: i32,
    context: &str,
) {
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(element.rect[0] >= -0.01 && element.rect[0] + element.rect[2] <= width + 0.01,
            "{key} has no horizontal overflow inside {width}pt ({context}): {:?}", element.rect);
        assert!(element.rect[1] >= -0.01 && element.rect[1] + element.rect[3] <= seat as f32 + 0.01,
            "{key} fits the {seat}pt seat ({context}): {:?}", element.rect);
    }
}

/// (heading, scope, heading lines, scope lines, seat) hand-computed from the
/// actual en/de catalog strings and interpolated 80-code-point display names
/// over 18 heading / 22 scope columns in the 232 pt column.
fn cases() -> Vec<(&'static str, Option<String>, usize, usize, i32)> {
    vec![
        (HEADING_EN, None, 1, 0, 20),
        (HEADING_DE, None, 1, 0, 20),
        (HEADING_EN, Some(SCOPED_EN.to_owned()), 1, 1, 37),
        (HEADING_DE, Some(SCOPED_DE.to_owned()), 1, 1, 37),
        (HEADING_EN, Some(WORKSPACE_EN.to_owned()), 1, 3, 71),
        (HEADING_DE, Some(WORKSPACE_DE.to_owned()), 1, 4, 88),
        (HEADING_EN, Some(scoped_en_long()), 1, 5, 105),
        (HEADING_DE, Some(scoped_de_long()), 1, 5, 105),
        (HEADING_EN, Some(workspace_en_long()), 1, 7, 139),
        (HEADING_DE, Some(workspace_de_long()), 1, 8, 156),
    ]
}

#[test]
fn parse_props_enforces_strict_three_field_contract() {
    let base = props_json();
    assert_eq!(parse_props(&base).unwrap(), CompanionActivityHeaderCopyProps {
        heading_text: HEADING_EN.to_owned(),
        scope_text: Some(WORKSPACE_EN.to_owned()),
        seat: 71,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (20, 220));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let heading_quoted = format!("\"{HEADING_EN}\"");
    let scope_quoted = format!("\"{WORKSPACE_EN}\"");
    let de = replace(&heading_quoted, &format!("\"{HEADING_DE}\""))
        .replace(&scope_quoted, &format!("\"{WORKSPACE_DE}\""))
        .replace("\"seat\": 71", "\"seat\": 88");
    let de = parse_props(&de).unwrap();
    assert_eq!((de.heading_text.as_str(), de.scope_text.as_deref(), de.seat),
        (HEADING_DE, Some(WORKSPACE_DE), 88));

    // `scopeText` is always present in props; null replaces the string in place.
    let scope_cases = [
        ("null".to_owned(), 20, None),
        (format!("\"{SCOPED_EN}\""), 37, Some(SCOPED_EN.to_owned())),
        (format!("\"{}\"", workspace_en_long()), 139, Some(workspace_en_long())),
        (format!("\"{}\"", workspace_de_long()), 156, Some(workspace_de_long())),
    ];
    for (scope, seat, expected) in scope_cases {
        let parsed = replace(&scope_quoted, &scope)
            .replace("\"seat\": 71", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&parsed).unwrap(), CompanionActivityHeaderCopyProps {
            heading_text: HEADING_EN.to_owned(),
            scope_text: expected,
            seat,
        });
    }

    for seat in [MIN_SEAT, 37, 71, 139, 156, MAX_SEAT] {
        assert_eq!(parse_props(&replace("\"seat\": 71", &format!("\"seat\": {seat}"))).unwrap().seat, seat);
    }
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `headingText`"),
        (replace(&heading_quoted, "\"\""), "non-empty `headingText`"),
        (replace(&heading_quoted, "\"   \""), "non-empty `headingText`"),
        (replace(&heading_quoted, "7"), "string `headingText`"),
        (replace("\"headingText\": \"Activity\",", ""), "string `headingText`"),
        (replace(&scope_quoted, "\"\""), "non-empty string or null"),
        (replace(&scope_quoted, "\"  \""), "non-empty string or null"),
        (replace(&scope_quoted, "3"), "string or null"),
        (replace(&scope_quoted, "true"), "string or null"),
        (replace(&format!(",\n    \"scopeText\": {scope_quoted}"), ""),
            "exactly headingText, scopeText and seat"),
        (replace(&scope_quoted, "null").replace(",\n    \"scopeText\": null", ""),
            "exactly headingText, scopeText and seat"),
        (replace("\"seat\": 71", "\"seat\": 19"), "20..=220"),
        (replace("\"seat\": 71", "\"seat\": 221"), "20..=220"),
        (replace("\"seat\": 71", "\"seat\": 71.5"), "20..=220"),
        (replace("\"seat\": 71", "\"seat\": \"71\""), "20..=220"),
        (replace("\"seat\": 71", "\"seat\": null"), "20..=220"),
        (base.replace(",\n    \"seat\": 71", ""), "20..=220"),
        (replace("\"seat\": 71", "\"seat\": 71, \"scope\": \"scoped\""), "exactly headingText, scopeText and seat"),
        (replace("\"seat\": 71", "\"seat\": 71, \"name\": \"Mia\""), "exactly headingText, scopeText and seat"),
        (replace("\"seat\": 71", "\"seat\": 71, \"sessionID\": \"ses_companion\""), "exactly headingText, scopeText and seat"),
        (replace("\"seat\": 71", "\"seat\": 71, \"jobs\": []"), "exactly headingText, scopeText and seat"),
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
        assert!(!raw.contains(HEADING_EN) && !raw.contains(WORKSPACE_EN),
            "the host h3/p own the accessible text");
        assert!(!rt.accessibility_json().to_string().contains("companion-activity-header-copy"));
        assert_eq!(elem(&rt, "companion-activity-header-copy").label, None);
        assert_eq!(elem(&rt, "companion-activity-header-copy").test_id.as_deref(),
            Some("companion-activity-header-copy"));
        for host_testid in [
            "companion-header-activity", "companion-activity", "companion-activity-scope",
            "companion-activity-close", "tasks-job",
        ] {
            assert!(rt.elements().iter().all(|el| el.test_id.as_deref() != Some(host_testid)),
                "island must not claim the host testid {host_testid}");
        }
        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "popover focus stays with the host (dark={dark})");
    }
}

#[test]
fn clear_color_is_opaque_and_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let heading = t.text_primary();
        let scope = scope_ink(&t);
        assert_eq!(background, t.bg_surface());
        assert_eq!([background.a, heading.a, scope.a], [1.0; 3]);
        assert!(t.contrast(heading, background) >= MIN_TEXT_CONTRAST,
            "heading AA on bg_surface (dark={dark}): {:.3}:1", t.contrast(heading, background));
        assert!(t.contrast(scope, background) >= MIN_TEXT_CONTRAST,
            "scope AA on bg_surface (dark={dark}): {:.3}:1", t.contrast(scope, background));
        for seat in [MIN_SEAT, 37, 71, 139, 156, MAX_SEAT] {
            let rt = runtime(CompanionActivityHeaderCopyProps {
                heading_text: HEADING_EN.to_owned(),
                scope_text: Some(SCOPED_EN.to_owned()),
                seat,
            }, dark);
            let root = elem(&rt, "companion-activity-header-copy");
            assert_eq!(root.fill, background, "root fill dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(elem(&rt, "companion-activity-header-copy-heading").text_color, Some(heading));
            assert_eq!(elem(&rt, "companion-activity-header-copy-scope").text_color, Some(scope));
            assert_opaque_clear(&rt, background, &format!("dark={dark}, seat={seat}"));
        }
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!((demo.heading_text.as_str(), demo.scope_text.as_deref()),
            (HEADING_EN, Some(SCOPED_EN)));
        assert_eq!(host_seat(&demo.heading_text, demo.scope_text.as_deref()), Some(demo.seat));
        assert_eq!(demo.seat, 37);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    for (heading, scope, h_lines, s_lines, expected) in cases() {
        assert_eq!(heading.chars().count().div_ceil(HEADING_COLUMNS).max(1), h_lines);
        assert_eq!(scope.as_deref().map(|s| s.chars().count().div_ceil(SCOPE_COLUMNS).max(1))
            .unwrap_or(0), s_lines);
        assert_eq!(host_seat(heading, scope.as_deref()), Some(expected), "{heading} / {scope:?}");
    }
    // Defensive 20 pt floor sits below the formula's minimum (one heading line).
    assert_eq!(host_seat("x", None), Some(20));
    assert_eq!(host_seat("", None), Some(20));
    assert_eq!(host_seat("x", Some("x")), Some(37));
    // Above the 220 pt cap the host keeps DOM copy and never mounts the island.
    assert_eq!(host_seat("x", Some(&"x".repeat(SCOPE_COLUMNS * 11))), Some(207));
    assert_eq!(host_seat("x", Some(&"x".repeat(SCOPE_COLUMNS * 12))), None);
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 10), None), Some(200));
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 12), None), None);
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 8), Some(&"x".repeat(SCOPE_COLUMNS * 3))), Some(211));
    assert_eq!(host_seat(&"x".repeat(HEADING_COLUMNS * 9), Some(&"x".repeat(SCOPE_COLUMNS * 4))), None);
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_with_and_without_scope() {
    for (heading, scope, _, _, seat) in cases() {
        let props = CompanionActivityHeaderCopyProps {
            heading_text: heading.to_owned(),
            scope_text: scope.clone(),
            seat,
        };
        for dark in [false, true] {
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "companion-activity-header-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let h = elem(&rt, "companion-activity-header-copy-heading");
            assert_eq!(h.text.as_deref(), Some(heading));
            assert_eq!(h.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((HEADING_FONT.size, HEADING_FONT.weight, HEADING_FONT.line_height)));
            assert_eq!(h.text_color, Some(Tokens::resolve(dark).text_primary()));
            assert_eq!(h.rect[1], 0.0, "heading top-aligned (dark={dark}, {heading})");
            match &scope {
                None => assert!(rt.elements().iter().all(|el| el.key.as_deref()
                    != Some("companion-activity-header-copy-scope"))),
                Some(scope) => {
                    let s = elem(&rt, "companion-activity-header-copy-scope");
                    assert_eq!(s.text.as_deref(), Some(scope.as_str()));
                    assert_eq!(s.text_style.as_ref().map(|x| (x.size, x.weight, x.line_height)),
                        Some((SCOPE_FONT.size, SCOPE_FONT.weight, SCOPE_FONT.line_height)));
                    assert_eq!(s.text_color, Some(scope_ink(&Tokens::resolve(dark))));
                    assert!((s.rect[1] - h.rect[3]).abs() < 0.5,
                        "scope follows with no margin: {} vs {} (dark={dark})", s.rect[1], h.rect[3]);
                }
            }
            for element in rt.elements() {
                if element.key.as_deref() != Some("companion-activity-header-copy-heading")
                    && element.key.as_deref() != Some("companion-activity-header-copy-scope")
                {
                    continue;
                }
                assert!(!element.truncate && !element.text_cut,
                    "no clipped lines in {heading} / {scope:?} (dark={dark})");
                let size = element.text_size.expect("laid-out text size");
                assert!(size[1] <= element.rect[3] + 1.0,
                    "wrapped lines fit the box (dark={dark}): {size:?} vs {:?}", element.rect);
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("{heading}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("companion-activity-header-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("{heading}, dark={dark}"));

            // The same seat also fits a 390 px viewport.
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            assert_inside_seat(&wide, PHONE_WIDTH, seat, &format!("390px {heading}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("companion-activity-header-copy"), None);
        }
    }
}

#[test]
fn web_mirror_paints_all_lines_a11y_hidden_and_escapes_text() {
    let scope = "Activity for Ada & Bob's.";
    let props = CompanionActivityHeaderCopyProps {
        heading_text: HEADING_EN.to_owned(),
        scope_text: Some(scope.to_owned()),
        seat: host_seat(HEADING_EN, Some(scope)).unwrap(),
    };
    let escaped = scope.replace('&', "&amp;").replace('\'', "&#39;");
    for dark in [false, true] {
        let mut rt = runtime(props.clone(), dark);
        rt.page_mode();
        rt.frame(0.0);
        let nodes = rt.export_nodes();
        for (suffix, expected) in [
            ("companion-activity-header-copy-heading", HEADING_EN),
            ("companion-activity-header-copy-scope", escaped.as_str()),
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
        for seat in [MIN_SEAT, 37, 71, 139, 156, MAX_SEAT] {
            let rt = runtime(CompanionActivityHeaderCopyProps {
                heading_text: HEADING_EN.to_owned(),
                scope_text: Some(SCOPED_EN.to_owned()),
                seat,
            }, dark);
            assert_eq!(elem(&rt, "companion-activity-header-copy").rect,
                [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
