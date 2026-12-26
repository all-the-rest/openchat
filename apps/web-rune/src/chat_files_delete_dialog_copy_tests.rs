//! Headless tests for the `openchat-chat-files-delete-dialog-copy` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest `.modal-box` copy column: 320 px viewport × daisyUI 91.6667% −
/// 48 pt daisyUI `padding: 1.5rem` (`.modal` has `padding: 0`; `max-w-sm` does
/// not clamp at 320 px).
const NARROW_WIDTH: f32 = 245.0;
/// 390 px viewport with the same daisyUI modal box sizing.
const PHONE_WIDTH: f32 = 310.0;
/// 20-code-point arbitrary user file display name interpolated host-side.
const NAME: &str = "aaaaaaaaaaaaaaaaaaaa";
const TITLE_EN: &str = "Delete this file?";
const TITLE_DE: &str = "Diese Datei löschen?";

fn body_en(name: &str) -> String {
    format!("{name} will be removed from this chat. This cannot be undone.")
}

fn body_de(name: &str) -> String {
    format!("{name} wird aus diesem Chat entfernt. Das lässt sich nicht rückgängig machen.")
}

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "titleText": "Delete this file?",
    "bodyText": "aaaaaaaaaaaaaaaaaaaa will be removed from this chat. This cannot be undone.",
    "seat": 160
}"#
    .to_owned()
}

fn elem(
    rt: &Runtime<ChatFilesDeleteDialogCopyState>,
    key: &str,
) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: ChatFilesDeleteDialogCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<ChatFilesDeleteDialogCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ChatFilesDeleteDialogCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(
    props: ChatFilesDeleteDialogCopyProps,
    dark: bool,
) -> Runtime<ChatFilesDeleteDialogCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<ChatFilesDeleteDialogCopyState>,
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
    rt: &Runtime<ChatFilesDeleteDialogCopyState>,
    width: f32,
    seat: i32,
    context: &str,
) {
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(
            element.rect[0] >= -0.01 && element.rect[0] + element.rect[2] <= width + 0.01,
            "{key} has no horizontal overflow inside {width}pt ({context})"
        );
        assert!(
            element.rect[1] >= -0.01 && element.rect[1] + element.rect[3] <= seat as f32 + 0.01,
            "{key} fits the {seat}pt seat ({context}): {:?}",
            element.rect
        );
    }
}

