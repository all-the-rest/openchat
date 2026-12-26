//! Headless tests for the `openchat-companion-entry-onboarding-card-copy`
//! Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest overlay width: `min(340, 0.85 · 320) = 272 pt` sidebar − 24 pt
/// nav `px-3` = 248 pt card − 2 pt `inset-x-[1px]` = 246 pt. Its `p-2` leaves
/// the 230 pt text column used by the host seat estimate.
const NARROW_WIDTH: f32 = 246.0;
const NARROW_TEXT_WIDTH: f32 = 230.0;
/// 400 px viewport, where the 340 pt sidebar cap binds (340 − 24 − 2).
const WIDE_WIDTH: f32 = 314.0;

const TITLE_EN: &str = "Meet your Companion";
const BODY_EN: &str =
    "An always-on helper with one long-lived conversation. Set it up in a few skippable steps.";
const TITLE_DE: &str = "Lerne deinen Begleiter kennen";
const BODY_DE: &str =
    "Ein immer aktiver Helfer mit einem langlebigen Gespräch. Richte ihn in wenigen überspringbaren Schritten ein.";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "titleText": "Meet your Companion",
    "bodyText": "An always-on helper with one long-lived conversation. Set it up in a few skippable steps.",
    "seat": 144
}"#
    .to_owned()
}

