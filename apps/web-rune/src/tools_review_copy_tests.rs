//! Headless tests for the `openchat-tools-review-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest copy column: 320 px viewport − 32 pt `AppsPage` `px-4` − 2 pt
/// `ServerList` `<li>` border − 24 pt `li px-3` − 2 pt review section border −
/// 24 pt review `px-3`.
const NARROW_WIDTH: f32 = 236.0;
/// 390 px viewport with the same insets, padding and borders.
const PHONE_WIDTH: f32 = 306.0;

const HEADING_EN: &str = "Review tool changes";
const BODY_EN_REVIEW: &str =
    "New and changed tools stay disabled until you approve them. Approving a tool does not turn it on — enable it separately.";
const BODY_EN_REMOVED: &str =
    "Removed tools are no longer available and cannot be approved.";
const HEADING_DE: &str = "Werkzeugänderungen prüfen";
const BODY_DE_REVIEW: &str =
    "Neue und geänderte Werkzeuge bleiben deaktiviert, bis du sie freigibst. Die Freigabe schaltet ein Werkzeug nicht ein — aktiviere es separat.";
const BODY_DE_REMOVED: &str =
    "Entfernte Werkzeuge sind nicht mehr verfügbar und können nicht freigegeben werden.";

fn props_json() -> String {
    r#"{
        "headingText": "Review tool changes",
        "bodyText": "New and changed tools stay disabled until you approve them. Approving a tool does not turn it on — enable it separately.",
        "seat": 188
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<ToolsReviewCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: ToolsReviewCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<ToolsReviewCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ToolsReviewCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: ToolsReviewCopyProps, dark: bool) -> Runtime<ToolsReviewCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<ToolsReviewCopyState>,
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