#[test]
fn parse_props_requires_exact_title_body_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, ChatFilesDeleteDialogCopyProps {
        title_text: TITLE_EN.to_owned(),
        body_text: body_en(NAME),
        seat: 160,
    });

    let replace = |from: &str, to: &str| base.replace(from, to);
    let title_quoted = format!("\"{TITLE_EN}\"");
    let body = body_en(NAME);
    let body_quoted = format!("\"{body}\"");
    let de_body = body_de(NAME);
    // Replace the seat along with the DE strings: a 20-char name yields 180 pt.
    let de = replace(&title_quoted, &format!("\"{TITLE_DE}\""))
        .replace(&body_quoted, &format!("\"{de_body}\""))
        .replace("\"seat\": 160", "\"seat\": 180");
    assert_eq!(parse_props(&de).unwrap(), ChatFilesDeleteDialogCopyProps {
        title_text: TITLE_DE.to_owned(),
        body_text: de_body.clone(),
        seat: 180,
    });
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{long}\"")))
            .unwrap()
            .body_text,
        long
    );
    for seat in [MIN_SEAT, 118, 160, 180, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 160", &format!("\"seat\": {seat}")))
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
        (replace(&title_quoted, "null"), "string `titleText`"),
        (replace("\"titleText\": \"Delete this file?\",", ""), "string `titleText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\"  \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "3"), "string `bodyText`"),
        (replace(&body_quoted, "null"), "string `bodyText`"),
        (replace(&body_quoted, "false"), "string `bodyText`"),
        (replace(&format!("\"bodyText\": {body_quoted},"), ""), "string `bodyText`"),
        (replace("\"seat\": 160", "\"seat\": 57"), "58..=320"),
        (replace("\"seat\": 160", "\"seat\": 321"), "58..=320"),
        (replace("\"seat\": 160", "\"seat\": 0"), "58..=320"),
        (replace("\"seat\": 160", "\"seat\": -160"), "58..=320"),
        (replace("\"seat\": 160", "\"seat\": 160.5"), "58..=320"),
        (replace("\"seat\": 160", "\"seat\": \"160\""), "58..=320"),
        (replace("\"seat\": 160", "\"seat\": null"), "58..=320"),
        (replace("\"seat\": 160", "\"seat\": true"), "58..=320"),
        (base.replace(",\n    \"seat\": 160", ""), "58..=320"),
        (replace("\"seat\": 160", "\"seat\": 160, \"id\": \"chat-file-delete-title\""), "exactly titleText, bodyText and seat"),
        (replace("\"seat\": 160", "\"seat\": 160, \"sessionID\": \"ses_files\""), "exactly titleText, bodyText and seat"),
        (replace("\"seat\": 160", "\"seat\": 160, \"name\": \"quarterly.docx\""), "exactly titleText, bodyText and seat"),
        (replace("\"seat\": 160", "\"seat\": 160, \"onConfirm\": \"confirmDelete\""), "exactly titleText, bodyText and seat"),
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
        assert!(
            !raw.contains(TITLE_EN) && !raw.contains(&body_en(NAME)),
            "the host h3 and p own the accessible text"
        );
        let tree = rt.accessibility_json();
        assert!(
            !tree.to_string().contains("chat-files-delete-dialog-copy"),
            "a11y tree must not contain the island: {tree}"
        );
        assert_eq!(elem(&rt, "chat-files-delete-dialog-copy").label, None);
        assert_eq!(
            elem(&rt, "chat-files-delete-dialog-copy").test_id.as_deref(),
            Some("chat-files-delete-dialog-copy")
        );
        assert_eq!(
            elem(&rt, "chat-files-delete-dialog-copy-title").text.as_deref(),
            Some(TITLE_EN)
        );
        assert_eq!(
            elem(&rt, "chat-files-delete-dialog-copy-body").text.as_deref(),
            Some(body_en(NAME).as_str())
        );
        for host_testid in ["chat-file", "chat-file-name", "files-quota"] {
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
            "cancel / confirm focus stays with the host (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_both_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = fill(&t);
        let title = title_ink(&t);
        let body = body_ink(&t);
        assert_eq!(bg, t.bg_app());
        assert_eq!(title, t.text_primary());
        assert_eq!([bg.a, title.a, body.a], [1.0; 3]);
        assert!(t.contrast(title, bg) >= MIN_TEXT_CONTRAST,
            "title AA (dark={dark}): {:.2}", t.contrast(title, bg));
        assert!(t.contrast(body, bg) >= MIN_TEXT_CONTRAST,
            "body AA (dark={dark}): {:.2}", t.contrast(body, bg));
        // Light `text_muted` (3.15:1) is darkened toward `text_primary`;
        // dark `text_muted` already clears AA on `bg_app`.
        assert_eq!(body == t.text_muted(), t.contrast(t.text_muted(), bg) >= MIN_TEXT_CONTRAST,
            "body ink darkened only when muted falls below AA (dark={dark})");

        for seat in [MIN_SEAT, 118, 160, 180, MAX_SEAT] {
            let props = ChatFilesDeleteDialogCopyProps {
                title_text: TITLE_EN.to_owned(),
                body_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            let root = elem(&rt, "chat-files-delete-dialog-copy");
            assert_eq!(root.fill, bg, "root fill in dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(bg));
            assert_eq!(root.radius, 0.0, "no island corner repaint");
            assert_eq!(elem(&rt, "chat-files-delete-dialog-copy-title").text_color, Some(title));
            assert_eq!(elem(&rt, "chat-files-delete-dialog-copy-body").text_color, Some(body));
            assert_opaque_clear(&rt, bg, &format!("dark={dark}, seat={seat}"));
        }
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        assert_eq!(parse_props(DEMO_PROPS).unwrap(), parse_props(&props_json()).unwrap());
        let demo = demo_state().props;
        assert_eq!(demo.title_text, TITLE_EN);
        assert_eq!(demo.body_text, body_en(NAME));
        assert_eq!(host_seat(&demo.title_text, &demo.body_text), Some(demo.seat));
        assert_eq!(demo.seat, 160);
    }
}

#[test]
fn host_seat_formula_matches_real_en_and_de_copy_and_20_char_name() {
    let en = body_en(NAME);
    let de = body_de(NAME);
    // Hand-computed from the en/de catalogs with the 20-code-point name:
    // en title 17 -> 2, body 75 -> 5 => 26*2 + 8 + 20*5 = 160.
    // de title 20 -> 2, body 91 -> 6 => 26*2 + 8 + 20*6 = 180.
    assert_eq!((TITLE_EN.chars().count(), en.chars().count()), (17, 75));
    assert_eq!((TITLE_DE.chars().count(), de.chars().count()), (20, 91));
    assert_eq!(TITLE_EN.chars().count().div_ceil(TITLE_COLUMNS), 2);
    assert_eq!(TITLE_DE.chars().count().div_ceil(TITLE_COLUMNS), 2);
    assert_eq!(en.chars().count().div_ceil(BODY_COLUMNS), 5);
    assert_eq!(de.chars().count().div_ceil(BODY_COLUMNS), 6);
    assert_eq!(26 * 2 + 8 + 20 * 5, 160);
    assert_eq!(26 * 2 + 8 + 20 * 6, 180);
    assert_eq!(host_seat(TITLE_EN, &en), Some(160));
    assert_eq!(host_seat(TITLE_DE, &de), Some(180));
    // The seat follows the actual interpolated body, not a hardcoded length.
    let long_name = "x".repeat(40);
    for name in ["q", "quarterly.docx", NAME, long_name.as_str()] {
        let en_lines = body_en(name).chars().count().div_ceil(BODY_COLUMNS);
        let de_lines = body_de(name).chars().count().div_ceil(BODY_COLUMNS);
        assert_eq!(
            host_seat(TITLE_EN, &body_en(name)),
            Some((26 * 2 + 8 + 20 * en_lines.max(1)) as i32)
        );
        assert_eq!(
            host_seat(TITLE_DE, &body_de(name)),
            Some((26 * 2 + 8 + 20 * de_lines.max(1)) as i32)
        );
    }
    // Formula minimum 26 + 8 + 20 = 54, floored at 58 pt.
    assert_eq!(host_seat("x", "y"), Some(MIN_SEAT));
    assert_eq!(host_seat("", ""), Some(MIN_SEAT));
    // Exact 320 pt cap boundary (2 title lines + 13 body lines = 234 chars)
    // and the next body line.
    assert_eq!(host_seat(&"x".repeat(32), &"x".repeat(18 * 13)), Some(MAX_SEAT));
    assert_eq!(host_seat(&"x".repeat(32), &"x".repeat(18 * 14)), None);
    assert_eq!(host_seat(TITLE_EN, &"x".repeat(18 * 12)), Some(300));
    assert_eq!(host_seat(TITLE_EN, &"x".repeat(18 * 13)), Some(MAX_SEAT));
    assert_eq!(host_seat(TITLE_EN, &"x".repeat(18 * 14)), None);
    assert_eq!(host_seat(TITLE_EN, &"x".repeat(1_000)), None);
}

#[test]
fn host_seat_rejects_long_ascii_cjk_and_emoji_names_without_clamping() {
    for glyph in ["A", "界", "🙂"] {
        let long_name = glyph.repeat(400);
        assert_eq!(host_seat(TITLE_EN, &body_en(&long_name)), None,
            "over-cap name {glyph}");
        assert_eq!(host_seat(TITLE_DE, &body_de(&long_name)), None,
            "over-cap de name {glyph}");
        assert_eq!(host_seat(&long_name, "x"), None, "over-cap title {glyph}");
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    for (title, body, seat) in [
        (TITLE_EN, body_en(NAME), 160),
        (TITLE_DE, body_de(NAME), 180),
    ] {
        assert_eq!(host_seat(title, &body), Some(seat));
        let props = ChatFilesDeleteDialogCopyProps {
            title_text: title.to_owned(),
            body_text: body.clone(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "chat-files-delete-dialog-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let heading = elem(&rt, "chat-files-delete-dialog-copy-title");
            let desc = elem(&rt, "chat-files-delete-dialog-copy-body");
            assert_eq!(heading.text.as_deref(), Some(title));
            assert_eq!(desc.text.as_deref(), Some(body.as_str()));
            assert_eq!(
                heading.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            assert_eq!(
                desc.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            assert_eq!(heading.text_color, Some(title_ink(&t)));
            assert_eq!(desc.text_color, Some(body_ink(&t)));
            // Top-aligned: the h3 starts at y=0; the p follows by mt-2 (8 pt).
            assert_eq!(heading.rect[1], 0.0, "title top-aligned (dark={dark}, {title})");
            assert_eq!(desc.rect[0], 0.0, "body left-aligned");
            assert!(
                (desc.rect[1] - (heading.rect[1] + heading.rect[3] + BODY_MARGIN)).abs() < 0.5,
                "body follows the title by mt-2 (dark={dark}, {title}): {:?} vs {:?}",
                heading.rect, desc.rect
            );
            for el in [&heading, &desc] {
                assert!(!el.truncate && !el.text_cut,
                    "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}", el.text);
                assert!(
                    el.text_size.map(|size| size[1] <= el.rect[3] + 1.0).unwrap_or(true),
                    "every wrapped line fits its box (dark={dark}): {:?} vs {:?}",
                    el.text_size, el.rect
                );
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow copy {title}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("chat-files-delete-dialog-copy"), None,
                "no scroll viewport");
            assert_eq!(rt.scroll_max_f64("chat-files-delete-dialog-copy-body"), None);
            assert_opaque_clear(&rt, fill(&t),
                &format!("narrow copy {title}, dark={dark}"));

            // The same seat also fits the 390 px viewport (310 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            for key in ["chat-files-delete-dialog-copy-title", "chat-files-delete-dialog-copy-body"] {
                let el = elem(&wide, key);
                assert!(!el.truncate && !el.text_cut, "no clipped lines at 390 px: {key}");
            }
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px copy {title}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("chat-files-delete-dialog-copy"), None);
        }
    }
}

#[test]
fn web_mirror_paints_both_lines_a11y_hidden_and_escapes_html() {
    let title = "Delete O'Brien & Co?";
    let body = "O'Brien & Co will be removed from this chat.";
    let seat = host_seat(title, body).expect("short fixture fits the capped canvas");
    let props = ChatFilesDeleteDialogCopyProps {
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
                node.path, node.attrs
            );
        }
        // The web mirror HTML-escapes text (`'` → `&#39;`, `&` → `&amp;`).
        let escape = |s: &str| s.replace('&', "&amp;").replace('\'', "&#39;");
        for (key, expected) in [
            ("chat-files-delete-dialog-copy-title", title),
            ("chat-files-delete-dialog-copy-body", body),
        ] {
            let node = nodes.iter()
                .find(|node| node.path.ends_with(key))
                .unwrap_or_else(|| panic!("{key} node in the web mirror"));
            assert!(node.inner.contains(escape(expected).as_str()),
                "mirror {key}: {}", node.inner);
            assert!(node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Minimal copy (one title line + mt-2 + one body line = the 58 pt minimum
    // seat) so EVERY seat in the sweep fits its content.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 118, 160, 180, MAX_SEAT] {
            let props = ChatFilesDeleteDialogCopyProps {
                title_text: "x".to_owned(),
                body_text: "y".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "chat-files-delete-dialog-copy").rect,
                [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
