//! Headless tests for the `openchat-remove-worktree-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest copy column: 320 px viewport − 32 pt fixed inset `p-4` sides −
/// 32 pt card `p-4` − 2 pt card `border`.
const NARROW_WIDTH: f32 = 254.0;
/// 390 px viewport with the same insets, padding and border.
const PHONE_WIDTH: f32 = 324.0;
const TITLE_EN: &str = "Remove this worktree?";
const TITLE_DE: &str = "Diesen Worktree entfernen?";
const SHORT_DIRECTORY: &str = "foo";
const LONG_DIRECTORY: &str = "/workspace/.worktrees/notes";
const BODY_EN: &str =
    "Removing foo deletes the working directory; the branch itself stays.";
const BODY_DE: &str =
    "Das Entfernen von foo löscht das Arbeitsverzeichnis; der Branch selbst bleibt.";
const DIRTY_EN: &str =
    "The removal is refused while the worktree has uncommitted changes. Forcing it discards those changes permanently.";
const DIRTY_DE: &str =
    "Solange der Worktree unbestätigte Änderungen hat, wird das Entfernen abgelehnt. Erzwingen verwirft diese Änderungen endgültig.";

fn props_json() -> String {
    r#"{
    "titleText": "Remove this worktree?",
    "bodyText": "Removing foo deletes the working directory; the branch itself stays.",
    "dirtyBodyText": "The removal is refused while the worktree has uncommitted changes. Forcing it discards those changes permanently.",
    "seat": 292
}"#
    .to_owned()
}

