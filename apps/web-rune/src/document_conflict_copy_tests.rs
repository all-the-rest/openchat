//! Headless tests for the `openchat-document-conflict-copy` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest copy column in the 320 px rail: 320 - 1 border - 2*16 panel px -
/// 2*12 card p-3 - 2*1 card border = 261 pt; 260 pt is a conservative bound.
const NARROW_WIDTH: f32 = 260.0;
/// 368 px sheet copy column: 368 - 1 - 2*16 - 2*12 - 2 = 309 pt.
const SHEET_WIDTH: f32 = 309.0;
const TITLE_EN: &str = "The document changed";
const TITLE_DE: &str = "Das Dokument wurde geändert";
const BODY_EN: &str = "Version 3 is now current; your draft is based on version 1.";
const BODY_DE: &str = "Version 3 ist jetzt aktuell; dein Entwurf basiert auf Version 1.";
/// Version numbers are integers; 10-digit values exercise the longest
/// realistic localized version-number bodies in both locales.
const BODY_EN_LONG: &str =
    "Version 2147483647 is now current; your draft is based on version 2147483646.";
const BODY_DE_LONG: &str =
    "Version 2147483647 ist jetzt aktuell; dein Entwurf basiert auf Version 2147483646.";

/// Mirrors the host constants in `DocumentConflict.tsx`.
const TITLE_COLUMNS: usize = 26;
const BODY_COLUMNS: usize = 32;
const TITLE_LINE: i32 = 20;
const BODY_LINE: i32 = 17;
const GAP_PT: i32 = 8;

