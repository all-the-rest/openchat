//! Headless tests for the `openchat-permission-request-copy` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest permission card text column (320 px viewport − 32 pt dock `px-4`
/// − 2 pt card border − 24 pt `p-3`, with 3 pt canvas slack).
const NARROW_WIDTH: f32 = 262.0;

const TITLE_EN: &str = "Permission required";
const TOOL_EN: &str = "bash requests:";
const ACTION_EN: &str = "Run pnpm test";
const RESOURCES_EN: &str = "Resources: pnpm test";
const TITLE_DE: &str = "Berechtigung erforderlich";
const TOOL_DE: &str = "bash möchte:";
const RESOURCES_DE: &str = "Ressourcen: pnpm test";

fn props_json() -> String {
    r#"{
        "titleText": "Permission required",
        "toolText": "bash requests:",
        "actionText": "Run pnpm test",
        "resourcesText": "Resources: pnpm test",
        "seat": 85
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<PermissionRequestCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: PermissionRequestCopyProps, dark: bool) -> Runtime<PermissionRequestCopyState> {
    let size = (NARROW_WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(PermissionRequestCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<PermissionRequestCopyState>, expected: Color, context: &str) {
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

fn assert_inside_seat(rt: &Runtime<PermissionRequestCopyState>, seat: i32, context: &str) {
    for element in rt.elements() {
        let r = element.rect;
        assert!(
            r[0] >= -0.01
                && r[0] + r[2] <= NARROW_WIDTH + 0.5
                && r[1] >= -0.01
                && r[1] + r[3] <= seat as f32 + 0.01,
            "{} overflows {NARROW_WIDTH}x{seat}pt ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
    }
}

#[test]
fn parse_props_enforces_strict_five_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.title_text, TITLE_EN);
    assert_eq!(parsed.tool_text, TOOL_EN);
    assert_eq!(parsed.action_text, ACTION_EN);
    assert_eq!(parsed.resources_text.as_deref(), Some(RESOURCES_EN));
    assert_eq!(parsed.seat, 85);
    assert_eq!((MIN_SEAT, MAX_SEAT), (68, 400));
    assert_eq!(
        host_seat(TITLE_EN, TOOL_EN, ACTION_EN, Some(RESOURCES_EN)),
        Some(85)
    );

    // Host-resolved German strings cross the boundary unchanged.
    let de = base
        .replace("\"Permission required\"", "\"Berechtigung erforderlich\"")
        .replace("\"bash requests:\"", "\"bash möchte:\"")
        .replace("\"Resources: pnpm test\"", "\"Ressourcen: pnpm test\"");
    let de = parse_props(&de).unwrap();
    assert_eq!(de.title_text, TITLE_DE);
    assert_eq!(de.tool_text, TOOL_DE);
    assert_eq!(de.resources_text.as_deref(), Some(RESOURCES_DE));

    // Raw `request.action` may be empty or arbitrarily long.
    let empty_action = base.replace("\"Run pnpm test\"", "\"\"");
    assert_eq!(parse_props(&empty_action).unwrap().action_text, "");
    let null_resources = base.replace("\"Resources: pnpm test\"", "null");
    assert_eq!(parse_props(&null_resources).unwrap().resources_text, None);
    let omitted_resources =
        base.replace(",\n        \"resourcesText\": \"Resources: pnpm test\"", "");
    let omitted_err = parse_props(&omitted_resources).expect_err("omitted resourcesText must be rejected");
    assert!(
        omitted_err.contains("exactly titleText, toolText, actionText, resourcesText and seat"),
        "omitted resourcesText error: {omitted_err}"
    );

    let replace = |from: &str, to: &str| base.replace(from, to);
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `titleText`"),
        (
            replace("\"Permission required\"", "\"\""),
            "non-empty `titleText`",
        ),
        (
            replace("\"Permission required\"", "\"   \""),
            "non-empty `titleText`",
        ),
        (
            replace("\"Permission required\"", "3"),
            "string `titleText`",
        ),
        (replace("\"bash requests:\"", "null"), "string `toolText`"),
        (
            replace("\"bash requests:\"", "\"\""),
            "non-empty `toolText`",
        ),
        (replace("\"Run pnpm test\"", "true"), "string `actionText`"),
        (replace("\"Run pnpm test\"", "null"), "string `actionText`"),
        (
            replace("\"Resources: pnpm test\"", "\"\""),
            "non-empty string or null",
        ),
        (
            replace("\"Resources: pnpm test\"", "\"  \""),
            "non-empty string or null",
        ),
        (replace("\"Resources: pnpm test\"", "7"), "string or null"),
        (
            replace("\"titleText\": \"Permission required\",", ""),
            "string `titleText`",
        ),
        (
            replace("\"toolText\": \"bash requests:\",", ""),
            "string `toolText`",
        ),
        (
            replace("\"actionText\": \"Run pnpm test\",", ""),
            "string `actionText`",
        ),
        (replace(",\n        \"seat\": 85", ""), "`seat`"),
        (
            replace("\"seat\": 85", "\"seat\": 67"),
            "must be an integer in 68..=400",
        ),
        (
            replace("\"seat\": 85", "\"seat\": 401"),
            "must be an integer in 68..=400",
        ),
        (
            replace("\"seat\": 85", "\"seat\": 0"),
            "must be an integer in 68..=400",
        ),
        (
            replace("\"seat\": 85", "\"seat\": 85.5"),
            "must be an integer in 68..=400",
        ),
        (
            replace("\"seat\": 85", "\"seat\": \"85\""),
            "must be an integer in 68..=400",
        ),
        (
            replace("\"seat\": 85", "\"seat\": null"),
            "must be an integer in 68..=400",
        ),
        (
            replace("\"seat\": 85", "\"seat\": true"),
            "must be an integer in 68..=400",
        ),
        (
            replace("\"seat\": 85", "\"seat\": 85, \"requestID\": \"per_1\""),
            "needs exactly titleText, toolText, actionText, resourcesText and seat",
        ),
        (
            replace("\"seat\": 85", "\"seat\": 85, \"schema\": {}"),
            "needs exactly titleText, toolText, actionText, resourcesText and seat",
        ),
        (
            replace("\"seat\": 85", "\"seat\": 85, \"onDecide\": \"once\""),
            "needs exactly titleText, toolText, actionText, resourcesText and seat",
        ),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(
            err.contains(expected),
            "error `{err}` should mention `{expected}`"
        );
    }
}

#[test]
fn a11y_mirror_prunes_the_island_and_adds_no_tab_stops() {
    for dark in [false, true] {
        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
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
        assert_eq!(elem(&rt, "permission-request-copy").label, None);
        assert_eq!(
            elem(&rt, "permission-request-copy").test_id.as_deref(),
            Some("permission-request-copy")
        );
        assert!(
            !rt.accessibility_json()
                .to_string()
                .contains("permission-request-copy")
        );
        for host_testid in [
            "permission-card",
            "permission-request",
            "permission-once-choice",
            "permission-always-choice",
            "permission-deny-choice",
            "permission-allow-once",
            "permission-allow-always",
            "permission-deny",
            "permission-standing-rule",
            "rune-surface",
        ] {
            assert!(
                rt.elements()
                    .iter()
                    .all(|el| el.test_id.as_deref() != Some(host_testid)),
                "island must not claim the host testid {host_testid}"
            );
        }
        for _ in 0..3 {
            rt.key(KeyEvent {
                key: Key::Tab,
                mods: Mods::default(),
            });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "focus stays on the host (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = fill(&t);
        let primary = primary_ink(&t);
        let muted = muted_ink(&t);
        assert_eq!(bg, t.bg_surface());
        assert_eq!(primary, t.text_primary());
        let expected_muted = if t.contrast(t.text_muted(), bg) >= MIN_TEXT_CONTRAST {
            t.text_muted()
        } else {
            opaque_over(t.text_muted().alpha(0.60), t.text_primary())
        };
        assert_eq!(muted, expected_muted);
        assert_eq!([bg.a, primary.a, muted.a], [1.0; 3]);
        for (ink, name) in [(primary, "primary"), (muted, "muted")] {
            let ratio = t.contrast(ink, bg);
            assert!(
                ratio >= MIN_TEXT_CONTRAST,
                "{name} ink in dark={dark}: {ratio:.3}:1"
            );
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        assert_eq!(elem(&rt, "permission-request-copy").fill, bg);
        assert_eq!(
            elem(&rt, "permission-request-copy").effective_fill,
            Some(bg)
        );
        for key in [
            "permission-request-copy-title",
            "permission-request-copy-tool",
            "permission-request-copy-action",
        ] {
            assert_eq!(
                elem(&rt, key).text_color,
                Some(primary),
                "{key} in dark={dark}"
            );
        }
        assert_eq!(
            elem(&rt, "permission-request-copy-resources").text_color,
            Some(muted),
            "resources in dark={dark}"
        );
        assert_opaque_clear(&rt, bg, &format!("dark={dark}"));
    }
}

#[test]
fn four_paragraphs_match_hand_computed_seat_and_mt1_gaps() {
    // 20 columns per line: title 19 chars (1), tool 14 (1), action 13 (1);
    // 30 columns for resources: 20 chars (1).
    // 20 * (1 + 1 + 1) + 4 + (4 + 17 * 1) = 85 pt.
    let expected_seat = 85;
    assert_eq!(
        host_seat(TITLE_EN, TOOL_EN, ACTION_EN, Some(RESOURCES_EN)),
        Some(expected_seat)
    );
    let props = parse_props(&props_json()).unwrap();
    assert_eq!(props.seat, expected_seat);

    for dark in [false, true] {
        let rt = runtime(props.clone(), dark);
        assert_eq!(
            elem(&rt, "permission-request-copy").rect,
            [0.0, 0.0, NARROW_WIDTH, expected_seat as f32]
        );
        let cases = [
            ("permission-request-copy-title", TITLE_EN, TITLE_FONT),
            ("permission-request-copy-tool", TOOL_EN, BODY_FONT),
            ("permission-request-copy-action", ACTION_EN, BODY_FONT),
            (
                "permission-request-copy-resources",
                RESOURCES_EN,
                RESOURCES_FONT,
            ),
        ];
        for (key, expected_text, font) in cases {
            let el = elem(&rt, key);
            assert_eq!(
                el.text.as_deref(),
                Some(expected_text),
                "{key} in dark={dark}"
            );
            assert_eq!(
                el.text_style
                    .as_ref()
                    .map(|s| (s.size, s.weight, s.line_height)),
                Some((font.size, font.weight, font.line_height)),
                "authored font of {key} in dark={dark}"
            );
            assert!(
                !el.text_cut && !el.truncate,
                "no clipped text in {key} (dark={dark})"
            );
            assert!(
                el.text_size.expect("laid-out text size")[1] <= font.line_height + 0.5,
                "single line in {key} (dark={dark})"
            );
        }
        // Top-aligned with `mt-1` only before tool and resources, no gap between tool and action.
        let title = elem(&rt, "permission-request-copy-title");
        let tool = elem(&rt, "permission-request-copy-tool");
        let action = elem(&rt, "permission-request-copy-action");
        let resources = elem(&rt, "permission-request-copy-resources");
        assert_eq!(title.rect[1], 0.0);
        assert!(
            (tool.rect[1] - (title.rect[3] + GAP)).abs() < 0.1,
            "mt-1 before tool: title={:?} tool={:?}",
            title.rect,
            tool.rect
        );
        assert!(
            (action.rect[1] - (tool.rect[1] + tool.rect[3])).abs() < 0.1,
            "no gap between tool and action: tool={:?} action={:?}",
            tool.rect,
            action.rect
        );
        assert!(
            (resources.rect[1] - (action.rect[1] + action.rect[3] + GAP)).abs() < 0.1,
            "mt-1 before resources: action={:?} resources={:?}",
            action.rect,
            resources.rect
        );
        assert_inside_seat(&rt, expected_seat, &format!("en fixture, dark={dark}"));
        assert_eq!(rt.scroll_max_f64("permission-request-copy"), None);
        assert_opaque_clear(
            &rt,
            fill(&Tokens::resolve(dark)),
            &format!("en fixture, dark={dark}"),
        );
    }
}

#[test]
fn seat_formula_matches_hand_computed_values_for_de_and_missing_resources() {
    // German title 25 chars -> 2 lines; tool 12 -> 1; action 13 -> 1;
    // resources 21 chars -> 1 line. 20 * 4 + 4 + (4 + 17) = 105 pt.
    let de_seat = 105;
    assert_eq!(
        host_seat(TITLE_DE, TOOL_DE, ACTION_EN, Some(RESOURCES_DE)),
        Some(de_seat)
    );
    let de_json = props_json()
        .replace("\"Permission required\"", "\"Berechtigung erforderlich\"")
        .replace("\"bash requests:\"", "\"bash möchte:\"")
        .replace("\"Resources: pnpm test\"", "\"Ressourcen: pnpm test\"")
        .replace("\"seat\": 85", "\"seat\": 105");
    let de = parse_props(&de_json).unwrap();
    assert_eq!(de.seat, de_seat);
    for dark in [false, true] {
        let rt = runtime(de.clone(), dark);
        // The conservative 20-column estimate reserves two title lines; Rune's
        // actual metrics may fit the German title on one, but never clip it.
        let title_el = elem(&rt, "permission-request-copy-title");
        assert!(
            !title_el.text_cut && !title_el.truncate,
            "German title unclipped"
        );
        assert!(
            title_el.text_size.expect("title size")[1] <= 2.0 * TITLE_FONT.line_height + 0.5,
            "German title fits its reserved two lines (dark={dark})"
        );
        assert_eq!(
            elem(&rt, "permission-request-copy-resources")
                .text
                .as_deref(),
            Some(RESOURCES_DE),
            "resources paragraph is present"
        );
        assert_inside_seat(&rt, de_seat, &format!("de fixture, dark={dark}"));
        assert_eq!(rt.scroll_max_f64("permission-request-copy"), None);
    }

    // Without resources: 20 * 3 + 4 = 64 pt, floored at 68 pt.
    let bare_seat = 68;
    assert_eq!(
        host_seat(TITLE_EN, TOOL_EN, ACTION_EN, None),
        Some(bare_seat)
    );
    let bare_json = props_json()
        .replace("\"resourcesText\": \"Resources: pnpm test\"", "\"resourcesText\": null")
        .replace("\"seat\": 85", "\"seat\": 68");
    let bare = parse_props(&bare_json).unwrap();
    assert_eq!(bare.seat, bare_seat);
    for dark in [false, true] {
        let rt = runtime(bare.clone(), dark);
        assert_eq!(
            elem(&rt, "permission-request-copy").rect,
            [0.0, 0.0, NARROW_WIDTH, bare_seat as f32]
        );
        assert_eq!(
            rt.elements().iter().filter(|el| el.text.is_some()).count(),
            3,
            "only title, tool and action are painted"
        );
        assert_inside_seat(&rt, bare_seat, &format!("bare fixture, dark={dark}"));
        assert_opaque_clear(
            &rt,
            fill(&Tokens::resolve(dark)),
            &format!("bare, dark={dark}"),
        );
    }
}

#[test]
fn long_user_action_wraps_anywhere_and_never_crosses_the_cap() {
    // 300 unbroken chars -> ceil(300 / 20) = 15 lines, 20 * (1 + 1 + 15) + 4 = 344 pt.
    let action = "X".repeat(300);
    let seat = 344;
    assert_eq!(host_seat(TITLE_EN, TOOL_EN, &action, None), Some(seat));
    let json = format!(
        r#"{{"titleText":"{TITLE_EN}","toolText":"{TOOL_EN}","actionText":"{action}","resourcesText":null,"seat":{seat}}}"#
    );
    let props = parse_props(&json).unwrap();
    assert_eq!(props.seat, seat);
    for dark in [false, true] {
        let rt = runtime(props.clone(), dark);
        let el = elem(&rt, "permission-request-copy-action");
        assert_eq!(el.text.as_deref(), Some(action.as_str()));
        assert!(
            !el.text_cut && !el.truncate,
            "long action wraps without clipping (dark={dark})"
        );
        assert!(el.text_size.expect("action text size")[0] <= NARROW_WIDTH + 0.5);
        assert_inside_seat(&rt, seat, &format!("long action, dark={dark}"));
        assert_opaque_clear(
            &rt,
            fill(&Tokens::resolve(dark)),
            &format!("long action, dark={dark}"),
        );
    }

    // Pathological action exceeds 400 pt: the host omits the island entirely.
    assert_eq!(
        host_seat(TITLE_EN, TOOL_EN, &"X".repeat(20_000), None),
        None
    );
    assert_eq!(
        host_seat(TITLE_EN, TOOL_EN, &"X".repeat(4000), Some(RESOURCES_EN)),
        None
    );
}

#[test]
fn web_mirror_paints_every_node_a11y_hidden_and_escapes_text() {
    let title = "Permission required";
    let tool = "bash & sh requests:";
    let action = "Don't run 'rm' & 'sudo' on /tmp";
    let resources = "Resources: a&b, c'd";
    let seat = host_seat(title, tool, action, Some(resources)).expect("fixture fits the cap");
    let props = PermissionRequestCopyProps {
        title_text: title.to_owned(),
        tool_text: tool.to_owned(),
        action_text: action.to_owned(),
        resources_text: Some(resources.to_owned()),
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
        // The web mirror HTML-escapes text (`'` -> `&#39;`, `&` -> `&amp;`).
        let escape = |s: &str| s.replace('&', "&amp;").replace('\'', "&#39;");
        for (key, expected) in [
            ("permission-request-copy-title", title),
            ("permission-request-copy-tool", tool),
            ("permission-request-copy-action", action),
            ("permission-request-copy-resources", resources),
        ] {
            let node = nodes
                .iter()
                .find(|node| node.path.ends_with(key))
                .unwrap_or_else(|| panic!("mirror node {key} missing"));
            assert!(
                node.inner.contains(&escape(expected)),
                "mirror {key}: {}",
                node.inner
            );
        }
    }
}

#[test]
fn seat_bounds_hold_across_the_range_in_both_themes() {
    let props = parse_props(&props_json()).unwrap();
    for dark in [false, true] {
        for seat in [MIN_SEAT, 85, 105, 220, MAX_SEAT] {
            let mut props = props.clone();
            props.seat = seat;
            let rt = runtime(props, dark);
            assert_eq!(
                elem(&rt, "permission-request-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]
            );
            assert_opaque_clear(
                &rt,
                fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"),
            );
        }
    }
}
