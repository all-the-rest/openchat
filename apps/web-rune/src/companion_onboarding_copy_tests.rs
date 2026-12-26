//! Headless tests for the `openchat-companion-onboarding-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// 320 px viewport − 32 pt `p-4` overlay sides − 40 pt card `p-5` − 2 pt border.
const NARROW_WIDTH: f32 = 246.0;
/// 390 px viewport with the same insets, padding and border.
const PHONE_WIDTH: f32 = 316.0;

const INTRO_HEADING_EN: &str = "An always-on helper";
const INTRO_BODY_EN: &str =
    "Your Companion keeps one conversation across visits and works between chats. Nothing is sent until you write to it.";
const INTRO_HEADING_DE: &str = "Ein immer aktiver Helfer";
const INTRO_BODY_DE: &str =
    "Dein Begleiter führt ein Gespräch über Besuche hinweg und arbeitet zwischen Chats. Es wird nichts gesendet, bis du ihm schreibst.";
const APPS_HEADING_EN: &str = "Connect apps (optional)";
const APPS_BODY_EN: &str =
    "Apps and MCP servers extend what your Companion can do. You can connect them any time on the Apps page.";
const APPS_HEADING_DE: &str = "Apps verbinden (optional)";
const APPS_BODY_DE: &str =
    "Apps und MCP-Server erweitern, was dein Begleiter kann. Du kannst sie jederzeit auf der Apps-Seite verbinden.";
const FINISH_HEADING_EN: &str = "Ready to chat";
const FINISH_BODY_EN: &str =
    "Your Companion starts with one long-lived conversation. You can change its pet later from the profile.";
const SUMMARY_EN: &str = "Your Companion will be called Companion.";
const FINISH_HEADING_DE: &str = "Bereit zum Chatten";
const FINISH_BODY_DE: &str =
    "Dein Begleiter startet mit einem langlebigen Gespräch. Du kannst sein Haustier später im Profil ändern.";
const SUMMARY_DE: &str = "Dein Begleiter heißt Begleiter.";

fn props_json() -> String {
    r#"{
    "headingText": "An always-on helper",
    "bodyText": "Your Companion keeps one conversation across visits and works between chats. Nothing is sent until you write to it.",
    "summaryText": null,
    "seat": 164
}"#
    .to_owned()
}

fn elem(rt: &Runtime<CompanionOnboardingCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements().into_iter().find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(props: CompanionOnboardingCopyProps, dark: bool, width: f32) -> Runtime<CompanionOnboardingCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(CompanionOnboardingCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: CompanionOnboardingCopyProps, dark: bool) -> Runtime<CompanionOnboardingCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<CompanionOnboardingCopyState>, expected: Color, context: &str) {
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

fn assert_inside_seat(rt: &Runtime<CompanionOnboardingCopyState>, width: f32, seat: i32, context: &str) {
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(element.rect[0] >= -0.01 && element.rect[0] + element.rect[2] <= width + 0.01,
            "{key} has no horizontal overflow inside {width}pt ({context}): {:?}", element.rect);
        assert!(element.rect[1] >= -0.01 && element.rect[1] + element.rect[3] <= seat as f32 + 0.01,
            "{key} fits the {seat}pt seat ({context}): {:?}", element.rect);
    }
}

const CASES: [(&str, &str, Option<&str>, usize, usize, usize, i32); 6] = [
    (INTRO_HEADING_EN, INTRO_BODY_EN, None, 2, 6, 0, 164),
    (INTRO_HEADING_DE, INTRO_BODY_DE, None, 2, 6, 0, 164),
    (APPS_HEADING_EN, APPS_BODY_EN, None, 2, 5, 0, 144),
    (APPS_HEADING_DE, APPS_BODY_DE, None, 2, 5, 0, 144),
    (FINISH_HEADING_EN, FINISH_BODY_EN, Some(SUMMARY_EN), 1, 5, 2, 172),
    (FINISH_HEADING_DE, FINISH_BODY_DE, Some(SUMMARY_DE), 1, 5, 2, 172),
];