/// Exact mirror of `documentConflictSeat(titleText, bodyText)` in
/// `DocumentConflict.tsx`: 20 pt per `text-sm` title line (26 conservative
/// columns), 8 pt `gap-2`, 17 pt per `text-xs` body line (32 conservative
/// columns), 45..=320 pt.
fn host_seat(title: &str, body: &str) -> i32 {
    let title_lines = (title.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS;
    let body_lines = (body.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS;
    (TITLE_LINE * title_lines.max(1) as i32 + GAP_PT + BODY_LINE * body_lines.max(1) as i32)
        .clamp(MIN_SEAT, MAX_SEAT)
}

fn props_json() -> String {
    r#"{
        "titleText": "The document changed",
        "bodyText": "Version 3 is now current; your draft is based on version 1.",
        "seat": 62
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<DocumentConflictCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: DocumentConflictCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<DocumentConflictCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(DocumentConflictCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: DocumentConflictCopyProps, dark: bool) -> Runtime<DocumentConflictCopyState> {
    runtime_at(props, dark, NARROW_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<DocumentConflictCopyState>, expected: Color, context: &str) {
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

fn assert_inside_seat(
    rt: &Runtime<DocumentConflictCopyState>,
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
    assert_eq!(
        parsed,
        DocumentConflictCopyProps {
            title_text: TITLE_EN.to_owned(),
            body_text: BODY_EN.to_owned(),
            seat: 62,
        }
    );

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
        parse_props(&replace(&body_quoted, &format!("\"{BODY_DE_LONG}\"")))
            .unwrap()
            .body_text,
        BODY_DE_LONG
    );
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{long}\"")))
            .unwrap()
            .body_text,
        long
    );
    for seat in [MIN_SEAT, 62, 79, 82, 99, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 62", &format!("\"seat\": {seat}")))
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
        (
            replace("\"titleText\": \"The document changed\",", ""),
            "string `titleText`",
        ),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\"  \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "3"), "string `bodyText`"),
        (
            replace(
                "\"bodyText\": \"Version 3 is now current; your draft is based on version 1.\",",
                "",
            ),
            "string `bodyText`",
        ),
        (replace("\"seat\": 62", "\"seat\": 44"), "45..=320"),
        (replace("\"seat\": 62", "\"seat\": 321"), "45..=320"),
        (replace("\"seat\": 62", "\"seat\": 0"), "45..=320"),
        (replace("\"seat\": 62", "\"seat\": -62"), "45..=320"),
        (replace("\"seat\": 62", "\"seat\": 62.5"), "45..=320"),
        (replace("\"seat\": 62", "\"seat\": \"62\""), "45..=320"),
        (replace("\"seat\": 62", "\"seat\": null"), "45..=320"),
        (replace("\"seat\": 62", "\"seat\": true"), "45..=320"),
        (
            replace(
                "\"seat\": 62",
                "\"seat\": 62, \"id\": \"document-conflict\"",
            ),
            "exactly titleText, bodyText and seat",
        ),
        (
            replace("\"seat\": 62", "\"seat\": 62, \"credential\": \"secret\""),
            "exactly titleText, bodyText and seat",
        ),
        (
            replace("\"seat\": 62", "\"seat\": 62, \"draft\": \"secret text\""),
            "exactly titleText, bodyText and seat",
        ),
        (base.replace(",\n        \"seat\": 62", ""), "45..=320"),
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
        let entries: Vec<Value> = rune_json::parse_owned(&raw)
            .expect("a11y_json is valid")
            .into_array()
            .expect("array");
        assert!(
            entries.is_empty(),
            "a11y-hidden island leaks into mirror: {raw}"
        );
        assert!(
            !raw.contains(TITLE_EN) && !raw.contains(BODY_EN),
            "the host h3 and p own the accessible text"
        );
        let tree = rt.accessibility_json();
        assert!(
            !tree.to_string().contains("document-conflict-copy"),
            "a11y tree must not contain the island: {tree}"
        );
        assert_eq!(elem(&rt, "document-conflict-copy").label, None);
        assert_eq!(
            elem(&rt, "document-conflict-copy").test_id.as_deref(),
            Some("document-conflict-copy")
        );
        assert_eq!(
            elem(&rt, "document-conflict-copy-title").text.as_deref(),
            Some(TITLE_EN)
        );
        assert_eq!(
            elem(&rt, "document-conflict-copy-body").text.as_deref(),
            Some(BODY_EN)
        );

        for _ in 0..3 {
            rt.key(KeyEvent {
                key: Key::Tab,
                mods: Mods::default(),
            });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "host buttons/panes keep all focus (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_both_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        // `bg-warning/5` precomposited over the side panel's `bg_app` backdrop.
        assert_eq!(background, opaque_over(t.warning().alpha(0.05), t.bg_app()));
        let title_ink = t.text_primary();
        let body = body_ink(&t);
        assert_eq!(background.a, 1.0);
        assert_eq!(title_ink.a, 1.0);
        assert_eq!(body.a, 1.0);
        assert!(
            t.contrast(title_ink, background) >= MIN_TEXT_CONTRAST,
            "title AA (dark={dark}): {:.2}",
            t.contrast(title_ink, background)
        );
        assert!(
            t.contrast(body, background) >= MIN_TEXT_CONTRAST,
            "body AA (dark={dark}): {:.2}",
            t.contrast(body, background)
        );
        // The body ink also reaches AA on the wider sheet's `bg-elevated` tint.
        let sheet_fill = opaque_over(t.warning().alpha(0.05), t.bg_elevated());
        assert!(t.contrast(title_ink, sheet_fill) >= MIN_TEXT_CONTRAST);
        assert!(t.contrast(body, sheet_fill) >= MIN_TEXT_CONTRAST);
        // The ink mixes toward `text_primary` whenever raw muted fails AA on
        // either the rail (`bg_app`) or sheet (`bg_elevated`) backdrop.
        let muted = t.text_muted();
        if t.contrast(muted, background) >= MIN_TEXT_CONTRAST
            && t.contrast(muted, sheet_fill) >= MIN_TEXT_CONTRAST
        {
            assert_eq!(body, muted);
        } else {
            assert_eq!(body, opaque_over(muted.alpha(0.60), t.text_primary()));
        }

        for seat in [MIN_SEAT, 62, 82, 99, MAX_SEAT] {
            let props = DocumentConflictCopyProps {
                title_text: TITLE_EN.to_owned(),
                body_text: BODY_EN.to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            let root = elem(&rt, "document-conflict-copy");
            assert_eq!(
                root.fill, background,
                "root fill in dark={dark}, seat={seat}"
            );
            assert_eq!(root.effective_fill, Some(background));
            assert!(
                root.border_color.is_none(),
                "no island border (dark={dark})"
            );
            assert_eq!(
                elem(&rt, "document-conflict-copy-title").text_color,
                Some(title_ink)
            );
            assert_eq!(
                elem(&rt, "document-conflict-copy-body").text_color,
                Some(body)
            );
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
        assert_eq!(host_seat(&demo.title_text, &demo.body_text), demo.seat);
        assert_eq!(demo.seat, 62);
    }
}

#[test]
fn host_seat_formula_matches_real_and_long_version_bodies() {
    for (title, body, expected) in [
        (TITLE_EN, BODY_EN, 62),
        (TITLE_DE, BODY_DE, 82),
        (TITLE_EN, BODY_EN_LONG, 79),
        (TITLE_DE, BODY_DE_LONG, 99),
        (TITLE_EN, "x", MIN_SEAT),
        (TITLE_EN, &"x".repeat(4_000), MAX_SEAT),
    ] {
        assert_eq!(
            host_seat(title, body),
            expected,
            "seat for {title:?} / {} chars",
            body.chars().count()
        );
        assert!((MIN_SEAT..=MAX_SEAT).contains(&expected));
    }
    // "Das Dokument wurde geändert" is 27 code points; at 26 conservative
    // columns it wraps to 2 title lines (Measured DejaVu Sans Bold width at
    // 14 px is 246.7 pt <= 261 pt, so the formula is deliberately conservative).
    assert_eq!(TITLE_DE.chars().count(), 27);
    assert_eq!(
        (TITLE_DE.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS,
        2
    );
}

#[test]
fn title_and_body_use_host_typography_and_fit_their_seats() {
    for dark in [false, true] {
        for (title, body) in [(TITLE_EN, BODY_EN), (TITLE_DE, BODY_DE)] {
            let seat = host_seat(title, body);
            let props = DocumentConflictCopyProps {
                title_text: title.to_owned(),
                body_text: body.to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(
                elem(&rt, "document-conflict-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]
            );
            let heading = elem(&rt, "document-conflict-copy-title");
            let desc = elem(&rt, "document-conflict-copy-body");
            assert_eq!(
                heading
                    .text_style
                    .as_ref()
                    .map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            assert_eq!(
                desc.text_style
                    .as_ref()
                    .map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            assert!(
                !desc.truncate && !desc.text_cut,
                "no clipped lines (dark={dark})"
            );
            assert_eq!(
                rt.scroll_max_f64("document-conflict-copy"),
                None,
                "no scroll viewport"
            );
            assert_eq!(rt.scroll_max_f64("document-conflict-copy-body"), None);
            assert_inside_seat(
                &rt,
                NARROW_WIDTH,
                seat,
                &format!("title={title}, dark={dark}"),
            );
        }
    }
}

#[test]
fn worst_case_version_number_bodies_fit_the_260pt_narrow_column_without_scrolling() {
    // At 320 px the 261 pt copy column must fit both locales' longest
    // realistic version-number bodies with no clipped lines or scrolling.
    for (title, body) in [(TITLE_EN, BODY_EN_LONG), (TITLE_DE, BODY_DE_LONG)] {
        let seat = host_seat(title, body);
        let props = DocumentConflictCopyProps {
            title_text: title.to_owned(),
            body_text: body.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(
                elem(&rt, "document-conflict-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]
            );
            let heading = elem(&rt, "document-conflict-copy-title");
            let desc = elem(&rt, "document-conflict-copy-body");
            assert_eq!(heading.text.as_deref(), Some(title));
            assert_eq!(desc.text.as_deref(), Some(body));
            assert!(
                !desc.truncate && !desc.text_cut,
                "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {title}"
            );
            let body_size = desc.text_size.expect("laid-out body size");
            assert!(
                body_size[1] <= desc.rect[3] + 1.0,
                "every wrapped body line fits its box (dark={dark}): {:?} vs {:?}",
                body_size,
                desc.rect
            );
            assert_inside_seat(
                &rt,
                NARROW_WIDTH,
                seat,
                &format!("worst case {title}, dark={dark}"),
            );
            assert_eq!(
                rt.scroll_max_f64("document-conflict-copy"),
                None,
                "no scroll viewport"
            );
            assert_eq!(rt.scroll_max_f64("document-conflict-copy-body"), None);
            assert_opaque_clear(
                &rt,
                fill(&Tokens::resolve(dark)),
                &format!("worst case {title}, dark={dark}"),
            );

            // The same seat also fits the wider 368 px sheet column.
            let wide = runtime_at(props.clone(), dark, SHEET_WIDTH);
            let desc = elem(&wide, "document-conflict-copy-body");
            assert!(
                !desc.truncate && !desc.text_cut,
                "no clipped lines at {SHEET_WIDTH}pt"
            );
            assert_inside_seat(
                &wide,
                SHEET_WIDTH,
                seat,
                &format!("sheet worst case {title}, dark={dark}"),
            );
            assert_eq!(wide.scroll_max_f64("document-conflict-copy"), None);
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Minimal copy (one title line + gap + one body line = the 45 pt minimum
    // seat) so EVERY seat in the sweep can fit its content; worst-case copy fit
    // at its formula seat is covered by the narrow/sheet tests above.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 62, 79, 82, 99, 200, MAX_SEAT] {
            let props = DocumentConflictCopyProps {
                title_text: TITLE_EN.to_owned(),
                body_text: "x".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(
                elem(&rt, "document-conflict-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]
            );
            assert_opaque_clear(
                &rt,
                fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"),
            );
            assert_inside_seat(
                &rt,
                NARROW_WIDTH,
                seat,
                &format!("seat={seat}, dark={dark}"),
            );
        }
    }
}

#[test]
fn web_mirror_paints_both_lines_a11y_hidden() {
    let props = DocumentConflictCopyProps {
        title_text: TITLE_DE.to_owned(),
        body_text: BODY_DE_LONG.to_owned(),
        seat: host_seat(TITLE_DE, BODY_DE_LONG),
    };
    for dark in [false, true] {
        let mut rt = runtime(props.clone(), dark);
        rt.page_mode();
        rt.frame(0.0);
        let title = rt
            .export_nodes()
            .into_iter()
            .find(|node| node.path.ends_with("document-conflict-copy-title"))
            .expect("title node in the web mirror");
        let body = rt
            .export_nodes()
            .into_iter()
            .find(|node| node.path.ends_with("document-conflict-copy-body"))
            .expect("body node in the web mirror");
        assert!(
            title.inner.contains(TITLE_DE),
            "mirror title: {}",
            title.inner
        );
        assert!(
            body.inner.contains(BODY_DE_LONG),
            "mirror body: {}",
            body.inner
        );
        assert!(title.attrs.contains("aria-hidden=\"true\""));
        assert!(body.attrs.contains("aria-hidden=\"true\""));
    }
}
