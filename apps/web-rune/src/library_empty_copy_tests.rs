//! Headless tests for the `openchat-library-empty-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest card text column at a 320 px viewport: 320 - 2*16 (`px-4` on the
/// page container) - 2*1 (card `border`) - 2*20 (card `p-5`) = 246 pt.
const NARROW_WIDTH: f32 = 246.0;
/// 390 px viewport minus the same container and card insets.
const PHONE_WIDTH: f32 = 316.0;

/// Real `library.empty*` / `images.empty*` / `images.emptyUntrusted*` strings
/// from `apps/web/src/i18n/messages/artifacts.ts` (en) and
/// `apps/web/src/locales/de/messages.po` (de).
const CASES: [(&str, &str, &str); 6] = [
    (
        "library en",
        "No library items yet",
        "An item appears here once the agent writes one.",
    ),
    (
        "library de",
        "Noch keine Bibliothekseinträge",
        "Ein Eintrag erscheint hier, sobald der Agent einen schreibt.",
    ),
    (
        "images en",
        "No images yet",
        "An image appears here once the agent writes one.",
    ),
    (
        "images de",
        "Noch keine Bilder",
        "Ein Bild erscheint hier, sobald der Agent eines schreibt.",
    ),
    (
        "images untrusted en",
        "No trusted images to show",
        "Images are listed under Files in the Library when their signed link cannot be verified.",
    ),
    (
        "images untrusted de",
        "Keine vertrauenswürdigen Bilder",
        "Bilder werden unter „Dateien“ in der Bibliothek aufgeführt, wenn ihr signierter Link nicht überprüft werden kann.",
    ),
];

/// Mirrors `libraryEmptySeat` constants in `LibraryStates.tsx`: 24 conservative
/// title columns, 28 body columns, 20 pt per `text-sm` line, 4 pt `mt-1` gap,
/// 44..=200 pt.
const TITLE_COLUMNS: usize = 24;
const BODY_COLUMNS: usize = 28;
const LINE_PT: i32 = 20;
const GAP_PT: i32 = 4;

/// Exact mirror of `libraryEmptySeat(titleText, bodyText)` in `LibraryStates.tsx`.
fn host_seat(title: &str, body: &str) -> i32 {
    let title_lines = title.chars().count().div_ceil(TITLE_COLUMNS).max(1) as i32;
    let body_lines = body.chars().count().div_ceil(BODY_COLUMNS).max(1) as i32;
    (LINE_PT * title_lines + GAP_PT + LINE_PT * body_lines).clamp(MIN_SEAT, MAX_SEAT)
}

fn props_json() -> String {
    r#"{
        "titleText": "No library items yet",
        "bodyText": "An item appears here once the agent writes one.",
        "seat": 64
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<LibraryEmptyCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: LibraryEmptyCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<LibraryEmptyCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(LibraryEmptyCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: LibraryEmptyCopyProps, dark: bool) -> Runtime<LibraryEmptyCopyState> {
    runtime_at(props, dark, NARROW_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<LibraryEmptyCopyState>, expected: Color, context: &str) {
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

fn assert_inside_seat(rt: &Runtime<LibraryEmptyCopyState>, width: f32, seat: i32, context: &str) {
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
        LibraryEmptyCopyProps {
            title_text: CASES[0].1.to_owned(),
            body_text: CASES[0].2.to_owned(),
            seat: 64,
        }
    );

    let replace = |from: &str, to: &str| base.replace(from, to);
    let title_quoted = format!("\"{}\"", CASES[0].1);
    let body_quoted = format!("\"{}\"", CASES[0].2);
    assert_eq!(
        parse_props(&replace(&title_quoted, &format!("\"{}\"", CASES[5].1)))
            .unwrap()
            .title_text,
        CASES[5].1
    );
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{}\"", CASES[5].2)))
            .unwrap()
            .body_text,
        CASES[5].2
    );
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(&body_quoted, &format!("\"{long}\"")))
            .unwrap()
            .body_text,
        long
    );
    for seat in [MIN_SEAT, 64, 104, 144, 180, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 64", &format!("\"seat\": {seat}")))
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
            replace("\"titleText\": \"No library items yet\",", ""),
            "string `titleText`",
        ),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\"  \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "3"), "string `bodyText`"),
        (
            replace(
                "\"bodyText\": \"An item appears here once the agent writes one.\",",
                "",
            ),
            "string `bodyText`",
        ),
        (replace("\"seat\": 64", "\"seat\": 43"), "44..=200"),
        (replace("\"seat\": 64", "\"seat\": 201"), "44..=200"),
        (replace("\"seat\": 64", "\"seat\": 0"), "44..=200"),
        (replace("\"seat\": 64", "\"seat\": -64"), "44..=200"),
        (replace("\"seat\": 64", "\"seat\": 64.5"), "44..=200"),
        (replace("\"seat\": 64", "\"seat\": \"64\""), "44..=200"),
        (replace("\"seat\": 64", "\"seat\": null"), "44..=200"),
        (replace("\"seat\": 64", "\"seat\": true"), "44..=200"),
        (
            replace("\"seat\": 64", "\"seat\": 64, \"id\": \"library-empty\""),
            "exactly titleText, bodyText and seat",
        ),
        (
            replace("\"seat\": 64", "\"seat\": 64, \"credential\": \"secret\""),
            "exactly titleText, bodyText and seat",
        ),
        (
            replace(
                "\"seat\": 64",
                "\"seat\": 64, \"testId\": \"library-empty\"",
            ),
            "exactly titleText, bodyText and seat",
        ),
        (base.replace(",\n        \"seat\": 64", ""), "44..=200"),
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
    for seat in [MIN_SEAT, 64, MAX_SEAT] {
        for dark in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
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
                !raw.contains(CASES[0].1) && !raw.contains(CASES[0].2),
                "the host h2 and p own the accessible text"
            );
            let tree = rt.accessibility_json();
            assert!(
                !tree.to_string().contains("library-empty-copy"),
                "a11y tree must not contain the island: {tree}"
            );
            assert_eq!(elem(&rt, "library-empty-copy").label, None);
            assert_eq!(
                elem(&rt, "library-empty-copy").test_id.as_deref(),
                Some("library-empty-copy")
            );
            assert_eq!(
                elem(&rt, "library-empty-copy-title").text.as_deref(),
                Some(CASES[0].1)
            );
            assert_eq!(
                elem(&rt, "library-empty-copy-body").text.as_deref(),
                Some(CASES[0].2)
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
                "focus stays on the host (seat={seat}, dark={dark})"
            );
        }
    }
}

