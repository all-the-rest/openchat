//! Headless tests for the `openchat-not-found-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest in-shell text column: 320 px viewport minus `px-4` on both sides.
const NARROW_WIDTH: f32 = 288.0;
/// 390 px viewport minus `px-4` on both sides.
const PHONE_WIDTH: f32 = 358.0;
const TITLE_EN: &str = "Page not found";
const TITLE_DE: &str = "Seite nicht gefunden";
const BODY_EN: &str = "The page /no-such-page does not exist or has moved.";
const BODY_DE: &str = "Die Seite /no-such-page existiert nicht oder wurde verschoben.";

/// Mirrors `host_seat` constants in `NotFoundPage.tsx`.
const TITLE_COLUMNS: usize = 15;
const BODY_COLUMNS: usize = 30;
const TITLE_LINE: i32 = 33;
const BODY_LINE: i32 = 20;
const GAP_PT: i32 = 16;

/// Exact mirror of `notFoundCopySeat(titleText, bodyText)` in `NotFoundPage.tsx`:
/// 33 pt per `text-2xl` title line (15 conservative columns), 16 pt `gap-4`,
/// 20 pt per `text-sm` body line (30 conservative columns), 69..=320 pt.
fn host_seat(title: &str, body: &str) -> i32 {
    let title_lines = (title.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS;
    let body_lines = (body.chars().count() + BODY_COLUMNS - 1) / BODY_COLUMNS;
    (TITLE_LINE * title_lines.max(1) as i32
        + GAP_PT
        + BODY_LINE * body_lines.max(1) as i32)
        .clamp(MIN_SEAT, MAX_SEAT)
}

/// Mirrors `boundedNotFoundPath` in `NotFoundPage.tsx` for a 200-char path.
fn bounded_path(seed: &str) -> String {
    let points: Vec<char> = seed.chars().take(80).collect();
    let mut path: String = points.into_iter().collect();
    if seed.chars().count() > 80 {
        path.push('…');
    }
    path
}

fn worst_body(locale: &str) -> String {
    let path = bounded_path(&format!("/{}", "long-segment/".repeat(20)));
    assert_eq!(path.chars().count(), 81, "80 code points plus ellipsis");
    match locale {
        "en" => format!("The page {path} does not exist or has moved."),
        "de" => format!("Die Seite {path} existiert nicht oder wurde verschoben."),
        other => panic!("unknown locale {other}"),
    }
}

fn props_json() -> String {
    r#"{
        "titleText": "Page not found",
        "bodyText": "The page /no-such-page does not exist or has moved.",
        "seat": 89
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<NotFoundCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: NotFoundCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<NotFoundCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(NotFoundCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: NotFoundCopyProps, dark: bool) -> Runtime<NotFoundCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<NotFoundCopyState>, expected: Color, context: &str) {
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
    rt: &Runtime<NotFoundCopyState>,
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
    assert_eq!(parsed, NotFoundCopyProps {
        title_text: TITLE_EN.to_owned(),
        body_text: BODY_EN.to_owned(),
        seat: 89,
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
    let worst = worst_body("de");
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{worst}\"")))
            .unwrap()
            .body_text,
        worst
    );
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{long}\"")))
            .unwrap()
            .body_text,
        long
    );
    for seat in [MIN_SEAT, 89, 129, 149, 308, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 89", &format!("\"seat\": {seat}")))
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
        (replace("\"titleText\": \"Page not found\",", ""), "string `titleText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\"  \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "3"), "string `bodyText`"),
        (replace("\"bodyText\": \"The page /no-such-page does not exist or has moved.\",", ""), "string `bodyText`"),
        (replace("\"seat\": 89", "\"seat\": 68"), "69..=320"),
        (replace("\"seat\": 89", "\"seat\": 321"), "69..=320"),
        (replace("\"seat\": 89", "\"seat\": 0"), "69..=320"),
        (replace("\"seat\": 89", "\"seat\": -89"), "69..=320"),
        (replace("\"seat\": 89", "\"seat\": 89.5"), "69..=320"),
        (replace("\"seat\": 89", "\"seat\": \"89\""), "69..=320"),
        (replace("\"seat\": 89", "\"seat\": null"), "69..=320"),
        (replace("\"seat\": 89", "\"seat\": true"), "69..=320"),
        (replace("\"seat\": 89", "\"seat\": 89, \"id\": \"not-found\""), "exactly titleText, bodyText and seat"),
        (replace("\"seat\": 89", "\"seat\": 89, \"credential\": \"secret\""), "exactly titleText, bodyText and seat"),
        (replace("\"seat\": 89", "\"seat\": 89, \"path\": \"/secret\""), "exactly titleText, bodyText and seat"),
        (base.replace(",\n        \"seat\": 89", ""), "69..=320"),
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
            "the host h1 and p own the accessible text");
        let tree = rt.accessibility_json();
        assert!(
            !tree.to_string().contains("not-found-copy"),
            "a11y tree must not contain the island: {tree}"
        );
        assert_eq!(elem(&rt, "not-found-copy").label, None);
        assert_eq!(elem(&rt, "not-found-copy").test_id.as_deref(), Some("not-found-copy"));
        assert_eq!(elem(&rt, "not-found-copy-title").text.as_deref(), Some(TITLE_EN));
        assert_eq!(elem(&rt, "not-found-copy-body").text.as_deref(), Some(BODY_EN));

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "h1 focus stays with the host (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_both_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let title_ink = t.text_primary();
        let body = body_ink(&t);
        assert_eq!(background.a, 1.0);
        assert_eq!(title_ink.a, 1.0);
        assert_eq!(body.a, 1.0);
        assert!(t.contrast(title_ink, background) >= MIN_TEXT_CONTRAST,
            "title AA (dark={dark}): {:.2}", t.contrast(title_ink, background));
        assert!(t.contrast(body, background) >= MIN_TEXT_CONTRAST,
            "body AA (dark={dark}): {:.2}", t.contrast(body, background));
        // Why the island darkens `text_muted` instead of using it directly:
        // it fails AA in the light theme (dark muted passes on `bg_app`).
        if !dark {
            assert!(t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST);
        }

        for seat in [MIN_SEAT, 89, 149, MAX_SEAT] {
            let props = NotFoundCopyProps {
                title_text: TITLE_EN.to_owned(),
                body_text: BODY_EN.to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            let root = elem(&rt, "not-found-copy");
            assert_eq!(root.fill, background, "root fill in dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(elem(&rt, "not-found-copy-title").text_color, Some(title_ink));
            assert_eq!(elem(&rt, "not-found-copy-body").text_color, Some(body));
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
        assert_eq!(host_seat(&demo.title_text, &demo.body_text), demo.seat);
        assert_eq!(demo.seat, 129);
    }
}

#[test]
fn host_seat_formula_matches_worst_case_en_and_de_copy() {
    let en_worst = worst_body("en");
    let de_worst = worst_body("de");
    let short = (TITLE_EN, BODY_EN, 89);
    let short_de = (TITLE_DE, BODY_DE, 142);
    let worst_en = (TITLE_EN, en_worst.as_str(), 129);
    let worst_de = (TITLE_DE, de_worst.as_str(), 182);
    for (title, body, expected) in [short, short_de, worst_en, worst_de] {
        assert_eq!(host_seat(title, body), expected, "seat for {title:?} / {} chars", body.chars().count());
        assert!((MIN_SEAT..=MAX_SEAT).contains(&expected));
    }
    // "Seite nicht gefunden" is 20 code points; at 15 conservative columns it
    // wraps to 2 title lines (resolved system-ui measures it at 294.7 pt,
    // wider than the 288 pt column at 320 px).
    assert_eq!(TITLE_DE.chars().count(), 20);
    assert_eq!((TITLE_DE.chars().count() + TITLE_COLUMNS - 1) / TITLE_COLUMNS, 2);
}

#[test]
fn centered_copy_uses_text_2xl_and_text_sm_and_fits_its_seat() {
    for dark in [false, true] {
        for (title, body) in [(TITLE_EN, BODY_EN), (TITLE_DE, BODY_DE)] {
            let seat = host_seat(title, body);
            let props = NotFoundCopyProps {
                title_text: title.to_owned(),
                body_text: body.to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "not-found-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            let heading = elem(&rt, "not-found-copy-title");
            let desc = elem(&rt, "not-found-copy-body");
            assert_eq!(
                heading.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            assert_eq!(
                desc.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            // `.align(Align::Center)` mirrors `text-center`: both text boxes
            // span the full width and their laid-out lines sit centered.
            assert_eq!(heading.rect[0], 0.0);
            assert_eq!(heading.rect[2], PHONE_WIDTH);
            assert_eq!(desc.rect[0], 0.0);
            assert_eq!(desc.rect[2], PHONE_WIDTH);
            let title_size = heading.text_size.expect("laid-out title size");
            let body_size = desc.text_size.expect("laid-out body size");
            assert!(title_size[0] > 0.0 && title_size[0] <= PHONE_WIDTH,
                "title fits one centered line at {PHONE_WIDTH}pt: {title_size:?}");
            assert!(heading.rect[3] <= TITLE_FONT.line_height + 1.0,
                "de/en title stays on a single {}pt line: {:?}", TITLE_FONT.line_height, heading.rect);
            assert!(body_size[1] <= desc.rect[3] + 1.0, "body lines fit their box");
            assert_eq!(rt.scroll_max_f64("not-found-copy"), None, "no scroll viewport");
            assert_eq!(rt.scroll_max_f64("not-found-copy-body"), None);
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("title={title}, dark={dark}"));
        }
    }
}

#[test]
fn web_mirror_paints_both_lines_a11y_hidden() {
    let worst = worst_body("de");
    let props = NotFoundCopyProps {
        title_text: TITLE_DE.to_owned(),
        body_text: worst.clone(),
        seat: host_seat(TITLE_DE, &worst),
    };
    for dark in [false, true] {
        let mut rt = runtime(props.clone(), dark);
        rt.page_mode();
        rt.frame(0.0);
        let title = rt.export_nodes().into_iter()
            .find(|node| node.path.ends_with("not-found-copy-title"))
            .expect("title node in the web mirror");
        let body = rt.export_nodes().into_iter()
            .find(|node| node.path.ends_with("not-found-copy-body"))
            .expect("body node in the web mirror");
        assert!(title.inner.contains(TITLE_DE), "mirror title: {}", title.inner);
        assert!(body.inner.contains(&worst), "mirror body: {}", body.inner);
        assert!(title.attrs.contains("aria-hidden=\"true\""));
        assert!(body.attrs.contains("aria-hidden=\"true\""));
    }
}

#[test]
fn worst_case_real_strings_fit_the_288pt_narrow_column_without_scrolling() {
    // At 320 px the in-shell column is 288 pt after `px-4` on both sides.
    // Both locales' longest real body (template + 80-code-point bounded path
    // + ellipsis) must fit their host seat with no clipped lines or scrolling.
    for (title, body) in [
        (TITLE_EN, worst_body("en")),
        (TITLE_DE, worst_body("de")),
    ] {
        let seat = host_seat(title, &body);
        let props = NotFoundCopyProps {
            title_text: title.to_owned(),
            body_text: body.clone(),
            seat,
        };
        for dark in [false, true] {
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(
                elem(&rt, "not-found-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32]
            );
            let heading = elem(&rt, "not-found-copy-title");
            let desc = elem(&rt, "not-found-copy-body");
            assert_eq!(heading.text.as_deref(), Some(title));
            assert_eq!(desc.text.as_deref(), Some(body.as_str()));
            assert!(!desc.truncate && !desc.text_cut,
                "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {title}");
            assert!(heading.rect[3] <= TITLE_FONT.line_height + 1.0,
                "title stays on one line at {NARROW_WIDTH}pt (dark={dark}): {:?}", heading.rect);
            let body_size = desc.text_size.expect("laid-out body size");
            assert!(body_size[1] <= desc.rect[3] + 1.0,
                "every wrapped body line fits its box (dark={dark}): {:?} vs {:?}",
                body_size, desc.rect);
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("worst case {title}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("not-found-copy"), None, "no scroll viewport");
            assert_eq!(rt.scroll_max_f64("not-found-copy-body"), None);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("worst case {title}, dark={dark}"));

            // The same seat also fits the 390 px viewport (358 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let desc = elem(&wide, "not-found-copy-body");
            assert!(!desc.truncate && !desc.text_cut, "no clipped lines at 390 px");
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px worst case {title}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("not-found-copy"), None);
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Minimal copy (one title line + one body line = the 69 pt minimum seat)
    // so EVERY seat in the sweep can fit its content; worst-case copy fit at
    // its formula seat is covered by the narrow/wide tests above.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 89, 129, 149, 308, MAX_SEAT] {
            let props = NotFoundCopyProps {
                title_text: TITLE_EN.to_owned(),
                body_text: "Gone.".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "not-found-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