#[test]
fn parse_props_enforces_strict_four_field_contract() {
    let base = props_json();
    assert_eq!(parse_props(&base).unwrap(), CompanionOnboardingCopyProps {
        heading_text: INTRO_HEADING_EN.to_owned(),
        body_text: INTRO_BODY_EN.to_owned(),
        summary_text: None,
        seat: 164,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (44, 320));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let heading_quoted = format!("\"{INTRO_HEADING_EN}\"");
    let body_quoted = format!("\"{INTRO_BODY_EN}\"");
    let de = replace(&heading_quoted, &format!("\"{INTRO_HEADING_DE}\""))
        .replace(&body_quoted, &format!("\"{INTRO_BODY_DE}\""));
    let de = parse_props(&de).unwrap();
    assert_eq!((de.heading_text.as_str(), de.body_text.as_str(), de.summary_text),
        (INTRO_HEADING_DE, INTRO_BODY_DE, None));

    let long_name = "X".repeat(80);
    let long_summary = format!("Your Companion will be called {long_name}.");
    let finish = replace(&heading_quoted, &format!("\"{FINISH_HEADING_EN}\""))
        .replace(&body_quoted, &format!("\"{FINISH_BODY_EN}\""))
        .replace("\"summaryText\": null", &format!("\"summaryText\": \"{long_summary}\""))
        .replace("\"seat\": 164", "\"seat\": 252");
    let finish = parse_props(&finish).unwrap();
    assert_eq!(finish.heading_text, FINISH_HEADING_EN);
    assert_eq!(finish.body_text, FINISH_BODY_EN);
    assert_eq!(finish.summary_text, Some(long_summary));
    assert_eq!(finish.seat, 252);

    for seat in [MIN_SEAT, 144, 172, MAX_SEAT] {
        assert_eq!(parse_props(&replace("\"seat\": 164", &format!("\"seat\": {seat}"))).unwrap().seat, seat);
    }
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `headingText`"),
        (replace(&heading_quoted, "\"\""), "non-empty `headingText`"),
        (replace(&heading_quoted, "\"   \""), "non-empty `headingText`"),
        (replace(&heading_quoted, "7"), "string `headingText`"),
        (replace("\"headingText\": \"An always-on helper\",", ""), "string `headingText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\" \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "false"), "string `bodyText`"),
        (replace("\"bodyText\": \"Your Companion keeps one conversation across visits and works between chats. Nothing is sent until you write to it.\",", ""), "string `bodyText`"),
        (replace("\"summaryText\": null", "\"summaryText\": \"\""), "non-empty string or null"),
        (replace("\"summaryText\": null", "\"summaryText\": \"  \""), "non-empty string or null"),
        (replace("\"summaryText\": null", "\"summaryText\": 3"), "string or null"),
        (replace("\"summaryText\": null", "\"summaryText\": true"), "string or null"),
        (replace(",\n    \"summaryText\": null", ""), "exactly headingText, bodyText, summaryText and seat"),
        (replace("\"seat\": 164", "\"seat\": 43"), "44..=320"),
        (replace("\"seat\": 164", "\"seat\": 321"), "44..=320"),
        (replace("\"seat\": 164", "\"seat\": 164.5"), "44..=320"),
        (replace("\"seat\": 164", "\"seat\": \"164\""), "44..=320"),
        (replace("\"seat\": 164", "\"seat\": null"), "44..=320"),
        (base.replace(",\n    \"seat\": 164", ""), "44..=320"),
        (replace("\"seat\": 164", "\"seat\": 164, \"step\": \"intro\""), "exactly headingText, bodyText, summaryText and seat"),
        (replace("\"seat\": 164", "\"seat\": 164, \"name\": \"secret\""), "exactly headingText, bodyText, summaryText and seat"),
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
        assert!(!raw.contains(INTRO_HEADING_EN) && !raw.contains(INTRO_BODY_EN),
            "the host h3/p own the accessible text");
        assert!(!rt.accessibility_json().to_string().contains("companion-onboarding-copy"));
        assert_eq!(elem(&rt, "companion-onboarding-copy").label, None);
        assert_eq!(elem(&rt, "companion-onboarding-copy").test_id.as_deref(),
            Some("companion-onboarding-copy"));
        for host_testid in [
            "companion-onboarding", "companion-onboarding-intro", "companion-onboarding-apps",
            "companion-onboarding-finish", "companion-onboarding-name", "companion-onboarding-summary",
            "companion-onboarding-step", "companion-onboarding-close", "companion-onboarding-name-input",
            "companion-onboarding-apps-link", "companion-onboarding-error", "companion-onboarding-next",
            "companion-onboarding-back", "companion-onboarding-skip", "companion-onboarding-create",
        ] {
            assert!(rt.elements().iter().all(|el| el.test_id.as_deref() != Some(host_testid)),
                "island must not claim the host testid {host_testid}");
        }
        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "dialog focus stays with the host (dark={dark})");
    }
}