#[test]
fn clear_color_is_opaque_and_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let title_ink = t.text_primary();
        let ink = body_ink(&t);
        assert_eq!(background.a, 1.0, "card fill is opaque in dark={dark}");
        assert_eq!(title_ink.a, 1.0, "title ink is opaque in dark={dark}");
        assert_eq!(ink.a, 1.0, "body ink is opaque in dark={dark}");
        assert!(
            t.contrast(title_ink, background) >= MIN_TEXT_CONTRAST,
            "14 px title on bg_surface (dark={dark}): {:.2}",
            t.contrast(title_ink, background)
        );
        assert!(
            t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
            "14 px body ink on the real clear colour (dark={dark}): {:.2}",
            t.contrast(ink, background)
        );
        // Why the island darkens `text_muted` instead of using it directly.
        assert!(t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST);

        for seat in [MIN_SEAT, 64, 144, MAX_SEAT] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            let root = elem(&rt, "library-empty-copy");
            assert_eq!(
                root.fill, background,
                "root fill in dark={dark}, seat={seat}"
            );
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(
                elem(&rt, "library-empty-copy-title").text_color,
                Some(title_ink)
            );
            assert_eq!(elem(&rt, "library-empty-copy-body").text_color, Some(ink));
            assert_opaque_clear(&rt, background, &format!("dark={dark}, seat={seat}"));
        }
    }
}

#[test]
fn mirror_formula_matches_host_seats_for_real_en_de_strings() {
    // Exact values mirrored in `library-empty-island.test.tsx`.
    let expected = [64, 104, 64, 84, 124, 144];
    for (case, seat) in CASES.iter().zip(expected) {
        assert_eq!(host_seat(case.1, case.2), seat, "{}", case.0);
        assert!(
            (MIN_SEAT..=MAX_SEAT).contains(&seat),
            "{} seat in bounds",
            case.0
        );
    }
    assert_eq!(host_seat("x", "y"), MIN_SEAT);
    assert_eq!(host_seat(&"x".repeat(4_000), &"y".repeat(4_000)), MAX_SEAT);
    assert_eq!(host_seat("No images yet", "x"), MIN_SEAT);
}

#[test]
fn real_en_de_copy_fits_its_host_seat_without_scrolling() {
    for (name, title, body) in CASES {
        let seat = host_seat(title, body);
        for (width_label, width) in [("320 px", NARROW_WIDTH), ("390 px", PHONE_WIDTH)] {
            for dark in [false, true] {
                let props = LibraryEmptyCopyProps {
                    title_text: title.to_owned(),
                    body_text: body.to_owned(),
                    seat,
                };
                let rt = runtime_at(props, dark, width);
                let context = format!("{name}, {width_label}, dark={dark}");
                assert_eq!(
                    elem(&rt, "library-empty-copy").rect,
                    [0.0, 0.0, width, seat as f32],
                    "{context}"
                );
                let title_el = elem(&rt, "library-empty-copy-title");
                let body_el = elem(&rt, "library-empty-copy-body");
                assert_eq!(title_el.text.as_deref(), Some(title), "{context}");
                assert_eq!(body_el.text.as_deref(), Some(body), "{context}");
                assert_eq!(
                    (
                        title_el.text_style.as_ref().unwrap().size,
                        title_el.text_style.as_ref().unwrap().weight,
                        title_el.text_style.as_ref().unwrap().line_height
                    ),
                    (14.0, 600.0, 20.0),
                    "{context}"
                );
                assert_eq!(
                    (
                        body_el.text_style.as_ref().unwrap().size,
                        body_el.text_style.as_ref().unwrap().weight,
                        body_el.text_style.as_ref().unwrap().line_height
                    ),
                    (14.0, 400.0, 20.0),
                    "{context}"
                );
                assert_inside_seat(&rt, width, seat, &context);
                assert_eq!(
                    rt.scroll_max_f64("library-empty-copy-title"),
                    None,
                    "no pointer-only scroll viewport inside aria-hidden ({context})"
                );
                assert_eq!(
                    rt.scroll_max_f64("library-empty-copy-body"),
                    None,
                    "{context}"
                );
                assert_eq!(rt.scroll_max_f64("library-empty-copy"), None, "{context}");
                assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &context);
            }
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Short copy (1 + 1 lines = MIN_SEAT) so the fit assertion is meaningful
    // at the lower bound too.
    let props_json = r#"{
        "titleText": "No images yet",
        "bodyText": "No items.",
        "seat": 44
    }"#;
    for dark in [false, true] {
        for seat in [MIN_SEAT, 64, 104, 144, 180, MAX_SEAT] {
            let mut props = parse_props(props_json).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            assert_eq!(
                elem(&rt, "library-empty-copy").rect,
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