fn assert_inside_seat(rt: &Runtime<ToolsReviewCopyState>, width: f32, seat: i32, context: &str) {
    for element in rt.elements() {
        let r = element.rect;
        assert!(
            r[0] >= -0.01
                && r[0] + r[2] <= width + 0.01
                && r[1] >= -0.01
                && r[1] + r[3] <= seat as f32 + 0.01,
            "{} overflows {width}x{seat}pt ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
    }
}

#[test]
fn parse_props_enforces_strict_three_field_contract() {
    let base = props_json();
    assert_eq!(
        parse_props(&base).unwrap(),
        ToolsReviewCopyProps {
            heading_text: HEADING_EN.to_owned(),
            body_text: BODY_EN_REVIEW.to_owned(),
            seat: 188,
        }
    );
    assert_eq!((MIN_SEAT, MAX_SEAT), (48, 280));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let heading_quoted = format!("\"{HEADING_EN}\"");
    let body_quoted = format!("\"{BODY_EN_REVIEW}\"");
    let heading_field = format!("\"headingText\": {heading_quoted},");
    let body_field = format!("\"bodyText\": {body_quoted},");

    // Host-resolved German strings and the removed-only variant cross unchanged.
    let de = replace(&heading_quoted, &format!("\"{HEADING_DE}\""))
        .replace(&body_quoted, &format!("\"{BODY_DE_REVIEW}\""))
        .replace("\"seat\": 188", "\"seat\": 208");
    let de = parse_props(&de).unwrap();
    assert_eq!((de.heading_text.as_str(), de.body_text.as_str()), (HEADING_DE, BODY_DE_REVIEW));
    assert_eq!(de.seat, 208);
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{BODY_DE_REMOVED}\"")))
            .unwrap()
            .body_text,
        BODY_DE_REMOVED
    );
    let en_removed = replace(&body_quoted, &format!("\"{BODY_EN_REMOVED}\""));
    assert_eq!(parse_props(&en_removed).unwrap().body_text, BODY_EN_REMOVED);

    for seat in [MIN_SEAT, 128, 188, 208, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 188", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `headingText`"),
        (replace(&heading_quoted, "\"\""), "non-empty `headingText`"),
        (replace(&heading_quoted, "\"   \""), "non-empty `headingText`"),
        (replace(&heading_quoted, "7"), "string `headingText`"),
        (replace(&heading_field, ""), "string `headingText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\"  \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "null"), "string `bodyText`"),
        (replace(&body_field, ""), "string `bodyText`"),
        (replace("\"seat\": 188", "\"seat\": 47"), "48..=280"),
        (replace("\"seat\": 188", "\"seat\": 281"), "48..=280"),
        (replace("\"seat\": 188", "\"seat\": 0"), "48..=280"),
        (replace("\"seat\": 188", "\"seat\": -188"), "48..=280"),
        (replace("\"seat\": 188", "\"seat\": 188.5"), "48..=280"),
        (replace("\"seat\": 188", "\"seat\": \"188\""), "48..=280"),
        (replace("\"seat\": 188", "\"seat\": null"), "48..=280"),
        (replace("\"seat\": 188", "\"seat\": true"), "48..=280"),
        (replace(",\n        \"seat\": 188", ""), "48..=280"),
        (
            replace("\"seat\": 188", "\"seat\": 188, \"id\": \"apps-tools-review\""),
            "exactly headingText, bodyText and seat",
        ),
        (
            replace("\"seat\": 188", "\"seat\": 188, \"tools\": [\"secret\"]"),
            "exactly headingText, bodyText and seat",
        ),
        (
            replace("\"seat\": 188", "\"seat\": 188, \"onlyRemoved\": true"),
            "exactly headingText, bodyText and seat",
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
        assert!(
            !raw.contains(HEADING_EN) && !raw.contains(BODY_EN_REVIEW),
            "the host h3/p own the accessible text"
        );
        assert!(
            !rt.accessibility_json().to_string().contains("tools-review-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "tools-review-copy").label, None);
        assert_eq!(
            elem(&rt, "tools-review-copy").test_id.as_deref(),
            Some("tools-review-copy")
        );
        assert_eq!(
            elem(&rt, "tools-review-copy-heading").text.as_deref(),
            Some(HEADING_EN)
        );
        assert_eq!(
            elem(&rt, "tools-review-copy-body").text.as_deref(),
            Some(BODY_EN_REVIEW)
        );
        for host_testid in [
            "apps-tools-review",
            "apps-tools-diff-item",
            "apps-tools-pending",
            "apps-tools-status",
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
            "approval buttons stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = fill(&t);
        let heading = heading_ink(&t);
        let body = body_ink(&t);
        assert_eq!(bg, t.bg_app());
        assert_eq!(heading, t.text_primary());
        assert_eq!(body, t.text_secondary());
        assert_eq!([bg.a, heading.a, body.a], [1.0; 3]);
        for (ink, name) in [(heading, "heading"), (body, "body")] {
            assert!(
                t.contrast(ink, bg) >= MIN_TEXT_CONTRAST,
                "{name} AA on bg_app (dark={dark}): {:.3}:1",
                t.contrast(ink, bg)
            );
        }
        for seat in [MIN_SEAT, 128, 188, 208, MAX_SEAT] {
            let rt = runtime(
                ToolsReviewCopyProps {
                    heading_text: "x".to_owned(),
                    body_text: "y".to_owned(),
                    seat,
                },
                dark,
            );
            let root = elem(&rt, "tools-review-copy");
            assert_eq!(root.fill, bg, "root fill dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(bg));
            assert_eq!(elem(&rt, "tools-review-copy-heading").text_color, Some(heading));
            assert_eq!(elem(&rt, "tools-review-copy-body").text_color, Some(body));
            assert_opaque_clear(&rt, bg, &format!("dark={dark}, seat={seat}"));
        }
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!((demo.heading_text.as_str(), demo.body_text.as_str()), (HEADING_EN, BODY_EN_REVIEW));
        assert_eq!(host_seat(&demo.heading_text, &demo.body_text), Some(demo.seat));
        assert_eq!(demo.seat, 188);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from actual catalog strings with 18 heading and 18 body
    // conservative columns in the 236 pt copy column.
    let cases = [
        (HEADING_EN, BODY_EN_REVIEW, 2, 7, 188),
        (HEADING_EN, BODY_EN_REMOVED, 2, 4, 128),
        (HEADING_DE, BODY_DE_REVIEW, 2, 8, 208),
        (HEADING_DE, BODY_DE_REMOVED, 2, 5, 148),
    ];
    for (heading, body, h_lines, b_lines, expected) in cases {
        assert_eq!(heading.chars().count().div_ceil(HEADING_COLUMNS).max(1), h_lines);
        assert_eq!(body.chars().count().div_ceil(BODY_COLUMNS).max(1), b_lines);
        assert_eq!(host_seat(heading, body), Some(expected), "{heading} / {body}");
    }
    assert_eq!(host_seat("x", "x"), Some(MIN_SEAT));
    assert_eq!(host_seat("", ""), Some(MIN_SEAT));
    // 13 total lines = 268 pt; 14 total lines = 288 pt > 280 pt cap.
    assert_eq!(host_seat("x", &"y".repeat(BODY_COLUMNS * 12)), Some(268));
    assert_eq!(host_seat("x", &"y".repeat(BODY_COLUMNS * 13)), None);
    assert_eq!(host_seat(&"x".repeat(400), "y"), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400), "y"), None);
        assert_eq!(host_seat("x", &glyph.repeat(400)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for (heading, body, seat) in [
        (HEADING_EN, BODY_EN_REVIEW, 188),
        (HEADING_EN, BODY_EN_REMOVED, 128),
        (HEADING_DE, BODY_DE_REVIEW, 208),
        (HEADING_DE, BODY_DE_REMOVED, 148),
    ] {
        let props = ToolsReviewCopyProps {
            heading_text: heading.to_owned(),
            body_text: body.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "tools-review-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let h = elem(&rt, "tools-review-copy-heading");
            let b = elem(&rt, "tools-review-copy-body");
            assert_eq!(h.text.as_deref(), Some(heading));
            assert_eq!(b.text.as_deref(), Some(body));
            assert_eq!(
                h.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((HEADING_FONT.size, HEADING_FONT.weight, HEADING_FONT.line_height))
            );
            assert_eq!(
                b.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            assert_eq!(h.text_color, Some(heading_ink(&t)));
            assert_eq!(b.text_color, Some(body_ink(&t)));
            assert_eq!(h.rect[1], 0.0, "heading top-aligned (dark={dark}, {heading})");
            assert!(
                (b.rect[1] - (h.rect[3] + COPY_GAP)).abs() < 0.5,
                "body follows the heading by gap-2: {} vs {}",
                b.rect[1],
                h.rect[3] + COPY_GAP
            );
            for element in [&h, &b] {
                assert!(!element.truncate && !element.text_cut, "no clipped lines in {heading} (dark={dark})");
                let size = element.text_size.expect("laid-out text size");
                assert!(
                    size[1] <= element.rect[3] + 1.0,
                    "wrapped lines fit the box (dark={dark}): {size:?} vs {:?}",
                    element.rect
                );
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("{heading}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("tools-review-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t), &format!("{heading}, dark={dark}"));

            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            assert_inside_seat(&wide, PHONE_WIDTH, seat, &format!("390px {heading}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("tools-review-copy"), None);
        }
    }
}

#[test]
fn web_mirror_paints_both_lines_a11y_hidden_and_escapes_text() {
    let heading = "Review & approve";
    let body = "Tools' descriptions & states stay disabled.";
    let props = ToolsReviewCopyProps {
        heading_text: heading.to_owned(),
        body_text: body.to_owned(),
        seat: host_seat(heading, body).unwrap(),
    };
    let escaped = |s: &str| s.replace('&', "&amp;").replace('\'', "&#39;");
    for dark in [false, true] {
        let mut rt = runtime(props.clone(), dark);
        rt.page_mode();
        rt.frame(0.0);
        let nodes = rt.export_nodes();
        for (suffix, expected) in [
            ("tools-review-copy-heading", escaped(heading)),
            ("tools-review-copy-body", escaped(body)),
        ] {
            let node = nodes.iter().find(|node| node.path.ends_with(suffix))
                .unwrap_or_else(|| panic!("{suffix} node in the web mirror"));
            assert!(node.inner.contains(&expected), "mirror {suffix}: {}", node.inner);
            assert!(node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}

#[test]
fn seat_bounds_hold_in_both_themes() {
    for dark in [false, true] {
        for seat in [MIN_SEAT, 128, 188, 208, MAX_SEAT] {
            let rt = runtime(
                ToolsReviewCopyProps {
                    heading_text: "x".to_owned(),
                    body_text: "y".to_owned(),
                    seat,
                },
                dark,
            );
            assert_eq!(elem(&rt, "tools-review-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
