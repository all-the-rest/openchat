//! Headless tests for the `openchat-archive-dialog-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest copy column: 320 px viewport − 32 pt fixed inset `p-4` sides −
/// 32 pt card `p-4` − 2 pt card `border`.
const NARROW_WIDTH: f32 = 254.0;
/// 390 px viewport with the same insets, padding and border.
const PHONE_WIDTH: f32 = 324.0;
const TITLE_EN: &str = "Archive this chat?";
const TITLE_DE: &str = "Diesen Chat archivieren?";
const CHAT_TITLE: &str = "Debug session";
const LONG_CHAT_TITLE: &str = "Mein sehr langer Chat-Titel über das Deployment";
const BODY_EN: &str =
    "Archive Debug session? It will leave the sidebar and stay reachable through search, where you can unarchive it.";
const BODY_DE: &str =
    "Chat Debug session archivieren? Er verschwindet aus der Seitenleiste und bleibt über die Suche erreichbar, wo du ihn wiederherstellen kannst.";
const BODY_EN_LONG: &str =
    "Archive Mein sehr langer Chat-Titel über das Deployment? It will leave the sidebar and stay reachable through search, where you can unarchive it.";
const BODY_DE_LONG: &str =
    "Chat Mein sehr langer Chat-Titel über das Deployment archivieren? Er verschwindet aus der Seitenleiste und bleibt über die Suche erreichbar, wo du ihn wiederherstellen kannst.";