fn elem(rt: &Runtime<CompanionEntryOnboardingCardCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: CompanionEntryOnboardingCardCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<CompanionEntryOnboardingCardCopyState> {
    let size = (width, props.seat as f32 + COPY_PAD_TOP);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(CompanionEntryOnboardingCardCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(
    props: CompanionEntryOnboardingCardCopyProps,
    dark: bool,
) -> Runtime<CompanionEntryOnboardingCardCopyState> {
    runtime_at(props, dark, WIDE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<CompanionEntryOnboardingCardCopyState>,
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
    rt: &Runtime<CompanionEntryOnboardingCardCopyState>,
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
                && r[1] + r[3] <= seat as f32 + COPY_PAD_TOP + 0.01,
            "{} overflows {width}x{seat}pt ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
    }
}

#[test]
fn parse_props_enforces_strict_three_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, CompanionEntryOnboardingCardCopyProps {
        title_text: TITLE_EN.to_owned(),
        body_text: BODY_EN.to_owned(),
        seat: 144,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (39, 240));
    assert_eq!((TITLE_COLUMNS, BODY_COLUMNS), (16, 17));
    assert_eq!((TITLE_LINE, BODY_LINE, BODY_MARGIN as i32), (20, 17, 2));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let title_quoted = format!("\"{TITLE_EN}\"");
    let body_quoted = format!("\"{BODY_EN}\"");
    let title_field = format!("\"titleText\": {title_quoted},");
    let body_field = format!("\"bodyText\": {body_quoted},");

    // Host-resolved German strings (and a different seat) cross unchanged.
    let de = replace(&title_quoted, &format!("\"{TITLE_DE}\""))
        .replace(&body_quoted, &format!("\"{BODY_DE}\""))
        .replace("\"seat\": 144", "\"seat\": 39");
    let de = parse_props(&de).unwrap();
    assert_eq!((de.title_text.as_str(), de.body_text.as_str(), de.seat),
        (TITLE_DE, BODY_DE, 39));

    for seat in [MIN_SEAT, 144, 226, 239, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 144", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    // Quotes, apostrophes and ampersands in future translations still decode.
    let markup = "A & B's \"card\" <tag>";
    let json = replace(&title_quoted, "\"A & B's \\\"card\\\" <tag>\"");
    assert_eq!(parse_props(&json).unwrap().title_text, markup);

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `titleText`"),
        (replace(&title_quoted, "\"\""), "non-empty `titleText`"),
        (replace(&title_quoted, "\"   \""), "non-empty `titleText`"),
        (replace(&title_quoted, "7"), "string `titleText`"),
        (replace(&title_field, ""), "string `titleText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "7"), "string `bodyText`"),
        (replace(&body_field, ""), "string `bodyText`"),
        (replace("\"seat\": 144", "\"seat\": 38"), "39..=240"),
        (replace("\"seat\": 144", "\"seat\": 241"), "39..=240"),
        (replace("\"seat\": 144", "\"seat\": 0"), "39..=240"),
        (replace("\"seat\": 144", "\"seat\": -127"), "39..=240"),
        (replace("\"seat\": 144", "\"seat\": 144.5"), "39..=240"),
        (replace("\"seat\": 144", "\"seat\": \"127\""), "39..=240"),
        (replace("\"seat\": 144", "\"seat\": null"), "39..=240"),
        (replace("\"seat\": 144", "\"seat\": true"), "39..=240"),
        (replace(",\n    \"seat\": 144", ""), "39..=240"),
        (
            replace("\"seat\": 144", "\"seat\": 144, \"companionID\": \"c1\""),
            "exactly titleText, bodyText and seat",
        ),
        (
            replace("\"seat\": 144", "\"seat\": 144, \"displayName\": \"Mia\""),
            "exactly titleText, bodyText and seat",
        ),
        (
            replace("\"seat\": 144", "\"seat\": 144, \"status\": \"active\""),
            "exactly titleText, bodyText and seat",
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
        assert!(!raw.contains(TITLE_EN), "the host card owns the accessible copy");
        assert!(
            !rt.accessibility_json().to_string().contains("companion-entry-onboarding-card-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "companion-entry-onboarding-card-copy").label, None);
        assert_eq!(
            elem(&rt, "companion-entry-onboarding-card-copy").test_id.as_deref(),
            Some("companion-entry-onboarding-card-copy")
        );
        assert_eq!(
            elem(&rt, "companion-entry-onboarding-card-copy-title").text.as_deref(),
            Some(TITLE_EN)
        );
        assert_eq!(
            elem(&rt, "companion-entry-onboarding-card-copy-body").text.as_deref(),
            Some(BODY_EN)
        );
        for host_testid in [
            "companion-nav",
            "companion-onboarding-card",
            "companion-onboarding-start",
            "companion-new",
            "companion-list",
            "companion-row",
            "companion-loading",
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
            "host controls stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_aa_inks_and_radius_is_inset() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = fill(&t);
        let title = title_ink(&t);
        let body = body_ink(&t);
        assert_eq!(bg, t.bg_surface());
        assert_eq!(title, t.text_primary());
        assert_eq!(bg.a, 1.0);
        assert_eq!(title.a, 1.0);
        assert_eq!(body.a, 1.0);
        assert_eq!(t.radius_sm(), 8.0, "rounded-row token");
        assert_eq!(inner_radius(&t), 7.0, "8 pt host radius inset 1 px");
        assert!(t.contrast(title, bg) >= MIN_TEXT_CONTRAST,
            "text_primary AA on bg_surface in dark={dark}: {:.2}", t.contrast(title, bg));
        assert!(t.contrast(body, bg) >= MIN_TEXT_CONTRAST,
            "darkened text_muted AA on bg_surface in dark={dark}: {:.2}", t.contrast(body, bg));

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "companion-entry-onboarding-card-copy");
        let title_node = elem(&rt, "companion-entry-onboarding-card-copy-title");
        let body_node = elem(&rt, "companion-entry-onboarding-card-copy-body");
        assert_eq!(root.fill, bg);
        assert_eq!(root.effective_fill, Some(bg));
        assert_eq!(root.radius, inner_radius(&t));
        assert_eq!(title_node.text_color, Some(title));
        assert_eq!(body_node.text_color, Some(body));
        assert_opaque_clear(&rt, bg, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!(demo.title_text, TITLE_EN);
        assert_eq!(demo.body_text, BODY_EN);
        assert_eq!(host_seat(&demo.title_text, &demo.body_text), Some(demo.seat));
        assert_eq!(demo.seat, 144);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    let cases = [
        (TITLE_EN, BODY_EN, Some(144)),
        (TITLE_DE, BODY_DE, Some(161)),
        ("x", "x", Some(MIN_SEAT)),
        ("", "", Some(MIN_SEAT)),
    ];
    for (title, body, expected) in cases {
        assert_eq!(
            host_seat(title, body),
            expected,
            "seat for {} / {} chars",
            title.chars().count(),
            body.chars().count()
        );
        if let Some(seat) = expected {
            assert!((MIN_SEAT..=MAX_SEAT).contains(&seat));
        }
    }
    // Hand-checked conservative line counts: 20*t + 2 + 17*b over 16 / 17 cols.
    assert_eq!(TITLE_EN.chars().count(), 19);
    assert_eq!(BODY_EN.chars().count(), 89);
    assert_eq!(TITLE_DE.chars().count(), 29);
    assert_eq!(BODY_DE.chars().count(), 109);
    assert_eq!(TITLE_EN.chars().count().div_ceil(TITLE_COLUMNS), 2);
    assert_eq!(BODY_EN.chars().count().div_ceil(BODY_COLUMNS), 6);
    assert_eq!(TITLE_DE.chars().count().div_ceil(TITLE_COLUMNS), 2);
    assert_eq!(BODY_DE.chars().count().div_ceil(BODY_COLUMNS), 7);
    // Exact cap boundary and the first line above it.
    assert_eq!(host_seat("x", &"z".repeat(BODY_COLUMNS * 12)), Some(226));
    assert_eq!(host_seat("x", &"z".repeat(BODY_COLUMNS * 13)), None);
    assert_eq!(host_seat(&"z".repeat(TITLE_COLUMNS * 11), "x"), Some(239));
    assert_eq!(host_seat(&"z".repeat(TITLE_COLUMNS * 12), "x"), None);
    assert_eq!(host_seat(&"x".repeat(1_000), "x"), None);
    assert_eq!(host_seat("x", &"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400), "x"), None);
        assert_eq!(host_seat("x", &glyph.repeat(400)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    let cases = [(TITLE_EN, BODY_EN, 144), (TITLE_DE, BODY_DE, 161)];
    for (title, body, seat) in cases {
        let props = CompanionEntryOnboardingCardCopyProps {
            title_text: title.to_owned(),
            body_text: body.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            let root = elem(&rt, "companion-entry-onboarding-card-copy");
            let title_node = elem(&rt, "companion-entry-onboarding-card-copy-title");
            let body_node = elem(&rt, "companion-entry-onboarding-card-copy-body");

            assert_eq!(root.rect, [0.0, 0.0, NARROW_WIDTH, seat as f32 + COPY_PAD_TOP]);
            assert_eq!(root.radius, inner_radius(&t));
            assert_eq!(root.fill, fill(&t));
            assert_eq!(title_node.text.as_deref(), Some(title));
            assert_eq!(body_node.text.as_deref(), Some(body));
            assert_eq!(
                title_node.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            assert_eq!(
                body_node.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            assert_eq!(title_node.text_color, Some(title_ink(&t)));
            assert_eq!(body_node.text_color, Some(body_ink(&t)));

            // Horizontal `p-2` tracks the host text edge inside the 1 px inset;
            // `pt(COPY_PAD_TOP)` puts the painted copy below the host `p-2` top
            // padding, exactly where the host text starts.
            assert_eq!(title_node.rect[0], CARD_PAD_X);
            assert_eq!(title_node.rect[1], COPY_PAD_TOP);
            assert_eq!(body_node.rect[0], CARD_PAD_X);
            assert!((body_node.rect[1] - (title_node.rect[1] + title_node.rect[3] + BODY_MARGIN)).abs() < 0.5,
                "body follows by mt-0.5: {} vs {}", body_node.rect[1], title_node.rect[1] + title_node.rect[3] + BODY_MARGIN);
            assert!(
                title_node.rect[2] > 0.0 && title_node.rect[2] <= NARROW_TEXT_WIDTH + 0.01,
                "title stays inside the 230 pt conservative column: {:?}", title_node.rect
            );
            assert!(
                body_node.rect[2] > 0.0 && body_node.rect[2] <= NARROW_TEXT_WIDTH + 0.01,
                "body stays inside the 230 pt conservative column: {:?}", body_node.rect
            );
            assert!(body_node.rect[1] + body_node.rect[3] <= root.rect[3] + 0.01,
                "title + mt-0.5 + body fit the seat: {:?} vs {:?}",
                body_node.rect, root.rect);

            for element in [&title_node, &body_node] {
                assert!(!element.truncate && !element.text_cut,
                    "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}", element.text);
                let size = element.text_size.expect("laid-out text size");
                assert!(size[1] <= element.rect[3] + 1.0,
                    "every wrapped line fits its box (dark={dark}): {:?} vs {:?}",
                    size, element.rect);
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow card {} / {} chars, dark={dark}",
                    title.chars().count(), body.chars().count()));
            assert_eq!(rt.scroll_max_f64("companion-entry-onboarding-card-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t),
                &format!("narrow card {} / {} chars, dark={dark}",
                    title.chars().count(), body.chars().count()));

            // The same seat also fits a 400 px viewport (314 pt overlay).
            let wide = runtime_at(props.clone(), dark, WIDE_WIDTH);
            let wide_title = elem(&wide, "companion-entry-onboarding-card-copy-title");
            let wide_body = elem(&wide, "companion-entry-onboarding-card-copy-body");
            assert!(!wide_title.truncate && !wide_title.text_cut, "no clipped title at 400 px");
            assert!(!wide_body.truncate && !wide_body.text_cut, "no clipped body at 400 px");
            assert_inside_seat(&wide, WIDE_WIDTH, seat,
                &format!("400px card {} / {} chars, dark={dark}",
                    title.chars().count(), body.chars().count()));
            assert_eq!(wide.scroll_max_f64("companion-entry-onboarding-card-copy"), None);
        }
    }
}

#[test]
fn seat_sweep_from_formula_min_stays_within_canvas() {
    let mut seats: Vec<i32> = (MIN_SEAT..=MAX_SEAT).step_by(20).collect();
    seats.extend([MIN_SEAT, 226, 239, MAX_SEAT]);
    for seat in seats {
        let props = CompanionEntryOnboardingCardCopyProps {
            title_text: "x".to_owned(),
            body_text: "x".to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            let root = elem(&rt, "companion-entry-onboarding-card-copy");
            let title_node = elem(&rt, "companion-entry-onboarding-card-copy-title");
            let body_node = elem(&rt, "companion-entry-onboarding-card-copy-body");
            assert_eq!(root.rect, [0.0, 0.0, NARROW_WIDTH, seat as f32 + COPY_PAD_TOP],
                "seat sweep {seat}, dark={dark}");
            assert_eq!(root.radius, inner_radius(&t), "radius on every seat sweep {seat}");
            assert_eq!(title_node.rect[0], CARD_PAD_X);
            assert_eq!(title_node.rect[1], COPY_PAD_TOP);
            assert_eq!(body_node.rect[0], CARD_PAD_X);
            assert!((body_node.rect[1] - (title_node.rect[1] + title_node.rect[3] + BODY_MARGIN)).abs() < 0.5,
                "mt-0.5 gap on seat sweep {seat}");
            assert!(!title_node.truncate && !title_node.text_cut, "short title fits {seat}pt");
            assert!(!body_node.truncate && !body_node.text_cut, "short body fits {seat}pt");
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("seat sweep {seat}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("companion-entry-onboarding-card-copy"), None);
            assert_opaque_clear(&rt, fill(&t), &format!("seat sweep {seat}, dark={dark}"));
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    for (title, body, seat) in [(TITLE_EN, BODY_EN, 144), (TITLE_DE, BODY_DE, 161)] {
        let props = CompanionEntryOnboardingCardCopyProps {
            title_text: title.to_owned(),
            body_text: body.to_owned(),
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
            for (suffix, expected) in [
                ("companion-entry-onboarding-card-copy-title", escaped(title)),
                ("companion-entry-onboarding-card-copy-body", escaped(body)),
            ] {
                let node = nodes.iter()
                    .find(|node| node.path.ends_with(suffix))
                    .unwrap_or_else(|| panic!("{suffix} in the web mirror"));
                assert!(node.inner.contains(expected.as_str()),
                    "mirror {suffix}: {}", node.inner);
                assert!(node.attrs.contains("aria-hidden=\"true\""));
            }
        }
    }

    // HTML escaping for future translations with apostrophes and ampersands.
    let props = CompanionEntryOnboardingCardCopyProps {
        title_text: "A & B's card".to_owned(),
        body_text: "C & D's body".to_owned(),
        seat: 56,
    };
    let mut rt = runtime(props, false);
    rt.page_mode();
    rt.frame(0.0);
    let nodes = rt.export_nodes();
    let title_node = nodes.iter()
        .find(|node| node.path.ends_with("companion-entry-onboarding-card-copy-title"))
        .expect("title node in the web mirror");
    let body_node = nodes.iter()
        .find(|node| node.path.ends_with("companion-entry-onboarding-card-copy-body"))
        .expect("body node in the web mirror");
    assert!(title_node.inner.contains("A &amp; B&#39;s card"), "{}", title_node.inner);
    assert!(body_node.inner.contains("C &amp; D&#39;s body"), "{}", body_node.inner);
}