fn elem(rt: &Runtime<RemoveWorktreeCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: RemoveWorktreeCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<RemoveWorktreeCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(RemoveWorktreeCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: RemoveWorktreeCopyProps, dark: bool) -> Runtime<RemoveWorktreeCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<RemoveWorktreeCopyState>,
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
    rt: &Runtime<RemoveWorktreeCopyState>,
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
fn parse_props_requires_exact_title_body_dirty_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, RemoveWorktreeCopyProps {
        title_text: TITLE_EN.to_owned(),
        body_text: BODY_EN.to_owned(),
        dirty_body_text: DIRTY_EN.to_owned(),
        seat: 292,
    });

    let replace = |from: &str, to: &str| base.replace(from, to);
    let title_quoted = format!("\"{TITLE_EN}\"");
    let body_quoted = format!("\"{BODY_EN}\"");
    let dirty_quoted = format!("\"{DIRTY_EN}\"");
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
    assert_eq!(
        parse_props(&replace(&dirty_quoted, &format!("\"{DIRTY_DE}\"")))
            .unwrap()
            .dirty_body_text,
        DIRTY_DE
    );
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{long}\"")))
            .unwrap()
            .body_text,
        long
    );
    for seat in [MIN_SEAT, 148, 292, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 292", &format!("\"seat\": {seat}")))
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
        (replace("\"titleText\": \"Remove this worktree?\",", ""), "string `titleText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\"  \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "3"), "string `bodyText`"),
        (replace("\"bodyText\": \"Removing foo deletes the working directory; the branch itself stays.\",", ""), "string `bodyText`"),
        (replace(&dirty_quoted, "\"\""), "non-empty `dirtyBodyText`"),
        (replace(&dirty_quoted, "\" \""), "non-empty `dirtyBodyText`"),
        (replace(&dirty_quoted, "false"), "string `dirtyBodyText`"),
        (replace("\"dirtyBodyText\": \"The removal is refused while the worktree has uncommitted changes. Forcing it discards those changes permanently.\",", ""), "string `dirtyBodyText`"),
        (replace("\"seat\": 292", "\"seat\": 87"), "88..=320"),
        (replace("\"seat\": 292", "\"seat\": 321"), "88..=320"),
        (replace("\"seat\": 292", "\"seat\": 0"), "88..=320"),
        (replace("\"seat\": 292", "\"seat\": -88"), "88..=320"),
        (replace("\"seat\": 292", "\"seat\": 292.5"), "88..=320"),
        (replace("\"seat\": 292", "\"seat\": \"292\""), "88..=320"),
        (replace("\"seat\": 292", "\"seat\": null"), "88..=320"),
        (replace("\"seat\": 292", "\"seat\": true"), "88..=320"),
        (replace("\"seat\": 292", "\"seat\": 292, \"id\": \"worktree-remove-title\""), "exactly titleText, bodyText, dirtyBodyText and seat"),
        (replace("\"seat\": 292", "\"seat\": 292, \"directory\": \"/workspace\""), "exactly titleText, bodyText, dirtyBodyText and seat"),
        (replace("\"seat\": 292", "\"seat\": 292, \"onClick\": \"force\""), "exactly titleText, bodyText, dirtyBodyText and seat"),
        (base.replace(",\n    \"seat\": 292", ""), "88..=320"),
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
            !raw.contains(TITLE_EN) && !raw.contains(BODY_EN) && !raw.contains(DIRTY_EN),
            "the host h2 and p own the accessible text"
        );
        let tree = rt.accessibility_json();
        assert!(
            !tree.to_string().contains("remove-worktree-copy"),
            "a11y tree must not contain the island: {tree}"
        );
        assert_eq!(elem(&rt, "remove-worktree-copy").label, None);
        assert_eq!(
            elem(&rt, "remove-worktree-copy").test_id.as_deref(),
            Some("remove-worktree-copy")
        );
        assert_eq!(elem(&rt, "remove-worktree-copy-title").text.as_deref(), Some(TITLE_EN));
        assert_eq!(elem(&rt, "remove-worktree-copy-body").text.as_deref(), Some(BODY_EN));
        assert_eq!(
            elem(&rt, "remove-worktree-copy-dirty-body").text.as_deref(),
            Some(DIRTY_EN)
        );

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "cancel/confirm/force focus stays with the host (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_all_inks_reach_aa_in_both_themes() {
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
        assert!(t.contrast(body, background) >= MIN_TEXT_CONTRAST,
            "dirty AA (dark={dark}): {:.2}", t.contrast(body, background));

        for seat in [MIN_SEAT, 148, 292, MAX_SEAT] {
            let props = RemoveWorktreeCopyProps {
                title_text: TITLE_EN.to_owned(),
                body_text: "x".to_owned(),
                dirty_body_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            let root = elem(&rt, "remove-worktree-copy");
            assert_eq!(root.fill, background, "root fill in dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(elem(&rt, "remove-worktree-copy-title").text_color, Some(title_ink));
            assert_eq!(elem(&rt, "remove-worktree-copy-body").text_color, Some(body));
            assert_eq!(elem(&rt, "remove-worktree-copy-dirty-body").text_color, Some(body));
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
        assert_eq!(demo.dirty_body_text, DIRTY_EN);
        assert_eq!(host_seat(&demo.title_text, &demo.body_text, &demo.dirty_body_text), Some(demo.seat));
        assert_eq!(demo.seat, 292);
    }
}

#[test]
fn host_seat_formula_matches_real_en_and_de_copy_and_long_directories() {
    // Hand-computed from 18 conservative code-point columns per line:
    // EN: title 21→2, short body 68→4, dirty 113→7 = 48+12+80+12+140 = 292.
    // DE: title 26→2, short body 78→5, dirty 126→7 = 48+12+100+12+140 = 312.
    // Long directory "/workspace/.worktrees/notes": body 92/102→6 lines,
    // 48+12+120+12+140 = 332 > 320 cap → null.
    assert_eq!(host_seat(TITLE_EN, BODY_EN, DIRTY_EN), Some(292));
    assert_eq!(host_seat(TITLE_DE, BODY_DE, DIRTY_DE), Some(312));
    let body_en_long = BODY_EN.replace(SHORT_DIRECTORY, LONG_DIRECTORY);
    let body_de_long = BODY_DE.replace(SHORT_DIRECTORY, LONG_DIRECTORY);
    assert_eq!(host_seat(TITLE_EN, &body_en_long, DIRTY_EN), None);
    assert_eq!(host_seat(TITLE_DE, &body_de_long, DIRTY_DE), None);
    assert_eq!(host_seat("x", "x", "x"), Some(MIN_SEAT));
    assert_eq!(host_seat("", "", ""), Some(MIN_SEAT));
    assert_eq!((TITLE_EN.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS, 2);
    assert_eq!((TITLE_DE.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS, 2);
    assert_eq!((BODY_EN.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS, 4);
    assert_eq!((BODY_DE.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS, 5);
    assert_eq!((DIRTY_EN.chars().count() + DIRTY_COLUMNS - 1) / DIRTY_COLUMNS, 7);
    assert_eq!((DIRTY_DE.chars().count() + DIRTY_COLUMNS - 1) / DIRTY_COLUMNS, 7);
    // Exact 320 pt boundary (4 title lines + 5 body + 5 dirty lines) and the
    // next wrapped dirty line above the cap.
    assert_eq!(host_seat(&"x".repeat(55), &"x".repeat(90), &"x".repeat(90)), Some(320));
    assert_eq!(host_seat(&"x".repeat(55), &"x".repeat(108), &"x".repeat(90)), None);
    assert_eq!(host_seat(&"x".repeat(19), &"x".repeat(108), &"x".repeat(108)), Some(312));
    assert_eq!(host_seat(&"x".repeat(19), &"x".repeat(126), &"x".repeat(108)), None);
    assert_eq!(host_seat(&"x".repeat(19), &"x".repeat(108), &"x".repeat(126)), None);
    assert_eq!(host_seat(TITLE_EN, BODY_EN, &"x".repeat(1_000)), None);
}

#[test]
fn host_seat_rejects_long_ascii_cjk_and_emoji_without_clamping() {
    let oversized = ["A", "界", "🙂"].map(|glyph| glyph.repeat(400));
    for text in &oversized {
        assert_eq!(host_seat(text, "x", "x"), None, "oversized title {text:?}");
        assert_eq!(host_seat(TITLE_EN, text, DIRTY_EN), None, "oversized body {text:?}");
        assert_eq!(host_seat(TITLE_EN, BODY_EN, text), None, "oversized dirty {text:?}");
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_with_short_directory() {
    // At 320 px the dialog copy column is 254 pt. Both locales' real copy with
    // a short directory must fit their formula seat with no clipped lines, no
    // scrolling and top-left alignment (no `center_y()`).
    for (title, body, dirty, seat) in [
        (TITLE_EN, BODY_EN, DIRTY_EN, 292),
        (TITLE_DE, BODY_DE, DIRTY_DE, 312),
    ] {
        let props = RemoveWorktreeCopyProps {
            title_text: title.to_owned(),
            body_text: body.to_owned(),
            dirty_body_text: dirty.to_owned(),
            seat,
        };
        assert_eq!(host_seat(title, body, dirty), Some(seat));
        for dark in [false, true] {
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "remove-worktree-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let heading = elem(&rt, "remove-worktree-copy-title");
            let desc = elem(&rt, "remove-worktree-copy-body");
            let dirty_el = elem(&rt, "remove-worktree-copy-dirty-body");
            assert_eq!(heading.text.as_deref(), Some(title));
            assert_eq!(desc.text.as_deref(), Some(body));
            assert_eq!(dirty_el.text.as_deref(), Some(dirty));
            assert_eq!(
                heading.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            for el in [&desc, &dirty_el] {
                assert_eq!(
                    el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                    Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
                );
            }
            assert_eq!(heading.text_color, Some(Tokens::resolve(dark).text_primary()));
            assert_eq!(desc.text_color, Some(Tokens::resolve(dark).text_secondary()));
            assert_eq!(dirty_el.text_color, Some(Tokens::resolve(dark).text_secondary()));
            // Top-aligned: title starts at y=0; each paragraph follows by gap-3.
            assert_eq!(heading.rect[1], 0.0, "title top-aligned (dark={dark}, {title})");
            assert!(
                (desc.rect[1] - (heading.rect[3] + GAP)).abs() < 0.5,
                "body follows the title by gap-3 (dark={dark}, {title}): {:?} vs {:?}",
                heading.rect, desc.rect
            );
            assert!(
                (dirty_el.rect[1] - (desc.rect[1] + desc.rect[3] + GAP)).abs() < 0.5,
                "dirty body follows the body by gap-3 (dark={dark}, {title}): {:?} vs {:?}",
                desc.rect, dirty_el.rect
            );
            for el in [&heading, &desc, &dirty_el] {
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
            assert_eq!(rt.scroll_max_f64("remove-worktree-copy"), None, "no scroll viewport");
            assert_eq!(rt.scroll_max_f64("remove-worktree-copy-body"), None);
            assert_eq!(rt.scroll_max_f64("remove-worktree-copy-dirty-body"), None);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("narrow copy {title}, dark={dark}"));

            // The same seat also fits the 390 px viewport (324 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            for key in ["remove-worktree-copy-title", "remove-worktree-copy-body", "remove-worktree-copy-dirty-body"] {
                let el = elem(&wide, key);
                assert!(!el.truncate && !el.text_cut, "no clipped lines at 390 px: {key}");
            }
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px copy {title}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("remove-worktree-copy"), None);
        }
    }
}

#[test]
fn web_mirror_paints_all_three_lines_a11y_hidden_and_escapes_html() {
    let title = "Remove 'this' & that?";
    let body = "Removing a&b deletes the directory.";
    let dirty = "Don't force & lose changes.";
    let seat = host_seat(title, body, dirty).expect("short fixture fits the capped canvas");
    let props = RemoveWorktreeCopyProps {
        title_text: title.to_owned(),
        body_text: body.to_owned(),
        dirty_body_text: dirty.to_owned(),
        seat,
    };
    for dark in [false, true] {
        let mut rt = runtime(props.clone(), dark);
        rt.page_mode();
        rt.frame(0.0);
        // The web mirror HTML-escapes text (`'` → `&#39;`, `&` → `&amp;`).
        let escape = |s: &str| s.replace('&', "&amp;").replace('\'', "&#39;");
        for (key, expected) in [
            ("remove-worktree-copy-title", title),
            ("remove-worktree-copy-body", body),
            ("remove-worktree-copy-dirty-body", dirty),
        ] {
            let node = rt.export_nodes().into_iter()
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
    // Minimal copy (one title line + gap-3 + one body line + gap-3 + one dirty
    // line = the 88 pt minimum seat) so EVERY seat in the sweep fits its content.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 148, 232, MAX_SEAT] {
            let props = RemoveWorktreeCopyProps {
                title_text: TITLE_EN.to_owned(),
                body_text: "x".to_owned(),
                dirty_body_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "remove-worktree-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