fn props_json() -> String {
    r#"{
        "titleText": "Archive this chat?",
        "bodyText": "Archive Debug session? It will leave the sidebar and stay reachable through search, where you can unarchive it.",
        "seat": 176
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<ArchiveDialogCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: ArchiveDialogCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<ArchiveDialogCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ArchiveDialogCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: ArchiveDialogCopyProps, dark: bool) -> Runtime<ArchiveDialogCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<ArchiveDialogCopyState>,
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
    rt: &Runtime<ArchiveDialogCopyState>,
    width: f32,
    seat: i32,
    context: &str,
) {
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
fn parse_props_requires_exact_title_text_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, ArchiveDialogCopyProps {
        title_text: TITLE_EN.to_owned(),
        body_text: BODY_EN.to_owned(),
        seat: 176,
    });

    let replace = |from: &str, to: &str| base.replace(from, to);
    let title_quoted = format!("\"{TITLE_EN}\"");
    let body_quoted = format!("\"{BODY_EN}\"");
    assert_eq!(
        parse_props(&replace(&title_quoted, &format!("\"{TITLE_DE}\"")))
            .unwrap()
            .title_text,
        TITLE_DE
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
    for seat in [MIN_SEAT, 116, 176, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 176", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `titleText`"),
        (replace(&title_quoted, "\"\""), "non-empty `titleText`"),
        (replace(&title_quoted, "\"   \""), "non-empty `titleText`"),
        (replace(&title_quoted, "7"), "string `titleText`"),
        (replace("\"titleText\": \"Archive this chat?\",", ""), "string `titleText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\"  \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "3"), "string `bodyText`"),
        (replace("\"bodyText\": \"Archive Debug session? It will leave the sidebar and stay reachable through search, where you can unarchive it.\",", ""), "string `bodyText`"),
        (replace("\"seat\": 176", "\"seat\": 55"), "56..=320"),
        (replace("\"seat\": 176", "\"seat\": 321"), "56..=320"),
        (replace("\"seat\": 176", "\"seat\": 0"), "56..=320"),
        (replace("\"seat\": 176", "\"seat\": -116"), "56..=320"),
        (replace("\"seat\": 176", "\"seat\": 176.5"), "56..=320"),
        (replace("\"seat\": 176", "\"seat\": \"176\""), "56..=320"),
        (replace("\"seat\": 176", "\"seat\": null"), "56..=320"),
        (replace("\"seat\": 176", "\"seat\": true"), "56..=320"),
        (replace("\"seat\": 176", "\"seat\": 176, \"id\": \"chat-archive-title\""), "exactly titleText, bodyText and seat"),
        (replace("\"seat\": 176", "\"seat\": 176, \"title\": \"secret\""), "exactly titleText, bodyText and seat"),
        (replace("\"seat\": 176", "\"seat\": 176, \"onClick\": \"confirm\""), "exactly titleText, bodyText and seat"),
        (base.replace(",\n        \"seat\": 176", ""), "56..=320"),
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
        let entries: Vec<Value> =
            rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert!(!raw.contains(TITLE_EN) && !raw.contains(BODY_EN),
            "the host h2 and p own the accessible text");
        let tree = rt.accessibility_json();
        assert!(
            !tree.to_string().contains("archive-dialog-copy"),
            "a11y tree must not contain the island: {tree}"
        );
        assert_eq!(elem(&rt, "archive-dialog-copy").label, None);
        assert_eq!(elem(&rt, "archive-dialog-copy").test_id.as_deref(), Some("archive-dialog-copy"));
        assert_eq!(elem(&rt, "archive-dialog-copy-title").text.as_deref(), Some(TITLE_EN));
        assert_eq!(elem(&rt, "archive-dialog-copy-body").text.as_deref(), Some(BODY_EN));

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "checkbox/button focus stays with the host (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_both_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let title_ink = t.text_primary();
        let body = t.text_secondary();
        assert_eq!(background.a, 1.0);
        assert_eq!(title_ink.a, 1.0);
        assert_eq!(body.a, 1.0);
        assert!(t.contrast(title_ink, background) >= MIN_TEXT_CONTRAST,
            "title AA (dark={dark}): {:.2}", t.contrast(title_ink, background));
        assert!(t.contrast(body, background) >= MIN_TEXT_CONTRAST,
            "body AA (dark={dark}): {:.2}", t.contrast(body, background));

        for seat in [MIN_SEAT, 116, 176, MAX_SEAT] {
            let props = ArchiveDialogCopyProps {
                title_text: TITLE_EN.to_owned(),
                body_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            let root = elem(&rt, "archive-dialog-copy");
            assert_eq!(root.fill, background, "root fill in dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(elem(&rt, "archive-dialog-copy-title").text_color, Some(title_ink));
            assert_eq!(elem(&rt, "archive-dialog-copy-body").text_color, Some(body));
            assert_opaque_clear(&rt, background, &format!("dark={dark}, seat={seat}"));
        }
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
        assert_eq!(demo.seat, 176);
    }
}

#[test]
fn host_seat_formula_matches_real_en_and_de_copy_and_long_titles() {
    let short = (TITLE_EN, BODY_EN, 176);
    let short_de = (TITLE_DE, BODY_DE, 220);
    let long = (TITLE_EN, BODY_EN_LONG, 216);
    let long_de = (TITLE_DE, BODY_DE_LONG, 260);
    let empty = ("x", "", MIN_SEAT);
    for (title, body, expected) in [short, short_de, long, long_de, empty] {
        assert_eq!(host_seat(title, body), Some(expected),
            "seat for {title:?} / {} chars", body.chars().count());
        assert!((MIN_SEAT..=MAX_SEAT).contains(&expected));
    }
    // At 18 conservative columns, the English title stays on one line and the
    // 24-code-point German title wraps to two.
    assert_eq!((TITLE_EN.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS, 1);
    assert_eq!((TITLE_DE.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS, 2);
    assert_eq!((BODY_EN.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS, 7);
    assert_eq!((BODY_DE.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS, 8);
    assert_eq!(host_seat(TITLE_EN, BODY_EN_LONG), Some(216));
    assert_eq!(host_seat(TITLE_DE, BODY_DE_LONG), Some(260));
    assert_eq!(host_seat(&"x".repeat(19), &"x".repeat(217)), Some(MAX_SEAT));
    assert_eq!(host_seat(&"x".repeat(19), &"x".repeat(235)), None);
    assert_eq!(host_seat(TITLE_EN, &"x".repeat(1_000)), None);
}

#[test]
fn host_seat_rejects_long_ascii_cjk_and_emoji_without_clamping() {
    let oversized_titles = ["A", "界", "🙂"].map(|glyph| glyph.repeat(400));
    for title in &oversized_titles {
        assert_eq!(host_seat(title, "x"), None, "oversized title {title:?}");
        let body = format!("Archive {title}? It will stay reachable through search.");
        assert_eq!(host_seat(TITLE_EN, &body), None, "oversized body {body:?}");
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_with_short_and_long_titles() {
    // At 320 px the dialog copy column is 254 pt. Both locales' real copy and
    // long-title bodies must fit their formula seat with no clipped lines, no
    // scrolling and top-left alignment (no `center_y()`).
    for (title, body) in [
        (TITLE_EN, BODY_EN),
        (TITLE_DE, BODY_DE),
        (TITLE_EN, BODY_EN_LONG),
        (TITLE_DE, BODY_DE_LONG),
    ] {
        let seat = host_seat(title, body).expect("localized copy fits the capped canvas");
        let props = ArchiveDialogCopyProps {
            title_text: title.to_owned(),
            body_text: body.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "archive-dialog-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let heading = elem(&rt, "archive-dialog-copy-title");
            let desc = elem(&rt, "archive-dialog-copy-body");
            assert_eq!(heading.text.as_deref(), Some(title));
            assert_eq!(desc.text.as_deref(), Some(body));
            assert_eq!(
                heading.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            assert_eq!(
                desc.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            assert_eq!(heading.text_color, Some(Tokens::resolve(dark).text_primary()));
            assert_eq!(desc.text_color, Some(Tokens::resolve(dark).text_secondary()));
            // Top-aligned: the title starts at y=0 and the body follows by gap-3.
            assert_eq!(heading.rect[1], 0.0, "title top-aligned (dark={dark}, {title})");
            assert_eq!(desc.rect[1], heading.rect[3] + GAP,
                "body follows the title by gap-3 (dark={dark}, {title})");
            assert!(!desc.truncate && !desc.text_cut,
                "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {body}");
            let body_size = desc.text_size.expect("laid-out body size");
            assert!(body_size[1] <= desc.rect[3] + 1.0,
                "every wrapped body line fits its box (dark={dark}): {:?} vs {:?}",
                body_size, desc.rect);
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow copy {title} / {} chars, dark={dark}", body.chars().count()));
            assert_eq!(rt.scroll_max_f64("archive-dialog-copy"), None, "no scroll viewport");
            assert_eq!(rt.scroll_max_f64("archive-dialog-copy-body"), None);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("narrow copy {title}, dark={dark}"));

            // The same seat also fits the 390 px viewport (324 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let desc = elem(&wide, "archive-dialog-copy-body");
            assert!(!desc.truncate && !desc.text_cut, "no clipped lines at 390 px");
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px copy {title}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("archive-dialog-copy"), None);
        }
    }
}

#[test]
fn web_mirror_paints_both_lines_a11y_hidden() {
    for (title, body) in [(TITLE_EN, BODY_EN), (TITLE_DE, BODY_DE)] {
        let props = ArchiveDialogCopyProps {
            title_text: title.to_owned(),
            body_text: body.to_owned(),
            seat: host_seat(title, body).expect("localized copy fits the capped canvas"),
        };
        for dark in [false, true] {
            let mut rt = runtime(props.clone(), dark);
            rt.page_mode();
            rt.frame(0.0);
            let title_node = rt.export_nodes().into_iter()
                .find(|node| node.path.ends_with("archive-dialog-copy-title"))
                .expect("title node in the web mirror");
            let body_node = rt.export_nodes().into_iter()
                .find(|node| node.path.ends_with("archive-dialog-copy-body"))
                .expect("body node in the web mirror");
            assert!(title_node.inner.contains(title), "mirror title: {}", title_node.inner);
            assert!(body_node.inner.contains(body), "mirror body: {}", body_node.inner);
            assert!(title_node.attrs.contains("aria-hidden=\"true\""));
            assert!(body_node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Minimal copy (one title line + one body line = the 56 pt minimum seat)
    // so EVERY seat in the sweep can fit its content.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 116, 176, MAX_SEAT] {
            let props = ArchiveDialogCopyProps {
                title_text: TITLE_EN.to_owned(),
                body_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "archive-dialog-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