#[test]
fn clear_color_is_opaque_and_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let heading = t.text_primary();
        let body = t.text_secondary();
        assert_eq!(background, t.bg_surface());
        assert_eq!([background.a, heading.a, body.a], [1.0; 3]);
        for (ink, name) in [(heading, "heading/summary"), (body, "body")] {
            assert!(t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
                "{name} AA on bg_surface (dark={dark}): {:.3}:1", t.contrast(ink, background));
        }
        for seat in [MIN_SEAT, 144, 172, MAX_SEAT] {
            let rt = runtime(CompanionOnboardingCopyProps {
                heading_text: INTRO_HEADING_EN.to_owned(),
                body_text: "x".to_owned(),
                summary_text: None,
                seat,
            }, dark);
            let root = elem(&rt, "companion-onboarding-copy");
            assert_eq!(root.fill, background, "root fill dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(elem(&rt, "companion-onboarding-copy-heading").text_color, Some(heading));
            assert_eq!(elem(&rt, "companion-onboarding-copy-body").text_color, Some(body));
            assert_opaque_clear(&rt, background, &format!("dark={dark}, seat={seat}"));
        }
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!((demo.heading_text.as_str(), demo.body_text.as_str(), demo.summary_text),
            (INTRO_HEADING_EN, INTRO_BODY_EN, None));
        assert_eq!(host_seat(&demo.heading_text, &demo.body_text, None), Some(demo.seat));
        assert_eq!(demo.seat, 164);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from actual catalog strings with 18 heading, 22 body and
    // 20 summary conservative columns in the 246 pt copy column.
    for (heading, body, summary, h_lines, b_lines, s_lines, expected) in CASES {
        assert_eq!(heading.chars().count().div_ceil(HEADING_COLUMNS).max(1), h_lines);
        assert_eq!(body.chars().count().div_ceil(BODY_COLUMNS).max(1), b_lines);
        assert_eq!(summary.map(|s| s.chars().count().div_ceil(SUMMARY_COLUMNS).max(1)).unwrap_or(0), s_lines);
        assert_eq!(host_seat(heading, body, summary), Some(expected), "{heading}");
    }
    assert_eq!(host_seat("x", "x", None), Some(44));
    assert_eq!(host_seat("", "", None), Some(44));
    assert_eq!(host_seat("x", "x", Some("x")), Some(72));
    let long_name = "X".repeat(80);
    assert_eq!(host_seat(FINISH_HEADING_EN, FINISH_BODY_EN, Some(&format!("Your Companion will be called {long_name}."))), Some(252));
    assert_eq!(host_seat(FINISH_HEADING_DE, FINISH_BODY_DE, Some(&format!("Dein Begleiter heißt {long_name}."))), Some(252));
    // Above the cap the host keeps DOM copy and never mounts the island.
    assert_eq!(host_seat("x", &"x".repeat(22 * 15), None), None);
    assert_eq!(host_seat("x", &"x".repeat(22 * 12), Some(&"x".repeat(20 * 2))), Some(312));
    assert_eq!(host_seat("x", &"x".repeat(22 * 13), Some(&"x".repeat(20 * 2))), None);
    assert_eq!(host_seat(&"x".repeat(400), "x", None), None);
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_with_all_steps() {
    for (heading, body, summary, _, _, _, seat) in CASES {
        let props = CompanionOnboardingCopyProps {
            heading_text: heading.to_owned(),
            body_text: body.to_owned(),
            summary_text: summary.map(str::to_owned),
            seat,
        };
        for dark in [false, true] {
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "companion-onboarding-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let h = elem(&rt, "companion-onboarding-copy-heading");
            let b = elem(&rt, "companion-onboarding-copy-body");
            assert_eq!(h.text.as_deref(), Some(heading));
            assert_eq!(b.text.as_deref(), Some(body));
            assert_eq!(h.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((HEADING_FONT.size, HEADING_FONT.weight, HEADING_FONT.line_height)));
            assert_eq!(b.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height)));
            assert_eq!(h.rect[1], 0.0, "heading top-aligned (dark={dark}, {heading})");
            assert!((b.rect[1] - (h.rect[3] + BODY_MARGIN)).abs() < 0.5,
                "body follows by mt-1: {} vs {}", b.rect[1], h.rect[3] + BODY_MARGIN);
            match summary {
                None => assert!(rt.elements().iter().all(|el| el.key.as_deref() != Some("companion-onboarding-copy-summary"))),
                Some(summary) => {
                    let s = elem(&rt, "companion-onboarding-copy-summary");
                    assert_eq!(s.text.as_deref(), Some(summary));
                    assert_eq!(s.text_style.as_ref().map(|x| (x.size, x.weight, x.line_height)),
                        Some((SUMMARY_FONT.size, SUMMARY_FONT.weight, SUMMARY_FONT.line_height)));
                    assert_eq!(s.text_color, Some(Tokens::resolve(dark).text_primary()));
                    assert!((s.rect[1] - (b.rect[1] + b.rect[3] + SUMMARY_MARGIN)).abs() < 0.5,
                        "summary follows by mt-2: {} vs {}", s.rect[1], b.rect[1] + b.rect[3] + SUMMARY_MARGIN);
                }
            }
            for element in [&h, &b] {
                assert!(!element.truncate && !element.text_cut, "no clipped lines in {heading} (dark={dark})");
                let size = element.text_size.expect("laid-out text size");
                assert!(size[1] <= element.rect[3] + 1.0,
                    "wrapped lines fit the box (dark={dark}): {size:?} vs {:?}", element.rect);
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("{heading}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("companion-onboarding-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("{heading}, dark={dark}"));

            // The same seat also fits a 390 px viewport.
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            assert_inside_seat(&wide, PHONE_WIDTH, seat, &format!("390px {heading}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("companion-onboarding-copy"), None);
        }
    }
}

#[test]
fn web_mirror_paints_all_lines_a11y_hidden_and_escapes_text() {
    let summary = "Your Companion will be called Ada & Bob's.";
    let props = CompanionOnboardingCopyProps {
        heading_text: FINISH_HEADING_EN.to_owned(),
        body_text: FINISH_BODY_EN.to_owned(),
        summary_text: Some(summary.to_owned()),
        seat: host_seat(FINISH_HEADING_EN, FINISH_BODY_EN, Some(summary)).unwrap(),
    };
    let escaped = summary.replace('&', "&amp;").replace('\'', "&#39;");
    for dark in [false, true] {
        let mut rt = runtime(props.clone(), dark);
        rt.page_mode();
        rt.frame(0.0);
        let nodes = rt.export_nodes();
        for (suffix, expected) in [
            ("companion-onboarding-copy-heading", FINISH_HEADING_EN),
            ("companion-onboarding-copy-body", FINISH_BODY_EN),
            ("companion-onboarding-copy-summary", escaped.as_str()),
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
        for seat in [MIN_SEAT, 144, 172, MAX_SEAT] {
            let rt = runtime(CompanionOnboardingCopyProps {
                heading_text: "x".to_owned(),
                body_text: "x".to_owned(),
                summary_text: None,
                seat,
            }, dark);
            assert_eq!(elem(&rt, "companion-onboarding-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
